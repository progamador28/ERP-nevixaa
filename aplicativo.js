// ==========================================================================
// APLICATIVO ANDROID: atendimento sem internet e aviso de chamado novo
// Fora do aplicativo (computador, iPhone) nada daqui é ligado e o ERP funciona como sempre.
// ==========================================================================
const NO_APP = /\bNevixaApp\//.test(navigator.userAgent) && "indexedDB" in window;
const DIAS_SEM_INTERNET = 7; // depois disso é preciso entrar uma vez com internet
let semInternet = false;
let pendentesNoCelular = 0;

// ---------- guarda no celular (IndexedDB: cabem fotos e assinaturas)
let bancoCelular = null;
function guarda(modo, acao) {
    bancoCelular = bancoCelular || new Promise((ok, erro) => {
        const p = indexedDB.open("nevixa", 1);
        p.onupgradeneeded = () => p.result.createObjectStore("dados");
        p.onsuccess = () => ok(p.result);
        p.onerror = () => { bancoCelular = null; erro(p.error); };
    });
    return bancoCelular.then(b => new Promise((ok, erro) => {
        const t = b.transaction("dados", modo), r = acao(t.objectStore("dados"));
        t.oncomplete = () => ok(r.result);
        t.onerror = t.onabort = () => erro(t.error);
    }));
}
const lerGuarda = chave => guarda("readonly", s => s.get(chave));
const gravarGuarda = (chave, valor) => guarda("readwrite", s => s.put(valor, chave));
const apagarGuarda = chave => guarda("readwrite", s => s.delete(chave));

// Pacote de cada usuário: { base: última versão da nuvem, atual: versão com alterações não enviadas ou null, tecnicos }
const usuarioDaSessao = () => JSON.parse(sessionStorage.getItem("nevixa_current_user") || "null");
async function lerPacote() {
    const u = NO_APP && usuarioDaSessao();
    return u ? (await lerGuarda("pacote:" + u.id).catch(() => null)) || null : null;
}
async function mudarPacote(campos) {
    const u = NO_APP && usuarioDaSessao();
    if (!u) return;
    await gravarGuarda("pacote:" + u.id, { ...(await lerPacote()), ...campos });
}

function contarMudancas(m) {
    if (!m) return 0;
    return Object.values(m.colecoes).reduce((n, c) => n + c.novos.length + c.alterados.length + c.excluidos.length, 0) + Object.keys(m.config).length;
}

// ---------- conexão
function comPrazo(promessa, ms) {
    return Promise.race([promessa, new Promise((_, erro) => setTimeout(() => erro(new Error("prazo esgotado")), ms))]);
}

// Pergunta ao próprio banco: Wi-Fi de hospital pode estar ligado e mesmo assim não ter internet
async function temInternet() {
    const corte = new AbortController(), t = setTimeout(() => corte.abort(), 7000);
    try {
        await fetch(SUPABASE_URL + "/auth/v1/health", { headers: { apikey: SUPABASE_ANON_KEY }, cache: "no-store", signal: corte.signal });
        return true;
    } catch (e) { return false; } finally { clearTimeout(t); }
}

function mostrarConexao() {
    const botao = document.getElementById("btn-toggle-offline"), texto = document.getElementById("connection-status-text");
    if (botao && texto) {
        botao.querySelector("i").className = semInternet ? "fa-solid fa-triangle-exclamation text-danger" : "fa-solid fa-wifi text-success";
        texto.innerText = semInternet ? "Sem internet" : "Online";
        botao.title = semInternet ? "Sem internet: toque para tentar enviar" : "Conectado";
    }
    let faixa = document.getElementById("faixa-sem-internet");
    if (!semInternet && !pendentesNoCelular) { if (faixa) faixa.remove(); return; }
    if (!faixa) {
        const cab = document.querySelector(".main-header");
        if (!cab) return;
        faixa = document.createElement("div");
        faixa.id = "faixa-sem-internet";
        faixa.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i><span></span><button type="button">Enviar agora</button>';
        faixa.querySelector("button").addEventListener("click", () => sincronizar(true));
        cab.after(faixa);
    }
    const n = pendentesNoCelular;
    faixa.querySelector("span").textContent = (semInternet ? "Sem internet. " : "") + (n
        ? `${n} ${n === 1 ? "alteração guardada" : "alterações guardadas"} neste celular, ainda não ${n === 1 ? "enviada" : "enviadas"}.`
        : "Você pode atender normalmente: tudo fica guardado neste celular.");
}

function cobrirTela(texto) {
    let c = document.getElementById("cobertura-envio");
    if (!texto) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement("div"); c.id = "cobertura-envio"; document.body.appendChild(c); }
    c.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i><p></p>';
    c.querySelector("p").textContent = texto;
}

// ---------- envio do que ficou guardado
// Dois celulares sem internet podem criar chamados com o mesmo número: o que chega depois recebe o próximo livre
function acertarNumeros(novos, nuvem) {
    const usados = new Map((nuvem || []).map(t => [t.numero, t.id]));
    const trocas = [];
    novos.forEach(t => {
        if (!usados.has(t.numero) || usados.get(t.numero) === t.id) { usados.set(t.numero, t.id); return; }
        const m = /^(OS-\d{4})(\d+)$/.exec(t.numero) || [null, "OS-2026", "500"];
        let n = Number(m[2]);
        while (usados.has(m[1] + String(n).padStart(3, "0"))) n++;
        const antes = t.numero;
        t.numero = m[1] + String(n).padStart(3, "0");
        usados.set(t.numero, t.id);
        trocas.push(`${antes} passou a ser ${t.numero}`);
    });
    return trocas;
}

const recusadoPeloBanco = (erro, status) => status === 401 || status === 403 || erro.code === "42501" || erro.code === "22023";

// Devolve true se enviou. Falha de conexão vira exceção e o pacote continua guardado.
async function enviarPacote(pacote, nuvem) {
    const mudancas = calcularMudancas(fotografarNuvem(pacote.base), pacote.atual);
    if (!mudancas) { await mudarPacote({ atual: null }); return false; }
    const trocas = mudancas.colecoes.tickets ? acertarNumeros(mudancas.colecoes.tickets.novos, nuvem.tickets) : [];
    const { error, status } = await comPrazo(supabaseClient.rpc("aplicar_mudancas", { p: mudancas }), 90000);
    if (error) {
        if (status === 401 || !recusadoPeloBanco(error, status)) throw error; // sessão vencida não é recusa: tenta de novo
        await mudarPacote({ atual: null, recusado: [...(pacote.recusado || []), { quando: new Date().toISOString(), motivo: error.message, mudancas }] });
        setTimeout(() => uiAlert("O banco não aceitou as alterações guardadas neste celular: " + error.message + " Uma cópia ficou guardada no aparelho. Não saia da conta e avise o administrador."), 400);
        return false;
    }
    await mudarPacote({ base: pacote.atual, atual: null }); // já está na nuvem, mesmo que a leitura seguinte falhe
    const n = contarMudancas(mudancas);
    if (n) setTimeout(() => uiAlert(`Internet de volta: ${n} ${n === 1 ? "alteração enviada" : "alterações enviadas"} com sucesso.` + (trocas.length ? " Número já usado por outro chamado: " + trocas.join("; ") + "." : "")), 400);
    return true;
}

let sincronizando = false, esperarAte = 0;
async function sincronizar(pedidoPelaPessoa) {
    if (!NO_APP || sincronizando || !state.currentUser || (!semInternet && !pendentesNoCelular)) return;
    // Não troca os dados enquanto a pessoa preenche alguma coisa
    const a = document.activeElement;
    if (!pedidoPelaPessoa && (Date.now() < esperarAte || document.querySelector(".modal-overlay.active") || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))) return;
    sincronizando = true;
    try {
        if (!(await temInternet())) {
            if (pedidoPelaPessoa) uiAlert("Ainda sem internet. Suas alterações continuam guardadas neste celular e serão enviadas sozinhas quando a conexão voltar.");
            return;
        }
        if (!pedidoPelaPessoa && document.querySelector(".modal-overlay.active")) return;
        cobrirTela(pendentesNoCelular ? "Enviando o que ficou guardado. Não feche o aplicativo." : "Atualizando os dados.");
        await initDatabase();
        esperarAte = semInternet ? Date.now() + 120000 : 0; // há internet, mas o envio falhou: não insiste sem parar
        if (!usuarioDaSessao()) {
            checkAuth();
            uiAlert("A internet voltou. Entre com a sua senha para enviar o que ficou guardado neste celular.");
            return;
        }
        renderApp();
    } finally {
        cobrirTela("");
        sincronizando = false;
        mostrarConexao();
    }
}

// ---------- entrar sem internet: confere a senha com o último acesso feito neste celular
async function embaralharSenha(senha, sal) {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
    const b = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: 310000 }, k, 256);
    return btoa(String.fromCharCode(...new Uint8Array(b)));
}
const chaveAcesso = email => "acesso:" + String(email).trim().toLowerCase();

async function lembrarAcesso(email, senha, usuario) {
    if (!NO_APP) return;
    const sal = crypto.getRandomValues(new Uint8Array(16));
    await gravarGuarda(chaveAcesso(email), { usuario, sal, senha: await embaralharSenha(senha, sal), quando: Date.now() });
}

async function esquecerAcesso(email, id) {
    if (!NO_APP) return;
    await apagarGuarda(chaveAcesso(email)).catch(() => {});
    if (id) await apagarGuarda("pacote:" + id).catch(() => {});
}

// Devolve o usuário ou null, já com o aviso na tela
async function entrarSemInternet(email, senha) {
    const a = await lerGuarda(chaveAcesso(email)).catch(() => null);
    if (!a) { uiAlert("Sem internet. Para entrar sem conexão, é preciso ter entrado antes neste celular com internet."); return null; }
    if (a.senha !== await embaralharSenha(senha, a.sal)) { uiAlert("E-mail ou senha incorretos."); return null; }
    if (Math.abs(Date.now() - a.quando) > DIAS_SEM_INTERNET * 864e5) {
        uiAlert(`Faz mais de ${DIAS_SEM_INTERNET} dias que este celular não entra com internet. Conecte-se para entrar. O que ficou guardado continua no aparelho.`);
        return null;
    }
    return a.usuario;
}

// ---------- técnicos, para direcionar a OS sem internet
async function listaDeTecnicos() {
    if (!semInternet) {
        const { data, error } = await supabaseClient.from("perfis").select("nome").eq("papel", "tecnico").eq("status", "ativo");
        if (!error) { await mudarPacote({ tecnicos: data }).catch(() => {}); return data; }
        if (!NO_APP) throw error;
    }
    const p = await lerPacote();
    return (p && p.tecnicos) || [];
}

// ---------- aviso de chamado novo: o Android consulta o banco com um código só deste aparelho
const chamadosAbertos = () => state.tickets.filter(t => !["Encerrado", "Concluído", "Cancelado"].includes(t.status))
    .flatMap(t => t.responsavelNome === state.currentUser.nome ? [String(t.id), t.id + ":seu"] : [String(t.id)]);
let avisosLigados = false, tokenEnviado = "";
// Aviso em segundos: guarda no banco o endereço deste celular no Firebase, que o Android entrega alguns instantes depois
async function registrarPush() {
    const token = avisosLigados && !semInternet && NevixaApp.avisosToken ? NevixaApp.avisosToken() : "";
    if (!token || token === tokenEnviado) return;
    const { error } = await supabaseClient.rpc("registrar_push", { p_codigo: NevixaApp.avisosCodigo(), p_token: token });
    if (error) console.warn("Aviso em segundos não ligado:", error.message); else tokenEnviado = token;
}
async function cuidarDosAvisos() {
    if (!NO_APP || semInternet || !state.currentUser || state.currentUser.papel === "cliente" || !window.NevixaApp || !NevixaApp.avisosLigar) return;
    const vistos = JSON.stringify(chamadosAbertos());
    if (avisosLigados) { NevixaApp.avisosVistos(vistos); return registrarPush(); }
    const { error } = await supabaseClient.rpc("registrar_aparelho", { p_codigo: NevixaApp.avisosCodigo() });
    if (error) { console.warn("Avisos de chamado não ligados:", error.message); return; }
    avisosLigados = true;
    NevixaApp.avisosLigar(SUPABASE_URL, SUPABASE_ANON_KEY, vistos);
    [3000, 15000, 60000].forEach(ms => setTimeout(() => registrarPush().catch(() => {}), ms));
}
async function desligarAvisos() {
    if (!NO_APP || !window.NevixaApp || !NevixaApp.avisosLigar) return;
    const codigo = NevixaApp.avisosCodigo();
    NevixaApp.avisosDesligar();
    avisosLigados = false;
    tokenEnviado = "";
    if (!semInternet) await comPrazo(supabaseClient.rpc("remover_aparelho", { p_codigo: codigo }), 8000).catch(() => {});
}

// O toque no aviso abre a lista de chamados, depois do login se for preciso
let irParaChamados = false;
window.abrirChamadosDoAviso = async function () {
    irParaChamados = true;
    // Com o aplicativo já aberto, os dados na tela são de antes do aviso
    if (state.currentUser && !semInternet && !document.querySelector(".modal-overlay.active")) {
        await initDatabase();
        if (!usuarioDaSessao()) { checkAuth(); return; }
        renderApp();
    }
    seguirAviso();
};
function seguirAviso() {
    if (!irParaChamados || !state.currentUser) return;
    irParaChamados = false;
    switchTab("operacoes");
    switchSubTab("chamados");
}

// ---------- ligar tudo
if (NO_APP) {
    setInterval(() => { if (!document.hidden) sincronizar(false); }, 20000);
    window.addEventListener("online", () => sincronizar(false));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sincronizar(false); });
    window.addEventListener("load", () => {
        if (!("serviceWorker" in navigator) || !document.getElementById("login-overlay")) return;
        navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(r => setTimeout(() => {
            const casas = [location.host, "cdn.jsdelivr.net", "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"];
            const lista = [location.origin + "/", ...[...document.scripts].map(s => s.src), ...[...document.querySelectorAll("link[rel=stylesheet],link[rel=icon]")].map(l => l.href),
                ...performance.getEntriesByType("resource").map(p => p.name), ...["logo.svg", "logo-oficial-nevixa-v3.png"].map(f => new URL(f, location.origin).href)]
                .filter(u => { try { const x = new URL(u); return casas.includes(x.host) && !/^\/(auth|rest|storage|realtime|functions)\/|sw\.js/.test(x.pathname); } catch (e) { return false; } });
            r.active.postMessage({ guardar: [...new Set(lista)] });
        }, 1500)).catch(e => console.warn("Telas não guardadas para uso sem internet:", e));
    });
}

// Emite a nota de serviço no Emissor Nacional. Roda na Vercel (Node): o motor das funções do Supabase não aceita
// o tipo de conexão com certificado que o governo usa (o certificado é pedido no meio da conversa TLS 1.2).
// O certificado fica só nas variáveis secretas da Vercel: NFSE_CERT_PFX (arquivo em base64) e NFSE_CERT_SENHA.
// NFSE_AMBIENTE só emite com valor fiscal se for exatamente "producao". Sem isso, tudo vai para o ambiente de testes.
const https = require("https");
const forge = require("./_forge.min.js");
const { NEVIXA, conferir, montar, assinar, compactar, abrir, MOTIVOS, textoDoMotivo, montarCancelamento } = require("./_dps.js");

const SUPABASE = process.env.NFSE_SUPABASE_URL || "https://lwfjnmudtlybnnfgtgag.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3ZmpubXVkdGx5Ym5uZmd0Z2FnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5NTAzNTIsImV4cCI6MjA5ODUyNjM1Mn0.plYp6N1-gQDk3O8mY6IbGcyVyCby0oCg9rGtodD6WK4"; // a mesma chave pública da tela
const AMBIENTE = () => process.env.NFSE_AMBIENTE === "producao" ? "producao" : "teste";
const GOVERNO = { teste: "https://sefin.producaorestrita.nfse.gov.br/SefinNacional", producao: "https://sefin.nfse.gov.br/v2" };
const LOCAL = process.env.NFSE_URL_LOCAL; // só para teste no computador
const urlGoverno = () => LOCAL && /^https:\/\/localhost:\d+$/.test(LOCAL) && !process.env.VERCEL ? LOCAL : GOVERNO[AMBIENTE()];

const falha = (status, mensagem) => Object.assign(new Error(mensagem), { status, usuario: true });

let guardado = null;
function certificado() {
    const pfx = process.env.NFSE_CERT_PFX, senha = process.env.NFSE_CERT_SENHA;
    if (!pfx || !senha) throw falha(503, "O certificado A1 ainda não foi cadastrado.");
    if (!guardado) {
        let bolsa;
        try { bolsa = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(pfx.replace(/\s/g, ""))), senha); }
        catch (e) { throw falha(503, "Não consegui abrir o certificado. Confira o arquivo e a senha cadastrados."); }
        const pegar = tipo => (bolsa.getBags({ bagType: forge.pki.oids[tipo] })[forge.pki.oids[tipo]] || []);
        const chave = [...pegar("pkcs8ShroudedKeyBag"), ...pegar("keyBag")].map(b => b.key).find(Boolean);
        const certs = pegar("certBag").map(b => b.cert).filter(Boolean);
        const meu = chave && certs.find(c => c.publicKey.n && c.publicKey.n.equals(chave.n));
        if (!meu) throw falha(503, "O arquivo cadastrado não tem a chave do certificado A1.");
        const der = c => forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes();
        guardado = {
            chavePem: forge.pki.privateKeyToPem(chave), certBase64: forge.util.encode64(der(meu)),
            cadeia: [meu, ...certs.filter(c => c !== meu)].map(c => forge.pki.certificateToPem(c)).join("\n"),
            nome: String((meu.subject.getField("CN") || {}).value || ""), inicio: meu.validity.notBefore, fim: meu.validity.notAfter
        };
    }
    const agora = new Date();
    if (!guardado.nome.endsWith(":" + NEVIXA.cnpj)) throw falha(503, "O certificado cadastrado não é o e-CNPJ da Nevixa.");
    if (agora > guardado.fim || agora < guardado.inicio) throw falha(503, `O certificado A1 está fora da validade (até ${guardado.fim.toISOString().slice(0, 10).split("-").reverse().join("/")}).`);
    return guardado;
}

// ---------- banco: tudo com o login de quem clicou, nunca com chave de administrador
async function banco(token, funcao, corpo) {
    let r, d;
    try {
        r = await fetch(`${SUPABASE}/rest/v1/rpc/${funcao}`, { method: "POST", headers: { apikey: ANON, Authorization: token, "Content-Type": "application/json" }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(8000) });
        d = await r.json();
    } catch (e) { throw falha(503, "O banco do ERP não respondeu. Tente de novo."); }
    if (!r.ok) throw falha(r.status === 401 ? 401 : r.status === 403 ? 403 : 409, r.status === 401 ? "Entre de novo no ERP." : ["42501", "22023"].includes(d.code) ? d.message : "O banco do ERP recusou o pedido.");
    return d;
}

// ---------- governo
function governo(metodo, caminho, corpo) {
    const c = certificado(), texto = corpo ? JSON.stringify(corpo) : null;
    return new Promise((ok, erro) => {
        const req = https.request(urlGoverno() + caminho, {
            method: metodo, key: c.chavePem, cert: c.cadeia, minVersion: "TLSv1.2", agent: false, ca: LOCAL && !process.env.VERCEL ? process.env.NFSE_CA_LOCAL : undefined,
            headers: { Accept: "application/json", ...(texto ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(texto) } : {}) }
        }, r => {
            const partes = []; let total = 0;
            r.on("data", d => { total += d.length; if (total > 5e6) req.destroy(new Error("resposta grande")); else partes.push(d); });
            r.on("error", erro);
            r.on("end", () => { let d = null; try { d = JSON.parse(Buffer.concat(partes).toString("utf8")); } catch (e) { /* página de erro */ } ok({ status: r.statusCode, dados: d }); });
        });
        const prazo = setTimeout(() => req.destroy(new Error("sem resposta")), 15000);
        req.on("close", () => clearTimeout(prazo)); req.on("error", erro);
        if (texto) req.write(texto); req.end();
    });
}

const campo = (o, nome) => { const k = Object.keys(o || {}).find(x => x.toLowerCase() === nome.toLowerCase()); return k ? o[k] : undefined; };
const errosDe = d => [].concat(campo(d, "erros") || campo(d, "erro") || []).map(e => ({ codigo: String(campo(e, "codigo") || ""), texto: [campo(e, "descricao"), campo(e, "complemento")].filter(Boolean).join(" ") }));

async function concluir(token, e, d) {
    const xml = abrir(campo(d, "nfseXmlGZipB64")), chave = (/<infNFSe[^>]*\bId="NFS([0-9A-Z]{50})"/.exec(xml) || [])[1];
    if (!chave || !xml.includes(`Id="${e.dps_id}"`)) throw new Error("nota devolvida não confere");
    return banco(token, "nfse_gravar", { p_id: e.id, p_situacao: "emitida", p_campos: { chave, nfse_xml: xml } });
}

// O governo já tem uma nota deste pedido? Devolve a emissão concluída, false (não tem) ou null (não deu para saber)
async function procurar(token, e) {
    try {
        const r = await governo("GET", "/dps/" + e.dps_id);
        if (r.status === 404 && r.dados) return false;
        const chave = r.status === 200 && campo(r.dados, "chaveAcesso");
        if (!chave || !/^[0-9A-Z]{50}$/.test(chave)) return null;
        const n = await governo("GET", "/nfse/" + chave);
        return n.status === 200 ? await concluir(token, e, n.dados) : null;
    } catch (x) { if (x.usuario) throw x; console.error("consulta", x.code || x.message); return null; }
}

async function enviar(token, e) {
    let r;
    try { r = await governo("POST", "/nfse", { dpsXmlGZipB64: compactar(e.dps_xml) }); }
    catch (x) { if (x.usuario) throw x; console.error("envio", x.code || x.message); return await procurar(token, e) || e; }
    if ((r.status === 200 || r.status === 201) && campo(r.dados, "nfseXmlGZipB64")) {
        try { return await concluir(token, e, r.dados); }
        catch (x) { console.error("conclusao", x.message); return await procurar(token, e) || e; }
    }
    const erros = errosDe(r.dados);
    // E0014: este mesmo pedido já virou nota. Só recusa quando o governo respondeu com um motivo claro.
    if ([400, 422].includes(r.status) && erros.length && !erros.some(x => x.codigo === "E0014"))
        return banco(token, "nfse_gravar", { p_id: e.id, p_situacao: "recusada", p_campos: { motivo: erros.map(x => `${x.codigo}: ${x.texto}`).join(" | ") } });
    console.error("resposta", r.status, erros.map(x => x.codigo).join());
    return await procurar(token, e) || e;
}

// ---------- cancelamento
// Procura, em qualquer parte da resposta, o evento de cancelamento desta nota e devolve o XML dele
function eventoDe(d, chave) {
    let achado = "";
    const olhar = (v, nivel) => {
        if (achado || nivel > 6 || v == null) return;
        if (typeof v === "object") return Object.values(v).forEach(x => olhar(x, nivel + 1));
        if (typeof v !== "string" || v.length < 200) return;
        let xml = v; if (!v.startsWith("<")) { try { xml = abrir(v); } catch (e) { return; } }
        if (xml.includes(`<chNFSe>${chave}</chNFSe>`) && /<(e101101|e105102|e105104|e305101)[ >]/.test(xml) && /<infEvento[ >]/.test(xml)) achado = xml;
    };
    olhar(d, 0);
    return achado;
}

// Devolve o XML do evento, false (o governo diz que não há) ou null (não deu para saber)
async function procurarCancelamento(chave) {
    let semEvento = false;
    for (const caminho of ["/eventos/101101/1", "/eventos"]) {
        try {
            const r = await governo("GET", `/nfse/${chave}${caminho}`), xml = r.status === 200 && eventoDe(r.dados, chave);
            if (xml) return xml;
            if (r.status === 404 && r.dados) semEvento = true;
        } catch (x) { if (x.usuario) throw x; console.error("consulta evento", x.code || x.message); return null; }
    }
    return semEvento ? false : null;
}

const DICAS = { E0822: "O prazo da prefeitura para cancelar já passou.", E0823: "O valor passa do limite que a prefeitura deixa cancelar direto.", E0824: "A prefeitura não deixa cancelar direto nota sem cliente identificado." };
async function cancelar(token, p, ambiente) {
    const chave = String(p.chave || ""), so = p.acao === "verificar-cancelamento";
    if (p.ambiente !== ambiente) throw falha(409, "O ambiente mudou. Feche e abra a tela de novo.");
    if (!/^[0-9A-Z]{50}$/.test(chave) || !chave.includes(NEVIXA.cnpj)) throw falha(400, "A chave desta nota não é da Nevixa.");
    const codigo = so ? "9" : String(p.codigo || ""), texto = so ? "Cancelada fora do ERP" : textoDoMotivo(p.texto);
    if (!Object.hasOwn(MOTIVOS, codigo)) throw falha(400, "Escolha o motivo do cancelamento.");
    if (texto.length < 15 || texto.length > 255) throw falha(400, "Explique o motivo com 15 a 255 letras.");
    const c = certificado(), confirmar = xml => banco(token, "nfse_cancelar_gravar", { p_chave: chave, p_situacao: "cancelada", p_campos: { evento_xml: xml } });
    const aberto = (await banco(token, "nfse_cancelamentos", { p_ambiente: ambiente })).find(x => x.chave === chave);
    if (aberto && aberto.situacao === "cancelada") return aberto;
    const reservar = xml => banco(token, "nfse_cancelar", { p_chave: chave, p_ambiente: ambiente, p_codigo: codigo, p_texto: texto, p_xml: xml });

    let evento = await procurarCancelamento(chave);
    if (evento) { if (!aberto) await reservar(null); return confirmar(evento); }
    if (so) return { chave, situacao: aberto ? aberto.situacao : "", semCancelamento: evento === false };
    if (evento === null && aberto) throw falha(503, "O governo não respondeu agora. Tente de novo em alguns minutos.");

    const xml = assinar(montarCancelamento({ chave, codigo, texto }, { ambiente }), c), e = await reservar(xml);
    if (e.situacao === "cancelada") return e;
    let r = null;
    try { r = await governo("POST", `/nfse/${chave}/eventos`, { pedidoRegistroEventoXmlGZipB64: compactar(xml) }); }
    catch (x) { if (x.usuario) throw x; console.error("cancelamento", x.code || x.message); }
    evento = r && [200, 201].includes(r.status) ? eventoDe(r.dados, chave) : "";
    if (evento) return confirmar(evento);
    const erros = r ? errosDe(r.dados) : [];
    evento = await procurarCancelamento(chave);
    if (evento) return confirmar(evento);
    // Só vira recusa quando o governo respondeu com um motivo claro
    if (r && [400, 422].includes(r.status) && erros.length)
        return banco(token, "nfse_cancelar_gravar", { p_chave: chave, p_situacao: "recusada", p_campos: { resposta: erros.map(x => `${x.codigo}: ${DICAS[x.codigo] ? DICAS[x.codigo] + " Peça a análise no site do governo." : x.texto}`).join(" | ") } });
    console.error("resposta cancelamento", r && r.status, erros.map(x => x.codigo).join());
    return e;
}
const cancelamentoParaTela = c => ({ chave: c.chave, situacao: c.situacao, codigo: c.codigo, texto: c.texto, resposta: c.resposta, em: c.atualizado_em, semCancelamento: c.semCancelamento });

const paraTela = e => ({ id: e.id, ambiente: e.ambiente, situacao: e.situacao, numeroPedido: e.numero, chave: e.chave, xml: e.nfse_xml, motivo: e.motivo, criadoEm: e.criado_em, pedido: e.pedido });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function tratar(req) {
    if (req.method !== "POST") throw falha(405, "Pedido não aceito.");
    const token = req.headers.authorization || "", p = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {}, ambiente = AMBIENTE();
    if (!/^Bearer [\w.-]+$/.test(token)) throw falha(401, "Entre de novo no ERP.");
    const lista = await banco(token, "nfse_listar", { p_ambiente: ambiente }); // também confere quem é o usuário

    if (p.acao === "situacao") {
        let cancelamentos = null; // null: o banco ainda não tem o 12_cancelamento.sql, e a tela esconde o botão
        try { cancelamentos = (await banco(token, "nfse_cancelamentos", { p_ambiente: ambiente })).map(cancelamentoParaTela); } catch (e) { if (e.status === 401 || e.status === 503) throw e; }
        const base = { ambiente, emissoes: lista.map(paraTela), cancelamentos };
        try { return { ...base, pronto: true, validade: certificado().fim.toISOString().slice(0, 10) }; }
        catch (e) { if (!e.usuario) throw e; return { ...base, pronto: false, motivo: e.message }; }
    }
    if (p.acao === "cancelar" || p.acao === "verificar-cancelamento") return cancelamentoParaTela(await cancelar(token, p, ambiente));
    if (!UUID.test(p.id || "")) throw falha(400, "Pedido incompleto.");

    if (p.acao === "emitir") {
        if (p.ambiente !== ambiente) throw falha(409, "O ambiente de emissão mudou. Feche e abra a tela de novo.");
        const nota = conferir(p.nota), c = certificado();
        if (ambiente === "producao" && montar(nota, { ambiente, numero: 1 }).competencia >= "2027-01-01" && process.env.NFSE_REGRAS_2027 !== "conferidas")
            throw falha(409, "As regras de 2027 (IBS e CBS) ainda não foram conferidas no ERP. Emita pelo site do governo.");
        let e = await banco(token, "nfse_reservar", { p_id: p.id, p_ambiente: ambiente, p_pedido: nota });
        if (e.situacao === "enviando") return paraTela(await procurar(token, e) || e);
        if (e.situacao !== "reservada") return paraTela(e);
        const dps = montar(nota, { ambiente, numero: e.numero });
        // Guarda o pedido assinado ANTES de enviar: se a resposta se perder, dá para descobrir o que houve
        e = await banco(token, "nfse_gravar", { p_id: e.id, p_situacao: "enviando", p_campos: { dps_id: dps.id, dps_xml: assinar(dps, c) } });
        return paraTela(await enviar(token, e));
    }

    const e = lista.find(x => x.id === p.id);
    if (!e) throw falha(404, "Emissão não encontrada.");
    if (e.situacao !== "enviando") return paraTela(e);
    const achada = await procurar(token, e);
    if (achada) return paraTela(achada);
    if (p.acao === "verificar") return { ...paraTela(e), semNota: achada === false };
    if (achada === null) throw falha(503, "O governo não respondeu agora. Tente de novo em alguns minutos.");
    if (p.acao === "reenviar") return paraTela(await enviar(token, await banco(token, "nfse_reservar", { p_id: e.id, p_ambiente: ambiente, p_pedido: e.pedido })));
    if (p.acao === "desistir") {
        if (Date.now() - new Date(e.atualizado_em) < 10 * 60000) throw falha(409, "Espere 10 minutos do envio para desistir: a nota ainda pode sair.");
        return paraTela(await banco(token, "nfse_gravar", { p_id: e.id, p_situacao: "recusada", p_campos: { motivo: "O usuário desistiu. O governo não tinha nota deste pedido." } }));
    }
    throw falha(400, "Pedido não aceito.");
}

module.exports = async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.status(200).json(await tratar(req)); }
    catch (e) {
        if (!e.usuario) console.error("erro", e.message);
        res.status(e.status || (e.usuario ? 400 : 500)).json({ erro: e.usuario ? e.message : "Algo falhou na emissão. Use Verificar antes de tentar de novo." });
    }
};
module.exports.config = { maxDuration: 60 };

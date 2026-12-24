// ==========================================================================
// EMITIR NOTA DE SERVIÇO (NFS-e, Emissor Nacional)
// Monta a nota a partir das OS e lança no ERP pelo XML oficial. NÃO envia nada ao governo: quem emite é o usuário, no site.
// CNPJ, endereço e pagamento de cada hospital vêm da última nota lançada por XML; nada disso fica neste arquivo, que é público.
// ==========================================================================
const EMISSAO = {
    cnpj: "63591634000186",
    limite: 2000,
    // Na ordem das etapas do site: [etapa, [campo, resposta]...]
    codigos: [
        ["Pessoas", ["Preencher as informações IBS/CBS", "Sim"], ["Destinatário é o próprio adquirente", "Sim"], ["Emitir como", "Prestador/Fornecedor"], ["Intermediário", "Não informado"]],
        ["Serviço", ["Código do serviço", "14.02.01.000 - Assistência técnica"], ["Item da NBS", "120018200 - Manutenção de equipamentos médico-hospitalares"],
            ["Situação tributária", "000 - Tributação integral"], ["Classificação tributária", "000001 - Tributadas integralmente pelo IBS e CBS"], ["Indicador da operação", "050102 - Serviço feito fora da sede da Nevixa"]],
        ["Valores", ["Tributação do ISSQN", "Operação tributável, incidência em Santana/AP"], ["Regime especial de tributação", "Nenhum"], ["Exigibilidade suspensa, retenção, benefício e dedução do ISSQN", "Não, nas quatro perguntas"],
            ["Situação do PIS/COFINS/CSLL", "07 - Operação isenta da contribuição"], ["Contribuições sociais", "0 - PIS/COFINS/CSLL não retidos"], ["Tributos aproximados", "Federal 0% · Estadual 0% · Municipal 5%"]]
    ],
    complemento: "Documento emitido por ME optante simples nacional. Não gera direito a crédito fiscal de IPI. Valor de ISS recolhido pelo regime unificado. Prestação de serviço conforme CNAE 33.12-1-03 e Item 14.02 da LC 116/03.",
    pagamento: "Pagamento via Pix, chave CNPJ 63.591.634/0001-86, Nevixa Engenharia Comércio & Serviços LTDA."
};
const OS_FECHADA = ["Encerrado", "Concluído"];
const RASCUNHO_NOTA = "nevixa_nota_rascunho"; // começa com nevixa_: some ao sair da conta
let xmlDaNota = null;      // { dados, arquivo } da nota lida
let textoMexido = false;   // o usuário editou a descrição: não refazer sozinho

const soNumeros = v => String(v || "").replace(/\D/g, "");
const semAcento = v => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const mostrarCnpj = v => soNumeros(v).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const elNota = id => document.getElementById("emi-" + id);
const podeEmitir = () => !!state.currentUser && ["admin", "financeiro"].includes(state.currentUser.papel);

// ---------- leitura do XML
function lerXmlNfse(texto) {
    const doc = new DOMParser().parseFromString(texto, "text/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("Este arquivo não é um XML válido.");
    const achar = (pai, caminho) => caminho.split(">").reduce((no, nome) => no && [...no.children].find(f => f.localName === nome), pai);
    const ler = (pai, caminho) => { const n = achar(pai, caminho); return n ? n.textContent.trim() : ""; };
    const raiz = doc.documentElement;
    if (["nfeProc", "NFe"].includes(raiz.localName)) throw new Error("Este é o XML de uma nota de peça (NF-e). Por enquanto a leitura é só da nota de serviço; lance esta em Nova Nota Fiscal.");
    const inf = raiz.localName === "NFSe" && achar(raiz, "infNFSe"), dps = inf && achar(inf, "DPS>infDPS");
    if (!dps) throw new Error("Este XML não é de uma nota de serviço do Emissor Nacional.");
    const toma = achar(dps, "toma"), valor = Number(ler(dps, "valores>vServPrest>vServ"));
    const n = {
        chave: (inf.getAttribute("Id") || "").replace(/^NFS/, ""), numero: ler(inf, "nNFSe"),
        emissao: (ler(dps, "dhEmi") || ler(inf, "dhProc")).slice(0, 10), competencia: ler(dps, "dCompet"),
        emitente: ler(inf, "emit>CNPJ"), telefone: ler(inf, "emit>fone"), teste: ler(dps, "tpAmb") !== "1",
        valor, liquido: Number(ler(inf, "valores>vLiq")) || valor, descricao: ler(dps, "serv>cServ>xDescServ"),
        codigo: ler(dps, "serv>cServ>cTribNac"), nbs: ler(dps, "serv>cServ>cNBS"), indicador: ler(dps, "IBSCBS>cIndOp"),
        cst: ler(dps, "IBSCBS>valores>trib>CST"), classe: ler(dps, "IBSCBS>valores>trib>cClassTrib"),
        issRetido: !["", "1"].includes(ler(dps, "valores>trib>tribMun>tpRetISSQN")),
        cidade: ler(inf, "xLocPrestacao"), substitui: ler(dps, "subst>chSubstda"),
        tomador: toma ? {
            cnpj: ler(toma, "CNPJ") || ler(toma, "CPF"), nome: ler(toma, "xNome"), cep: ler(toma, "end>endNac>CEP"),
            endereco: [ler(toma, "end>xLgr"), ler(toma, "end>nro"), ler(toma, "end>xCpl"), ler(toma, "end>xBairro")].filter(Boolean).join(", ")
        } : { cnpj: "", nome: "", cep: "", endereco: "" }
    };
    if (!/^\d{50}$|^\d+[A-Z0-9]*$/.test(n.chave) || !/^\d+$/.test(n.numero) || !(n.valor > 0) || !/^\d{4}-\d\d-\d\d$/.test(n.emissao)) throw new Error("O XML está incompleto: faltam número, chave, data ou valor.");
    if (n.emitente !== EMISSAO.cnpj) throw new Error("Esta nota não foi emitida pela Nevixa. CNPJ do emitente: " + (mostrarCnpj(n.emitente) || "não informado") + ".");
    if (n.teste) throw new Error("Esta nota é do ambiente de testes e não tem valor fiscal. Ela não será lançada.");
    return n;
}

// ---------- o que o ERP já sabe
const notasPorXml = () => state.invoices.filter(i => i.fiscal).sort((a, b) => String(b.dataEmissao).localeCompare(String(a.dataEmissao)));
const ultimaNotaDe = hospital => notasPorXml().find(i => semAcento(i.cliente) === semAcento(hospital));
const numeroPuro = v => { const m = /(\d+)/.exec(String(v || "")); return m ? String(Number(m[1])) : ""; };
const osFaturadas = () => new Set(state.invoices.filter(i => i.status !== "Cancelado").flatMap(i => i.osIds || []));

function osParaFaturar(hospital) {
    const ja = osFaturadas();
    return state.tickets.filter(t => OS_FECHADA.includes(t.status) && !ja.has(t.id) && semAcento(t.hospital) === semAcento(hospital))
        .sort((a, b) => String(b.dataFimAtendimento || b.dataAbertura).localeCompare(String(a.dataFimAtendimento || a.dataAbertura)));
}

// A OS guarda só o nome do equipamento. Com dois iguais no mesmo hospital não dá para saber qual é: não inventa a série.
function equipamentoDaOs(t) {
    const iguais = state.equipments.filter(e => semAcento(e.cliente) === semAcento(t.hospital) && semAcento(e.nome) === semAcento(t.equipamento));
    return iguais.length === 1 ? iguais[0] : null;
}

function montarDescricao(lista, hospital, garantia, pagamento) {
    const vazio = v => !v || /^(n\/?a|s\/?n|-+)$/i.test(String(v).trim());
    const ponto = v => { v = String(v).replace(/\s+/g, " ").trim(); return /[.!?]$/.test(v) ? v : v + "."; };
    const partes = lista.map(t => {
        const e = equipamentoDaOs(t);
        return {
            nome: t.equipamento + (e && !vazio(e.serial) ? `, nº de série ${e.serial}` : "") + (e && !vazio(e.tag) ? `, TAG ${e.tag}` : ""),
            servico: /^Manutenção Preventiva Automática \(/.test(t.descricaoServico || "") ? "" : (t.descricaoServico || "").replace(/\s+/g, " ").trim()
        };
    });
    const tipos = [...new Set(lista.map(t => String(t.tipo || "").toLowerCase()))];
    const NOMES = { preventiva: "Manutenção preventiva", corretiva: "Manutenção corretiva", "calibração": "Calibração", "instalação": "Instalação" };
    const abertura = tipos.length === 1 && NOMES[tipos[0]] || "Serviços de manutenção";
    let texto = "";
    if (partes.length === 1) texto = `${abertura} em ${partes[0].nome}, unidade ${hospital}.` + (partes[0].servico ? ` Serviços executados: ${ponto(partes[0].servico)}` : "");
    else if (partes.length) texto = `${abertura} em ${partes.length} equipamentos da unidade ${hospital}. ` + partes.map((p, i) => `${i + 1}) ${p.nome}${p.servico ? ": " + ponto(p.servico) : "."}`).join(" ");
    if (garantia > 0) texto += ` Garantia de ${garantia} ${garantia === 1 ? "mês" : "meses"} sobre os serviços executados.`;
    return (texto + (pagamento ? " " + ponto(pagamento) : "")).trim();
}

// ---------- tela
const osMarcadas = () => { const ids = new Set([...document.querySelectorAll("#emi-os input:checked")].map(c => c.value)); return state.tickets.filter(t => ids.has(t.id)); };

function refazerTexto(forcar) {
    if (xmlDaNota || (textoMexido && !forcar)) return contarTexto();
    textoMexido = false;
    const lista = osMarcadas();
    elNota("descricao").value = lista.length ? montarDescricao(lista, elNota("hospital").value.trim(), parseInt(elNota("garantia").value) || 0, elNota("pagamento").value.trim()) : "";
    contarTexto();
}

function contarTexto() {
    const n = elNota("descricao").value.length, c = elNota("contador");
    c.textContent = `${n} de ${EMISSAO.limite} caracteres` + (n > EMISSAO.limite ? ": o site não aceita, encurte o texto" : "");
    c.classList.toggle("text-danger", n > EMISSAO.limite);
    mostrarAvisosNota();
}

function desenharOs(marcadas = []) {
    const hospital = elNota("hospital").value.trim(), caixa = elNota("os"), lista = hospital ? osParaFaturar(hospital) : [];
    caixa.innerHTML = lista.length ? "" : `<p class="text-muted">${hospital ? "Nenhuma OS encerrada sem nota neste hospital. Você pode escrever a descrição à mão." : "Escolha o hospital para ver as OS encerradas."}</p>`;
    lista.forEach(t => {
        const rotulo = document.createElement("label"), marca = document.createElement("input"), texto = document.createElement("span"), menor = document.createElement("small");
        rotulo.className = "emi-os-item"; marca.type = "checkbox"; marca.value = t.id; marca.checked = marcadas.includes(t.id);
        texto.textContent = `${t.numero} · ${t.equipamento}`;
        menor.textContent = `${t.tipo} · ${formatDate(String(t.dataFimAtendimento || t.dataAbertura || "").slice(0, 10))}` + (equipamentoDaOs(t) ? "" : " · série não identificada, complete no texto");
        texto.appendChild(menor); rotulo.append(marca, texto); caixa.appendChild(rotulo);
    });
}

function preencherTomador(t, cidade) {
    elNota("cnpj").value = mostrarCnpj(t && t.cnpj) || (t && t.cnpj) || "";
    elNota("tomador").value = t && t.nome || "";
    elNota("endereco").value = t && t.endereco || "";
    elNota("cep").value = t && t.cep || "";
    elNota("cidade").value = cidade || "";
}

function trocarHospital() {
    const ultima = ultimaNotaDe(elNota("hospital").value.trim());
    desenharOs();
    if (!xmlDaNota) {
        preencherTomador(ultima && ultima.fiscal.tomador, ultima && ultima.fiscal.cidade);
        elNota("origem").textContent = ultima ? `Dados da nota ${ultima.numeroNota}, de ${formatDate(ultima.dataEmissao)}. Confira antes de emitir.` : "Ainda não há nota lançada por XML deste hospital: preencha uma vez, e o ERP guarda quando você lançar o XML.";
        refazerTexto();
    }
    mostrarAvisosNota();
}

function avisosDaNota() {
    const a = [], x = xmlDaNota && xmlDaNota.dados, texto = elNota("descricao").value;
    if (/\d\.?\d{1,2}:\d{2}\b/.test(texto) && /conta\s+\d+[.\s]*\d{1,2}:\d{2}/i.test(texto)) a.push("Há um horário colado no número da conta, no texto do pagamento.");
    // Mesmo aparelho cobrado há pouco: pode ser serviço novo, pode ser cobrança em dobro
    const recentes = state.invoices.filter(i => i.status !== "Cancelado" && !(x && numeroPuro(i.numeroNota) === x.numero) && Date.now() - new Date(i.dataEmissao + "T12:00") < 45 * 864e5);
    const series = [...new Set(state.equipments.map(e => String(e.serial || "").trim()).filter(s => s.length >= 5 && texto.includes(s)))];
    series.forEach(s => recentes.filter(i => String(i.descricao || "").includes(s)).forEach(i => a.push(`A série ${s} já está na nota ${i.numeroNota}, de ${formatDate(i.dataEmissao)}. Confira se não é cobrança em dobro.`)));
    if (!x) return a;
    if (x.telefone && soNumeros(x.telefone).length < 11) a.push("O telefone da Nevixa nesta nota está incompleto. Corrija no Emissor Nacional para as próximas.");
    if (x.substitui) a.push("Esta nota substitui outra. Marque a antiga como cancelada no ERP.");
    if (x.issRetido) a.push("O ISS desta nota foi retido pelo cliente, diferente do padrão. O valor a receber pode ser menor.");
    if (x.liquido !== x.valor) a.push(`Valor líquido de ${formatCurrency(x.liquido)}, menor que o da nota. O ERP lança o valor cheio.`);
    const fora = [["código do serviço", x.codigo, "140201"], ["NBS", x.nbs, "120018200"], ["indicador da operação", x.indicador, "050102"], ["CST", x.cst, "000"], ["classificação", x.classe, "000001"]].filter(([, v, p]) => v !== p);
    if (fora.length) a.push("Diferente do padrão da Nevixa: " + fora.map(([n, v]) => `${n} ${v || "vazio"}`).join(", ") + ".");
    const noErp = notasComNumero(x), soma = noErp.reduce((t, i) => t + (Number(i.valorTotal) || 0), 0);
    if (noErp.length && Math.abs(soma - x.valor) > 0.02) a.push(`No ERP a nota ${x.numero} está com ${formatCurrency(soma)}, mas o XML diz ${formatCurrency(x.valor)}. Confira se é a mesma nota.`);
    const p = xmlDaNota.preparada;
    if (p.cnpj && p.cnpj !== x.tomador.cnpj) a.push("O CNPJ do cliente na nota é diferente do que estava preparado aqui.");
    if (p.valor && Math.abs(p.valor - x.valor) > 0.009) a.push(`Você tinha preparado ${formatCurrency(p.valor)}, mas a nota saiu com ${formatCurrency(x.valor)}.`);
    return a;
}

function mostrarAvisosNota() {
    const caixa = elNota("avisos"), lista = avisosDaNota();
    caixa.innerHTML = ""; caixa.style.display = lista.length ? "" : "none";
    lista.forEach(t => { const p = document.createElement("p"); p.textContent = t; caixa.appendChild(p); });
}

const CAMPOS_NOTA = ["hospital", "cnpj", "tomador", "endereco", "cep", "cidade", "valor", "garantia", "pagamento", "descricao"];
function guardarRascunho() {
    if (xmlDaNota) return;
    try { localStorage.setItem(RASCUNHO_NOTA, JSON.stringify({ campos: Object.fromEntries(CAMPOS_NOTA.map(c => [c, elNota(c).value])), os: osMarcadas().map(t => t.id), textoMexido })); } catch (e) { /* sem espaço: só perde o rascunho */ }
}

function modoXml() {
    const x = xmlDaNota && xmlDaNota.dados, iguais = x ? notasComNumero(x) : [];
    ["cnpj", "tomador", "endereco", "cep", "cidade", "valor", "pagamento", "descricao"].forEach(c => { elNota(c).readOnly = !!x; });
    document.getElementById("modal-emitir").classList.toggle("com-xml", !!x);
    elNota("lida").textContent = x ? `Nota ${x.numero} lida: ${formatCurrency(x.valor)}, emitida em ${formatDate(x.emissao)}.` + (iguais.length ? " Ela já está no ERP: vou só completar com o XML e as OS, sem mudar valor, status nem impostos." : "") : "";
    elNota("lancar").textContent = iguais.length ? "Completar nota no ERP" : "Lançar nota no ERP";
    elNota("grupo-status").style.display = x && !iguais.length ? "" : "none";
}

function limparNota() {
    xmlDaNota = null; textoMexido = false;
    CAMPOS_NOTA.forEach(c => { elNota(c).value = ""; });
    elNota("garantia").value = "3";
    const comPagamento = notasPorXml().find(i => i.fiscal.pagamento);
    elNota("pagamento").value = comPagamento ? comPagamento.fiscal.pagamento : EMISSAO.pagamento;
    elNota("xml").value = ""; elNota("status").value = "Pendente"; elNota("impostos").checked = true;
    elNota("origem").textContent = "";
    desenharOs(); modoXml(); contarTexto();
}

function abrirEmissao() {
    if (!podeEmitir()) return;
    const nomes = new Map();
    [...state.equipments.map(e => e.cliente), ...state.tickets.map(t => t.hospital), ...state.invoices.map(i => i.cliente)].filter(Boolean).forEach(n => { if (!nomes.has(semAcento(n))) nomes.set(semAcento(n), n.trim()); });
    const opcoes = document.getElementById("emi-hospitais"); opcoes.innerHTML = "";
    [...nomes.values()].sort((a, b) => a.localeCompare(b)).forEach(n => { const o = document.createElement("option"); o.value = n; opcoes.appendChild(o); });
    limparNota();
    let r = null; try { r = JSON.parse(localStorage.getItem(RASCUNHO_NOTA)); } catch (e) { /* rascunho estragado */ }
    if (r && r.campos && r.campos.hospital) {
        CAMPOS_NOTA.forEach(c => { elNota(c).value = r.campos[c] || ""; });
        textoMexido = !!r.textoMexido; desenharOs(r.os || []); contarTexto();
        elNota("origem").textContent = "Rascunho recuperado. Confira antes de emitir.";
    }
    openModal("modal-emitir");
}

const notasComNumero = x => state.invoices.filter(i => numeroPuro(i.numeroNota) === x.numero && i.status !== "Cancelado");

async function receberXml(arquivo) {
    if (!arquivo) return;
    try {
        if (arquivo.size > 1048576) throw new Error("Arquivo grande demais para ser o XML de uma nota.");
        const x = lerXmlNfse(await arquivo.text());
        const repetida = state.invoices.find(i => i.fiscal && i.fiscal.chave === x.chave);
        if (repetida) throw new Error(`Este XML já foi lançado na nota ${repetida.numeroNota}.`);
        const marcadas = osMarcadas().map(t => t.id), antes = elNota("hospital").value.trim();
        const preparada = { cnpj: soNumeros(elNota("cnpj").value), valor: parseCurrencyBR(elNota("valor").value) };
        xmlDaNota = { dados: x, arquivo, preparada };
        // Hospital: pelo CNPJ de notas anteriores, pela nota já lançada ou pelo nome escrito no texto. Na dúvida, o usuário escolhe.
        const doCnpj = notasPorXml().find(i => x.tomador.cnpj && i.fiscal.tomador.cnpj === x.tomador.cnpj);
        const doTexto = [...document.querySelectorAll("#emi-hospitais option")].map(o => o.value).filter(n => n.length > 5 && semAcento(x.descricao).includes(semAcento(n)));
        const jaLancada = notasComNumero(x)[0];
        const hospital = jaLancada ? jaLancada.cliente : antes || (doCnpj && doCnpj.cliente) || (doTexto.length === 1 ? doTexto[0] : "");
        elNota("hospital").value = hospital;
        desenharOs(semAcento(hospital) === semAcento(antes) ? marcadas : []);
        preencherTomador(x.tomador, x.cidade);
        elNota("valor").value = formatInputCurrency(x.valor);
        elNota("descricao").value = x.descricao;
        const garantia = /garantia de (\d{1,2}) m[eê]s/i.exec(x.descricao), pagamento = /(?:dados para )?pagamento(?: via|:)[\s\S]*$/i.exec(x.descricao);
        elNota("garantia").value = garantia ? garantia[1] : "";
        elNota("pagamento").value = pagamento ? pagamento[0].replace(/\s+/g, " ").trim() : "";
        elNota("origem").textContent = hospital ? "Dados lidos do XML." : "Escolha de qual hospital é esta nota.";
        modoXml(); contarTexto();
    } catch (e) {
        uiAlert(e.message || "Não consegui ler este arquivo.");
    } finally { elNota("xml").value = ""; }
}

async function lancarNota() {
    if (!xmlDaNota || !podeEmitir()) return;
    const x = xmlDaNota.dados, hospital = elNota("hospital").value.trim(), botao = elNota("lancar");
    if (!hospital) return uiAlert("Escolha de qual hospital é esta nota.");
    if (typeof semInternet !== "undefined" && semInternet) return uiAlert("Para guardar o XML é preciso internet. Tente de novo quando a conexão voltar.");
    const marcadas = osMarcadas();
    botao.disabled = true;
    try {
        const caminho = `notas/${Date.now()}_${Math.random().toString(36).substring(2, 12)}.xml`;
        const { error } = await supabaseClient.storage.from("arquivos-nevixa").upload(caminho, xmlDaNota.arquivo, { contentType: "text/xml" });
        if (error) throw new Error("O XML não foi guardado e a nota não foi lançada: " + error.message);
        const fiscal = {
            chave: x.chave, competencia: x.competencia, cidade: x.cidade, tomador: x.tomador, pagamento: elNota("pagamento").value,
            xmlUrl: supabaseClient.storage.from("arquivos-nevixa").getPublicUrl(caminho).data.publicUrl
        };
        const osIds = marcadas.map(t => t.id), garantiaMeses = parseInt(elNota("garantia").value) || 0;
        const existentes = notasComNumero(x); // confere de novo: outra pessoa pode ter lançado enquanto a tela estava aberta
        if (existentes.length) {
            existentes.forEach(i => { i.fiscal = fiscal; i.garantiaMeses = garantiaMeses; if (osIds.length) i.osIds = [...new Set([...(i.osIds || []), ...osIds])]; });
            addAuditLog("Nota Fiscal Completada", `XML ligado à nota ${x.numero}`);
        } else {
            const eq = marcadas.map(equipamentoDaOs).find(Boolean) || state.equipments.filter(e => String(e.serial || "").length >= 5 && x.descricao.includes(e.serial))[0];
            const nota = {
                id: generateUUID(), numeroNota: x.numero, dataEmissao: x.emissao, equipamentoId: eq ? eq.id : (marcadas[0] ? marcadas[0].equipamento : "Diversos"), cliente: hospital,
                descricao: x.descricao, valorTotal: x.valor, status: elNota("status").value, calcularImpostos: elNota("impostos").checked,
                isMisto: false, valorPecas: 0, valorServicos: 0, arquivoUrl: null, osIds, garantiaMeses, fiscal
            };
            state.invoices.push(nota);
            sincronizarImpostosNota(nota.id, nota.numeroNota, nota.dataEmissao, nota.valorTotal, nota.calcularImpostos);
            addAuditLog("Nota Fiscal Cadastrada", `Nota ${x.numero} lançada pelo XML para ${hospital} - Valor: ${formatCurrency(x.valor)}`);
        }
        await saveStateToLocalStorage();
        localStorage.removeItem(RASCUNHO_NOTA);
        closeModal("modal-emitir"); renderApp();
        uiAlert(existentes.length ? `Nota ${x.numero} completada com o XML.` : `Nota ${x.numero} lançada: ${formatCurrency(x.valor)}.`);
    } catch (e) { uiAlert(e.message || "Não foi possível lançar a nota."); } finally { botao.disabled = false; }
}

async function copiarTexto(texto, botao) {
    try { await navigator.clipboard.writeText(texto); }
    catch (e) {
        const t = document.createElement("textarea"); t.value = texto; botao.after(t); t.select();
        const foi = document.execCommand("copy"); t.remove();
        if (!foi) return uiAlert("Não consegui copiar. Selecione o texto e copie à mão.");
    }
    const icone = botao.querySelector("i"); icone.className = "fa-solid fa-check"; setTimeout(() => { icone.className = "fa-regular fa-copy"; }, 1500);
}

document.addEventListener("DOMContentLoaded", () => {
    if (!document.getElementById("modal-emitir")) return;
    const botaoCopiar = pegar => { const b = document.createElement("button"); b.type = "button"; b.className = "emi-copiar"; b.title = "Copiar"; b.setAttribute("aria-label", "Copiar"); b.innerHTML = '<i class="fa-regular fa-copy"></i>'; b.addEventListener("click", () => { copiarTexto(pegar(), b); }); return b; };
    document.querySelectorAll("#modal-emitir [data-copiar]").forEach(r => { const campo = document.getElementById(r.htmlFor); r.appendChild(botaoCopiar(() => campo.id === "emi-cnpj" || campo.id === "emi-cep" ? soNumeros(campo.value) : campo.value)); });
    EMISSAO.codigos.forEach(([etapa, ...itens]) => {
        const t = document.createElement("h5"); t.textContent = etapa; elNota("codigos").appendChild(t);
        itens.forEach(([nome, valor]) => {
            const l = document.createElement("div"), n = document.createElement("span"), v = document.createElement("strong");
            n.textContent = nome; v.textContent = valor; l.append(n, v); elNota("codigos").appendChild(l);
        });
    });
    const c = document.createElement("div"), cn = document.createElement("span"), ct = document.createElement("small");
    cn.textContent = "Informações complementares (etapa Serviço)"; cn.appendChild(botaoCopiar(() => EMISSAO.complemento)); ct.textContent = EMISSAO.complemento; c.className = "larga"; c.append(cn, ct); elNota("codigos").appendChild(c);

    document.getElementById("btn-emitir-nota").addEventListener("click", abrirEmissao);
    elNota("hospital").addEventListener("change", () => { trocarHospital(); guardarRascunho(); });
    elNota("os").addEventListener("change", () => { refazerTexto(); guardarRascunho(); });
    ["garantia", "pagamento"].forEach(i => elNota(i).addEventListener("input", () => { refazerTexto(); guardarRascunho(); }));
    elNota("descricao").addEventListener("input", () => { textoMexido = true; contarTexto(); guardarRascunho(); });
    ["cnpj", "tomador", "endereco", "cep", "cidade", "valor"].forEach(i => elNota(i).addEventListener("input", guardarRascunho));
    elNota("refazer").addEventListener("click", () => { refazerTexto(true); guardarRascunho(); });
    elNota("limpar").addEventListener("click", () => { localStorage.removeItem(RASCUNHO_NOTA); limparNota(); });
    elNota("xml").addEventListener("change", e => receberXml(e.target.files[0]));
    elNota("lancar").addEventListener("click", lancarNota);
    const solta = elNota("solta");
    ["dragover", "dragleave", "drop"].forEach(ev => solta.addEventListener(ev, e => { e.preventDefault(); solta.classList.toggle("arrastando", ev === "dragover"); if (ev === "drop") receberXml(e.dataTransfer.files[0]); }));
});

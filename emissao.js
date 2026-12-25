// ==========================================================================
// EMITIR NOTA DE SERVIÇO (NFS-e, Emissor Nacional)
// Monta a nota a partir das OS, envia ao governo pela função /api/nota (só depois da conferência do usuário) e lança no ERP pelo XML oficial.
// Sem o certificado cadastrado na Vercel, o envio fica escondido e a tela serve para copiar os dados para o site.
// CNPJ, endereço e pagamento de cada hospital vêm da última nota lançada por XML; nada disso fica neste arquivo, que é público.
// ==========================================================================
const EMISSAO = {
    cnpj: "63591634000186",
    limite: 2000,
    municipios: { "1600105": "Amapá", "1600204": "Calçoene", "1600212": "Cutias", "1600238": "Ferreira Gomes", "1600253": "Itaubal", "1600279": "Laranjal do Jari", "1600303": "Macapá", "1600402": "Mazagão", "1600501": "Oiapoque", "1600154": "Pedra Branca do Amapari", "1600535": "Porto Grande", "1600550": "Pracuúba", "1600600": "Santana", "1600055": "Serra do Navio", "1600709": "Tartarugalzinho", "1600808": "Vitória do Jari" }, // códigos do IBGE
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
            endereco: [ler(toma, "end>xLgr"), ler(toma, "end>nro"), ler(toma, "end>xCpl"), ler(toma, "end>xBairro")].filter(Boolean).join(", "),
            partes: { lgr: ler(toma, "end>xLgr"), nro: ler(toma, "end>nro"), cpl: ler(toma, "end>xCpl"), bairro: ler(toma, "end>xBairro"), cMun: ler(toma, "end>endNac>cMun") }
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

// Há cadastros com o nome do aparelho no campo da série: esse texto não pode sair na nota como nº de série
const serieDe = e => { const s = String(e.serial || "").trim(); return !s || semAcento(s) === semAcento(e.nome) || /^(n\/?a|s\/?n|-+)$/i.test(s) ? "" : s; };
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
            nome: t.equipamento + (e && serieDe(e) ? `, nº de série ${serieDe(e)}` : "") + (e && !vazio(e.tag) ? `, TAG ${e.tag}` : ""),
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
        menor.textContent = `${t.tipo} · ${formatDate(String(t.dataFimAtendimento || t.dataAbertura || "").slice(0, 10))}` + (equipamentoDaOs(t) && serieDe(equipamentoDaOs(t)) ? "" : " · série não identificada, complete no texto");
        texto.appendChild(menor); rotulo.append(marca, texto); caixa.appendChild(rotulo);
    });
}

function preencherTomador(t, cidade) {
    elNota("cnpj").value = mostrarCnpj(t && t.cnpj) || (t && t.cnpj) || "";
    elNota("tomador").value = t && t.nome || "";
    elNota("endereco").value = t && t.endereco || "";
    elNota("cep").value = t && t.cep || "";
    cidadeDoServico(cidade, true);
    cidadeDoCliente(t && t.partes && t.partes.cMun || codigoCidade(cidade));
}

// ---------- busca do cliente pelo CNPJ: cópias públicas do cadastro da Receita. Só o CNPJ sai do ERP
const cnpjValido = v => {
    const n = soNumeros(v); if (!/^\d{14}$/.test(n) || /^(\d)\1+$/.test(n)) return false;
    const dv = t => { let p = t - 7, s = 0; for (let i = 0; i < t; i++) { s += n[i] * p--; if (p < 2) p = 9; } s %= 11; return s < 2 ? 0 : 11 - s; };
    return dv(12) === +n[12] && dv(13) === +n[13];
};
const CONSULTAS_CNPJ = [
    ["https://brasilapi.com.br/api/cnpj/v1/", d => ({ cnpj: d.cnpj, nome: d.razao_social, tipo: d.descricao_tipo_de_logradouro, lgr: d.logradouro, nro: d.numero, cpl: d.complemento, bairro: d.bairro, cep: d.cep, cMun: d.codigo_municipio_ibge, cidade: d.municipio, uf: d.uf, situacao: d.descricao_situacao_cadastral })],
    ["https://publica.cnpj.ws/cnpj/", d => { const e = d.estabelecimento || {}, c = e.cidade || {}; return { cnpj: e.cnpj, nome: d.razao_social, tipo: e.tipo_logradouro, lgr: e.logradouro, nro: e.numero, cpl: e.complemento, bairro: e.bairro, cep: e.cep, cMun: c.ibge_id, cidade: c.nome, uf: (e.estado || {}).sigla, situacao: e.situacao_cadastral }; }]
];

async function consultarCnpj(cnpj) {
    let inexistente = false;
    for (const [url, ler] of CONSULTAS_CNPJ) {
        try {
            const r = await fetch(url + cnpj, { signal: AbortSignal.timeout(8000), credentials: "omit", referrerPolicy: "no-referrer" });
            if (r.status === 404) { inexistente = true; continue; }
            if (!r.ok) continue;
            const d = ler(await r.json());
            // A vírgula separa as partes do endereço na tela: não pode sobrar dentro de uma delas
            Object.keys(d).forEach(k => { d[k] = String(d[k] == null ? "" : d[k]).replace(/[\s,]+/g, " ").trim(); });
            if (soNumeros(d.cnpj).padStart(14, "0") === cnpj && d.nome) return d;
        } catch (e) { /* tenta a próxima */ }
    }
    throw new Error(inexistente ? "Não achei este CNPJ no cadastro da Receita. Confira os números." : "A consulta de CNPJ não respondeu. Tente de novo em um minuto ou preencha à mão.");
}

async function buscarCliente() {
    const cnpj = soNumeros(elNota("cnpj").value), hospital = elNota("hospital").value, aviso = elNota("busca-aviso"); if (fecharConferencia.manter) return;
    aviso.classList.remove("text-danger");
    if (!cnpjValido(cnpj)) { aviso.textContent = ""; throw new Error("Este CNPJ não é válido. Confira os números."); }
    if (typeof semInternet !== "undefined" && semInternet) throw new Error("Sem internet. Tente de novo quando a conexão voltar.");
    aviso.textContent = "Buscando na Receita...";
    let d;
    try { d = await consultarCnpj(cnpj); } catch (e) { aviso.textContent = ""; throw e; }
    // Trocou o cliente ou soltou um XML enquanto buscava: não mistura os dados
    if (xmlDaNota || fecharConferencia.manter || soNumeros(elNota("cnpj").value) !== cnpj || elNota("hospital").value !== hospital) { aviso.textContent = ""; return; }
    const lgr = d.tipo && !semAcento(d.lgr).startsWith(semAcento(d.tipo) + " ") ? `${d.tipo} ${d.lgr}` : d.lgr;
    elNota("cnpj").value = mostrarCnpj(cnpj);
    elNota("tomador").value = d.nome;
    elNota("endereco").value = [lgr, soNumeros(d.nro) || d.nro ? d.nro : "SN", d.cpl, d.bairro].filter(Boolean).join(", ");
    elNota("cep").value = soNumeros(d.cep).padStart(d.cep ? 8 : 0, "0").replace(/^(\d{5})(\d{3})$/, "$1-$2");
    cidadeDoCliente(/^[1-5]\d{6}$/.test(d.cMun) ? d.cMun : "");
    // Sugere a cidade do CNPJ, sem mexer no que a pessoa escolheu
    if (!elNota("cidade").value || elNota("cidade").value === cidadeSugerida) { cidadeSugerida = EMISSAO.municipios[d.cMun] || ""; cidadeDoServico(cidadeSugerida); }
    const falta = [["o endereço", lgr], ["o bairro", d.bairro], ["o CEP", d.cep]].filter(x => !x[1]).map(x => x[0]);
    const inativo = d.situacao && semAcento(d.situacao) !== "ativa";
    aviso.classList.toggle("text-danger", !!(inativo || falta.length));
    aviso.textContent = `${inativo ? `Atenção: a situação deste CNPJ na Receita é ${d.situacao.toUpperCase()}. ` : ""}Dados da Receita${d.cidade ? `: ${d.cidade}/${d.uf}` : ""}. ${falta.length ? `No cadastro falta ${falta.join(" e ")}: complete. ` : ""}Confira também a cidade onde o serviço foi feito.`;
    elNota("origem").textContent = "";
    fecharConferencia(); guardarRascunho(); mostrarAvisosNota();
}

function trocarHospital() {
    elNota("busca-aviso").textContent = "";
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
    const series = [...new Set(state.equipments.map(serieDe).filter(s => s.length >= 5 && texto.includes(s)))];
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

// ---------- envio ao governo
let envioNota = null; // { ambiente, pronto, motivo, validade, emissoes }
// Aceita "Ferreira Gomes", "Ferreira Gomes -AP", "Macapá/AP", "Santana (Amapá)". A cidade Amapá sozinha continua valendo
const codigoCidade = nome => {
    const c = semAcento(nome).replace(/[\s,.()\/–-]+/g, " ").trim().replace(/ (ap|amapa)$/, "");
    return Object.keys(EMISSAO.municipios).find(k => semAcento(EMISSAO.municipios[k]) === c) || "";
};
const NOME_AMBIENTE = { teste: "ambiente de testes, sem valor fiscal", producao: "nota real, com valor fiscal" };

// Lista das cidades do Amapá. "manter" guarda uma cidade de fora, que só aparece ao ler o XML de uma nota pronta
let cidadeSugerida = "";
function cidadeDoServico(nome, manter) {
    const s = elNota("cidade"), certa = EMISSAO.municipios[codigoCidade(nome)] || (manter && nome) || ""; s.innerHTML = "";
    const op = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; s.appendChild(o); };
    op("", "Escolha"); Object.values(EMISSAO.municipios).forEach(c => op(c, c));
    if (certa && ![...s.options].some(o => o.value === certa)) op(certa, certa);
    s.value = certa;
}

function cidadeDoCliente(codigo) {
    const s = elNota("cidade-cliente"); s.innerHTML = "";
    const op = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; s.appendChild(o); };
    op("", "Escolha"); Object.entries(EMISSAO.municipios).forEach(([v, t]) => op(v, t));
    if (codigo && !EMISSAO.municipios[codigo]) op(codigo, `Código IBGE ${codigo}`);
    s.value = codigo || "";
}

// "Rua, número, complemento, bairro" -> partes. Se o texto é o da última nota, usa as partes exatas do XML.
function partesDoEndereco() {
    const texto = elNota("endereco").value.trim(), ultima = ultimaNotaDe(elNota("hospital").value.trim()), t = ultima && ultima.fiscal.tomador;
    if (t && t.partes && t.endereco === texto) return t.partes;
    const p = texto.split(",").map(x => x.trim()).filter(Boolean);
    return p.length < 3 ? { lgr: "", nro: "", cpl: "", bairro: "" } : { lgr: p[0], nro: p[1], cpl: p.slice(2, -1).join(", "), bairro: p[p.length - 1] };
}

async function chamarNota(corpo) {
    if (typeof semInternet !== "undefined" && semInternet) throw new Error("Sem internet. Tente de novo quando a conexão voltar.");
    const { data } = await supabaseClient.auth.getSession();
    if (!data.session) throw new Error("Entre de novo no ERP.");
    let r, d;
    try { r = await fetch("/api/nota", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token }, body: JSON.stringify(corpo) }); d = await r.json(); }
    catch (e) { throw Object.assign(new Error("Fiquei sem resposta. A nota pode ter sido emitida: use Verificar antes de tentar de novo."), { semResposta: true }); }
    if (!r.ok) throw new Error(d.erro || "Não foi possível falar com a emissão.");
    return d;
}

async function carregarEnvio() {
    try { envioNota = await chamarNota({ acao: "situacao" }); } catch (e) { envioNota = null; }
    desenharEnvio();
}

function desenharEnvio() {
    const caixa = elNota("envio"), v = envioNota, pendentes = elNota("pendentes");
    caixa.style.display = v && v.pronto ? "" : "none";
    document.getElementById("modal-emitir").classList.toggle("com-envio", !!(v && v.pronto));
    elNota("ambiente").textContent = !v ? "" : v.pronto ? (v.ambiente === "producao" ? "" : "Modo de teste: a nota vai para o ambiente de testes do governo e não tem valor fiscal.") : "";
    elNota("enviar").textContent = v && v.ambiente === "producao" ? "Conferir e emitir" : "Conferir e emitir teste";
    const dias = v && v.validade ? Math.ceil((new Date(v.validade + "T12:00") - Date.now()) / 864e5) : 999;
    elNota("validade").textContent = dias <= 30 ? `O certificado A1 vence em ${formatDate(v.validade)}. Renove antes disso.` : "";
    pendentes.innerHTML = "";
    const lancadas = new Set(state.invoices.map(i => i.fiscal && i.fiscal.chave).filter(Boolean));
    const canceladas = new Map(((v && v.cancelamentos) || []).map(c => [c.chave, c]));
    (v ? v.emissoes : []).filter(e => e.situacao !== "emitida" || (e.ambiente === "producao" && !lancadas.has(e.chave) && (canceladas.get(e.chave) || {}).situacao !== "cancelada")).forEach(e => {
        const linha = document.createElement("div"), texto = document.createElement("p"), quem = `${e.pedido.tomador.nome}, ${formatCurrency(e.pedido.centavos / 100)}`;
        const botao = (nome, acao) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn btn-outline btn-sm"; b.textContent = nome; b.addEventListener("click", () => comBotao(b, acao)); linha.appendChild(b); };
        linha.appendChild(texto);
        if (e.situacao === "emitida") { texto.textContent = `Nota emitida e ainda não lançada no ERP: ${quem}.`; botao("Lançar no ERP", () => usarNotaEmitida(e)); }
        else if (e.situacao === "reservada") texto.textContent = `Pedido não enviado: ${quem}. Ele é liberado sozinho em 10 minutos.`;
        else {
            texto.textContent = e.semNota ? `O governo não tem nota deste pedido: ${quem}. Você pode enviar de novo o mesmo pedido ou desistir.` : `Sem resposta do governo: ${quem}. Verifique antes de emitir outra.`;
            botao("Verificar", () => acaoNota("verificar", e));
            if (e.semNota) { botao("Enviar de novo", () => acaoNota("reenviar", e)); botao("Desistir", () => acaoNota("desistir", e)); }
        }
        pendentes.appendChild(linha);
    });
    // Cancelamento sem resposta, ou confirmado pelo governo e ainda não marcado no ERP
    canceladas.forEach(c => {
        const inv = state.invoices.find(i => i.fiscal && i.fiscal.chave === c.chave);
        if (v.ambiente !== "producao" || !inv || (c.situacao === "cancelada" && inv.fiscal.cancelada)) return;
        const linha = document.createElement("div"), texto = document.createElement("p"), b = document.createElement("button");
        texto.textContent = c.situacao === "cancelada" ? `A nota ${inv.numeroNota} foi cancelada no governo e ainda não está marcada no ERP.` : `Cancelamento da nota ${inv.numeroNota} sem resposta do governo.`;
        b.type = "button"; b.className = "btn btn-outline btn-sm"; b.textContent = c.situacao === "cancelada" ? "Marcar no ERP" : "Verificar";
        b.addEventListener("click", () => comBotao(b, async () => resultadoDoCancelamento(c.situacao === "cancelada" ? c : await chamarNota({ acao: "verificar-cancelamento", ambiente: v.ambiente, chave: c.chave }), inv)));
        linha.append(texto, b); pendentes.appendChild(linha);
    });
    const testes = v && v.ambiente === "teste" ? v.emissoes.filter(e => e.situacao === "emitida" && e.xml).slice(0, 3) : [];
    elNota("testes").style.display = testes.length ? "" : "none"; elNota("testes-lista").innerHTML = "";
    testes.forEach(e => {
        const linha = document.createElement("div"), texto = document.createElement("p"), c = canceladas.get(e.chave), fim = c && c.situacao === "cancelada", n = numeroDoXml(e.xml);
        texto.textContent = `Nota de teste ${n}: ${e.pedido.tomador.nome}, ${formatCurrency(e.pedido.centavos / 100)}${fim ? ". Cancelada." : c ? ". Cancelamento sem resposta." : ""}`; linha.appendChild(texto);
        const botao = (nome, acao) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn btn-outline btn-sm"; b.textContent = nome; b.addEventListener("click", () => comBotao(b, acao)); linha.appendChild(b); };
        botao("PDF", async () => { DANFSE.baixar(e.xml, { situacao: fim ? "CANCELADA" : "", cidades: EMISSAO.municipios }); });
        if (!fim && v.cancelamentos) botao("Testar cancelamento", async () => abrirCancelamento({ chave: e.chave, numero: n, cliente: e.pedido.tomador.nome, valor: e.pedido.centavos / 100, teste: true }));
        elNota("testes-lista").appendChild(linha);
    });
}
const numeroDoXml = xml => (/<nNFSe>(\d+)</.exec(xml) || [])[1] || "";

// ---------- PDF e cancelamento, a partir dos detalhes da nota
let notaAberta = null, notaCancelando = null;
function mostrarBotoesFiscais(inv) {
    const f = inv.fiscal || {}, pdf = document.getElementById("btn-pdf-nota"), can = document.getElementById("btn-cancelar-nota");
    notaAberta = inv.id;
    pdf.style.display = f.xmlUrl ? "inline-block" : "none";
    can.style.display = f.chave && !f.cancelada && podeEmitir() ? "inline-block" : "none";
}

async function baixarPdfDaNota() {
    const inv = state.invoices.find(i => i.id === notaAberta);
    if (!inv || !inv.fiscal || !inv.fiscal.xmlUrl) return;
    let xml;
    try { const r = await fetch(inv.fiscal.xmlUrl); if (!r.ok) throw 0; xml = await r.text(); }
    catch (e) { throw new Error("Não consegui abrir o XML guardado desta nota. Confira a internet e tente de novo."); }
    if (!xml.includes(`"NFS${inv.fiscal.chave}"`)) throw new Error("O XML guardado não é o desta nota.");
    DANFSE.baixar(xml, { situacao: inv.fiscal.cancelada ? "CANCELADA" : "", cidades: EMISSAO.municipios });
}

async function pedirCancelamento() {
    const inv = state.invoices.find(i => i.id === notaAberta);
    if (!inv || !inv.fiscal || !podeEmitir()) return;
    envioNota = await chamarNota({ acao: "situacao" });
    if (!envioNota.pronto) throw new Error("O cancelamento pelo ERP precisa do certificado. " + (envioNota.motivo || ""));
    if (!envioNota.cancelamentos) throw new Error("O cancelamento pelo ERP ainda não foi ativado no banco. Cancele no site do governo.");
    if (envioNota.ambiente !== "producao") throw new Error("O ERP está no modo de teste e não cancela notas reais. Cancele esta nota no site do governo.");
    abrirCancelamento({ id: inv.id, chave: inv.fiscal.chave, numero: numeroPuro(inv.numeroNota), cliente: inv.cliente, valor: inv.valorTotal, recebida: inv.status === "Recebido" });
}

const elCan = id => document.getElementById("can-" + id);
function abrirCancelamento(n) {
    notaCancelando = n;
    elCan("ambiente").textContent = n.teste ? "Modo de teste: esta nota não tem valor fiscal." : "";
    elCan("resumo").innerHTML = ""; elCan("aviso").innerHTML = "";
    [["Nota", n.numero], ["Cliente", n.cliente], ["Valor", formatCurrency(n.valor)]].forEach(([a, b]) => { const d = document.createElement("div"), s = document.createElement("span"), t = document.createElement("strong"); s.textContent = a; t.textContent = b; d.append(s, t); elCan("resumo").appendChild(d); });
    ["O cancelamento não pode ser desfeito. Para cobrar o serviço, será preciso emitir outra nota.", ...(n.teste ? [] : ["Se o cliente já recebeu esta nota, avise antes de cancelar."]), ...(n.recebida ? ["Esta nota está como recebida. Confira com o contador se há valor a devolver."] : [])].forEach(t => { const p = document.createElement("p"); p.textContent = t; elCan("aviso").appendChild(p); });
    elCan("codigo").value = ""; elCan("texto").value = ""; elCan("numero").value = ""; elCan("numero-rotulo").textContent = `Digite ${n.numero} para confirmar`;
    elCan("enviar").textContent = n.teste ? "Cancelar nota de teste" : `Cancelar nota ${n.numero}`;
    conferirCancelamento(); openModal("modal-cancelar-nota");
}

function conferirCancelamento() {
    const t = elCan("texto").value.trim().length;
    elCan("conta").textContent = t < 15 ? `Faltam ${15 - t} letras.` : `${t} de 255.`;
    elCan("enviar").disabled = !notaCancelando || !elCan("codigo").value || t < 15 || numeroPuro(elCan("numero").value) !== notaCancelando.numero;
}

async function enviarCancelamento(acao) {
    const n = notaCancelando;
    if (!n || !podeEmitir()) return;
    const inv = n.id && state.invoices.find(i => i.id === n.id), nome = elCan("enviar").textContent;
    if (acao === "cancelar") elCan("enviar").textContent = "Enviando ao governo...";
    try { await resultadoDoCancelamento(await chamarNota({ acao, ambiente: envioNota.ambiente, chave: n.chave, codigo: elCan("codigo").value, texto: elCan("texto").value.trim() }), inv); }
    catch (e) { throw e.semResposta ? new Error("Fiquei sem resposta. A nota pode ter sido cancelada: use Conferir e marcar no ERP em alguns minutos.") : e; }
    finally { elCan("enviar").textContent = nome; }
}

async function resultadoDoCancelamento(c, inv) {
    if (c.situacao === "recusada") return uiAlert(`O governo não cancelou a nota. ${c.resposta || ""}`);
    if (c.situacao !== "cancelada") return uiAlert(c.semCancelamento ? "O governo diz que esta nota não está cancelada." : "O governo ainda não respondeu. Use Conferir e marcar no ERP em alguns minutos.");
    if (envioNota && envioNota.cancelamentos) envioNota.cancelamentos = [c, ...envioNota.cancelamentos.filter(x => x.chave !== c.chave)];
    if (inv) {
        inv.status = "Cancelado"; inv.calcularImpostos = false;
        inv.fiscal = { ...inv.fiscal, cancelada: { em: c.em, codigo: c.codigo, motivo: c.texto } };
        // Nota cancelada não gera imposto. O que já foi pago continua no caixa, para o contador compensar
        state.transactions = state.transactions.filter(t => !(t.notaFiscalId === inv.id && t.isImpostoAuto === true && t.status === "Pendente"));
        addAuditLog("Nota Fiscal Cancelada", `Nota ${inv.numeroNota} cancelada no governo: ${c.texto}`);
        await saveStateToLocalStorage(); renderApp(); updateInvoiceDetailsModal(inv.id);
    }
    closeModal("modal-cancelar-nota"); desenharEnvio();
    uiAlert(inv ? `Nota ${inv.numeroNota} cancelada no governo e no ERP. As OS dela ficaram livres para outra nota.` : "Teste aprovado: o governo cancelou a nota de teste.");
}

async function comBotao(b, acao) { b.disabled = true; try { await acao(); } catch (e) { uiAlert(e.message || "Não foi possível concluir."); } finally { b.disabled = false; } }

async function acaoNota(acao, e) { await resultadoDaNota(await chamarNota({ acao, id: e.id })); }

async function resultadoDaNota(e) {
    if (envioNota) envioNota.emissoes = [e, ...envioNota.emissoes.filter(x => x.id !== e.id)].filter(x => x.situacao !== "recusada");
    desenharEnvio();
    if (e.situacao === "recusada") return uiAlert(`Nenhuma nota foi emitida. ${e.motivo || ""}`);
    if (e.situacao !== "emitida") return uiAlert(e.semNota ? "O governo ainda não tem nota deste pedido. Se você acabou de enviar, espere um pouco e verifique de novo." : "O governo ainda não respondeu. Não emita outra: use Verificar em alguns minutos.");
    if (e.ambiente === "producao") return usarNotaEmitida(e);
    const numero = (/<nNFSe>(\d+)</.exec(e.xml) || [])[1];
    uiAlert(`Teste aprovado: o governo gerou a nota de teste ${numero || ""}, sem valor fiscal. Ela não entra no ERP.`);
}

// Nota real emitida: segue o mesmo caminho do XML solto na tela, e já lança
async function usarNotaEmitida(e) {
    if (xmlDaNota) limparNota();
    await receberXml(new File([e.xml], `nota-${e.chave}.xml`, { type: "text/xml" }));
    if (!xmlDaNota || xmlDaNota.dados.chave !== e.chave) return;
    const os = new Set(e.pedido.osIds || []);
    document.querySelectorAll("#emi-os input").forEach(c => { c.checked = os.has(c.value); });
    if (elNota("hospital").value.trim()) await lancarNota();
    else uiAlert(`Nota ${xmlDaNota.dados.numero} emitida. Escolha o hospital e toque em Lançar nota no ERP.`);
}

function lerPedido() {
    const erro = m => { throw new Error(m); }, partes = partesDoEndereco(), valor = parseCurrencyBR(elNota("valor").value);
    if (!elNota("hospital").value.trim()) erro("Escolha o hospital.");
    if (!(valor > 0)) erro("Preencha o valor do serviço.");
    if (soNumeros(elNota("cnpj").value).length !== 14) erro("Preencha o CNPJ do cliente.");
    if (!elNota("tomador").value.trim()) erro("Preencha o nome que está no CNPJ.");
    if (!partes.lgr || !partes.nro || !partes.bairro) erro("Escreva o endereço assim: rua, número, bairro.");
    if (soNumeros(elNota("cep").value).length !== 8) erro("Preencha o CEP do cliente.");
    if (!elNota("cidade-cliente").value) erro("Escolha a cidade do cliente.");
    const local = codigoCidade(elNota("cidade").value);
    if (!local) erro("Escolha a cidade onde o serviço foi feito.");
    const descricao = elNota("descricao").value.trim();
    if (descricao.length < 15) erro("Escreva a descrição do serviço.");
    if (descricao.length > EMISSAO.limite) erro("A descrição passou de 2.000 caracteres.");
    return {
        tomador: { cnpj: soNumeros(elNota("cnpj").value), nome: elNota("tomador").value.trim(), cep: soNumeros(elNota("cep").value), cMun: elNota("cidade-cliente").value, lgr: partes.lgr, nro: partes.nro, cpl: partes.cpl || "", bairro: partes.bairro },
        cLocPrestacao: local, centavos: Math.round(valor * 100), descricao, osIds: osMarcadas().map(t => t.id)
    };
}

let pedidoConferido = null;
function conferirNota() {
    const nota = lerPedido(), t = nota.tomador, caixa = elNota("resumo");
    pedidoConferido = { acao: "emitir", id: crypto.randomUUID(), ambiente: envioNota.ambiente, nota };
    caixa.innerHTML = "";
    [["Tipo", NOME_AMBIENTE[envioNota.ambiente]], ["Cliente", `${t.nome}, CNPJ ${mostrarCnpj(t.cnpj)}`],
        ["Endereço", `Rua: ${t.lgr} · Nº: ${t.nro}${t.cpl ? " · Complemento: " + t.cpl : ""} · Bairro: ${t.bairro} · CEP ${t.cep} · ${EMISSAO.municipios[t.cMun] || "código " + t.cMun}`],
        ["Serviço feito em", EMISSAO.municipios[nota.cLocPrestacao]], ["Valor", formatCurrency(nota.centavos / 100)],
        ["Impostos", "Padrão Nevixa: Simples, código 14.02.01, ISS não retido"], ["OS", nota.osIds.length ? osMarcadas().map(o => o.numero).join(", ") : "Nenhuma marcada"], ["Descrição", nota.descricao]]
        .forEach(([n, v]) => { const d = document.createElement("div"), a = document.createElement("span"), b = document.createElement("strong"); a.textContent = n; b.textContent = v; d.append(a, b); caixa.appendChild(d); });
    elNota("confirmar").textContent = envioNota.ambiente === "producao" ? `Emitir nota de ${formatCurrency(nota.centavos / 100)}` : "Emitir nota de teste";
    elNota("conferencia").style.display = ""; elNota("conferencia").scrollIntoView({ block: "nearest" }); elNota("confirmar").focus({ preventScroll: true });
}
function fecharConferencia() { pedidoConferido = null; elNota("conferencia").style.display = "none"; }

async function emitirNota() {
    const p = pedidoConferido;
    if (!p || !podeEmitir()) return;
    elNota("confirmar").textContent = "Enviando ao governo..."; elNota("voltar").disabled = true;
    try { fecharConferencia.manter = true; await resultadoDaNota(await chamarNota(p)); }
    catch (e) { await carregarEnvio(); throw e; }
    finally { fecharConferencia.manter = false; elNota("voltar").disabled = false; fecharConferencia(); }
}

const CAMPOS_NOTA = ["hospital", "cnpj", "tomador", "endereco", "cep", "cidade", "cidade-cliente", "valor", "garantia", "pagamento", "descricao"];
function guardarRascunho() {
    if (xmlDaNota) return;
    try { localStorage.setItem(RASCUNHO_NOTA, JSON.stringify({ campos: Object.fromEntries(CAMPOS_NOTA.map(c => [c, elNota(c).value])), os: osMarcadas().map(t => t.id), textoMexido })); } catch (e) { /* sem espaço: só perde o rascunho */ }
}

function modoXml() {
    const x = xmlDaNota && xmlDaNota.dados, iguais = x ? notasComNumero(x) : [];
    ["cnpj", "tomador", "endereco", "cep", "valor", "pagamento", "descricao"].forEach(c => { elNota(c).readOnly = !!x; });
    elNota("cidade").disabled = !!x;
    document.getElementById("modal-emitir").classList.toggle("com-xml", !!x);
    elNota("lida").textContent = x ? `Nota ${x.numero} lida: ${formatCurrency(x.valor)}, emitida em ${formatDate(x.emissao)}.` + (iguais.length ? " Ela já está no ERP: vou só completar com o XML e as OS, sem mudar valor, status nem impostos." : "") : "";
    elNota("lancar").textContent = iguais.length ? "Completar nota no ERP" : "Lançar nota no ERP";
    elNota("grupo-status").style.display = x && !iguais.length ? "" : "none";
}

function limparNota() {
    xmlDaNota = null; textoMexido = false; cidadeSugerida = ""; cidadeDoCliente(""); cidadeDoServico(""); fecharConferencia();
    CAMPOS_NOTA.forEach(c => { elNota(c).value = ""; });
    elNota("garantia").value = "3";
    const comPagamento = notasPorXml().find(i => i.fiscal.pagamento);
    elNota("pagamento").value = comPagamento ? comPagamento.fiscal.pagamento : EMISSAO.pagamento;
    elNota("xml").value = ""; elNota("status").value = "Pendente"; elNota("impostos").checked = true;
    elNota("origem").textContent = ""; elNota("busca-aviso").textContent = "";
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
        cidadeDoServico(r.campos.cidade);
        textoMexido = !!r.textoMexido; desenharOs(r.os || []); contarTexto();
        elNota("origem").textContent = "Rascunho recuperado. Confira antes de emitir.";
    }
    openModal("modal-emitir");
    envioNota = null; desenharEnvio(); carregarEnvio();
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
    document.getElementById("btn-pdf-nota").addEventListener("click", e => comBotao(e.currentTarget, baixarPdfDaNota));
    document.getElementById("btn-cancelar-nota").addEventListener("click", e => comBotao(e.currentTarget, pedirCancelamento));
    ["codigo", "texto", "numero"].forEach(i => elCan(i).addEventListener("input", conferirCancelamento));
    elCan("enviar").addEventListener("click", e => comBotao(e.currentTarget, () => enviarCancelamento("cancelar")).then(conferirCancelamento));
    elCan("verificar").addEventListener("click", e => comBotao(e.currentTarget, () => enviarCancelamento("verificar-cancelamento")));
    elNota("hospital").addEventListener("change", () => { trocarHospital(); guardarRascunho(); });
    elNota("os").addEventListener("change", () => { refazerTexto(); guardarRascunho(); });
    ["garantia", "pagamento"].forEach(i => elNota(i).addEventListener("input", () => { refazerTexto(); guardarRascunho(); }));
    elNota("descricao").addEventListener("input", () => { textoMexido = true; contarTexto(); guardarRascunho(); });
    ["cnpj", "tomador", "endereco", "cep", "valor"].forEach(i => elNota(i).addEventListener("input", guardarRascunho));
    elNota("cidade").addEventListener("change", guardarRascunho);
    elNota("buscar").addEventListener("click", e => comBotao(e.currentTarget, buscarCliente));
    elNota("cnpj").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); if (!elNota("buscar").disabled) elNota("buscar").click(); } });
    elNota("cnpj").addEventListener("input", () => { elNota("busca-aviso").textContent = ""; });
    elNota("refazer").addEventListener("click", () => { refazerTexto(true); guardarRascunho(); });
    elNota("limpar").addEventListener("click", () => { localStorage.removeItem(RASCUNHO_NOTA); limparNota(); });
    elNota("xml").addEventListener("change", e => receberXml(e.target.files[0]));
    elNota("lancar").addEventListener("click", lancarNota);
    elNota("enviar").addEventListener("click", e => comBotao(e.currentTarget, conferirNota));
    elNota("confirmar").addEventListener("click", e => comBotao(e.currentTarget, emitirNota));
    elNota("voltar").addEventListener("click", fecharConferencia);
    elNota("cidade-cliente").addEventListener("change", guardarRascunho);
    // Mudou algo depois de conferir: precisa conferir de novo
    document.querySelector("#modal-emitir .modal-body").addEventListener("input", () => { if (pedidoConferido && !fecharConferencia.manter) fecharConferencia(); });
    const solta = elNota("solta");
    ["dragover", "dragleave", "drop"].forEach(ev => solta.addEventListener(ev, e => { e.preventDefault(); solta.classList.toggle("arrastando", ev === "dragover"); if (ev === "drop") receberXml(e.dataTransfer.files[0]); }));
});

// Monta e assina a DPS (o pedido da nota de serviço) no padrão nacional, leiaute 1.02.
// A ordem dos campos segue notas reais da Nevixa feitas no Emissor Nacional.
const crypto = require("crypto"), zlib = require("zlib");
const NS = "http://www.sped.fazenda.gov.br/nfse", DS = "http://www.w3.org/2000/09/xmldsig#", C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
const NEVIXA = { cnpj: "63591634000186", cMun: "1600600", fone: "96984034257", email: "nevixaengenharia@gmail.com" };
const COMPLEMENTO = "Documento emitido por ME optante simples nacional. Não gera direito a crédito fiscal de IPI. Valor de ISS recolhido pelo regime unificado. Prestação de serviço conforme CNAE 33.12-1-03 e Item 14.02 da LC 116/03.";
const SERIE = "1"; // sistema próprio usa de 1 a 49999; a 70000 é do site do governo

const limpo = v => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f\ufffe\uffff]+/g, " ").replace(/ {2,}/g, " ").trim();
const esc = v => limpo(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tag = (nome, v) => `<${nome}>${v}</${nome}>`;

function cnpjValido(c) {
    if (!/^\d{14}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
    const dv = n => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += c[i] * p--; if (p < 2) p = 9; } return s % 11 < 2 ? 0 : 11 - s % 11; };
    return dv(12) === +c[12] && dv(13) === +c[13];
}

const agoraBrasilia = (ms = Date.now()) => new Date(ms - 3 * 36e5).toISOString().slice(0, 19) + "-03:00";

// Devolve a nota limpa ou lança um erro que o usuário entende
function conferir(n) {
    const erro = m => { throw Object.assign(new Error(m), { usuario: true }); };
    if (!n || typeof n !== "object" || !n.tomador) erro("Pedido incompleto.");
    const t = n.tomador, r = {
        tomador: { cnpj: String(t.cnpj || "").replace(/\D/g, ""), nome: limpo(t.nome), cep: String(t.cep || "").replace(/\D/g, ""), cMun: String(t.cMun || ""), lgr: limpo(t.lgr), nro: limpo(t.nro), cpl: limpo(t.cpl), bairro: limpo(t.bairro) },
        cLocPrestacao: String(n.cLocPrestacao || ""), centavos: n.centavos, descricao: limpo(n.descricao),
        osIds: Array.isArray(n.osIds) ? [...new Set(n.osIds.map(String))].slice(0, 100) : []
    };
    if (!cnpjValido(r.tomador.cnpj)) erro("O CNPJ do cliente não é válido.");
    if (r.tomador.cnpj === NEVIXA.cnpj) erro("O CNPJ do cliente é o da própria Nevixa.");
    if (!r.tomador.nome || r.tomador.nome.length > 150) erro("Confira o nome do cliente.");
    if (!/^\d{8}$/.test(r.tomador.cep)) erro("O CEP do cliente precisa ter 8 números.");
    if (!/^[1-5]\d{6}$/.test(r.tomador.cMun)) erro("Escolha a cidade do cliente.");
    if (!r.tomador.lgr || !r.tomador.nro || !r.tomador.bairro) erro("Escreva o endereço do cliente assim: rua, número, bairro.");
    if (r.tomador.lgr.length > 255 || r.tomador.nro.length > 60 || r.tomador.cpl.length > 156 || r.tomador.bairro.length > 60) erro("O endereço do cliente está longo demais.");
    if (!/^16\d{5}$/.test(r.cLocPrestacao)) erro("Escolha em qual cidade do Amapá o serviço foi feito.");
    if (!Number.isSafeInteger(r.centavos) || r.centavos <= 0 || r.centavos > 1e11) erro("O valor da nota não é válido.");
    if (r.descricao.length < 15) erro("A descrição do serviço está curta demais.");
    if (r.descricao.length > 2000) erro("A descrição passou de 2.000 caracteres.");
    return r;
}

function montar(n, { ambiente, numero, quando = Date.now() - 60000 }) {
    const t = n.tomador, dhEmi = agoraBrasilia(quando), id = `DPS${NEVIXA.cMun}2${NEVIXA.cnpj}${SERIE.padStart(5, "0")}${String(numero).padStart(15, "0")}`;
    const corpo = tag("tpAmb", ambiente === "producao" ? 1 : 2) + tag("dhEmi", dhEmi) + tag("verAplic", "NevixaERP_1.0") + tag("serie", SERIE) + tag("nDPS", numero)
        + tag("dCompet", dhEmi.slice(0, 10)) + tag("tpEmit", 1) + tag("finNFSe", 0) + tag("cLocEmi", NEVIXA.cMun)
        + tag("prest", tag("CNPJ", NEVIXA.cnpj) + tag("fone", NEVIXA.fone) + tag("email", NEVIXA.email) + tag("regTrib", tag("opSimpNac", 3) + tag("regApTribSN", 1) + tag("regEspTrib", 0)))
        + tag("toma", tag("CNPJ", t.cnpj) + tag("xNome", esc(t.nome)) + tag("end", tag("endNac", tag("cMun", t.cMun) + tag("CEP", t.cep)) + tag("xLgr", esc(t.lgr)) + tag("nro", esc(t.nro)) + (t.cpl ? tag("xCpl", esc(t.cpl)) : "") + tag("xBairro", esc(t.bairro))))
        + tag("indDest", 0)
        + tag("serv", tag("locPrest", tag("cLocPrestacao", n.cLocPrestacao)) + tag("cServ", tag("cTribNac", "140201") + tag("cNBS", "120018200") + tag("xDescServ", esc(n.descricao))) + tag("infoCompl", tag("xInfComp", esc(COMPLEMENTO))))
        + tag("valores", tag("vServPrest", tag("vServ", (n.centavos / 100).toFixed(2)))
            + tag("trib", tag("tribMun", tag("tribISSQN", 1) + tag("tpRetISSQN", 1)) + tag("tribFed", tag("piscofins", tag("CST", "07") + tag("tpRetPisCofins", 0)))
                + tag("totTrib", tag("pTotTrib", tag("pTotTribFed", "0.00") + tag("pTotTribEst", "0.00") + tag("pTotTribMun", "5.00")))))
        + tag("IBSCBS", tag("indFinal", 0) + tag("cIndOp", "050102") + tag("valores", tag("trib", tag("CST", "000") + tag("cClassTrib", "000001"))));
    return { id, corpo, competencia: dhEmi.slice(0, 10) };
}

// O XML já nasce na forma canônica (sem espaços nem comentários), então o resumo é calculado direto sobre o texto.
function assinar({ id, corpo, raiz = "DPS", grupo = "infDPS" }, { chavePem, certBase64 }) {
    const resumo = crypto.createHash("sha256").update(`<${grupo} xmlns="${NS}" Id="${id}">${corpo}</${grupo}>`, "utf8").digest("base64");
    const info = `<CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod><SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod><Reference URI="#${id}"><Transforms><Transform Algorithm="${DS}enveloped-signature"></Transform><Transform Algorithm="${C14N}"></Transform></Transforms><DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod><DigestValue>${resumo}</DigestValue></Reference>`;
    const assinatura = crypto.createSign("RSA-SHA256").update(`<SignedInfo xmlns="${DS}">${info}</SignedInfo>`, "utf8").sign(chavePem, "base64");
    return `<?xml version="1.0" encoding="utf-8"?><${raiz} versao="1.02" xmlns="${NS}"><${grupo} Id="${id}">${corpo}</${grupo}><Signature xmlns="${DS}"><SignedInfo>${info}</SignedInfo><SignatureValue>${assinatura}</SignatureValue><KeyInfo><X509Data><X509Certificate>${certBase64}</X509Certificate></X509Data></KeyInfo></Signature></${raiz}>`;
}

// Pedido de cancelamento (evento 101101). O motivo só aceita letras do alfabeto latino comum, de 15 a 255 caracteres
const MOTIVOS = { 1: "Erro na Emissão", 2: "Serviço não Prestado", 9: "Outros" };
const textoDoMotivo = v => limpo(limpo(v).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, "-").replace(/[^ -~\u00a1-\u00ff]/g, ""));
function montarCancelamento({ chave, codigo, texto }, { ambiente, quando = Date.now() - 60000 }) {
    return {
        id: `PRE${chave}101101`, raiz: "pedRegEvento", grupo: "infPedReg",
        corpo: tag("tpAmb", ambiente === "producao" ? 1 : 2) + tag("verAplic", "NevixaERP_1.0") + tag("dhEvento", agoraBrasilia(quando)) + tag("CNPJAutor", NEVIXA.cnpj) + tag("chNFSe", chave)
            + tag("e101101", tag("xDesc", "Cancelamento de NFS-e") + tag("cMotivo", codigo) + tag("xMotivo", esc(texto)))
    };
}

const compactar = xml => zlib.gzipSync(Buffer.from(xml, "utf8")).toString("base64");
const abrir = b64 => zlib.gunzipSync(Buffer.from(b64, "base64"), { maxOutputLength: 5e6 }).toString("utf8").replace(/^\ufeff/, "");

module.exports = { NEVIXA, conferir, montar, assinar, compactar, abrir, cnpjValido, MOTIVOS, textoDoMotivo, montarCancelamento };

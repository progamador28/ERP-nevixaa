/**
 * NEVIXA FINANCE & ERP - SISTEMA DE GESTÃO FINANCEIRA E OPERAÇÕES
 * Motor de controle da aplicação SPA Avançada
 */
// ==========================================================================
// CONFIGURAÇÃ DO SUPABASE & AUTENTICAÇÃ REAL - NEVIXA ENGENHARIA
// ==========================================================================
const SUPABASE_URL = "https://lwfjnmudtlybnnfgtgag.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3ZmpubXVkdGx5Ym5uZmd0Z2FnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5NTAzNTIsImV4cCI6MjA5ODUyNjM1Mn0.plYp6N1-gQDk3O8mY6IbGcyVyCby0oCg9rGtodD6WK4"; // <-- Cole aqui a sua chave anon pública

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

window.isPasswordRecovery = false;
supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
        window.isPasswordRecovery = true;
        if (document.readyState !== 'loading') {
            document.getElementById("form-login").classList.add("d-none");
            document.getElementById("form-register").classList.add("d-none");
            document.getElementById("form-forgot-password").classList.add("d-none");
            document.getElementById("form-reset-password").classList.remove("d-none");
            document.getElementById("login-overlay").classList.add("active");
            window.history.replaceState(null, null, ' ');
        }
    }
});

// Nome oficializado para relatórios, cabeçalhos e logs do sistema ERP
const EMPRESA_NOME_OFICIAL = "NEVIXA ENGENHARIA COMERCIO & SERVICOS LTDA";

// ==========================================================================
// UTILITÁRIO DE COMPRESSÃO DE IMAGENS (PREVINE LIMITE DE PAYLOAD DO SUPABASE/LOCALSTORAGE)
// ==========================================================================
function compressImageAsync(file, maxWidth = 1000, maxHeight = 1000, quality = 0.6) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = function(event) {
            const img = new Image();
            img.onload = function() {
                const canvas = document.createElement("canvas");
                let width = img.width;
                let height = img.height;
                
                if (width > height) {
                    if (width > maxWidth) {
                        height = Math.round(height *= maxWidth / width);
                        width = maxWidth;
                    }
                } else {
                    if (height > maxHeight) {
                        width = Math.round(width *= maxHeight / height);
                        height = maxHeight;
                    }
                }
                
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, width, height);
                
                resolve(canvas.toDataURL("image/jpeg", quality));
            };
            img.onerror = reject;
            img.src = event.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// ==========================================================================
// NOVA FUNÇÃ DE LOGIN (Substitui a lógica antiga do MOCK_USERS)
// ==========================================================================
async function realizarLoginReal(email, senha) {
    exibirCarregamentoLogin(true);

    try {
        if (NO_APP && !(await temInternet())) {
            const guardado = await entrarSemInternet(email, senha);
            if (!guardado) return;
            sessionStorage.setItem("nevixa_current_user", JSON.stringify(guardado));
            await initDatabase();
            checkAuth();
            return;
        }

        // 1. Autentica o usuário na camada de Auth do Supabase
        const { data: authData, error: authError } = await supabaseClient.auth.signInWithPassword({
            email: email,
            password: senha
        });

        if (authError) {
            uiAlert("Erro de Autenticação: E-mail ou senha incorretos.");
            exibirCarregamentoLogin(false);
            return;
        }

        const userId = authData.user.id;

        // 2. Busca os dados de permissão e status na tabela pública "perfis"
        const { data: perfil, error: perfilError } = await supabaseClient
            .from('perfis')
            .select('*')
            .eq('id', userId)
            .single();

        if (perfilError || !perfil) {
            uiAlert("Erro ao carregar perfil. Entre em contato com o suporte.");
            await supabaseClient.auth.signOut();
            exibirCarregamentoLogin(false);
            return;
        }

        // 3. Regra de Negócio: Contas pendentes precisam de aprovação
        if (perfil.status === 'pendente') {
            uiAlert("Seu cadastro está em análise. Aguarde a aprovação de um administrador.");
            await supabaseClient.auth.signOut();
            exibirCarregamentoLogin(false);
            return;
        }

        if (perfil.status === 'bloqueado') {
            uiAlert("Acesso Negado: Esta conta de usuário encontra-se desativada/bloqueada no sistema.");
            await esquecerAcesso(email, perfil.id);
            await supabaseClient.auth.signOut();
            exibirCarregamentoLogin(false);
            return;
        }

        // 4. Sucesso! Usuário aprovado. Salva a sessão localmente
        const usuarioSessao = {
            id: perfil.id,
            email: perfil.email,
            nome: perfil.nome || "Colaborador",
            cargo: perfil.papel === 'admin' ? 'Diretor Geral' : (perfil.papel === 'financeiro' ? 'Gerente Financeira' : (perfil.papel === 'cliente' ? 'Cliente Externo' : 'Engenheiro de Campo')),
            papel: perfil.papel // 'admin', 'financeiro', 'tecnico' ou 'cliente'
        };

        sessionStorage.setItem("nevixa_current_user", JSON.stringify(usuarioSessao));
        await lembrarAcesso(email, senha, usuarioSessao).catch(e => console.warn("Acesso sem internet não guardado:", e));
        
        // Os dados só podem ser lidos depois do login
        await initDatabase();

        // Esconde a tela de login e inicializa o painel do sistema
        document.getElementById("login-overlay").classList.remove("active");
        checkAuth();
        if (baseNuvem && !semInternet && perfil.papel !== 'cliente') checkPreventivasAutomaticas();
        
        // Log de Auditoria
        if (typeof addAuditLog === 'function') {
            addAuditLog("Login Efetuado", "AutenticaÃ§Ã£o");
        }

    } catch (err) {
        console.error("Erro inesperado no login:", err);
        uiAlert("Ocorreu um erro interno ao tentar realizar o login.");
    } finally {
        exibirCarregamentoLogin(false);
    }
}

// ==========================================================================
// NOVA FUNÇÃ DE CADASTRO (Criar nova conta de Técnico ou Financeiro)
// ==========================================================================
async function realizarCadastroReal(nome, email, senha, papelEscolhido) {
    try {
        // 1. Cria o usuário no Supabase Auth passando metadados (nome)
        const { data, error } = await supabaseClient.auth.signUp({
            email: email,
            password: senha,
            options: {
                data: {
                    nome: nome,
                    papel: papelEscolhido || 'tecnico' // apenas o pedido: quem define é o administrador
                }
            }
        });

        if (error) {
            exibirCarregamentoLogin(false);
            uiAlert("Erro ao criar conta: " + error.message);
            return;
        }

        // 2. O próprio banco cria o perfil, sempre como 'pendente'
        if (data?.user) {
            uiAlert("Cadastro realizado com sucesso! Aguarde até que um Administrador da NEVIXA ENGENHARIA aprove o seu acesso para poder entrar no sistema.");
            
            // Fazer o signOut (deslogar) imediatamente, pois ele está pendente e não deve entrar
            await supabaseClient.auth.signOut();
            
            // Força o retorno para a tela de login limpa
            alternarModoJanelaLogin('login'); 
        }

    } catch (err) {
        console.error("Erro no processo de cadastro:", err);
        exibirCarregamentoLogin(false);
        uiAlert("Não foi possível processar o cadastro solicitado.");
    }
}

// Função auxiliar para dar feedback visual no botão enquanto consulta a nuvem
function exibirCarregamentoLogin(carregando) {
    const btnLogin = document.querySelector("#form-login button[type='submit']");
    const btnRegister = document.querySelector("#form-register button[type='submit']");
    
    if (btnLogin) {
        btnLogin.disabled = carregando;
        btnLogin.innerHTML = carregando ? '<i class="fa-solid fa-spinner fa-spin"></i> Autenticando...' : '<i class="fa-solid fa-right-to-bracket"></i> Acessar Sistema';
    }
    if (btnRegister) {
        btnRegister.disabled = carregando;
        btnRegister.innerHTML = carregando ? '<i class="fa-solid fa-spinner fa-spin"></i> Solicitando...' : '<i class="fa-solid fa-user-plus"></i> Concluir Cadastro';
    }
}

// ==========================================================================
// DADOS MOCK INICIAIS (Se o localStorage estiver vazio)
// ==========================================================================
const MOCK_EQUIPMENTS = [
    { id: "eq-1", tag: "EQ-RM-001", nome: "Ressonância Magnética Philips Achieva 1.5T", cliente: "Clínica Radiosul", serial: "RM987654", status: "Operacional", ultimaPreventiva: "2026-05-10" },
    { id: "eq-2", tag: "EQ-CT-001", nome: "Tomógrafo Computadorizado GE Optima 660", cliente: "Hospital Albert Einstein", serial: "CT123456", status: "Atenção (Manutenção Necessária)", ultimaPreventiva: "2026-07-02" },
    { id: "eq-3", tag: "EQ-RX-001", nome: "Raio-X Digital Siemens Multix", cliente: "Santa Casa de Misericórdia", serial: "RX882211", status: "Parado (Aguardando Peça)", ultimaPreventiva: "2026-04-15" },
    { id: "eq-4", tag: "EQ-US-001", nome: "Ultrassom Doppler Colorido Mindray DC-70", cliente: "Clínica UltraScan", serial: "US556633", status: "Operacional", ultimaPreventiva: "2026-07-12" }
];

const MOCK_CALIBRATORS = [
    { id: "cal-1", nome: "Medidor de kV/Dose Barracuda (Piranha)", serial: "BC-9981", ultimaCalibracao: "2025-08-15", proximaCalibracao: "2026-08-15" },
    { id: "cal-2", nome: "Simulador de Fantoma de Água para Tomografia", serial: "PH-1200", ultimaCalibracao: "2026-01-10", proximaCalibracao: "2027-01-10" },
    { id: "cal-3", nome: "Câmara de Ionização de Radiação 10cc", serial: "CI-0044", ultimaCalibracao: "2025-06-20", proximaCalibracao: "2026-06-20" } // Calibração Vencida!
];

const MOCK_TICKETS = [
    { 
        id: "tk-1", 
        numero: "OS-2026501", 
        hospital: "Hospital Albert Einstein", 
        equipamento: "Tomógrafo GE Optima", 
        tipo: "Corretiva", 
        dataAbertura: "2026-07-01T15:30:00", 
        dataInicioAtendimento: "2026-07-01T16:00:00",
        dataFimAtendimento: "2026-07-01T18:45:00",
        descricaoServico: "Substituição de escovas de carvão desgastadas no motor do gantry, limpeza dos filtros de ar de refrigeração e testes de calibração final com calibrador biométrico fluke. Equipamento testado e liberado para uso clínico.",
        responsavelNome: "Dra. Mariana Ramos",
        responsavelCargo: "Diretora Técnica",
        responsavelAssinatura: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='60'><path d='M10,40 C50,10 90,20 130,5 C170,-10 180,45 100,35 C50,30 20,40 160,30' fill='none' stroke='%232563eb' stroke-width='3'/></svg>",
        fotos: [
            { titulo: "Antes (Defeito no Motor)", url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='120'><rect width='100%' height='100%' fill='%232a1010'/><line x1='20' y1='20' x2='140' y2='100' stroke='%23ef4444' stroke-width='4'/><line x1='140' y1='20' x2='20' y2='100' stroke='%23ef4444' stroke-width='4'/><text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' fill='%23f87171' font-size='12' font-family='sans-serif'>BOBINA QUEIMADA</text></svg>" },
            { titulo: "Depois (Bobina Nova)", url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='120'><rect width='100%' height='100%' fill='%23102a18'/><path d='M30,60 L70,90 L135,35' stroke='%2310b981' stroke-width='6' stroke-linecap='round' stroke-linejoin='round' fill='none'/><text x='50%' y='85%' dominant-baseline='middle' text-anchor='middle' fill='%2334d399' font-size='11' font-family='sans-serif'>TESTE OK</text></svg>" }
        ],
        status: "Encerrado", 
        slaHoras: 12 
    },
    { 
        id: "tk-2", 
        numero: "OS-2026502", 
        hospital: "Santa Casa de Misericórdia", 
        equipamento: "Raio-X Siemens", 
        tipo: "Corretiva", 
        dataAbertura: "2026-07-02T08:00:00", 
        dataInicioAtendimento: null,
        dataFimAtendimento: null,
        descricaoServico: "",
        responsavelNome: "",
        responsavelCargo: "",
        responsavelAssinatura: "",
        fotos: [],
        status: "Pendente", 
        slaHoras: 48 
    },
    { 
        id: "tk-3", 
        numero: "OS-2026503", 
        hospital: "Clínica Radiosul", 
        equipamento: "Ressonância Philips", 
        tipo: "Preventiva", 
        dataAbertura: "2026-07-02T10:00:00", 
    }
];

// MOCK DATA REMOVIDO PARA PRODUÇÃO

const DEFAULT_TAX_CONFIG = {
    regime: "SimplesNacional",
    simplesAliquota: 5.0,
    presumido: { pis: 0.65, cofins: 3.00, csll: 1.00, irrf: 1.50, iss: 5.00 }
};

// ==========================================================================
// ESTADO GLOBAL DA APLICAÇÃ
// ==========================================================================
const state = {
    globalMonth: null,
    invoices: [],
    transactions: [],
    equipments: [],
    calibrators: [],
    quotations: [],
    tickets: [],
    timesheets: [],
    documents: [],
    auditLogs: [],
    taxConfig: {},
    rateioConfig: 10, // 10% rateio padrão (Melhoria 14)
    currentUser: null,
    activeTab: "dashboard",
    activeSubTab: "equipamentos",
    userPermissions: {}, // { "email@example.com": ["dashboard", "notas", ...] }
    filters: {
        nota: { search: "", status: "Todos" },
        transacao: { search: "", tipo: "Todos", categoria: "Todos", dataInicio: "", dataFim: "" }
    },
    charts: {
        fluxo: null,
        despesas: null,
        projection: null
    }
};

// Canvas drawing state (Assinatura digital - Melhoria 8)
let isDrawing = false;
let sigCanvas = null;
let sigCtx = null;

// Global helper for quick login prefill
window.prefillLogin = function(email, senha) {
    document.getElementById("login-email").value = email;
    document.getElementById("login-senha").value = senha;
};

// ==========================================================================
// INICIALIZAÇÃ DA APLICAÇÃ
// ==========================================================================
document.addEventListener("DOMContentLoaded", async () => {
    // Interceptar Rota Pública de Etiqueta QR Code
    const urlParams = new URLSearchParams(window.location.search);
    const publicEquip = urlParams.get('public_equip');
    if (publicEquip) {
        initPublicView(publicEquip);
        return; // Interrompe o carregamento normal do app
    }
    
    await initDatabase(); // Inicializa o banco de dados (localStorage ou Mock)
    
    if (typeof verificarAcessoRecuperacaoSenha === 'function') {
        verificarAcessoRecuperacaoSenha();
    }
    
    checkAuth();
    initMobileNavigation();
    // Auto-gerar preventivas se necessário (somente equipe, com os dados da nuvem carregados)
    const usuarioSalvo = JSON.parse(sessionStorage.getItem("nevixa_current_user") || "null");
    if (baseNuvem && !semInternet && usuarioSalvo && usuarioSalvo.papel !== "cliente") {
        checkPreventivasAutomaticas();
    }
    setupEventListeners();
    setupSignatureCanvas();
    setCurrentDateHeader();
    applyThemePreference();

    if (window.isPasswordRecovery) {
        document.getElementById("form-login").classList.add("d-none");
        document.getElementById("form-register").classList.add("d-none");
        document.getElementById("form-forgot-password").classList.add("d-none");
        document.getElementById("form-reset-password").classList.remove("d-none");
        document.getElementById("login-overlay").classList.add("active");
        window.history.replaceState(null, null, ' ');
    }

    // Sincronização multi-abas em tempo real (Sincronismo Operacional)
    window.addEventListener("storage", async (e) => {
        if (e.key && e.key.startsWith("nevixa_")) {
            if (!state.currentUser) return;
            await initDatabase();
            if (!sessionStorage.getItem("nevixa_current_user")) { window.location.reload(); return; } // saiu em outra aba
            renderApp();
        }
    });
    
    // Iniciar Polling de sincronização entre guias anônimas/normais (Fase 4C)
    // startStateSyncPolling();
});

// Inicializa o banco de dados carregando da Nuvem (Supabase) ou usando LocalStorage/Mock
function initDatabase() {
    return naFila(carregarDaNuvem); // espera os salvamentos em andamento
}

// Põe na tela os dados vindos da nuvem ou da cópia guardada no celular
function aplicarDados(d) {
    COLECOES.forEach(c => { state[c] = d[c] || []; });
    state.auditLogs = d.auditLogs || [];
    state.taxConfig = d.taxConfig || DEFAULT_TAX_CONFIG;
    state.rateioConfig = d.rateioConfig || 10;
    state.userPermissions = d.userPermissions || {};

    // INTEGRIDADE DE DADOS: Limpa timesheets/transações órfãs cujas notas foram deletadas antes das atualizações de sistema
    const validInvoiceIds = new Set(state.invoices.map(inv => inv.id));
    state.timesheets = state.timesheets.filter(ts => validInvoiceIds.has(ts.notaFiscalId));
    state.transactions = state.transactions.filter(t => !t.notaFiscalId || validInvoiceIds.has(t.notaFiscalId));

    const inputRateio = document.getElementById("input-bi-rateio-perc");
    if (inputRateio) inputRateio.value = state.rateioConfig;
}

async function carregarDaNuvem() {
    baseNuvem = null;
    const usuario = usuarioDaSessao();
    if (NO_APP && !usuario) return; // no aplicativo os dados só são lidos depois do login
    let pacote = await lerPacote();
    try {
        if (NO_APP && !(await temInternet())) throw new Error("sem internet");
        const { data: { session }, error: erroSessao } = await comPrazo(supabaseClient.auth.getSession(), 20000);
        if (NO_APP && !session && erroSessao && erroSessao.name === "AuthRetryableFetchError") throw erroSessao;
        if (!session || (NO_APP && session.user.id !== usuario.id)) {
            // Sem login válido não há dados: volta para a tela de entrada
            sessionStorage.removeItem("nevixa_current_user");
            return;
        }
        const lerNuvem = async () => {
            const { data, error } = await comPrazo(supabaseClient.rpc('carregar_dados'), 60000);
            if (error) throw error;
            return data;
        };
        let cloud = await lerNuvem();
        if (pacote && pacote.atual && await enviarPacote(pacote, cloud || {})) cloud = await lerNuvem();
        semInternet = false;
        pendentesNoCelular = 0;
            
        if (cloud) {
            aplicarDados(cloud);
            carregarRegistros();
            baseNuvem = fotografarNuvem(cloud);
            CONFIGS.forEach(c => { baseNuvem.config[c] = JSON.stringify(state[c]); });

            saveStateToLocalStorageOnly(); // Mantém cache local atualizado
            await mudarPacote({ base: { ...cloud, ...Object.fromEntries(CONFIGS.map(c => [c, state[c]])) }, atual: null })
                .catch(e => console.warn("Cópia para uso sem internet não foi guardada:", e));
            console.log("Banco de dados sincronizado com a Nuvem (Supabase) com sucesso!");
            if (NO_APP) setTimeout(() => { listaDeTecnicos().catch(() => {}); cuidarDosAvisos().catch(() => {}); }, 800);
            return;
        }
        baseNuvem = fotografarNuvem({}); // banco novo, ainda vazio
    } catch (err) {
        pacote = await lerPacote(); // pode ter sido enviado antes da falha
        if (pacote && pacote.base) {
            console.warn("Sem internet: usando a cópia guardada neste celular.", err);
            semInternet = true;
            baseNuvem = fotografarNuvem(pacote.base);
            aplicarDados(copiarDados(pacote.atual || pacote.base));
            registrosProfissionais = pacote.registros || [];
            pendentesNoCelular = pacote.atual ? contarMudancas(calcularMudancas(baseNuvem, pacote.atual)) : 0;
            return;
        }
        console.warn("Aviso: Nuvem não inicializada ou vazia, usando LocalStorage...", err);
    }

    const storedInvoices = localStorage.getItem("nevixa_invoices");
    const storedTransactions = localStorage.getItem("nevixa_transactions");
    const storedEquipments = localStorage.getItem("nevixa_equipments");
    const storedCalibrators = localStorage.getItem("nevixa_calibrators");
    const storedQuotations = localStorage.getItem("nevixa_quotations");
    const storedTickets = localStorage.getItem("nevixa_tickets");
    const storedTimesheets = localStorage.getItem("nevixa_timesheets");
    const storedAuditLogs = localStorage.getItem("nevixa_audit_logs");
    const storedTaxConfig = localStorage.getItem("nevixa_tax_config");
    const storedRateio = localStorage.getItem("nevixa_rateio_perc");
    const storedUserPermissions = localStorage.getItem("nevixa_user_permissions");
    
    // Configurações tributárias/rateios
    state.taxConfig = storedTaxConfig ? JSON.parse(storedTaxConfig) : DEFAULT_TAX_CONFIG;
    if (state.taxConfig && state.taxConfig.simplesAliquota === 8.0) {
        state.taxConfig.simplesAliquota = 5.0; // Atualiza defaults para base local também
    }
    state.rateioConfig = storedRateio ? parseFloat(storedRateio) : 10;
    state.userPermissions = storedUserPermissions ? JSON.parse(storedUserPermissions) : {};
    
    const inputRateio = document.getElementById("input-bi-rateio-perc");
    if (inputRateio) inputRateio.value = state.rateioConfig;
    
    // Tabelas core
    if (storedInvoices && storedTransactions && JSON.parse(storedInvoices).length > 0) {
        state.invoices = JSON.parse(storedInvoices);
        state.transactions = JSON.parse(storedTransactions);
        state.equipments = JSON.parse(storedEquipments) || [];
        state.calibrators = JSON.parse(storedCalibrators) || [];
        state.quotations = JSON.parse(storedQuotations) || [];
        state.tickets = JSON.parse(storedTickets) || [];
        state.timesheets = JSON.parse(storedTimesheets) || [];
        const storedDocuments = localStorage.getItem("nevixa_documents");
        state.documents = JSON.parse(storedDocuments) || [];
        state.auditLogs = JSON.parse(storedAuditLogs) || [];
    } else {
        // Popula com arrays vazios para uso em produção
        state.invoices = [];
        state.transactions = [];
        state.equipments = [];
        state.calibrators = [];
        state.quotations = [];
        state.tickets = [];
        state.timesheets = [];
        state.documents = [];
        state.auditLogs = [];
    }
    
    // IMPORTANTE: NÃO chamar saveStateToLocalStorage() aqui! 
    // Se a nuvem falhou e o cache local estiver vazio, chamar o save 
    // vai sobrescrever o banco de dados na nuvem com arrays vazios, apagando tudo!
}

// ==========================================================================
// SINCRONIZAÇÃO COM A NUVEM
// O banco não aceita mais leitura nem gravação direta: tudo passa por funções que
// conferem o usuário. Só é enviado o que mudou desde a última
// carga, então duas pessoas podem salvar ao mesmo tempo sem uma apagar a outra.
// ==========================================================================
const COLECOES = ["invoices", "transactions", "equipments", "calibrators", "quotations", "tickets", "timesheets", "documents"];
const CONFIGS = ["taxConfig", "rateioConfig", "userPermissions"];
let baseNuvem = null; // Última versão conhecida da nuvem. Sem ela, nada é gravado.
let filaNuvem = Promise.resolve();

function naFila(tarefa) {
    const vez = filaNuvem.then(tarefa);
    filaNuvem = vez.catch(() => {});
    return vez;
}

function fotografarNuvem(dados) {
    const base = { colecoes: {}, config: {}, logs: new Set((dados.auditLogs || []).map(l => JSON.stringify(l))) };
    COLECOES.forEach(c => { base.colecoes[c] = new Map((dados[c] || []).map(x => [String(x.id), JSON.stringify(x)])); });
    CONFIGS.forEach(c => { base.config[c] = JSON.stringify(dados[c]); });
    return base;
}

const copiarDados = d => JSON.parse(JSON.stringify(d));

function copiarEstado() {
    return JSON.parse(JSON.stringify(Object.fromEntries([...COLECOES, ...CONFIGS, "auditLogs"].map(c => [c, state[c]]))));
}

function calcularMudancas(base, atual) {
    const p = { colecoes: {}, config: {}, logs: (atual.auditLogs || []).filter(l => !base.logs.has(JSON.stringify(l))) };
    let total = p.logs.length;
    COLECOES.forEach(c => {
        const antes = base.colecoes[c], vistos = new Set(), m = { novos: [], alterados: [], excluidos: [] };
        (atual[c] || []).forEach(x => {
            const id = String(x.id);
            vistos.add(id);
            if (!antes.has(id)) { m.novos.push(x); return; }
            if (antes.get(id) === JSON.stringify(x)) return;
            // Envia somente os campos alterados, para não desfazer o que outra pessoa mudou no mesmo registro
            const velho = JSON.parse(antes.get(id)), campos = {};
            Object.keys(x).forEach(k => { if (JSON.stringify(x[k]) !== JSON.stringify(velho[k])) campos[k] = x[k]; });
            const remover = Object.keys(velho).filter(k => !(k in x));
            if (Object.keys(campos).length || remover.length) m.alterados.push({ id, campos, remover });
        });
        antes.forEach((_, id) => { if (!vistos.has(id)) m.excluidos.push(id); });
        const n = m.novos.length + m.alterados.length + m.excluidos.length;
        if (n) { p.colecoes[c] = m; total += n; }
    });
    CONFIGS.forEach(c => {
        if (atual[c] !== undefined && JSON.stringify(atual[c]) !== base.config[c]) { p.config[c] = atual[c]; total++; }
    });
    return total ? p : null;
}

let avisoNuvemAberto = false;
function avisarFalhaNuvem(texto) {
    if (avisoNuvemAberto) return;
    avisoNuvemAberto = true;
    setTimeout(() => { avisoNuvemAberto = false; }, 15000);
    uiAlert(texto);
}

// Salva dados no LocalStorage e envia as mudanças para a nuvem
async function saveStateToLocalStorage() {
    saveStateToLocalStorageOnly();
    let recarregar = false;
    await naFila(async () => {
        if (!baseNuvem) {
            avisarFalhaNuvem("Sem conexão com a nuvem: esta alteração ainda não foi salva no servidor. Verifique a internet e atualize a página antes de continuar.");
            return;
        }
        const atual = copiarEstado();
        const mudancas = calcularMudancas(baseNuvem, atual);
        if (!mudancas) return;
        if (NO_APP) {
            // Guarda antes de enviar: se o aplicativo fechar ou o sinal cair no meio, nada se perde
            if (avisosLigados) NevixaApp.avisosVistos(JSON.stringify(chamadosAbertos())); // quem criou o chamado não precisa do próprio aviso
            try { await mudarPacote({ atual }); }
            catch (e) { avisarFalhaNuvem("Não foi possível guardar neste celular. Verifique o espaço livre e não feche o aplicativo."); }
            if (semInternet) { pendentesNoCelular = contarMudancas(mudancas); mostrarConexao(); return; }
        }
        try {
            if (NO_APP && !(await temInternet())) throw new Error("sem internet");
            const { error, status } = await comPrazo(supabaseClient.rpc('aplicar_mudancas', { p: mudancas }), NO_APP ? 90000 : 600000);
            if (!error) {
                baseNuvem = fotografarNuvem(atual);
                if (NO_APP) {
                    await mudarPacote({ base: atual, atual: null }).catch(() => {});
                    cuidarDosAvisos().catch(() => {});
                }
                recarregar = !!state.currentUser && state.currentUser.papel === "cliente"; // o número da OS é dado pelo banco
                return;
            }
            console.error('Erro ao salvar na nuvem:', error);
            if (NO_APP && (status === 401 || !recusadoPeloBanco(error, status))) throw error;
            if (NO_APP) await mudarPacote({ atual: null }).catch(() => {});
            if (status === 401 || status === 403 || error.code === '42501' || error.code === '22023') {
                recarregar = true; // recusado pelo banco: volta para a versão da nuvem
                avisarFalhaNuvem("Alteração não salva: " + error.message);
            } else {
                avisarFalhaNuvem("Não foi possível salvar na nuvem. A alteração será reenviada no próximo salvamento; não feche esta página.");
            }
        } catch (err) {
            if (NO_APP) { // continua guardado; sincronizar() envia quando a conexão voltar
                semInternet = true;
                pendentesNoCelular = contarMudancas(mudancas);
                mostrarConexao();
                return;
            }
            console.error('Falha de conexão ao salvar na nuvem:', err);
            avisarFalhaNuvem("Sem conexão com a nuvem. A alteração será reenviada no próximo salvamento; não feche esta página.");
        }
    });
    if (recarregar) {
        await initDatabase();
        if (state.currentUser) renderApp();
    }
}

function saveStateToLocalStorageOnly() {
    try {
        localStorage.setItem("nevixa_invoices", JSON.stringify(state.invoices));
        localStorage.setItem("nevixa_transactions", JSON.stringify(state.transactions));
        localStorage.setItem("nevixa_equipments", JSON.stringify(state.equipments));
        localStorage.setItem("nevixa_calibrators", JSON.stringify(state.calibrators));
        localStorage.setItem("nevixa_quotations", JSON.stringify(state.quotations));
        localStorage.setItem("nevixa_tickets", JSON.stringify(state.tickets));
        localStorage.setItem("nevixa_timesheets", JSON.stringify(state.timesheets));
        localStorage.setItem("nevixa_documents", JSON.stringify(state.documents));
        localStorage.setItem("nevixa_audit_logs", JSON.stringify(state.auditLogs));
        localStorage.setItem("nevixa_tax_config", JSON.stringify(state.taxConfig));
        localStorage.setItem("nevixa_rateio_perc", state.rateioConfig.toString());
        localStorage.setItem("nevixa_user_permissions", JSON.stringify(state.userPermissions));
    } catch (err) {
        console.warn("Aviso: Limite de armazenamento local excedido. Os dados estão sendo salvos apenas na nuvem (Supabase).", err);
    }
}

// Log de Auditoria do Sistema (Melhoria 18)
function addAuditLog(operacao, descricao) {
    const user = state.currentUser ? state.currentUser.nome : "Desconectado";
    const log = {
        timestamp: new Date().toISOString(),
        usuario: user,
        operacao,
        descricao
    };
    state.auditLogs.unshift(log);
    saveStateToLocalStorage();
}

// Define o cabeçalho com o seletor de mês
function setCurrentDateHeader() {
    initGlobalMonthFilter();
}

// ==========================================================================
// AUTENTICAÇÃ E SESSÃO DE USUÁRIO
// ==========================================================================
// Prazo do chamado: abertura + horas de SLA (usado no painel e na lista de chamados)
function vencimentoSLA(tk) {
    const limite = new Date(tk.dataAbertura);
    limite.setHours(limite.getHours() + Number(tk.slaHoras));
    return limite;
}

async function sairDaConta() {
    await filaNuvem; // termina de salvar antes de sair
    // O registro do login fica pendente até a primeira gravação: salva agora em vez de avisar à toa
    if (baseNuvem && calcularMudancas(baseNuvem, copiarEstado())) await saveStateToLocalStorage();
    await filaNuvem;
    // Se só sobraram registros de atividade, não há trabalho do usuário a perder
    const pendente = baseNuvem && calcularMudancas(baseNuvem, copiarEstado());
    if (pendente && (Object.keys(pendente.colecoes).length || Object.keys(pendente.config).length) && !confirm("Há alterações que ainda não foram salvas na nuvem. Sair mesmo assim e perdê-las?")) return;
    if (semInternet && !confirm("Você está sem internet. Se sair agora, só vai conseguir entrar de novo com conexão. Sair mesmo assim?")) return;
    const quemSai = state.currentUser;
    await desligarAvisos();
    if (quemSai) await esquecerAcesso(quemSai.email, quemSai.id);
    baseNuvem = null;
    sessionStorage.removeItem("nevixa_current_user");
    // Encerra a sessão e não deixa dados do ERP neste computador (a assinatura salva é mantida)
    await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
    Object.keys(localStorage)
        .filter(k => k.startsWith("nevixa_") && !k.startsWith("nevixa_assinatura_") && !k.includes("theme"))
        .forEach(k => localStorage.removeItem(k));
    window.location.reload();
}

function checkAuth() {
    const storedUser = sessionStorage.getItem("nevixa_current_user");
    if (storedUser) {
        state.currentUser = JSON.parse(storedUser);
        applyUserProfile(state.currentUser);
        document.getElementById("login-overlay").classList.remove("active");
        
        if (state.currentUser.papel === "tecnico" && state.activeTab === "dashboard") {
            switchTab("notas");
            if (state.activeTab === "dashboard") switchTab("operacoes"); // sem permissão para Notas
        }
        renderApp();
        mostrarConexao();
        seguirAviso();
    } else {
        state.currentUser = null;
        document.getElementById("login-overlay").classList.add("active");
    }
}

function applyUserProfile(user) {
    // Mantém o tema claro escolhido, que também é uma classe do body
    const temaClaro = document.body.classList.contains("light-mode");
    document.body.className = `role-${user.papel}`;
    document.body.classList.toggle("light-mode", temaClaro);
    document.getElementById("current-user-name").innerText = user.nome;
    document.getElementById("current-user-role").innerText = user.cargo;
    
    const avatarIcon = document.getElementById("current-user-avatar").querySelector("i");
    avatarIcon.className = "fa-solid";
    if (user.papel === "admin") avatarIcon.classList.add("fa-user-gear");
    else if (user.papel === "financeiro") avatarIcon.classList.add("fa-user-tie");
    else if (user.papel === "cliente") avatarIcon.classList.add("fa-hospital");
    else avatarIcon.classList.add("fa-user-helmet-safety");
    
    // Controle Granular de Permissões (Desktop)
    if (!state.userPermissions) state.userPermissions = {};
    
    // Função helper local para permissões padrão se não houver
    function getDefaultPerms(papel) {
        if (papel === 'admin') return ['dashboard', 'notas', 'fluxo', 'operacoes', 'orcamentos', 'precificacao', 'relatorios', 'docs', 'acessos'];
        if (papel === 'financeiro') return ['dashboard', 'notas', 'fluxo', 'operacoes', 'orcamentos', 'precificacao', 'relatorios', 'docs'];
        if (papel === 'tecnico') return ['dashboard', 'operacoes', 'docs']; 
        if (papel === 'cliente') return ['dashboard', 'operacoes', 'docs']; 
        return ['dashboard'];
    }

    let userPerms = state.userPermissions[user.email];
    if (!userPerms) {
        userPerms = getDefaultPerms(user.papel);
    }
    
    // Admin Master sempre vê Dashboard e Acessos
    if (user.papel === "admin") {
        if (!userPerms.includes('dashboard')) userPerms.push('dashboard');
        if (!userPerms.includes('acessos')) userPerms.push('acessos');
    }

    // O banco não entrega valores ao técnico sem estas abas: esconde as colunas em vez de mostrar R$ 0,00
    document.body.classList.toggle("sem-valores", user.papel === "tecnico" && !userPerms.includes("notas"));
    document.body.classList.toggle("sem-orcamentos", user.papel === "tecnico" && !userPerms.includes("orcamentos"));

    const menus = {
        'dashboard': document.getElementById('menu-item-dashboard'),
        'notas': document.getElementById('menu-item-notas'),
        'fluxo': document.getElementById('menu-item-fluxo'),
        'operacoes': document.getElementById('menu-item-operacoes'),
        'orcamentos': document.getElementById('menu-item-orcamentos'),
        'precificacao': document.getElementById('menu-item-precificacao'),
        'relatorios': document.getElementById('menu-item-relatorios'),
        'docs': document.getElementById('menu-item-docs'),
        'acessos': document.getElementById('menu-item-acessos')
    };

    for (const [key, element] of Object.entries(menus)) {
        if (element) {
            if (userPerms.includes(key)) {
                element.classList.remove('d-none');
            } else {
                element.classList.add('d-none');
            }
        }
    }

    // Dashboard toggle
    const dashCliente = document.getElementById("dashboard-cliente");
    const dashCorp = document.getElementById("dashboard-corporativo");
    const dashGeral = document.getElementById("dashboard-geral");
    if (dashCliente && dashCorp) {
        if (user.papel === "cliente") {
            dashCliente.classList.remove("d-none");
            dashCorp.classList.add("d-none");
            if (dashGeral) dashGeral.classList.add("d-none");
        } else {
            dashCliente.classList.add("d-none");
            dashCorp.classList.toggle("d-none", user.papel === "tecnico"); // painel financeiro
            if (dashGeral) dashGeral.classList.remove("d-none");
        }
    }
}

// ==========================================================================
// FORMATADORES
// ==========================================================================
function formatCurrency(value) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

window.mascaraMoeda = function(campo) {
    let valor = campo.value.replace(/\D/g, '');
    if (valor === '') {
        campo.value = '';
        return;
    }
    valor = (parseInt(valor, 10) / 100).toFixed(2) + '';
    valor = valor.replace(".", ",");
    valor = valor.replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1.');
    campo.value = valor;
};

window.parseCurrency = function(val) {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    // Se for string no formato pt-BR (ex: "5.700,00" ou "5,70")
    let str = val.toString();
    if (str.includes(',')) {
        str = str.replace(/\./g, '').replace(',', '.');
    }
    return parseFloat(str) || 0;
};

window.parseCurrencyBR = function(val) {
    if (!val) return 0;
    val = val.toString().replace(/\./g, '').replace(',', '.');
    return parseFloat(val) || 0;
};

window.formatInputCurrency = function(val) {
    if (!val && val !== 0) return "";
    let valor = parseFloat(val).toFixed(2);
    valor = valor.replace(".", ",");
    valor = valor.replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1.');
    return valor;
};

function formatDate(dateString) {
    if (!dateString) return "";
    const parts = dateString.split("-");
    if (parts.length !== 3) return dateString;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function generateUUID() {
    return 'uuid-' + Math.random().toString(36).substr(2, 9) + '-' + Date.now().toString(36);
}

// ==========================================================================
// CONTROLE DE NAVEGAÇÃ E RESPONSIVIDADE MOBILE
// ==========================================================================
function initMobileNavigation() {
    const appContainer = document.querySelector(".app-container");
    const mobileNav = document.createElement("nav");
    mobileNav.className = "sidebar-nav-mobile";
    
    mobileNav.innerHTML = `
        <a href="#" class="mobile-nav-link active" data-tab="dashboard" id="mob-menu-dashboard">
            <i class="fa-solid fa-chart-pie"></i>
            <span>Dashboard</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="notas" id="mob-menu-notas">
            <i class="fa-solid fa-file-invoice-dollar"></i>
            <span>Notas</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="fluxo" id="mob-menu-fluxo">
            <i class="fa-solid fa-money-bill-transfer"></i>
            <span>Fluxo</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="operacoes" id="mob-menu-operacoes">
            <i class="fa-solid fa-helmet-safety"></i>
            <span>Op. Técnicas</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="orcamentos" id="mob-menu-orcamentos">
            <i class="fa-solid fa-file-pdf"></i>
            <span>Orçamento</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="precificacao" id="mob-menu-precificacao">
            <i class="fa-solid fa-calculator"></i>
            <span>Calculadora</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="docs" id="mob-menu-docs">
            <i class="fa-solid fa-file-contract"></i>
            <span>Documentos</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="relatorios" id="mob-menu-relatorios">
            <i class="fa-solid fa-chart-line"></i>
            <span>BI</span>
        </a>
        <a href="#" class="mobile-nav-link" data-tab="acessos" id="mob-menu-acessos">
            <i class="fa-solid fa-users-gear"></i>
            <span>Acessos</span>
        </a>
        <a href="#" class="mobile-nav-mais" id="mob-menu-mais">
            <i class="fa-solid fa-ellipsis"></i>
            <span>Mais</span>
        </a>
    `;
    
    appContainer.appendChild(mobileNav);

    // Menu "Mais": abas que não cabem na barra e o que no computador fica no rodapé lateral.
    // Usa a mesma janela dos outros modais, assim o botão voltar do Android também fecha.
    const mais = document.createElement("div");
    mais.id = "modal-mais";
    mais.className = "modal-overlay";
    mais.innerHTML = `
        <div class="modal-content menu-mais">
            <div class="modal-header">
                <h3>Mais opções</h3>
                <button class="modal-close" type="button" aria-label="Fechar">&times;</button>
            </div>
            <div class="menu-mais-abas"></div>
            <button type="button" class="menu-mais-linha" data-acao="perfil">
                <i class="fa-solid fa-user-pen"></i>
                <span><strong id="mais-nome"></strong><small>Meu perfil e assinatura</small></span>
            </button>
            <button type="button" class="menu-mais-linha" data-acao="backup">
                <i class="fa-solid fa-database"></i><span>Backup de Dados</span>
            </button>
            <button type="button" class="menu-mais-linha text-danger" data-acao="sair">
                <i class="fa-solid fa-right-from-bracket"></i><span>Sair da Conta</span>
            </button>
        </div>`;
    document.body.appendChild(mais);
    document.getElementById("mob-menu-mais").addEventListener("click", (e) => {
        e.preventDefault();
        if (!state.currentUser) return;
        updateMobileMenuACL();
        openModal("modal-mais");
    });
    mais.addEventListener("click", (e) => {
        const aba = e.target.closest("[data-aba]");
        const acao = e.target.closest("[data-acao]");
        if (e.target !== mais && !aba && !acao && !e.target.closest(".modal-close")) return;
        closeModal("modal-mais");
        if (aba) switchTab(aba.dataset.aba);
        if (!acao) return;
        if (acao.dataset.acao === "perfil") document.getElementById("btn-meu-perfil").click();
        if (acao.dataset.acao === "backup") document.getElementById("btn-backup").click();
        if (acao.dataset.acao === "sair") uiConfirm("Deseja realmente sair do sistema?", () => sairDaConta());
    });
    updateMobileMenuACL();
    
    const mobileLinks = mobileNav.querySelectorAll(".mobile-nav-link[data-tab]");
    mobileLinks.forEach(link => {
        link.addEventListener("click", (e) => {
            e.preventDefault();
            switchTab(link.getAttribute("data-tab"));
        });
    });
}

// ==========================================================================
// TABELAS EM CARTÕES NO CELULAR
// Cada célula recebe o nome da coluna; o visual fica no styles.css (até 767px).
// ordem: colunas na sequência do cartão, a primeira é o título. larga: ocupa a linha toda.
// ==========================================================================
const TABELAS_CARTAO = {
    "#dash-alerts-table-body": { ordem: [1, 0, 2, 3, 4, 5] },
    "#table-notas-body": { ordem: [1, 0, 7, 2, 5, 3, 4, 6] },
    "#table-transacoes-body": { ordem: [1, 3, 6, 0, 2, 4, 5] },
    "#table-equipamentos-body": { ordem: [1, 2, 0, 3, 4, 5], larga: [2] },
    "#table-calibradores-body": { ordem: [0, 1, 5, 2, 3, 4] },
    "#table-cotacoes-body": { ordem: [0, 4, 5, 1, 2, 3] },
    "#table-chamados-body": { ordem: [1, 0, 6, 2, 3, 4, 5], larga: [2] },
    "#tbody-orcamentos-list": { ordem: [1, 2, 3, 4, 0], larga: [2] },
    "#table-orc-items tbody": { ordem: [0, 1, 2, 3, 4] },
    "#table-docs-body": { ordem: [0, 1, 2, 3] },
    "#table-users tbody": { ordem: [0, 1, 2] },
    "#table-audit-body": { ordem: [2, 0, 1, 3] },
    "#table-auditoria-body": { ordem: [3, 0, 1, 2] },
    "#table-timesheet-body": { ordem: [0, 1, 2, 3] },
    "#table-detalhes-custos-body": { ordem: [1, 2, 5, 0, 3, 4] },
    "#table-prontuario-historico-body": { ordem: [2, 0, 1, 3, 4, 5, 6] }
};

function rotularCartoes(tbody, config) {
    const colunas = [...tbody.closest("table").querySelectorAll("thead th")];
    [...tbody.rows].forEach(linha => {
        const celulas = [...linha.cells];
        // Aviso do tipo "Nenhum registro encontrado"
        if (celulas.length === 1) return linha.classList.add("linha-aviso");
        // Há perfis em que a coluna some do cabeçalho e da linha
        const titulos = colunas.length > celulas.length
            ? colunas.filter(c => getComputedStyle(c).display !== "none")
            : colunas;
        celulas.forEach((celula, i) => {
            const rotulo = titulos[i] ? titulos[i].textContent.trim() : "";
            const posicao = config.ordem.indexOf(i);
            if (!rotulo || /^a[çc]/i.test(rotulo) && i === celulas.length - 1) {
                celula.classList.add("cel-acoes");
                return;
            }
            celula.dataset.rotulo = rotulo;
            celula.style.order = posicao < 0 ? config.ordem.length : posicao;
            celula.classList.toggle("cel-titulo", posicao === 0);
            celula.classList.toggle("cel-larga", (config.larga || []).includes(i));
        });
    });
}

function initTabelasCartao() {
    Object.entries(TABELAS_CARTAO).forEach(([seletor, config]) => {
        const tbody = document.querySelector(seletor);
        if (!tbody) return;
        tbody.closest("table").classList.add("tabela-cartao");
        rotularCartoes(tbody, config);
        new MutationObserver(() => rotularCartoes(tbody, config)).observe(tbody, { childList: true });
    });
}

document.addEventListener("DOMContentLoaded", initTabelasCartao);

function updateMobileMenuACL() {
    // Com a sessão já aberta, a primeira tela é desenhada antes de o menu existir
    if (!state.currentUser || !document.getElementById("modal-mais")) return;
    const papel = state.currentUser.papel;
    const NA_BARRA = 4;
    const ocultas = { tecnico: ["dashboard", "fluxo", "relatorios"], cliente: ["fluxo", "relatorios"] }[papel] || [];
    // Segue o menu do computador, que já respeita as permissões de cada usuário
    const liberado = (id) => {
        const el = document.getElementById(id);
        return !!el && getComputedStyle(el).display !== "none";
    };
    const links = [...document.querySelectorAll(".sidebar-nav-mobile .mobile-nav-link")];
    const visiveis = links.filter(l => !ocultas.includes(l.dataset.tab) && liberado("menu-item-" + l.dataset.tab));
    const noMais = visiveis.slice(NA_BARRA);
    links.forEach(l => { l.style.display = visiveis.indexOf(l) >= 0 && !noMais.includes(l) ? "flex" : "none"; });

    document.querySelector(".menu-mais-abas").innerHTML = noMais.map(l =>
        `<button type="button" data-aba="${l.dataset.tab}" class="${l.dataset.tab === state.activeTab ? "active" : ""}">${l.innerHTML}</button>`).join("");
    document.getElementById("mob-menu-mais").classList.toggle("active", noMais.some(l => l.dataset.tab === state.activeTab));
    document.getElementById("mais-nome").textContent = state.currentUser.nome || "";
    document.querySelector('.menu-mais [data-acao="backup"]').style.display = liberado("btn-backup") ? "" : "none";
}

function switchTab(tabName) {
    if (!state.currentUser) return;
    
    // Controle Granular de Permissões
    if (!state.userPermissions) state.userPermissions = {};
    let userPerms = state.userPermissions[state.currentUser.email];
    if (!userPerms) {
        if (state.currentUser.papel === 'admin') userPerms = ['dashboard', 'notas', 'fluxo', 'operacoes', 'orcamentos', 'precificacao', 'relatorios', 'docs', 'acessos'];
        else if (state.currentUser.papel === 'financeiro') userPerms = ['dashboard', 'notas', 'fluxo', 'operacoes', 'orcamentos', 'precificacao', 'relatorios', 'docs'];
        else if (state.currentUser.papel === 'tecnico' || state.currentUser.papel === 'cliente') userPerms = ['dashboard', 'operacoes', 'docs'];
        else userPerms = ['dashboard'];
    }
    
    if (state.currentUser.papel === "admin") {
        if (!userPerms.includes('dashboard')) userPerms.push('dashboard');
        if (!userPerms.includes('acessos')) userPerms.push('acessos');
    }

    if (!userPerms.includes(tabName)) return;
    
    state.activeTab = tabName;
    
    // Classes na Sidebar
    document.querySelectorAll(".sidebar-nav .nav-link").forEach(link => {
        link.classList.toggle("active", link.getAttribute("data-tab") === tabName);
    });

    // Classes na Barra Mobile
    document.querySelectorAll(".sidebar-nav-mobile .mobile-nav-link").forEach(link => {
        link.classList.toggle("active", link.getAttribute("data-tab") === tabName);
    });
    
    // Mostrar a aba
    document.querySelectorAll(".tab-pane").forEach(pane => {
        pane.classList.toggle("active", pane.id === `tab-${tabName}`);
    });
    
    const sectionTitle = document.getElementById("current-section-title");
    const sectionSubtitle = document.getElementById("current-section-subtitle");
    
    if (tabName === "dashboard") {
        if (state.currentUser && (state.currentUser.role === "Cliente" || state.currentUser.role === "Cliente (Hospital / Clínica)")) {
            sectionTitle.innerText = "Área do Cliente";
            sectionSubtitle.innerText = "Acompanhe o status dos seus equipamentos e notas fiscais";
        } else {
            sectionTitle.innerText = "Dashboard Geral";
            sectionSubtitle.innerText = state.currentUser.papel === "tecnico" ? "Chamados, prazos e equipamentos" : "Visão consolidada da saúde financeira da empresa";
        }
    } else if (tabName === "notas") {
        sectionTitle.innerText = "Central de Notas Fiscais";
        sectionSubtitle.innerText = "Gestão de faturamentos de serviço e centros de custos";
    } else if (tabName === "fluxo") {
        sectionTitle.innerText = "Fluxo de Caixa Geral";
        sectionSubtitle.innerText = "Histórico geral de todas as entradas e saídas da empresa";
    } else if (tabName === "operacoes") {
        sectionTitle.innerText = "Operações Técnicas de Campo";
        sectionSubtitle.innerText = "Prontuários de equipamentos, calibradores, cotações e controle de chamados SLA";
    } else if (tabName === "orcamentos") {
        sectionTitle.innerText = "Orçamentos";
        sectionSubtitle.innerText = "Propostas enviadas aos clientes e situação de cada uma";
    } else if (tabName === "precificacao") {
        sectionTitle.innerText = "Calculadora de Preços";
        sectionSubtitle.innerText = "Custos, impostos e margem para formar o preço do serviço";
    } else if (tabName === "docs") {
        sectionTitle.innerText = "Documentos";
        sectionSubtitle.innerText = "Documentos e certidões, com validade e quem pode ver";
    } else if (tabName === "relatorios") {
        sectionTitle.innerText = "BI & Relatórios Contábeis";
        sectionSubtitle.innerText = "Demonstrativos de Resultados (DRE), Ponto de Equilíbrio, Margem Real e Prospecção";
    } else if (tabName === "acessos") {
        sectionTitle.innerText = "Gestão de Acessos";
        sectionSubtitle.innerText = "Aprove ou bloqueie a entrada de colaboradores no sistema";
        carregarUsuarios(); // Sempre que entrar na aba, recarrega a lista
    }
    
    renderApp();
}

function renderApp() {
    renderTab(state.activeTab);
    updateMobileMenuACL();
}

function switchSubTab(subTabName) {
    state.activeSubTab = subTabName;
    
    document.querySelectorAll(".sub-tab-btn").forEach(btn => {
        btn.classList.toggle("active", btn.getAttribute("data-subtab") === subTabName);
    });
    
    document.querySelectorAll(".sub-tab-pane").forEach(pane => {
        pane.classList.toggle("active", pane.id === `subtab-${subTabName}`);
    });
    
    renderSubTab(subTabName);
}

function renderSubTab(subTabName) {
    if (subTabName === "equipamentos") renderEquipamentos();
    else if (subTabName === "calibradores") renderCalibradores();
    else if (subTabName === "cotacoes") renderCotacoes();
    else if (subTabName === "chamados") renderChamados();
}

function renderTab(tabName) {
    if (tabName === "dashboard") renderDashboard();
    else if (tabName === "notas") renderNotasTable();
    else if (tabName === "fluxo") renderFluxoTable();
    else if (tabName === "operacoes") renderSubTab(state.activeSubTab);
    else if (tabName === "relatorios") renderRelatorios();
    else if (tabName === "docs") renderDocs();
}

// ==========================================================================
// RENDERIZADORES DAS TELAS
// ==========================================================================

/* --------------------------------------------------------------------------
   A. ABA DASHBOARD
   -------------------------------------------------------------------------- */
function renderDashboardCliente() {
    const nomeCliente = state.currentUser ? state.currentUser.nome : "";
    const clientInvoices = state.invoices.filter(inv => inv.cliente === nomeCliente && inv.status !== "Cancelado");
    const clientEquips = state.equipments.filter(eq => eq.cliente === nomeCliente);
    
    const faturasPendentes = clientInvoices.filter(inv => inv.status === "Aberto" || inv.status === "Atrasado");
    const totalPendente = faturasPendentes.reduce((acc, curr) => acc + curr.valorTotal, 0);
    
    document.getElementById("dash-cliente-faturas-count").innerText = faturasPendentes.length;
    document.getElementById("dash-cliente-faturas-total").innerText = `Total: ${formatCurrency(totalPendente)} a pagar`;
    
    document.getElementById("dash-cliente-equip-count").innerText = clientEquips.length;
    
    const hoje = new Date();
    const temAtrasado = clientEquips.some(eq => {
        if(!eq.ultimaPreventiva) return false;
        let diff = (hoje - new Date(eq.ultimaPreventiva)) / (1000 * 60 * 60 * 24);
        return diff > 365;
    });
    
    const elStatus = document.getElementById("dash-cliente-status-prev");
    if (temAtrasado) {
        elStatus.innerText = "Atenção (Vencidos)";
        elStatus.style.color = "var(--color-danger)";
    } else {
        elStatus.innerText = "Regular";
        elStatus.style.color = "var(--color-success)";
    }

    // Chamados Abertos
    const clientTickets = state.tickets.filter(tk => tk.hospital === nomeCliente && (tk.status === "Pendente" || tk.status === "Em Atendimento"));
    const chamadosEl = document.getElementById("dash-cliente-chamados-count");
    if (chamadosEl) chamadosEl.innerText = clientTickets.length;
}

const meses = [
    "Janeiro", "Feveiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
];

function matchesGlobalMonth(dateString) {
    if (!state.globalMonth || state.globalMonth === "ALL") return true;
    if (!dateString) return false;
    return dateString.startsWith(state.globalMonth);
}

function initGlobalMonthFilter() {
    const select = document.getElementById("global-month-filter");
    if(!select) return;
    
    let minDate = new Date();
    let maxDate = new Date();
    const allDates = [];
    state.transactions.forEach(t => { 
        if(t.data) { const d = new Date(t.data); if(!isNaN(d)) allDates.push(d); }
        if(t.dataPagamento) { const d = new Date(t.dataPagamento); if(!isNaN(d)) allDates.push(d); }
    });
    state.invoices.forEach(i => { 
        if(i.dataEmissao) { const d = new Date(i.dataEmissao); if(!isNaN(d)) allDates.push(d); }
    });
    
    if (allDates.length > 0) {
        minDate = new Date(Math.min(...allDates));
        maxDate = new Date(Math.max(...allDates));
    }
    if (maxDate < new Date()) maxDate = new Date();
    
    select.innerHTML = '<option value="ALL">Todos os Meses</option>';
    
    let current = new Date(minDate.getFullYear(), minDate.getMonth(), 1);
    const end = new Date(maxDate.getFullYear(), maxDate.getMonth(), 1);
    
    const options = [];
    while(current <= end) {
        const val = current.getFullYear() + "-" + String(current.getMonth() + 1).padStart(2, '0');
        const label = meses[current.getMonth()] + " " + current.getFullYear();
        options.unshift({val, label});
        current.setMonth(current.getMonth() + 1);
    }
    
    options.forEach(opt => select.innerHTML += `<option value="${opt.val}">${opt.label}</option>`);
    
    if(!state.globalMonth) {
        const todayVal = new Date().getFullYear() + "-" + String(new Date().getMonth() + 1).padStart(2, '0');
        state.globalMonth = todayVal;
    }
    
    select.value = state.globalMonth;
    
    select.addEventListener("change", (e) => {
        state.globalMonth = e.target.value;
        saveStateToLocalStorage();
        renderDashboard();
        renderFluxoTable();
        renderRelatorios();
        renderNotasTable();
    });
}

function init() {
    initGlobalMonthFilter();
    renderDashboard();
    checkDocsExpiration();
    renderOrcamentosList();
}

function renderDashboard() {
    renderOrcamentosList();
    if (state.currentUser && state.currentUser.papel === "cliente") {
        renderDashboardCliente();
        return;
    }

    checkDocsExpiration(); // Verifica documentos a vencer/vencidos

    // ==== DASHBOARD GERAL (ENGENHARIA/ADMIN) ====
    const elAb = document.getElementById("dash-geral-os-abertas");
    const elAtr = document.getElementById("dash-geral-os-atrasadas");
    const elEq = document.getElementById("dash-geral-equip-count");
    if (elAb && elAtr && elEq) {
        let countAbertas = 0;
        let countAtrasadas = 0;
        const now = new Date();
        state.tickets.forEach(tk => {
            if (tk.status !== "Concluído" && tk.status !== "Encerrado" && tk.status !== "Cancelado") {
                countAbertas++;
                if (vencimentoSLA(tk) <= now) {
                    countAtrasadas++;
                }
            }
        });
        elAb.innerText = countAbertas;
        elAtr.innerText = countAtrasadas;
        const avisoAtraso = document.getElementById("dash-geral-os-atrasadas-aviso");
        avisoAtraso.className = countAtrasadas ? "trend trend-down" : "trend trend-up";
        avisoAtraso.innerText = countAtrasadas ? "Requer atenção imediata" : "Nenhum atraso";
        elEq.innerText = state.equipments.length;
    }
    if (state.currentUser && state.currentUser.papel === "tecnico") return; // daqui em diante é financeiro

    const currentMonthInvoices = state.invoices.filter(inv => {
        if (inv.status === "Cancelado") return false;
        return matchesGlobalMonth(inv.dataEmissao);
    });

    const currentMonthTransactions = state.transactions.filter(t => {
        return matchesGlobalMonth(t.dataPagamento || t.data);
    });
    
    // Entradas = Notas Recebidas + Entradas Gerais Avulsas
    const faturamentoNotasRecebido = currentMonthInvoices
        .filter(inv => inv.status === "Recebido")
        .reduce((sum, inv) => sum + inv.valorTotal, 0);

    const receitasAvulsasPagas = currentMonthTransactions
        .filter(t => t.tipo === "Entrada" && t.status === "Pago" && !t.notaFiscalId)
        .reduce((sum, t) => sum + t.valor, 0);

    const totalEntradas = faturamentoNotasRecebido + receitasAvulsasPagas;
    
    // Saídas = Transações de Saída confirmadas
    const totalSaidas = currentMonthTransactions
        .filter(t => t.tipo === "Saída" && t.status === "Pago")
        .reduce((sum, t) => sum + t.valor, 0);

    const totalSaidasPendentes = currentMonthTransactions
        .filter(t => t.tipo === "Saída" && t.status === "Pendente")
        .reduce((sum, t) => sum + t.valor, 0);
        
    const lucroLiquido = totalEntradas - totalSaidas;
    const margemGeral = totalEntradas > 0 ? (lucroLiquido / totalEntradas) * 100 : 0;
    
    document.getElementById("dash-entradas").innerText = formatCurrency(totalEntradas);
    document.getElementById("dash-saidas").innerText = formatCurrency(totalSaidas);
    document.getElementById("dash-saidas-pendentes").innerText = `${formatCurrency(totalSaidasPendentes)} pendentes`;
    
    const lucroElement = document.getElementById("dash-lucro");
    lucroElement.innerText = formatCurrency(lucroLiquido);
    
    const lucroTrendElement = document.getElementById("dash-lucro-trend");
    if (lucroLiquido >= 0) {
        lucroElement.className = "metric-value val-receita";
        lucroTrendElement.className = "trend trend-up";
        lucroTrendElement.innerHTML = `<i class="fa-solid fa-arrow-trend-up"></i> Resultado positivo`;
    } else {
        lucroElement.className = "metric-value val-despesa";
        lucroTrendElement.className = "trend trend-down";
        lucroTrendElement.innerHTML = `<i class="fa-solid fa-arrow-trend-down"></i> Resultado deficitário`;
    }
    
    document.getElementById("dash-margem").innerText = `${margemGeral.toFixed(1)}%`;
    document.getElementById("dash-margem-bar").style.width = `${Math.max(0, Math.min(100, margemGeral))}%`;

    // Equipamentos Instalados (Admin)
    const equipEl = document.getElementById("dash-equip-count");
    if (equipEl) equipEl.innerText = state.equipments.length;

    // Chamados em Aberto (Admin/Corporativo)
    const chamadosCorp = state.tickets.filter(tk => tk.status === "Pendente" || tk.status === "Em Atendimento" || tk.status === "Aguardando Peça");
    const chamadosCorpEl = document.getElementById("dash-chamados-count");
    if (chamadosCorpEl) chamadosCorpEl.innerText = chamadosCorp.length;
    
    renderDashboardCharts();
    renderDashboardAlerts();
}

function renderDashboardAlerts() {
    const alertBody = document.getElementById("dash-alerts-table-body");
    alertBody.innerHTML = "";
    
    const lowMarginInvoices = [];
    
    state.invoices.forEach(inv => {
        if (inv.status === "Cancelado") return;
        
        // Custos das Transações
        const custosTrans = state.transactions
            .filter(t => t.notaFiscalId === inv.id && t.tipo === "Saída")
            .reduce((sum, t) => sum + t.valor, 0);
            
        // Custos de Timesheet Mão de Obra
        const custosTS = state.timesheets
            .filter(ts => ts.notaFiscalId === inv.id)
            .reduce((sum, ts) => sum + ts.custoTotal, 0);
            
        const totalCustos = custosTrans + custosTS;
        const lucro = inv.valorTotal - totalCustos;
        const margem = inv.valorTotal > 0 ? (lucro / inv.valorTotal) * 100 : 0;
        
        if (margem < 20) {
            lowMarginInvoices.push({ ...inv, custos: totalCustos, lucro, margem });
        }
    });
    
    if (lowMarginInvoices.length === 0) {
        alertBody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center text-muted py-4">
                    <i class="fa-solid fa-circle-check text-success mr-1"></i> Excelentes margens de lucro! Nenhuma nota fiscal está com baixa rentabilidade.
                </td>
            </tr>
        `;
        return;
    }
    
    lowMarginInvoices.forEach(item => {
        const row = document.createElement("tr");
        row.innerHTML = `
            <td><strong>${item.numeroNota}</strong></td>
            <td>${item.cliente}</td>
            <td class="font-numeric">${formatCurrency(item.valorTotal)}</td>
            <td class="font-numeric val-despesa">${formatCurrency(item.custos)}</td>
            <td class="font-numeric ${item.lucro >= 0 ? 'val-receita' : 'val-despesa'}">${formatCurrency(item.lucro)}</td>
            <td>
                <span class="badge ${item.margem <= 0 ? 'badge-danger' : 'badge-warning'}">
                    ${item.margem.toFixed(1)}%
                </span>
            </td>
            <td>
                <button class="btn btn-outline btn-sm" onclick="openInvoiceDetails('${item.id}')">
                    <i class="fa-solid fa-magnifying-glass"></i> Detalhes
                </button>
            </td>
        `;
        alertBody.appendChild(row);
    });
}

function renderDashboardCharts() {
    const mesesLabels = [];
    const entradasData = [];
    const saidasData = [];
    
    const dataCursor = new Date();
    dataCursor.setDate(1);
    
    for (let i = 5; i >= 0; i--) {
        const d = new Date(dataCursor.getFullYear(), dataCursor.getMonth() - i, 1);
        const mesIndex = d.getMonth();
        const ano = d.getFullYear();
        
        const nomesMesesCurtos = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
        mesesLabels.push(`${nomesMesesCurtos[mesIndex]}/${String(ano).substr(2)}`);
        
        // Entradas no Mês
        const totalEntradasMes = state.invoices
            .filter(inv => {
                if (inv.status !== "Recebido") return false;
                const p = inv.dataEmissao.split("-");
                return parseInt(p[0]) === ano && (parseInt(p[1]) - 1) === mesIndex;
            })
            .reduce((sum, inv) => sum + inv.valorTotal, 0) + 
            state.transactions
            .filter(t => {
                if (t.tipo !== "Entrada" || t.status !== "Pago" || t.notaFiscalId) return false;
                const p = t.data.split("-");
                return parseInt(p[0]) === ano && (parseInt(p[1]) - 1) === mesIndex;
            })
            .reduce((sum, t) => sum + t.valor, 0);

        // Saídas no Mês
        const totalSaidasMes = state.transactions
            .filter(t => {
                if (t.tipo !== "Saída" || t.status !== "Pago") return false;
                const p = t.data.split("-");
                return parseInt(p[0]) === ano && (parseInt(p[1]) - 1) === mesIndex;
            })
            .reduce((sum, t) => sum + t.valor, 0);

        entradasData.push(totalEntradasMes);
        saidasData.push(totalSaidasMes);
    }
    
    if (state.charts.fluxo) {
        try { state.charts.fluxo.destroy(); } catch(e) {}
    }
    if (state.charts.despesas) {
        try { state.charts.despesas.destroy(); } catch(e) {}
    }
    
    const ctxFluxo = document.getElementById("chart-fluxo-mensal").getContext("2d");
    try {
        state.charts.fluxo = new Chart(ctxFluxo, {
            type: 'bar',
            data: {
                labels: mesesLabels,
                datasets: [
                    { label: 'Entradas (Faturamento)', data: entradasData, backgroundColor: '#10b981', borderRadius: 4 },
                    { label: 'Saídas (Custos)', data: saidasData, backgroundColor: '#ef4444', borderRadius: 4 }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top', labels: { color: '#94a3b8', font: { family: 'Outfit' } } }
                },
                scales: {
                    x: { ticks: { color: '#94a3b8' }, grid: { display: false } },
                    y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' } }
                }
            }
        });
    } catch (e) {
        console.error("Falha ao inicializar o gráfico de fluxo. CDN offline ou bloqueada.", e);
        ctxFluxo.canvas.parentNode.innerHTML = `<div class="text-center text-muted py-4" style="font-size:0.8rem;"><i class="fa-solid fa-triangle-exclamation text-warning"></i> Gráfico indisponível (CDN offline ou bloqueada).</div>`;
    }

    // Despesas Donut (Mês Atual)
    const dataAtual = new Date();
    const anoAtual = dataAtual.getFullYear();
    const mesAtual = dataAtual.getMonth();
    
    const categoriasValores = { "Peças": 0, "Deslocamento": 0, "Impostos": 0, "Serviços": 0, "Salários": 0, "Outros": 0 };
    
    state.transactions
        .filter(t => {
            if (t.tipo !== "Saída" || t.status !== "Pago") return false;
            const p = t.data.split("-");
            return parseInt(p[0]) === anoAtual && (parseInt(p[1]) - 1) === mesAtual;
        })
        .forEach(t => {
            if (categoriasValores[t.categoria] !== undefined) {
                categoriasValores[t.categoria] += t.valor;
            } else {
                categoriasValores["Outros"] += t.valor;
            }
        });
        
    const descCategoriaTraduzida = { "Peças": "Peças de Reposição", "Deslocamento": "Deslocamento / Viagens", "Impostos": "Impostos & Tributos", "Serviços": "Serviços Terceirizados", "Salários": "Salários & Pró-labore", "Outros": "Outros Custos" };
    const despesasCategorias = Object.keys(categoriasValores);
    const despesasValores = Object.values(categoriasValores);
    const totalDespesas = despesasValores.reduce((sum, v) => sum + v, 0);
    
    const ctxDespesas = document.getElementById("chart-despesas-categoria").getContext("2d");
    try {
        if (totalDespesas === 0) {
            state.charts.despesas = new Chart(ctxDespesas, {
                type: 'doughnut',
                data: { labels: ['Sem despesas no mês'], datasets: [{ data: [1], backgroundColor: ['rgba(255,255,255,0.05)'] }] },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
            });
        } else {
            state.charts.despesas = new Chart(ctxDespesas, {
                type: 'doughnut',
                data: {
                    labels: despesasCategorias.map(c => descCategoriaTraduzida[c]),
                    datasets: [{
                        data: despesasValores,
                        backgroundColor: ['#fbbf24', '#60a5fa', '#f87171', '#c084fc', '#34d399', '#94a3b8'],
                        borderWidth: 2,
                        borderColor: '#0f1626'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { position: 'right', labels: { color: '#94a3b8', font: { family: 'Outfit', size: 10 } } }
                    }
                }
            });
        }
    } catch (e) {
        console.error("Falha ao inicializar o gráfico de despesas. CDN offline ou bloqueada.", e);
        ctxDespesas.canvas.parentNode.innerHTML = `<div class="text-center text-muted py-4" style="font-size:0.8rem;"><i class="fa-solid fa-triangle-exclamation text-warning"></i> Gráfico indisponível (CDN offline ou bloqueada).</div>`;
    }
}

/* --------------------------------------------------------------------------
   B. ABA CENTRAL DE NOTAS FISCAIS
   -------------------------------------------------------------------------- */
function renderNotasTable() {
    const tableBody = document.getElementById("table-notas-body");
    tableBody.innerHTML = "";
    
    const query = state.filters.nota.search.toLowerCase();
    const filterStatus = state.filters.nota.status;
    
    const isCliente = state.currentUser && state.currentUser.papel === "cliente";
const nomeCliente = state.currentUser ? state.currentUser.nome : "";

    const filteredInvoices = state.invoices.filter(inv => {
        if (isCliente && inv.cliente !== nomeCliente) return false;

        const matchesSearch = inv.numeroNota.toLowerCase().includes(query) || 
                              inv.cliente.toLowerCase().includes(query) || 
                              (inv.descricao && inv.descricao.toLowerCase().includes(query));
        const matchesStatus = filterStatus === "Todos" || inv.status === filterStatus;
        return matchesSearch && matchesStatus && matchesGlobalMonth(inv.dataEmissao);
    });

    const badgeRegime = document.getElementById("badge-active-tax-regime");
    if (badgeRegime) {
        if (state.taxConfig && state.taxConfig.regime) {
            badgeRegime.textContent = `${state.taxConfig.regime} (${state.taxConfig.simplesAliquota}%)`;
        } else {
            badgeRegime.textContent = "Não Configurado";
        }
    }
    
    if (filteredInvoices.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="9" class="text-center text-muted py-5">Nenhuma nota fiscal encontrada.</td></tr>`;
        return;
    }
    
    filteredInvoices.sort((a, b) => new Date(b.dataEmissao) - new Date(a.dataEmissao));
    
    filteredInvoices.forEach(inv => {
        const despesasNota = state.transactions.filter(t => t.notaFiscalId === inv.id && t.tipo === "Saída");
        const totalCustosTrans = despesasNota.reduce((sum, t) => sum + t.valor, 0);
        
        const totalCustosTS = state.timesheets
            .filter(ts => ts.notaFiscalId === inv.id)
            .reduce((sum, ts) => sum + ts.custoTotal, 0);

        const totalCustos = totalCustosTrans + totalCustosTS;
        const lucroLiquido = inv.valorTotal - totalCustos;
        
        const percCusto = inv.valorTotal > 0 ? (totalCustos / inv.valorTotal) * 100 : 0;
        const percLucro = inv.valorTotal > 0 ? (lucroLiquido / inv.valorTotal) * 100 : 0;
        
        let statusClass = "badge-neutral";
        if (inv.status === "Recebido") statusClass = "badge-success";
        else if (inv.status === "Pendente") statusClass = "badge-warning";
        else if (inv.status === "Cancelado") statusClass = "badge-danger";
        
        const row = document.createElement("tr");
        
        const columnsLucroMargem = state.currentUser && (state.currentUser.papel === "tecnico" || state.currentUser.papel === "cliente")
            ? `<td class="col-hide-tecnico text-end">-</td><td class="col-hide-tecnico text-end">-</td>`
            : `
                <td class="font-numeric col-hide-tecnico text-end ${lucroLiquido >= 0 ? 'val-receita' : 'val-despesa'}">${formatCurrency(lucroLiquido)}</td>
                <td class="col-hide-tecnico text-end">
                    <span class="badge ${percLucro >= 35 ? 'badge-success' : percLucro >= 20 ? 'badge-info' : percLucro > 0 ? 'badge-warning' : 'badge-danger'}">
                        ${percLucro.toFixed(1)}%
                    </span>
                </td>
            `;
        
        let acoesHtml = `
            <button class="btn btn-outline btn-sm" onclick="gerarPDFNota('${inv.id}')" title="Baixar Espelho da Nota">
                <i class="fa-solid fa-file-pdf"></i>
            </button>`;

        if (!isCliente) {
            acoesHtml = `
                <button class="btn btn-outline btn-sm" onclick="openInvoiceDetails('${inv.id}')" title="Ver Gastos / Centro de Custo">
                    <i class="fa-solid fa-list-check"></i>
                </button>
                <button class="btn btn-outline btn-sm" onclick="editInvoice('${inv.id}')" title="Editar Nota">
                    <i class="fa-solid fa-pen-to-square"></i>
                </button>
                <button class="btn btn-outline btn-sm text-danger" onclick="deleteInvoice('${inv.id}')" title="Excluir Nota">
                    <i class="fa-solid fa-trash-can"></i>
                </button>`;
        }

        row.innerHTML = `
            <td><strong>${inv.numeroNota}</strong></td>
            <td>
                <div class="font-weight-bold">${inv.cliente}</div>
                <div class="text-muted" style="font-size: 0.75rem">${formatDate(inv.dataEmissao)}</div>
            </td>
            <td class="font-numeric text-end val-receita">${formatCurrency(inv.valorTotal)}</td>
            <td class="font-numeric text-end val-despesa">${formatCurrency(totalCustos)}</td>
            <td class="font-numeric text-end">
                <span class="${percCusto >= 80 ? 'text-danger' : percCusto >= 50 ? 'text-warning' : 'text-muted'}" style="font-size: 0.8rem">
                    ${percCusto.toFixed(1)}%
                </span>
            </td>
            ${columnsLucroMargem}
            <td><span class="badge ${statusClass}">${inv.status}</span></td>
            <td>
                <div class="d-flex gap-2">
                    ${acoesHtml}
                </div>
            </td>
        `;
        tableBody.appendChild(row);
    });
}

/* --------------------------------------------------------------------------
   C. ABA FLUXO DE CAIXA
   -------------------------------------------------------------------------- */
function renderFluxoTable() {
    const tableBody = document.getElementById("table-transacoes-body");
    tableBody.innerHTML = "";
    
    const query = state.filters.transacao.search.toLowerCase();
    const filterTipo = state.filters.transacao.tipo;
    const filterCategoria = state.filters.transacao.categoria;
    const filterInicio = state.filters.transacao.dataInicio;
    const filterFim = state.filters.transacao.dataFim;
    
    const filteredTransactions = state.transactions.filter(t => {
        const matchesSearch = t.descricao.toLowerCase().includes(query) || 
                              t.categoria.toLowerCase().includes(query) ||
                              (t.valor.toString().includes(query));
        const matchesTipo = filterTipo === "Todos" || t.tipo === filterTipo;
        const matchesCategoria = filterCategoria === "Todos" || t.categoria === filterCategoria;
        
        let matchesData = true;
        if (filterInicio) matchesData = matchesData && (t.data >= filterInicio);
        if (filterFim) matchesData = matchesData && (t.data <= filterFim);
        
        return matchesSearch && matchesTipo && matchesCategoria && matchesData && matchesGlobalMonth(t.dataPagamento || t.data);
    });
    
    if (filteredTransactions.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="8" class="text-center text-muted py-5">Nenhum lançamento encontrado.</td></tr>`;
        return;
    }
    
    filteredTransactions.sort((a, b) => new Date(b.data) - new Date(a.data));
    
    filteredTransactions.forEach(t => {
        let notaBadge = `<span class="text-muted" style="font-size:0.8rem">-</span>`;
        if (t.notaFiscalId) {
            const notaObj = state.invoices.find(n => n.id === t.notaFiscalId);
            if (notaObj) {
                notaBadge = `<span class="badge-link" onclick="openInvoiceDetails('${t.notaFiscalId}')">${notaObj.numeroNota}</span>`;
            }
        }
        
        const tipoBadge = t.tipo === "Entrada" 
            ? `<span class="badge badge-success"><i class="fa-solid fa-circle-arrow-up"></i> Entrada</span>`
            : `<span class="badge badge-danger"><i class="fa-solid fa-circle-arrow-down"></i> Saída</span>`;
            
        const statusBadge = t.status === "Pago" ? `<span class="badge badge-success">Confirmado</span>` : `<span class="badge badge-warning">Pendente</span>`;
            
        const row = document.createElement("tr");
        row.innerHTML = `
            <td class="text-muted">${formatDate(t.data)}</td>
            <td><strong>${t.descricao}</strong></td>
            <td>${tipoBadge}</td>
            <td class="font-numeric text-end ${t.tipo === 'Entrada' ? 'val-receita' : 'val-despesa'}">
                ${t.tipo === 'Entrada' ? '+' : '-'} ${formatCurrency(t.valor)}
            </td>
            <td><span class="badge badge-neutral">${t.categoria}</span></td>
            <td>${notaBadge}</td>
            <td>${statusBadge}</td>
            <td>
                <div class="d-flex gap-2">
                    ${t.comprovanteUrl ? `
                    <button class="btn btn-outline btn-sm text-info" onclick="window.open('${t.comprovanteUrl}', '_blank')" title="Ver Comprovante / Recibo">
                        <i class="fa-solid fa-paperclip"></i>
                    </button>
                    ` : ''}
                    <button class="btn btn-outline btn-sm" onclick="editTransaction('${t.id}')">
                        <i class="fa-solid fa-pen-to-square"></i>
                    </button>
                    <button class="btn btn-outline btn-sm text-danger" onclick="deleteTransaction('${t.id}')">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            </td>
        `;
        tableBody.appendChild(row);
    });
}

/* --------------------------------------------------------------------------
   D. ABA OPERAÇÕES TÉCNICAS (NOVA)
   -------------------------------------------------------------------------- */
function renderEquipamentos() {
    const tbody = document.getElementById("table-equipamentos-body");
    if (!tbody) return;
    tbody.innerHTML = "";
    
    const query = (document.getElementById("search-equipamento") ? document.getElementById("search-equipamento").value : "").toLowerCase();
    const filterCliente = document.getElementById("filter-equipamento-cliente") ? document.getElementById("filter-equipamento-cliente").value : "Todos";
    
    // Popular dropdown de hospitais/clientes se estiver vazio
    updateEquipamentosClientesFilter();
    
    const hoje = new Date();
    const isCliente = state.currentUser && state.currentUser.papel === "cliente";
    const nomeCliente = state.currentUser ? state.currentUser.nome : "";
    
    const filteredEquips = state.equipments.filter(eq => {
        if (isCliente && eq.cliente !== nomeCliente) return false;

        const matchesSearch = (eq.tag || "").toLowerCase().includes(query) || 
                              (eq.nome || "").toLowerCase().includes(query) || 
                              (eq.serial || "").toLowerCase().includes(query);
        const matchesCliente = filterCliente === "Todos" || eq.cliente === filterCliente;
        return matchesSearch && matchesCliente;
    });
    
    if (filteredEquips.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-4">Nenhum equipamento encontrado.</td></tr>`;
        return;
    }
    
    filteredEquips.forEach(eq => {
        // Encontrar todas as notas associadas a esse equipamento
        const notasEquip = state.invoices.filter(inv => inv.equipamentoId === eq.id && inv.status !== "Cancelado");
        let totalCustos = 0;
        
        notasEquip.forEach(inv => {
            const custosTrans = state.transactions
                .filter(t => t.notaFiscalId === inv.id && t.tipo === "Saída")
                .reduce((sum, t) => sum + t.valor, 0);
            const custosTS = state.timesheets
                .filter(ts => ts.notaFiscalId === inv.id)
                .reduce((sum, ts) => sum + ts.custoTotal, 0);
            totalCustos += (custosTrans + custosTS);
        });
        
        // Calcular preventiva atrasada (Ciclo configurado em eq.periodicidade ou 6 meses padrão)
        const mesesCiclo = eq.periodicidade || 6;
        const dataPreventiva = new Date(eq.ultimaPreventiva);
        const dataLimite = new Date(dataPreventiva);
        dataLimite.setMonth(dataPreventiva.getMonth() + mesesCiclo);
        
        const atrasada = hoje > dataLimite;
        let dataPreventivaHTML = formatDate(eq.ultimaPreventiva);
        
        if (atrasada) {
            const diffDias = Math.ceil((hoje - dataLimite) / (1000 * 60 * 60 * 24));
            dataPreventivaHTML = `
                <div class="d-flex flex-column gap-1">
                    <span>${formatDate(eq.ultimaPreventiva)}</span>
                    <span class="badge badge-danger" style="font-size:0.55rem; padding: 2px 4px;">⚠️ Vencida (${diffDias}d)</span>
                </div>
            `;
            if (eq.status === "Operacional") {
                eq.status = "Atenção (Preventiva Atrasada)";
            }
        }
        
        // Status class
        let statusClass = "badge-success";
        if (eq.status.includes("Atenção")) statusClass = "badge-warning";
        else if (eq.status.includes("Parado")) statusClass = "badge-danger";
        
        const row = document.createElement("tr");
        row.innerHTML = `
            <td><strong>${eq.tag}</strong></td>
            <td>
                <div class="font-weight-bold">${eq.nome}</div>
                <div class="text-muted" style="font-size:0.75rem">S/N: ${eq.serial}</div>
            </td>
            <td>${eq.cliente}</td>
            <td><span class="badge ${statusClass}">${eq.status}</span></td>
            <td>${dataPreventivaHTML}</td>
            <td class="font-numeric val-despesa so-valores">${formatCurrency(totalCustos)}</td>
            <td>
                <div class="d-flex gap-2">
                    <button class="btn btn-outline btn-sm" onclick="abrirProntuarioEquipamento('${eq.id}')" title="Ver Prontuário Completo">
                        <i class="fa-solid fa-file-medical"></i> Laudos
                    </button>
                    <button class="btn btn-outline btn-sm" onclick="abrirModalEtiqueta('${eq.id}')" title="Imprimir Etiqueta Inteligente">
                        <i class="fa-solid fa-qrcode"></i> Etiqueta
                    </button>
                    ${isCliente ? '' : `
                    <button class="btn btn-outline btn-sm" onclick="editEquipamento('${eq.id}')" title="Editar Equipamento">
                        <i class="fa-solid fa-pen-to-square"></i>
                    </button>
                    <button class="btn btn-outline btn-sm text-danger" onclick="deleteEquipamento('${eq.id}')" title="Excluir Equipamento">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                    `}
                </div>
            </td>
        `;
        tbody.appendChild(row);
    });
}

function updateEquipamentosClientesFilter() {
    const filter = document.getElementById("filter-equipamento-cliente");
    if (!filter) return;
    
    const activeVal = filter.value;
    filter.innerHTML = '<option value="Todos">Todos os Hospitais</option>';
    
    const clientesUnicos = [...new Set(state.equipments.map(e => e.cliente))];
    clientesUnicos.sort().forEach(c => {
        const option = document.createElement("option");
        option.value = c;
        option.innerText = c;
        filter.appendChild(option);
    });
    
    filter.value = activeVal || "Todos";
}

window.abrirProntuarioEquipamento = function(eqId) {
    const eq = state.equipments.find(item => item.id === eqId);
    if (!eq) return;
    
    document.getElementById("prontuario-equipamento-nome").innerText = eq.nome;
    document.getElementById("prontuario-equipamento-serial").innerText = eq.serial;
    document.getElementById("prontuario-equipamento-tag").innerText = eq.tag;
    document.getElementById("prontuario-equipamento-cliente").innerText = eq.cliente;
    document.getElementById("prontuario-equipamento-preventiva").innerText = formatDate(eq.ultimaPreventiva);
    
    // Status badge no modal
    const badge = document.getElementById("prontuario-equipamento-status-badge");
    badge.innerText = eq.status;
    badge.className = "badge";
    if (eq.status.includes("Operacional")) badge.classList.add("badge-success");
    else if (eq.status.includes("Atenção")) badge.classList.add("badge-warning");
    else badge.classList.add("badge-danger");
    
    // Encontrar todas as intervenções/Notas
    const tbody = document.getElementById("table-prontuario-historico-body");
    tbody.innerHTML = "";
    
    const notasEquip = state.invoices.filter(inv => inv.equipamentoId === eqId && inv.status !== "Cancelado");
    let custoTotalAcumulado = 0;
    
    if (notasEquip.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-4">Nenhuma ordem de serviço ou preventiva registrada para este equipamento.</td></tr>`;
    } else {
        notasEquip.sort((a, b) => new Date(b.dataEmissao) - new Date(a.dataEmissao));
        notasEquip.forEach(inv => {
            // Custos de Peças e Viagem
            const despesasPecasViagem = state.transactions
                .filter(t => t.notaFiscalId === inv.id && t.tipo === "Saída" && (t.categoria === "Peças" || t.categoria === "Deslocamento"))
                .reduce((sum, t) => sum + t.valor, 0);
            
            // Custos de Timesheet
            const despesasMaoObra = state.timesheets
                .filter(ts => ts.notaFiscalId === inv.id)
                .reduce((sum, ts) => sum + ts.custoTotal, 0);
                
            const custoTotalOS = despesasPecasViagem + despesasMaoObra;
            custoTotalAcumulado += custoTotalOS;
            
            const row = document.createElement("tr");
            row.innerHTML = `
                <td><strong>${inv.numeroNota}</strong></td>
                <td class="text-muted" style="font-size:0.75rem">${formatDate(inv.dataEmissao)}</td>
                <td style="font-size:0.775rem">${inv.descricao || "Manutenção preventiva padrão."}</td>
                <td class="font-numeric val-receita so-valores">${formatCurrency(inv.valorTotal)}</td>
                <td class="font-numeric val-despesa so-valores">${formatCurrency(despesasPecasViagem)}</td>
                <td class="font-numeric val-despesa so-valores">${formatCurrency(despesasMaoObra)}</td>
                <td class="font-numeric val-despesa font-weight-bold so-valores">${formatCurrency(custoTotalOS)}</td>
            `;
            tbody.appendChild(row);
        });
    }
    
    document.getElementById("prontuario-equipamento-custo-total").innerText = formatCurrency(custoTotalAcumulado);
    
    // Desgaste de Tubo de Raios-X (Melhoria 4)
    const desgasteBox = document.getElementById("prontuario-desgaste-tubo-box");
    const desgasteBar = document.getElementById("prontuario-desgaste-tubo-bar");
    const desgasteLabel = document.getElementById("prontuario-desgaste-tubo-label");
    
    if (eq.nome.includes("Tomógrafo") || eq.nome.includes("Raio-X")) {
        desgasteBox.style.display = "block";
        
        // Simulação baseada no número de OS/intervenções acumuladas (ex: 22% por OS, limite 100%)
        const totalOS = notasEquip.length;
        const desgastePerc = Math.min(100, Math.max(15, totalOS * 22));
        
        desgasteBar.style.width = `${desgastePerc}%`;
        
        if (desgastePerc < 50) {
            desgasteBar.style.backgroundColor = "var(--color-success)";
            desgasteLabel.innerText = `${desgastePerc}% - Excelente (Vida útil estável)`;
            desgasteLabel.className = "desgaste-status-label text-success";
        } else if (desgastePerc < 80) {
            desgasteBar.style.backgroundColor = "var(--color-warning)";
            desgasteLabel.innerText = `${desgastePerc}% - Atenção (Planejar manutenção corretiva preventiva)`;
            desgasteLabel.className = "desgaste-status-label text-warning";
        } else {
            desgasteBar.style.backgroundColor = "var(--color-danger)";
            desgasteLabel.innerText = `${desgastePerc}% - Crítico! Recomenda-se substituição do tubo imediatamente.`;
            desgasteLabel.className = "desgaste-status-label text-danger";
        }
    } else {
        desgasteBox.style.display = "none";
    }
    
    openModal("modal-prontuario");
};

// CRUD Equipamentos Lógica
window.editEquipamento = async function(id) {
    const eq = state.equipments.find(e => e.id === id);
    if (!eq) return;
    
    document.getElementById("modal-equipamento-title").innerText = "Editar Equipamento";
    document.getElementById("form-equipamento-id").value = eq.id;
    document.getElementById("eq-form-tag").value = eq.tag;
    document.getElementById("eq-form-serial").value = eq.serial;
    document.getElementById("eq-form-nome").value = eq.nome;
    
    const clienteSelect = document.getElementById("eq-form-cliente");
    if (clienteSelect) {
        clienteSelect.innerHTML = '<option value="" disabled selected>Carregando clientes...</option>';
        try {
            const { data, error } = await supabaseClient
                .from('perfis')
                .select('nome')
                .eq('papel', 'cliente')
                .eq('status', 'ativo')
                .order('nome');
                
            clienteSelect.innerHTML = '<option value="" disabled>Selecione um Cliente / Hospital</option>';
            if (!error && data) {
                // Ensure the current eq.cliente is in the list even if not active anymore, for safety
                let foundCurrent = false;
                data.forEach(c => {
                    const opt = document.createElement("option");
                    opt.value = c.nome;
                    opt.innerText = c.nome;
                    clienteSelect.appendChild(opt);
                    if (c.nome === eq.cliente) foundCurrent = true;
                });
                
                if (!foundCurrent && eq.cliente) {
                    const opt = document.createElement("option");
                    opt.value = eq.cliente;
                    opt.innerText = `${eq.cliente} (Atual)`;
                    clienteSelect.appendChild(opt);
                }
            }
        } catch (err) {
            console.error("Erro ao carregar clientes", err);
            clienteSelect.innerHTML = '<option value="" disabled>Erro ao carregar clientes</option>';
        }
    }
    
    document.getElementById("eq-form-cliente").value = eq.cliente;
    document.getElementById("eq-form-status").value = eq.status.includes("Atenção") ? "Atenção" : eq.status.includes("Parado") ? "Parado" : "Operacional";
    document.getElementById("eq-form-preventiva").value = eq.ultimaPreventiva;
    document.getElementById("eq-form-periodicidade").value = eq.periodicidade || 6;
    
    openModal("modal-equipamento");
};

window.deleteEquipamento = function(id) {
    const eq = state.equipments.find(e => e.id === id);
    if (!eq) return;
    
    uiConfirm(`Deseja realmente remover o equipamento ${eq.tag} (${eq.nome}) do parque instalado?`, () => {
        state.equipments = state.equipments.filter(e => e.id !== id);
        addAuditLog("Equipamento Excluído", `Remoção do equipamento ${eq.tag} do hospital ${eq.cliente}`);
        saveStateToLocalStorage();
        renderApp();
    });
};

function renderCalibradores() {
    const tbody = document.getElementById("table-calibradores-body");
    if (!tbody) return;
    tbody.innerHTML = "";
    
    const hoje = new Date();
    
    state.calibrators.forEach(c => {
        const dataProxima = new Date(c.proximaCalibracao);
        const diffTempo = dataProxima - hoje;
        const diffDias = Math.ceil(diffTempo / (1000 * 60 * 60 * 24));
        
        let statusText = "Laudo Válido";
        let statusClass = "badge-success";
        
        if (diffDias <= 0) {
            statusText = "⛔ BLOQUEADO PARA USO";
            statusClass = "badge-danger-glow";
        } else if (diffDias < 30) {
            statusText = "Calibração Próxima";
            statusClass = "badge-warning-glow";
        }
        
        const row = document.createElement("tr");
        row.innerHTML = `
            <td><strong>${c.nome}</strong></td>
            <td class="text-muted">${c.serial}</td>
            <td>${formatDate(c.ultimaCalibracao)}</td>
            <td>${formatDate(c.proximaCalibracao)}</td>
            <td class="font-numeric ${diffDias <= 0 ? 'text-danger font-weight-bold' : diffDias < 30 ? 'text-warning' : 'text-muted'}">${diffDias} dias</td>
            <td><span class="badge ${statusClass}" style="font-size:0.7rem; padding:4px 8px;">${statusText}</span></td>
            <td>
                <div class="d-flex gap-2">
                    <button class="btn btn-outline btn-sm" onclick="visualizarCertificadoRBC('${c.id}')" title="Ver Certificado RBC">
                        <i class="fa-solid fa-medal text-secondary"></i> Certificado
                    </button>
                    ${state.currentUser && state.currentUser.papel === "cliente" ? "" : `
                    <button class="btn btn-outline btn-sm text-danger" onclick="deleteCalibrador('${c.id}')">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                    `}
                </div>
            </td>
        `;
        tbody.appendChild(row);
    });
}

window.visualizarCertificadoRBC = function(id) {
    const cal = state.calibrators.find(c => c.id === id);
    if (!cal) return;
    
    document.getElementById("cert-instrumento").innerText = cal.nome;
    document.getElementById("cert-serial").innerText = cal.serial;
    
    // Fallbacks para campos novos em calibradores antigos
    document.getElementById("cert-fabricante").innerText = cal.fabricante || "Fluke Biomedical / BIO-TEK";
    
    document.getElementById("cert-ultima").innerText = formatDate(cal.ultimaCalibracao);
    document.getElementById("cert-validade").innerText = formatDate(cal.proximaCalibracao);
    
    document.getElementById("cert-engenheiro").innerText = cal.engenheiro || "";
    document.getElementById("cert-engenheiro").parentElement.style.display = cal.engenheiro ? "block" : "none";
    
    document.getElementById("cert-crea").innerText = cal.crea || "";
    document.getElementById("cert-crea").parentElement.style.display = cal.crea ? "block" : "none";
    
    document.getElementById("cert-assinatura-bloco").style.display = cal.engenheiro ? "block" : "none";
    
    // Gerar um número de laudo aleatório mas persistente baseado no serial
    const hashNum = cal.serial.replace(/[^0-9]/g, "") || "488192";
    document.getElementById("cert-numero").innerText = `L-${hashNum}/2026`;
    
    openModal("modal-certificado");
};

window.deleteCalibrador = function(id) {
    const cal = state.calibrators.find(c => c.id === id);
    if (!cal) return;
    
    uiConfirm(`Excluir o calibrador biométrico ${cal.nome} (${cal.serial}) da base de ferramentas?`, () => {
        state.calibrators = state.calibrators.filter(c => c.id !== id);
        addAuditLog("Calibrador Excluído", `Remoção do calibrador ${cal.nome}`);
        saveStateToLocalStorage();
        renderApp();
    });
};

window.copiarLinkProposta = function(id) {
    const link = window.location.origin + '/proposta.html?id=' + id;
    navigator.clipboard.writeText(link).then(() => {
        uiAlert("Link da Proposta Comercial copiado com sucesso! Agora é só colar no WhatsApp do cliente.");
    }).catch(err => {
        console.error('Erro ao copiar', err);
        prompt("Copie o link abaixo:", link);
    });
};

function renderCotacoes() {
    const tbody = document.getElementById("table-cotacoes-body");
    if (!tbody) return;
    tbody.innerHTML = "";
    const isCliente = state.currentUser && state.currentUser.papel === "cliente";
    
    state.quotations.forEach(q => {
        if (isCliente) {
            // Verifica se o equipamento da cotação pertence ao hospital do cliente
            let eqAssociado = null;
            if (q.equipamentoId) {
                eqAssociado = state.equipments.find(e => e.id === q.equipamentoId);
            } else {
                eqAssociado = state.equipments.find(e => e.nome === q.equipamento && e.cliente === state.currentUser.nome);
            }
            
            if (!eqAssociado || eqAssociado.cliente !== state.currentUser.nome) {
                return; // Esconde a cotação se não for do hospital do cliente
            }
        }
        
        let actionBtn = "";
        let statusClass = "badge-neutral";
        
        if (q.status === "Pendente") {
            statusClass = "badge-warning";
            // Admin, Financeiro ou Cliente podem aprovar ou recusar a cotação
            if (state.currentUser.papel !== "tecnico") {
                actionBtn = `
                    <button class="btn btn-sm btn-outline" style="color: #4ade80; border-color: #4ade80; background: transparent; padding: 4px 8px;" onclick="aprovarCotacao('${q.id}')" title="Aprovar">
                        <i class="fa-solid fa-check"></i> Aprovar
                    </button>
                    <button class="btn btn-sm btn-outline" style="color: #f87171; border-color: #f87171; background: transparent; padding: 4px 8px; margin-left: 5px;" onclick="recusarCotacao('${q.id}')" title="Recusar">
                        <i class="fa-solid fa-xmark"></i> Recusar
                    </button>
                `;
            }
        } else if (q.status === "Aprovado") {
            statusClass = "badge-success";
        } else if (q.status === "Recusado") {
            statusClass = "badge-danger";
        }
        
        const row = document.createElement("tr");
        row.innerHTML = `
            <td>
                <strong>${q.peca}</strong>
                <br><button class="btn btn-sm btn-outline mt-1" style="font-size: 0.7rem; padding: 2px 6px; background: rgba(56, 189, 248, 0.1); color: #38bdf8; border-color: rgba(56, 189, 248, 0.2);" onclick="verDetalhesCotacao('${q.id}')"><i class="fa-solid fa-eye"></i> Ver Detalhes</button>
            </td>
            <td>${q.equipamento}</td>
            <td>${q.solicitante}</td>
            <td class="text-muted">${q.fornecedor}</td>
            <td class="font-numeric so-orcamentos">${formatCurrency(q.valor || 0)}</td>
            <td><span class="badge ${statusClass}">${q.status}</span></td>
            <td>
                <div class="d-flex gap-2">
                    ${actionBtn}
                    <button class="btn btn-outline btn-sm so-orcamentos" style="color: #ef4444; border-color: #ef4444; background: transparent; padding: 4px 8px;" onclick="baixarPdfOrcamento('${q.id}')" title="Baixar em PDF">
                        <i class="fa-solid fa-file-pdf"></i>
                    </button>
                    <button class="btn btn-outline btn-sm so-orcamentos" style="color: #6366f1; border-color: #6366f1; background: transparent; padding: 4px 8px;" onclick="copiarLinkProposta('${q.id}')" title="Copiar Link Público">
                        <i class="fa-solid fa-link"></i>
                    </button>
                    ${isCliente ? '' : `<button class="btn btn-outline btn-sm text-danger" onclick="deleteCotacao('${q.id}')" title="Excluir Cotação">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>`}
                </div>
            </td>
        `;
        tbody.appendChild(row);
    });
}

window.aprovarCotacao = function(id) {
    const q = state.quotations.find(cot => cot.id === id);
    if (!q) return;
    
    // Se for admin ou financeiro, dá a opção de como lançar
    if (state.currentUser.papel === "admin" || state.currentUser.papel === "financeiro") {
        document.getElementById("admin-cot-id").value = id;
        document.getElementById("admin-cot-text").innerText = `Aprovar a cotação de ${q.peca} no valor de ${formatCurrency(q.valor)}?`;
        openModal("modal-admin-cotacao");
    } else {
        // Fluxo Cliente (Padrão: Gera Entrada)
        uiConfirm(`Aprovar a cotação da peça "${q.peca}" no valor de ${formatCurrency(q.valor)}?`, () => {
            q.status = "Aprovado";
            
            // Gera automaticamente um faturamento (Entrada) a receber no Fluxo de Caixa
            const novaReceita = {
                id: generateUUID(),
                data: new Date().toISOString().slice(0,10),
                descricao: `Faturamento de Peça: ${q.peca}`,
                tipo: "Entrada",
                valor: q.valor,
                categoria: "Peças",
                status: "Pendente", // Pendente de recebimento do cliente
                notaFiscalId: ""
            };
            state.transactions.push(novaReceita);
            
            addAuditLog("Aprovação de Peça", `Orçamento aprovado pelo cliente: ${q.peca} - Valor a faturar: ${formatCurrency(q.valor)}`);
            saveStateToLocalStorage();
            renderApp();
            uiAlert(`Sucesso! A cotação foi aprovada e um Faturamento (ENTRADA) de ${formatCurrency(q.valor)} foi criado no Fluxo de Caixa aguardando pagamento.`);
        });
    }
};

window.recusarCotacao = function(id) {
    const q = state.quotations.find(cot => cot.id === id);
    if (!q) return;
    
    uiConfirm(`Tem certeza que deseja recusar a compra da peça "${q.peca}"?`, () => {
        q.status = "Recusado";
        addAuditLog("Recusa de Peça", `Compra recusada: ${q.peca}`);
        saveStateToLocalStorage();
        renderApp();
        uiAlert(`Cotação recusada com sucesso.`);
    });
};

window.verDetalhesCotacao = function(id) {
    const q = state.quotations.find(cot => cot.id === id);
    if (!q) return;
    
    document.getElementById("det-cot-peca").innerText = q.peca;
    document.getElementById("det-cot-equipamento").innerText = q.equipamento;
    document.getElementById("det-cot-solicitante").innerText = q.solicitante;
    document.getElementById("det-cot-fornecedor").innerText = q.fornecedor;
    document.getElementById("det-cot-valor").innerText = formatCurrency(q.valor || 0);
    
    const imgContainer = document.getElementById("det-cot-imagem-container");
    const imgEl = document.getElementById("det-cot-imagem");
    
    if (q.imagem) {
        imgEl.src = q.imagem;
        document.getElementById("det-cot-imagem-link").href = q.imagem;
        imgContainer.style.display = "block";
    } else {
        imgEl.src = "";
        document.getElementById("det-cot-imagem-link").href = "#";
        imgContainer.style.display = "none";
    }
    
    openModal("modal-detalhes-cotacao");
};

window.deleteCotacao = function(id) {
    const q = state.quotations.find(cot => cot.id === id);
    if (!q) return;
    
    uiConfirm(`Excluir a requisição de cotação da peça "${q.peca}"?`, () => {
        state.quotations = state.quotations.filter(cot => cot.id !== id);
        addAuditLog("Cotação Excluída", `Remoção da cotação de ${q.peca}`);
        saveStateToLocalStorage();
        renderApp();
    });
};

function renderChamados() {
    const tbody = document.getElementById("table-chamados-body");
    if (!tbody) return;
    tbody.innerHTML = "";
    
    const hoje = new Date();
    
    const isCliente = state.currentUser && state.currentUser.papel === "cliente";
    const isTecnico = state.currentUser && state.currentUser.papel === "tecnico";
    
    state.tickets.forEach(tk => {
        if (isCliente && tk.hospital !== state.currentUser.nome) return;
        if (isTecnico && tk.responsavelNome !== state.currentUser.nome) return;
        
        let statusClass = "badge-info";
        if (tk.status === "Pendente") statusClass = "badge-warning";
        else if (tk.status === "Aguardando Peça") statusClass = "badge-warning";
        else if (tk.status === "Encerrado") statusClass = "badge-success";
        
        // Calcular tempo restante do SLA regressivo
        const dataLimiteSLA = vencimentoSLA(tk);
        
        let tempoRestanteHTML = "";
        let actionBtn = "";
        
        if (tk.status === "Encerrado") {
            tempoRestanteHTML = `<span class="badge badge-success-glow"><i class="fa-solid fa-check-double"></i> OS Concluída</span>`;
            actionBtn = `
                <button class="btn btn-secondary btn-sm" onclick="visualizarLaudoRAT('${tk.id}')" title="Visualizar RAT Completo">
                    <i class="fa-solid fa-file-invoice"></i> Laudo RAT
                </button>
            `;
        } else {
            const diffTime = dataLimiteSLA - hoje;
            const totalSLA = tk.slaHoras * 60 * 60 * 1000;
            const tempoDecorrido = totalSLA - diffTime;
            const progressoPerc = Math.max(0, Math.min(100, (tempoDecorrido / totalSLA) * 100));
            
            if (diffTime <= 0) {
                tempoRestanteHTML = `
                    <div class="d-flex flex-column gap-1">
                        <span class="text-danger font-weight-bold" style="font-size:0.75rem">⚠️ SLA Estourado</span>
                        <div class="progress-bar-container" style="margin-top:0; width: 100px; height: 6px;">
                            <div class="progress-bar-fill" style="width: 100%; background:var(--color-danger)"></div>
                        </div>
                    </div>
                `;
            } else {
                const diffHours = Math.floor(diffTime / (1000 * 60 * 60));
                const diffMins = Math.floor((diffTime % (1000 * 60 * 60)) / (1000 * 60));
                
                const barColor = progressoPerc > 80 ? "var(--color-danger)" : progressoPerc > 50 ? "var(--color-warning)" : "var(--color-success)";
                
                tempoRestanteHTML = `
                    <div class="d-flex flex-column gap-1">
                        <span class="text-muted" style="font-size:0.75rem">${diffHours}h ${diffMins}m restantes</span>
                        <div class="progress-bar-container" style="margin-top:0; width: 100px; height: 6px;">
                            <div class="progress-bar-fill" style="width: ${progressoPerc.toFixed(0)}%; background:${barColor}"></div>
                        </div>
                    </div>
                `;
            }
            
            if (isCliente) {
                // Cliente apenas visualiza o status e pode ver o RAT se encerrado
                if (tk.status === "Encerrado") {
                    actionBtn = `
                        <button class="btn btn-secondary btn-sm" onclick="visualizarLaudoRAT('${tk.id}')" title="Visualizar RAT Completo">
                            <i class="fa-solid fa-file-invoice"></i> Laudo RAT
                        </button>
                    `;
                } else {
                    actionBtn = `<span class="text-muted" style="font-size:0.8rem">Aguardando</span>`;
                }
            } else {
                if (tk.status === "Pendente") {
                    actionBtn = `
                        <button class="btn btn-primary btn-sm" onclick="iniciarAtendimentoChamado('${tk.id}')" title="Direcionar e Iniciar Atendimento Técnico">
                            <i class="fa-solid fa-play"></i> Direcionar OS
                        </button>
                    `;
                } else if (tk.status !== "Encerrado") {
                    actionBtn = `
                        <button class="btn btn-primary btn-sm" onclick="abrirExecucaoChamado('${tk.id}')" style="background:#581c87; border-color:#581c87;" title="Executar Manutenção e Assinar RAT">
                            <i class="fa-solid fa-clipboard-check"></i> Executar OS
                        </button>
                    `;
                }
            }
        }
        
        const row = document.createElement("tr");
        row.innerHTML = `
            <td><strong>${tk.numero}</strong></td>
            <td>${tk.hospital}</td>
            <td>${tk.equipamento}</td>
            <td><span class="badge badge-neutral">${tk.tipo}</span></td>
            <td>${tk.slaHoras} horas</td>
            <td>${tempoRestanteHTML}</td>
            <td><span class="badge ${statusClass}">${tk.status}</span></td>
            <td>
                <div class="d-flex gap-2">
                    ${actionBtn}
                    ${isCliente ? '' : `<button class="btn btn-outline btn-sm text-danger" onclick="deleteChamado('${tk.id}')">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>`}
                </div>
            </td>
        `;
        tbody.appendChild(row);
    });
}

window.iniciarAtendimentoChamado = async function(id) {
    const tk = state.tickets.find(t => t.id === id);
    if (!tk) return;
    
    try {
        const tecnicos = await listaDeTecnicos();
        
        if (!tecnicos || tecnicos.length === 0) {
            uiAlert("Nenhum técnico ativo encontrado na Gestão de Acessos.", "warning");
            return;
        }
        
        const options = tecnicos.map(t => t.nome);
        
        uiSelectPrompt(`Direcionar Chamado/OS ${tk.numero}\nSelecione o técnico responsável:`, options, (tecnico) => {
            if (!tecnico) return; // Cancelou
            
            tk.status = "Em Atendimento";
            tk.responsavelNome = tecnico;
            tk.dataInicioAtendimento = new Date().toISOString();
            
            addAuditLog("OS Direcionada/Iniciada", `OS ${tk.numero} direcionada para o técnico ${tk.responsavelNome}`);
            saveStateToLocalStorage();
            renderApp();
            uiAlert(`Atendimento da OS ${tk.numero} direcionado para ${tk.responsavelNome} com sucesso!`);
        });
    } catch(err) {
        console.error("Erro ao buscar técnicos:", err);
        uiAlert("Ocorreu um erro ao buscar os técnicos disponíveis.", "error");
    }
};

window.abrirExecucaoChamado = function(id) {
    const tk = state.tickets.find(t => t.id === id);
    if (!tk) return;
    
    document.getElementById("rat-exec-id").value = tk.id;
    document.getElementById("rat-info-os").innerText = tk.numero;
    document.getElementById("rat-info-equipamento").innerText = tk.equipamento;
    document.getElementById("rat-info-hospital").innerText = tk.hospital;
    document.getElementById("rat-info-inicio").innerText = formatDateTime(tk.dataInicioAtendimento || tk.dataAbertura);
    
    // Limpar formulário de execução
    document.getElementById("rat-exec-servico").value = "";
    document.getElementById("rat-exec-resp-nome").value = "";
    document.getElementById("rat-exec-resp-cargo").value = "";
    
    // Limpar previews de fotos
    const preview = document.getElementById("rat-photos-preview");
    preview.innerHTML = `<span class="text-muted" style="font-size:0.75rem;">Nenhuma foto selecionada. Use o simulador para testes rápidos!</span>`;
    preview.dataset.photosJson = "[]";
    
    // Inicializar o canvas de desenho de assinatura
    setTimeout(() => {
        clearSignatureCanvas("rat-signature-canvas");
        clearSignatureCanvas("rat-tecnico-signature-canvas");
        // Configuramos os listeners (se já configurado antes, eles sobrepõem, mas idealmente seria só na primeira vez)
        setupRatSignatureCanvas();
    }, 200);
    
    openModal("modal-executar-chamado");
};

function eqMatch(str1, str2) {
    if (!str1 || !str2) return false;
    const s1 = String(str1).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const s2 = String(str2).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return s1.includes(s2) || s2.includes(s1);
}

window.deleteChamado = function(id) {
    const tk = state.tickets.find(t => t.id === id);
    if (!tk) return;
    
    uiConfirm(`Remover chamado técnico ${tk.numero} da base?`, () => {
        state.tickets = state.tickets.filter(t => t.id !== id);
        addAuditLog("Chamado Excluído", `Remoção do chamado ${tk.numero}`);
        saveStateToLocalStorage();
        renderApp();
    });
};

/* --------------------------------------------------------------------------
   E. ABA BI & RELATÓRIOS CONTÁBEIS (NOVA)
   -------------------------------------------------------------------------- */
function renderRelatorios() {
    // 1. Calcular Ponto de Equilíbrio
    // Custos fixos = Salários (independente de nota) + Contabilidade/Outros (independente de nota)
    const custosFixosGerais = state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data))
        .filter(t => t.tipo === "Saída" && t.status === "Pago" && (t.categoria === "Salários" || t.categoria === "Outros"))
        .reduce((sum, t) => sum + t.valor, 0);

    // Rateio geral (Melhoria 14)
    // Faturamento bruto atual (Notas Recebidas)
    const faturamentoBruto = state.invoices.filter(i => matchesGlobalMonth(i.dataEmissao))
        .filter(inv => inv.status === "Recebido")
        .reduce((sum, inv) => sum + inv.valorTotal, 0);

    const taxaRateio = state.rateioConfig / 100;
    const custoFixoRateado = faturamentoBruto * taxaRateio;
    const totalCustosFixos = custosFixosGerais + custoFixoRateado;
    
    // Margem de contribuição média (lucro antes dos custos fixos / faturamento)
    // Para simplificar, usamos a margem operacional média da empresa
    const margemMedia = 0.40; // 40% de margem operacional padrão
    const pontoEquilibrio = totalCustosFixos / margemMedia;
    
    document.getElementById("bi-break-even-value").innerText = formatCurrency(pontoEquilibrio);
    
    // Barra de progresso do Break-Even
    const percProgressoMeta = faturamentoBruto > 0 ? (faturamentoBruto / pontoEquilibrio) * 100 : 0;
    document.getElementById("bi-break-even-bar").style.width = `${Math.min(100, percProgressoMeta)}%`;
    document.getElementById("bi-break-even-label").innerText = `Faturado: ${formatCurrency(faturamentoBruto)} (${percProgressoMeta.toFixed(0)}% da Meta)`;

    // 2. Projeção de Caixa (30 dias)
    const saldoAtual = state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data))
        .filter(t => t.status === "Pago")
        .reduce((sum, t) => sum + (t.tipo === "Entrada" ? t.valor : -t.valor), 0) + 
        state.invoices.filter(i => matchesGlobalMonth(i.dataEmissao))
        .filter(inv => inv.status === "Recebido")
        .reduce((sum, inv) => sum + inv.valorTotal, 0);

    // Contas a receber (Notas pendentes)
    const aReceber = state.invoices.filter(i => matchesGlobalMonth(i.dataEmissao))
        .filter(inv => inv.status === "Pendente")
        .reduce((sum, inv) => sum + inv.valorTotal, 0);

    // Contas a pagar (Transações pendentes)
    const aPagar = state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data))
        .filter(t => t.status === "Pendente" && t.tipo === "Saída")
        .reduce((sum, t) => sum + t.valor, 0);

    const saldoProjetado = saldoAtual + aReceber - aPagar;
    document.getElementById("bi-projection-value").innerText = formatCurrency(saldoProjetado);
    
    const projStatus = document.getElementById("bi-projection-status");
    if (saldoProjetado >= 0) {
        projStatus.className = "trend trend-up";
        projStatus.innerHTML = `<i class="fa-solid fa-circle-check"></i> Caixa saudável`;
    } else {
        projStatus.className = "trend trend-down";
        projStatus.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> Risco de caixa`;
    }

    // 3. Renderizar DRE (Melhoria 1)
    renderDRETable(faturamentoBruto, custoFixoRateado, custosFixosGerais);

    // 4. Renderizar Curva ABC (Melhoria 3)
    renderCurvaABC();

    // 5. Renderizar Gráfico de Projeção (Melhoria 4)
    renderProjectionChart(saldoAtual, aReceber, aPagar);
}

function renderDRETable(faturamentoBruto, custoFixoRateado, custosFixosGerais) {
    const tbody = document.getElementById("dre-table-body");
    tbody.innerHTML = "";
    
    // Impostos Totais Retidos nas Notas Recebidas
    const totalImpostos = state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data))
        .filter(t => t.tipo === "Saída" && t.categoria === "Impostos")
        .reduce((sum, t) => sum + t.valor, 0);

    const receitaLiquida = faturamentoBruto - totalImpostos - custoFixoRateado;

    // Custos diretos (Peças, Deslocamentos de campo, Serviços diretos e Mão de Obra Timesheet das Notas recebidas)
    const custosDiretosTrans = state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data))
        .filter(t => t.tipo === "Saída" && ["Peças", "Deslocamento", "Serviços"].includes(t.categoria))
        .reduce((sum, t) => sum + t.valor, 0);

    const custosDiretosTS = state.timesheets.filter(t => matchesGlobalMonth(t.data)).reduce((sum, ts) => sum + ts.custoTotal, 0);
    const custoServicoPrestado = custosDiretosTrans + custosDiretosTS;
    
    const margemBruta = receitaLiquida - custoServicoPrestado;
    const resultadoExercicio = margemBruta - custosFixosGerais;
    
    const rows = [
        { desc: "(=) RECEITA BRUTA DE SERVIÇOS", valor: faturamentoBruto, classe: "dre-total" },
        { desc: "(-) Impostos s/ Faturamento (Retenções)", valor: totalImpostos, classe: "dre-sub val-despesa" },
        { desc: "(-) Rateio de Custos Fixo Corporativo", valor: custoFixoRateado, classe: "dre-sub val-despesa" },
        { desc: "(=) RECEITA LÍQUIDA DE SERVIÇOS", valor: receitaLiquida, classe: "dre-total" },
        { desc: "(-) Custos dos Serviços Prestados (CSP)", valor: custoServicoPrestado, classe: "dre-sub val-despesa" },
        { desc: "    ⚖️ Peças de Reposição & Materiais", valor: state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data)).filter(t => t.categoria === "Peças").reduce((sum, t) => sum + t.valor, 0), classNested: true },
        { desc: "    ⚖️ Deslocamento & Estadias", valor: state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data)).filter(t => t.categoria === "Deslocamento").reduce((sum, t) => sum + t.valor, 0), classNested: true },
        { desc: "    ⚖️ Mão de Obra Direta (Timesheet)", valor: custosDiretosTS, classNested: true },
        { desc: "(=) MARGEM BRUTA DE SERVIÇOS", valor: margemBruta, classe: "dre-total" },
        { desc: "(-) Despesas Administrativas / Fixas", valor: custosFixosGerais, classe: "dre-sub val-despesa" },
        { desc: "    ⚖️ Honorários de Contabilidade", valor: state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data)).filter(t => t.tipo === "Saída" && t.descricao && t.descricao.toLowerCase().includes("contabilidade")).reduce((sum, t) => sum + t.valor, 0), classNested: true },
        { desc: "    ⚖️ Retiradas de Sócios (Salários)", valor: state.transactions.filter(t => matchesGlobalMonth(t.dataPagamento || t.data)).filter(t => t.tipo === "Saída" && t.categoria === "Salários").reduce((sum, t) => sum + t.valor, 0), classNested: true },
        { desc: "(=) RESULTADO LÍQUIDO DO EXERCÍCIO (LUCRO)", valor: resultadoExercicio, classe: "dre-net-profit" }
    ];
    
    rows.forEach(r => {
        const tr = document.createElement("tr");
        if (r.classe) tr.className = r.classe;
        
        let labelHTML = r.desc;
        if (r.classNested) {
            labelHTML = `<td style="padding-left:60px; font-size:0.775rem; color:var(--color-text-muted)">${r.desc}</td>`;
        } else {
            labelHTML = `<td><strong>${r.desc}</strong></td>`;
        }
        
        const valorColorClass = r.classe && r.classe.includes("net-profit")
            ? (r.valor >= 0 ? "val-receita" : "val-despesa")
            : (r.classe && r.classe.includes("total") ? "" : (r.classe && r.classe.includes("despesa") ? "val-despesa" : ""));
            
        tr.innerHTML = `
            ${labelHTML}
            <td class="font-numeric text-right ${valorColorClass}" style="text-align:right">${formatCurrency(r.valor)}</td>
        `;
        tbody.appendChild(tr);
    });
}

function renderCurvaABC() {
    const tbody = document.getElementById("table-abc-clientes-body");
    tbody.innerHTML = "";
    
    const faturamentosClientes = {};
    const custosClientes = {};
    
    state.invoices.forEach(inv => {
        if (inv.status !== "Recebido") return;
        
        if (!faturamentosClientes[inv.cliente]) {
            faturamentosClientes[inv.cliente] = 0;
            custosClientes[inv.cliente] = 0;
        }
        
        faturamentosClientes[inv.cliente] += inv.valorTotal;
        
        // Somar custos vinculados
        const custosTrans = state.transactions
            .filter(t => t.notaFiscalId === inv.id && t.tipo === "Saída")
            .reduce((sum, t) => sum + t.valor, 0);
        const custosTS = state.timesheets
            .filter(ts => ts.notaFiscalId === inv.id)
            .reduce((sum, ts) => sum + ts.custoTotal, 0);
            
        custosClientes[inv.cliente] += (custosTrans + custosTS);
    });
    
    const rankingClientes = Object.keys(faturamentosClientes).map(cli => {
        const fat = faturamentosClientes[cli];
        const custo = custosClientes[cli];
        const lucro = fat - custo;
        const margem = fat > 0 ? (lucro / fat) * 100 : 0;
        return { cliente: cli, faturamento: fat, margem };
    });
    
    // Ordenar curva ABC pelo faturamento decrescente
    rankingClientes.sort((a, b) => b.faturamento - a.faturamento);
    
    if (rankingClientes.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" class="text-center text-muted py-3">Sem faturamento registrado.</td></tr>`;
        return;
    }
    
    rankingClientes.forEach((item, index) => {
        let letraCurva = "A";
        let curvaClass = "badge-success";
        if (index === 1) {
            letraCurva = "B";
            curvaClass = "badge-info";
        } else if (index > 1) {
            letraCurva = "C";
            curvaClass = "badge-neutral";
        }
        
        const row = document.createElement("tr");
        row.innerHTML = `
            <td>
                <span class="badge ${curvaClass}" style="font-size:0.6rem; padding: 2px 5px; margin-right:4px;">${letraCurva}</span>
                <strong>${item.cliente}</strong>
            </td>
            <td class="font-numeric">${formatCurrency(item.faturamento)}</td>
            <td class="font-numeric val-receita">${item.margem.toFixed(1)}%</td>
        `;
        tbody.appendChild(row);
    });
}

function renderProjectionChart(saldoAtual, aReceber, aPagar) {
    const dias = Array.from({ length: 30 }, (_, i) => i + 1);
    const saldos = [];
    
    let saldoCursor = saldoAtual;
    const valorDiarioReceber = aReceber / 10; // Distribuir recebimento
    const valorDiarioPagar = aPagar / 15; // Distribuir pagamentos
    
    for (let d = 1; d <= 30; d++) {
        // Simular pagamentos nos dias 5, 10 e 20
        if (d === 5 || d === 10 || d === 20) {
            saldoCursor -= (aPagar / 3);
        }
        // Simular faturamento entrando nos dias 10 e 25
        if (d === 10 || d === 25) {
            saldoCursor += (aReceber / 2);
        }
        saldos.push(saldoCursor);
    }
    
    if (state.charts.projection) {
        try { state.charts.projection.destroy(); } catch(e) {}
    }
    
    const ctx = document.getElementById("chart-projection-line").getContext("2d");
    try {
        state.charts.projection = new Chart(ctx, {
            type: 'line',
            data: {
                labels: dias,
                datasets: [{
                    label: 'Saldo Projetado (R$)',
                    data: saldos,
                    borderColor: '#8b5cf6',
                    borderWidth: 2,
                    backgroundColor: 'rgba(139, 92, 246, 0.05)',
                    fill: true,
                    tension: 0.3
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { ticks: { color: '#94a3b8', font: { size: 9 } }, grid: { display: false } },
                    y: { ticks: { color: '#94a3b8', font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.05)' } }
                }
            }
        });
    } catch (e) {
        console.error("Falha ao inicializar o gráfico de projeção. CDN offline ou bloqueada.", e);
        ctx.canvas.parentNode.innerHTML = `<div class="text-center text-muted py-4" style="font-size:0.8rem;"><i class="fa-solid fa-triangle-exclamation text-warning"></i> Gráfico indisponível (CDN offline ou bloqueada).</div>`;
    }
}

// ==========================================================================
// GAVETA DE DETALHES DA NOTA (TIMESHEET, COBRANÇAS, ASSINATURA)
// ==========================================================================
function updateInvoiceDetailsModal(invoiceId) {
    const inv = state.invoices.find(n => n.id === invoiceId);
    if (!inv) return;
    
    // Dados de Cabeçalho da Nota
    document.getElementById("detalhe-nota-numero").innerText = `Centro de Custos: ${inv.numeroNota}`;
    document.getElementById("detalhe-nota-cliente").innerText = inv.cliente;
    document.getElementById("detalhe-nota-descricao").innerText = inv.descricao || "Nenhuma descrição fornecida.";
    document.getElementById("detalhe-nota-data").innerText = formatDate(inv.dataEmissao);
    
    // Setar badge de status
    const badge = document.getElementById("detalhe-nota-status-badge");
    badge.innerText = inv.status;
    badge.className = "badge";
    if (inv.status === "Recebido") badge.classList.add("badge-success");
    else if (inv.status === "Pendente") badge.classList.add("badge-warning");
    else if (inv.status === "Cancelado") badge.classList.add("badge-danger");
    
    // 1. Filtrar despesas vinculadas a esta nota
    const custosVinculados = state.transactions.filter(t => t.notaFiscalId === invoiceId);
    const totalCustosTrans = custosVinculados.filter(t => t.tipo === "Saída").reduce((sum, t) => sum + t.valor, 0);
    
    // Custos do Timesheet (Mão de Obra)
    const custosTS = state.timesheets.filter(ts => ts.notaFiscalId === invoiceId);
    const totalCustosTS = custosTS.reduce((sum, ts) => sum + ts.custoTotal, 0);
        
    const totalCustos = totalCustosTrans + totalCustosTS;
    const totalLucro = inv.valorTotal - totalCustos;
    const percCusto = inv.valorTotal > 0 ? (totalCustos / inv.valorTotal) * 100 : 0;
    const percLucro = inv.valorTotal > 0 ? (totalLucro / inv.valorTotal) * 100 : 0;
    
    // Atualizar os gauges financeiros no modal
    document.getElementById("detalhe-nota-valor-faturado").innerText = formatCurrency(inv.valorTotal);
    document.getElementById("detalhe-nota-valor-custos").innerText = formatCurrency(totalCustos);
    
    const custoPercElement = document.getElementById("detalhe-nota-custo-perc");
    custoPercElement.innerText = `${percCusto.toFixed(1)}% do faturamento`;
    
    document.getElementById("detalhe-nota-lucro-liquido").innerText = formatCurrency(totalLucro);
    
    const margemPercElement = document.getElementById("detalhe-nota-margem-perc");
    margemPercElement.innerText = `${percLucro.toFixed(1)}%`;
    
    if (percLucro >= 35) margemPercElement.className = "percentage text-success font-weight-bold";
    else if (percLucro >= 20) margemPercElement.className = "percentage text-info font-weight-bold";
    else if (percLucro > 0) margemPercElement.className = "percentage text-warning font-weight-bold";
    else margemPercElement.className = "percentage text-danger font-weight-bold";
    
    // 2. Preencher tabela de despesas detalhadas
    const tableBody = document.getElementById("table-detalhes-custos-body");
    tableBody.innerHTML = "";
    
    if (custosVinculados.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-4">Nenhuma despesa ou custo vinculado.</td></tr>`;
    } else {
        custosVinculados.sort((a, b) => new Date(b.data) - new Date(a.data));
        custosVinculados.forEach(c => {
            const statusDespesa = c.status === "Pago" ? `<span class="badge badge-success">Confirmado</span>` : `<span class="badge badge-warning">Pendente</span>`;
            
            // Exibir garantia se for peça (Melhoria 10)
            let garantiaText = "-";
            if (c.categoria === "Peças" && c.garantiaMeses) {
                garantiaText = `<span class="badge badge-success" style="font-size:0.65rem">${c.garantiaMeses} Meses</span>`;
            }
            
            let acoesHTML = c.isImpostoAuto 
                ? `<span class="badge badge-purple" style="font-size:0.65rem">Imposto Automático</span>`
                : `<button class="btn btn-outline btn-sm text-danger" onclick="unlinkTransaction('${c.id}', '${invoiceId}')"><i class="fa-solid fa-link-slash"></i></button>`;
                
            let iconCat = "";
            if (c.categoria === "Deslocamento") iconCat = `<i class="fa-solid fa-car-side" style="margin-right:4px; color: var(--color-primary);"></i>`;
                
            const row = document.createElement("tr");
            row.innerHTML = `
                <td class="text-muted">${formatDate(c.data)}</td>
                <td><strong>${c.descricao}</strong></td>
                <td class="font-numeric val-despesa">- ${formatCurrency(c.valor)}</td>
                <td><span class="badge badge-neutral">${iconCat}${c.categoria}</span></td>
                <td>${garantiaText}</td>
                <td>${statusDespesa}</td>
                <td>${acoesHTML}</td>
            `;
            tableBody.appendChild(row);
        });
    }

    // 3. Preencher tabela de Timesheet (Melhoria 5)
    const tsBody = document.getElementById("table-timesheet-body");
    tsBody.innerHTML = "";
    
    if (custosTS.length === 0) {
        tsBody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-2" style="font-size:0.75rem">Nenhuma hora técnica lançada para esta nota.</td></tr>`;
    } else {
        custosTS.forEach(ts => {
            const row = document.createElement("tr");
            row.innerHTML = `
                <td><strong>${ts.tecnico}</strong></td>
                <td class="font-numeric">${ts.horas} horas</td>
                <td class="font-numeric col-hide-tecnico">${formatCurrency(ts.valorHora)}/h</td>
                <td class="font-numeric val-despesa col-hide-tecnico">${formatCurrency(ts.custoTotal)}</td>
                <td class="col-hide-tecnico">
                    <button class="btn btn-outline btn-sm text-danger" onclick="deleteTimesheet('${ts.id}', '${invoiceId}')" style="padding: 2px 6px;">
                        <i class="fa-solid fa-trash-can" style="font-size:0.7rem"></i>
                    </button>
                </td>
            `;
            tsBody.appendChild(row);
        });
    }

    // 4. Carregar assinaturas RAT se existirem (Melhoria 8)
    carregarAssinaturaRAT(invoiceId);

    // Sincronizar: Ocultar controles de laudo RAT e checklist técnico se a OS do equipamento não estiver encerrada
    const eq = state.equipments.find(e => e.id === inv.equipamentoId);
    const chamadoAberto = state.tickets.find(t => 
        (t.equipamento === (eq ? eq.nome : "") || t.hospital === inv.cliente) && 
        t.status !== "Encerrado"
    );
    
    const btnImprimirRAT = document.getElementById("btn-imprimir-rat");
    const checklistBox = document.getElementById("checklist-tecnico-box");
    const signatureRATBox = document.getElementById("signature-pad-container");
    
    if (chamadoAberto) {
        if (btnImprimirRAT) btnImprimirRAT.style.display = "none";
        if (checklistBox) checklistBox.style.display = "none";
        if (signatureRATBox) signatureRATBox.style.display = "none";
    } else {
        if (btnImprimirRAT) btnImprimirRAT.style.display = "inline-block";
        if (checklistBox) checklistBox.style.display = "block";
        if (signatureRATBox) signatureRATBox.style.display = "block";
    }

    // 5. Régua de Cobrança Preventiva (Melhoria 13)
    renderReguaCobranca(inv);
    
    // 6. Checklist Técnico Dinâmico por Equipamento (Melhoria 2)
    renderChecklistTecnico(inv);
    
    // 7. Botão do PDF Anexo
    const btnPdf = document.getElementById("btn-ver-pdf-nota");
    if (btnPdf) {
        if (inv.arquivoUrl) {
            btnPdf.href = inv.arquivoUrl;
            btnPdf.style.display = "inline-block";
        } else {
            btnPdf.style.display = "none";
        }
    }
    const btnXml = document.getElementById("btn-ver-xml-nota"), xmlUrl = inv.fiscal && inv.fiscal.xmlUrl;
    if (btnXml) {
        btnXml.style.display = xmlUrl ? "inline-block" : "none";
        if (xmlUrl) btnXml.href = xmlUrl;
    }
    if (typeof mostrarBotoesFiscais === "function") mostrarBotoesFiscais(inv); // emissao.js
}

// Régua de cobrança preventiva simulada (Melhoria 13)
function renderReguaCobranca(inv) {
    const list = document.getElementById("billing-reminders-list");
    list.innerHTML = "";
    
    if (inv.status === "Recebido") {
        list.innerHTML = `<li><i class="fa-solid fa-circle-check text-success"></i> <strong>Nota Paga</strong>: Régua finalizada.</li>`;
        return;
    }
    
    const dataEmissao = new Date(inv.dataEmissao);
    const hoje = new Date();
    
    const d5Antes = new Date(dataEmissao); d5Antes.setDate(dataEmissao.getDate() - 5);
    const dNoVencimento = dataEmissao;
    const d3Pos = new Date(dataEmissao); d3Pos.setDate(dataEmissao.getDate() + 3);
    
    const rems = [
        { desc: "Lembrete Preventivo (5 dias antes)", data: d5Antes, status: d5Antes <= hoje ? "Enviado" : "Agendado" },
        { desc: "Fatura de Serviço (Dia do Vencimento)", data: dNoVencimento, status: dNoVencimento <= hoje ? "Enviado" : "Agendado" },
        { desc: "Aviso de Cobrança e Atraso (3 dias depois)", data: d3Pos, status: d3Pos <= hoje ? "Enviado" : "Agendado" }
    ];
    
    rems.forEach(r => {
        const li = document.createElement("li");
        const icon = r.status === "Enviado" 
            ? `<i class="fa-solid fa-circle-check text-success"></i>` 
            : `<i class="fa-solid fa-clock text-warning"></i>`;
            
        li.innerHTML = `${icon} <strong>${r.desc}</strong> - Status: <span class="badge ${r.status === 'Enviado' ? 'badge-success' : 'badge-neutral'}" style="font-size:0.55rem; padding: 2px 4px">${r.status}</span>`;
        list.appendChild(li);
    });

    // Multas e Juros Moratórios Automatizados (Melhoria 16)
    if (inv.status === "Pendente" && dataEmissao < hoje) {
        const diffTime = Math.abs(hoje - dataEmissao);
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        
        const multa = inv.valorTotal * 0.02;
        const juros = inv.valorTotal * (0.01 * (diffDays / 30));
        const totalComAcrecimos = inv.valorTotal + multa + juros;
        
        const alertBox = document.createElement("div");
        alertBox.className = "alert alert-danger mt-3 py-2 px-3";
        alertBox.style.fontSize = "0.725rem";
        alertBox.style.borderRadius = "var(--radius-sm)";
        alertBox.innerHTML = `
            <i class="fa-solid fa-triangle-exclamation"></i> <strong>Fatura Atrasada (${diffDays} dias):</strong><br>
            ⚖️ Valor Original: ${formatCurrency(inv.valorTotal)}<br>
            ⚖️ Multa de Atraso (2.0%): ${formatCurrency(multa)}<br>
            ⚖️ Juros Simples (1.0% a.m.): ${formatCurrency(juros)}<br>
            ⚖️ <strong>Total Atual com Mora: ${formatCurrency(totalComAcrecimos)}</strong>
        `;
        list.parentNode.appendChild(alertBox);
        
        // Remove qualquer alerta duplicado antigo antes de renderizar o novo
        const oldAlert = list.parentNode.querySelector(".alert-danger");
        if (oldAlert && oldAlert !== alertBox) {
            oldAlert.remove();
        }
    } else {
        // Se não está atrasado, remove alertas residuais antigos
        const oldAlert = list.parentNode.querySelector(".alert-danger");
        if (oldAlert) oldAlert.remove();
    }
}

// Timesheet CRUD (Melhoria 5)
const formTimesheet = document.getElementById("form-timesheet");
if (formTimesheet) {
    formTimesheet.addEventListener("submit", (e) => {
        e.preventDefault();
        
        const invoiceId = document.getElementById("modal-detalhes-nota").getAttribute("data-active-invoice-id");
        if (!invoiceId) return;
        
        const tecnico = document.getElementById("ts-tecnico").value.trim();
        const horas = parseFloat(document.getElementById("ts-horas").value);
        const valorHora = parseCurrency(document.getElementById("ts-valor").value);
        const custoTotal = horas * valorHora;
        
        const novoTS = {
            id: generateUUID(),
            notaFiscalId: invoiceId,
            tecnico,
            horas,
            valorHora,
            custoTotal
        };
        
        state.timesheets.push(novoTS);
        addAuditLog("Timesheet Adicionado", `Horas de campo registradas para nota ${invoiceId}: ${tecnico} - ${horas}h`);
        
        saveStateToLocalStorage();
        updateInvoiceDetailsModal(invoiceId);
        renderApp();
        
        // reset form
        document.getElementById("ts-tecnico").value = "";
        document.getElementById("ts-horas").value = "";
        document.getElementById("ts-valor").value = "";
    });
}

window.deleteTimesheet = function(tsId, invoiceId) {
    uiConfirm("Deseja realmente excluir este lançamento de horas técnicas?", () => {
        state.timesheets = state.timesheets.filter(ts => ts.id !== tsId);
        addAuditLog("Timesheet Excluído", `Horas técnicas id ${tsId} removidas da nota ${invoiceId}`);
        saveStateToLocalStorage();
        updateInvoiceDetailsModal(invoiceId);
        renderApp();
    });
};

window.unlinkTransaction = function(transId, invoiceId) {
    uiConfirm("Tem certeza que deseja desvincular esta despesa da OS?\n(A despesa continuará existindo no seu Fluxo de Caixa Geral, mas deixará de reduzir o lucro desta Nota Fiscal).", () => {
        const trans = state.transactions.find(t => t.id === transId);
        if (trans) {
            trans.notaFiscalId = "";
            addAuditLog("Despesa Desvinculada", `Transação ${transId} desvinculada da nota ${invoiceId}`);
            saveStateToLocalStorage();
            updateInvoiceDetailsModal(invoiceId);
            renderApp();
        }
    });
};

// ==========================================================================
// ASSINATURA DIGITAL RAT CANVAS LÓGICA (Melhoria 8)
// ==========================================================================
function setupSignatureCanvas() {
    sigCanvas = document.getElementById("signature-pad");
    if (!sigCanvas) return;
    
    sigCtx = sigCanvas.getContext("2d");
    sigCtx.strokeStyle = "#06b6d4";
    sigCtx.lineWidth = 2.5;
    sigCtx.lineCap = "round";
    
    // Mouse Event Listeners
    sigCanvas.addEventListener("mousedown", startDrawing);
    sigCanvas.addEventListener("mousemove", draw);
    sigCanvas.addEventListener("mouseup", stopDrawing);
    sigCanvas.addEventListener("mouseout", stopDrawing);
    
    // Touch Event Listeners (Mobile)
    sigCanvas.addEventListener("touchstart", startDrawingTouch);
    sigCanvas.addEventListener("touchmove", drawTouch);
    sigCanvas.addEventListener("touchend", stopDrawing);
    
    document.getElementById("btn-clear-signature").addEventListener("click", clearCanvas);
    document.getElementById("btn-save-signature").addEventListener("click", salvarAssinatura);
}

// O quadro encolhe em telas pequenas: converte a posição do dedo para a medida interna
function posicaoAssinatura(p) {
    const rect = sigCanvas.getBoundingClientRect();
    return [(p.clientX - rect.left) * sigCanvas.width / rect.width, (p.clientY - rect.top) * sigCanvas.height / rect.height];
}

function startDrawing(e) {
    isDrawing = true;
    sigCtx.beginPath();
    sigCtx.moveTo(...posicaoAssinatura(e));
}

function draw(e) {
    if (!isDrawing) return;
    sigCtx.lineTo(...posicaoAssinatura(e));
    sigCtx.stroke();
}

function startDrawingTouch(e) {
    startDrawing(e.touches[0]);
    e.preventDefault();
}

function drawTouch(e) {
    if (!isDrawing) return;
    draw(e.touches[0]);
    e.preventDefault();
}

function stopDrawing() {
    isDrawing = false;
}

function clearCanvas() {
    if (!sigCanvas) return;
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
}

function salvarAssinatura() {
    const invoiceId = document.getElementById("modal-detalhes-nota").getAttribute("data-active-invoice-id");
    if (!invoiceId) return;
    
    const dataURL = sigCanvas.toDataURL();
    
    // Armazenar a assinatura na nota fiscal no estado
    const inv = state.invoices.find(n => n.id === invoiceId);
    if (inv) {
        inv.assinaturaRAT = dataURL;
        addAuditLog("Assinatura RAT Salva", `Relatório de Atendimento Técnico assinado digitalmente na nota ${inv.numeroNota}`);
        saveStateToLocalStorage();
        uiAlert("Assinatura digital do RAT salva com sucesso para faturamento!");
    }
}

function carregarAssinaturaRAT(invoiceId) {
    const inv = state.invoices.find(n => n.id === invoiceId);
    clearCanvas();
    if (inv && inv.assinaturaRAT) {
        const img = new Image();
        img.src = inv.assinaturaRAT;
        img.onload = function() {
            sigCtx.drawImage(img, 0, 0);
        };
    }
}

// ==========================================================================
// SIMULADOR DE COBRANÇAS PIX/BOLETO (Melhoria 12)
// ==========================================================================
const btnGerarCobranca = document.getElementById("btn-gerar-cobranca");
if (btnGerarCobranca) {
    btnGerarCobranca.addEventListener("click", () => {
        const invoiceId = document.getElementById("modal-detalhes-nota").getAttribute("data-active-invoice-id");
        const inv = state.invoices.find(n => n.id === invoiceId);
        if (!inv) return;
        
        let valorCobrado = inv.valorTotal;
        const dataEmissao = new Date(inv.dataEmissao);
        const hoje = new Date();
        
        if (inv.status === "Pendente" && dataEmissao < hoje) {
            const diffTime = Math.abs(hoje - dataEmissao);
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            const multa = inv.valorTotal * 0.02;
            const juros = inv.valorTotal * (0.01 * (diffDays / 30));
            valorCobrado = inv.valorTotal + multa + juros;
        }
        
        document.getElementById("cobranca-valor-total").innerText = formatCurrency(valorCobrado);
        
        // Simula um código Pix copia e cola e linha digitável do boleto baseados no ID/valor
        const hash = Math.random().toString(36).substring(2,15).toUpperCase();
        document.getElementById("cobranca-pix-string").value = `00020101021226870014BR.GOV.BCB.PIX2563nevixapix${hash}5204000053039865405${valorCobrado.toFixed(2)}5802BR5916NEVIXAENGENHARIA6009SAOPAULO62070503***6304`;
        document.getElementById("cobranca-boleto-string").value = `34191.79001 01043.513184 91020.150008 7 982000000${valorCobrado.toFixed(0)}00`;
        
        // Injeta imagem simulada de QR Code
        document.getElementById("cobranca-qr-code").innerHTML = `
            <img src="https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=nevixa-pix-fake-${hash}" alt="QR Code Pix" style="width:150px;height:150px;">
        `;
        
        openModal("modal-cobranca");
    });
}

const btnCobrancaWhatsApp = document.getElementById("btn-cobranca-whatsapp");
if (btnCobrancaWhatsApp) {
    btnCobrancaWhatsApp.addEventListener("click", () => {
        const pixVal = document.getElementById("cobranca-pix-string").value;
        const msg = encodeURIComponent(`Olá, segue a cobrança da Nevixa Engenharia para pagamento do serviço prestado.\n\nCódigo Pix Copia e Cola:\n${pixVal}`);
        window.open(`https://api.whatsapp.com/send?text=${msg}`, '_blank');
    });
}

// ==========================================================================
// SITUAÇÃO DA CONEXÃO
// ==========================================================================
const btnToggleOffline = document.getElementById("btn-toggle-offline");
if (btnToggleOffline) {
    btnToggleOffline.addEventListener("click", async () => {
        if (NO_APP && (semInternet || pendentesNoCelular)) { sincronizar(true); return; }
        uiAlert(await temInternet()
            ? "Conectado à nuvem."
            : (NO_APP ? "Sem internet no momento. Você pode continuar: o que salvar fica guardado neste celular." : "Sem conexão com a nuvem. Verifique a internet antes de continuar."));
    });
}

// ==========================================================================
// CONFIGURAÇÕES TRIBUTÁRIAS & RATEIOS (Melhoria 14 / Opção 10)
// ==========================================================================
const inputBiRateioPerc = document.getElementById("input-bi-rateio-perc");
if (inputBiRateioPerc) {
    inputBiRateioPerc.addEventListener("change", (e) => {
        const val = parseFloat(e.target.value);
        if (!isNaN(val) && val >= 0 && val <= 100) {
            state.rateioConfig = val;
            localStorage.setItem("nevixa_rateio_perc", val.toString());
            addAuditLog("Alteração de Rateio", `A taxa de rateio de custos fixos corporativos foi atualizada para ${val}%`);
            renderApp();
        }
    });
}

// Geração de logs no modal de logs de auditoria
const btnViewLogs = document.getElementById("btn-view-logs");
if (btnViewLogs) {
    btnViewLogs.addEventListener("click", () => {
        const tbody = document.getElementById("table-auditoria-body");
        tbody.innerHTML = "";
        
        if (state.auditLogs.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted py-3">Nenhum log registrado.</td></tr>`;
        } else {
            state.auditLogs.forEach(log => {
                const dateObj = new Date(log.timestamp);
                const dataStr = dateObj.toLocaleDateString('pt-BR') + ' ' + dateObj.toLocaleTimeString('pt-BR');
                const row = document.createElement("tr");
                row.innerHTML = `
                    <td class="text-muted" style="font-size:0.75rem">${dataStr}</td>
                    <td><strong>${log.usuario}</strong></td>
                    <td><span class="badge badge-neutral" style="font-size:0.6rem; padding: 2px 6px;">${log.operacao}</span></td>
                    <td style="font-size:0.75rem">${log.descricao}</td>
                `;
                tbody.appendChild(row);
            });
        }
        openModal("modal-auditoria");
    });
}

// Exportação Contábil Simulado (Melhoria 20)
const btnExportContabil = document.getElementById("btn-export-contabil");
if (btnExportContabil) {
    btnExportContabil.addEventListener("click", () => {
        // Gerar um DRE Corporativo formatado em XLS (HTML-based)
        const faturamentoBruto = state.invoices.filter(inv => inv.status === "Recebido").reduce((sum, inv) => sum + inv.valorTotal, 0);
        const totalImpostos = state.transactions.filter(t => t.tipo === "Saída" && t.categoria === "Impostos").reduce((sum, t) => sum + t.valor, 0);
        
        let rateioPercent = 0;
        const inputRateio = document.getElementById("input-bi-rateio-perc");
        if(inputRateio) {
            rateioPercent = parseFloat(inputRateio.value) || 0;
        }
        const custoFixoRateado = faturamentoBruto * (rateioPercent / 100);
        
        const custosFixosGerais = state.transactions.filter(t => t.tipo === "Saída" && ["Salários", "Outros"].includes(t.categoria)).reduce((sum, t) => sum + t.valor, 0);
        const receitaLiquida = faturamentoBruto - totalImpostos - custoFixoRateado;
        const custosDiretosTrans = state.transactions.filter(t => t.tipo === "Saída" && ["Peças", "Deslocamento", "Serviços"].includes(t.categoria)).reduce((sum, t) => sum + t.valor, 0);
        const pecas = state.transactions.filter(t => t.tipo === "Saída" && t.categoria === "Peças").reduce((sum, t) => sum + t.valor, 0);
        const deslocamentos = state.transactions.filter(t => t.tipo === "Saída" && t.categoria === "Deslocamento").reduce((sum, t) => sum + t.valor, 0);
        const custosDiretosTS = state.timesheets.reduce((sum, ts) => sum + ts.custoTotal, 0);
        
        const custoServicoPrestado = custosDiretosTrans + custosDiretosTS;
        const margemBruta = receitaLiquida - custoServicoPrestado;
        
        const contabilidade = state.transactions.filter(t => t.tipo === "Saída" && t.descricao && t.descricao.toLowerCase().includes("contabilidade")).reduce((sum, t) => sum + t.valor, 0);
        const socios = state.transactions.filter(t => t.tipo === "Saída" && t.categoria === "Salários").reduce((sum, t) => sum + t.valor, 0);
        const despesasOperacionais = custosFixosGerais;
        const despesasAdminExcel = custosFixosGerais - socios;
        
        const resultadoExercicio = margemBruta - despesasOperacionais;

        const formatExcel = (val) => val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const dataHoje = new Date().toLocaleDateString('pt-BR');

        // Construindo a tabela HTML com CSS Inline compatível com Excel (XLS)
        let htmlContent = `
            <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
            <head>
                <meta charset="utf-8">
                <style>
                    .titulo { font-size: 16pt; font-weight: bold; color: #1e3a8a; text-align: center; height: 35px; vertical-align: middle; }
                    .subtitulo { font-size: 11pt; font-weight: bold; color: #475569; text-align: center; }
                    .cabecalho { font-weight: bold; background-color: #0f172a; color: #ffffff; text-align: left; height: 25px; vertical-align: middle; }
                    .grupo { font-weight: bold; background-color: #e2e8f0; color: #0f172a; height: 22px; }
                    .linha-positiva { font-weight: bold; background-color: #dcfce7; color: #166534; height: 22px; }
                    .linha-negativa { font-weight: bold; background-color: #fee2e2; color: #991b1b; height: 22px; }
                    .resultado-final { font-weight: bold; background-color: #1e40af; color: #ffffff; font-size: 12pt; height: 30px; }
                    .item { color: #334155; padding-left: 20px; }
                    .valor { text-align: right; }
                    td { border: 1px solid #cbd5e1; font-family: Calibri, sans-serif; font-size: 11pt; }
                </style>
            </head>
            <body>
                <table border="1" cellpadding="3" cellspacing="0" width="100%">
                    <tr>
                        <td colspan="2" class="titulo">DRE - DEMONSTRATIVO DE RESULTADO DO EXERCÍCIO</td>
                    </tr>
                    <tr>
                        <td colspan="2" class="subtitulo">NEVIXA ENGENHARIA - Posição em ${dataHoje}</td>
                    </tr>
                    <tr><td colspan="2"></td></tr>
                    
                    <tr>
                        <td class="cabecalho" width="500">DESCRIÇÃO DA CONTA</td>
                        <td class="cabecalho" width="150" style="text-align: right;">VALOR (R$)</td>
                    </tr>
                    
                    <tr>
                        <td class="linha-positiva">1. RECEITA OPERACIONAL BRUTA</td>
                        <td class="linha-positiva valor">${formatExcel(faturamentoBruto)}</td>
                    </tr>
                    <tr>
                        <td class="linha-negativa">2. DEDUÇÕES DA RECEITA BRUTA</td>
                        <td class="linha-negativa valor">-${formatExcel(totalImpostos + custoFixoRateado)}</td>
                    </tr>
                    <tr>
                        <td class="item">   (-) Impostos sobre Faturamento</td>
                        <td class="valor">-${formatExcel(totalImpostos)}</td>
                    </tr>
                    <tr>
                        <td class="item">   (-) Rateio de Custo Fixo Corporativo</td>
                        <td class="valor">-${formatExcel(custoFixoRateado)}</td>
                    </tr>
                    
                    <tr>
                        <td class="linha-positiva">3. RECEITA OPERACIONAL LÍQUIDA (1 - 2)</td>
                        <td class="linha-positiva valor">${formatExcel(receitaLiquida)}</td>
                    </tr>
                    
                    <tr>
                        <td class="linha-negativa">4. CUSTOS DIRETOS (CSP / CMV)</td>
                        <td class="linha-negativa valor">-${formatExcel(custoServicoPrestado)}</td>
                    </tr>
                    <tr>
                        <td class="item">   (-) Peças de Reposição e Insumos</td>
                        <td class="valor">-${formatExcel(pecas)}</td>
                    </tr>
                    <tr>
                        <td class="item">   (-) Deslocamento, Estadias e Logística</td>
                        <td class="valor">-${formatExcel(deslocamentos)}</td>
                    </tr>
                    <tr>
                        <td class="item">   (-) Mão de Obra Direta e Terceirizados</td>
                        <td class="valor">-${formatExcel(custosDiretosTS)}</td>
                    </tr>
                    
                    <tr>
                        <td class="grupo">5. LUCRO BRUTO / MARGEM (3 - 4)</td>
                        <td class="grupo valor">${formatExcel(margemBruta)}</td>
                    </tr>
                    
                    <tr>
                        <td class="linha-negativa">6. DESPESAS OPERACIONAIS E ADMINISTRATIVAS</td>
                        <td class="linha-negativa valor">-${formatExcel(despesasOperacionais)}</td>
                    </tr>
                    <tr>
                        <td class="item">   (-) Despesas Administrativas Fixas</td>
                        <td class="valor">-${formatExcel(despesasAdminExcel)}</td>
                    </tr>
                    <tr>
                        <td class="item">       - Honorários de Contabilidade</td>
                        <td class="valor">-${formatExcel(contabilidade)}</td>
                    </tr>
                    <tr>
                        <td class="item">       - Pró-Labore / Retiradas de Sócios</td>
                        <td class="valor">-${formatExcel(socios)}</td>
                    </tr>
                    
                    <tr>
                        <td class="resultado-final">7. RESULTADO LÍQUIDO DO EXERCÍCIO</td>
                        <td class="resultado-final valor">${formatExcel(resultadoExercicio)}</td>
                    </tr>
                </table>
            </body>
            </html>
        `;

        const blob = new Blob(['\uFEFF' + htmlContent], { type: 'application/vnd.ms-excel;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const downloadAnchor = document.createElement('a');
        downloadAnchor.setAttribute("href", url);
        downloadAnchor.setAttribute("download", `DRE_Corporativo_Nevixa_${new Date().toISOString().slice(0,10)}.xls`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
        
        uiAlert("Exportação Contábil CSV gerada com sucesso e formatada para o Microsoft Excel!");
    });
}

// ==========================================================================
// FORMULÁRIOS & CADASTROS (CRUDS)
// ==========================================================================

window.openInvoiceDetails = function(id) {
    document.getElementById("modal-detalhes-nota").setAttribute("data-active-invoice-id", id);
    openModal("modal-detalhes-nota");
    updateInvoiceDetailsModal(id);
};

/* --------------------------------------------------------------------------
   GESTÃO DE NOTAS FISCAIS & IMPOSTOS AUTOMÁTICOS
   -------------------------------------------------------------------------- */
const formNota = document.getElementById("form-nota");
if (formNota) {
    formNota.addEventListener("submit", async (e) => {
        e.preventDefault();
        
        const id = document.getElementById("form-nota-id").value;
        const numeroNota = document.getElementById("nota-numero").value.trim();
        const dataEmissao = document.getElementById("nota-data").value;
        
        const ratDataInput = document.getElementById("rat-data-exec");
        if (ratDataInput && !ratDataInput.value) {
            ratDataInput.valueAsDate = new Date();
        }
        
        // Upload de imagens no modal RAT
        setupSignatureImageImport("import-sig-tecnico", "rat-tecnico-signature-canvas");
        setupSignatureImageImport("import-sig-cliente", "rat-signature-canvas");

        const equipamentoNome = document.getElementById("nota-equipamento-nome").value.trim();
        let equipamentoId = document.getElementById("nota-equipamento-id").value;
        const eqByNome = state.equipments.find(item => `${item.tag} - ${item.nome} (${item.cliente})` === equipamentoNome);
        
        if (eqByNome) {
            equipamentoId = eqByNome.id;
        } else if (equipamentoNome) {
            equipamentoId = equipamentoNome;
        }
        
        const eq = state.equipments.find(item => item.id === equipamentoId);
        const clienteInput = document.getElementById("nota-cliente").value.trim();
        const cliente = clienteInput || (eq ? eq.cliente : "Cliente Desconhecido");
        
        const descricao = document.getElementById("nota-descricao").value.trim();
        const valorTotal = parseCurrencyBR(document.getElementById("nota-valor").value);
        const status = document.getElementById("nota-status").value;
        const calcularImpostos = document.getElementById("nota-calcular-impostos").checked;

        // Lógica do Faturamento Misto (Melhoria 18)
        const isMisto = document.getElementById("nota-faturamento-misto").checked;
        let valorPecas = 0;
        let valorServicos = 0;
        
        if (isMisto) {
            valorPecas = parseCurrencyBR(document.getElementById("nota-valor-pecas").value) || 0;
            valorServicos = parseCurrencyBR(document.getElementById("nota-valor-servicos").value) || 0;
            
            if (Math.abs((valorPecas + valorServicos) - valorTotal) > 0.02) {
                uiAlert("A soma do valor de peças e serviços deve ser exatamente igual ao Valor Total da Nota informado!");
                return;
            }
        }
        
        if (!id) {
            const notaDuplicada = state.invoices.find(n => n.numeroNota.toLowerCase() === numeroNota.toLowerCase());
            if (notaDuplicada) {
                uiAlert(`O número de Nota/OS "${numeroNota}" já foi cadastrado para o cliente ${notaDuplicada.cliente}.`);
                return;
            }
        }
        
        let notaId = id || generateUUID();
        
        // Upload do PDF anexo (se selecionado)
        const fileInput = document.getElementById("nota-arquivo");
        let arquivoUrl = null;
        if (id) {
            const notaAtual = state.invoices.find(n => n.id === id);
            arquivoUrl = notaAtual ? notaAtual.arquivoUrl : null;
        }

        if (fileInput && fileInput.files.length > 0) {
            const file = fileInput.files[0];
            const fileExt = file.name.split('.').pop();
            const fileName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
            const filePath = `notas/${fileName}`;
            
            const btnSalvar = document.querySelector("#form-nota button[type='submit']");
            const originalText = btnSalvar.innerHTML;
            btnSalvar.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Anexando Arquivo...`;
            btnSalvar.disabled = true;

            const { data: uploadData, error: uploadError } = await supabaseClient.storage
                .from('arquivos-nevixa')
                .upload(filePath, file);
                
            btnSalvar.innerHTML = originalText;
            btnSalvar.disabled = false;

            if (uploadError) {
                uiAlert("Erro ao fazer upload do arquivo (verifique se o bucket 'arquivos-nevixa' é público/permitido): " + uploadError.message);
                return;
            }

            const { data: urlData } = supabaseClient.storage
                .from('arquivos-nevixa')
                .getPublicUrl(filePath);
                
            arquivoUrl = urlData.publicUrl;
        }
        
        const parcelamentoSelect = document.getElementById("nota-condicao-pagamento");
        const parcelas = (!id && parcelamentoSelect) ? parseInt(parcelamentoSelect.value) || 1 : 1;
        
        const baseValorTotal = valorTotal / parcelas;
        const baseValorPecas = valorPecas / parcelas;
        const baseValorServicos = valorServicos / parcelas;
        
        for (let i = 0; i < parcelas; i++) {
            let currNotaId = (id && parcelas === 1) ? id : generateUUID();
            let currNumeroNota = numeroNota;
            if (parcelas > 1) {
                currNumeroNota = `${numeroNota} (${i + 1}/${parcelas})`;
            }
            
            let currDataEmissao = dataEmissao;
            if (i > 0) {
                const d = new Date(dataEmissao + "T12:00:00");
                d.setMonth(d.getMonth() + i);
                currDataEmissao = d.toISOString().split("T")[0];
            }
            
            if (id && parcelas === 1) {
                const index = state.invoices.findIndex(n => n.id === id);
                if (index !== -1) {
                    state.invoices[index] = { 
                        ...state.invoices[index], 
                        numeroNota: currNumeroNota, dataEmissao: currDataEmissao, equipamentoId, cliente, descricao, valorTotal: baseValorTotal, status, calcularImpostos,
                        isMisto, valorPecas: baseValorPecas, valorServicos: baseValorServicos, arquivoUrl
                    };
                }
                addAuditLog("Nota Fiscal Editada", `Atualização dos dados da nota ${currNumeroNota} - Valor: ${formatCurrency(baseValorTotal)}`);
            } else {
                const novaNota = { 
                    id: currNotaId, numeroNota: currNumeroNota, dataEmissao: currDataEmissao, equipamentoId, cliente, descricao, valorTotal: baseValorTotal, status: (i === 0 ? status : "Pendente"), calcularImpostos,
                    isMisto, valorPecas: baseValorPecas, valorServicos: baseValorServicos, arquivoUrl
                };
                state.invoices.push(novaNota);
                addAuditLog("Nota Fiscal Cadastrada", `Emissão de parcela ${currNumeroNota} para ${cliente} - Valor: ${formatCurrency(baseValorTotal)}`);
            }
            
            sincronizarImpostosNota(currNotaId, currNumeroNota, currDataEmissao, baseValorTotal, calcularImpostos);
        }
        
        saveStateToLocalStorage();
        closeModal("modal-nota");
        renderApp();
    });
}

// Vincula o preenchimento automático do cliente ao trocar de equipamento
const inputEquipamentoNome = document.getElementById("nota-equipamento-nome");
if (inputEquipamentoNome) {
    inputEquipamentoNome.addEventListener("change", (e) => {
        const val = e.target.value.trim();
        const eq = state.equipments.find(item => `${item.tag} - ${item.nome} (${item.cliente})` === val);
        if (eq) {
            document.getElementById("nota-equipamento-id").value = eq.id;
            document.getElementById("nota-cliente").value = eq.cliente;
        } else {
            document.getElementById("nota-equipamento-id").value = val;
        }
    });
}

function sincronizarImpostosNota(notaId, numeroNota, dataNota, valorNota, calcularImpostos) {
    state.transactions = state.transactions.filter(t => !(t.notaFiscalId === notaId && t.isImpostoAuto === true));
    
    if (calcularImpostos) {
        const config = state.taxConfig;
        const inv = state.invoices.find(n => n.id === notaId);
        
        let valorBaseServicos = valorNota;
        let valorBasePecas = 0;
        
        if (inv && inv.isMisto) {
            valorBaseServicos = inv.valorServicos;
            valorBasePecas = inv.valorPecas;
        }
        
        if (config.regime === "SimplesNacional") {
            const valorDAS = valorBaseServicos * (config.simplesAliquota / 100);
            
            if (valorDAS > 0) {
                const impostoDAS = {
                    id: generateUUID(),
                    data: dataNota,
                    descricao: `Imposto DAS - Simples Nacional (${config.simplesAliquota.toFixed(1)}%) sobre Serviços da NF ${numeroNota}`,
                    tipo: "Saída",
                    valor: valorDAS,
                    categoria: "Impostos",
                    status: "Pendente",
                    notaFiscalId: notaId,
                    isImpostoAuto: true
                };
                state.transactions.push(impostoDAS);
            }
            
            if (valorBasePecas > 0) {
                const valorICMS = valorBasePecas * 0.04; // 4% ICMS Simplificado Comércio
                const impostoICMS = {
                    id: generateUUID(),
                    data: dataNota,
                    descricao: `ICMS Simplificado (4.0%) sobre Venda de Peças da NF ${numeroNota}`,
                    tipo: "Saída",
                    valor: valorICMS,
                    categoria: "Impostos",
                    status: "Pendente",
                    notaFiscalId: notaId,
                    isImpostoAuto: true
                };
                state.transactions.push(impostoICMS);
            }
        } else if (config.regime === "LucroPresumido") {
            const presumidoConfig = config.presumido;
            
            // Impostos Federais/Municipais incidentes sobre o Serviço
            const impostosLP = [
                { nome: "PIS", aliquota: presumidoConfig.pis },
                { nome: "COFINS", aliquota: presumidoConfig.cofins },
                { nome: "CSLL", aliquota: presumidoConfig.csll },
                { nome: "IRRF", aliquota: presumidoConfig.irrf },
                { nome: "ISSQN", aliquota: presumidoConfig.iss }
            ];
            
            impostosLP.forEach(imp => {
                if (imp.aliquota > 0 && valorBaseServicos > 0) {
                    const valorImp = valorBaseServicos * (imp.aliquota / 100);
                    const lancamentoImp = {
                        id: generateUUID(),
                        data: dataNota,
                        descricao: `Retenção ${imp.nome} (${imp.aliquota.toFixed(2)}%) sobre Serviços da NF ${numeroNota}`,
                        tipo: "Saída",
                        valor: valorImp,
                        categoria: "Impostos",
                        status: "Pendente",
                        notaFiscalId: notaId,
                        isImpostoAuto: true
                    };
                    state.transactions.push(lancamentoImp);
                }
            });
            
            // Impostos Estaduais/Federais incidentes sobre as Peças (Ex: ICMS 18% e IPI 5% simulados no presumido)
            if (valorBasePecas > 0) {
                const impostosPecasLP = [
                    { nome: "ICMS Comércio", aliquota: 18.00 },
                    { nome: "IPI Industrial", aliquota: 5.00 }
                ];
                
                impostosPecasLP.forEach(imp => {
                    const valorImp = valorBasePecas * (imp.aliquota / 100);
                    const lancamentoImp = {
                        id: generateUUID(),
                        data: dataNota,
                        descricao: `Imposto ${imp.nome} (${imp.aliquota.toFixed(2)}%) sobre Peças da NF ${numeroNota}`,
                        tipo: "Saída",
                        valor: valorImp,
                        categoria: "Impostos",
                        status: "Pendente",
                        notaFiscalId: notaId,
                        isImpostoAuto: true
                    };
                    state.transactions.push(lancamentoImp);
                });
            }
        }
    }
}

function editInvoice(id) {
    const inv = state.invoices.find(n => n.id === id);
    if (!inv) return;
    
    document.getElementById("modal-nota-title").innerText = "Editar Nota Fiscal / Centro de Custo";
    document.getElementById("form-nota-id").value = inv.id;
    document.getElementById("nota-numero").value = inv.numeroNota;
    document.getElementById("nota-data").value = inv.dataEmissao;
    
    popularEquipamentosDropdown();
    const eq = state.equipments.find(e => e.id === inv.equipamentoId);
    if (eq) {
        document.getElementById("nota-equipamento-nome").value = `${eq.tag} - ${eq.nome} (${eq.cliente})`;
        document.getElementById("nota-equipamento-id").value = eq.id;
    } else {
        document.getElementById("nota-equipamento-nome").value = inv.equipamentoId || "";
        document.getElementById("nota-equipamento-id").value = inv.equipamentoId || "";
    }
    document.getElementById("nota-cliente").value = inv.cliente || "";
    
    document.getElementById("nota-descricao").value = inv.descricao || "";
    document.getElementById("nota-valor").value = formatInputCurrency(inv.valorTotal);
    document.getElementById("nota-status").value = inv.status;
    document.getElementById("nota-calcular-impostos").checked = inv.calcularImpostos !== false;
    
    // Injetar valores do split no formulário
    document.getElementById("nota-faturamento-misto").checked = inv.isMisto === true;
    document.getElementById("row-split-faturamento").style.display = inv.isMisto ? "flex" : "none";
    document.getElementById("nota-valor-pecas").value = inv.valorPecas ? formatInputCurrency(inv.valorPecas) : "";
    document.getElementById("nota-valor-servicos").value = inv.valorServicos ? formatInputCurrency(inv.valorServicos) : "";
    
    const rowParc = document.getElementById("row-parcelamento");
    if (rowParc) rowParc.style.display = "none";
    
    openModal("modal-nota");
}

function popularEquipamentosDropdown() {
    const list = document.getElementById("equipamentos-list");
    if (!list) return;
    
    list.innerHTML = '';
    
    state.equipments.forEach(eq => {
        const option = document.createElement("option");
        option.value = `${eq.tag} - ${eq.nome} (${eq.cliente})`;
        list.appendChild(option);
    });
}

function updateInvoicesDropdown() {
    const dropdown = document.getElementById("trans-nota");
    if (!dropdown) return;
    
    dropdown.innerHTML = '<option value="">Despesa Geral (Sem vínculo com Nota/OS)</option>';
    
    // Pegar todas as notas não canceladas
    const notasValidas = state.invoices.filter(n => n.status !== "Cancelado");
    
    notasValidas.forEach(n => {
        const option = document.createElement("option");
        option.value = n.id;
        option.innerText = `OS ${n.numeroNota} - ${n.cliente} (Valor: ${formatCurrency(n.valorTotal)})`;
        dropdown.appendChild(option);
    });
}

function deleteInvoice(id) {
    const inv = state.invoices.find(n => n.id === id);
    if (!inv) return;
    
    const despesasDiretas = state.transactions.filter(t => t.notaFiscalId === id && !t.isImpostoAuto).length;
    let confirmMsg = `Deseja realmente excluir a Nota Fiscal ${inv.numeroNota}?`;
    if (despesasDiretas > 0) {
        confirmMsg = `ATENÇÃ: A Nota Fiscal ${inv.numeroNota} possui ${despesasDiretas} despesas diretas vinculadas. Se você excluí-la, essas despesas deixarão de estar associadas a esta nota, tornando-se despesas operacionais avulsas. Deseja prosseguir?`;
    }
    
    uiConfirm(confirmMsg, () => {
        addAuditLog("Nota Fiscal Excluída", `Exclusão da nota ${inv.numeroNota} de valor ${formatCurrency(inv.valorTotal)}`);
        
        state.invoices = state.invoices.filter(n => n.id !== id);
        state.transactions = state.transactions.filter(t => !(t.notaFiscalId === id && t.isImpostoAuto === true));
        state.timesheets = state.timesheets.filter(ts => ts.notaFiscalId !== id); // Limpa timesheets da nota
        
        state.transactions = state.transactions.map(t => {
            if (t.notaFiscalId === id) return { ...t, notaFiscalId: "" };
            return t;
        });
        
        saveStateToLocalStorage();
        renderApp();
    });
}

/* --------------------------------------------------------------------------
   GESTÃO DE TRANSAÇÕES
   -------------------------------------------------------------------------- */
const formTransacao = document.getElementById("form-transacao");
if (formTransacao) {
    formTransacao.addEventListener("submit", async (e) => {
        e.preventDefault();
        
        const btnSubmit = formTransacao.querySelector('button[type="submit"]') || formTransacao.querySelector('button.btn-primary');
        const originalBtnText = btnSubmit ? btnSubmit.innerHTML : "Registrar";
        
        if (btnSubmit) {
            btnSubmit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Salvando...`;
            btnSubmit.disabled = true;
        }
        
        const id = document.getElementById("form-transacao-id").value;
        const tipo = document.getElementById("trans-tipo").value;
        const data = document.getElementById("trans-data").value;
        const descricao = document.getElementById("trans-descricao").value.trim();
        const valorInput = parseCurrency(document.getElementById("trans-valor").value);
        const categoria = document.getElementById("trans-categoria").value;
        const status = document.getElementById("trans-status").value;
        const notaFiscalId = document.getElementById("trans-nota").value;
        
        // Cálculo de Km (Melhoria 7)
        let km = parseFloat(document.getElementById("trans-km").value);
        let valorFinal = valorInput;
        let descFinal = descricao;
        
        if (categoria === "Deslocamento" && !isNaN(km) && km > 0) {
            const taxaKm = 3.00; // R$ 3,00 por Km rodado taxa Nevixa
            valorFinal = km * taxaKm;
            descFinal = `${descricao} (Roteiro: ${km}Km rodados a R$ 3,00/Km)`;
        }
        
        // Garantia de peça (Melhoria 10)
        let garantia = parseInt(document.getElementById("trans-garantia").value);
        
        // Upload de Comprovante
        const comprovanteInput = document.getElementById("trans-comprovante");
        let comprovanteUrl = undefined;
        
        if (comprovanteInput && comprovanteInput.files.length > 0) {
            try {
                const file = comprovanteInput.files[0];
                const fileExt = file.name.split('.').pop();
                const safeName = "comprovante";
                const fileName = `${safeName}_${Date.now()}.${fileExt}`;
                const filePath = `comprovantes/${fileName}`;
                
                const { data: uploadData, error } = await supabaseClient.storage
                    .from('arquivos-nevixa')
                    .upload(filePath, file);
                    
                if (error) throw error;
                
                const { data: publicUrlData } = supabaseClient.storage
                    .from('arquivos-nevixa')
                    .getPublicUrl(filePath);
                    
                comprovanteUrl = publicUrlData.publicUrl;
            } catch (err) {
                console.error("Erro no upload do comprovante:", err);
                uiAlert("Aviso: Falha ao fazer upload do comprovante. A transação será salva sem o anexo.");
            }
        }
        
        if (id) {
            // Editar Transação Existente
            const index = state.transactions.findIndex(t => t.id === id);
            if (index !== -1) {
                const tAntiga = state.transactions[index];
                const urlFinal = comprovanteUrl || tAntiga.comprovanteUrl; // mantém antigo se não enviar novo
                
                state.transactions[index] = { 
                    ...tAntiga, 
                    tipo, 
                    data, 
                    descricao: descFinal, 
                    valor: valorFinal, 
                    categoria, 
                    status, 
                    notaFiscalId,
                    kmRodados: km || undefined,
                    garantiaMeses: garantia || undefined,
                    comprovanteUrl: urlFinal
                };
                addAuditLog("Transação Editada", `Modificação da transação "${tAntiga.descricao}" -> "${descFinal}" no valor ${formatCurrency(valorFinal)}`);
            }
        } else {
            // Criar Nova Transação
            const novaTrans = {
                id: generateUUID(),
                tipo,
                data,
                descricao: descFinal,
                valor: valorFinal,
                categoria,
                status,
                notaFiscalId,
                kmRodados: km || undefined,
                garantiaMeses: garantia || undefined,
                comprovanteUrl: comprovanteUrl
            };
            state.transactions.push(novaTrans);
            addAuditLog("Transação Lançada", `Registro de ${tipo}: "${descFinal}" no valor de ${formatCurrency(valorFinal)}`);
        }
        
        if (btnSubmit) {
            btnSubmit.innerHTML = originalBtnText;
            btnSubmit.disabled = false;
        }
        
        saveStateToLocalStorage();
        closeModal("modal-transacao");
        renderApp();
        
        const modalDetalhes = document.getElementById("modal-detalhes-nota");
        if (modalDetalhes && modalDetalhes.classList.contains("active")) {
            const activeInvoiceId = modalDetalhes.getAttribute("data-active-invoice-id");
            if (activeInvoiceId) updateInvoiceDetailsModal(activeInvoiceId);
        }
    });
}

// Oculta/Mostra campos de deslocamento e garantia no form conforme categoria selecionada
const inputCategoria = document.getElementById("trans-categoria");
if (inputCategoria) {
    inputCategoria.addEventListener("change", (e) => {
        const cat = e.target.value;
        const kmGroup = document.getElementById("group-km-deslocamento");
        const garGroup = document.getElementById("group-garantia-peca");
        const valInput = document.getElementById("trans-valor");
        
        if (cat === "Deslocamento") {
            kmGroup.style.display = "flex";
            garGroup.style.display = "none";
            valInput.placeholder = "Deixe em branco (calculado por Km)";
            valInput.required = false;
        } else if (cat === "Peças") {
            kmGroup.style.display = "none";
            garGroup.style.display = "flex";
            valInput.placeholder = "0,00";
            valInput.required = true;
        } else {
            kmGroup.style.display = "none";
            garGroup.style.display = "none";
            valInput.placeholder = "0,00";
            valInput.required = true;
        }
    });
}

function editTransaction(id) {
    const t = state.transactions.find(trans => trans.id === id);
    if (!t) return;
    
    document.getElementById("modal-transacao-title").innerText = "Editar Movimentação Financeira";
    document.getElementById("form-transacao-id").value = t.id;
    document.getElementById("trans-tipo").value = t.tipo;
    document.getElementById("trans-data").value = t.data;
    document.getElementById("trans-descricao").value = t.descricao.split(" (Roteiro:")[0]; // remove string Km do input
    document.getElementById("trans-valor").value = t.valor;
    document.getElementById("trans-categoria").value = t.categoria;
    document.getElementById("trans-status").value = t.status;
    
    // Configurar campos Km e garantia
    const kmGroup = document.getElementById("group-km-deslocamento");
    const garGroup = document.getElementById("group-garantia-peca");
    
    if (t.categoria === "Deslocamento") {
        kmGroup.style.display = "flex";
        garGroup.style.display = "none";
        document.getElementById("trans-km").value = t.kmRodados || "";
    } else if (t.categoria === "Peças") {
        kmGroup.style.display = "none";
        garGroup.style.display = "flex";
        document.getElementById("trans-garantia").value = t.garantiaMeses || "";
    } else {
        kmGroup.style.display = "none";
        garGroup.style.display = "none";
    }
    
    updateInvoicesDropdown();
    document.getElementById("trans-nota").value = t.notaFiscalId || "";
    
    openModal("modal-transacao");
}

function deleteTransaction(id) {
    const t = state.transactions.find(trans => trans.id === id);
    if (!t) return;
    
    uiConfirm(`Deseja realmente excluir a transação "${t.descricao}" no valor de ${formatCurrency(t.valor)}?`, () => {
        addAuditLog("Transação Excluída", `Exclusão de transação: "${t.descricao}" de valor ${formatCurrency(t.valor)}`);
        
        state.transactions = state.transactions.filter(trans => trans.id !== id);
        saveStateToLocalStorage();
        renderApp();
        
        const modalDetalhes = document.getElementById("modal-detalhes-nota");
        if (modalDetalhes.classList.contains("active")) {
            const activeInvoiceId = modalDetalhes.getAttribute("data-active-invoice-id");
            if (activeInvoiceId) updateInvoiceDetailsModal(activeInvoiceId);
        }
    });
}

/* --------------------------------------------------------------------------
   F. SUBMISSÃO DE CONFIGURAÇÕES TRIBUTÁRIAS & RATES
   -------------------------------------------------------------------------- */
const formConfigTributaria = document.getElementById("form-config-tributaria");
if (formConfigTributaria) {
    formConfigTributaria.addEventListener("submit", (e) => {
        e.preventDefault();
        
        const regime = document.getElementById("config-regime").value;
        const simplesAliquota = parseFloat(document.getElementById("simples-aliquota").value);
        
        const pis = parseFloat(document.getElementById("presumido-pis").value);
        const cofinancas = parseFloat(document.getElementById("presumido-cofins").value); // Evita colisão
        const cofins = parseFloat(document.getElementById("presumido-cofins").value);
        const csll = parseFloat(document.getElementById("presumido-csll").value);
        const irrf = parseFloat(document.getElementById("presumido-irrf").value);
        const iss = parseFloat(document.getElementById("presumido-iss").value);
        
        state.taxConfig = {
            regime,
            simplesAliquota,
            presumido: { pis, cofins, csll, irrf, iss }
        };
        
        localStorage.setItem("nevixa_tax_config", JSON.stringify(state.taxConfig));
        
        // Recalcular impostos automáticos
        state.invoices.forEach(inv => {
            if (inv.status !== "Cancelado" && inv.calcularImpostos !== false) {
                sincronizarImpostosNota(inv.id, inv.numeroNota, inv.dataEmissao, inv.valorTotal, true);
            }
        });
        
        addAuditLog("Alteração de Impostos", `Regime de impostos configurado como ${regime}.`);
        saveStateToLocalStorage();
        closeModal("modal-config-tributaria");
        renderApp();
        
        uiAlert("Configurações tributárias salvas e impostos recalculados!");
    });
}

const inputRegime = document.getElementById("config-regime");
if (inputRegime) {
    inputRegime.addEventListener("change", (e) => {
        const regime = e.target.value;
        document.getElementById("secao-simples").classList.toggle("d-none", regime !== "SimplesNacional");
        document.getElementById("secao-presumido").classList.toggle("d-none", regime === "SimplesNacional");
    });
}

function openConfigTributariaModal() {
    const config = state.taxConfig;
    
    document.getElementById("config-regime").value = config.regime;
    document.getElementById("simples-aliquota").value = config.simplesAliquota;
    
    document.getElementById("presumido-pis").value = config.presumido.pis;
    document.getElementById("presumido-cofins").value = config.presumido.cofins;
    document.getElementById("presumido-csll").value = config.presumido.csll;
    document.getElementById("presumido-irrf").value = config.presumido.irrf;
    document.getElementById("presumido-iss").value = config.presumido.iss;
    
    document.getElementById("secao-simples").classList.toggle("d-none", config.regime !== "SimplesNacional");
    document.getElementById("secao-presumido").classList.toggle("d-none", config.regime === "SimplesNacional");
    
    openModal("modal-config-tributaria");
}

// ==========================================================================
// MODAL CONTROLLER (ABRIR / FECHAR)
// ==========================================================================
let confirmCallback = null;
window.uiConfirm = function(message, callback) {
    const msgEl = document.getElementById("confirm-custom-message");
    if (msgEl) msgEl.innerText = message;
    confirmCallback = callback;
    openModal("modal-confirm-custom");
};

window.uiAlert = function(message, type = "info", callback = null) {
    const msgEl = document.getElementById("alert-custom-message");
    const iconEl = document.getElementById("alert-custom-icon");
    const titleText = document.getElementById("alert-custom-title-text");
    
    if (msgEl) msgEl.innerText = message;
    
    if (iconEl) {
        iconEl.className = ""; // Reset
        if (type === "success") {
            iconEl.className = "fa-solid fa-circle-check text-success";
            if (titleText) titleText.innerText = "Sucesso";
        } else if (type === "error") {
            iconEl.className = "fa-solid fa-circle-xmark text-danger";
            if (titleText) titleText.innerText = "Erro";
        } else if (type === "warning") {
            iconEl.className = "fa-solid fa-triangle-exclamation text-warning";
            if (titleText) titleText.innerText = "Atenção";
        } else {
            iconEl.className = "fa-solid fa-circle-info text-info";
            if (titleText) titleText.innerText = "Aviso";
        }
        iconEl.style.fontSize = "2rem";
        iconEl.style.display = "block";
        iconEl.style.marginBottom = "15px";
    }
    
    window._alertCallback = callback;
    openModal("modal-alert-custom");
};

safeAddEventListener("btn-alert-custom-ok", "click", () => {
    closeModal("modal-alert-custom");
    if (window._alertCallback) {
        window._alertCallback();
        window._alertCallback = null;
    }
});

// Listeners para os botões do confirm customizado
safeAddEventListener("btn-confirm-custom-cancel", "click", () => {
    closeModal("modal-confirm-custom");
    confirmCallback = null;
});

safeAddEventListener("btn-confirm-custom-ok", "click", () => {
    closeModal("modal-confirm-custom");
    if (confirmCallback) {
        confirmCallback();
        confirmCallback = null;
    }
});

let promptCallback = null;
window.uiPrompt = function(message, defaultText, callback) {
    const msgEl = document.getElementById("prompt-custom-message");
    const inputEl = document.getElementById("prompt-custom-input");
    if (msgEl) msgEl.innerText = message;
    if (inputEl) inputEl.value = defaultText || "";
    promptCallback = callback;
    openModal("modal-prompt-custom");
    
    // Focus no input após um pequeno delay para a animação do modal
    setTimeout(() => {
        if (inputEl) {
            inputEl.focus();
            inputEl.select();
        }
    }, 100);
};

safeAddEventListener("btn-prompt-custom-cancel", "click", () => {
    closeModal("modal-prompt-custom");
    promptCallback = null;
});

safeAddEventListener("btn-prompt-custom-ok", "click", () => {
    const inputEl = document.getElementById("prompt-custom-input");
    const val = inputEl ? inputEl.value : "";
    closeModal("modal-prompt-custom");
    if (promptCallback) {
        promptCallback(val);
        promptCallback = null;
    }
});

let selectPromptCallback = null;
window.uiSelectPrompt = function(message, options, callback) {
    const msgEl = document.getElementById("select-custom-message");
    const selectEl = document.getElementById("select-custom-input");
    if (msgEl) msgEl.innerText = message;
    
    if (selectEl) {
        selectEl.innerHTML = "";
        options.forEach(opt => {
            const el = document.createElement("option");
            el.value = opt;
            el.innerText = opt;
            el.style.background = "var(--bg-card)";
            selectEl.appendChild(el);
        });
    }
    
    selectPromptCallback = callback;
    openModal("modal-select-custom");
};

safeAddEventListener("btn-select-custom-cancel", "click", () => {
    closeModal("modal-select-custom");
    selectPromptCallback = null;
});

safeAddEventListener("btn-select-custom-ok", "click", () => {
    const selectEl = document.getElementById("select-custom-input");
    const val = selectEl ? selectEl.value : "";
    closeModal("modal-select-custom");
    if (selectPromptCallback) {
        selectPromptCallback(val);
        selectPromptCallback = null;
    }
});

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.add("active");
        // No celular, focar o primeiro campo faria o teclado subir sozinho e cobrir a janela
        const toque = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
        const firstInput = modal.querySelector("input:not([type=hidden]), select, textarea");
        if (firstInput && !toque) setTimeout(() => firstInput.focus(), 100);
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove("active");
        
        if (modalId === "modal-nota") {
            document.getElementById("form-nota").reset();
            document.getElementById("form-nota-id").value = "";
            document.getElementById("modal-nota-title").innerText = "Nova Nota Fiscal / Centro de Custo";
            
            const rowParc = document.getElementById("row-parcelamento");
            if (rowParc) rowParc.style.display = "flex";
            const selParc = document.getElementById("nota-condicao-pagamento");
            if (selParc) selParc.value = "1";
        } else if (modalId === "modal-transacao") {
            document.getElementById("form-transacao").reset();
            document.getElementById("form-transacao-id").value = "";
            document.getElementById("modal-transacao-title").innerText = "Lançar Movimentação Financeira";
            document.getElementById("trans-data").value = new Date().toLocaleDateString('en-CA');
            
            // Ocultar campos estendidos por padrão
            document.getElementById("group-km-deslocamento").style.display = "none";
            document.getElementById("group-garantia-peca").style.display = "none";
        }
    }
}

// ==========================================================================
// CONFIGURAÇÃ DOS EVENTOS (EVENT LISTENERS)
// Funções auxiliares para registrar eventos de forma segura contra elementos nulos
function safeAddEventListener(id, event, callback) {
    const el = document.getElementById(id);
    if (el) {
        el.addEventListener(event, callback);
    }
}

function safeAddQueryEventListener(selector, event, callback) {
    const el = document.querySelector(selector);
    if (el) {
        el.addEventListener(event, callback);
    }
}

// ==========================================================================
// MÓDULO DE ACESSOS E PERMISSÕES (ADMIN)
// ==========================================================================
function textoSeguro(texto) {
    return String(texto || '').replace(/[<>"`\\]/g, '').replace(/'/g, '’').replace(/&/g, '&amp;');
}

window.carregarUsuarios = async function() {
    if (state.currentUser.papel !== 'admin') return;
    
    const tbody = document.querySelector("#table-users tbody");
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4"><i class="fa-solid fa-spinner fa-spin"></i> Carregando usuários...</td></tr>';
    
    try {
        const { data, error } = await supabaseClient
            .from('perfis')
            .select('*')
            .order('status', { ascending: false });
            
        if (error) throw error;
        
        tbody.innerHTML = '';
        
        if (!data || data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted">Nenhum usuário encontrado.</td></tr>';
            return;
        }
        
        data.forEach(registro => {
            // Nome e e-mail são digitados por quem se cadastra: nunca podem virar código na tela do administrador
            const user = { ...registro, nome: textoSeguro(registro.nome), email: textoSeguro(registro.email) };
            const tr = document.createElement("tr");
            
            let statusBadge = '';
            if (user.status === 'ativo') statusBadge = '<span class="badge" style="background: rgba(34, 197, 94, 0.2); color: #4ade80; padding: 4px 8px; border-radius: 4px; font-size: 0.75rem;"><i class="fa-solid fa-circle-check"></i> Ativo</span>';
            else if (user.status === 'pendente') statusBadge = '<span class="badge" style="background: rgba(234, 179, 8, 0.2); color: #facc15; padding: 4px 8px; border-radius: 4px; font-size: 0.75rem;"><i class="fa-solid fa-clock"></i> Pendente</span>';
            else statusBadge = '<span class="badge" style="background: rgba(239, 68, 68, 0.2); color: #f87171; padding: 4px 8px; border-radius: 4px; font-size: 0.75rem;"><i class="fa-solid fa-ban"></i> Bloqueado</span>';
            
            tr.innerHTML = `
                <td>
                    <div class="fw-bold">${user.nome || 'Sem nome'}</div>
                    <div class="text-muted small">${user.email || ''}</div>
                </td>
                <td>
                    <select class="form-select form-select-sm" style="background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.1); color: white; border-radius: 4px; padding: 4px; width: 100%; appearance: auto;" onchange="alterarPapelUsuario('${user.id}', this.value)" ${user.id === state.currentUser.id ? 'disabled' : ''}>
                        <option value="tecnico" ${user.papel === 'tecnico' ? 'selected' : ''} style="background: var(--bg-card);">Técnico de Campo</option>
                        <option value="financeiro" ${user.papel === 'financeiro' ? 'selected' : ''} style="background: var(--bg-card);">Financeiro</option>
                        <option value="admin" ${user.papel === 'admin' ? 'selected' : ''} style="background: var(--bg-card);">Administrador</option>
                        <option value="cliente" ${user.papel === 'cliente' ? 'selected' : ''} style="background: var(--bg-card);">Cliente (Hospital / Clínica)</option>
                    </select>
                </td>
                <td>${statusBadge}</td>
                <td>
                    ${user.id !== state.currentUser.id ? `
                        ${user.status !== 'ativo' ? `<button class="btn btn-sm btn-outline" style="color: #4ade80; border-color: #4ade80; padding: 4px 8px; background: transparent;" onclick="alterarStatusUsuario('${user.id}', 'ativo')" title="Aprovar/Ativar"><i class="fa-solid fa-check"></i></button>` : ''}
                        ${user.status !== 'bloqueado' ? `<button class="btn btn-sm btn-outline" style="color: #facc15; border-color: #facc15; padding: 4px 8px; margin-left: 5px; background: transparent;" onclick="alterarStatusUsuario('${user.id}', 'bloqueado')" title="Bloquear"><i class="fa-solid fa-ban"></i></button>` : ''}
                        <button class="btn btn-sm btn-outline" style="color: #60a5fa; border-color: #60a5fa; padding: 4px 8px; margin-left: 5px; background: transparent;" onclick="abrirModalPermissoes('${user.email}', '${user.nome || 'Usuário'}', '${user.papel}')" title="Gerenciar Permissões de Abas"><i class="fa-solid fa-key"></i></button>
                        <button class="btn btn-sm btn-outline" style="color: #f87171; border-color: #f87171; padding: 4px 8px; margin-left: 5px; background: transparent;" onclick="excluirUsuario('${user.id}')" title="Excluir Usuário permanentemente"><i class="fa-solid fa-trash"></i></button>
                    ` : '<button class="btn btn-sm btn-outline" style="color: #60a5fa; border-color: #60a5fa; padding: 4px 8px; background: transparent;" onclick="abrirModalPermissoes(\''+user.email+'\', \'Você ('+(user.nome||'Admin')+')\', \''+user.papel+'\')" title="Suas Permissões"><i class="fa-solid fa-key"></i></button>'}
                </td>
            `;
            tbody.appendChild(tr);
        });
        
    } catch (err) {
        console.error("Erro ao carregar usuários:", err);
        tbody.innerHTML = '<tr><td colspan="4" class="text-center text-danger">Erro ao carregar lista de usuários.</td></tr>';
    }
}

window.alterarStatusUsuario = function(id, novoStatus) {
    uiConfirm(`Tem certeza que deseja mudar o status deste usuário para ${novoStatus.toUpperCase()}?`, async () => {
        try {
            const { error } = await supabaseClient.from('perfis').update({ status: novoStatus }).eq('id', id);
            if (error) throw error;
            uiAlert("Status atualizado com sucesso!");
            carregarUsuarios();
        } catch (err) {
            console.error("Erro ao alterar status:", err);
            uiAlert("Erro ao alterar o status do usuário.");
        }
    });
};

window.abrirModalPermissoes = function(email, nome, papel) {
    document.getElementById("perm-user-email").value = email;
    document.getElementById("perm-user-nome").textContent = nome;

    if (!state.userPermissions) state.userPermissions = {};
    
    // Obter permissões atuais ou padrão
    let currentPerms = state.userPermissions[email];
    if (!currentPerms) {
        if (papel === 'admin') currentPerms = ['dashboard', 'notas', 'fluxo', 'operacoes', 'orcamentos', 'precificacao', 'relatorios', 'docs', 'acessos'];
        else if (papel === 'financeiro') currentPerms = ['dashboard', 'notas', 'fluxo', 'operacoes', 'orcamentos', 'precificacao', 'relatorios', 'docs'];
        else if (papel === 'tecnico' || papel === 'cliente') currentPerms = ['dashboard', 'operacoes', 'docs'];
        else currentPerms = ['dashboard'];
    }

    // Desmarcar todos primeiro
    const allChecks = document.querySelectorAll("#modal-permissoes-usuario input[type='checkbox']");
    allChecks.forEach(chk => chk.checked = false);

    // Marcar os que estão no array
    currentPerms.forEach(perm => {
        const chk = document.getElementById(`perm-${perm}`);
        if (chk) chk.checked = true;
    });

    window.openModal('modal-permissoes-usuario');
};

safeAddEventListener('form-permissoes-usuario', 'submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById("perm-user-email").value;
    
    const allChecks = document.querySelectorAll("#modal-permissoes-usuario input[type='checkbox']");
    const newPerms = [];
    allChecks.forEach(chk => {
        if (chk.checked) newPerms.push(chk.value);
    });

    if (!state.userPermissions) state.userPermissions = {};
    state.userPermissions[email] = newPerms;
    
    await saveStateToLocalStorage();
    uiAlert("Permissões atualizadas com sucesso!");
    window.closeModal('modal-permissoes-usuario');
    
    // Se estiver atualizando as próprias permissões, recarregar a interface
    if (state.currentUser && state.currentUser.email === email) {
        checkAuth();
    }
});

window.excluirUsuario = function(id) {
    uiConfirm("Tem certeza que deseja excluir permanentemente este usuário? Esta ação não pode ser desfeita.", async () => {
        try {
            // Remove the user from perfis (Note: this does not remove them from auth.users unless there's a cascade delete)
            const { error } = await supabaseClient.from('perfis').delete().eq('id', id);
            if (error) throw error;
            uiAlert("Usuário excluído com sucesso!");
            carregarUsuarios();
        } catch (err) {
            console.error("Erro ao excluir usuário:", err);
            uiAlert("Erro ao excluir usuário.");
        }
    });
};

window.alterarPapelUsuario = async function(id, novoPapel) {
    try {
        const { error } = await supabaseClient.from('perfis').update({ papel: novoPapel }).eq('id', id);
        if (error) throw error;
    } catch (err) {
        console.error("Erro ao alterar papel:", err);
        uiAlert("Erro ao alterar a função do usuário.");
        carregarUsuarios(); 
    }
};

function setupEventListeners() {
    safeAddEventListener("form-login", "submit", (e) => {
        e.preventDefault();
        const email = document.getElementById("login-email").value.trim().toLowerCase();
        const senha = document.getElementById("login-senha").value;
        realizarLoginReal(email, senha);
    });

    safeAddEventListener("form-register", "submit", (e) => {
        e.preventDefault();
        const nome = document.getElementById("register-nome").value.trim();
        const email = document.getElementById("register-email").value.trim().toLowerCase();
        const senha = document.getElementById("register-senha").value;
        const papel = document.getElementById("register-papel").value;
        
        exibirCarregamentoLogin(true);
        realizarCadastroReal(nome, email, senha, papel);
    });

    safeAddEventListener("form-doc", "submit", saveDocument);

    safeAddEventListener("btn-show-register", "click", (e) => {
        e.preventDefault();
        document.getElementById("form-login").classList.add("d-none");
        document.getElementById("form-register").classList.remove("d-none");
    });

    safeAddEventListener("btn-show-login", "click", (e) => {
        e.preventDefault();
        document.getElementById("form-register").classList.add("d-none");
        document.getElementById("form-login").classList.remove("d-none");
    });

    safeAddEventListener("btn-show-forgot", "click", (e) => {
        e.preventDefault();
        document.getElementById("form-login").classList.add("d-none");
        document.getElementById("form-register").classList.add("d-none");
        document.getElementById("form-forgot-password").classList.remove("d-none");
    });

    safeAddEventListener("btn-show-login-from-forgot", "click", (e) => {
        e.preventDefault();
        document.getElementById("form-forgot-password").classList.add("d-none");
        document.getElementById("form-login").classList.remove("d-none");
    });

    safeAddEventListener("form-forgot-password", "submit", async (e) => {
        e.preventDefault();
        const email = document.getElementById("forgot-email").value.trim().toLowerCase();
        const btn = document.querySelector("#form-forgot-password button");
        const originalHtml = btn.innerHTML;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verificando...';
        btn.disabled = true;

        try {
            // Verifica se email existe
            const { data, error } = await supabaseClient
                .from('perfis')
                .select('id')
                .eq('email', email)
                .single();

            if (error || !data) {
                uiAlert("EMAIL INCORRETO PARA REDEFINIR SENHA");
                return;
            }

            // Envia email de recup
            const { error: resetError } = await supabaseClient.auth.resetPasswordForEmail(email, {
                redirectTo: window.location.origin
            });

            if (resetError) {
                uiAlert("Erro ao enviar o e-mail de recuperação.");
            } else {
                uiAlert("Link de redefinição enviado com sucesso para o seu e-mail!");
                document.getElementById("form-forgot-password").reset();
                window.alternarModoJanelaLogin('login');
            }
        } catch (err) {
            uiAlert("Erro de conexão.");
        } finally {
            btn.innerHTML = originalHtml;
            btn.disabled = false;
        }
    });

    function verificarAcessoRecuperacaoSenha() {
        const hash = window.location.hash;
        if (hash && hash.includes("type=recovery")) {
            // Mostra o formulário de nova senha
            document.getElementById("form-login").classList.add("d-none");
            document.getElementById("form-register").classList.add("d-none");
            document.getElementById("form-forgot-password").classList.add("d-none");
            document.getElementById("form-reset-password").classList.remove("d-none");
            document.getElementById("login-overlay").classList.add("active");
        } else if (hash && hash.includes("error_code=otp_expired")) {
            uiAlert("Seu link de redefinição de senha é inválido ou expirou. Por favor, solicite um novo.");
            window.history.replaceState(null, null, ' '); // Limpa a URL
        }
    }

    safeAddEventListener("btn-cancel-reset", "click", (e) => {
        e.preventDefault();
        window.history.replaceState(null, null, ' ');
        window.alternarModoJanelaLogin('login');
    });

    safeAddEventListener("form-reset-password", "submit", async (e) => {
        e.preventDefault();
        const novaSenha = document.getElementById("reset-nova-senha").value;
        const btn = document.querySelector("#form-reset-password button");
        const originalHtml = btn.innerHTML;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...';
        btn.disabled = true;

        try {
            const { data, error } = await supabaseClient.auth.updateUser({
                password: novaSenha
            });

            if (error) {
                uiAlert("Erro ao atualizar senha: " + error.message);
            } else {
                uiAlert("Sua senha foi atualizada com sucesso! Faça login com a nova senha.");
                await supabaseClient.auth.signOut();
                window.history.replaceState(null, null, ' ');
                window.alternarModoJanelaLogin('login');
            }
        } catch (err) {
            uiAlert("Erro de conexão.");
        } finally {
            btn.innerHTML = originalHtml;
            btn.disabled = false;
        }
    });
    
    window.alternarModoJanelaLogin = function(modo) {
        if(modo === 'login') {
            document.getElementById("form-register").classList.add("d-none");
            document.getElementById("form-forgot-password").classList.add("d-none");
            document.getElementById("form-reset-password").classList.add("d-none");
            document.getElementById("form-login").classList.remove("d-none");
            document.getElementById("form-register").reset();
            document.getElementById("form-forgot-password").reset();
            document.getElementById("form-reset-password").reset();
        } else {
            document.getElementById("form-login").classList.add("d-none");
            document.getElementById("form-forgot-password").classList.add("d-none");
            document.getElementById("form-reset-password").classList.add("d-none");
            document.getElementById("form-register").classList.remove("d-none");
        }
        exibirCarregamentoLogin(false);
    }
    
    safeAddEventListener("btn-refresh-users", "click", () => {
        carregarUsuarios();
    });
    
    // Botão Sair da Conta (Logout)
    safeAddEventListener("btn-logout", "click", () => {
        uiConfirm("Deseja realmente sair do sistema?", () => {
            sairDaConta();
        });
    });

    // 2. Alternador de Abas (Sidebar Principal)
    const sidebarLinks = document.querySelectorAll(".sidebar-nav .nav-link");
    sidebarLinks.forEach(link => {
        link.addEventListener("click", (e) => {
            e.preventDefault();
            switchTab(link.getAttribute("data-tab"));
        });
    });
    
    // Alternador de Sub-Abas Operações Técnicas
    const subTabBtns = document.querySelectorAll(".sub-tab-btn");
    subTabBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            switchSubTab(btn.getAttribute("data-subtab"));
        });
    });
    
    // 3. Modais - Botão Fechar Geral (Atributo data-close-modal)
    document.querySelectorAll("[data-close-modal]").forEach(btn => {
        btn.addEventListener("click", () => {
            closeModal(btn.getAttribute("data-close-modal"));
        });
    });
    
    // Fechar ao clicar no overlay de fundo do modal
    document.querySelectorAll(".modal-overlay").forEach(overlay => {
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) closeModal(overlay.id);
        });
    });
    
    // 4. Botões de Abertura Rápidos de Lançamentos
    safeAddEventListener("btn-quick-invoice", "click", () => {
        document.getElementById("nota-data").value = new Date().toLocaleDateString('en-CA');
        popularEquipamentosDropdown();
        openModal("modal-nota");
    });
    
    safeAddEventListener("btn-quick-transaction", "click", () => {
        updateInvoicesDropdown();
        document.getElementById("trans-data").value = new Date().toLocaleDateString('en-CA');
        openModal("modal-transacao");
    });
    
    safeAddEventListener("btn-add-nota", "click", () => {
        document.getElementById("nota-data").value = new Date().toLocaleDateString('en-CA');
        popularEquipamentosDropdown();
        openModal("modal-nota");
    });
    
    safeAddEventListener("btn-add-transacao", "click", () => {
        updateInvoicesDropdown();
        document.getElementById("trans-data").value = new Date().toLocaleDateString('en-CA');
        openModal("modal-transacao");
    });
    
    // Botão de Configurações Tributárias
    safeAddEventListener("btn-config-tributaria", "click", () => {
        openConfigTributariaModal();
    });
    
    // Botão na gaveta de detalhes da nota para adicionar custo direto a ela
    safeAddEventListener("btn-add-despesa-direta", "click", () => {
        const activeInvoiceId = document.getElementById("modal-detalhes-nota").getAttribute("data-active-invoice-id");
        if (!activeInvoiceId) return;
        
        updateInvoicesDropdown();
        document.getElementById("trans-nota").value = activeInvoiceId;
        document.getElementById("trans-tipo").value = "Saída";
        document.getElementById("trans-data").value = new Date().toLocaleDateString('en-CA');
        
        openModal("modal-transacao");
    });
    
    // Botão na gaveta de detalhes da nota para adicionar deslocamento/frota
    safeAddEventListener("btn-add-deslocamento", "click", () => {
        const activeInvoiceId = document.getElementById("modal-detalhes-nota").getAttribute("data-active-invoice-id");
        if (!activeInvoiceId) return;
        
        document.getElementById("form-deslocamento-nota-id").value = activeInvoiceId;
        document.getElementById("desloc-rota").value = "";
        document.getElementById("desloc-km").value = "";
        document.getElementById("desloc-pedagio").value = "0,00";
        document.getElementById("desloc-estadia").value = "0,00";
        document.getElementById("desloc-outros").value = "0,00";
        calcularTotalDeslocamento();
        
        openModal("modal-deslocamento");
    });
    
    // 5. Filtros Dinâmicos de Busca (Notas Fiscais)
    safeAddEventListener("search-nota", "input", (e) => {
        state.filters.nota.search = e.target.value;
        renderNotasTable();
    });
    
    safeAddEventListener("filter-nota-status", "change", (e) => {
        state.filters.nota.status = e.target.value;
        renderNotasTable();
    });
    
    // 6. Filtros Dinâmicos de Busca (Fluxo de Caixa)
    safeAddEventListener("search-transacao", "input", (e) => {
        state.filters.transacao.search = e.target.value;
        renderFluxoTable();
    });
    
    safeAddEventListener("filter-transacao-tipo", "change", (e) => {
        state.filters.transacao.tipo = e.target.value;
        renderFluxoTable();
    });
    
    safeAddEventListener("filter-transacao-categoria", "change", (e) => {
        state.filters.transacao.categoria = e.target.value;
        renderFluxoTable();
    });
    
    safeAddEventListener("filter-transacao-inicio", "change", (e) => {
        state.filters.transacao.dataInicio = e.target.value;
        renderFluxoTable();
    });
    
    safeAddEventListener("filter-transacao-fim", "change", (e) => {
        state.filters.transacao.dataFim = e.target.value;
        renderFluxoTable();
    });
    
    // 7. Backup de Dados (Janela e Ações)
    safeAddEventListener("btn-backup", "click", () => {
        openModal("modal-backup");
    });
    
    // Ação: Exportar DB JSON
    safeAddQueryEventListener("#action-export-db button", "click", () => {
        const dataExport = {
            invoices: state.invoices,
            transactions: state.transactions,
            equipments: state.equipments,
            calibrators: state.calibrators,
            quotations: state.quotations,
            tickets: state.tickets,
            timesheets: state.timesheets,
            taxConfig: state.taxConfig,
            rateioConfig: state.rateioConfig,
            auditLogs: state.auditLogs,
            exportDate: new Date().toISOString(),
            system: "Nevixa ERP"
        };
        
        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(dataExport, null, 2));
        const downloadAnchor = document.createElement('a');
        
        const dataFormatada = new Date().toISOString().slice(0, 10);
        downloadAnchor.setAttribute("href", dataStr);
        downloadAnchor.setAttribute("download", `backup_nevixa_erp_${dataFormatada}.json`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
    });
    
    // Ação: Importar DB JSON
    const importInput = document.getElementById("input-import-file");
    if (importInput) {
        importInput.addEventListener("change", (e) => {
            const fileReader = new FileReader();
            const file = e.target.files[0];
            if (!file) return;
            
            fileReader.onload = function(event) {
                try {
                    const parsedData = JSON.parse(event.target.result);
                    
                    if (parsedData && Array.isArray(parsedData.invoices) && Array.isArray(parsedData.transactions)) {
                        uiConfirm("Você tem certeza de que deseja restaurar este backup? Todos os dados atuais serão substituídos.", () => {
                            state.invoices = parsedData.invoices;
                            state.transactions = parsedData.transactions;
                            state.equipments = parsedData.equipments || [];
                            state.calibrators = parsedData.calibrators || [];
                            state.quotations = parsedData.quotations || [];
                            state.tickets = parsedData.tickets || [];
                            state.timesheets = parsedData.timesheets || [];
                            state.taxConfig = parsedData.taxConfig || DEFAULT_TAX_CONFIG;
                            state.rateioConfig = parsedData.rateioConfig || 10;
                            state.auditLogs = parsedData.auditLogs || [];
                            
                            saveStateToLocalStorage();
                            localStorage.setItem("nevixa_tax_config", JSON.stringify(state.taxConfig));
                            localStorage.setItem("nevixa_rateio_perc", state.rateioConfig.toString());
                            
                            closeModal("modal-backup");
                            renderApp();
                            uiAlert("Backup restaurado com sucesso!");
                        });
                    } else {
                        uiAlert("Estrutura do arquivo de backup inválida. Certifique-se de usar um arquivo JSON gerado pelo sistema.");
                    }
                } catch (err) {
                    uiAlert("Erro ao ler o arquivo JSON. O arquivo está corrompido ou em formato incorreto.");
                }
            };
            fileReader.readAsText(file);
            importInput.value = "";
        });
    }

    // 8. Alternador de Tema Claro/Escuro (Melhoria 28)
    safeAddEventListener("btn-toggle-theme", "click", () => {
        const body = document.body;
        const btn = document.getElementById("btn-toggle-theme");
        const icon = btn.querySelector("i");
        
        if (body.classList.contains("light-mode")) {
            body.classList.remove("light-mode");
            icon.className = "fa-solid fa-moon";
            localStorage.setItem("nevixa_theme", "dark");
        } else {
            body.classList.add("light-mode");
            icon.className = "fa-solid fa-sun text-warning";
            localStorage.setItem("nevixa_theme", "light");
        }
    });

    // 9. Central de Ajuda Flutuante (Melhoria 30)
    const helpWidget = document.getElementById("help-widget");
    const helpDrawer = document.getElementById("help-drawer");
    const closeHelp = document.getElementById("btn-close-help");
    
    if (helpWidget && helpDrawer && closeHelp) {
        helpWidget.addEventListener("click", () => {
            helpDrawer.classList.toggle("active");
        });
        
        closeHelp.addEventListener("click", () => {
            helpDrawer.classList.remove("active");
        });
    }

    // 10. Conciliação Bancária OFX (Melhoria 15)
    safeAddEventListener("btn-open-ofx", "click", () => {
        openModal("modal-ofx");
    });
    
    safeAddEventListener("btn-simular-ofx-auto", "click", () => {
        executarConciliacaoOFXSimulada();
    });
    
    safeAddEventListener("input-ofx-file", "change", (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            const text = event.target.result;
            
            // Simples parser OFX procurando valores recebidos
            const valoresRecebidos = [];
            
            // Regex para buscar <TRNAMT> positivos (créditos)
            const trnamtRegex = /<TRNAMT>\s*([+-]?[0-9.]+)/g;
            let match;
            while ((match = trnamtRegex.exec(text)) !== null) {
                const val = parseFloat(match[1]);
                if (val > 0) valoresRecebidos.push(val); // Apenas depósitos/créditos
            }
            
            // Lógica de conciliação real
            const notasPendentes = state.invoices.filter(inv => inv.status === "Pendente");
            let conciliadas = 0;
            
            if (valoresRecebidos.length > 0) {
                notasPendentes.forEach(inv => {
                    const valorNota = parseFloat(inv.valorTotal);
                    // Verifica se existe um recebimento no extrato com esse exato valor
                    const index = valoresRecebidos.findIndex(v => Math.abs(v - valorNota) < 0.01);
                    
                    if (index !== -1) {
                        inv.status = "Recebido";
                        conciliadas++;
                        
                        const entradaRecebimento = {
                            id: generateUUID(),
                            tipo: "Entrada",
                            data: new Date().toISOString().slice(0, 10),
                            descricao: `Conciliação Automática OFX - NF ${inv.numeroNota}`,
                            valor: inv.valorTotal,
                            categoria: "Serviços",
                            status: "Pago",
                            notaFiscalId: inv.id
                        };
                        state.transactions.push(entradaRecebimento);
                        addAuditLog("Conciliação OFX", `Fatura da NF ${inv.numeroNota} baixada (Valor correspondente no extrato OFX)`);
                        
                        // Remove o valor do array para não conciliar duas vezes o mesmo deposito
                        valoresRecebidos.splice(index, 1);
                    }
                });
                
                saveStateToLocalStorage();
                renderApp();
                closeModal("modal-ofx");
                
                if (conciliadas > 0) {
                    uiAlert(`Sucesso! Foram encontradas correspondências bancárias no OFX e ${conciliadas} nota(s) fiscal(is) foram marcadas como Recebidas automaticamente.`);
                } else {
                    uiAlert(`O extrato foi lido e contém ${valoresRecebidos.length} entrada(s), mas nenhum valor bateu exatamente com o total das Notas Fiscais pendentes.`);
                }
            } else {
                uiAlert("Nenhuma transação de crédito (entrada) válida foi encontrada no arquivo OFX fornecido.");
            }
            
            // Limpar input para permitir novo envio
            e.target.value = '';
        };
        reader.readAsText(file);
    });

    // 11. Checklist Técnico Dinâmico por Equipamento (Melhoria 2)
    // Gerenciado dinamicamente ao abrir os detalhes de cada nota.

    // 12. Faturamento Misto / Split de Notas (Melhoria 18)
    const checkFaturamentoMisto = document.getElementById("nota-faturamento-misto");
    if (checkFaturamentoMisto) {
        checkFaturamentoMisto.addEventListener("change", (e) => {
            const row = document.getElementById("row-split-faturamento");
            if (row) row.style.display = e.target.checked ? "flex" : "none";
        });
    }

    // 13. Impressão de RAT Técnico (Melhoria 1)
    safeAddEventListener("btn-imprimir-rat", "click", () => {
        document.body.classList.add("print-mode-rat");
        window.scrollTo(0, 0); window.print();
        document.body.classList.remove("print-mode-rat");
    });

    // Impressão de Certificado RBC (Fase 4)
    safeAddEventListener("btn-imprimir-certificado", "click", () => {
        document.body.classList.add("print-mode-certificado");
        window.scrollTo(0, 0); window.print();
        document.body.classList.remove("print-mode-certificado");
    });

    // 14. Eventos e Filtros da Fase 4 (Operações Técnicas de Campo)
    safeAddEventListener("search-equipamento", "input", () => {
        renderEquipamentos();
    });
    
    safeAddEventListener("filter-equipamento-cliente", "change", () => {
        renderEquipamentos();
    });
    
    safeAddEventListener("btn-add-equipamento", "click", async () => {
        document.getElementById("form-equipamento").reset();
        document.getElementById("form-equipamento-id").value = "";
        document.getElementById("modal-equipamento-title").innerText = "Cadastrar Novo Equipamento";
        
        const clienteSelect = document.getElementById("eq-form-cliente");
        if (clienteSelect) {
            clienteSelect.innerHTML = '<option value="" disabled selected>Carregando clientes...</option>';
            try {
                const { data, error } = await supabaseClient
                    .from('perfis')
                    .select('nome')
                    .eq('papel', 'cliente')
                    .eq('status', 'ativo')
                    .order('nome');
                    
                clienteSelect.innerHTML = '<option value="" disabled selected>Selecione um Cliente / Hospital</option>';
                if (!error && data) {
                    data.forEach(c => {
                        const opt = document.createElement("option");
                        opt.value = c.nome;
                        opt.innerText = c.nome;
                        clienteSelect.appendChild(opt);
                    });
                }
            } catch (err) {
                console.error("Erro ao carregar clientes", err);
                clienteSelect.innerHTML = '<option value="" disabled selected>Erro ao carregar clientes</option>';
            }
        }
        
        openModal("modal-equipamento");
    });
    
    safeAddEventListener("btn-add-calibrador", "click", () => {
        openNovoCalibrador();
    });
    
    safeAddEventListener("btn-add-cotacao", "click", () => {
        openNovaCotacao();
    });
    
    safeAddEventListener("btn-add-chamado", "click", () => {
        openNovoChamado();
    });

    // Submissão dos Formulários das Sub-Abas Técnicas
    safeAddEventListener("form-equipamento", "submit", (e) => {
        e.preventDefault();
        const id = document.getElementById("form-equipamento-id").value;
        const tag = document.getElementById("eq-form-tag").value.trim();
        const serial = document.getElementById("eq-form-serial").value.trim();
        const nome = document.getElementById("eq-form-nome").value.trim();
        const cliente = document.getElementById("eq-form-cliente").value.trim();
        const status = document.getElementById("eq-form-status").value;
        const ultimaPreventiva = document.getElementById("eq-form-preventiva").value;
        const periodicidade = parseInt(document.getElementById("eq-form-periodicidade").value);
        
        if (id) {
            // Editar
            const index = state.equipments.findIndex(eq => eq.id === id);
            if (index !== -1) {
                state.equipments[index] = { 
                    ...state.equipments[index], 
                    tag, serial, nome, cliente, status, ultimaPreventiva, periodicidade 
                };
                addAuditLog("Equipamento Editado", `Modificação das configurações do ativo ${tag}`);
            }
        } else {
            // Criar
            const novoEq = {
                id: generateUUID(),
                tag, serial, nome, cliente, status, ultimaPreventiva, periodicidade
            };
            state.equipments.push(novoEq);
            addAuditLog("Equipamento Cadastrado", `Novo ativo ${tag} adicionado no hospital ${cliente}`);
        }
        
        saveStateToLocalStorage();
        closeModal("modal-equipamento");
        renderApp();
    });

    // Formulário do Novo Calibrador
    safeAddEventListener("form-novo-calibrador", "submit", (e) => {
        e.preventDefault();
        const nome = document.getElementById("cal-form-nome").value;
        const fabricante = document.getElementById("cal-form-fabricante").value;
        const serial = document.getElementById("cal-form-serial").value;
        const engenheiro = document.getElementById("cal-form-engenheiro").value;
        const crea = document.getElementById("cal-form-crea").value;
        
        const hoje = new Date();
        const ultimaCal = hoje.toISOString().slice(0, 10);
        
        const proximaData = new Date();
        proximaData.setFullYear(hoje.getFullYear() + 1);
        const proximaCal = proximaData.toISOString().slice(0, 10);
        
        const novoCal = {
            id: generateUUID(),
            nome,
            fabricante,
            serial,
            engenheiro,
            crea,
            ultimaCalibracao: ultimaCal,
            proximaCalibracao: proximaCal
        };
        
        state.calibrators.push(novoCal);
        addAuditLog("Calibrador Adicionado", `Nova ferramenta biométrica cadastrada: ${nome} - S/N: ${serial}`);
        saveStateToLocalStorage();
        closeModal("modal-novo-calibrador");
        renderApp();
        uiAlert(`Sucesso! O calibrador "${nome}" foi cadastrado e sua calibração está válida por 1 ano.`);
    });

    safeAddEventListener("form-cotacao", "submit", (e) => {
        e.preventDefault();
        const peca = document.getElementById("cot-form-peca").value.trim();
        const eqId = document.getElementById("cot-form-equipamento").value;
        const solicitante = document.getElementById("cot-form-solicitante").value.trim();
        const fornecedor = document.getElementById("cot-form-fornecedor").value.trim();
        const valor = parseCurrency(document.getElementById("cot-form-valor").value);
        
        const eq = state.equipments.find(item => item.id === eqId);
        const equipamentoNome = eq ? eq.nome : "Equipamento Desconhecido";
        
        const processarESalvar = (imgData) => {
            const novaCot = {
                id: generateUUID(),
                peca,
                equipamento: equipamentoNome,
                equipamentoId: eqId,
                solicitante,
                fornecedor,
                valor,
                status: "Pendente",
                imagem: imgData || null
            };
            
            state.quotations.push(novaCot);
            addAuditLog("Cotação Requisitada", `Nova cotação de ${peca} solicitada para o fornecedor ${fornecedor}`);
            
            saveStateToLocalStorage();
            closeModal("modal-cotacao");
            renderApp();
        };

        const imgInput = document.getElementById("cot-form-imagem");
        if (imgInput && imgInput.files && imgInput.files.length > 0) {
            compressImageAsync(imgInput.files[0], 1000, 1000, 0.6)
                .then(compressedData => processarESalvar(compressedData))
                .catch(err => {
                    console.error("Erro ao comprimir imagem da cotação:", err);
                    processarESalvar(null);
                });
        } else {
            processarESalvar(null);
        }
    });

    safeAddEventListener("form-admin-cotacao", "submit", (e) => {
        e.preventDefault();
        const id = document.getElementById("admin-cot-id").value;
        const acaoCaixa = document.getElementById("admin-cot-acao").value;
        
        const q = state.quotations.find(cot => cot.id === id);
        if (!q) return;
        
        q.status = "Aprovado";
        
        if (acaoCaixa === "entrada") {
            const novaReceita = {
                id: generateUUID(),
                data: new Date().toISOString().slice(0,10),
                descricao: `Faturamento de Peça: ${q.peca}`,
                tipo: "Entrada",
                valor: q.valor,
                categoria: "Peças",
                status: "Pendente",
                notaFiscalId: ""
            };
            state.transactions.push(novaReceita);
            uiAlert(`Aprovado! Uma ENTRADA de ${formatCurrency(q.valor)} foi gerada no Fluxo de Caixa.`);
        } else if (acaoCaixa === "saida") {
            const novaDespesa = {
                id: generateUUID(),
                data: new Date().toISOString().slice(0,10),
                descricao: `Compra de Peça (Custo Interno): ${q.peca}`,
                tipo: "Saída",
                valor: q.valor,
                categoria: "Peças",
                status: "Pendente",
                notaFiscalId: ""
            };
            state.transactions.push(novaDespesa);
            uiAlert(`Aprovado! Uma SAÍDA de ${formatCurrency(q.valor)} foi gerada no Fluxo de Caixa.`);
        } else {
            uiAlert(`Cotação Aprovada com sucesso! Nenhum lançamento foi feito no Fluxo de Caixa.`);
        }
        
        addAuditLog("Aprovação de Peça (Gestor)", `Peça: ${q.peca} | Ação Caixa: ${acaoCaixa.toUpperCase()}`);
        saveStateToLocalStorage();
        closeModal("modal-admin-cotacao");
        renderApp();
    });

    safeAddEventListener("form-chamado", "submit", (e) => {
        e.preventDefault();
        const assunto = document.getElementById("cham-form-descricao").value.trim();
        const hospital = document.getElementById("cham-form-hospital").value.trim();
        const eqId = document.getElementById("cham-form-equipamento").value;
        const tipo = document.getElementById("cham-form-tipo").value;
        const sla = parseInt(document.getElementById("cham-form-sla").value);
        
        const eq = state.equipments.find(item => item.id === eqId);
        const equipamentoNome = eq ? eq.nome : "Equipamento Geral";
        
        // Forçar o status do equipamento correspondente a "Parado" se for corretiva
        if (eq && tipo === "Corretiva") {
            eq.status = "Parado (Aguardando Visita)";
            addAuditLog("Ativo Parado", `Ativo ${eq.tag} alterado para status Parado por abertura de corretiva ${assunto}`);
        }
        
        // Gerar um número de OS sequencial
        const numOS = `OS-2026${String(state.tickets.length + 501).padStart(3, "0")}`;
        
        const isCliente = state.currentUser && state.currentUser.papel === "cliente";
        
        const novoChamado = {
            id: generateUUID(),
            numero: numOS,
            hospital,
            equipamento: equipamentoNome,
            tipo,
            dataAbertura: new Date().toISOString(),
            status: isCliente ? "Pendente" : "Em Atendimento",
            slaHoras: sla,
            assunto: assunto // Guardar o assunto/descrição para o admin ver
        };
        
        state.tickets.push(novoChamado);
        addAuditLog("Chamado Aberto", `Abertura da ordem de serviço ${numOS} - ${assunto}`);
        
        saveStateToLocalStorage();
        closeModal("modal-chamado");
        renderApp();
    });
}

// ==========================================================================
// FUNÇÕES AUXILIARES DA FASE 3 (TEMA, CONCILIAÇÃ OFX, CHECKLISTS, TRIBUTAÇÃ)
// ==========================================================================
function applyThemePreference() {
    const savedTheme = localStorage.getItem("nevixa_theme") || "dark";
    const body = document.body;
    const btn = document.getElementById("btn-toggle-theme");
    const icon = btn ? btn.querySelector("i") : null;
    
    if (savedTheme === "light") {
        body.classList.add("light-mode");
        if (icon) icon.className = "fa-solid fa-sun text-warning";
    } else {
        body.classList.remove("light-mode");
        if (icon) icon.className = "fa-solid fa-moon";
    }
}

function executarConciliacaoOFXSimulada() {
    const notasPendentes = state.invoices.filter(inv => inv.status === "Pendente");
    
    if (notasPendentes.length === 0) {
        uiAlert("Não existem Notas Fiscais pendentes na base para conciliação no momento.");
        closeModal("modal-ofx");
        return;
    }
    
    let conciliadas = 0;
    notasPendentes.forEach(inv => {
        inv.status = "Recebido";
        conciliadas++;
        
        // Registrar uma transação de entrada de recebimento associada
        const entradaRecebimento = {
            id: generateUUID(),
            tipo: "Entrada",
            data: new Date().toISOString().slice(0, 10),
            descricao: `Recebimento automatizado via Conciliação OFX - NF ${inv.numeroNota}`,
            valor: inv.valorTotal,
            categoria: "Serviços",
            status: "Pago",
            notaFiscalId: inv.id
        };
        state.transactions.push(entradaRecebimento);
        
        addAuditLog("Conciliação OFX", `Fatura da NF ${inv.numeroNota} de ${inv.cliente} baixada no valor de ${formatCurrency(inv.valorTotal)}`);
    });
    
    // Inserir uma taxa bancária de conciliação avulsa no caixa
    const taxaBancaria = {
        id: generateUUID(),
        tipo: "Saída",
        data: new Date().toISOString().slice(0, 10),
        descricao: "Tarifa bancária mensal - Custódia OFX Conciliação",
        valor: 45.00,
        categoria: "Outros",
        status: "Pago",
        notaFiscalId: ""
    };
    state.transactions.push(taxaBancaria);
    
    saveStateToLocalStorage();
    closeModal("modal-ofx");
    renderApp();
    
    uiAlert(`Sucesso! Conciliação OFX realizada: \n- ${conciliadas} Notas Fiscais baixadas como Pagas.\n- Entrada de faturamento integrada.\n- Tarifa bancária de conciliação debitada.`);
}

function renderChecklistTecnico(inv) {
    const box = document.getElementById("checklist-tecnico-box");
    const list = document.getElementById("checklist-tecnico-list");
    
    if (!box || !list) return;
    
    const eq = state.equipments.find(e => e.id === inv.equipamentoId);
    if (!eq) {
        box.style.display = "none";
        return;
    }
    
    box.style.display = "block";
    list.innerHTML = "";
    
    let checklistItens = [];
    if (eq.nome.includes("Ressonância")) {
        checklistItens = [
            "Verificar blindagem e portas de RF",
            "Checar nível e evaporação de Hélio Líquido",
            "Medir bombas de vácuo e chiller de refrigeração",
            "Calibração de homogeneidade de campo magnético"
        ];
    } else if (eq.nome.includes("Tomógrafo")) {
        checklistItens = [
            "Checar desgaste de escovas e anéis do gantry",
            "Verificar sistema de refrigeração de óleo do tubo",
            "Limpeza de detectores e alinhamento do feixe laser",
            "Calibração de ruído e uniformidade de imagem"
        ];
    } else if (eq.nome.includes("Raio-X")) {
        checklistItens = [
            "Checar funcionamento do colimador luminoso",
            "Calibração de parâmetros de kV, mA e tempo",
            "Verificar cabos de alta tensão e isolamento",
            "Verificar barreira mecânica e freios da estativa"
        ];
    } else {
        checklistItens = [
            "Inspeção visual e limpeza externa das carcaças",
            "Medição de correntes de fuga e aterramento",
            "Teste de funcionamento das interfaces de usuário",
            "Verificação do estado físico de cabos e transdutores"
        ];
    }
    
    if (!inv.checklistSalvo) {
        inv.checklistSalvo = [];
    }
    
    checklistItens.forEach(item => {
        const itemId = `chk-${item.replace(/\s+/g, '-').toLowerCase()}`;
        const isChecked = inv.checklistSalvo.includes(item);
        
        const label = document.createElement("label");
        label.className = "checklist-tecnico-item";
        label.innerHTML = `
            <input type="checkbox" id="${itemId}" ${isChecked ? 'checked' : ''}>
            <span>${item}</span>
        `;
        
        label.querySelector("input").addEventListener("change", (e) => {
            if (e.target.checked) {
                if (!inv.checklistSalvo.includes(item)) inv.checklistSalvo.push(item);
            } else {
                inv.checklistSalvo = inv.checklistSalvo.filter(i => i !== item);
            }
            saveStateToLocalStorage();
            addAuditLog("Checklist Atualizado", `Alterado checklist técnico da OS ${inv.numeroNota} - Item: "${item}"`);
        });
        
        list.appendChild(label);
    });
}

// ==========================================================================
// FUNÇÕES AUXILIARES DA FASE 4 (OPERAÇÕES TÉCNICAS DE CAMPO)
// ==========================================================================
window.openNovoCalibrador = function() {
    document.getElementById("form-novo-calibrador").reset();
    openModal("modal-novo-calibrador");
};

window.openNovaCotacao = function() {
    const select = document.getElementById("cot-form-equipamento");
    if (!select) return;
    select.innerHTML = '<option value="" selected>Nenhum / Uso Geral</option>';
    
    state.equipments.forEach(eq => {
        const opt = document.createElement("option");
        opt.value = eq.id;
        opt.innerText = `${eq.tag} - ${eq.nome}`;
        select.appendChild(opt);
    });
    
    document.getElementById("form-cotacao").reset();
    openModal("modal-cotacao");
};

window.openNovoChamado = function() {
    const select = document.getElementById("cham-form-equipamento");
    if (!select) return;
    select.innerHTML = '<option value="" disabled selected>Selecione o Equipamento...</option>';
    
    const isCliente = state.currentUser && state.currentUser.papel === "cliente";
    
    state.equipments.forEach(eq => {
        if (isCliente && eq.cliente !== state.currentUser.nome) return;
        
        const opt = document.createElement("option");
        opt.value = eq.id;
        opt.innerText = `${eq.tag} - ${eq.nome}`;
        select.appendChild(opt);
    });
    
    document.getElementById("form-chamado").reset();
    
    const hospInput = document.getElementById("cham-form-hospital");
    if (isCliente) {
        hospInput.value = state.currentUser.nome;
        hospInput.readOnly = true;
    } else {
        hospInput.value = "";
        hospInput.readOnly = false;
    }
    
    // Vincula o preenchimento automático do hospital ao selecionar o equipamento
    select.addEventListener("change", (e) => {
        if (isCliente) return; // Se for cliente, não muda o campo
        const eqSelected = state.equipments.find(item => item.id === e.target.value);
        if (eqSelected) {
            hospInput.value = eqSelected.cliente;
        }
    });
    
    openModal("modal-chamado");
};

// ==========================================================================
// FUNÇÕES AUXILIARES DA FASE 4B (FLUXO DE OS E ASSINATURAS RAT TÉCNICOS)
// ==========================================================================

// ==========================================================================
// PREVENTIVA AUTOMÁTICA (Melhoria 12)
// ==========================================================================
function checkPreventivasAutomaticas() {
    let preventivasCriadas = 0;
    
    state.equipments.forEach(eq => {
        if (!eq.ultimaPreventiva || !eq.periodicidade) return;
        
        const ultimaData = new Date(eq.ultimaPreventiva);
        const nextDate = new Date(ultimaData);
        nextDate.setMonth(nextDate.getMonth() + parseInt(eq.periodicidade, 10));
        
        const hoje = new Date();
        
        if (hoje >= nextDate) {
            // Verificar se já existe um ticket aberto de preventiva para este equipamento
            const jaExiste = state.tickets.some(tk => 
                tk.equipamento === eq.nome && 
                tk.tipo === "Preventiva" && 
                (tk.status === "Pendente" || tk.status === "Em Atendimento")
            );
            
            if (!jaExiste) {
                // Criar novo ticket
                const nextId = "tk-" + (state.tickets.length + 1) + "-" + Date.now();
                const newOs = {
                    id: nextId,
                    numero: "OS-" + (new Date().getFullYear()) + Math.floor(1000 + Math.random() * 9000),
                    hospital: eq.cliente,
                    equipamento: eq.nome,
                    tipo: "Preventiva",
                    dataAbertura: new Date().toISOString().slice(0,19),
                    dataInicioAtendimento: null,
                    dataFimAtendimento: null,
                    descricaoServico: `Manutenção Preventiva Automática (Periodicidade: ${eq.periodicidade} meses)`,
                    responsavelNome: "",
                    responsavelCargo: "",
                    responsavelAssinatura: "",
                    fotos: [],
                    status: "Pendente",
                    slaHoras: 72
                };
                state.tickets.push(newOs);
                preventivasCriadas++;
            }
        }
    });
    
    if (preventivasCriadas > 0) {
        saveStateToLocalStorage();
        renderApp();
        console.log(`[Preventivas] ${preventivasCriadas} novas OS(s) de preventiva geradas automaticamente.`);
    }
}

// Canvas de assinatura da OS RAT
let ratDrawing = false;
let ratCanvas = null;
let ratCtx = null;

function setupRatSignatureCanvas() {
    setupCanvasEvents("rat-signature-canvas");
    setupCanvasEvents("rat-tecnico-signature-canvas");
}

function setupCanvasEvents(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    
    let drawing = false;
    // O quadro encolhe em telas pequenas: converte a posição do dedo para a medida interna
    const posicao = (p) => {
        const rect = canvas.getBoundingClientRect();
        return [(p.clientX - rect.left) * canvas.width / rect.width, (p.clientY - rect.top) * canvas.height / rect.height];
    };
    ctx.strokeStyle = "#000000"; // Preto para ficar visível no documento
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    
    // Mouse events
    canvas.addEventListener("mousedown", (e) => {
        drawing = true;
        ctx.beginPath();
        ctx.moveTo(...posicao(e));
    });
    
    canvas.addEventListener("mousemove", (e) => {
        if (!drawing) return;
        ctx.lineTo(...posicao(e));
        ctx.stroke();
    });
    
    window.addEventListener("mouseup", () => {
        drawing = false;
    });
    
    // Touch events para celular/tablet
    canvas.addEventListener("touchstart", (e) => {
        e.preventDefault();
        drawing = true;
        const touch = e.touches[0];
        ctx.beginPath();
        ctx.moveTo(...posicao(touch));
    }, { passive: false });
    
    canvas.addEventListener("touchmove", (e) => {
        e.preventDefault();
        if (!drawing) return;
        const touch = e.touches[0];
        ctx.lineTo(...posicao(touch));
        ctx.stroke();
    }, { passive: false });
    
    canvas.addEventListener("touchend", () => {
        drawing = false;
    });
    
    // Botão Limpar
    const clearBtnId = canvasId === "rat-signature-canvas" ? "btn-clear-rat-signature" : "btn-clear-rat-tecnico-signature";
    const clearBtn = document.getElementById(clearBtnId);
    if (clearBtn) {
        clearBtn.onclick = function() {
            clearSignatureCanvas(canvasId);
        };
    }
}

function clearSignatureCanvas(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
}

// LÓGICA DE ASSINATURA PADRÃO DO PERFIL
window.initPerfilSignature = function() {
    setupCanvasEvents("sig-canvas-perfil");
    setupCanvasEvents("sig-canvas-perfil");
    clearSignatureCanvas("sig-canvas-perfil");
    
    // Upload de Imagem de Assinatura
    setupSignatureImageImport("import-sig-perfil", "sig-canvas-perfil");
    
    // Se já tiver uma assinatura salva, carregar no canvas
    const savedSig = localStorage.getItem("nevixa_assinatura_" + state.currentUser.id);
    if (savedSig) {
        const canvas = document.getElementById("sig-canvas-perfil");
        const ctx = canvas.getContext("2d");
        const img = new Image();
        img.onload = () => {
            ctx.drawImage(img, 0, 0);
        };
        img.src = savedSig;
    }
};

document.addEventListener("click", (e) => {
    if (e.target && e.target.closest("#btn-meu-perfil") && !e.target.closest("#btn-logout")) {
        initPerfilSignature();
        abrirRegistroNoPerfil();
        openModal("modal-perfil");
    }
    if (e.target && e.target.closest("#btn-salvar-registro")) salvarRegistroProfissional();
    if (e.target && e.target.id === "btn-clear-sig-perfil") {
        clearSignatureCanvas("sig-canvas-perfil");
    }
    
    if (e.target && (e.target.id === "btn-load-rat-tecnico-signature" || e.target.closest("#btn-load-rat-tecnico-signature"))) {
        const savedSig = localStorage.getItem("nevixa_assinatura_" + state.currentUser.id);
        if (savedSig) {
            const canvas = document.getElementById("rat-tecnico-signature-canvas");
            if (canvas) {
                const ctx = canvas.getContext("2d");
                const img = new Image();
                img.onload = () => {
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0);
                };
                img.src = savedSig;
            }
        } else {
            uiAlert("Nenhuma assinatura padrÃ£o encontrada no seu perfil. Por favor, configure sua assinatura em 'Meu Perfil'.");
        }
    }
    
    if (e.target && e.target.id === "btn-salvar-perfil") {
        const canvas = document.getElementById("sig-canvas-perfil");
        
        // Check if canvas is empty (simplified check)
        const isCanvasBlank = (canvas) => {
            const blank = document.createElement('canvas');
            blank.width = canvas.width;
            blank.height = canvas.height;
            return canvas.toDataURL() === blank.toDataURL();
        }

        if (!isCanvasBlank(canvas)) {
            const dataURL = canvas.toDataURL();
            localStorage.setItem("nevixa_assinatura_" + state.currentUser.id, dataURL);
            uiAlert("Assinatura padrão salva com sucesso!");
        } else {
            localStorage.removeItem("nevixa_assinatura_" + state.currentUser.id);
            uiAlert("Assinatura limpa do perfil.");
        }
        window.closeModal("modal-perfil");
    }
    if (e.target && (e.target.id === "btn-load-sig-tec" || e.target.closest("#btn-load-sig-tec"))) {
        const savedSig = localStorage.getItem("nevixa_assinatura_" + state.currentUser.id);
        if (savedSig) {
            clearSignatureCanvas("sig-canvas-tec");
            const canvas = document.getElementById("sig-canvas-tec");
            const ctx = canvas.getContext("2d");
            const img = new Image();
            img.onload = () => {
                ctx.drawImage(img, 0, 0);
            };
            img.src = savedSig;
            uiAlert("Assinatura padrão carregada!");
        } else {
            uiAlert("Você não possui uma assinatura salva. Cadastre no seu Perfil.");
        }
    }
});

// Limpeza global das classes de impressão para suportar o iOS Safari
// O iOS Safari não bloqueia a thread durante o window.print(), então não podemos remover as classes imediatamente.
window.addEventListener("afterprint", () => {
    document.body.classList.remove("print-mode-rat");
    document.body.classList.remove("print-mode-certificado");
    document.body.classList.remove("print-mode-rat-novo");
});

// Captura a seleção de fotos reais pelo input de arquivo no modal de execução
document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "rat-exec-file") {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        
        const preview = document.getElementById("rat-photos-preview");
        if (!preview) return;
        
        // Inicializar array de fotos se estiver vazio ou recuperar o existente
        let currentPhotos = [];
        try {
            currentPhotos = preview.dataset.photosJson ? JSON.parse(preview.dataset.photosJson) : [];
        } catch(err) {
            currentPhotos = [];
        }
        
        // Se for a primeira foto selecionada, limpa a mensagem de "Nenhuma foto selecionada"
        if (currentPhotos.length === 0) {
            preview.innerHTML = "";
        }
        
        Array.from(files).forEach((file) => {
            compressImageAsync(file, 800, 800, 0.6)
                .then(compressedData => {
                    // Determina se é Foto de Antes ou Depois baseado na quantidade
                    const titulo = currentPhotos.length % 2 === 0 ? "Antes (Defeito)" : "Depois (Corrigido)";
                    
                    const newPhoto = {
                        titulo: `${titulo} - ${file.name}`,
                        url: compressedData
                    };
                    
                    currentPhotos.push(newPhoto);
                    preview.dataset.photosJson = JSON.stringify(currentPhotos);
                    
                    // Renderizar miniatura real na tela
                    const div = document.createElement("div");
                    div.className = "rat-photo-thumb";
                    div.innerHTML = `
                        <img src="${compressedData}" alt="${newPhoto.titulo}">
                    `;
                    preview.appendChild(div);
                })
                .catch(err => {
                    console.error("Erro ao comprimir foto RAT:", err);
                });
        });
        
        // Limpar o valor do input para permitir selecionar o mesmo arquivo novamente
        e.target.value = "";
    }
});

// Envio/Submit do Form de Execução de OS
document.addEventListener("submit", (e) => {
    if (e.target && e.target.id === "form-executar-chamado") {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
        
        try {
            const id = document.getElementById("rat-exec-id").value;
            const tk = state.tickets.find(t => t.id === id);
            if (!tk) {
                if (btn) btn.disabled = false;
                return;
            }
            
            const servico = document.getElementById("rat-exec-servico").value.trim();
            const respNome = document.getElementById("rat-exec-resp-nome").value.trim();
            const respCargo = document.getElementById("rat-exec-resp-cargo").value.trim();
            
            // Obter assinatura do canvas (Cliente)
            const canvas = document.getElementById("rat-signature-canvas");
            const assinaturaData = canvas ? canvas.toDataURL() : "";
            
            // Obter assinatura do canvas (Técnico)
            const tecnicoCanvas = document.getElementById("rat-tecnico-signature-canvas");
            const assinaturaTecnicoData = tecnicoCanvas ? tecnicoCanvas.toDataURL() : "";
            
            // Obter fotos
            const preview = document.getElementById("rat-photos-preview");
            const fotosJson = preview && preview.dataset.photosJson ? JSON.parse(preview.dataset.photosJson) : [];
            
            // Salvar dados no ticket
            tk.status = "Encerrado";
            tk.dataFimAtendimento = new Date().toISOString();
            tk.descricaoServico = servico;
            tk.clienteNome = respNome;
            tk.clienteCargo = respCargo;
            tk.clienteAssinatura = assinaturaData;
            tk.tecnicoAssinatura = assinaturaTecnicoData;
            tk.fotos = fotosJson;
            
            // Integrar: Encontrar o equipamento associado (por nome) e restaurar seu status técnico para Operacional
            const eq = state.equipments.find(item => eqMatch(item.nome, tk.equipamento) || eqMatch(item.tag, tk.equipamento));
            if (eq) {
                eq.status = "Operacional";
                eq.ultimaPreventiva = new Date().toISOString().slice(0, 10);
                addAuditLog("Equipamento Restaurado", `Ativo ${eq.tag} voltou para Operacional após conclusão e assinatura de RAT da OS ${tk.numero}`);
            }
            
            addAuditLog("Chamado Concluído", `OS ${tk.numero} finalizada e RAT assinado por ${respNome} (${respCargo})`);
            saveStateToLocalStorage();
            closeModal("modal-executar-chamado");
            renderApp();
            uiAlert(`OS ${tk.numero} concluída com sucesso! Laudo RAT emitido e assinado digitalmente.`);
        } finally {
            if (btn) setTimeout(() => { btn.disabled = false; }, 1000);
        }
    }
});

// Visualizador de Laudo RAT
// O registro profissional é pessoal: vem do banco depois do login e só aparece sob o nome do próprio titular.
// O número nunca fica no código do site, que é público.
let registrosProfissionais = [];
let registrosProntos = Promise.resolve();

function carregarRegistros() {
    registrosProntos = (async () => {
        try {
            const { data, error } = await comPrazo(supabaseClient.rpc("registros_profissionais"), 20000);
            if (error) throw error;
            registrosProfissionais = data || [];
            await mudarPacote({ registros: registrosProfissionais }).catch(() => {});
        } catch (err) {
            console.warn("Registro profissional não carregado:", err.message || err);
            const p = await lerPacote();
            if (p && p.registros) registrosProfissionais = p.registros;
        }
    })();
    return registrosProntos;
}

function acharRegistro(nome) {
    const partes = (n) => String(n || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/).filter(p => p.length > 2);
    const a = partes(nome);
    const mesmaPessoa = (r) => {
        const b = partes(r.nome);
        const [menor, maior] = a.length <= b.length ? [a, b] : [b, a];
        return a.join(" ") === b.join(" ") ? a.length > 0 : menor.length > 1 && a[0] === b[0] && menor.every(p => maior.includes(p));
    };
    const achados = registrosProfissionais.filter(mesmaPessoa);
    const exato = achados.find(r => partes(r.nome).join(" ") === a.join(" "));
    return (exato || (achados.length === 1 ? achados[0] : null) || {}).registro || "";
}

const ehResponsavelTecnico = (nome) => /\bmaciel\b/i.test(nome || "") && /\b(monteiro|vale)\b/i.test(nome || "");

function registroDoTecnico(nome) {
    return acharRegistro(nome) || (ehResponsavelTecnico(nome) ? "Técnico em Eletrotécnica · CFT/CRT-07" : "Técnico de Campo");
}

// A fiscalização exige o número no RAT: avisa em vez de deixar sair sem ele
async function preencherRegistroNoRAT(nome) {
    const campo = document.getElementById("rat-view-tecnico-registro");
    campo.innerText = registroDoTecnico(nome);
    campo.dataset.nome = nome || "";
    await registrosProntos;
    if (campo.dataset.nome !== (nome || "")) return; // outro laudo foi aberto
    campo.innerText = registroDoTecnico(nome);
    if (ehResponsavelTecnico(nome) && !acharRegistro(nome) && state.currentUser && state.currentUser.papel !== "cliente") {
        uiAlert("Este RAT está sem o número do CFT. Antes de imprimir, o administrador precisa cadastrar em Perfil > Registro profissional. Se já cadastrou, abra o ERP com internet.");
    }
}

// Só o administrador cadastra o registro, no Perfil
async function abrirRegistroNoPerfil() {
    const caixa = document.getElementById("perfil-registro");
    const admin = state.currentUser && state.currentUser.papel === "admin";
    caixa.style.display = admin ? "" : "none";
    if (!admin) return;
    await registrosProntos;
    const atual = registrosProfissionais[0] || {};
    document.getElementById("perfil-registro-nome").value = atual.nome || "Maciel Monteiro do Vale";
    document.getElementById("perfil-registro-numero").value = atual.registro || "";
}

async function salvarRegistroProfissional() {
    const nome = document.getElementById("perfil-registro-nome").value.trim();
    const registro = document.getElementById("perfil-registro-numero").value.trim();
    if (nome.length < 3) return uiAlert("Escreva o nome como aparece no RAT.");
    if (registro && !/\d{5,}/.test(registro.replace(/[.\-\s]/g, ""))) return uiAlert("Escreva o registro completo, com o número.");
    if (!registro && !confirm("Apagar o registro de " + nome + "? O RAT vai sair sem o número.")) return;
    const botao = document.getElementById("btn-salvar-registro");
    botao.disabled = true;
    try {
        const { data, error } = await comPrazo(supabaseClient.rpc("salvar_registro_profissional", { p_nome: nome, p_registro: registro }), 20000);
        if (error) throw error;
        registrosProfissionais = data || [];
        await mudarPacote({ registros: registrosProfissionais }).catch(() => {});
        uiAlert(registro ? "Registro salvo. Ele já aparece no RAT." : "Registro apagado.");
    } catch (err) {
        uiAlert("O registro não foi salvo. Confira a internet e tente de novo. " + (err.code === "42501" || err.code === "22023" ? err.message : ""));
    } finally { botao.disabled = false; }
}

window.visualizarLaudoRAT = function(id) {
    const tk = state.tickets.find(t => t.id === id);
    if (!tk) return;
    
    document.getElementById("rat-view-numero").innerText = tk.numero;
    document.getElementById("rat-view-hospital").innerText = tk.hospital;
    document.getElementById("rat-view-equipamento").innerText = tk.equipamento;
    document.getElementById("rat-view-tipo").innerText = tk.tipo;
    document.getElementById("rat-view-sla").innerText = `${tk.slaHoras} horas`;
    document.getElementById("rat-view-tecnico").innerText = tk.responsavelNome || "Não informado";
    
    document.getElementById("rat-view-horario-inicio").innerText = formatDateTime(tk.dataInicioAtendimento || tk.dataAbertura);
    document.getElementById("rat-view-horario-fim").innerText = formatDateTime(tk.dataFimAtendimento || new Date().toISOString());
    document.getElementById("rat-view-horario-duracao").innerText = calcularDuracaoAtendimento(tk.dataInicioAtendimento || tk.dataAbertura, tk.dataFimAtendimento || new Date().toISOString());
    
    document.getElementById("rat-view-servico").innerText = tk.descricaoServico || "Manutenção padrão realizada sem observações extras.";
    document.getElementById("rat-view-resp-nome").innerText = tk.clienteNome || tk.responsavelNome || "Não informado";
    document.getElementById("rat-view-resp-cargo").innerText = tk.clienteCargo || tk.responsavelCargo || "Não informado";
    document.getElementById("rat-view-tecnico-assinatura-nome").innerText = tk.responsavelNome || "Não informado";
    preencherRegistroNoRAT(tk.responsavelNome);
    
    // Assinatura do Cliente
    const sigImg = document.getElementById("rat-view-signature-img");
    if (tk.clienteAssinatura || tk.responsavelAssinatura) {
        sigImg.src = tk.clienteAssinatura || tk.responsavelAssinatura;
        sigImg.style.display = "block";
    } else {
        sigImg.style.display = "none";
    }
    
    // Assinatura do Técnico
    const sigTecnicoImg = document.getElementById("rat-view-tecnico-signature-img");
    if (tk.tecnicoAssinatura) {
        sigTecnicoImg.src = tk.tecnicoAssinatura;
        sigTecnicoImg.style.display = "block";
    } else {
        sigTecnicoImg.style.display = "none";
    }
    
    // Fotos
    const photosGrid = document.getElementById("rat-view-photos-grid");
    const photosSection = document.getElementById("rat-view-photos-section");
    photosGrid.innerHTML = "";
    
    if (tk.fotos && tk.fotos.length > 0) {
        photosSection.style.display = "block";
        tk.fotos.forEach(foto => {
            const div = document.createElement("div");
            div.className = "rat-photo-view";
            div.innerHTML = `
                <img src="${foto.url}" alt="${foto.titulo}">
            `;
            photosGrid.appendChild(div);
        });
    } else {
        photosSection.style.display = "none";
    }
    
    openModal("modal-detalhes-rat");
};

// Listener do BotÃ£o Imprimir RAT Novo
document.addEventListener("click", (e) => {
    if (e.target && e.target.id === "btn-imprimir-rat-novo") {
        e.preventDefault();
        const ratPrintArea = document.getElementById("rat-print-area");
        const modalRat = document.getElementById("modal-detalhes-rat");
        if (ratPrintArea) ratPrintArea.scrollTop = 0;
        if (modalRat) modalRat.scrollTop = 0;
        document.body.classList.add("print-mode-rat-novo");
        
        setTimeout(() => {
            window.scrollTo(0, 0); 
            window.print();
        }, 150);
    }
    if (e.target && e.target.closest("#btn-email-rat-novo")) {
        e.preventDefault();
        
        const osNumber = document.getElementById("rat-view-numero")?.innerText || "";
        const hospital = document.getElementById("rat-view-hospital")?.innerText || "";
        const equipamento = document.getElementById("rat-view-equipamento")?.innerText || "";
        const tipo = document.getElementById("rat-view-tipo")?.innerText || "";
        const tecnico = document.getElementById("rat-view-tecnico")?.innerText || "";
        const servicos = document.getElementById("rat-view-servico")?.innerText || "";
        const dataConclusao = document.getElementById("rat-view-horario-fim")?.innerText || "";

        const mensagem = `✅ *NEVIXA ENGENHARIA | RAT CONCLUÍDO*\n\n`
            + `Olá! Informamos que o atendimento técnico foi finalizado com sucesso. Abaixo estão os dados do relatório:\n\n`
            + `*📋 DADOS DO ATENDIMENTO*\n`
            + `*OS Nº:* ${osNumber}\n`
            + `*Cliente:* ${hospital}\n`
            + `*Equipamento:* ${equipamento}\n`
            + `*Tipo de Serviço:* ${tipo}\n`
            + `*Técnico Responsável:* ${tecnico}\n`
            + `*Data de Conclusão:* ${dataConclusao}\n\n`
            + `*🛠 SERVIÇOS EXECUTADOS:*\n${servicos}\n\n`
            + `O relatório (RAT) completo em PDF foi gerado e assinado em nosso sistema.\n`
            + `Qualquer dúvida, estamos à disposição!\n\n*Equipe Nevixa Engenharia*`;

        window.uiPrompt("Digite o e-mail do cliente para enviar o RAT:", "", (emailDestino) => {
            if (!emailDestino || emailDestino.trim() === "") return;

            const btn = document.getElementById("btn-email-rat-novo");
            const originalText = btn.innerHTML;
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Enviando...`;
            btn.disabled = true;

            if (typeof emailjs !== 'undefined') {
                emailjs.send("service_91lrayf", "template_ae6xzsh", {
                    email_destino: emailDestino.trim(),
                    os_numero: osNumber,
                    mensagem_completa: mensagem
                }).then(
                    (response) => {
                        uiAlert("E-mail enviado com sucesso!", "success");
                        btn.innerHTML = originalText;
                        btn.disabled = false;
                    },
                    (error) => {
                        console.error("Erro ao enviar e-mail", error);
                        uiAlert("Erro ao enviar e-mail. Tente novamente.", "error");
                        btn.innerHTML = originalText;
                        btn.disabled = false;
                    }
                );
            } else {
                uiAlert("Erro: O serviço de e-mail não foi carregado corretamente.", "error");
                btn.innerHTML = originalText;
                btn.disabled = false;
            }
        });
    }
    if (e.target && e.target.closest("#btn-whatsapp-rat-novo")) {
        e.preventDefault();
        
        // Coletar dados do modal
        const osNumber = document.getElementById("rat-view-numero")?.innerText || "";
        const hospital = document.getElementById("rat-view-hospital")?.innerText || "";
        const equipamento = document.getElementById("rat-view-equipamento")?.innerText || "";
        const tipo = document.getElementById("rat-view-tipo")?.innerText || "";
        const tecnico = document.getElementById("rat-view-tecnico")?.innerText || "";
        const servicos = document.getElementById("rat-view-servico")?.innerText || "";
        const dataConclusao = document.getElementById("rat-view-horario-fim")?.innerText || "";

        const mensagem = `✅ *NEVIXA ENGENHARIA | RAT CONCLUÍDO*\n\n`
            + `Olá! Informamos que o atendimento técnico foi finalizado com sucesso. Abaixo estão os dados do relatório:\n\n`
            + `*📋 DADOS DO ATENDIMENTO*\n`
            + `*OS Nº:* ${osNumber}\n`
            + `*Cliente:* ${hospital}\n`
            + `*Equipamento:* ${equipamento}\n`
            + `*Tipo de Serviço:* ${tipo}\n`
            + `*Técnico Responsável:* ${tecnico}\n`
            + `*Data de Conclusão:* ${dataConclusao}\n\n`
            + `*🛠 SERVIÇOS EXECUTADOS:*\n${servicos}\n\n`
            + `O relatório (RAT) completo em PDF foi gerado e assinado em nosso sistema.\n`
            + `Qualquer dúvida, estamos à disposição!\n\n*Equipe Nevixa Engenharia*`;

        const waLink = `https://wa.me/?text=${encodeURIComponent(mensagem)}`;
        window.open(waLink, '_blank');
    }
});

// Funções utilitárias
function formatDateTime(isoStr) {
    if (!isoStr) return "N/A";
    const date = new Date(isoStr);
    const day = String(date.getDate()).padStart(2, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${day}/${month}/${year} ${hours}:${minutes}`;
}

function calcularDuracaoAtendimento(inicioStr, fimStr) {
    if (!inicioStr || !fimStr) return "N/A";
    const inicio = new Date(inicioStr);
    const fim = new Date(fimStr);
    const diffMs = fim - inicio;
    
    if (diffMs <= 0) return "0 minutos";
    
    const totalMinutos = Math.floor(diffMs / (1000 * 60));
    const horas = Math.floor(totalMinutos / 60);
    const minutos = totalMinutos % 60;
    
    if (horas === 0) {
        return `${minutos} minutos`;
    }
    return `${horas}h ${minutos}m`;
}


// ==========================================================================
// AUDITORIA DE SEGURANÇA (Melhoria 16)
// ==========================================================================
window.addAuditLog = function(action, moduleName) {
    if (!state.auditLogs) state.auditLogs = [];
    const logEntry = {
        dataHora: new Date().toISOString(),
        usuarioId: state.currentUser ? state.currentUser.id : 'Sistema',
        usuarioNome: state.currentUser ? state.currentUser.nome : 'Sistema',
        acao: action,
        modulo: moduleName
    };
    state.auditLogs.unshift(logEntry);
    if (state.auditLogs.length > 500) state.auditLogs.pop(); // Manter ultimos 500
    saveStateToLocalStorageOnly();
};

window.renderAuditLogs = function() {
    const tbody = document.getElementById('table-audit-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (!state.auditLogs || state.auditLogs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-4">Nenhum log de auditoria encontrado.</td></tr>';
        return;
    }
    state.auditLogs.forEach(log => {
        const tr = document.createElement('tr');
        const date = new Date(log.dataHora).toLocaleString('pt-BR');
        tr.innerHTML = `
            <td>${date}</td>
            <td>${log.usuarioNome}</td>
            <td>${log.acao}</td>
            <td><span class="badge bg-secondary">${log.modulo}</span></td>
        `;
        tbody.appendChild(tr);
    });
};



// ==========================================================================
// ORÇAMENTO EXPRESSO E GERAÇÃ DE PDF
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {
    const btnAddOrcItem = document.getElementById("btn-add-orc-item");
    const tbodyOrcItems = document.querySelector("#table-orc-items tbody");
    
    if (btnAddOrcItem && tbodyOrcItems) {
        btnAddOrcItem.addEventListener("click", () => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td><input type="text" class="form-control orc-desc" placeholder="Ex: Manutenção Preventiva..."></td>
                <td><input type="number" class="form-control orc-qtd" value="1" min="1"></td>
                <td><input type="text" class="form-control orc-tipo" placeholder="Ex: MANU. PREV."></td>
                <td><input type="number" class="form-control orc-unit" value="0.00" step="0.01"></td>
                <td><input type="text" class="form-control orc-total" readonly value="0.00" style="background: var(--color-bg-body);"></td>
                <td class="text-center"><button class="btn btn-icon-danger btn-remove-orc-item" style="border: 1px solid var(--color-border); padding: 5px 10px;"><i class="fa-solid fa-trash" style="color: var(--color-danger);"></i></button></td>
            `;
            tbodyOrcItems.appendChild(tr);
            attachOrcRowEvents(tr);
        });
    }

    function attachOrcRowEvents(row) {
        const inputQtd = row.querySelector(".orc-qtd");
        const inputUnit = row.querySelector(".orc-unit");
        const btnRemove = row.querySelector(".btn-remove-orc-item");

        if (inputQtd) inputQtd.addEventListener("input", calcOrcTotals);
        if (inputUnit) inputUnit.addEventListener("input", calcOrcTotals);
        
        if (btnRemove) {
            btnRemove.addEventListener("click", () => {
                row.remove();
                calcOrcTotals();
            });
        }
    }

    // Attach events to existing row(s) on load
    if (tbodyOrcItems) {
        tbodyOrcItems.querySelectorAll("tr").forEach(attachOrcRowEvents);
    }

    function calcOrcTotals() {
        if (!tbodyOrcItems) return;
        let finalTotal = 0;
        
        tbodyOrcItems.querySelectorAll("tr").forEach(row => {
            const qtd = parseFloat(row.querySelector(".orc-qtd").value) || 0;
            const unit = parseFloat(row.querySelector(".orc-unit").value) || 0;
            const rowTotal = qtd * unit;
            
            row.querySelector(".orc-total").value = rowTotal.toFixed(2);
            finalTotal += rowTotal;
        });
        
        const elValorFinal = document.getElementById("orc-valor-final");
        if (elValorFinal) {
            elValorFinal.innerText = finalTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        }
    }

    const btnGerarLink = document.getElementById("btn-gerar-link-orcamento");
    if (btnGerarLink) {
        btnGerarLink.addEventListener("click", async () => {
            const cliente = document.getElementById("orc-cliente").value || "NÃO INFORMADO";
            const equipamento = document.getElementById("orc-equipamento").value || "EQUIPAMENTO NÃO ESPECIFICADO";
            const tbodyOrcItems = document.getElementById("table-orc-items").querySelector("tbody");
            
            let sumQtd = 0;
            let sumTotal = 0;
            let sumPecas = 0;
            let sumServicos = 0;
            let descricoes = [];
            let itemsArray = [];
            
            tbodyOrcItems.querySelectorAll("tr").forEach(row => {
                const desc = row.querySelector(".orc-desc").value || "";
                const qtd = parseFloat(row.querySelector(".orc-qtd").value) || 0;
                const tipo = (row.querySelector(".orc-tipo").value || "").toUpperCase();
                const unit = parseFloat(row.querySelector(".orc-unit").value) || 0;
                const total = qtd * unit;
                
                sumTotal += total;
                if (desc) {
                    descricoes.push(desc);
                    itemsArray.push({ desc, qtd, unit, total, tipo });
                }
                
                if (tipo.includes("PECA") || tipo.includes("PEÇA") || tipo.includes("MAT")) {
                    sumPecas += total;
                } else {
                    sumServicos += total;
                }
            });
            
            if (sumTotal === 0) {
                uiAlert("Adicione pelo menos um item com valor ao orçamento.");
                return;
            }
            
            const btnOriginal = btnGerarLink.innerHTML;
            btnGerarLink.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> SALVANDO...';
            btnGerarLink.disabled = true;
            
            const novoOrcamento = {
                id: generateUUID(),
                peca: descricoes.join(" / ") || "Diversos",
                equipamento: equipamento,
                cliente: cliente,
                cnpj: (document.getElementById("orc-cnpj") ? document.getElementById("orc-cnpj").value : "").trim(),
                condicaoPagamento: document.getElementById("orc-condicao-pagamento") ? document.getElementById("orc-condicao-pagamento").value : "vista",
                assinaturaResponsavel: document.getElementById("orc-assinatura-responsavel") ? document.getElementById("orc-assinatura-responsavel").value : "Maciel Monteiro do Vale",
                endereco: document.getElementById("orc-endereco").value || "-",
                contato: document.getElementById("orc-contato").value || "-",
                email: document.getElementById("orc-email").value || "-",
                solicitante: document.getElementById("orc-contato").value || (state.currentUser ? state.currentUser.nome : "Nevixa"),
                fornecedor: "Nevixa Engenharia",
                valor: sumTotal,
                valorPecas: sumPecas,
                valorServicos: sumServicos,
                valorTotal: sumTotal,
                status: "Pendente",
                data: new Date().toISOString().split('T')[0],
                observacoes: "Orçamento Expresso gerado via sistema.",
                items: itemsArray
            };
            
            if(!state.quotations) state.quotations = [];
            state.quotations.push(novoOrcamento);
            
            // Aguarda o salvamento completo no Supabase para garantir que o cliente consegue ver
            await saveStateToLocalStorage();
            
            btnGerarLink.innerHTML = btnOriginal;
            btnGerarLink.disabled = false;
            
            if (window.copiarLinkProposta) {
                window.copiarLinkProposta(novoOrcamento.id);
            }
            renderCotacoes();
            renderOrcamentosList();
        });
    }

    const btnGerarPdf = document.getElementById("btn-gerar-pdf-orcamento");
    if (btnGerarPdf) {
        btnGerarPdf.addEventListener("click", async () => {
            if (typeof html2pdf === 'undefined') {
                showToast("Erro", "Biblioteca PDF não carregada. Atualize a página.", "error");
                return;
            }

            // 1. Coletar dados do formulário
            const cliente = document.getElementById("orc-cliente").value || "NÃO INFORMADO";
            const endereco = document.getElementById("orc-endereco").value || "NÃO INFORMADO";
            const contato = document.getElementById("orc-contato").value || "-";
            const email = document.getElementById("orc-email").value || "-";
            const equipamento = document.getElementById("orc-equipamento").value || "EQUIPAMENTO NÃO ESPECIFICADO";
            const tbodyOrcItems = document.getElementById("table-orc-items").querySelector("tbody");

            let sumQtd = 0;
            let sumTotal = 0;
            let sumPecas = 0;
            let sumServicos = 0;
            let descricoes = [];
            let itemsArray = [];

            tbodyOrcItems.querySelectorAll("tr").forEach(row => {
                const desc = row.querySelector(".orc-desc").value || "";
                const qtd = parseFloat(row.querySelector(".orc-qtd").value) || 0;
                const tipo = (row.querySelector(".orc-tipo").value || "").toUpperCase();
                const unit = parseFloat(row.querySelector(".orc-unit").value) || 0;
                const total = qtd * unit;

                sumTotal += total;
                if (desc) {
                    descricoes.push(desc);
                    itemsArray.push({ desc, qtd, unit, total, tipo });
                }

                if (tipo.includes("PECA") || tipo.includes("PEÇA") || tipo.includes("MAT")) {
                    sumPecas += total;
                } else {
                    sumServicos += total;
                }
            });

            if (sumTotal === 0) {
                uiAlert("Adicione pelo menos um item com valor ao orçamento.");
                return;
            }

            const btnOriginalText = btnGerarPdf.innerHTML;
            btnGerarPdf.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> SALVANDO E GERANDO...';
            btnGerarPdf.disabled = true;

            // Cadastrar cliente/equipamento no sistema se marcado
            const chkCadastrar = document.getElementById("orc-cadastrar-cliente");
            if (chkCadastrar && chkCadastrar.checked && cliente && cliente !== "NÃO INFORMADO") {
                const novoEq = {
                    id: generateUUID(),
                    tag: "N/A",
                    serial: "N/A",
                    nome: equipamento,
                    cliente: cliente,
                    status: "Ativo",
                    ultimaPreventiva: "",
                    periodicidade: "12"
                };
                if (!state.equipments) state.equipments = [];
                state.equipments.push(novoEq);
                addAuditLog("Cliente Avulso", `Cliente ${cliente} cadastrado via Orçamento Expresso`);
            }

            const novoOrcamento = {
                id: generateUUID(),
                peca: descricoes.join(" / ") || "Diversos",
                equipamento: equipamento,
                cliente: cliente,
                cnpj: (document.getElementById("orc-cnpj") ? document.getElementById("orc-cnpj").value : "").trim(),
                condicaoPagamento: document.getElementById("orc-condicao-pagamento") ? document.getElementById("orc-condicao-pagamento").value : "vista",
                assinaturaResponsavel: document.getElementById("orc-assinatura-responsavel") ? document.getElementById("orc-assinatura-responsavel").value : "Maciel Monteiro do Vale",
                endereco: endereco,
                contato: contato,
                email: email,
                solicitante: contato || (state.currentUser ? state.currentUser.nome : "Nevixa"),
                fornecedor: "Nevixa Engenharia",
                valor: sumTotal,
                valorPecas: sumPecas,
                valorServicos: sumServicos,
                valorTotal: sumTotal,
                status: "Pendente",
                data: new Date().toISOString().split('T')[0],
                observacoes: "Orçamento Expresso gerado via sistema.",
                items: itemsArray
            };

            if (!state.quotations) state.quotations = [];
            state.quotations.push(novoOrcamento);
            await saveStateToLocalStorage();
            renderOrcamentosList();
            renderCotacoes();

            // Baixar o PDF usando o novo motor unificado
            await baixarPdfOrcamento(novoOrcamento.id);

            btnGerarPdf.innerHTML = btnOriginalText;
            btnGerarPdf.disabled = false;
        });
    }
});

// ==========================================================================
// MÓDULO DE DOCUMENTAÇÃO E CERTIDÕES
// ==========================================================================

// Quem vê o documento (campo visivelPara): ausente ou "todos" = todos os clientes;
// lista de usuários = só os marcados; lista vazia = só a equipe. O banco aplica a regra.
let clientesDoc = null; // null = lista não carregada

function openDocModal(id) {
    const doc = id ? state.documents.find(d => d.id === id) : null;
    document.getElementById("form-doc").reset();
    document.getElementById("doc-id").value = doc ? doc.id : "";
    document.getElementById("doc-nome").value = doc ? doc.nome : "";
    document.getElementById("doc-validade").value = doc ? doc.validade : "";
    document.getElementById("doc-modal-titulo").innerText = doc ? "Editar Documento" : "Adicionar Documento";
    document.getElementById("doc-arquivo-atual").classList.toggle("d-none", !doc);
    
    const marcados = doc && Array.isArray(doc.visivelPara) ? doc.visivelPara : [];
    document.getElementById("doc-visivel").value = !doc ? "equipe" : !Array.isArray(doc.visivelPara) ? "todos" : (marcados.length ? "escolhidos" : "equipe");
    alternarClientesDoc();
    document.getElementById("modal-docs").classList.add("active");
    carregarClientesDoc(marcados);
}

function alternarClientesDoc() {
    document.getElementById("doc-clientes").classList.toggle("d-none", document.getElementById("doc-visivel").value !== "escolhidos");
}

async function carregarClientesDoc(marcados) {
    const caixa = document.getElementById("doc-clientes");
    const docId = document.getElementById("doc-id").value;
    clientesDoc = null;
    caixa.innerHTML = `<small class="text-muted">Carregando clientes...</small>`;
    const { data, error } = await supabaseClient.from('perfis').select('id, nome, email, status').eq('papel', 'cliente');
    if (document.getElementById("doc-id").value !== docId) return; // outro documento foi aberto enquanto carregava
    if (error) {
        caixa.innerHTML = `<small class="text-danger">Não foi possível carregar os clientes. Verifique a internet e abra de novo.</small>`;
        return;
    }
    clientesDoc = (data || []).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    caixa.innerHTML = clientesDoc.length ? clientesDoc.map(c => `
        <label style="display:flex; align-items:center; gap:8px; margin-bottom:8px; cursor:pointer; text-transform:none; font-size:0.9rem;">
            <input type="checkbox" class="doc-cliente" value="${textoSeguro(c.id)}" ${marcados.includes(c.id) ? "checked" : ""}>
            <span>${textoSeguro(c.nome)} <small class="text-muted">${textoSeguro(c.email)}${c.status === "ativo" ? "" : " · " + textoSeguro(c.status)}</small></span>
        </label>`).join("") : `<small class="text-muted">Nenhum cliente cadastrado na Gestão de Acessos.</small>`;
}

function descreverQuemVe(doc) {
    if (!Array.isArray(doc.visivelPara)) return "Todos os clientes";
    const n = doc.visivelPara.length;
    return n === 0 ? "Só a equipe" : n === 1 ? "1 cliente" : `${n} clientes`;
}

function closeDocModal() {
    document.getElementById("modal-docs").classList.remove("active");
}

async function saveDocument(e) {
    e.preventDefault();
    const id = document.getElementById("doc-id").value;
    const nome = document.getElementById("doc-nome").value;
    const validade = document.getElementById("doc-validade").value;
    const fileInput = document.getElementById("doc-arquivo");
    
    let docObj = id ? state.documents.find(d => d.id === id) : { id: "doc_" + Date.now(), dataInclusao: new Date().toISOString() };
    if(!docObj) return;
    
    const quemVe = document.getElementById("doc-visivel").value;
    let visivelPara = quemVe === "todos" ? "todos" : [];
    if (quemVe === "escolhidos") {
        if (!clientesDoc) { alert("A lista de clientes não foi carregada. Verifique a internet e abra o documento de novo."); return; }
        visivelPara = [...document.querySelectorAll("#doc-clientes .doc-cliente:checked")].map(c => c.value);
        if (visivelPara.length === 0) { alert("Marque pelo menos um cliente ou escolha \"Só a equipe Nevixa\"."); return; }
    }
    
    const btnSubmit = e.target.querySelector("button[type='submit']");
    const originalText = btnSubmit.innerHTML;
    
    try {
        if (fileInput && fileInput.files.length > 0) {
            btnSubmit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Fazendo upload...`;
            btnSubmit.disabled = true;
            
            const file = fileInput.files[0];
            const fileExt = file.name.split('.').pop();
            
            // Sanitiza o nome do documento para usar no nome do arquivo
            const safeName = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
            const fileName = `${safeName}_${Date.now()}.${fileExt}`;
            const filePath = `documentos/${fileName}`;
            
            const { data, error } = await supabaseClient.storage
                .from('arquivos-nevixa')
                .upload(filePath, file);
                
            if (error) throw error;
            
            const { data: publicUrlData } = supabaseClient.storage
                .from('arquivos-nevixa')
                .getPublicUrl(filePath);
                
            docObj.arquivoUrl = publicUrlData.publicUrl;
        } else if (!id && !docObj.arquivoUrl) {
            alert("É necessário anexar um arquivo para o documento.");
            return;
        }
        
        docObj.nome = nome;
        docObj.validade = validade;
        docObj.visivelPara = visivelPara;
        if (!id) state.documents.push(docObj);
        await saveStateToLocalStorage();
        renderDocs();
        closeDocModal();
        if (state.activeTab === "dashboard") renderDashboard();
    } catch (err) {
        console.error(err);
        alert("Erro ao salvar documento: " + err.message);
    } finally {
        btnSubmit.innerHTML = originalText;
        btnSubmit.disabled = false;
    }
}

async function deleteDocument(id) {
    if(!confirm("Tem certeza que deseja excluir este documento?")) return;
    state.documents = state.documents.filter(d => d.id !== id);
    await saveStateToLocalStorage();
    renderDocs();
    if (state.activeTab === "dashboard") renderDashboard();
}

function renderDocs() {
    const tbody = document.getElementById("table-docs-body");
    if(!tbody) return;
    tbody.innerHTML = "";
    const isCliente = state.currentUser && state.currentUser.papel === "cliente";
    document.getElementById("btn-novo-documento").classList.toggle("d-none", !!isCliente);
    document.getElementById("th-docs-quem-ve").classList.toggle("d-none", !!isCliente);
    
    if(!state.documents || state.documents.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">Nenhum documento cadastrado.</td></tr>`;
        return;
    }
    
    // Sort by validade (vencendo primeiro)
    const sorted = [...state.documents].sort((a,b) => new Date(a.validade) - new Date(b.validade));
    
    sorted.forEach(doc => {
        let { statusText, statusClass } = getDocStatus(doc.validade);
        
        let tr = document.createElement("tr");
        tr.innerHTML = `
            <td><strong>${textoSeguro(doc.nome)}</strong></td>
            <td>${formatDate(doc.validade)}</td>
            <td><span class="${statusClass}">${statusText}</span></td>
            ${isCliente ? "" : `<td>${descreverQuemVe(doc)}</td>`}
            <td class="text-right">
                ${doc.arquivoUrl ? `<a href="${doc.arquivoUrl}" download="${textoSeguro(doc.nome)}" target="_blank" class="btn btn-sm btn-outline"><i class="fa-solid fa-download"></i> Baixar</a>` : ''}
                ${isCliente ? "" : `<button class="btn btn-sm btn-outline" onclick="openDocModal('${doc.id}')" title="Editar e escolher quem vê"><i class="fa-solid fa-pen"></i> Editar</button>
                <button class="btn btn-sm btn-outline text-danger" onclick="deleteDocument('${doc.id}')" style="border-color:transparent"><i class="fa-solid fa-trash"></i></button>`}
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function getDocStatus(validadeDateString) {
    const hoje = new Date();
    hoje.setHours(0,0,0,0);
    const validade = new Date(validadeDateString + "T00:00:00");
    
    const diffTime = validade - hoje;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays < 0) {
        return { statusText: "Vencido", statusClass: "badge-docs-expired" };
    } else if (diffDays <= 30) {
        return { statusText: `Vence em ${diffDays} dias`, statusClass: "badge-docs-warning" };
    } else {
        return { statusText: "Válido", statusClass: "badge-docs-valid" };
    }
}

function checkDocsExpiration() {
    const alertContainer = document.getElementById("docs-alerts-container");
    if(!alertContainer) return;
    
    if(!state.documents || state.documents.length === 0) {
        alertContainer.classList.add("d-none");
        return;
    }
    
    const alertas = [];
    state.documents.forEach(doc => {
        let status = getDocStatus(doc.validade);
        if (status.statusClass === "badge-docs-expired") {
            alertas.push(`<div class="alert" style="background-color: #fee2e2; color: #991b1b; padding: 10px; border-radius: 4px; border-left: 4px solid #ef4444; margin-bottom: 10px;"><i class="fa-solid fa-circle-exclamation"></i> <span>O documento <strong>${doc.nome}</strong> venceu no dia ${formatDate(doc.validade)}. É necessário atualizá-lo!</span></div>`);
        } else if (status.statusClass === "badge-docs-warning") {
            alertas.push(`<div class="alert" style="background-color: #fef3c7; color: #92400e; padding: 10px; border-radius: 4px; border-left: 4px solid #f59e0b; margin-bottom: 10px;"><i class="fa-solid fa-triangle-exclamation"></i> <span>O documento <strong>${doc.nome}</strong> ${status.statusText.toLowerCase()} (${formatDate(doc.validade)}).</span></div>`);
        }
    });
    
    if(alertas.length > 0) {
        alertContainer.innerHTML = alertas.join("");
        alertContainer.classList.remove("d-none");
    } else {
        alertContainer.innerHTML = "";
        alertContainer.classList.add("d-none");
    }
}

// ==========================================================================
// RENDERIZAÇÃO DA LISTA DE ORÇAMENTOS
// ==========================================================================
function renderOrcamentosList() {
    const tbody = document.getElementById("tbody-orcamentos-list");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (!state.quotations || state.quotations.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center">Nenhum orçamento gerado ainda.</td></tr>`;
        return;
    }

    // Ensure all quotes have an ID
    let needsSave = false;
    state.quotations.forEach(q => {
        if (!q.id || q.id === 'undefined') {
            q.id = generateUUID();
            needsSave = true;
        }
    });
    if (needsSave) {
        saveStateToLocalStorageOnly();
    }

    // Sort descending by date
    const sorted = [...state.quotations].sort((a,b) => new Date(b.data) - new Date(a.data));

    sorted.forEach(q => {
        let statusBadge = '';
        if (q.status === 'Aprovado') {
            statusBadge = '<span class="badge" style="background: #dcfce7; color: #166534;"><i class="fa-solid fa-check"></i> Aprovado</span>';
        } else if (q.status === 'Recusado') {
            statusBadge = '<span class="badge" style="background: #fee2e2; color: #991b1b;"><i class="fa-solid fa-xmark"></i> Recusado</span>';
        } else {
            statusBadge = '<span class="badge" style="background: #fef3c7; color: #92400e;"><i class="fa-solid fa-clock"></i> Pendente</span>';
        }

        const link = `proposta.html?id=${q.id}`;
        
        let tr = document.createElement("tr");
        tr.innerHTML = `
            <td>${formatDate(q.data)}</td>
            <td><strong>${q.cliente || '-'}</strong></td>
            <td>${q.equipamento || 'Expresso'}</td>
            <td><strong>R$ ${Number(q.valorTotal || 0).toFixed(2).replace('.', ',')}</strong></td>
            <td>${statusBadge}</td>
            <td class="text-center" style="white-space: nowrap;">
                <button class="btn btn-sm btn-outline text-danger" onclick="baixarPdfOrcamento('${q.id}')" title="Baixar em PDF" style="border-color:transparent; font-size: 15px;"><i class="fa-solid fa-file-pdf"></i></button>
                <a href="${link}" target="_blank" class="btn btn-sm btn-outline text-primary" title="Abrir Proposta Online" style="border-color:transparent"><i class="fa-solid fa-external-link"></i></a>
                <button class="btn btn-sm btn-outline text-success" onclick="copiarLinkOrcamento('${q.id}')" title="Copiar Link" style="border-color:transparent"><i class="fa-solid fa-copy"></i></button>
                <button class="btn btn-sm btn-outline text-danger" onclick="deleteOrcamento('${q.id}')" title="Excluir Orçamento" style="border-color:transparent"><i class="fa-solid fa-trash"></i></button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

async function deleteOrcamento(id) {
    Swal.fire({
        title: 'Tem certeza?',
        text: "Esta ação não pode ser desfeita e o orçamento será excluído!",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#ef4444',
        cancelButtonColor: '#3b82f6',
        confirmButtonText: 'Sim, excluir!',
        cancelButtonText: 'Cancelar',
        background: '#1e293b',
        color: '#fff'
    }).then(async (result) => {
        if (result.isConfirmed) {
            // Remove from array
            const initialLength = state.quotations.length;
            state.quotations = state.quotations.filter(q => String(q.id) !== String(id));
            
            if (state.quotations.length === initialLength) {
                console.warn("Item not found or ID mismatch! ID requested:", id);
            }

            await saveStateToLocalStorage();
            renderOrcamentosList();
            
            Swal.fire({
                title: 'Excluído!',
                text: 'O orçamento foi excluído com sucesso.',
                icon: 'success',
                background: '#1e293b',
                color: '#fff',
                confirmButtonColor: '#3b82f6'
            });
        }
    });
}

// ==========================================================================
// FUNÇÕES DE EXPORTAÇÃO E DOWNLOAD DE PDF DE ORÇAMENTOS
// ==========================================================================

window.copiarLinkOrcamento = function(id) {
    const link = `proposta.html?id=${id}`;
    const fullUrl = window.location.origin + window.location.pathname.replace('index.html', '') + link;
    navigator.clipboard.writeText(fullUrl).then(() => {
        Swal.fire({
            title: 'Link Copiado!',
            text: 'O link da proposta comercial foi copiado com sucesso.',
            icon: 'success',
            timer: 1800,
            showConfirmButton: false,
            background: '#1e293b',
            color: '#fff'
        });
    }).catch(err => {
        prompt("Copie o link abaixo:", fullUrl);
    });
};

window.baixarPdfOrcamento = async function(id) {
    if (!state.quotations || state.quotations.length === 0) {
        Swal.fire({
            title: 'Erro',
            text: 'Nenhum orçamento encontrado.',
            icon: 'error',
            background: '#1e293b',
            color: '#fff'
        });
        return;
    }

    const q = state.quotations.find(item => String(item.id) === String(id));
    if (!q) {
        Swal.fire({
            title: 'Erro',
            text: 'Orçamento não encontrado no sistema.',
            icon: 'error',
            background: '#1e293b',
            color: '#fff'
        });
        return;
    }

    if (typeof html2pdf === 'undefined') {
        Swal.fire({
            title: 'Erro',
            text: 'Biblioteca de geração de PDF não carregada. Atualize a página.',
            icon: 'error',
            background: '#1e293b',
            color: '#fff'
        });
        return;
    }

    Swal.fire({
        title: 'Gerando PDF...',
        text: 'Formatando documento oficial da Nevixa...',
        allowOutsideClick: false,
        didOpen: () => {
            Swal.showLoading();
        },
        background: '#1e293b',
        color: '#fff'
    });

    try {
        const propCode = q.id ? q.id.replace(/[^a-zA-Z0-9]/g, '').substring(0, 6).toUpperCase() : '------';
        document.getElementById('pdf-prop-numero').innerText = `PROPOSTA COMERCIAL NÚM. ${propCode}`;

        // 1. Dados do cliente
        document.getElementById('pdf-cli-nome').innerText = q.cliente || "Não informado";
        if (document.getElementById('pdf-cli-cnpj')) {
            document.getElementById('pdf-cli-cnpj').innerText = q.cnpj || "-";
        }
        if (document.getElementById('pdf-cli-endereco')) {
            document.getElementById('pdf-cli-endereco').innerText = (q.endereco && q.endereco !== "-") ? q.endereco : "Não informado";
        }
        if (document.getElementById('pdf-cli-contato')) {
            document.getElementById('pdf-cli-contato').innerText = q.contato || q.solicitante || "Não informado";
        }
        if (document.getElementById('pdf-cli-email')) {
            document.getElementById('pdf-cli-email').innerText = (q.email && q.email !== "-") ? q.email : "Não informado";
        }

        // Condicao de pagamento dinamica no PDF
        if (document.getElementById('pdf-cond-pagamento') && q.condicaoPagamento) {
            const condTextos = {
                'vista': '<strong>Condi\u00e7\u00f5es de Pagamento:</strong> Pagamento \u00e0 vista (100%) no ato da aprova\u00e7\u00e3o do or\u00e7amento, ou parcelado no cart\u00e3o de cr\u00e9dito (consultar condi\u00e7\u00f5es e taxas aplic\u00e1veis).',
                'parcelado_50_50': '<strong>Condi\u00e7\u00f5es de Pagamento:</strong> 50% do valor total no ato da aprova\u00e7\u00e3o do or\u00e7amento e os 50% restantes mediante a conclus\u00e3o e entrega do servi\u00e7o.'
            };
            document.getElementById('pdf-cond-pagamento').innerHTML = condTextos[q.condicaoPagamento] || condTextos['vista'];
        }

        // Datas
        let dataStr = "--/--/----";
        let validadeStr = "--/--/----";
        if (q.data) {
            const partes = q.data.split('-');
            let dtObj;
            if (partes.length === 3) {
                dataStr = `${partes[2]}/${partes[1]}/${partes[0]}`;
                dtObj = new Date(parseInt(partes[0]), parseInt(partes[1]) - 1, parseInt(partes[2]));
            } else {
                dtObj = new Date(q.data);
                dataStr = dtObj.toLocaleDateString('pt-BR');
            }
            if (!isNaN(dtObj.getTime())) {
                const dtValidade = new Date(dtObj);
                dtValidade.setDate(dtValidade.getDate() + 15);
                validadeStr = dtValidade.toLocaleDateString('pt-BR');
            }
        }
        document.getElementById('pdf-prop-data').innerText = dataStr;
        document.getElementById('pdf-prop-validade').innerText = validadeStr;
        document.getElementById('pdf-prop-equip').innerText = q.equipamento || "Avulso / Nenhum";
        const elPdfAssinaturaResp = document.getElementById('pdf-assinatura-responsavel');
        if (elPdfAssinaturaResp) {
            elPdfAssinaturaResp.innerText = q.assinaturaResponsavel || "Maciel Monteiro do Vale";
        }
        document.getElementById('pdf-assinatura-cliente').innerText = q.cliente || "Cliente";

        // Observações
        const elObs = document.getElementById('pdf-prop-obs');
        if (elObs) {
            elObs.innerText = (q.observacoes && q.observacoes.trim() !== "") ? q.observacoes : "Orçamento Expresso gerado via sistema.";
        }

        // Ribbon de Status Aprovado
        const ribbon = document.getElementById('pdf-status-ribbon');
        if (ribbon) {
            if (q.status === 'Aprovado') {
                ribbon.style.display = 'block';
                ribbon.style.background = '#10b981';
                ribbon.innerText = 'APROVADO';
            } else if (q.status === 'Recusado') {
                ribbon.style.display = 'block';
                ribbon.style.background = '#ef4444';
                ribbon.innerText = 'RECUSADO';
            } else {
                ribbon.style.display = 'none';
            }
        }

        // 2. Tabela de Itens (idêntico a proposta.html)
        const tbody = document.getElementById('pdf-items-tbody');
        tbody.innerHTML = "";
        let temItem = false;
        let sumTotal = 0;

        const formatCurrency = (val) => Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

        if (q.items && Array.isArray(q.items) && q.items.length > 0) {
            q.items.forEach(item => {
                temItem = true;
                const totalItem = parseFloat(item.total) || (parseFloat(item.qtd || 1) * parseFloat(item.unit || 0));
                sumTotal += totalItem;
                tbody.innerHTML += `
                    <tr>
                        <td style="text-align: center; border: 1px solid #e5e7eb; padding: 8px 10px;">${item.qtd || 1}</td>
                        <td style="text-align: left; border: 1px solid #e5e7eb; padding: 8px 10px;">${item.desc || ''}</td>
                        <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(item.unit)}</td>
                        <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(totalItem)}</td>
                    </tr>
                `;
            });
        } else {
            // Fallback para propostas antigas
            if (q.valorPecas > 0) {
                temItem = true;
                sumTotal += Number(q.valorPecas);
                tbody.innerHTML += `
                    <tr>
                        <td style="text-align: center; border: 1px solid #e5e7eb; padding: 8px 10px;">1</td>
                        <td style="text-align: left; border: 1px solid #e5e7eb; padding: 8px 10px;">Fornecimento de Peças / Materiais</td>
                        <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(q.valorPecas)}</td>
                        <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(q.valorPecas)}</td>
                    </tr>
                `;
            }
            if (q.valorServicos > 0) {
                temItem = true;
                sumTotal += Number(q.valorServicos);
                tbody.innerHTML += `
                    <tr>
                        <td style="text-align: center; border: 1px solid #e5e7eb; padding: 8px 10px;">1</td>
                        <td style="text-align: left; border: 1px solid #e5e7eb; padding: 8px 10px;">${q.peca && q.peca !== 'Diversos' ? q.peca : "Mão de Obra / Serviços de manutenção de equipamentos médicos e diagnóstico por imagem"}</td>
                        <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(q.valorServicos)}</td>
                        <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(q.valorServicos)}</td>
                    </tr>
                `;
            }
        }

        if (!temItem) {
            const vTotal = Number(q.valorTotal || q.valor || 0);
            sumTotal = vTotal;
            tbody.innerHTML += `
                <tr>
                    <td style="text-align: center; border: 1px solid #e5e7eb; padding: 8px 10px;">1</td>
                    <td style="text-align: left; border: 1px solid #e5e7eb; padding: 8px 10px;">${q.peca || q.equipamento || "Serviços Gerais / Orçamento Base"}</td>
                    <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(vTotal)}</td>
                    <td style="text-align: right; border: 1px solid #e5e7eb; padding: 8px 10px;">${formatCurrency(vTotal)}</td>
                </tr>
            `;
        }

        const totalFinal = Number(q.valorTotal || sumTotal || 0);
        document.getElementById('pdf-prop-total').innerText = formatCurrency(totalFinal);

        // Logo
        const imgLogo = document.getElementById('pdf-img-logo');
        if (imgLogo) {
            try {
                if (typeof LOGO_BASE64 !== 'undefined') {
                    imgLogo.src = LOGO_BASE64;
                } else {
                    imgLogo.src = 'logo-oficial-nevixa-v3.png';
                }
            } catch (e) {
                imgLogo.src = 'logo-oficial-nevixa-v3.png';
            }
        }

        const element = document.getElementById('pdf-template');
        const currentScrollX = window.scrollX;
        const currentScrollY = window.scrollY;
        window.scrollTo(0, 0);

        const originalDisplay = element.style.display;
        element.style.display = 'block';

        const safeCliente = (q.cliente || 'Cliente').replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚãõÃÕâêîôûÂÊÎÔÛçÇ_-]/g, '_');
        const opt = {
            margin:       0,
            filename:     `Proposta_Comercial_${safeCliente}_${propCode}.pdf`,
            image:        { type: 'jpeg', quality: 0.98 },
            pagebreak:    { mode: ['css', 'legacy'], avoid: ['.pdf-keep-together', '.pdf-signature-area', '.pdf-header', '.section-title'] },
            html2canvas:  { scale: 2, useCORS: true, letterRendering: true, logging: false },
            jsPDF:        { unit: 'in', format: 'a4', orientation: 'portrait' }
        };

        setTimeout(() => {
            html2pdf().set(opt).from(element).save().then(() => {
                element.style.display = originalDisplay;
                window.scrollTo(currentScrollX, currentScrollY);
                Swal.close();
                Swal.fire({
                    title: 'PDF Baixado!',
                    text: `A proposta de ${q.cliente} foi gerada com sucesso no mesmo layout do link.`,
                    icon: 'success',
                    timer: 2200,
                    showConfirmButton: false,
                    background: '#1e293b',
                    color: '#fff'
                });
            }).catch(err => {
                console.error("Erro ao gerar PDF:", err);
                element.style.display = originalDisplay;
                window.scrollTo(currentScrollX, currentScrollY);
                Swal.close();
                Swal.fire({
                    title: 'Erro',
                    text: 'Falha ao processar o PDF. Tente novamente.',
                    icon: 'error',
                    background: '#1e293b',
                    color: '#fff'
                });
            });
        }, 300);

    } catch (err) {
        console.error("Erro geral na geração do PDF:", err);
        Swal.close();
        Swal.fire({
            title: 'Erro',
            text: 'Erro ao formatar PDF: ' + err.message,
            icon: 'error',
            background: '#1e293b',
            color: '#fff'
        });
    }
};

// ==========================================================================
// ETIQUETAS INTELIGENTES (QR CODE)
// ==========================================================================

let equipamentoAtualEtiqueta = null;

function abrirModalEtiqueta(eqId) {
    equipamentoAtualEtiqueta = state.equipments.find(e => e.id === eqId);
    if (!equipamentoAtualEtiqueta) return;
    
    document.getElementById("modal-etiqueta").classList.add("active");
    atualizarPreviewEtiqueta();
}

function fecharModalEtiqueta() {
    document.getElementById("modal-etiqueta").classList.remove("active");
    equipamentoAtualEtiqueta = null;
}

// Soma meses a uma data AAAA-MM-DD sem erro de fuso; 31/08 + 6 meses = 28/02
function somarMeses(dataISO, meses) {
    const [ano, mes, dia] = String(dataISO).slice(0, 10).split("-").map(Number);
    const alvo = new Date(Date.UTC(ano, mes - 1 + Number(meses), 1));
    const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(dia, ultimoDia));
    return alvo.toISOString().slice(0, 10);
}

function atualizarPreviewEtiqueta() {
    if (!equipamentoAtualEtiqueta) return;
    
    const eq = equipamentoAtualEtiqueta;
    const tipo = document.getElementById("select-etiqueta-tipo").value;
    const card = document.getElementById("etiqueta-preview");
    const title = document.getElementById("et-title");
    
    // Atualizar Classes de Cor e Título
    card.className = `etiqueta-card tipo-${tipo}`;
    
    if (tipo === "preventiva") title.innerText = "PREVENTIVA";
    else if (tipo === "corretiva") title.innerText = "CORRETIVA";
    else if (tipo === "calibracao") title.innerText = "CALIBRAÇÃO";
    else if (tipo === "seguranca") title.innerText = "TESTES DE SEGURANÇA";
    
    // Calcular Datas
    const dataExecucao = eq.ultimaPreventiva;
    let dataProximaHTML = "-";
    
    if (dataExecucao) {
        document.getElementById("et-execucao").innerText = formatDate(dataExecucao);
        
        if (tipo === "preventiva" || tipo === "calibracao" || tipo === "seguranca") {
            // Preventiva segue a periodicidade do equipamento, igual à página do QR Code
            const mesesCiclo = tipo === "preventiva" ? (eq.periodicidade || 3) : 12;
            document.getElementById("et-proxima").innerText = formatDate(somarMeses(dataExecucao, mesesCiclo));
        } else {
            // Corretiva não tem próxima
            document.getElementById("et-proxima").innerText = "-";
        }
    } else {
        document.getElementById("et-execucao").innerText = "-";
        document.getElementById("et-proxima").innerText = "-";
    }
    
    document.getElementById("et-tag").innerText = eq.tag || "-";
    document.getElementById("et-equipamento").innerText = eq.nome || "-";
    document.getElementById("et-serie").innerText = eq.serial || "-";
    
    // Gerar QR Code Dinâmico apontando para o site atual com parametro
    const baseUrl = window.location.origin + window.location.pathname;
    const publicUrl = `${baseUrl}?public_equip=${eq.id}&tipo=${tipo}`;
    
    const qrCodeImg = document.getElementById("et-qrcode");
    qrCodeImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(publicUrl)}`;
}

function imprimirEtiqueta() {
    document.body.classList.add("print-mode-etiqueta");
    window.print();
    setTimeout(() => {
        document.body.classList.remove("print-mode-etiqueta");
    }, 500);
}

// ==========================================================================
// TELA PÚBLICA DE VALIDAÇÃO (QR CODE)
// ==========================================================================

async function initPublicView(equipId) {
    try {
        // Esconder container principal do app e mostrar view pública
        document.querySelector(".app-container").style.display = "none";
        const loginOverlay = document.getElementById("login-overlay");
        if (loginOverlay) loginOverlay.style.display = "none";
        
        document.getElementById("public-view-container").style.display = "block";
        document.body.style.backgroundColor = "#f1f5f9";
        
        // Buscar equipamento no banco (dados_sistema)
        // Consulta pública: devolve apenas os campos da etiqueta
        const { data: eq, error } = await supabaseClient.rpc('equipamento_publico', { p_id: equipId });
            
        if (error || !eq) {
            document.querySelector(".public-validation-card").innerHTML = `
                <div class="text-center p-4">
                    <i class="fa-solid fa-triangle-exclamation text-warning mb-3" style="font-size: 3rem;"></i>
                    <h4>Equipamento Não Encontrado</h4>
                    <p class="text-muted">A etiqueta escaneada é inválida ou o equipamento foi removido do sistema.</p>
                </div>
            `;
            return;
        }
        
        const urlParams = new URLSearchParams(window.location.search);
        const tipoUrl = urlParams.get('tipo') || 'preventiva';
        
        let headerTitle = "Equipamento Seguro";
        let colorClass = "text-success";
        
        if (tipoUrl === "preventiva") {
            headerTitle = "Manutenção Preventiva";
            colorClass = "text-primary";
        } else if (tipoUrl === "corretiva") {
            headerTitle = "Manutenção Corretiva";
            colorClass = "text-warning";
        } else if (tipoUrl === "calibracao") {
            headerTitle = "Calibração Válida";
            colorClass = "text-success";
        } else if (tipoUrl === "seguranca") {
            headerTitle = "Teste de Segurança";
            colorClass = "text-secondary";
        }

        const headerH3 = document.querySelector(".public-validation-card h3");
        if(headerH3) {
            headerH3.className = `mt-3 ${colorClass}`;
            headerH3.innerText = headerTitle;
        }
        const iconElement = document.querySelector(".public-validation-card i.fa-circle-check");
        if(iconElement) {
            iconElement.className = `fa-solid fa-circle-check ${colorClass}`;
        }
        
        document.getElementById("pub-eq-nome").innerText = eq.nome;
        document.getElementById("pub-eq-tag").innerText = eq.tag || "-";
        document.getElementById("pub-eq-serial").innerText = eq.serial || "-";
        
        const dataExecucao = eq.ultimaPreventiva;
        if (dataExecucao) {
            document.getElementById("pub-eq-ultima").innerText = formatDate(dataExecucao);
            
            document.getElementById("pub-eq-proxima").innerText = formatDate(somarMeses(dataExecucao, eq.periodicidade || 3));
        } else {
            document.getElementById("pub-eq-ultima").innerText = "-";
            document.getElementById("pub-eq-proxima").innerText = "-";
        }
        
    } catch (err) {
        console.error("Erro na view publica:", err);
    }
}

// ==========================================================================
// MÓDULO: PRECIFICAÇÃO INTELIGENTE
// ==========================================================================

function atualizarLabelCustoBase() {
    const tipo = document.getElementById("calc-tipo").value;
    const label = document.getElementById("label-custo-base");
    if (tipo === "produto") {
        label.innerText = "Valor de Compra da Peça (R$)";
    } else {
        label.innerText = "Valor Total da Mão de Obra / Custo Técnico (R$)";
    }
    calcularPrecificacao();
}

function parseMoedaCalc(str) {
    if (!str) return 0;
    // Remove tudo que não for dígito ou vírgula, e troca vírgula por ponto
    const numeroStr = str.replace(/[^\d,]/g, '').replace(',', '.');
    return parseFloat(numeroStr) || 0;
}

function calcularPrecificacao() {
    // Pegar Valores
    const custoBase = parseMoedaCalc(document.getElementById("calc-custo-base").value);
    const terceiros = parseMoedaCalc(document.getElementById("calc-terceiros").value);
    const combustivel = parseMoedaCalc(document.getElementById("calc-combustivel").value);
    const passagem = parseMoedaCalc(document.getElementById("calc-passagem").value);
    const hospedagem = parseMoedaCalc(document.getElementById("calc-hospedagem").value);
    const frete = parseMoedaCalc(document.getElementById("calc-frete").value);
    
    let impostoPerc = parseFloat(document.getElementById("calc-imposto").value) || 0;
    let markupPerc = parseFloat(document.getElementById("calc-markup").value) || 0;
    let reservaPerc = parseFloat(document.getElementById("calc-reserva").value) || 0;

    // Calcular Custo Total
    const custoTotal = custoBase + terceiros + combustivel + passagem + hospedagem + frete;

    // Calcular Preço Sugerido (Fórmula de Markup divisor para incluir imposto na margem real)
    // Preco = CustoTotal / (1 - (Imposto% + Markup%) / 100) -- *Nota: Pode dar erro se Imposto+Markup >= 100
    // Fórmula clássica simplificada: PreçoBase = CustoTotal * (1 + Markup%). PreçoFinal = PreçoBase / (1 - Imposto%)
    
    // Usando fórmula segura B2B: Markup sobre o Custo, e depois acréscimo do Imposto (Gross-up)
    const precoBase = custoTotal * (1 + (markupPerc / 100));
    
    // Se o imposto for 100% quebra a conta, colocar limite
    if (impostoPerc >= 100) impostoPerc = 99;
    
    const precoSugerido = precoBase / (1 - (impostoPerc / 100));

    // Cálculos Derivados
    const valorImposto = precoSugerido * (impostoPerc / 100);
    const lucroLiquido = precoSugerido - custoTotal - valorImposto;

    const valorReserva = lucroLiquido * (reservaPerc / 100);
    const lucroSocios = lucroLiquido - valorReserva;

    // Atualizar UI
    document.getElementById("res-custo-total").innerText = formatCurrency(custoTotal);
    document.getElementById("res-preco-sugerido").innerText = formatCurrency(precoSugerido);
    document.getElementById("res-valor-imposto").innerText = formatCurrency(valorImposto);
    document.getElementById("res-custo-resumo").innerText = formatCurrency(custoTotal);
    document.getElementById("res-lucro-liquido").innerText = formatCurrency(lucroLiquido);
    document.getElementById("res-reserva-empresa").innerText = formatCurrency(valorReserva);
    document.getElementById("res-lucro-socios").innerText = formatCurrency(lucroSocios);
    
    // Gerar Resumo do Sócio
    const containerResumo = document.getElementById("resumo-socio-container");
    const textoResumo = document.getElementById("res-texto-socio");
    
    if (precoSugerido > 0) {
        const tipoOrcamento = document.getElementById("calc-tipo").value;
        const isProduto = tipoOrcamento === 'produto';
        const totalTerceiros = terceiros + combustivel + passagem + hospedagem + frete;
        
        if (isProduto) {
            const caixaEmpresa = valorReserva + custoBase;
            textoResumo.innerHTML = `Fechando esta venda por <strong>${formatCurrency(precoSugerido)}</strong>, a empresa pagará <strong>${formatCurrency(totalTerceiros)}</strong> de despesas operacionais e <strong>${formatCurrency(valorImposto)}</strong> de imposto.<br><br>
            O Caixa da empresa reterá <strong>${formatCurrency(caixaEmpresa)}</strong> (Reposição da Peça + Fundo de Reserva). E vocês (Sócios) sacarão juntos apenas o Lucro Livre de <strong>${formatCurrency(lucroSocios)}</strong>.`;
        } else {
            const totalSocios = custoBase + lucroSocios;
            textoResumo.innerHTML = `Fechando este serviço por <strong>${formatCurrency(precoSugerido)}</strong>, a empresa pagará <strong>${formatCurrency(totalTerceiros)}</strong> de despesas (terceirizados e logística) e <strong>${formatCurrency(valorImposto)}</strong> de imposto.<br><br>
            O Caixa da empresa guardará <strong>${formatCurrency(valorReserva)}</strong> como fundo de reserva. E vocês (Sócios) sacarão juntos <strong>${formatCurrency(totalSocios)}</strong> limpos (Mão de Obra Técnica + Lucro).`;
        }
        containerResumo.style.display = "block";
    } else {
        containerResumo.style.display = "none";
    }
}

function limparCalculadora() {
    document.getElementById("calc-custo-base").value = "";
    document.getElementById("calc-combustivel").value = "";
    document.getElementById("calc-passagem").value = "";
    document.getElementById("calc-hospedagem").value = "";
    document.getElementById("calc-frete").value = "";
    document.getElementById("calc-imposto").value = "5";
    document.getElementById("calc-markup").value = "80";
    document.getElementById("calc-reserva").value = "20";
    document.getElementById("calc-terceiros").value = "";
    document.getElementById("resumo-socio-container").style.display = "none";
    atualizarLabelCustoBase(); // reseta cálculos e label
}

function setupSignatureImageImport(inputId, canvasId) {
    const inputEl = document.getElementById(inputId);
    if (!inputEl) return;
    
    // Remove listeners antigos
    const newEl = inputEl.cloneNode(true);
    inputEl.parentNode.replaceChild(newEl, inputEl);
    
    newEl.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = function(event) {
                const img = new Image();
                img.onload = function() {
                    const canvas = document.getElementById(canvasId);
                    if (!canvas) return;
                    const ctx = canvas.getContext("2d");
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    
                    // Desenhar imagem redimensionada proporcionalmente no centro
                    const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
                    const drawW = img.width * scale;
                    const drawH = img.height * scale;
                    const x = (canvas.width / 2) - (drawW / 2);
                    const y = (canvas.height / 2) - (drawH / 2);
                    ctx.drawImage(img, x, y, drawW, drawH);
                    
                    // Processar a imagem
                    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    const data = imageData.data;
                    
                    let minB = 255, maxB = 0;
                    for (let i = 0; i < data.length; i += 4) {
                        if (data[i+3] === 0) continue;
                        const b = data[i]*0.299 + data[i+1]*0.587 + data[i+2]*0.114;
                        if (b < minB) minB = b;
                        if (b > maxB) maxB = b;
                    }
                    
                    let threshold = minB + ((maxB - minB) * 0.6);
                    if (maxB - minB < 30) threshold = 130;
                    
                    for (let i = 0; i < data.length; i += 4) {
                        if (data[i+3] === 0) continue;
                        const brightness = (data[i] * 0.299 + data[i+1] * 0.587 + data[i+2] * 0.114);
                        if (brightness > threshold) {
                            data[i+3] = 0;
                        } else {
                            let alpha = 255;
                            if (maxB - minB >= 30) {
                                alpha = 255 - Math.pow((brightness - minB) / (threshold - minB), 2) * 255;
                            }
                            data[i] = 10;
                            data[i+1] = 20;
                            data[i+2] = 60;
                            data[i+3] = alpha > 255 ? 255 : (alpha < 0 ? 0 : alpha);
                        }
                    }
                    ctx.putImageData(imageData, 0, 0);
                    e.target.value = "";
                };
                img.src = event.target.result;
            };
            reader.readAsDataURL(file);
        }
    });
}


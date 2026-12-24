// Guarda as telas do ERP no celular para abrir sem internet. Só é ligado dentro do aplicativo Android (aplicativo.js).
// Não guarda dados do banco: esses ficam no aplicativo.js, separados por usuário.
const CAIXA = "nevixa-telas-1";
const BIBLIOTECAS = ["cdn.jsdelivr.net", "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"];
const BANCO = /^\/(auth|rest|storage|realtime|functions)\//;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// Tela do ERP: sempre a versão mais nova; a guardada só entra sem sinal ou com sinal muito fraco
async function redePrimeiro(req, chave) {
    const caixa = await caches.open(CAIXA);
    const guardada = await caixa.match(chave) || await caixa.match(chave, { ignoreSearch: true });
    const rede = fetch(req).then(async r => {
        if (r.ok) await caixa.put(chave, r.clone());
        return r;
    });
    if (!guardada) return rede;
    return Promise.race([
        rede.then(r => r.ok ? r : guardada, () => guardada),
        new Promise(ok => setTimeout(() => ok(guardada), 5000))
    ]);
}

async function guardadaPrimeiro(req) {
    const caixa = await caches.open(CAIXA);
    const guardada = await caixa.match(req, { ignoreVary: true });
    const rede = fetch(req).then(async r => {
        if (r.ok || r.type === "opaque") await caixa.put(req, r.clone());
        return r;
    });
    if (!guardada) return rede;
    rede.catch(() => {});
    return guardada;
}

self.addEventListener("fetch", e => {
    if (e.request.method !== "GET") return;
    const u = new URL(e.request.url);
    if (u.origin === location.origin) {
        if (BANCO.test(u.pathname)) return;
        if (e.request.mode === "navigate") {
            if (u.pathname === "/" || u.pathname === "/index.html") e.respondWith(redePrimeiro(e.request, "/"));
        } else e.respondWith(redePrimeiro(e.request, u.pathname + u.search));
    } else if (BIBLIOTECAS.includes(u.hostname)) e.respondWith(guardadaPrimeiro(e.request));
});

// Na primeira abertura as telas carregam antes de este arquivo existir: a página manda a lista do que guardar
self.addEventListener("message", e => {
    if (!e.data || !Array.isArray(e.data.guardar)) return;
    e.waitUntil(caches.open(CAIXA).then(caixa => Promise.all(e.data.guardar.map(async url => {
        const u = new URL(url), chave = u.origin === location.origin ? u.pathname + u.search : url;
        if (await caixa.match(chave, { ignoreVary: true })) return;
        const r = await fetch(url).catch(() => null);
        if (r && r.ok) await caixa.put(chave, r);
    }))));
});

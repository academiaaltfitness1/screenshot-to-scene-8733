// ALT principal, ALT Professor e ALT Aluno têm service worker, escopo e
// cache separados (?app=principal|professor|aluno). Um aplicativo nunca
// serve a tela guardada do outro.
//
// Abertura nunca espera a rede para sempre: em 2026-12-19 o ALT Aluno
// ficou preso na tela preta do tubarão (abertura do Android, antes de a
// página desenhar) porque a navegação era "rede primeiro" sem limite de
// tempo — numa rede lenta a resposta nunca chegava e nada pintava na
// tela. Agora a navegação espera a rede só um instante; se demorar, abre
// a cópia guardada deste aplicativo e atualiza por trás. Arquivo com
// nome versionado (/assets/) vem da cópia guardada na hora.
const APP = new URL(self.location.href).searchParams.get("app") || "principal";
const VERSION = "v90";
const CACHE = `alt-${APP}-${VERSION}`;
const SHELL = APP === "principal" ? "/" : `/${APP}`;
const NAV_NETWORK_WAIT_MS = 1800;

function appFromPathname(pathname) {
  if (pathname === "/aluno" || pathname.startsWith("/aluno/")) return "aluno";
  if (pathname === "/professor" || pathname.startsWith("/professor/")) return "professor";
  return "principal";
}

function offlinePage() {
  return new Response(
    "<!doctype html><html lang=\"pt-BR\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>ALT FITNESS</title></head>" +
      "<body style=\"margin:0;background:#000;color:#fff;font-family:sans-serif;" +
      "display:flex;min-height:100vh;flex-direction:column;align-items:center;" +
      "justify-content:center;gap:16px;text-align:center;padding:24px\">" +
      "<h1 style=\"margin:0\">ALT <span style=\"color:#facc15\">FITNESS</span></h1>" +
      "<p style=\"margin:0;color:#d4d4d8\">A conexão está lenta. Toque para tentar de novo.</p>" +
      "<button onclick=\"location.reload()\" style=\"background:#facc15;color:#000;border:0;" +
      "border-radius:8px;padding:12px 20px;font-weight:900;font-size:16px\">Tentar novamente</button>" +
      "</body></html>",
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}


// Arquivo de programa/estilo NUNCA pode ser HTML: quando o servidor
// responde a pagina no lugar de um pedaco antigo que nao existe mais,
// guardar/servir esse HTML como script derruba a abertura em
// "Esta pagina nao carregou" no celular e na recepcao, e a copia
// envenenada era migrada para a versao nova. Aqui ela e descartada.
function isHtml(res) {
  return (res.headers.get("content-type") || "").includes("text/html");
}
function isCodeRequest(request, url) {
  return ["script", "style", "worker"].includes(request.destination)
    || /\.(?:js|css|webmanifest)$/.test(url.pathname);
}
function usableStatic(request, url, res) {
  if (!res || !res.ok) return false;
  if (isCodeRequest(request, url) && isHtml(res)) return false;
  return true;
}

self.addEventListener("install", (e) => {
  // Sem skipWaiting: publicar nao pode assumir no meio do uso, travar o
  // programa da academia nem pausar a musica. A versao nova fica
  // esperando e assume na proxima abertura, depois de fechar as janelas
  // deste aplicativo. A pagina mostra so um aviso discreto.
  e.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.add(SHELL))
      .catch(() => undefined),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    // Traz a cópia guardada da versão anterior deste aplicativo para a
    // nova antes de apagar a velha: a primeira abertura depois de
    // atualizar não pode depender de baixar tudo de novo na rede lenta.
    const cache = await caches.open(CACHE);
    const keys = await caches.keys();
    for (const key of keys) {
      if (!key.startsWith(`alt-${APP}-`) || key === CACHE) continue;
      try {
        const old = await caches.open(key);
        for (const req of await old.keys()) {
          const reqUrl = new URL(req.url);
          // Tela (HTML) da versao anterior nao migra: ela aponta para
          // pedacos antigos que podem nao existir mais no servidor.
          if (reqUrl.pathname === SHELL || reqUrl.pathname === "/") continue;
          if (!(await cache.match(req))) {
            const res = await old.match(req);
            if (res && usableStatic(req, reqUrl, res)) await cache.put(req, res);
          }
        }
      } catch { /* segue sem migrar esta cópia */ }
    }
    await Promise.all(keys
      .filter((k) => k.startsWith("alt-fitness-") || (k.startsWith(`alt-${APP}-`) && k !== CACHE))
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const request = e.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js") return;

  const owner = appFromPathname(url.pathname);
  const isStatic = ["script", "style", "image", "font", "worker"].includes(request.destination)
    || url.pathname.startsWith("/assets/")
    || /\.(?:js|css|png|jpg|jpeg|webp|svg|ico|woff2?|webmanifest)$/.test(url.pathname);

  if (request.mode === "navigate" && owner !== APP) return;
  if (!isStatic && request.mode !== "navigate") return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);

    if (request.mode === "navigate") {
      const cachedRaw = (await cache.match(request)) || (await cache.match(SHELL));
      const cached = cachedRaw && isHtml(cachedRaw) ? cachedRaw : null;
      const network = fetch(request).then(async (res) => {
        if (res.ok && isHtml(res)) {
          const copy = res.clone();
          await cache.put(request, copy.clone()).catch(() => undefined);
          await cache.put(SHELL, copy).catch(() => undefined);
        }
        return res;
      });
      e.waitUntil(network.catch(() => undefined));
      if (!cached) {
        try {
          const res = await network;
          return res.ok ? res : offlinePage();
        } catch {
          return offlinePage();
        }
      }
      const fast = await Promise.race([
        network.catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), NAV_NETWORK_WAIT_MS)),
      ]);
      return fast && fast.ok && isHtml(fast) ? fast : cached;
    }

    const hitRaw = await cache.match(request);
    const hit = usableStatic(request, url, hitRaw) ? hitRaw : null;
    if (hitRaw && !hit) void cache.delete(request).catch(() => undefined);
    const network = fetch(request).then((res) => {
      if (usableStatic(request, url, res) && res.type === "basic") void cache.put(request, res.clone()).catch(() => undefined);
      if (!usableStatic(request, url, res) && url.pathname.startsWith("/assets/")) return new Response("", { status: 504 });
      return res;
    });
    if (hit) {
      e.waitUntil(network.catch(() => undefined));
      return hit;
    }
    try {
      return await network;
    } catch {
      return new Response("", { status: 504 });
    }
  })());
});

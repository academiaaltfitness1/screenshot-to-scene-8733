// ALT principal, ALT Professor e ALT Aluno têm service worker, escopo e
// cache separados (?app=principal|professor|aluno). Um aplicativo nunca
// serve a tela nem os arquivos guardados do outro: o service worker do
// principal tem escopo "/" e, sem a checagem do cliente abaixo, ele
// interceptava também os arquivos do ALT Aluno e servia pedaço antigo da
// cópia dele, prendendo o aluno na tela "Esta página não carregou" mesmo
// depois de limpar o cache do aluno.
const APP = new URL(self.location.href).searchParams.get("app") || "principal";
const VERSION = "v12";
const CACHE = `alt-${APP}-${VERSION}`;
const SHELL = APP === "principal" ? "/" : `/${APP}`;

function appFromPathname(pathname) {
  if (pathname === "/aluno" || pathname.startsWith("/aluno/")) return "aluno";
  if (pathname === "/professor" || pathname.startsWith("/professor/")) return "professor";
  return "principal";
}

/** Aplicativo dono da página que fez o pedido (não do arquivo pedido). */
async function clientApp(e) {
  const id = e.clientId || e.resultingClientId;
  if (!id) return null;
  try {
    const client = await self.clients.get(id);
    return client ? appFromPathname(new URL(client.url).pathname) : null;
  } catch {
    return null;
  }
}

self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        // Apaga o cache compartilhado antigo e versões velhas deste
        // aplicativo, sem tocar no cache atual dos outros dois.
        .filter((k) => k.startsWith("alt-fitness-") || (k.startsWith(`alt-${APP}-`) && k !== CACHE))
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const request = e.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Supabase/API: rede, sem cache
  if (url.pathname === "/sw.js") return;

  const owner = appFromPathname(url.pathname);
  const isStatic = ["script", "style", "image", "font", "worker"].includes(request.destination)
    || url.pathname.startsWith("/assets/")
    || /\.(?:js|css|png|jpg|jpeg|webp|svg|ico|woff2?|webmanifest)$/.test(url.pathname);

  // Navegação de outro aplicativo não passa pelo cache deste.
  if (request.mode === "navigate" && owner !== APP) return;
  // Chamadas do próprio sistema (server functions etc.) nunca vão ao cache.
  if (!isStatic && request.mode !== "navigate") return;

  e.respondWith((async () => {
    // Página de outro aplicativo: rede direta, nunca a cópia guardada
    // deste. Era isso que misturava principal e aluno no mesmo aparelho.
    const pageApp = await clientApp(e);
    if (pageApp && pageApp !== APP) return fetch(request);

    if (request.mode === "navigate") {
      try {
        const res = await fetch(request);
        if (!res.ok) {
          // Servidor devolveu erro: a cópia guardada abre melhor que a
          // tela de erro presa no "Tentar novamente".
          const cache = await caches.open(CACHE);
          return (await cache.match(request)) || (await cache.match(SHELL)) || res;
        }
        const copy = res.clone();
        caches.open(CACHE).then(async (c) => {
          await c.put(request, copy.clone());
          await c.put(SHELL, copy);
        }).catch(() => undefined);
        return res;
      } catch {
        const cache = await caches.open(CACHE);
        return (await cache.match(request)) || (await cache.match(SHELL))
          || new Response("Sem conexão. Abra o aplicativo com internet uma vez.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
    }

    // Arquivos com nome versionado (/assets/): cache primeiro e atualização
    // por trás. Ícone/manifest: rede primeiro para a identidade nova chegar.
    // Se faltar na rede e no cache, devolve erro — nunca HTML no lugar de
    // script/estilo, que era o que derrubava a abertura em "Tentar novamente".
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request);
    const network = fetch(request).then((res) => {
      if (res.ok && res.type === "basic") void cache.put(request, res.clone()).catch(() => undefined);
      // Arquivo da versão anterior que não existe mais: erro limpo para
      // o aplicativo recarregar na versão nova, nunca HTML de erro no
      // lugar de script/estilo.
      if (!res.ok && url.pathname.startsWith("/assets/")) return new Response("", { status: 504 });
      return res;
    });
    if (hit && url.pathname.startsWith("/assets/")) {
      void network.catch(() => undefined);
      return hit;
    }
    try {
      return await network;
    } catch {
      return hit || new Response("", { status: 504 });
    }
  })());
});

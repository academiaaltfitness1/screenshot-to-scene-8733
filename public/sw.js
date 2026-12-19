const CACHE = "alt-fitness-v6";
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  // Apaga caches de versões antigas: aplicativo instalado no celular não
  // pode continuar rodando código velho depois de publicar.
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => undefined);
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match("/aluno")).then((hit) => hit || caches.match("/"))),
  );
});

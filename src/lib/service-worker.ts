import { appServiceWorker, type AppId } from "@/lib/app-identity";

const registered = new Set<AppId>();

/**
 * Registra o service worker só deste aplicativo (escopo e cache próprios)
 * e procura versão nova ao abrir/voltar. Recarrega uma vez quando a versão
 * nova — ou o escopo certo, saindo do service worker compartilhado antigo —
 * assume o controle.
 */
export function registerAppServiceWorker(app: AppId): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || registered.has(app)) return;
  registered.add(app);
  const { script, scope } = appServiceWorker(app);
  const hadController = !!navigator.serviceWorker.controller;
  const guardKey = `alt-sw-reload-${app}`;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    try {
      const last = Number(sessionStorage.getItem(guardKey) ?? 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem(guardKey, String(Date.now()));
    } catch { /* sem armazenamento: recarrega uma vez nesta abertura */ }
    reloading = true;
    window.location.reload();
  });
  void navigator.serviceWorker.register(script, { scope, updateViaCache: "none" }).then((registration) => {
    const check = () => { void registration.update().catch(() => undefined); };
    check();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
  }).catch(() => undefined);
}

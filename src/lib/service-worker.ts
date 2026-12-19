import { appServiceWorker, type AppId } from "@/lib/app-identity";

const registered = new Set<AppId>();

/** Quantas recuperações automáticas a tela de erro tenta numa abertura. */
export const MAX_AUTO_RECOVER = 2;

export function shouldAutoRecover(attempts: number): boolean {
  return attempts < MAX_AUTO_RECOVER;
}

function controllerApp(): AppId | null {
  try {
    const script = navigator.serviceWorker.controller?.scriptURL;
    if (!script) return null;
    const app = new URL(script).searchParams.get("app");
    return app === "principal" || app === "professor" || app === "aluno" ? app : null;
  } catch {
    return null;
  }
}

function reloadOnceGuarded(key: string): void {
  try {
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch { /* sem armazenamento: recarrega uma vez nesta abertura */ }
  window.location.reload();
}

/**
 * Recuperação de verdade do aplicativo instalado, sem baixar nada de novo:
 * apaga TODAS as cópias guardadas do ALT neste aparelho (principal,
 * professor e aluno — a cópia do principal também servia arquivo velho
 * para o aluno), desregistra os service workers e recarrega limpo da
 * rede com endereço novo. Sessão de login não é apagada: cada aplicativo
 * continua logado no seu e o service worker certo se registra de novo
 * na abertura.
 */
export async function recoverInstalledApp(app: AppId): Promise<void> {
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith("alt-"))
          .map((k) => caches.delete(k)),
      );
    }
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((r) => r.unregister().catch(() => false)));
    }
    try {
      sessionStorage.removeItem(`alt-sw-reload-${app}`);
      localStorage.removeItem(`alt-error-recover-${app}`);
    } catch { /* sem armazenamento */ }
  } catch { /* recarrega mesmo assim */ }
  const home = app === "principal" ? "/" : `/${app}`;
  window.location.replace(`${home}?atualizado=${Date.now()}`);
}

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
  const wrongController = hadController && controllerApp() !== null && controllerApp() !== app;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    reloadOnceGuarded(`alt-sw-reload-${app}`);
  });
  void navigator.serviceWorker.register(script, { scope, updateViaCache: "none" }).then((registration) => {
    const check = () => { void registration.update().catch(() => undefined); };
    check();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
    // Página do aluno controlada pelo service worker do principal (escopo
    // "/"): registrar o do aluno não troca o controle desta abertura.
    // Quando o certo estiver ativo, recarrega uma vez para ele assumir —
    // sem isso o aluno abria sob a cópia guardada do principal.
    if (wrongController) {
      const takeOver = () => { if (!reloading) { reloading = true; reloadOnceGuarded(`alt-sw-owner-${app}`); } };
      if (registration.active) takeOver();
      else {
        const worker = registration.installing ?? registration.waiting;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "activated") takeOver();
        });
      }
    }
  }).catch(() => undefined);
}

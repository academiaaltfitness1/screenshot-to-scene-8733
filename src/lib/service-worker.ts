import { appServiceWorker, type AppId } from "@/lib/app-identity";

const registered = new Set<AppId>();

/** Quantas recuperações automáticas a tela de erro tenta numa abertura. */
export const MAX_AUTO_RECOVER = 2;

export function shouldAutoRecover(attempts: number): boolean {
  return attempts < MAX_AUTO_RECOVER;
}

/** Versão nova só avisa; nunca recarrega a página em uso (música tocando). */
export function shouldShowUpdateNotice(hasController: boolean, state: string | null | undefined): boolean {
  return hasController && state === "installed";
}

/** Versão da atualização esperando, pelo nome da cópia guardada que ela
 *  criou (alt-principal-v86): é o que distingue uma versão da outra,
 *  porque o endereço do service worker é sempre o mesmo. */
export function updateNoticeVersion(cacheNames: readonly string[], app: AppId): string | null {
  let best: string | null = null;
  let bestNumber = -1;
  for (const name of cacheNames) {
    const match = new RegExp(`^alt-${app}-v(\\d+)$`).exec(name);
    if (match && Number(match[1]) > bestNumber) {
      bestNumber = Number(match[1]);
      best = name;
    }
  }
  return best;
}

/** Fechou no X, não repete para a mesma versão. Versão seguinte avisa. */
export function shouldShowUpdateNoticeForVersion(
  dismissedVersion: string | null,
  version: string | null,
): boolean {
  return !version || dismissedVersion !== version;
}

async function showUpdateNotice(app: AppId): Promise<void> {
  try {
    const id = `alt-update-notice-${app}`;
    if (document.getElementById(id)) return;
    // A conferência de atualização roda ao voltar para a janela e de
    // 30 em 30 minutos: sem guardar o fechamento, o aviso voltava toda
    // hora mesmo depois do X. Guarda a versão fechada neste aparelho.
    let version: string | null = null;
    try {
      version = updateNoticeVersion(await caches.keys(), app);
    } catch { /* sem cópias legíveis: avisa como antes */ }
    let dismissed: string | null = null;
    try { dismissed = localStorage.getItem(`alt-update-notice-dismissed-${app}`); } catch { /* ignore */ }
    if (!shouldShowUpdateNoticeForVersion(dismissed, version)) return;
    if (document.getElementById(id)) return;
    const notice = document.createElement("div");
    notice.id = id;
    notice.setAttribute("role", "status");
    notice.style.cssText = "position:fixed;right:12px;top:12px;z-index:2147483000;max-width:min(340px,calc(100vw - 24px));background:#111827;color:#fff;border:1px solid rgba(250,204,21,.65);border-radius:10px;padding:10px 36px 10px 12px;font:600 13px/1.35 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)";
    notice.textContent = "Atualização pronta. Ela entra na próxima abertura do programa, sem interromper agora.";
    const close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "Fechar aviso de atualização");
    close.textContent = "×";
    close.style.cssText = "position:absolute;right:6px;top:4px;border:0;background:transparent;color:#facc15;font-size:20px;line-height:1;cursor:pointer;padding:4px";
    close.addEventListener("click", () => {
      try {
        if (version) localStorage.setItem(`alt-update-notice-dismissed-${app}`, version);
      } catch { /* ignore */ }
      notice.remove();
    });
    notice.appendChild(close);
    document.body.appendChild(notice);
  } catch { /* aviso é opcional; atualização continua esperando */ }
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
 * e procura versão nova ao abrir/voltar e de tempos em tempos.
 *
 * Publicar NÃO pode travar o programa da academia nem pausar a música:
 * a versão nova fica esperando (sem skipWaiting no sw.js), esta página
 * nunca recarrega sozinha por atualização e só aparece um aviso discreto.
 * Ela assume quando todas as janelas deste aplicativo forem fechadas e
 * o programa for aberto de novo. A única recarga automática mantida é a
 * correção inicial de escopo errado (aluno sob o service worker do
 * principal), que acontece na abertura, antes do uso.
 */
export function registerAppServiceWorker(app: AppId): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || registered.has(app)) return;
  registered.add(app);
  const { script, scope } = appServiceWorker(app);
  const hadController = !!navigator.serviceWorker.controller;
  const wrongController = hadController && controllerApp() !== null && controllerApp() !== app;
  let reloading = false;
  void navigator.serviceWorker.register(script, { scope, updateViaCache: "none" }).then((registration) => {
    const check = () => { void registration.update().catch(() => undefined); };
    const watchWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      if (shouldShowUpdateNotice(hadController, worker.state)) void showUpdateNotice(app);
      worker.addEventListener("statechange", () => {
        if (shouldShowUpdateNotice(hadController, worker.state)) void showUpdateNotice(app);
      });
    };
    if (registration.waiting && hadController) void showUpdateNotice(app);
    registration.addEventListener("updatefound", () => watchWorker(registration.installing));
    check();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
    window.setInterval(check, 30 * 60 * 1000);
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

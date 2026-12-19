import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { supabaseForApp } from "@/lib/supabase-app";
import { appFromPathname } from "@/lib/app-identity";
import { isStaleChunkError } from "@/lib/chunk-error";
import { recoverInstalledApp, registerAppServiceWorker, shouldAutoRecover } from "@/lib/service-worker";
import { Toaster } from "@/components/ui/sonner";

function appHomeHref(): string {
  if (typeof window === "undefined") return "/";
  const app = appFromPathname(window.location.pathname);
  return app === "principal" ? "/" : `/${app}`;
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">A página que você procura não existe ou foi movida.</p>
        <div className="mt-6">
          <a
            href={appHomeHref()}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Voltar ao aplicativo
          </a>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const staleChunk = isStaleChunkError(error);
  const app = typeof window === "undefined" ? "principal" : appFromPathname(window.location.pathname);
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    removeBootScreen();
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
    if (typeof window === "undefined") return;
    // Pedaço antigo depois de publicar, ou qualquer falha abrindo o ALT
    // Aluno/Professor instalado: recupera sozinho, limpando as cópias
    // guardadas e desregistrando os service workers. A trava antiga de
    // 5 minutos deixava a tela presa dizendo "Atualizando…" sem atualizar
    // nada; agora conta tentativas nesta abertura e, se não resolver,
    // mostra o erro de verdade em vez de fingir que está atualizando.
    if (!staleChunk && app === "principal") return;
    const guardKey = `alt-error-recover-count-${app}`;
    let attempts = 0;
    try {
      attempts = Number(sessionStorage.getItem(guardKey) ?? 0);
      if (!shouldAutoRecover(attempts)) return;
      sessionStorage.setItem(guardKey, String(attempts + 1));
    } catch { /* sem armazenamento: tenta uma vez nesta abertura */ }
    setRecovering(true);
    void recoverInstalledApp(app);
  }, [error, staleChunk, app]);

  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Esta página não carregou</h1>
        <p className="mt-2 text-sm text-muted-foreground">{recovering ? "Atualizando o aplicativo para a versão nova…" : "Toque em Tentar novamente para limpar a cópia guardada e abrir a versão nova. Não precisa baixar nada de novo."}</p>
        {detail && <p className="mt-2 break-words text-xs text-muted-foreground">{detail.slice(0, 180)}</p>}
        <p className="mt-1 text-[11px] text-muted-foreground">ALT FITNESS · abertura v15</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              // Tentar de verdade: limpa as cópias guardadas, desregistra
              // os service workers e recarrega limpo, sem apagar o login.
              if (staleChunk || app !== "principal") {
                try { sessionStorage.removeItem(`alt-error-recover-count-${app}`); } catch { /* segue */ }
                setRecovering(true);
                void recoverInstalledApp(app);
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Tentar novamente
          </button>
          <a
            href={appHomeHref()}
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Voltar ao aplicativo
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "ALT FITNESS — Sistema de Gestão" },
      { name: "description", content: "Sistema de gestão da Academia ALT FITNESS com catraca Henry e app do aluno." },
      { name: "author", content: "Academia ALT FITNESS" },
      { property: "og:title", content: "ALT FITNESS — Sistema de Gestão" },
      { property: "og:description", content: "Sistema de gestão da Academia ALT FITNESS com catraca Henry e app do aluno." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "theme-color", content: "#231f20" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      // A fonte NÃO entra como stylesheet no head: numa rede lenta ela
      // segurava a primeira pintura e o ALT Aluno ficava preso na tela
      // preta do tubarão. Ela carrega por trás, no script da abertura.
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", href: "/favicon.png" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// Abertura que pinta na hora, direto no HTML, sem depender do programa
// carregar: se qualquer pedaço travar, o aluno vê "Carregando…" e, em
// 10 segundos, o botão de tentar de novo — nunca só o tubarão preto sem
// texto nem saída. Some assim que o aplicativo monta. Só aparece no
// ALT Aluno/Professor; na recepção não cobre a tela de trabalho.
const BOOT_SCRIPT = `
(function () {
  var path = location.pathname;
  if (path.indexOf("/aluno") !== 0 && path.indexOf("/professor") !== 0) return;
  if (document.getElementById("alt-boot")) return;
  // Criada direto no documento, fora da arvore do React: mexer num
  // pedaco que o React controla antes de ele montar pode derrubar a
  // abertura na tela de erro, no celular e na recepcao.
  var boot = document.createElement("div");
  boot.id = "alt-boot";
  boot.setAttribute("style", "position:fixed;inset:0;z-index:9999;background:#000;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:24px;font-family:sans-serif");
  boot.innerHTML = '<div style="font-size:34px;font-weight:900">ALT <span style="color:#facc15">FITNESS</span></div>'
    + '<div style="color:#d4d4d8;font-weight:700">Carregando seu aplicativo\u2026</div>';
  var retry = document.createElement("button");
  retry.id = "alt-boot-retry";
  retry.textContent = "Tentar novamente";
  retry.setAttribute("style", "display:none;background:#facc15;color:#000;border:0;border-radius:8px;padding:12px 20px;font-weight:900;font-size:16px");
  retry.onclick = function () { location.reload(); };
  boot.appendChild(retry);
  document.body.appendChild(boot);
  setTimeout(function () {
    if (document.getElementById("alt-boot")) retry.style.display = "block";
  }, 10000);
})();
`;

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <HeadContent />
      </head>
      <body>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function removeBootScreen() {
  try { document.getElementById("alt-boot")?.remove(); } catch { /* segue */ }
}

function loadFontInBackground() {
  try {
    if (document.querySelector('link[data-alt-font="1"]')) return;
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.dataset.altFont = "1";
    l.href = "https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:wght@500;600;700;800&display=swap";
    document.head.appendChild(l);
  } catch { /* fonte padrao segue */ }
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const app = appFromPathname(pathname);
  const previousApp = useRef(app);
  // Procura versão nova já na abertura, antes da tela do aplicativo: se a
  // tela do aluno falhar ao carregar, a atualização não depende dela.
  useEffect(() => { removeBootScreen(); loadFontInBackground(); registerAppServiceWorker(app); }, [app]);
  useEffect(() => {
    if (previousApp.current !== app) {
      previousApp.current = app;
      queryClient.clear(); // dado de um aplicativo não aparece no outro
    }
  }, [app, queryClient]);

  useEffect(() => {
    // Só a sessão do aplicativo aberto invalida esta tela; aluno,
    // professor e principal não se derrubam entre si.
    const { data } = supabaseForApp(app).auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient, app]);

  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
      <Toaster richColors position="top-right" />
    </QueryClientProvider>
  );
}

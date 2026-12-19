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
import { useEffect, useRef, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { supabaseForApp } from "@/lib/supabase-app";
import { appFromPathname } from "@/lib/app-identity";
import { isStaleChunkError } from "@/lib/chunk-error";
import { registerAppServiceWorker } from "@/lib/service-worker";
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

/** Recuperação de verdade do aplicativo instalado: apaga a cópia guardada
 *  DESTE aplicativo (aluno/professor/principal separados), procura a
 *  versão nova e recarrega. Sessão de login não é apagada. */
async function recoverInstalledApp() {
  const app = appFromPathname(window.location.pathname);
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(`alt-${app}-`) || k.startsWith("alt-fitness-"))
          .map((k) => caches.delete(k)),
      );
    }
    const registration = await navigator.serviceWorker?.getRegistration(
      app === "principal" ? "/" : `/${app}`,
    );
    await registration?.update().catch(() => undefined);
  } catch { /* recarrega mesmo assim */ }
  window.location.reload();
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const staleChunk = isStaleChunkError(error);
  const app = typeof window === "undefined" ? "principal" : appFromPathname(window.location.pathname);
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
    if (typeof window === "undefined") return;
    // Pedaço antigo depois de publicar, ou qualquer falha abrindo o ALT
    // Aluno/Professor instalado: recupera sozinho uma vez, limpando a
    // cópia guardada daquele aplicativo. Sem isso ele ficava preso no
    // "Tentar novamente" abrindo a mesma cópia quebrada.
    if (!staleChunk && app === "principal") return;
    const guardKey = `alt-error-recover-${app}`;
    try {
      const last = Number(localStorage.getItem(guardKey) ?? 0);
      if (Date.now() - last < 5 * 60_000) return;
      localStorage.setItem(guardKey, String(Date.now()));
    } catch { /* sem armazenamento: tenta uma vez nesta abertura */ }
    void recoverInstalledApp();
  }, [error, staleChunk, app]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Esta página não carregou</h1>
        <p className="mt-2 text-sm text-muted-foreground">{staleChunk || app !== "principal" ? "Atualizando o aplicativo para a versão nova…" : "Algo deu errado. Tente novamente ou volte ao aplicativo."}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              // Tentar de verdade: limpa a cópia guardada deste aplicativo
              // e recarrega na versão nova, sem apagar o login.
              if (staleChunk || app !== "principal") { void recoverInstalledApp(); return; }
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
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:wght@500;600;700;800&display=swap",
      },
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

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const app = appFromPathname(pathname);
  const previousApp = useRef(app);
  // Procura versão nova já na abertura, antes da tela do aplicativo: se a
  // tela do aluno falhar ao carregar, a atualização não depende dela.
  useEffect(() => { registerAppServiceWorker(app); }, [app]);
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

// Os três aplicativos moram no mesmo domínio, mas não são o mesmo
// aplicativo: cada um tem sessão, cache e escopo próprios. Esta é a única
// fonte dessa identidade para cliente Supabase, service worker e testes.
export type AppId = "principal" | "professor" | "aluno";

export const APP_IDS: readonly AppId[] = ["principal", "professor", "aluno"];

export function appFromPathname(pathname: string): AppId {
  if (pathname === "/aluno" || pathname.startsWith("/aluno/")) return "aluno";
  if (pathname === "/professor" || pathname.startsWith("/professor/")) return "professor";
  return "principal";
}

export function currentAppId(): AppId {
  return typeof window === "undefined" ? "principal" : appFromPathname(window.location.pathname);
}

/** Chave exclusiva da sessão Supabase de cada aplicativo neste aparelho. */
export function appAuthStorageKey(app: AppId): string {
  return `alt-auth-${app}-v2`;
}

export function appServiceWorker(app: AppId): { script: string; scope: string; cache: string } {
  return {
    script: `/sw.js?app=${app}`,
    scope: app === "principal" ? "/" : `/${app}`,
    cache: `alt-${app}-v15`,
  };
}

export function sessionMatchesApp(app: AppId, kind: unknown): boolean {
  return app === "aluno" ? kind === "student" : kind !== "student";
}

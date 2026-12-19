import { supabase } from "@/integrations/supabase/client";

// ALT principal, ALT Professor e ALT Aluno moram no mesmo endereço, então o
// navegador guarda uma sessão só: entrar num aplicativo derrubava o outro
// (o aluno "não entrava" depois de abrir o professor, e vice-versa).
// Cada aplicativo guarda a própria sessão neste aparelho e, ao abrir,
// restaura a dele sem apagar a dos outros.
export type AppId = "principal" | "professor" | "aluno";

const vaultKey = (app: AppId) => `alt-sessao-${app}`;
const ACTIVE_KEY = "alt-app-ativo";

export function sessionMatchesApp(app: AppId, kind: unknown): boolean {
  return app === "aluno" ? kind === "student" : kind !== "student";
}

function readVault(app: AppId): { access_token: string; refresh_token: string } | null {
  try {
    const raw = localStorage.getItem(vaultKey(app));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.access_token && parsed?.refresh_token) return parsed;
  } catch { /* aparelho sem armazenamento */ }
  return null;
}

function writeVault(app: AppId, session: { access_token: string; refresh_token: string } | null) {
  try {
    if (session) localStorage.setItem(vaultKey(app), JSON.stringify(session));
    else localStorage.removeItem(vaultKey(app));
  } catch { /* aparelho sem armazenamento */ }
}

function lastActive(): AppId | null {
  try {
    const v = localStorage.getItem(ACTIVE_KEY);
    return v === "principal" || v === "professor" || v === "aluno" ? v : null;
  } catch { return null; }
}

function setActive(app: AppId) {
  try { localStorage.setItem(ACTIVE_KEY, app); } catch { /* sem armazenamento */ }
}

const kindOf = (user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> } | null | undefined) =>
  user?.app_metadata?.["kind"] ?? user?.user_metadata?.["kind"];

/** Guarda a sessão atual como sendo deste aplicativo (depois do login). */
export async function rememberAppSession(app: AppId): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (session && sessionMatchesApp(app, kindOf(session.user))) {
    writeVault(app, { access_token: session.access_token, refresh_token: session.refresh_token });
    setActive(app);
  }
}

/** Esquece a sessão guardada deste aplicativo (ao sair dele). */
export function forgetAppSession(app: AppId): void {
  writeVault(app, null);
  if (lastActive() === app) {
    try { localStorage.removeItem(ACTIVE_KEY); } catch { /* sem armazenamento */ }
  }
}

/**
 * Ativa a sessão deste aplicativo: guarda a sessão do aplicativo anterior
 * (para ele continuar logado) e restaura a deste, se houver. Devolve true
 * se já existe sessão válida para este aplicativo neste aparelho.
 */
export async function activateAppSession(app: AppId): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const current = data.session;
  const previous = lastActive();

  if (current && previous && previous !== app && sessionMatchesApp(previous, kindOf(current.user))) {
    writeVault(previous, { access_token: current.access_token, refresh_token: current.refresh_token });
  } else if (current && !previous && !sessionMatchesApp(app, kindOf(current.user))) {
    // Sessão antiga, de antes da separação: guarda no aplicativo dela
    // para não perder o login ao trocar de aplicativo.
    const owner: AppId = kindOf(current.user) === "student" ? "aluno" : "principal";
    if (owner !== app) writeVault(owner, { access_token: current.access_token, refresh_token: current.refresh_token });
  }

  const saved = readVault(app);
  const currentIsSaved = !!current && !!saved && current.access_token === saved.access_token;
  if (saved && !currentIsSaved && !(current && sessionMatchesApp(app, kindOf(current.user)) && previous === app)) {
    const { data: restored, error } = await supabase.auth.setSession(saved);
    if (!error && restored.session && sessionMatchesApp(app, kindOf(restored.session.user))) {
      writeVault(app, { access_token: restored.session.access_token, refresh_token: restored.session.refresh_token });
      setActive(app);
      return true;
    }
    writeVault(app, null); // sessão guardada vencida: pede login de novo
  }

  if (current && sessionMatchesApp(app, kindOf(current.user))) {
    writeVault(app, { access_token: current.access_token, refresh_token: current.refresh_token });
    setActive(app);
    return true;
  }
  return false;
}

import { APP_IDS, appAuthStorageKey, sessionMatchesApp, type AppId } from "@/lib/app-identity";
import { supabaseForApp } from "@/lib/supabase-app";

export type { AppId };
export { sessionMatchesApp };

// Sessões totalmente separadas: cada aplicativo tem cliente Supabase e
// chave própria (ver supabase-app.ts). Não há mais troca de token entre
// principal/professor/aluno ao abrir — abrir um não mexe na sessão do outro.
// Este arquivo só migra, uma única vez, a sessão guardada pelo formato
// antigo (chave única + cópias alt-sessao-*) para a chave do aplicativo dono.
const vaultKey = (app: AppId) => `alt-sessao-${app}`;
const ACTIVE_KEY = "alt-app-ativo";

type Tokens = { access_token: string; refresh_token: string };
type StoredSession = Tokens & { kind?: unknown; key: string };

function storageGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageRemove(key: string) {
  try { localStorage.removeItem(key); } catch { /* sem armazenamento */ }
}
function lastActive(): AppId | null {
  const v = storageGet(ACTIVE_KEY);
  return v === "principal" || v === "professor" || v === "aluno" ? v : null;
}
function setActive(app: AppId) {
  try { localStorage.setItem(ACTIVE_KEY, app); } catch { /* sem armazenamento */ }
}

const kindOf = (user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> } | null | undefined) =>
  user?.app_metadata?.["kind"] ?? user?.user_metadata?.["kind"];

function parseStored(raw: string | null, key: string): StoredSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const session = parsed?.access_token ? parsed : parsed?.currentSession;
    if (!session?.access_token || !session?.refresh_token) return null;
    return {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      kind: kindOf(session.user),
      key,
    };
  } catch { return null; }
}

function vaultSession(app: AppId): StoredSession | null {
  return parseStored(storageGet(vaultKey(app)), vaultKey(app));
}

function legacySessions(): StoredSession[] {
  const found: StoredSession[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !/^sb-.+-auth-token$/.test(key)) continue;
      const parsed = parseStored(storageGet(key), key);
      if (parsed) found.push(parsed);
    }
  } catch { /* sem armazenamento */ }
  return found;
}

/** Dono da sessão antiga de chave única: aluno é do ALT Aluno; equipe fica
 *  com o aplicativo que estava ativo (principal, se não houver registro). */
export function legacySessionOwner(kind: unknown, active: AppId | null): AppId {
  if (kind === "student") return "aluno";
  return active === "professor" ? "professor" : "principal";
}

/** Quando o formato antigo guardou a MESMA sessão em dois aplicativos
 *  (principal e professor com o mesmo token), ela fica só com um dono; o
 *  outro entra uma vez e cria a própria sessão, sem compartilhar token. */
export function sharedSessionOwner(sharing: AppId[], active: AppId | null): AppId {
  if (active && sharing.includes(active)) return active;
  return APP_IDS.find((app) => sharing.includes(app)) ?? "principal";
}

function removeDuplicateVaults(refreshToken: string, except?: AppId) {
  for (const app of APP_IDS) {
    if (app === except) continue;
    if (vaultSession(app)?.refresh_token === refreshToken) storageRemove(vaultKey(app));
  }
}

function anotherAppAlreadyUses(refreshToken: string, app: AppId): boolean {
  return APP_IDS.some((other) =>
    other !== app
    && parseStored(storageGet(appAuthStorageKey(other)), appAuthStorageKey(other))?.refresh_token === refreshToken);
}

function isInvalidSessionError(error: { status?: number; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.status === 400 || error.status === 401 || error.status === 403) return true;
  return /refresh token|invalid.*token|session.*(expired|not found)|already used/i.test(error.message ?? "");
}

const activations = new Map<AppId, Promise<boolean>>();

async function doActivate(app: AppId): Promise<boolean> {
  const client = supabaseForApp(app);
  const { data } = await client.auth.getSession().catch(() => ({ data: { session: null } }));
  const current = data.session;

  if (current && sessionMatchesApp(app, kindOf(current.user))) {
    storageRemove(vaultKey(app)); // cópia antiga não é mais necessária
    setActive(app);
    return true;
  }
  if (current) {
    // Sessão de outro tipo dentro da chave deste aplicativo: encerra só
    // esta, sem tocar nas sessões dos outros aplicativos.
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
  }

  const active = lastActive();
  const candidates: StoredSession[] = [];
  const own = vaultSession(app);
  if (own) {
    const sharing = APP_IDS.filter((other) => vaultSession(other)?.refresh_token === own.refresh_token);
    if (sharing.length > 1 && sharedSessionOwner(sharing, active) !== app) {
      storageRemove(vaultKey(app)); // cópia compartilhada: entra uma vez e cria a própria
    } else if (anotherAppAlreadyUses(own.refresh_token, app)) {
      storageRemove(vaultKey(app));
    } else {
      candidates.push(own);
    }
  }
  for (const legacy of legacySessions()) {
    if (legacySessionOwner(legacy.kind, active) !== app) continue;
    if (candidates.some((c) => c.refresh_token === legacy.refresh_token)) continue;
    if (anotherAppAlreadyUses(legacy.refresh_token, app)) continue;
    candidates.push(legacy);
  }

  for (const candidate of candidates) {
    const { data: restored, error } = await client.auth.setSession({
      access_token: candidate.access_token,
      refresh_token: candidate.refresh_token,
    }).catch((err: unknown) => ({ data: { session: null }, error: err as { status?: number; message?: string } }));
    if (!error && restored.session && sessionMatchesApp(app, kindOf(restored.session.user))) {
      removeDuplicateVaults(candidate.refresh_token);
      storageRemove(vaultKey(app));
      if (candidate.key !== vaultKey(app)) storageRemove(candidate.key);
      setActive(app);
      return true;
    }
    if (restored.session && !sessionMatchesApp(app, kindOf(restored.session.user))) {
      await client.auth.signOut({ scope: "local" }).catch(() => undefined);
      storageRemove(candidate.key);
      continue;
    }
    if (isInvalidSessionError(error)) {
      storageRemove(candidate.key); // vencida/revogada: pede login uma vez
      continue;
    }
    return false; // rede: guarda a cópia e tenta de novo ao reabrir
  }
  return false;
}

/**
 * Garante a sessão deste aplicativo (migrando a antiga uma única vez).
 * Nunca lê, troca nem apaga a sessão dos outros aplicativos.
 */
export function activateAppSession(app: AppId): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const running = activations.get(app);
  if (running) return running;
  const run = (async () => {
    try {
      const locks = (navigator as Navigator & { locks?: { request: (name: string, options: { signal: AbortSignal }, cb: () => Promise<boolean>) => Promise<boolean> } }).locks;
      // Trava segurada por uma aba antiga não pode prender a abertura:
      // se não liberar em 8s, desiste e a tela segue sem esperar.
      return locks
        ? await locks.request(`alt-auth-${app}`, { signal: AbortSignal.timeout(8000) }, () => doActivate(app))
        : await doActivate(app);
    } catch {
      return false;
    } finally {
      activations.delete(app);
    }
  })();
  activations.set(app, run);
  return run;
}

/** Depois do login: a sessão já está na chave própria; só registra o uso. */
export async function rememberAppSession(app: AppId): Promise<void> {
  const { data } = await supabaseForApp(app).auth.getSession().catch(() => ({ data: { session: null } }));
  if (data.session && sessionMatchesApp(app, kindOf(data.session.user))) {
    storageRemove(vaultKey(app));
    setActive(app);
  }
}

/** Esquece cópias antigas deste aplicativo (ao sair dele). */
export function forgetAppSession(app: AppId): void {
  storageRemove(vaultKey(app));
}

/** Sair de um aplicativo encerra só a sessão dele neste aparelho. */
export async function signOutApp(app: AppId): Promise<void> {
  forgetAppSession(app);
  await supabaseForApp(app).auth.signOut({ scope: "local" }).catch(() => undefined);
}

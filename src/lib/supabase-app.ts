import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { brokeredPreviewStorage } from "@/integrations/supabase/previewAuthStorage";
import { appAuthStorageKey, currentAppId, type AppId } from "@/lib/app-identity";

// Cliente próprio por aplicativo. Antes os três usavam o mesmo cliente e a
// mesma chave de sessão: abrir um derrubava/confundia o outro, e sair de um
// revogava a sessão compartilhada. Agora principal, professor e aluno têm
// cliente e storageKey exclusivos, mesmo morando no mesmo domínio.
function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function serverSupabaseUrl(publicUrl: string, supabaseKey: string): string | undefined {
  if (typeof window !== "undefined" || typeof process === "undefined") return undefined;
  const serverUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
  if (!serverUrl || serverUrl === publicUrl || process.env["SUPABASE_PUBLISHABLE_KEY"] !== supabaseKey) return undefined;
  return serverUrl;
}

function createSupabaseFetch(supabaseUrl: string, supabaseKey: string): typeof fetch {
  const publicUrl = supabaseUrl.replace(/\/+$/, "");
  const serverUrl = serverSupabaseUrl(publicUrl, supabaseKey);
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    if (isNewSupabaseApiKey(supabaseKey) && headers.get("Authorization") === `Bearer ${supabaseKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    // Renovação de sessão sem limite de tempo prendia a abertura do
    // aplicativo na tela do tubarão numa rede lenta: chamada de
    // autenticação desiste em 10s e a tela segue com a sessão guardada
    // ou pede matrícula e senha, nunca espera para sempre.
    const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let signal = init?.signal ?? (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined);
    if (requestUrl.includes("/auth/v1/")) {
      const timeout = AbortSignal.timeout(10000);
      signal = signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : timeout;
    }
    if (serverUrl) {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(`${publicUrl}/`)) {
        const target = serverUrl + url.slice(publicUrl.length);
        const request = typeof input === "string" || input instanceof URL ? target : new Request(target, input);
        return fetch(request, { ...init, headers, signal });
      }
    }
    return fetch(input, { ...init, headers, signal });
  };
}

function createAppClient(app: AppId) {
  const SUPABASE_URL = import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
  const SUPABASE_PUBLISHABLE_KEY =
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["SUPABASE_URL"] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY ? ["SUPABASE_PUBLISHABLE_KEY"] : []),
    ];
    throw new Error(`Missing Supabase environment variable(s): ${missing.join(", ")}. Connect Supabase in Lovable Cloud.`);
  }
  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: createSupabaseFetch(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) },
    auth: {
      storage: brokeredPreviewStorage(),
      storageKey: appAuthStorageKey(app),
      persistSession: true,
      autoRefreshToken: true,
      // Link de recuperação de senha é do ALT principal; aluno/professor
      // nunca devem capturar token da URL de outro aplicativo.
      detectSessionInUrl: app === "principal",
    },
  });
}

export type AppSupabaseClient = ReturnType<typeof createAppClient>;
const clients = new Map<AppId, AppSupabaseClient>();

export function supabaseForApp(app: AppId): AppSupabaseClient {
  let client = clients.get(app);
  if (!client) {
    client = createAppClient(app);
    clients.set(app, client);
  }
  return client;
}

// Mesmo nome usado no restante do sistema; a escolha do cliente segue a
// rota aberta (/aluno, /professor ou principal) a cada acesso.
export const supabase = new Proxy({} as AppSupabaseClient, {
  get(_, prop) {
    const client = supabaseForApp(currentAppId());
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

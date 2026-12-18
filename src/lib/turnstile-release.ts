import { supabase } from "@/integrations/supabase/client";
import { isPhoneLike } from "@/lib/device";

// Liberar a catraca de qualquer aparelho do administrador.
//
// Na recepção (Agente Local respondendo neste computador) o caminho é o de
// sempre, direto e instantâneo: POST http://127.0.0.1:3001/liberar, sem
// nenhuma mudança na comunicação com o agente/catraca.
//
// Em outro aparelho (celular do administrador em casa, por exemplo) não há
// agente local nem tela do aluno: o pedido entra na fila de comandos que já
// existe no banco (turnstile_commands, "remote manual release") e o Agente
// Local da recepção, que já consulta essa fila a cada poucos segundos,
// executa a liberação e marca executed_at. Aqui só aguardamos essa
// confirmação para avisar na tela. Nada no agente, no teclado SKO-12 ou na
// comunicação com a catraca é alterado.

let agentHereSticky = false;
let probeCache: { at: number; ok: boolean } | null = null;
let probePromise: Promise<boolean> | null = null;

async function probeAgent(): Promise<boolean> {
  if (agentHereSticky) return true;
  if (probeCache && Date.now() - probeCache.at < 20_000) return probeCache.ok;
  if (probePromise) return probePromise;
  probePromise = (async () => {
    let ok = false;
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 900);
      const response = await fetch("http://127.0.0.1:3001/status", {
        cache: "no-store",
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      ok = response.ok;
    } catch {
      ok = false;
    }
    probeCache = { at: Date.now(), ok };
    // Uma vez reconhecido como recepção, este aparelho continua no caminho
    // local mesmo se o agente cair por instantes (não vira pedido remoto
    // que liberaria sozinho quando o agente voltasse).
    if (ok) agentHereSticky = true;
    probePromise = null;
    return ok;
  })();
  return probePromise;
}

/** Aquece a detecção ao abrir o sistema, para o clique não esperar. */
export function warmAgentProbe() {
  if (typeof window === "undefined" || isPhoneLike()) return;
  void probeAgent();
}

export type ReleaseResult = {
  mode: "local" | "remote";
  /** Remoto: a recepção confirmou a execução. Local: sempre true. */
  confirmed: boolean;
  elapsedMs: number;
};

async function releaseRemote(): Promise<ReleaseResult> {
  const startedAt = performance.now();
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new Error("Sessão expirada. Entre de novo para liberar a catraca.");
  const { data, error } = await supabase
    .from("turnstile_commands")
    .insert({ command: "liberar", direction: "entrada", requested_by: userId })
    .select("id")
    .single();
  if (error || !data?.id) {
    throw new Error("Não consegui enviar o pedido de liberação para a recepção. Confira a internet e tente de novo.");
  }
  // O agente da recepção consulta a fila a cada poucos segundos e marca
  // executed_at ao liberar: aguardar a confirmação por até 20 segundos.
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
    const { data: row } = await supabase
      .from("turnstile_commands")
      .select("executed_at")
      .eq("id", data.id)
      .maybeSingle();
    if (row?.executed_at) {
      return { mode: "remote", confirmed: true, elapsedMs: Math.round(performance.now() - startedAt) };
    }
  }
  return { mode: "remote", confirmed: false, elapsedMs: Math.round(performance.now() - startedAt) };
}

/**
 * Libera a catraca do jeito certo para este aparelho.
 * `onLocalRelease` (abrir a tela do aluno no monitor 2) só é chamado no
 * caminho local da recepção — no celular nenhuma tela de câmera abre.
 */
export async function releaseTurnstileSmart(onLocalRelease?: () => void): Promise<ReleaseResult> {
  // Celular nunca é a recepção: vai direto para o pedido remoto, sem
  // sondar agente local e sem abrir tela do aluno/câmera aqui.
  if (isPhoneLike()) return releaseRemote();
  const here = agentHereSticky || (probeCache?.ok ?? (await probeAgent()));
  if (!here) return releaseRemote();

  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4000);
  const command = fetch("http://127.0.0.1:3001/liberar", {
    method: "POST",
    cache: "no-store",
    signal: controller.signal,
  });
  try {
    onLocalRelease?.();
  } catch {
    /* a liberação continua mesmo sem a janela do aluno */
  }
  try {
    const response = await command;
    const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!response.ok || !result.ok) {
      throw new Error(result.message || "O agente local não conseguiu enviar o comando à catraca.");
    }
    return { mode: "local", confirmed: true, elapsedMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    throw new Error(
      error instanceof Error && error.name !== "AbortError"
        ? error.message
        : "O agente local não respondeu. Confira se a janela preta do agente está aberta.",
    );
  } finally {
    window.clearTimeout(timeout);
  }
}

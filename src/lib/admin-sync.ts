import { supabase } from "@/lib/supabase-app";

// Sincronização entre aparelhos do ALT FITNESS (celular do administrador,
// computador da recepção etc.) usando o canal em tempo real do banco já
// existente. Não usa tabela nova nem migração: são só avisos instantâneos
// entre aparelhos logados.
//
// O que trafega aqui:
// - "voice": pedido para a recepção falar uma mensagem no alto-falante da
//   academia (só o aparelho designado como alto-falante executa);
// - "voice-ack": confirmação de que a recepção recebeu e vai falar;
// - "voice-stop": parar a voz na recepção;
// - "config" / "config-request": configuração das Mensagens (textos,
//   horários, anúncio automático, volume) igual em todos os aparelhos do
//   administrador;
// - "speaker-heartbeat": o alto-falante da academia avisa que está online;
// - "refresh": algum aparelho alterou dados; os outros atualizam as telas
//   sem precisar recarregar (os dados em si continuam no banco);
// - "music-command" / "music-state" / "music-state-request": a música da
//   academia toca no computador da recepção e qualquer aparelho da equipe
//   (professor ou administrador) controla pelo celular — quem clicar muda,
//   e ao abrir já vê a música que está tocando;
// - "voice-screen" / "voice-screen-ack": comando de voz do administrador espelhado entre o
//   celular dele e a recepção — a tela que ele abre/preenche por voz num
//   aparelho aparece igual no outro ao mesmo tempo (sem salvar duas
//   vezes, sem liberar catraca nem anunciar em dobro);
// - "checkin-validated": alguém validou um check-in de parceiro
//   (Wellhub/TotalPass/Gurupass); os outros aparelhos atualizam o registro.
//
// Quem pode o quê é decidido em quem usa este módulo: só administrador
// envia voz/configuração de outro aparelho, só o alto-falante designado
// fala, e professor continua sem ver contas/alertas financeiros.

export type SyncEvent =
  | "voice"
  | "voice-ack"
  | "voice-stop"
  | "config"
  | "config-request"
  | "speaker-heartbeat"
  | "refresh"
  | "music-command"
  | "music-state"
  | "music-state-request"
  | "checkin-validated"
  | "voice-screen"
  | "voice-screen-ack";

const EVENTS: SyncEvent[] = [
  "voice",
  "voice-ack",
  "voice-stop",
  "config",
  "config-request",
  "speaker-heartbeat",
  "refresh",
  "music-command",
  "music-state",
  "music-state-request",
  "checkin-validated",
  "voice-screen",
  "voice-screen-ack",
];

const CHANNEL_NAME = "alt-admin-sync-v1";

type Handler = (payload: Record<string, unknown>) => void;
const handlers = new Map<SyncEvent, Set<Handler>>();

let channel: ReturnType<typeof supabase.channel> | null = null;
let started = false;
let joined = false;

function makeDeviceId(): string {
  try {
    const saved = sessionStorage.getItem("alt-sync-device");
    if (saved) return saved;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem("alt-sync-device", id);
    return id;
  } catch {
    return `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

let deviceId = "";
export function syncDeviceId(): string {
  if (!deviceId) deviceId = makeDeviceId();
  return deviceId;
}

export function startAdminSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  syncDeviceId();
  channel = supabase.channel(CHANNEL_NAME, {
    config: { broadcast: { self: false, ack: true } },
  });
  for (const event of EVENTS) {
    channel.on("broadcast", { event }, ({ payload }) => {
      const data = (payload ?? {}) as Record<string, unknown>;
      if (data["origin"] === deviceId) return;
      handlers.get(event)?.forEach((fn) => {
        try {
          fn(data);
        } catch {
          /* um ouvinte com erro não derruba os outros */
        }
      });
    });
  }
  channel.subscribe((status) => {
    joined = status === "SUBSCRIBED";
    // Canal caiu (internet oscilou, aparelho dormiu): reconectar sozinho
    // em vez de ficar mudo até recarregar a página — era um dos motivos de
    // a mensagem do celular não chegar à recepção.
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      const dead = channel;
      channel = null;
      started = false;
      window.setTimeout(() => {
        if (dead) void supabase.removeChannel(dead).catch(() => undefined);
        startAdminSync();
      }, 3000);
    }
  });
}

export function onSyncEvent(event: SyncEvent, handler: Handler): () => void {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(handler);
  return () => handlers.get(event)?.delete(handler);
}

export function sendSyncEvent(event: SyncEvent, payload: Record<string, unknown>): boolean {
  if (!channel || !joined) return false;
  void channel
    .send({
      type: "broadcast",
      event,
      payload: { ...payload, origin: syncDeviceId(), sentAt: Date.now() },
    })
    .catch(() => undefined);
  return true;
}

export function syncJoined(): boolean {
  return joined;
}

/**
 * Envio com confirmação do canal: espera a conexão ficar pronta (o clique
 * logo ao abrir o aplicativo no celular caía no vazio) e só considera
 * enviado quando o canal confirma o recebimento. Tenta duas vezes.
 */
export async function sendSyncEventAsync(
  event: SyncEvent,
  payload: Record<string, unknown>,
  waitMs = 6000,
): Promise<boolean> {
  startAdminSync();
  const deadline = Date.now() + waitMs;
  while ((!channel || !joined) && Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 150));
  }
  if (!channel || !joined) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const status = await channel.send({
        type: "broadcast",
        event,
        payload: { ...payload, origin: syncDeviceId(), sentAt: Date.now() },
      });
      if (status === "ok") return true;
    } catch {
      /* tenta de novo abaixo */
    }
    await new Promise((resolve) => window.setTimeout(resolve, 800));
    if (!channel || !joined) return false;
  }
  return false;
}

// "refresh": avisa os outros aparelhos para atualizarem as telas depois de
// uma alteração de dados feita aqui. Agrupa avisos seguidos (salvar mexe em
// várias consultas de uma vez) e não reenvia o aviso que acabou de chegar
// de outro aparelho, para não virar eco infinito.
let lastRefreshSentAt = 0;
let suppressRefreshUntil = 0;
let refreshTimer: number | undefined;

export function markRemoteRefresh() {
  suppressRefreshUntil = Date.now() + 2500;
}

export function broadcastRefresh() {
  if (typeof window === "undefined" || !started) return;
  if (Date.now() < suppressRefreshUntil) return;
  const now = Date.now();
  if (now - lastRefreshSentAt < 4000) {
    // Já avisou agora há pouco: agenda um último aviso para cobrir o resto.
    if (refreshTimer === undefined) {
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        broadcastRefresh();
      }, 4100);
    }
    return;
  }
  lastRefreshSentAt = now;
  sendSyncEvent("refresh", {});
}

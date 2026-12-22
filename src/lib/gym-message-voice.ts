/**
 * Como uma mensagem pronta deve falar.
 *
 * Texto igual ao padrão usa a gravação da voz 1, sem depender de rede.
 * Texto editado fala SOMENTE o texto editado, gerado na voz 1 e guardado
 * em cache. NUNCA cai para a gravação antiga: foi o Natal editado tirando
 * o dia 21 que disparou falando "21" porque a geração falhou e a reserva
 * tocou a gravação padrão. Se gerar falhar, quem chama avisa na tela e
 * tenta de novo depois — anúncio com data removida, nunca.
 */
export type PresetVoicePlan = "recorded" | "generated";

export function presetVoicePlan(
  text: string,
  defaultText: string | undefined,
  hasRecorded: boolean,
): PresetVoicePlan {
  if (hasRecorded && defaultText !== undefined && text === defaultText) return "recorded";
  return "generated";
}

/**
 * Ordem de tentativa do anúncio automático: a escolhida primeiro e as
 * outras depois, para uma falha de geração não travar a fila inteira.
 * A última falada vai para o fim, mantendo o "nunca a mesma em seguida"
 * enquanto houver outra que consiga falar.
 */
/**
 * Fila de geração da voz: UMA geração por vez. Ao abrir o programa, a
 * pré-geração disparava todas as frases editadas em paralelo, cada uma
 * com tentativas sobrepostas no cliente e no servidor — o serviço
 * recusava/limitava e o anúncio automático chegava sem áudio pronto,
 * enquanto o clique manual, sozinho, conseguia falar. Pedido de fala
 * (manual ou automático) passa na frente da pré-geração que ainda não
 * começou; a que já está gerando termina primeiro.
 */
export type VoiceGenerationPriority = "speak" | "warm";

type QueuedJob<T> = {
  priority: VoiceGenerationPriority;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

export class SerialVoiceGenerationQueue {
  private queue: QueuedJob<unknown>[] = [];
  private running = false;

  enqueue<T>(priority: VoiceGenerationPriority, run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job: QueuedJob<unknown> = {
        priority,
        run: run as () => Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      if (priority === "speak") {
        const firstWarm = this.queue.findIndex((queued) => queued.priority === "warm");
        if (firstWarm === -1) this.queue.push(job);
        else this.queue.splice(firstWarm, 0, job);
      } else {
        this.queue.push(job);
      }
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const job = this.queue.shift();
        if (!job) return;
        try {
          job.resolve(await job.run());
        } catch (error) {
          job.reject(error);
        }
      }
    } finally {
      this.running = false;
    }
  }
}

/** Espera entre tentativas de pré-geração: curta no começo, depois
 *  espaçada, sem martelar o serviço de voz. */
export function warmRetryDelayMs(attempt: number): number {
  const delays = [15_000, 30_000, 60_000, 120_000, 300_000];
  return delays[Math.min(Math.max(attempt, 0), delays.length - 1)]!;
}

export function autoCandidateOrder<T extends { id: string }>(
  presets: T[],
  firstId: string | undefined,
  lastSpokenId: string | undefined,
): T[] {
  const first = presets.filter((p) => p.id === firstId);
  const rest = presets.filter((p) => p.id !== firstId);
  const ordered = [...first, ...rest];
  if (ordered.length > 1 && ordered[0]?.id === lastSpokenId) {
    ordered.push(ordered.shift()!);
  }
  return ordered;
}

/**
 * No anúncio automático, quem já tem áudio pronto (gravação da voz 1 ou
 * voz gerada guardada) fala primeiro, mantendo a ordem entre elas; quem
 * ainda precisa gerar vai para o fim. Gerar na hora pode levar dezenas
 * de segundos por tentativa e, com o motor ocupado gerando, nenhuma
 * outra programação (Natal, horário fixo, automático) falava — parecia
 * que as automáticas estavam demorando demais. A sem áudio é pré-gerada
 * em segundo plano e entra pronta na próxima vez.
 */
export function partitionReadyFirst<T extends { id: string }>(
  candidates: T[],
  readyIds: ReadonlySet<string>,
): T[] {
  const ready = candidates.filter((c) => readyIds.has(c.id));
  const notReady = candidates.filter((c) => !readyIds.has(c.id));
  return ready.length ? [...ready, ...notReady] : candidates;
}

/**
 * O Chrome dispara `pause` imediatamente ANTES de `ended` quando o
 * áudio termina naturalmente, com `audio.ended === true`. Tratar todo
 * `pause` como interrupção fazia uma fala que tocou inteira voltar
 * como falha: o Natal não gravava o relógio da repetição, tentava de
 * novo em 1 minuto (falando 3x em poucos minutos, sem respeitar os
 * 15), mostrava o erro vermelho de gerar voz mesmo tendo falado e
 * ainda segurava o anúncio automático das outras mensagens.
 * Só é interrupção de verdade (Parar voz/outra fala) se pausou antes
 * do fim.
 */
export function audioPauseIsNaturalEnd(
  ended: boolean,
  currentTime: number,
  duration: number,
): boolean {
  if (ended) return true;
  return Number.isFinite(duration) && duration > 0 && currentTime >= duration - 0.05;
}

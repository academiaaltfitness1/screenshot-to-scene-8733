/**
 * Horário fixo das mensagens faladas por dia da semana.
 *
 * Como o sistema sabe que é sábado: ele olha o calendário do computador
 * da recepção (a data de hoje) e pergunta o dia da semana — no JavaScript,
 * `getDay()` devolve 0 para domingo, 1 para segunda, ..., 5 para sexta e
 * 6 para sábado. Cada mensagem guarda os dias em que pode tocar
 * (`days`); no horário dela, só anuncia se o dia de hoje estiver na lista.
 * Assim o fechamento de sábado (13:45, bom final de semana) nunca toca
 * na semana, e o de segunda a sexta (22:45) nunca toca no sábado.
 * Mensagem antiga, sem `days`, continua tocando todo dia como antes.
 *
 * Repetições do fechamento: o mesmo aviso toca de novo 5 e 10 minutos
 * depois do horário dele (semana 22:45, 22:50 e 22:55; sábado 13:45,
 * 13:50 e 13:55), porque às vezes o pessoal esquece e continua
 * treinando. A mensagem de encerramento das 23:00/14:00 é outra, com
 * texto próprio. Se Ademar mudar o horário do aviso, as repetições
 * acompanham (são minutos depois dele, não horários soltos).
 */
export type ScheduledPreset = {
  daily: boolean;
  time: string;
  /** Dias da semana em que toca: 0=domingo ... 6=sábado. Sem a lista, todo dia. */
  days?: number[];
  /** Repete a mesma mensagem estes minutos depois do horário (ex.: [5, 10]). */
  repeatAfterMinutes?: number[];
  /** Repete sozinha a cada X minutos (ex.: Natal a cada 20). 0/ausente = desligado. */
  repeatEveryMinutes?: number;
};

export const DIAS_SEMANA = [
  { dia: 1, curto: "Seg", nome: "segunda" },
  { dia: 2, curto: "Ter", nome: "terça" },
  { dia: 3, curto: "Qua", nome: "quarta" },
  { dia: 4, curto: "Qui", nome: "quinta" },
  { dia: 5, curto: "Sex", nome: "sexta" },
  { dia: 6, curto: "Sáb", nome: "sábado" },
  { dia: 0, curto: "Dom", nome: "domingo" },
] as const;

export const SEGUNDA_A_SEXTA = [1, 2, 3, 4, 5];
export const SABADO = [6];

/** A mensagem pode tocar neste dia da semana? (0=domingo ... 6=sábado) */
export function tocaNoDia(preset: ScheduledPreset, diaDaSemana: number): boolean {
  if (!Array.isArray(preset.days)) return true;
  return preset.days.includes(diaDaSemana);
}

function minutosDoHorario(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2]);
  return total >= 0 && total < 24 * 60 ? total : null;
}

function formataMinutos(total: number): string {
  const t = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Horários em que a mensagem toca: o dela e cada repetição (ex.: 22:45, 22:50, 22:55). */
export function horariosDoPreset(preset: ScheduledPreset): string[] {
  const base = minutosDoHorario(preset.time || "");
  if (base == null) return preset.time ? [preset.time] : [];
  const offsets = [0, ...(preset.repeatAfterMinutes ?? [])]
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  return [...new Set(offsets.map((n) => formataMinutos(base + n)))];
}

/** Está na hora de anunciar esta mensagem agora? Vale para o horário e para cada repetição. */
export function estaNaHora(preset: ScheduledPreset, agora: Date): boolean {
  if (!preset.daily || !preset.time) return false;
  const base = minutosDoHorario(preset.time);
  if (base == null) return false;
  const hhmm = `${String(agora.getHours()).padStart(2, "0")}:${String(agora.getMinutes()).padStart(2, "0")}`;
  const offsets = [0, ...(preset.repeatAfterMinutes ?? [])].filter(
    (n) => Number.isFinite(n) && n >= 0,
  );
  return offsets.some((offset) => {
    const total = base + offset;
    if (formataMinutos(total) !== hhmm) return false;
    // Repetição que passa da meia-noite pertence ao dia do horário base.
    const diaDoHorarioBase = (agora.getDay() - Math.floor(total / (24 * 60)) + 7) % 7;
    return tocaNoDia(preset, diaDoHorarioBase);
  });
}

/** Texto curto dos dias para mostrar na tela: "segunda a sexta", "sábado", "todo dia". */
export function rotuloDias(preset: ScheduledPreset): string {
  if (!Array.isArray(preset.days) || preset.days.length === 7) return "todo dia";
  if (preset.days.length === 0) return "nenhum dia marcado";
  const nomes = DIAS_SEMANA.filter((d) => preset.days!.includes(d.dia)).map((d) => d.nome);
  if (nomes.join(",") === "segunda,terça,quarta,quinta,sexta") return "segunda a sexta";
  return nomes.join(", ");
}

/** Repetição própria da mensagem (ex.: Natal a cada 20 minutos, separado
 *  do anúncio automático de 15 em 15 das outras): devida quando já passou
 *  o intervalo desde a última vez que ela falou. Sem registro anterior,
 *  não fala na abertura — a contagem começa quando o ALT abre. */
export function repeticaoDevida(preset: ScheduledPreset, ultimaVezMs: number, agoraMs: number): boolean {
  const minutos = Number(preset.repeatEveryMinutes) || 0;
  if (minutos <= 0 || !ultimaVezMs) return false;
  // Registro no futuro (relógio acertado para trás): não dispara fora
  // de hora; o motor regrava o relógio dela para agora e a contagem
  // recomeça no intervalo configurado.
  if (ultimaVezMs > agoraMs) return false;
  return agoraMs - ultimaVezMs >= Math.max(1, minutos) * 60_000;
}

/**
 * Anúncio automático geral devido?
 *
 * O relógio dele é SÓ dele: conta desde a última vez que o próprio
 * automático falou (`ultimoAutomaticoMs`). Repetição própria (Natal de
 * 15 em 15) e horário fixo NÃO zeram esse relógio — era o defeito de
 * 22/12: cada fala do Natal empurrava o automático para daqui a
 * 25 minutos, e com o Natal falando a cada 15 o automático nunca
 * vencia o intervalo e nenhuma outra mensagem saía.
 *
 * A única espera a mais é um respiro curto depois de qualquer anúncio
 * (`ultimoAnuncioMs`): se o Natal acabou de falar, o automático devido
 * espera 1 minuto em vez de emendar uma fala na outra — sem perder a
 * vez, porque o intervalo dele continua vencido.
 */
export function anuncioAutomaticoDevido(opcoes: {
  ligado: boolean;
  intervaloMinutos: number;
  ultimoAutomaticoMs: number;
  ultimoAnuncioMs: number;
  agoraMs: number;
}): boolean {
  if (!opcoes.ligado) return false;
  const intervaloMs = Math.max(5, opcoes.intervaloMinutos) * 60_000;
  // Relógio vazio NÃO é devido: a contagem nasce na abertura e o
  // automático só fala depois do intervalo configurado (era uma das
  // falas da rajada ao reabrir em 22/12). Ligar o automático na mão
  // grava o relógio já vencido, então continua falando na hora.
  // Registro no futuro também não dispara fora de hora: o motor
  // regrava o relógio para agora.
  if (!opcoes.ultimoAutomaticoMs || opcoes.ultimoAutomaticoMs > opcoes.agoraMs) return false;
  if (opcoes.agoraMs - opcoes.ultimoAutomaticoMs < intervaloMs) return false;
  return respiroRespeitado(opcoes.ultimoAnuncioMs, opcoes.agoraMs);
}

/**
 * Chave do relógio do anúncio automático.
 *
 * A chave antiga ("alt-gym-messages-last-auto") ficou envenenada: até
 * 22/12, cada fala da repetição própria (Natal de 15 em 15) e do
 * horário fixo gravava nela como se o automático tivesse falado.
 * Mesmo depois de separar os relógios, o valor guardado continuava
 * empurrando o automático de 25 minutos para frente — o Natal falava
 * certinho e nenhuma outra mensagem saía. A chave nova nasce vazia:
 * sem registro, o automático está devido (respeitado o respiro de
 * 1 minuto depois de qualquer fala) e a partir da primeira fala dele
 * o relógio passa a ser só dele.
 */
export const CHAVE_RELOGIO_AUTOMATICO = "alt-gym-messages-last-auto-v2";

/** Horário fixo pendente: fica guardado até a voz tocar de verdade. */
export type PendingDaily = { presetId: string; dailyKey: string; expiresAt: number };

/**
 * Fila de horários fixos pendentes. Antes era um espaço só: duas
 * mensagens no mesmo minuto (ou uma esperando nova tentativa quando
 * outra vencia) — a segunda sobrescrevia a primeira e ela nunca
 * falava. Agora cada uma entra na fila, sem duplicar a mesma.
 */
export function enqueuePendingDaily(
  fila: PendingDaily[],
  item: PendingDaily,
  jaFalou: readonly string[] = [],
): PendingDaily[] {
  if (jaFalou.includes(item.dailyKey)) return fila;
  if (fila.some((p) => p.dailyKey === item.dailyKey)) return fila;
  return [...fila, item];
}

/** Tira da fila o vencido, o já falado e o registro malformado. */
export function prunePendingDaily(
  fila: unknown,
  agoraMs: number,
  jaFalou: readonly string[] = [],
): PendingDaily[] {
  if (!Array.isArray(fila)) return [];
  const vistos = new Set<string>();
  return fila.filter((p): p is PendingDaily => {
    if (!p || typeof p !== "object") return false;
    const item = p as Partial<PendingDaily>;
    if (typeof item.presetId !== "string" || typeof item.dailyKey !== "string") return false;
    if (typeof item.expiresAt !== "number" || item.expiresAt < agoraMs) return false;
    if (jaFalou.includes(item.dailyKey) || vistos.has(item.dailyKey)) return false;
    vistos.add(item.dailyKey);
    return true;
  });
}

/** Respiro mínimo entre QUAISQUER anúncios automáticos (horário fixo,
 *  repetição própria e automático geral): no máximo uma fala
 *  automática por minuto, mesmo ao reabrir com várias devidas. Antes
 *  o respiro só valia para o automático geral e, ao reabrir, pendente
 *  + Natal + automático falavam um atrás do outro (22/12). */
export const RESPIRO_ENTRE_ANUNCIOS_MS = 60_000;

export function respiroRespeitado(ultimoAnuncioMs: number, agoraMs: number): boolean {
  if (!ultimoAnuncioMs || ultimoAnuncioMs > agoraMs) return true;
  return agoraMs - ultimoAnuncioMs >= RESPIRO_ENTRE_ANUNCIOS_MS;
}

/** Vencido há pelo menos dois intervalos inteiros: o programa ficou
 *  fechado e perdeu ciclos. Não fala fora de hora ao reabrir — o
 *  relógio volta para agora e a próxima sai no intervalo configurado.
 *  Vencido há menos de dois intervalos (tick atrasado, janela atrás)
 *  continua devido normalmente. */
export function vencidoDemais(ultimaVezMs: number, intervaloMinutos: number, agoraMs: number): boolean {
  if (!ultimaVezMs || ultimaVezMs > agoraMs) return false;
  return agoraMs - ultimaVezMs >= 2 * Math.max(1, intervaloMinutos) * 60_000;
}

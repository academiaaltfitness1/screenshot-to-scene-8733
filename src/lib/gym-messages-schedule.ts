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
 */
export type ScheduledPreset = {
  daily: boolean;
  time: string;
  /** Dias da semana em que toca: 0=domingo ... 6=sábado. Sem a lista, todo dia. */
  days?: number[];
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

/** Está na hora de anunciar esta mensagem agora? */
export function estaNaHora(preset: ScheduledPreset, agora: Date): boolean {
  if (!preset.daily || !preset.time) return false;
  const hhmm = `${String(agora.getHours()).padStart(2, "0")}:${String(agora.getMinutes()).padStart(2, "0")}`;
  return preset.time === hhmm && tocaNoDia(preset, agora.getDay());
}

/** Texto curto dos dias para mostrar na tela: "segunda a sexta", "sábado", "todo dia". */
export function rotuloDias(preset: ScheduledPreset): string {
  if (!Array.isArray(preset.days) || preset.days.length === 7) return "todo dia";
  if (preset.days.length === 0) return "nenhum dia marcado";
  const nomes = DIAS_SEMANA.filter((d) => preset.days!.includes(d.dia)).map((d) => d.nome);
  if (nomes.join(",") === "segunda,terça,quarta,quinta,sexta") return "segunda a sexta";
  return nomes.join(", ");
}

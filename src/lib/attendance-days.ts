// Frequência do aluno contada por DIA, não por digitação na catraca.
//
// Regra do Ademar: entrada e saída no mesmo dia = UMA frequência. Ir ao
// carro e voltar, digitar de novo ou liberação extra no mesmo dia não
// aumenta a conta — senão o aluno acumula frequências que não veio e
// pede troca de treino antes da hora. O dia é o dia da academia
// (America/Sao_Paulo), não o dia em UTC nem o do aparelho.

export interface AttendanceRow {
  direction: string | null;
  allowed: boolean | null;
  occurred_at: string;
}

export interface AttendanceDay {
  /** Dia da academia, AAAA-MM-DD. */
  day: string;
  /** Primeira entrada autorizada do dia (ISO), se houver. */
  firstEntry: string | null;
  /** Última saída autorizada do dia (ISO), se houver. */
  lastExit: string | null;
  /** Passagens autorizadas naquele dia (só para mostrar, não conta). */
  passages: number;
}

const dayFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Dia da academia (AAAA-MM-DD) de um instante ISO. */
export function gymDay(iso: string): string {
  return dayFmt.format(new Date(iso));
}

/**
 * Agrupa as passagens autorizadas por dia da academia, do mais recente
 * para o mais antigo. Cada dia da lista vale UMA frequência, tenha ele
 * uma passagem ou dez. Passagem não autorizada não conta frequência.
 */
export function attendanceDays(rows: AttendanceRow[]): AttendanceDay[] {
  const byDay = new Map<string, AttendanceDay>();
  for (const row of rows) {
    if (!row.allowed || !row.occurred_at) continue;
    const day = gymDay(row.occurred_at);
    let entry = byDay.get(day);
    if (!entry) {
      entry = { day, firstEntry: null, lastExit: null, passages: 0 };
      byDay.set(day, entry);
    }
    entry.passages += 1;
    if (row.direction === "saida") {
      if (!entry.lastExit || row.occurred_at > entry.lastExit) entry.lastExit = row.occurred_at;
    } else if (!entry.firstEntry || row.occurred_at < entry.firstEntry) {
      entry.firstEntry = row.occurred_at;
    }
  }
  return [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));
}

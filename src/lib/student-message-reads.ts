// "Li, fechar" do ALT Aluno: mensagem lida some da caixa e o contador
// zera para aquele aluno, sem apagar nada do banco e sem tocar na
// promoção/player fixo. Mensagem nova (outro id) volta a aparecer.
// Alerta de mensalidade é cobrança ativa: marcar lido esconde só aquela
// etapa (faltam 3/2/1, vence hoje, atraso de hoje); no dia seguinte, se
// ainda não pagou, ele volta. Pagou, some de vez pela regra de sempre.

export function billingAlertReadKey(billId: string, days: number): string {
  return `cobranca:${billId}:${days}`;
}

export function parseReadKeys(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function unreadMessages<T extends { id: string }>(messages: T[], readKeys: Iterable<string>): T[] {
  const read = new Set(readKeys);
  return messages.filter((m) => !read.has(m.id));
}

export function studentReadsStorageKey(studentId: string): string {
  return `alt-aluno-mensagens-lidas:${studentId}`;
}

// Alertas automáticos do ALT Aluno, calculados na abertura do aplicativo:
// somem sozinhos quando a situação se resolve, sem ninguém apagar nada.
// - Ausência de 7 dias: some quando o aluno volta e passa na catraca.
// - Mensalidade: faltando 3, 2, 1 dia, vence hoje e atraso, com a chave
//   Pix na mensagem para pagar antecipado; some ao pagar.

export interface AlertBill {
  id: string;
  description: string;
  amount: number;
  due_date: string;
  paid_at: string | null;
}

const DAY_MS = 86400000;

export function dueDaysFrom(date: string, today = new Date()) {
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const due = new Date(date + "T00:00:00");
  return Math.round((due.getTime() - start.getTime()) / DAY_MS);
}

/** A mensagem de ausência continua valendo? Só enquanto ele não voltou:
 * passou na catraca depois do disparo (ou treinou há menos de 7 dias),
 * ela some sozinha. Se sumir de novo, um novo disparo aparece. */
export function absenceMessageStillValid(
  announcementCreatedAt: string | null | undefined,
  lastAttendanceAt: string | null | undefined,
  now = new Date(),
): boolean {
  if (!lastAttendanceAt) return true;
  const last = new Date(lastAttendanceAt).getTime();
  if (Number.isNaN(last)) return true;
  if (announcementCreatedAt && last > new Date(announcementCreatedAt).getTime()) return false;
  return now.getTime() - last >= 7 * DAY_MS;
}

export interface BillingAlert {
  bill: AlertBill;
  days: number;
  title: string;
  text: string;
}

/** Um alerta só, o mais urgente: mensalidade em aberto faltando até
 * 3 dias, vencendo hoje ou em atraso. Pagou, some. */
export function billingAlert(bills: AlertBill[], today = new Date()): BillingAlert | null {
  const open = bills
    .filter((b) => !b.paid_at)
    .map((bill) => ({ bill, days: dueDaysFrom(bill.due_date, today) }))
    .filter((item) => item.days <= 3)
    .sort((a, b) => a.days - b.days);
  const urgent = open[0];
  if (!urgent) return null;
  const { bill, days } = urgent;
  const when = new Date(bill.due_date + "T12:00:00").toLocaleDateString("pt-BR");
  const amount = "R$ " + Number(bill.amount).toFixed(2).replace(".", ",");
  if (days > 0) {
    const falta = days === 1 ? "Falta 1 dia" : `Faltam ${days} dias`;
    return {
      bill, days,
      title: "Sua mensalidade está chegando",
      text: `${falta} para o vencimento da sua mensalidade (${when}, ${amount}). ` +
        "Se quiser, já pode pagar antecipado pelo Pix abaixo e enviar o comprovante na aba Pagamentos.",
    };
  }
  if (days === 0) {
    return {
      bill, days,
      title: "Sua mensalidade vence hoje",
      text: `Hoje é o vencimento da sua mensalidade (${amount}). Pague pelo Pix abaixo e envie o comprovante ` +
        "na aba Pagamentos para manter seu acesso liberado e evitar taxas de rematrícula.",
    };
  }
  const atraso = Math.abs(days) === 1 ? "1 dia" : `${Math.abs(days)} dias`;
  return {
    bill, days,
    title: "Mensalidade em atraso",
    text: `Sua mensalidade venceu em ${when} (${amount}) e está em atraso há ${atraso}. ` +
      "Regularize pelo Pix abaixo e envie o comprovante na aba Pagamentos para voltar a treinar sem interrupção.",
  };
}

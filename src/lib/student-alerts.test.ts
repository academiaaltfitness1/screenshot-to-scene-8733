import { describe, expect, it } from "vitest";
import { absenceMessageStillValid, billingAlert, type AlertBill } from "./student-alerts";

const today = new Date("2026-12-19T12:00:00");
const bill = (due_date: string, paid_at: string | null = null): AlertBill => ({
  id: due_date, description: "Mensalidade", amount: 70, due_date, paid_at,
});

describe("ausência de 7 dias some ao voltar", () => {
  it("sem voltar, continua", () => {
    expect(absenceMessageStillValid("2026-12-19T08:00:00", "2026-12-10T08:00:00", today)).toBe(true);
    expect(absenceMessageStillValid("2026-12-19T08:00:00", null, today)).toBe(true);
  });
  it("passou na catraca depois do disparo, some", () => {
    expect(absenceMessageStillValid("2026-12-19T08:00:00", "2026-12-19T09:00:00", today)).toBe(false);
  });
  it("treinou há menos de 7 dias, some", () => {
    expect(absenceMessageStillValid("2026-12-19T08:00:00", "2026-12-18T08:00:00", today)).toBe(false);
  });
});

describe("alerta automático de mensalidade", () => {
  it("faltando 3, 2, 1 dia avisa para antecipar", () => {
    expect(billingAlert([bill("2026-12-22")], today)?.text).toContain("Faltam 3 dias");
    expect(billingAlert([bill("2026-12-21")], today)?.text).toContain("Faltam 2 dias");
    expect(billingAlert([bill("2026-12-20")], today)?.text).toContain("Falta 1 dia");
  });
  it("vence hoje e atraso", () => {
    expect(billingAlert([bill("2026-12-19")], today)?.title).toContain("vence hoje");
    expect(billingAlert([bill("2026-12-17")], today)?.text).toContain("atraso há 2 dias");
  });
  it("longe do vencimento ou paga não avisa; um alerta só, o mais urgente", () => {
    expect(billingAlert([bill("2026-12-26")], today)).toBeNull();
    expect(billingAlert([bill("2026-12-19", "2026-12-19")], today)).toBeNull();
    expect(billingAlert([bill("2026-12-22"), bill("2026-12-18")], today)?.days).toBe(-1);
  });
});

import { describe, expect, it } from "vitest";
import { dedupePlans, duplicateFlyerPlans, installmentBreakdown, resolvePlan } from "./plans";

const plan = (id: string, name: string, modality: string, months: number, price: number, active = true) => ({
  id, name, modality, months, price, active,
});

describe("planos do panfleto sem repetidos", () => {
  it("semestral com valor total some e fica o de 59,90/mes", () => {
    const plans = [
      plan("old", "Semestral", "Musculação", 6, 359.4),
      plan("new", "Semestral — 1 modalidade", "1 modalidade", 6, 59.9),
      plan("anual-old", "Anual", "Musculação", 12, 658.8),
      plan("anual", "Anual — 1 modalidade", "1 modalidade", 12, 54.9),
      plan("mensal", "Mensal — 1 modalidade", "1 modalidade", 1, 70),
      plan("combo", "Combo mensal — 2 modalidades", "2 modalidades", 1, 120),
      plan("combo-anual", "Combo anual — 2 modalidades", "2 modalidades", 12, 105),
      plan("master", "Master — todas as modalidades", "Todas as modalidades", 1, 180),
    ];
    const deduped = dedupePlans(plans);
    expect(deduped.map((p) => p.id)).toEqual(["mensal", "new", "anual", "combo", "combo-anual", "master"]);
    expect(duplicateFlyerPlans(plans).map((p) => p.id)).toEqual(["old", "anual-old"]);
    expect(resolvePlan(plans, "old")?.id).toBe("new");
  });

  it("plano personalizado com outro preco continua aparecendo", () => {
    const plans = [
      plan("new", "Semestral — 1 modalidade", "1 modalidade", 6, 59.9),
      plan("promo", "Semestral promocional", "Musculação", 6, 49.9),
    ];
    expect(dedupePlans(plans).map((p) => p.id)).toContain("promo");
  });
});

describe("conta da matricula", () => {
  it("semestral: primeira 69,90 e restante 5x 59,90", () => {
    expect(installmentBreakdown(59.9, 6, 10)).toEqual({ first: 69.9, restCount: 5, restEach: 59.9, total: 369.4 });
  });

  it("anual: primeira 64,90 e restante 11x 54,90", () => {
    const b = installmentBreakdown(54.9, 12, 10);
    expect(b.first).toBeCloseTo(64.9);
    expect(b.restCount).toBe(11);
    expect(b.restEach).toBe(54.9);
    expect(b.total).toBeCloseTo(668.8);
  });

  it("renovacao sem taxa nao cobra matricula de novo", () => {
    expect(installmentBreakdown(59.9, 6, 0).first).toBe(59.9);
  });
});

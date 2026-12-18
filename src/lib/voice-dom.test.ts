import { describe, expect, it } from "vitest";
import { matchSpokenFieldLabel, scoreVoiceButtonLabel } from "./voice-dom";

// O que ele está vendo na tela de planos/matrículas, falado pelo nome.
describe("campo visível pelo nome falado", () => {
  it("modalidade, plano e valor da matrícula", () => {
    expect(matchSpokenFieldLabel("modalidade musculação", "Modalidade")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("plano mensal", "Plano")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("valor setenta", "Valor mensal (R$)")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("valor mensal setenta", "Valor mensal (R$)")).toMatchObject({ consumed: 2 });
    expect(matchSpokenFieldLabel("taxa de matrícula dez", "Taxa de matrícula (R$)")).toMatchObject({ consumed: 3 });
    expect(matchSpokenFieldLabel("taxa dez", "Taxa de matrícula (R$)")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("início hoje", "Início")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("vencimento", "Vencimento")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("forma de pagamento pix", "Forma de pagamento")).toMatchObject({ consumed: 3 });
    expect(matchSpokenFieldLabel("forma pix", "Forma de pagamento")).toMatchObject({ consumed: 1 });
    expect(matchSpokenFieldLabel("já foi pago", "Já foi pago (1ª parcela)")).toBeTruthy();
    expect(matchSpokenFieldLabel("todas as parcelas já pagas", "Todas as 12 parcelas já pagas (plano anual pago)")).toBeTruthy();
  });

  it("não casa campo errado", () => {
    expect(matchSpokenFieldLabel("data de nascimento", "Data de vencimento")).toBeNull();
    expect(matchSpokenFieldLabel("modalidade musculação", "Plano")).toBeNull();
  });
});

describe("botão/aba visível pelo nome falado", () => {
  it("abas e botões do cadastro e de pagamentos", () => {
    expect(scoreVoiceButtonLabel("matrícula", "Matrícula")).toBe(100);
    expect(scoreVoiceButtonLabel("pagamentos", "Pagamentos")).toBe(100);
    expect(scoreVoiceButtonLabel("renovar", "Renovar plano atual")).toBeGreaterThanOrEqual(78);
    expect(scoreVoiceButtonLabel("lançar", "Lançar")).toBe(100);
    expect(scoreVoiceButtonLabel("mais opções", "Mais opções")).toBe(100);
    expect(scoreVoiceButtonLabel("excluir", "Excluir 3 marcadas")).toBeGreaterThanOrEqual(78);
    expect(scoreVoiceButtonLabel("confirmar", "Confirmar")).toBe(100);
    expect(scoreVoiceButtonLabel("musculação", "Musculação + Muay Thai")).toBeGreaterThanOrEqual(78);
    expect(scoreVoiceButtonLabel("mensal", "Mensal — R$ 70,00/mês")).toBeGreaterThanOrEqual(78);
  });
});

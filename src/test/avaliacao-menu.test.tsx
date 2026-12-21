import { readFileSync } from "node:fs";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { handleAssessmentEnter } from "@/components/app/BodyMoveFields";

// Regressão 21/12/2026: Ademar publicou, deu Ctrl+F5 e a avaliação continuou
// igual, sem Enter e sem voz. Causa: existem duas telas de avaliação na
// recepção — a aba dentro do cadastro do aluno (atualizada) e a tela do
// menu Avaliação Física /avaliacao (formulário antigo, sem BodyMove).
// As duas precisam ter o mesmo formulário BodyMove, Enter e voz.
describe("Avaliação do menu (recepção)", () => {
  it("usa o mesmo BodyMove com Enter e botão de voz da aba do cadastro", () => {
    const src = readFileSync("src/routes/_authenticated/avaliacao.tsx", "utf8");
    expect(src).toContain("AssessmentVoiceButton");
    expect(src).toContain("handleAssessmentEnter");
    expect(src).toContain("BodyMoveFields");
    expect(src).toContain("BodyCompositionPanel");
    expect(src).toContain("data-assessment-form");
    expect(src).toContain("data-assessment-save");
  });

  it("Enter avança para o próximo campo sem salvar", () => {
    render(
      <div data-assessment-form onKeyDown={handleAssessmentEnter}>
        <label>Peso corporal (kg)<input defaultValue="65" /></label>
        <label>Altura (cm)<input defaultValue="" /></label>
        <button data-assessment-save>Salvar avaliação</button>
      </div>,
    );
    const inputs = document.querySelectorAll("input");
    // jsdom não faz layout: finge tamanho para o filtro de campos visíveis.
    inputs.forEach((el) => {
      el.getBoundingClientRect = () =>
        ({ width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      el.scrollIntoView = () => {};
    });
    inputs[0].focus();
    fireEvent.keyDown(inputs[0], { key: "Enter" });
    expect(document.activeElement).toBe(inputs[1]);
  });
});

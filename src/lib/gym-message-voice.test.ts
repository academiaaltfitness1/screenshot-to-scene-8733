import { describe, expect, it } from "vitest";
import { autoCandidateOrder, presetVoicePlan } from "./gym-message-voice";

describe("voz da mensagem pronta", () => {
  it("texto padrão usa a gravação, sem gerar", () => {
    expect(presetVoicePlan("frase padrão", "frase padrão", true)).toBe("recorded");
  });

  it("Natal editado tenta gerar e cai para a gravação se falhar", () => {
    const padrao = "dias 21, 22 e 23 de dezembro aberto normalmente";
    const editado = "dias 22 e 23 de dezembro aberto normalmente";
    expect(presetVoicePlan(editado, padrao, true)).toBe("generated-then-recorded");
  });

  it("mensagem nova sem gravação só gera", () => {
    expect(presetVoicePlan("frase nova", undefined, false)).toBe("generated");
  });
});

describe("fila do anúncio automático", () => {
  const presets = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("escolhida primeiro, outras depois para tentar se ela falhar", () => {
    expect(autoCandidateOrder(presets, "b", "a").map((p) => p.id)).toEqual(["b", "a", "c"]);
  });

  it("última falada não abre a fila havendo outra", () => {
    expect(autoCandidateOrder(presets, "a", "a").map((p) => p.id)).toEqual(["b", "c", "a"]);
  });
});

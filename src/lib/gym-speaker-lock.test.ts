import { describe, expect, test } from "bun:test";
import { canClaimSpeakerLock, isAutomaticSpeakerDevice } from "./gym-speaker-lock";

const agora = 1_000_000;

describe("trava do alto-falante entre janelas da recepção", () => {
  test("sem trava, trava minha ou vencida: assume", () => {
    expect(canClaimSpeakerLock(null, "programa", agora, true)).toBe(true);
    expect(canClaimSpeakerLock({ id: "programa", at: agora, visible: true }, "programa", agora, true)).toBe(true);
    expect(canClaimSpeakerLock({ id: "aba", at: agora - 15_000, visible: true }, "programa", agora, true)).toBe(true);
  });

  test("janela visível assume de janela escondida que renovava a trava", () => {
    // Era o caso dele: programa aberto com música tocando, outra janela
    // escondida segurando o alto-falante e nenhuma mensagem falando.
    expect(canClaimSpeakerLock({ id: "aba", at: agora, visible: false }, "programa", agora, true)).toBe(true);
    // Trava de versão antiga, sem marca de visível: também assume.
    expect(canClaimSpeakerLock({ id: "aba", at: agora }, "programa", agora, true)).toBe(true);
  });

  test("entre duas visíveis a primeira continua dona, sem falar duplicado", () => {
    expect(canClaimSpeakerLock({ id: "aba", at: agora, visible: true }, "programa", agora, true)).toBe(false);
  });

  test("janela escondida não rouba a trava de ninguém", () => {
    expect(canClaimSpeakerLock({ id: "aba", at: agora, visible: false }, "programa", agora, false)).toBe(false);
    expect(canClaimSpeakerLock({ id: "aba", at: agora, visible: true }, "programa", agora, false)).toBe(false);
  });
});

describe("alto-falante automático, sem quadradinho manual", () => {
  test("computador da recepção já abre como alto-falante", () => {
    expect(isAutomaticSpeakerDevice({ phoneLike: false, studentScreen: false })).toBe(true);
  });
  test("celular nunca é o alto-falante da academia", () => {
    expect(isAutomaticSpeakerDevice({ phoneLike: true, studentScreen: false })).toBe(false);
  });
  test("tela do aluno (monitor 2) nunca fala", () => {
    expect(isAutomaticSpeakerDevice({ phoneLike: false, studentScreen: true })).toBe(false);
  });
});

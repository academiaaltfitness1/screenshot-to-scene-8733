import { describe, expect, it } from "vitest";
import {
  canAnswerGymMessagesConfigRequest,
  canEditGymMessagesConfig,
  canRepublishKnownManualConfig,
  canRunGymAnnouncements,
  dedupePresetsById,
  gymMessagesConfigBody,
  latestGymMessagesConfig,
  nextGymMessagesConfigRevision,
  parseGymMessagesConfig,
  shouldApplySharedConfig,
  shouldPublishGymMessagesConfig,
  validPresets,
} from "./gym-messages-config-sync";

const config = { volume: 370, autoEnabled: true, intervalMinutes: 15, presets: [{ id: "natal-2026" }] };

describe("configuração compartilhada das Mensagens", () => {
  it("vai e volta pelo registro interno, escondido de Promoções", () => {
    const body = gymMessagesConfigBody(config, 123);
    expect(body).toContain("[[ALT_GYM_MESSAGES_CONFIG]]");
    expect(parseGymMessagesConfig(body)).toEqual({ configAt: 123, config });
  });

  it("ignora registro de outra coisa e corpo quebrado", () => {
    expect(parseGymMessagesConfig("[[ALT_MSG:admin]] [[ALT_PLAYLIST]] {}")).toBeNull();
    expect(parseGymMessagesConfig("[[ALT_GYM_MESSAGES_CONFIG]] {quebrado")).toBeNull();
    expect(parseGymMessagesConfig(null)).toBeNull();
  });

  it("vale a mais nova, não a primeira da lista", () => {
    const antiga = gymMessagesConfigBody({ ...config, volume: 400 }, 100);
    const nova = gymMessagesConfigBody(config, 200);
    expect(latestGymMessagesConfig([antiga, nova])?.configAt).toBe(200);
    expect(latestGymMessagesConfig([nova, antiga])?.config).toEqual(config);
  });

  it("aparelho novo sem configuração guardada entra já com a programada", () => {
    expect(shouldApplySharedConfig(200, 0, false)).toBe(true);
    expect(shouldApplySharedConfig(200, 100)).toBe(true);
    expect(shouldApplySharedConfig(100, 200)).toBe(false);
    expect(shouldApplySharedConfig(200, 200)).toBe(false);
    expect(shouldApplySharedConfig(0, 0, false)).toBe(false);
  });

  it("configuração local sem revisão registrada nunca é sobrescrita", () => {
    // Recepção com a programação ajustada manualmente antes da trava de
    // revisão (configAt 0): registro compartilhado, por mais novo que
    // pareça, não desfaz automático de 15, horário fixo nem Natal.
    expect(shouldApplySharedConfig(999_999, 0, true)).toBe(false);
    expect(shouldApplySharedConfig(999_999, 0)).toBe(false);
  });

  it("revisão manual é monotônica mesmo com relógio atrasado", () => {
    expect(nextGymMessagesConfigRevision(1_000, 500, 800)).toBe(1_000);
    expect(nextGymMessagesConfigRevision(100, 500, 800)).toBe(801);
    expect(nextGymMessagesConfigRevision(100, 900, 800)).toBe(901);
  });

  it("só alteração manual do administrador publica", () => {
    expect(shouldPublishGymMessagesConfig(true, true)).toBe(true);
    expect(shouldPublishGymMessagesConfig(true, false)).toBe(false);
    expect(shouldPublishGymMessagesConfig(false, true)).toBe(false);
  });

  it("sem seed de configuração velha ou padrão", () => {
    expect(canRepublishKnownManualConfig(true, 123)).toBe(true);
    expect(canRepublishKnownManualConfig(true, 0)).toBe(false);
    expect(canRepublishKnownManualConfig(false, 123)).toBe(false);
    expect(canAnswerGymMessagesConfigRequest(true, 123)).toBe(true);
    expect(canAnswerGymMessagesConfigRequest(true, 0)).toBe(false);
    expect(canAnswerGymMessagesConfigRequest(false, 123)).toBe(false);
  });

  it("anúncio não dispara com padrão de fábrica nem antes de conferir a compartilhada", () => {
    // Reabrir o programa: texto do Natal já editado (22 e 23) guardado,
    // mas o motor rodava antes de carregar e tocava o padrão (dia 21).
    expect(canRunGymAnnouncements(false, false)).toBe(false);
    expect(canRunGymAnnouncements(true, false)).toBe(false);
    expect(canRunGymAnnouncements(false, true)).toBe(false);
    expect(canRunGymAnnouncements(true, true)).toBe(true);
  });

  it("pronta duplicada do mesmo id nunca fala por cima da editada", () => {
    const editado = { id: "natal-2026", text: "dias 22 e 23" };
    const padrao = { id: "natal-2026", text: "dias 21, 22 e 23" };
    expect(dedupePresetsById([editado, padrao])).toEqual([editado]);
  });

  it("só administrador altera; professor só usa", () => {
    expect(canEditGymMessagesConfig(true)).toBe(true);
    expect(canEditGymMessagesConfig(false)).toBe(false);
  });
});

describe("configuração malformada não derruba a abertura", () => {
  it("item quebrado é ignorado e o resto continua valendo", () => {
    const presets = validPresets([
      { id: "natal-2026", text: "Natal 22 e 23" },
      null,
      "quebrado",
      { id: 7, text: "sem id válido" },
      { id: "sem-texto" },
      { id: "organizacao", text: "Guardem os pesos" },
    ]);
    expect(presets.map((p) => p.id)).toEqual(["natal-2026", "organizacao"]);
    expect(validPresets(null)).toEqual([]);
    expect(validPresets("quebrado")).toEqual([]);
  });
});

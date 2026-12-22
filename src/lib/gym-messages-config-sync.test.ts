import { describe, expect, it } from "vitest";
import {
  canEditGymMessagesConfig,
  gymMessagesConfigBody,
  latestGymMessagesConfig,
  parseGymMessagesConfig,
  shouldApplySharedConfig,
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

  it("conta nova sem configuração local entra já com a programada", () => {
    expect(shouldApplySharedConfig(200, 0)).toBe(true);
    expect(shouldApplySharedConfig(200, 100)).toBe(true);
    expect(shouldApplySharedConfig(100, 200)).toBe(false);
    expect(shouldApplySharedConfig(0, 0)).toBe(false);
  });

  it("só administrador altera; professor só usa", () => {
    expect(canEditGymMessagesConfig(true)).toBe(true);
    expect(canEditGymMessagesConfig(false)).toBe(false);
  });
});

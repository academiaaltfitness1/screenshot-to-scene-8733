import { describe, expect, it } from "vitest";
import { billingAlertReadKey, parseReadKeys, unreadMessages } from "./student-message-reads";

describe("mensagens lidas do ALT Aluno", () => {
  it("lida some da caixa e nova continua", () => {
    const msgs = [{ id: "a" }, { id: "b" }];
    expect(unreadMessages(msgs, ["a"])).toEqual([{ id: "b" }]);
    expect(unreadMessages(msgs, ["a", "b"])).toEqual([]);
  });
  it("cobrança lida é só daquela etapa: dia seguinte volta", () => {
    expect(billingAlertReadKey("bill1", 3)).not.toBe(billingAlertReadKey("bill1", 2));
    expect(billingAlertReadKey("bill1", 0)).not.toBe(billingAlertReadKey("bill1", -1));
    expect(billingAlertReadKey("bill1", -1)).not.toBe(billingAlertReadKey("bill1", -2));
  });
  it("guardado inválido não quebra", () => {
    expect(parseReadKeys(null)).toEqual([]);
    expect(parseReadKeys("não-json")).toEqual([]);
    expect(parseReadKeys('["a",3]')).toEqual(["a"]);
  });
});

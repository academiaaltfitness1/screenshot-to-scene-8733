import { describe, expect, it } from "vitest";
import { PARTNERS, checkinLogBody, checkinLogTitle, parseCheckinLog } from "./parceiros";

describe("parceiros de check-in", () => {
  it("tem os três parceiros com tela de validação da conta da academia", () => {
    expect(PARTNERS.map((p) => p.id)).toEqual(["wellhub", "totalpass", "gurupass"]);
    for (const p of PARTNERS) expect(p.validationUrl).toMatch(/^https:\/\//);
  });

  it("registro de validação nunca vai para o aluno (destino admin)", () => {
    const body = checkinLogBody("totalpass", "Carlos");
    expect(body).toContain("[[ALT_MSG:admin]]");
    expect(body).toContain("Carlos validou um check-in TotalPass");
  });

  it("lê o registro de volta com parceiro e texto limpo", () => {
    const parsed = parseCheckinLog(checkinLogTitle("wellhub"), checkinLogBody("wellhub", "Maria"));
    expect(parsed?.partnerId).toBe("wellhub");
    expect(parsed?.text).toBe("Maria validou um check-in Wellhub (Gympass).");
  });

  it("comunicado comum não vira registro de check-in", () => {
    expect(parseCheckinLog("Aviso", "Academia fechada no feriado")).toBeNull();
  });
});

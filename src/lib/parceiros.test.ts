import { describe, expect, it } from "vitest";
import {
  PARTNERS,
  checkinLogBody,
  checkinLogTitle,
  latestPartnerLinks,
  normalizePartnerValidationUrl,
  parseCheckinLog,
  parsePartnerLink,
  partnerLinkBody,
} from "./parceiros";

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

  it("endereço exato colado da recepção só vale se for do próprio parceiro", () => {
    expect(
      normalizePartnerValidationUrl("totalpass", "https://booking.totalpass.com/br/checkins"),
    ).toBe("https://booking.totalpass.com/br/checkins");
    expect(
      normalizePartnerValidationUrl("gurupass", "https://parceiros.gurupass.com.br/agenda"),
    ).toBe("https://parceiros.gurupass.com.br/agenda");
    expect(normalizePartnerValidationUrl("totalpass", "https://exemplo.com/br")).toBeNull();
    expect(normalizePartnerValidationUrl("gurupass", "http://parceiros.gurupass.com.br")).toBeNull();
    expect(
      normalizePartnerValidationUrl("totalpass", "https://usuario:senha@booking.totalpass.com/br"),
    ).toBeNull();
  });

  it("link guardado volta lido e o mais recente manda, sem ir para o aluno", () => {
    const body = partnerLinkBody("totalpass", "https://booking.totalpass.com/br/checkins");
    expect(body).toContain("[[ALT_MSG:admin]]");
    expect(parsePartnerLink(body)).toEqual({
      partnerId: "totalpass",
      url: "https://booking.totalpass.com/br/checkins",
    });
    const links = latestPartnerLinks([
      { body: partnerLinkBody("gurupass", "https://parceiros.gurupass.com.br/agenda") },
      { body: partnerLinkBody("gurupass", "https://parceiros.gurupass.com.br") },
      { body: "aviso comum" },
    ]);
    expect(links.gurupass).toBe("https://parceiros.gurupass.com.br/agenda");
  });

  it("comunicado comum não vira registro de check-in", () => {
    expect(parseCheckinLog("Aviso", "Academia fechada no feriado")).toBeNull();
  });
});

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
    // Endereços exatos das fotos da recepção (19/12/2026), igual ao Wellhub.
    expect(PARTNERS.find((p) => p.id === "totalpass")?.validationUrl).toBe(
      "https://booking.totalpass.com/br/check-ins",
    );
    expect(PARTNERS.find((p) => p.id === "gurupass")?.validationUrl).toBe(
      "https://parceiros.gurupass.com.br/",
    );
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

  it("endereço colado só vale se for do próprio parceiro e vira rota direta de check-in", () => {
    expect(
      normalizePartnerValidationUrl("totalpass", "https://booking.totalpass.com/br/checkins"),
    ).toBe("https://booking.totalpass.com/br/check-ins");
    expect(
      normalizePartnerValidationUrl("totalpass", "https://booking.totalpass.com/br/login?next=/br"),
    ).toBe("https://booking.totalpass.com/br/check-ins");
    expect(
      normalizePartnerValidationUrl("gurupass", "https://parceiros.gurupass.com.br/agenda"),
    ).toBe("https://parceiros.gurupass.com.br/");
    expect(
      normalizePartnerValidationUrl("gurupass", "https://parceiros.gurupass.com.br/login"),
    ).toBe("https://parceiros.gurupass.com.br/");
    expect(normalizePartnerValidationUrl("totalpass", "https://exemplo.com/br")).toBeNull();
    expect(
      normalizePartnerValidationUrl("gurupass", "http://parceiros.gurupass.com.br"),
    ).toBeNull();
    expect(
      normalizePartnerValidationUrl("totalpass", "https://usuario:senha@booking.totalpass.com/br"),
    ).toBeNull();
  });

  it("link guardado volta lido e o mais recente manda, sem ir para o aluno", () => {
    const body = partnerLinkBody("totalpass", "https://booking.totalpass.com/br/checkins");
    expect(body).toContain("[[ALT_MSG:admin]]");
    expect(parsePartnerLink(body)).toEqual({
      partnerId: "totalpass",
      url: "https://booking.totalpass.com/br/check-ins",
    });
    const links = latestPartnerLinks([
      { body: partnerLinkBody("gurupass", "https://parceiros.gurupass.com.br/agenda") },
      { body: partnerLinkBody("gurupass", "https://parceiros.gurupass.com.br") },
      { body: "aviso comum" },
    ]);
    expect(links.gurupass).toBe("https://parceiros.gurupass.com.br/");
  });

  it("endereço genérico antigo do TotalPass vira direto para check-ins", () => {
    const links = latestPartnerLinks([
      { body: partnerLinkBody("totalpass", "https://booking.totalpass.com/br") },
    ]);
    expect(links.totalpass).toBe("https://booking.totalpass.com/br/check-ins");
  });

  it("comunicado comum não vira registro de check-in", () => {
    expect(parseCheckinLog("Aviso", "Academia fechada no feriado")).toBeNull();
  });
});

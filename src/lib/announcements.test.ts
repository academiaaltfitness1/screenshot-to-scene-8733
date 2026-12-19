import { describe, expect, it } from "vitest";
import { cleanAnnouncementBody, isStudentAnnouncement } from "./announcements";

describe("tela Promoções só mostra promoção/comunicado do aluno", () => {
  it("promoção de verdade aparece", () => {
    expect(isStudentAnnouncement("Promoção de janeiro", "Matrícula grátis esta semana!")).toBe(true);
    expect(isStudentAnnouncement("Comunicado ALT FITNESS", "")).toBe(true);
    expect(isStudentAnnouncement("Vídeo novo", null)).toBe(true);
  });

  it("registro interno de playlist não aparece", () => {
    expect(
      isStudentAnnouncement(
        "Playlist da academia",
        '[[ALT_MSG:admin]] [[ALT_PLAYLIST]] {"v":1,"kind":"create"}',
      ),
    ).toBe(false);
    // Mesmo sem marcador, pelo título interno antigo.
    expect(isStudentAnnouncement("Playlist da academia", '{"v":1}')).toBe(false);
  });

  it("check-in validado e link de validação não aparecem", () => {
    expect(
      isStudentAnnouncement(
        "Check-in Wellhub validado",
        "[[ALT_MSG:admin]] [[ALT_CHECKIN:wellhub]] Maria validou um check-in Wellhub.",
      ),
    ).toBe(false);
    expect(
      isStudentAnnouncement(
        "Link de validação TotalPass",
        "[[ALT_MSG:admin]] [[ALT_CHECKIN_LINK:totalpass]] https://booking.totalpass.com/br/check-ins",
      ),
    ).toBe(false);
    expect(isStudentAnnouncement("Check-in Gurupass validado", "registro antigo")).toBe(false);
    expect(isStudentAnnouncement("Link de validação Gurupass", "registro antigo")).toBe(false);
  });

  it("mensagem direcionada com marcador não aparece crua", () => {
    const aluno = "[[ALT_MSG:aluno:123e4567-e89b-12d3-a456-426614174000]]";
    expect(isStudentAnnouncement("Sentimos sua falta", `${aluno} [[ALT_AUSENCIA:2026-12-12]] Olá!`)).toBe(false);
    expect(isStudentAnnouncement("Novo treino de Ademar", `${aluno} Olá! Nova periodização.`)).toBe(false);
    expect(isStudentAnnouncement("Resposta de Ademar", `${aluno} [[ALT_RESPOSTA_TROCA:abc]] Tirei o exercício.`)).toBe(false);
    expect(
      isStudentAnnouncement("Aviso da turma", "[[ALT_MSG:turma:123e4567-e89b-12d3-a456-426614174000]] Aula hoje"),
    ).toBe(false);
    expect(
      isStudentAnnouncement("Recado", "[[ALT_MSG:professor:123e4567-e89b-12d3-a456-426614174000]] Reunião"),
    ).toBe(false);
  });

  it("corpo exibido nunca carrega marcador técnico", () => {
    expect(cleanAnnouncementBody("[[ALT_MSG:admin]] [[ALT_PLAYLIST]] {}")).toBe("{}");
    expect(cleanAnnouncementBody("Promoção válida até sábado")).toBe("Promoção válida até sábado");
    expect(cleanAnnouncementBody(null)).toBe("");
  });
});

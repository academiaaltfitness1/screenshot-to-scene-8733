import { describe, expect, it } from "vitest";
import { absenceAnnouncement, selectAbsenceRecipients, type AbsenceStudent } from "./absence";
import { parseAltMessage } from "./professor";

const student = (patch: Partial<AbsenceStudent> = {}): AbsenceStudent => ({
  id: "11111111-1111-1111-1111-111111111111",
  name: "José Antônio",
  status: "ativo",
  valid_until: "2027-01-18",
  overdue_since: null,
  created_at: "2026-11-01T12:00:00.000Z",
  ...patch,
});
const now = new Date("2026-12-18T12:00:00.000Z");

describe("ausência automática de 7 dias", () => {
  it("identifica aluno regular sem frequência há uma semana", () => {
    const found = selectAbsenceRecipients(
      [student()],
      [{ student_id: student().id, occurred_at: "2026-12-11T12:00:00.000Z" }],
      [],
      now,
      "2026-12-18",
    );
    expect(found).toHaveLength(1);
    expect(found[0].daysAbsent).toBe(7);
  });

  it("não dispara antes de 7 dias nem para aluno irregular", () => {
    expect(selectAbsenceRecipients(
      [student()],
      [{ student_id: student().id, occurred_at: "2026-12-12T12:00:00.000Z" }],
      [],
      now,
      "2026-12-18",
    )).toHaveLength(0);
    expect(selectAbsenceRecipients(
      [student({ overdue_since: "2026-12-01" })],
      [{ student_id: student().id, occurred_at: "2026-12-01T12:00:00.000Z" }],
      [],
      now,
      "2026-12-18",
    )).toHaveLength(0);
  });

  it("não repete no mesmo período, mas dispara se voltou e sumiu de novo", () => {
    const previous = absenceAnnouncement(
      { student: student(), lastSeenAt: "2026-12-01T12:00:00.000Z", daysAbsent: 10 },
      "admin-id",
    );
    const existing = [{ body: previous.body, created_at: "2026-12-08T12:00:00.000Z" }];
    expect(selectAbsenceRecipients(
      [student()],
      [{ student_id: student().id, occurred_at: "2026-12-01T12:00:00.000Z" }],
      existing,
      now,
      "2026-12-18",
    )).toHaveLength(0);
    expect(selectAbsenceRecipients(
      [student()],
      [{ student_id: student().id, occurred_at: "2026-12-10T12:00:00.000Z" }],
      existing,
      new Date("2026-12-18T12:00:00.000Z"),
      "2026-12-18",
    )).toHaveLength(1);
  });

  it("mensagem vai direcionada e o marcador não aparece para o aluno", () => {
    const message = absenceAnnouncement(
      { student: student(), lastSeenAt: "2026-12-11T12:00:00.000Z", daysAbsent: 7 },
      "admin-id",
    );
    const parsed = parseAltMessage(message.body);
    expect(parsed.target).toEqual({ kind: "aluno", studentId: student().id });
    expect(parsed.text).toContain("Olá, José! Você está sumido");
    expect(parsed.text).not.toContain("ALT_AUSENCIA");
  });
});

import { describe, expect, it } from "vitest";
import {
  altMessageBody,
  announcementVisibleToStudent,
  parseAltMessage,
  parseVoiceWorkout,
} from "./professor";

describe("mensagem professor -> aluno sem expor contato", () => {
  it("direciona para um aluno e esconde dos outros", () => {
    const body = altMessageBody({ kind: "aluno", studentId: "11111111-1111-1111-1111-111111111111" }, "Bora treinar!");
    expect(parseAltMessage(body).text).toBe("Bora treinar!");
    expect(announcementVisibleToStudent(body, "11111111-1111-1111-1111-111111111111", [])).toBe(true);
    expect(announcementVisibleToStudent(body, "22222222-2222-2222-2222-222222222222", [])).toBe(false);
  });
  it("turma só para quem é da turma; admin/professor nunca para aluno", () => {
    const turma = altMessageBody({ kind: "turma", classId: "33333333-3333-3333-3333-333333333333" }, "Aula cancelada hoje");
    expect(announcementVisibleToStudent(turma, "x", ["33333333-3333-3333-3333-333333333333"])).toBe(true);
    expect(announcementVisibleToStudent(turma, "x", [])).toBe(false);
    expect(announcementVisibleToStudent(altMessageBody({ kind: "admin" }, "atenção"), "x", [])).toBe(false);
    expect(announcementVisibleToStudent("Comunicado geral", "x", [])).toBe(true);
  });
});

describe("treino por voz", () => {
  it("troca a letra do treino", () => {
    expect(parseVoiceWorkout("treino B costas")).toEqual({ type: "workout", letter: "B", name: "Costas" });
  });
  it("monta exercício com séries, reps, carga e descanso falados", () => {
    expect(parseVoiceWorkout("supino reto quatro séries de doze carga quarenta quilos descanso sessenta")).toEqual({
      type: "exercise",
      exercise: { exercise: "Supino reto", sets: "4", reps: "12", load: "40kg", rest: "60s" },
    });
  });
  it("entende 4 por 10 e próximo exercício", () => {
    expect(parseVoiceWorkout("próximo exercício puxada frontal 4 por 10")).toEqual({
      type: "exercise",
      exercise: { exercise: "Puxada frontal", sets: "4", reps: "10", load: "", rest: "60s" },
    });
  });
});

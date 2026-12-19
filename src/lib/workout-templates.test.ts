import { describe, expect, it } from "vitest";
import { isStudentAnnouncement } from "./announcements";
import {
  WORKOUT_TEMPLATE_LOG_TITLE, cloneWorkoutTemplatePlan, parseWorkoutTemplateOp,
  reconstructWorkoutTemplates, workoutTemplateOpBody, workoutTemplateSummary,
  type WorkoutTemplate,
} from "./workout-templates";

const template = (id: string, name: string, exercise = "Supino reto"): WorkoutTemplate => ({
  id, name, updatedBy: "Professor", updatedAt: 1,
  plan: [{ letter: "A", name: "Peito", notes: "", validUntil: "", exercises: [
    { exercise, sets: "4", reps: "12", load: "", rest: "60s", notes: "" },
  ] }],
});

describe("modelos de treino pré-definidos da equipe", () => {
  it("salva quantos modelos quiser e atualiza pelo mesmo id", () => {
    const ops = [
      { v: 1 as const, id: "op1", at: 1, by: "Professor", kind: "save" as const, template: template("m1", "ABC iniciante") },
      { v: 1 as const, id: "op2", at: 2, by: "Professor", kind: "save" as const, template: template("m2", "Força") },
      { v: 1 as const, id: "op3", at: 3, by: "Professor", kind: "save" as const, template: template("m1", "ABC iniciante", "Crucifixo") },
    ];
    const models = reconstructWorkoutTemplates(ops);
    expect(models.map((m) => m.name)).toEqual(["ABC iniciante", "Força"]);
    expect(models[0].plan[0].exercises[0].exercise).toBe("Crucifixo");
  });

  it("excluir tira da lista sem apagar as outras operações", () => {
    const models = reconstructWorkoutTemplates([
      { v: 1, id: "op1", at: 1, by: "Professor", kind: "save", template: template("m1", "ABC") },
      { v: 1, id: "op2", at: 2, by: "Professor", kind: "delete", templateId: "m1" },
    ]);
    expect(models).toEqual([]);
  });

  it("registro interno nunca aparece como promoção do aluno", () => {
    const body = workoutTemplateOpBody({
      v: 1, id: "op1", at: 1, by: "Professor", kind: "save", template: template("m1", "ABC"),
    });
    expect(isStudentAnnouncement(WORKOUT_TEMPLATE_LOG_TITLE, body)).toBe(false);
    expect(isStudentAnnouncement(WORKOUT_TEMPLATE_LOG_TITLE, "{}")).toBe(false);
    expect(parseWorkoutTemplateOp(body)?.kind).toBe("save");
  });

  it("aplicar modelo clona a ficha e resume dias e exercícios", () => {
    const plan = template("m1", "ABC").plan;
    const cloned = cloneWorkoutTemplatePlan(plan);
    cloned[0].exercises[0].exercise = "Alterado";
    expect(plan[0].exercises[0].exercise).toBe("Supino reto");
    expect(workoutTemplateSummary(plan)).toBe("A · 1 exercício");
  });
});

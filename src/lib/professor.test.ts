import { describe, expect, it } from "vitest";
import {
  altMessageBody,
  announcementVisibleToStudent,
  parseAltMessage,
  parseVoiceWorkout,
  parseVoiceWorkoutBatch,
  parseWorkoutChangeNote,
  canSeeWorkoutChangeRequest,
  canForwardWorkoutChangeRequest,
  workoutChangeNote,
  appendStudentThread,
  parseStudentThread,
  withStudentThread,
  parseWorkoutReply,
  workoutReplyBody,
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
  it("uma fala monta vários exercícios com bi-set e faixa de reps", () => {
    const cmds = parseVoiceWorkoutBatch(
      "supino reto, supino inclinado e supino declinado, quatro séries de dez a doze, vai ser um bi-set combinando exercício com exercício",
    );
    expect(cmds).toEqual([
      { type: "exercise", exercise: { exercise: "Supino reto", sets: "4", reps: "10–12", load: "", rest: "60s", technique: "bi-set" } },
      { type: "exercise", exercise: { exercise: "Supino inclinado", sets: "4", reps: "10–12", load: "", rest: "60s", technique: "bi-set" } },
      { type: "exercise", exercise: { exercise: "Supino declinado", sets: "4", reps: "10–12", load: "", rest: "60s", technique: "bi-set" } },
    ]);
  });
  it("frases do professor: reps sem séries, ordinal e próximo", () => {
    expect(parseVoiceWorkoutBatch("supino reto dez a quinze repetições")).toEqual([
      { type: "exercise", exercise: { exercise: "Supino reto", sets: "3", reps: "10–15", load: "", rest: "60s" } },
    ]);
    expect(parseVoiceWorkoutBatch("o segundo é um crucifixo de dez a quinze repetições")).toEqual([
      { type: "exercise", exercise: { exercise: "Crucifixo", sets: "3", reps: "10–15", load: "", rest: "60s", position: 1 } },
    ]);
    expect(parseVoiceWorkoutBatch("próximo é um pulley frente de dez a quinze repetições")).toEqual([
      { type: "exercise", exercise: { exercise: "Pulley frente", sets: "3", reps: "10–15", load: "", rest: "60s" } },
    ]);
  });
  it("bi-set com outro exercício combina os dois", () => {
    expect(parseVoiceWorkoutBatch("elevação lateral bi-set com elevação frontal")).toEqual([
      { type: "exercise", exercise: { exercise: "Elevação lateral", sets: "3", reps: "12", load: "", rest: "60s", technique: "bi-set" } },
      { type: "exercise", exercise: { exercise: "Elevação frontal", sets: "3", reps: "12", load: "", rest: "60s", technique: "bi-set" } },
    ]);
  });
  it("salvar o treino e apaga tudo são comandos, não exercício", () => {
    expect(parseVoiceWorkoutBatch("salvar o treino")).toEqual([{ type: "save" }]);
    expect(parseVoiceWorkoutBatch("apaga tudo")).toEqual([{ type: "clear" }]);
    const cmds = parseVoiceWorkoutBatch("supino reto dez a quinze repetições, salvar o treino");
    expect(cmds[0]).toMatchObject({ type: "exercise", exercise: { exercise: "Supino reto", reps: "10–15" } });
    expect(cmds[1]).toEqual({ type: "save" });
  });
  it("combinando com vira bi-set e séries valem para os dois", () => {
    const cmds = parseVoiceWorkoutBatch("treino A peito, supino reto combinando com crucifixo 4 por 10 a 12");
    expect(cmds[0]).toEqual({ type: "workout", letter: "A", name: "Peito" });
    expect(cmds.slice(1)).toEqual([
      { type: "exercise", exercise: { exercise: "Supino reto", sets: "4", reps: "10–12", load: "", rest: "60s", technique: "bi-set" } },
      { type: "exercise", exercise: { exercise: "Crucifixo", sets: "4", reps: "10–12", load: "", rest: "60s", technique: "bi-set" } },
    ]);
  });
});

describe("ajustes por voz na ficha", () => {
  it("volta desfaz e salvar o treino salva", () => {
    expect(parseVoiceWorkoutBatch("volta")).toEqual([{ type: "undo" }]);
    expect(parseVoiceWorkoutBatch("desfaz")).toEqual([{ type: "undo" }]);
    expect(parseVoiceWorkoutBatch("salvar o treino")).toEqual([{ type: "save" }]);
    expect(parseVoiceWorkoutBatch("pode salvar o treino agora")).toEqual([{ type: "save" }]);
  });
  it("apaga esse/anterior/segundo exercício e pelo nome", () => {
    expect(parseVoiceWorkoutBatch("apague esse exercício")).toEqual([{ type: "remove", index: "last" }]);
    expect(parseVoiceWorkoutBatch("o exercício anterior apague ele e escreva novamente"))
      .toEqual([{ type: "remove", index: "last" }]);
    expect(parseVoiceWorkoutBatch("apague o segundo exercício")).toEqual([{ type: "remove", index: 1 }]);
    expect(parseVoiceWorkoutBatch("apague o crucifixo")).toEqual([{ type: "remove", index: "last", name: "crucifixo" }]);
    expect(parseVoiceWorkoutBatch("apaga tudo")).toEqual([{ type: "clear" }]);
  });
  it("apagar e ditar outro na mesma fala", () => {
    const cmds = parseVoiceWorkoutBatch("apague esse exercício e escreva crucifixo três de quinze");
    expect(cmds[0]).toEqual({ type: "remove", index: "last" });
    expect(cmds[1]).toMatchObject({ type: "exercise", exercise: { exercise: "Crucifixo", sets: "3", reps: "15" } });
  });
  it("volta lá no segundo exercício destaca, sem virar exercício", () => {
    expect(parseVoiceWorkoutBatch("volta lá no segundo exercício")).toEqual([{ type: "focus", index: 1 }]);
    expect(parseVoiceWorkoutBatch("o segundo é um crucifixo de dez a quinze repetições"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Crucifixo" } }]);
  });
  it("aparelhos de perna do jeito que o reconhecimento entrega", () => {
    expect(parseVoiceWorkoutBatch("leg press quatro séries de doze"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Leg press", sets: "4", reps: "12" } }]);
    expect(parseVoiceWorkoutBatch("legue press 45 graus três de quinze"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Leg press 45°", sets: "3", reps: "15" } }]);
    expect(parseVoiceWorkoutBatch("cadeira extensora três de quinze"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Cadeira extensora", sets: "3", reps: "15" } }]);
    expect(parseVoiceWorkoutBatch("cadeira estensora três de quinze"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Cadeira extensora" } }]);
    expect(parseVoiceWorkoutBatch("mesa flexora três de doze"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Mesa flexora", sets: "3", reps: "12" } }]);
    expect(parseVoiceWorkoutBatch("meza flexora três de doze"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Mesa flexora" } }]);
    // Bi-set de perna: os dois combinados, cada um com seu nome certo.
    expect(parseVoiceWorkoutBatch("cadeira extensora bi-set com mesa flexora quatro de doze"))
      .toMatchObject([
        { type: "exercise", exercise: { exercise: "Cadeira extensora", technique: "bi-set" } },
        { type: "exercise", exercise: { exercise: "Mesa flexora", technique: "bi-set" } },
      ]);
  });
  it("começando pelo 1: posição falada entra naquela posição", () => {
    expect(parseVoiceWorkoutBatch("exercício 1 leg press, exercício 2 cadeira extensora, exercício 3 mesa flexora"))
      .toMatchObject([
        { type: "exercise", exercise: { exercise: "Leg press", position: 0 } },
        { type: "exercise", exercise: { exercise: "Cadeira extensora", position: 1 } },
        { type: "exercise", exercise: { exercise: "Mesa flexora", position: 2 } },
      ]);
    expect(parseVoiceWorkoutBatch("o primeiro é leg press"))
      .toMatchObject([{ type: "exercise", exercise: { exercise: "Leg press", position: 0 } }]);
  });
  it("volte no exercício 1, exercício 3 e apague sozinho", () => {
    expect(parseVoiceWorkoutBatch("volte no exercício 1")).toEqual([{ type: "focus", index: 0 }]);
    expect(parseVoiceWorkoutBatch("volta no exercício 3")).toEqual([{ type: "focus", index: 2 }]);
    expect(parseVoiceWorkoutBatch("exercício 3")).toEqual([{ type: "focus", index: 2 }]);
    expect(parseVoiceWorkoutBatch("começa pelo exercício 1")).toEqual([{ type: "focus", index: 0 }]);
    expect(parseVoiceWorkoutBatch("apague")).toEqual([{ type: "remove", index: "last" }]);
    expect(parseVoiceWorkoutBatch("apague o exercício 3")).toEqual([{ type: "remove", index: 2 }]);
    expect(parseVoiceWorkoutBatch("apaga tudo")).toEqual([{ type: "clear" }]);
  });
  it("reordena: segundo no último, último no primeiro, troca de lugar", () => {
    expect(parseVoiceWorkoutBatch("coloque esse segundo exercício no último"))
      .toEqual([{ type: "move", from: 1, to: "last" }]);
    expect(parseVoiceWorkoutBatch("coloque o último no primeiro"))
      .toEqual([{ type: "move", from: "last", to: 0 }]);
    expect(parseVoiceWorkoutBatch("passa esse exercício para o final"))
      .toEqual([{ type: "move", from: "last", to: "last" }]);
    expect(parseVoiceWorkoutBatch("troca o segundo com o último"))
      .toEqual([{ type: "swap", a: 1, b: "last" }]);
  });
});

describe("pedido de troca de treino com professor escolhido", () => {
  it("guarda professor e recado, e lê de volta", () => {
    const note = workoutChangeNote("11111111-1111-1111-1111-111111111111", "Lucimara Silva", "quero focar em pernas");
    const parsed = parseWorkoutChangeNote(note);
    expect(parsed.professorId).toBe("11111111-1111-1111-1111-111111111111");
    expect(parsed.professorName).toBe("Lucimara Silva");
    expect(parsed.text).toBe("quero focar em pernas");
    expect(note.length).toBeLessThanOrEqual(300);
  });
  it("pedido antigo sem professor continua legível", () => {
    expect(parseWorkoutChangeNote("revisar meu treino")).toEqual({
      professorId: null, professorName: null, text: "revisar meu treino",
    });
  });
});

describe("quem vê e quem encaminha pedido de troca", () => {
  const admin = { id: "admin-1", isAdmin: true };
  const profA = { id: "prof-a", isAdmin: false };
  const profB = { id: "prof-b", isAdmin: false };
  it("professor comum só vê o pedido que chegou para ele", () => {
    expect(canSeeWorkoutChangeRequest(profA, "prof-a")).toBe(true);
    expect(canSeeWorkoutChangeRequest(profA, "prof-b")).toBe(false);
    expect(canSeeWorkoutChangeRequest(profB, "prof-a")).toBe(false);
  });
  it("pedido sem professor escolhido não aparece para professor comum", () => {
    expect(canSeeWorkoutChangeRequest(profA, null)).toBe(false);
  });
  it("administrador vê todos, inclusive sem professor escolhido", () => {
    expect(canSeeWorkoutChangeRequest(admin, "prof-a")).toBe(true);
    expect(canSeeWorkoutChangeRequest(admin, null)).toBe(true);
  });
  it("só administrador encaminha; professor que recebeu monta", () => {
    expect(canForwardWorkoutChangeRequest(admin)).toBe(true);
    expect(canForwardWorkoutChangeRequest(profA)).toBe(false);
  });
});

describe("diálogo do pedido de troca aluno <-> professor", () => {
  it("comentário do aluno junta sem apagar a orientação da meta", () => {
    const note = appendStudentThread("Beber 2L de água", "tira o agachamento, meu joelho dói", "2026-12-19T15:00:00.000Z");
    const parsed = parseStudentThread(note);
    expect(parsed.cleanNote).toBe("Beber 2L de água");
    expect(parsed.messages).toEqual([{ at: "2026-12-19T15:00:00.000Z", text: "tira o agachamento, meu joelho dói" }]);
    const again = appendStudentThread(note, "pode trocar por leg press?", "2026-12-19T15:05:00.000Z");
    expect(parseStudentThread(again).messages).toHaveLength(2);
  });
  it("salvar a meta preserva a conversa e mostra só a orientação", () => {
    const note = appendStudentThread("orientação antiga", "comentário", "2026-12-19T15:00:00.000Z");
    const saved = withStudentThread("orientação nova", note);
    expect(parseStudentThread(saved).cleanNote).toBe("orientação nova");
    expect(parseStudentThread(saved).messages).toHaveLength(1);
  });
  it("resposta do professor chega ao aluno sem marcador visível", () => {
    const body = workoutReplyBody("11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222", "Troco sim, monto hoje.");
    expect(parseWorkoutReply(body)).toEqual({ requestId: "22222222-2222-2222-2222-222222222222", text: "Troco sim, monto hoje." });
    expect(parseAltMessage(body).text).toBe("Troco sim, monto hoje.");
  });
});

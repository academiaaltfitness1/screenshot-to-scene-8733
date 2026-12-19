// Modelos de treino pré-definidos da equipe, sem migração de banco.
//
// Como as playlists, os modelos moram como registro interno da equipe na
// tabela "announcements", com marcador técnico. O aluno nunca vê esse
// registro: a tela Promoções já esconde qualquer corpo com [[ALT_...]] e
// o título interno também entra na lista de registros internos.
//
// Cada gravação é uma operação (salvar ou excluir). Salvar de novo com o
// mesmo nome atualiza o mesmo modelo; nomes diferentes criam quantos
// modelos a equipe quiser. Excluir grava a operação de exclusão, sem
// apagar registro nenhum do banco.

export interface WorkoutTemplateExercise {
  exercise: string;
  sets: string;
  reps: string;
  load: string;
  rest: string;
  notes: string;
}

export interface WorkoutTemplateDay {
  letter: string;
  name: string;
  notes: string;
  validUntil: string;
  exercises: WorkoutTemplateExercise[];
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  plan: WorkoutTemplateDay[];
  updatedBy: string;
  updatedAt: number;
}

export type WorkoutTemplateOp =
  | { v: 1; id: string; at: number; by: string; kind: "save"; template: WorkoutTemplate }
  | { v: 1; id: string; at: number; by: string; kind: "delete"; templateId: string };

export const WORKOUT_TEMPLATE_LOG_TITLE = "Modelos de treino da academia";

export function newWorkoutTemplateId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch { /* segue para o reserva abaixo */ }
  return `modelo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function workoutTemplateOpBody(op: WorkoutTemplateOp): string {
  return `[[ALT_MSG:admin]] [[ALT_WORKOUT_TEMPLATE]] ${JSON.stringify(op)}`;
}

const text = (value: unknown, max = 300) =>
  typeof value === "string" ? value.slice(0, max) : "";

function cleanPlan(value: unknown): WorkoutTemplateDay[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map((day: any, dayIndex) => ({
    letter: text(day?.letter, 3) || String.fromCharCode(65 + dayIndex),
    name: text(day?.name, 120),
    notes: text(day?.notes, 1000),
    validUntil: text(day?.validUntil, 20),
    exercises: Array.isArray(day?.exercises)
      ? day.exercises.slice(0, 60).map((exercise: any) => ({
          exercise: text(exercise?.exercise, 160),
          sets: text(exercise?.sets, 30),
          reps: text(exercise?.reps, 60),
          load: text(exercise?.load, 60),
          rest: text(exercise?.rest, 60),
          notes: text(exercise?.notes, 1000),
        })).filter((exercise) => exercise.exercise.trim())
      : [],
  })).filter((day) => day.exercises.length > 0);
}

function cleanTemplate(value: any): WorkoutTemplate | null {
  if (!value || typeof value.id !== "string" || typeof value.name !== "string") return null;
  const plan = cleanPlan(value.plan);
  if (!value.name.trim() || !plan.length) return null;
  return {
    id: value.id,
    name: value.name.trim().slice(0, 100),
    plan,
    updatedBy: text(value.updatedBy, 120),
    updatedAt: Number(value.updatedAt) || 0,
  };
}

const WORKOUT_TEMPLATE_OP_RE = /\[\[ALT_WORKOUT_TEMPLATE\]\]\s*(\{.*\})\s*$/s;

export function parseWorkoutTemplateOp(body: string | null | undefined): WorkoutTemplateOp | null {
  const match = (body ?? "").match(WORKOUT_TEMPLATE_OP_RE);
  if (!match) return null;
  try {
    const op = JSON.parse(match[1]) as any;
    if (!op || op.v !== 1 || typeof op.id !== "string") return null;
    if (op.kind === "save") {
      const template = cleanTemplate(op.template);
      if (!template) return null;
      return { v: 1, id: op.id, at: Number(op.at) || 0, by: text(op.by, 120), kind: "save", template };
    }
    if (op.kind === "delete" && typeof op.templateId === "string") {
      return { v: 1, id: op.id, at: Number(op.at) || 0, by: text(op.by, 120), kind: "delete", templateId: op.templateId };
    }
    return null;
  } catch {
    return null;
  }
}

/** Reconstrói os modelos aplicando as operações da mais antiga à mais nova. */
export function reconstructWorkoutTemplates(ops: WorkoutTemplateOp[]): WorkoutTemplate[] {
  const byId = new Map<string, WorkoutTemplate>();
  for (const op of ops) {
    if (op.kind === "save") byId.set(op.template.id, op.template);
    else byId.delete(op.templateId);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export function cloneWorkoutTemplatePlan(plan: WorkoutTemplateDay[]): WorkoutTemplateDay[] {
  return JSON.parse(JSON.stringify(cleanPlan(plan))) as WorkoutTemplateDay[];
}

export function workoutTemplateSummary(plan: WorkoutTemplateDay[]): string {
  const days = plan.map((day) => day.letter).join("/");
  const exercises = plan.reduce((total, day) => total + day.exercises.length, 0);
  return `${days} · ${exercises} exercício${exercises === 1 ? "" : "s"}`;
}

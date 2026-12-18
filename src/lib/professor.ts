// App do Professor ALT FITNESS — helpers compartilhados.
//
// Comunicação professor -> aluno SEM expor contato pessoal: a mensagem vai
// pela tabela de comunicados (announcements) com um marcador de destino na
// primeira linha do corpo. O app do aluno só mostra a mensagem para quem ela
// foi direcionada (aluno, turma dele ou comunicado geral sem marcador) e
// esconde o marcador. Nenhum WhatsApp/telefone/e-mail do aluno é usado ou
// exibido para o professor.

export type AltMessageTarget =
  | { kind: "aluno"; studentId: string }
  | { kind: "turma"; classId: string }
  | { kind: "professor"; professorId: string }
  | { kind: "admin" }
  | { kind: "geral" };

const MARKER_RE = /^\[\[ALT_MSG:(aluno|turma|professor|admin)(?::([0-9a-fA-F-]{36}))?\]\]\s*/;

export function altMessageBody(target: AltMessageTarget, text: string): string {
  if (target.kind === "geral") return text;
  if (target.kind === "admin") return `[[ALT_MSG:admin]] ${text}`;
  if (target.kind === "aluno") return `[[ALT_MSG:aluno:${target.studentId}]] ${text}`;
  if (target.kind === "turma") return `[[ALT_MSG:turma:${target.classId}]] ${text}`;
  return `[[ALT_MSG:professor:${target.professorId}]] ${text}`;
}

export function parseAltMessage(body: string | null | undefined): { target: AltMessageTarget; text: string } {
  const raw = body ?? "";
  const m = raw.match(MARKER_RE);
  if (!m) return { target: { kind: "geral" }, text: raw };
  const text = raw.slice(m[0].length);
  if (m[1] === "admin") return { target: { kind: "admin" }, text };
  if (m[1] === "aluno" && m[2]) return { target: { kind: "aluno", studentId: m[2] }, text };
  if (m[1] === "turma" && m[2]) return { target: { kind: "turma", classId: m[2] }, text };
  if (m[1] === "professor" && m[2]) return { target: { kind: "professor", professorId: m[2] }, text };
  return { target: { kind: "geral" }, text };
}

/** O aluno só vê comunicado geral, mensagem para ele ou para uma turma dele. */
export function announcementVisibleToStudent(
  body: string | null | undefined,
  studentId: string,
  classIds: string[],
): boolean {
  const { target } = parseAltMessage(body);
  if (target.kind === "geral") return true;
  if (target.kind === "aluno") return target.studentId === studentId;
  if (target.kind === "turma") return classIds.includes(target.classId);
  return false;
}

// Validade do treino guardada nas observações da ficha (sem migração):
// [[ALT_VALIDADE:2027-01-18]] some da exibição para aluno e professor.
const VALIDITY_RE = /\[\[ALT_VALIDADE:(\d{4}-\d{2}-\d{2})\]\]\s*/;

export function workoutValidity(notes: string | null | undefined): string | null {
  return notes?.match(VALIDITY_RE)?.[1] ?? null;
}

export function stripWorkoutMarkers(notes: string | null | undefined): string {
  return (notes ?? "").replace(VALIDITY_RE, "").trim();
}

export function withWorkoutValidity(notes: string, validUntil: string | null): string {
  const clean = stripWorkoutMarkers(notes);
  return validUntil ? `[[ALT_VALIDADE:${validUntil}]] ${clean}`.trim() : clean;
}

// ---------------------------------------------------------------------------
// Montar treino por voz (Web Speech API, pt-BR).
// O professor fala, por exemplo:
//   "treino A peito e tríceps"
//   "supino reto quatro séries de doze carga quarenta quilos descanso sessenta"
//   "próximo exercício crucifixo três de quinze"
//   "treino B costas" / "puxada frontal 4 por 10"
// Cada frase vira um exercício (ou troca a letra do treino) na ficha aberta.
// ---------------------------------------------------------------------------

export interface VoiceExercise {
  exercise: string;
  sets: string;
  reps: string;
  load: string;
  rest: string;
}

export type VoiceCommand =
  | { type: "workout"; letter: string; name: string }
  | { type: "exercise"; exercise: VoiceExercise }
  | { type: "ignore" };

const NUMBER_WORDS: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, "três": 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16,
  dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30,
  quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80,
  noventa: 90, cem: 100, cento: 100,
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[.,;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function spokenNumber(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  const plain = token.normalize("NFD").replace(/[̀-ͯ]/g, "");
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    if (word.normalize("NFD").replace(/[̀-ͯ]/g, "") === plain) return value;
  }
  return null;
}

/** "quarenta e cinco" -> 45; consome os tokens usados. */
function readNumber(tokens: string[], start: number): { value: number; used: number } | null {
  const first = tokens[start] ? spokenNumber(tokens[start]) : null;
  if (first == null) return null;
  if (tokens[start + 1] === "e" && tokens[start + 2]) {
    const second = spokenNumber(tokens[start + 2]);
    if (second != null && first >= 20 && second < 20) return { value: first + second, used: 3 };
  }
  return { value: first, used: 1 };
}

const FILLER = new Set([
  "proximo", "proxima", "exercicio", "agora", "coloca", "colocar", "adiciona",
  "adicionar", "bota", "botar", "faz", "fazer", "vai", "depois", "em", "seguida",
  "o", "a", "os", "as", "um", "uma", "de", "do", "da",
]);

export function parseVoiceWorkout(raw: string): VoiceCommand {
  const text = normalize(raw);
  if (!text) return { type: "ignore" };

  const workoutMatch = text.match(/^treino\s+([a-d])\b\s*(.*)$/);
  if (workoutMatch) {
    const letter = workoutMatch[1].toUpperCase();
    const rest = (workoutMatch[2] ?? "").trim();
    return { type: "workout", letter, name: rest ? capitalize(rest) : `Treino ${letter}` };
  }

  const tokens = text.split(" ");
  let sets = "";
  let reps = "";
  let load = "";
  let rest = "";
  const nameTokens: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    // "4 series de 12" / "quatro series de doze"
    const num = readNumber(tokens, i);
    if (num && (tokens[i + num.used] === "series" || tokens[i + num.used] === "serie")) {
      sets = String(num.value);
      let j = i + num.used + 1;
      if (tokens[j] === "de") j++;
      const repsNum = readNumber(tokens, j);
      if (repsNum) {
        reps = String(repsNum.value);
        i = j + repsNum.used - 1;
      } else {
        i = j - 1;
      }
      continue;
    }
    // "4 por 12" / "4 x 12"
    if (num && (tokens[i + num.used] === "por" || tokens[i + num.used] === "x")) {
      const repsNum = readNumber(tokens, i + num.used + 1);
      if (repsNum) {
        sets = String(num.value);
        reps = String(repsNum.value);
        i = i + num.used + 1 + repsNum.used - 1;
        continue;
      }
    }
    // "carga 40 quilos" / "com 40 kg" / "40 quilos"
    if (token === "carga" || token === "com") {
      const loadNum = readNumber(tokens, i + 1);
      if (loadNum) {
        load = `${loadNum.value}kg`;
        i = i + loadNum.used;
        if (["quilos", "quilo", "kg", "kilos"].includes(tokens[i + 1] ?? "")) i++;
        continue;
      }
    }
    if (num && ["quilos", "quilo", "kg", "kilos"].includes(tokens[i + num.used] ?? "")) {
      load = `${num.value}kg`;
      i = i + num.used;
      continue;
    }
    // "descanso 60 segundos" / "descanso de um minuto"
    if (token === "descanso" || token === "intervalo") {
      let j = i + 1;
      if (tokens[j] === "de") j++;
      const restNum = readNumber(tokens, j);
      if (restNum) {
        const unit = tokens[j + restNum.used] ?? "";
        rest = unit.startsWith("minuto") ? `${restNum.value * 60}s` : `${restNum.value}s`;
        i = j + restNum.used;
        if (["segundos", "segundo", "minutos", "minuto"].includes(tokens[i + 1] ?? "")) i++;
        continue;
      }
    }
    if (token === "repeticoes" || token === "reps") continue;
    if (FILLER.has(token) && nameTokens.length === 0) continue;
    nameTokens.push(token);
  }

  const exercise = capitalize(nameTokens.join(" ").trim());
  if (!exercise) return { type: "ignore" };
  return {
    type: "exercise",
    exercise: {
      exercise,
      sets: sets || "3",
      reps: reps || "12",
      load,
      rest: rest || "60s",
    },
  };
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** Professor/instrutor que não é administrador: regras restritas do PRD. */
export function isProfessorStaff(staff: { isAdmin: boolean; cargo: string } | null | undefined): boolean {
  return !!staff && !staff.isAdmin && /professor|instrutor/i.test(staff.cargo ?? "");
}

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
  const text = raw.slice(m[0].length).replace(/\[\[ALT_AUSENCIA:[^\]]+\]\]\s*/g, "").replace(/\[\[ALT_RESPOSTA_TROCA:[^\]]+\]\]\s*/g, "");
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

/**
 * Única mensagem do professor para o aluno: ao trocar a periodização e
 * salvar, o aluno recebe no aplicativo com o nome de quem montou.
 */
export function workoutSavedAnnouncement(studentId: string, studentName: string, professorName: string, createdBy: string) {
  const firstName = studentName.trim().split(/\s+/)[0] || "aluno";
  const professor = professorName.trim() || "professor";
  return {
    title: `Novo treino de ${professor.split(/\s+/)[0]}`,
    body: altMessageBody(
      { kind: "aluno", studentId },
      `Olá, ${firstName}! Aqui é ${professor}, da equipe ALT FITNESS. Acabei de finalizar a sua nova periodização de treino. ` +
        "Abra o seu aplicativo ALT Aluno para ver a ficha nova e começar. Bora treinar! 💪",
    ),
    created_by: createdBy,
  };
}

// Pedido de troca de treino do aluno (student_workout_review_requests):
// o professor escolhido vai num marcador no campo note, sem migração.
const CHANGE_RE = /^\[\[ALT_TROCA:([0-9a-fA-F-]{36}):([^\]]+)\]\]\s*/;
export function workoutChangeNote(professorId: string, professorName: string, note: string): string {
  return `[[ALT_TROCA:${professorId}:${professorName.trim()}]] ${note.trim()}`.trim().slice(0, 300);
}
export function parseWorkoutChangeNote(note: string | null | undefined): {
  professorId: string | null; professorName: string | null; text: string;
} {
  const raw = note ?? "";
  const m = raw.match(CHANGE_RE);
  if (!m) return { professorId: null, professorName: null, text: raw };
  return { professorId: m[1], professorName: m[2], text: raw.slice(m[0].length) };
}

// Regra do pedido de troca (decisão do administrador em 2026-12-19):
// o aluno escolhe o professor e o pedido chega para ele montar — professor
// comum não repassa o trabalho para outro. Só o administrador vê todos os
// pedidos (inclusive o antigo sem professor escolhido) e pode encaminhar
// para o professor do horário. Pedido sem professor não aparece para
// professor comum: quem dispara é o administrador.
export function canSeeWorkoutChangeRequest(
  me: { id: string; isAdmin: boolean }, chosenProfessorId: string | null,
): boolean {
  return me.isAdmin || chosenProfessorId === me.id;
}
export function canForwardWorkoutChangeRequest(me: { isAdmin: boolean }): boolean {
  return me.isAdmin;
}

// Diálogo do pedido de troca, sem expor contato e sem migração:
// - comentários do aluno vão na observação da meta dele (student_goals.note),
//   campo que o aluno pode escrever e a equipe pode ler, com marcador por
//   linha; a orientação da meta continua separada e visível sem marcador.
// - resposta do professor vai como aviso direcionado ao aluno (announcements)
//   com marcador do pedido; o aluno vê na Home e na conversa do Treino.
const STUDENT_MSG_RE = /^\[\[ALT_MSG_ALUNO:([^\]]+)\]\]\s*(.*)$/;
export function parseStudentThread(note: string | null | undefined): {
  cleanNote: string; messages: { at: string; text: string }[];
} {
  const messages: { at: string; text: string }[] = [];
  const clean: string[] = [];
  for (const line of (note ?? "").split("\n")) {
    const m = line.match(STUDENT_MSG_RE);
    if (m) messages.push({ at: m[1], text: m[2] });
    else if (line.trim()) clean.push(line.trim());
  }
  return { cleanNote: clean.join("\n"), messages };
}
export function appendStudentThread(note: string | null | undefined, text: string, at = new Date().toISOString()): string {
  const { cleanNote, messages } = parseStudentThread(note);
  const cleanText = text.replace(/\s+/g, " ").trim().slice(0, 300);
  const kept = [...messages, { at, text: cleanText }].slice(-20);
  return [cleanNote, ...kept.map((m) => `[[ALT_MSG_ALUNO:${m.at}]] ${m.text}`)].filter(Boolean).join("\n");
}
export function withStudentThread(cleanNote: string, previousNote: string | null | undefined): string | null {
  const { messages } = parseStudentThread(previousNote);
  const joined = [cleanNote.trim(), ...messages.map((m) => `[[ALT_MSG_ALUNO:${m.at}]] ${m.text}`)].filter(Boolean).join("\n");
  return joined || null;
}
export function workoutReplyBody(studentId: string, requestId: string, text: string): string {
  return altMessageBody({ kind: "aluno", studentId }, `[[ALT_RESPOSTA_TROCA:${requestId}]] ${text.trim().slice(0, 500)}`);
}
export function parseWorkoutReply(body: string | null | undefined): { requestId: string | null; text: string } {
  const raw = body ?? "";
  const m = raw.match(/\[\[ALT_RESPOSTA_TROCA:([0-9a-fA-F-]{36})\]\]\s*/);
  return { requestId: m?.[1] ?? null, text: parseAltMessage(raw).text };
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
  /** Técnica falada: "bi-set", "tri-set", "super-set", "drop-set", "cluster-set". */
  technique?: string;
  /** Posição falada na ficha (0 = exercício 1): "exercício 1 leg press",
   *  "o primeiro é leg press" — entra naquela posição, começando pelo 1. */
  position?: number;
}

/** Posição falada na ficha: índice (0 = primeiro) ou o último exercício. */
export type VoicePosition = number | "last";

export type VoiceCommand =
  | { type: "workout"; letter: string; name: string }
  | { type: "exercise"; exercise: VoiceExercise }
  | { type: "save" }
  | { type: "clear" }
  // Ajustes falados na ficha, para corrigir equívoco sem tocar:
  // "volta" desfaz a última mexida; "apague esse exercício" / "o exercício
  // anterior apague ele" tira um; "volta lá no segundo exercício" destaca;
  // "coloque esse segundo exercício no último" / "coloque o último no
  // primeiro" reordena; "troca o segundo com o último" troca de lugar.
  | { type: "undo" }
  | { type: "remove"; index: VoicePosition; name?: string }
  | { type: "focus"; index: VoicePosition }
  | { type: "move"; from: VoicePosition; to: VoicePosition }
  | { type: "swap"; a: VoicePosition; b: VoicePosition }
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
  // "o segundo é um crucifixo", "próximo é um pulley frente": o ordinal e o
  // "é" são ligação, não nome de exercício.
  "primeiro", "primeira", "segundo", "segunda", "terceiro", "terceira",
  "quarto", "quarta", "quinto", "quinta", "sexto", "sexta", "ultimo", "ultima",
]);

// Grafia que o reconhecimento de voz costuma entregar sem acento ou trocada.
const NAME_FIXES: Record<string, string> = {
  pulei: "pulley", puley: "pulley", pullei: "pulley",
  elevacao: "elevação", triceps: "tríceps", biceps: "bíceps",
  gluteo: "glúteo", gluteos: "glúteos", abdomen: "abdômen",
  extensao: "extensão", flexao: "flexão", rotacao: "rotação",
};

const TECHNIQUE_RE = /\b(bi|tri|super|drop|cluster)[\s-]?(set)\b/;

function spokenTechnique(text: string): string {
  const m = normalize(text).match(TECHNIQUE_RE);
  return m ? `${m[1]}-set` : "";
}

interface RawVoiceExercise extends VoiceExercise {
  explicitSets: boolean;
  explicitReps: boolean;
}

/** Nome falado do aparelho, do jeito que o reconhecimento costuma entregar:
 *  "legue press", "cadeira estensora", "meza flexora" viram o nome certo. */
function fixExerciseNames(text: string): string {
  return text
    .replace(/\b(legue|legui|leigue|leg)\s*(press|pres)\b/g, "leg press")
    .replace(/\bcadeira\s+(estensora|extenssora|estenssora|extensora)\b/g, "cadeira extensora")
    .replace(/\b(mesa|meza)\s+(flexsora|flesora|flexora)\b/g, "mesa flexora")
    .replace(/\bleg press\s+(45|quarenta e cinco)\s*(graus|grau)?\b/g, "leg press 45°");
}

function parseVoiceExercise(raw: string): RawVoiceExercise | null {
  // Posição falada no começo: "exercício 1 leg press", "o primeiro é
  // leg press", "terceiro exercício mesa flexora" — entra naquela posição.
  let position: number | undefined;
  let spoken = normalize(raw);
  const posMatch = spoken.match(/^(?:o\s+|a\s+)?(?:exercicio\s+(?:numero\s+)?(\d+)|(\d+)\s*(?:o|a)?\s+exercicio|(primeiro|primeira|segundo|segunda|terceiro|terceira|quarto|quarta|quinto|quinta|sexto|sexta)(?:\s+exercicio)?)\b\s*(?:e\s+)?/);
  if (posMatch) {
    const ordinals: Record<string, number> = {
      primeiro: 0, primeira: 0, segundo: 1, segunda: 1, terceiro: 2, terceira: 2,
      quarto: 3, quarta: 3, quinto: 4, quinta: 4, sexto: 5, sexta: 5,
    };
    position = posMatch[1] ? Number(posMatch[1]) - 1
      : posMatch[2] ? Number(posMatch[2]) - 1
      : ordinals[posMatch[3]];
    if (position != null && position >= 0) spoken = spoken.slice(posMatch[0].length);
    else position = undefined;
  }
  // Técnica e frases de ligação saem do nome do exercício.
  const text = fixExerciseNames(spoken)
    .replace(/\b(bi|tri|super|drop|cluster)[\s-]?set\b/g, " ")
    .replace(/\b(vai ser|combinando|combina|junto|exercicio com exercicio|um|uma)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;

  const tokens = text.split(" ");
  let sets = "";
  let reps = "";
  let load = "";
  let rest = "";
  const nameTokens: string[] = [];

  // Faixa de repetições: "dez a doze" / "10 a 12" depois das séries.
  const readReps = (start: number): { value: string; used: number } | null => {
    const first = readNumber(tokens, start);
    if (!first) return null;
    if (tokens[start + first.used] === "a") {
      const second = readNumber(tokens, start + first.used + 1);
      if (second) return { value: `${first.value}–${second.value}`, used: first.used + 1 + second.used };
    }
    return { value: String(first.value), used: first.used };
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    // "4 series de 12" / "quatro series de dez a doze"
    const num = readNumber(tokens, i);
    if (num && (tokens[i + num.used] === "series" || tokens[i + num.used] === "serie")) {
      sets = String(num.value);
      let j = i + num.used + 1;
      if (tokens[j] === "de") j++;
      const repsNum = readReps(j);
      if (repsNum) {
        reps = repsNum.value;
        i = j + repsNum.used - 1;
      } else {
        i = j - 1;
      }
      continue;
    }
    // "4 por 12" / "4 x 10 a 12"
    if (num && (tokens[i + num.used] === "por" || tokens[i + num.used] === "x")) {
      const repsNum = readReps(i + num.used + 1);
      if (repsNum) {
        sets = String(num.value);
        reps = repsNum.value;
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
    // "crucifixo três de quinze": séries de reps sem dizer "séries".
    if (num && tokens[i + num.used] === "de" && nameTokens.length > 0) {
      const repsNum = readReps(i + num.used + 1);
      if (repsNum) {
        sets = String(num.value);
        reps = repsNum.value;
        i = i + num.used + 1 + repsNum.used - 1;
        continue;
      }
    }
    // "supino reto dez a quinze repetições" / "crucifixo de dez a quinze":
    // faixa de reps falada sem dizer as séries entra direto no campo reps.
    if (num && tokens[i + num.used] === "a") {
      const range = readReps(i);
      if (range && range.value.includes("–")) {
        reps = range.value;
        i = i + range.used - 1;
        continue;
      }
    }
    // "quinze repetições" solto também é reps.
    if (num && ["repeticoes", "reps"].includes(tokens[i + num.used] ?? "")) {
      reps = String(num.value);
      i = i + num.used;
      continue;
    }
    if (token === "repeticoes" || token === "reps" || token === "sao") continue;
    // "crucifixo de dez a quinze": o "de" antes do número não é do nome.
    if (token === "de" && nameTokens.length > 0 && readNumber(tokens, i + 1)) continue;
    if (FILLER.has(token) && nameTokens.length === 0) continue;
    nameTokens.push(token);
  }

  const exercise = capitalize(nameTokens.map((t) => NAME_FIXES[t] ?? t).join(" ").trim());
  if (!exercise && !sets && !reps) return null;
  return {
    exercise,
    sets: sets || "3",
    reps: reps || "12",
    load,
    rest: rest || "60s",
    explicitSets: !!sets,
    explicitReps: !!reps,
    ...(position != null ? { position } : {}),
  };
}


// ---------------------------------------------------------------------------
// Ajustes por voz na ficha já montada. Tudo que o professor falar para
// corrigir equívoco e ajustar a ordem, o agente entende e faz na hora:
//   "volta" / "desfaz"                       -> desfaz a última mexida
//   "apague esse exercício"                  -> tira o último que entrou
//   "o exercício anterior apague ele e escreva novamente"
//   "apague o segundo exercício" / "apague o crucifixo"
//   "volta lá no segundo exercício"          -> destaca o segundo na ficha
//   "coloque esse segundo exercício no último"
//   "coloque o último no primeiro" / "passa esse exercício para o final"
//   "troca o segundo com o último"
// ---------------------------------------------------------------------------

const ORDINALS: Record<string, VoicePosition> = {
  primeiro: 0, primeira: 0, segundo: 1, segunda: 1, terceiro: 2, terceira: 2,
  quarto: 3, quarta: 3, quinto: 4, quinta: 4, sexto: 5, sexta: 5,
  setimo: 6, setima: 6, oitavo: 7, oitava: 7, nono: 8, nona: 8,
  decimo: 9, decima: 9, ultimo: "last", ultima: "last", anterior: "last",
};
const ORD = Object.keys(ORDINALS).join("|");
// Posição falada por extenso ou por número: "segundo", "exercício 3", "no 1".
const POS = `${ORD}|\\d+`;
const DEST = `${POS}|final|comeco|inicio`;

function destPosition(word: string): VoicePosition {
  if (word === "final") return "last";
  if (word === "comeco" || word === "inicio") return 0;
  if (/^\d+$/.test(word)) return Math.max(0, Number(word) - 1);
  return ORDINALS[word];
}

/** Ajuste falado no começo da frase + o resto (exercício ditado em seguida). */
export function parseVoiceWorkoutAdjustment(raw: string): { command: VoiceCommand; rest: string } | null {
  const plain = normalize(raw);
  if (!plain) return null;
  // Palavras do original alinhadas às do texto normalizado, para devolver
  // o resto da fala ("...e escreva crucifixo três de quinze").
  const words = raw.trim().split(/\s+/);
  const restAfter = (consumedPlain: string): string => {
    const n = consumedPlain.split(" ").filter(Boolean).length;
    return words.slice(n).join(" ")
      .replace(/^[\s,;:]+/, "")
      .replace(/^(e\s+)?(escreva|escreve|dita|fala|coloca|colocar)\s+(novamente\s+|de novo\s+|outra vez\s+)?/i, "")
      .replace(/^(novamente|de novo|outra vez|por favor|ai|aí)[\s,;:.]*$/i, "")
      .trim();
  };
  const done = (command: VoiceCommand, m: RegExpMatchArray) => ({ command, rest: restAfter(m[0]) });

  let m: RegExpMatchArray | null;
  // Trocar de lugar: "troca o segundo com o último"
  if ((m = plain.match(new RegExp(`^(?:troca|troque|inverte|inverta)\\s+(?:o\\s+|a\\s+)?(${POS})\\s+(?:exercicio\\s+)?com\\s+(?:o\\s+|a\\s+)?(${POS})\\b`)))) {
    return done({ type: "swap", a: destPosition(m[1]), b: destPosition(m[2]) }, m);
  }
  // Reordenar: "coloque esse segundo exercício no último", "coloque o
  // último no primeiro", "passa esse exercício para o final"
  if ((m = plain.match(new RegExp(`^(?:coloca|coloque|manda|mande|move|mova|passa|passe|troca|troque|muda|mude|joga|jogue)\\s+(?:esse\\s+|este\\s+|o\\s+|a\\s+)?(${POS})?\\s*(?:exercicio\\s+)?(?:no|na|para o|para a|pra o|pra a|pro|pra|para)\\s+(?:o\\s+|a\\s+)?(${DEST})\\b`)))) {
    return done({ type: "move", from: m[1] ? destPosition(m[1]) : "last", to: destPosition(m[2]) }, m);
  }
  if ((m = plain.match(new RegExp(`^(?:esse\\s+|este\\s+|o\\s+|a\\s+)?(${POS})?\\s*exercicio\\s+(?:vai|passa|fica)\\s+(?:para o|para a|pro|pra|no|na|para)\\s+(?:o\\s+|a\\s+)?(${DEST})\\b`)))) {
    return done({ type: "move", from: m[1] ? destPosition(m[1]) : "last", to: destPosition(m[2]) }, m);
  }
  // Apagar um exercício, nas duas ordens de fala.
  if ((m = plain.match(new RegExp(`^(?:o\\s+|a\\s+)?exercicio\\s+(${POS})\\s+(?:apaga|apague|exclui|exclua|tira|tire|remove|remova)(?:\\s+(?:ele|ela))?\\b`)))) {
    return done({ type: "remove", index: destPosition(m[1]) }, m);
  }
  if ((m = plain.match(new RegExp(`^(?:apaga|apague|exclui|exclua|remove|remova|tira|tire)\\s+(?:esse\\s+|este\\s+|o\\s+|a\\s+)?(?:exercicio\\s+(?:numero\\s+)?)?(${POS})\\s*(?:exercicio)?\\b`)))) {
    return done({ type: "remove", index: destPosition(m[1]) }, m);
  }
  // "apague" sozinho tira o exercício atual/último — não apaga a ficha
  // toda (isso é "apaga tudo").
  if ((m = plain.match(/^(?:apaga|apague|exclui|exclua|remove|remova|tira|tire)(?:\s+(?:ai|isso|por favor))?$/))) {
    return done({ type: "remove", index: "last" }, m);
  }
  if ((m = plain.match(/^(?:apaga|apague|exclui|exclua|remove|remova|tira|tire)\s+(?:esse|este)\s+exercicio\b/))) {
    return done({ type: "remove", index: "last" }, m);
  }
  if ((m = plain.match(/^(?:apaga|apague|exclui|exclua|remove|remova|tira|tire)\s+(?:ele|ela|esse|este)\b/))) {
    return done({ type: "remove", index: "last" }, m);
  }
  // "apague o crucifixo": apagar pelo nome do exercício.
  if ((m = plain.match(/^(?:apaga|apague|exclui|exclua|remove|remova|tira|tire)\s+(?:o|a)\s+(?!tudo\b|todos\b|ficha\b|treino\b)([a-z][a-z ]*?)(?:\s+e\s+.*)?$/))) {
    const name = m[1].trim();
    if (name && name !== "exercicio") return { command: { type: "remove", index: "last", name }, rest: "" };
  }
  // Voltar para um exercício: "volte no exercício 1", "volta lá no
  // segundo exercício", "exercício 3", "começa pelo exercício 1" — o
  // próximo ditado entra naquela posição.
  if ((m = plain.match(new RegExp(`^(?:volta|volte|voltar|vai|retorna|retorne|mostra|mostre|comeca|comece|comecar|inicia|inicie)\\s+(?:la\\s+|aqui\\s+)?(?:pelo|pela|no|na|para o|para a|pro|pra|do|da|o|a)?\\s*(?:exercicio\\s+(?:numero\\s+)?)?(${POS})\\s*(?:exercicio)?\\b`)))) {
    return done({ type: "focus", index: destPosition(m[1]) }, m);
  }
  if ((m = plain.match(new RegExp(`^(?:o\\s+|a\\s+)?exercicio\\s+(?:numero\\s+)?(${POS})$`)))) {
    return done({ type: "focus", index: destPosition(m[1]) }, m);
  }
  // Desfazer: "volta", "desfaz", "não, volta"
  if ((m = plain.match(/^(?:nao\s+|ops\s+)?(?:volta|voltar|desfaz|desfazer|desfaca)(?:\s+(?:ai|isso|um|o ultimo|a ultima|por favor))?\b/))) {
    return done({ type: "undo" }, m);
  }
  return null;
}

export function parseVoiceWorkout(raw: string): VoiceCommand {
  const text = normalize(raw);
  if (!text) return { type: "ignore" };
  const adjustment = parseVoiceWorkoutAdjustment(raw);
  if (adjustment && !adjustment.rest) return adjustment.command;
  if (/\b(apaga|apague|limpa|limpe|exclui|exclua)( tudo| todos| a ficha| o treino)?$/.test(text)) return { type: "clear" };
  if (/^(pode )?(salvar|salva|salve)( o treino| a ficha| ai| agora| por favor)*$/.test(text)) return { type: "save" };

  const workoutMatch = text.match(/^treino\s+([a-d])\b\s*(.*)$/);
  if (workoutMatch) {
    const letter = workoutMatch[1].toUpperCase();
    const rest = (workoutMatch[2] ?? "").trim();
    return { type: "workout", letter, name: rest ? capitalize(rest) : `Treino ${letter}` };
  }

  const parsed = parseVoiceExercise(raw);
  if (!parsed || !parsed.exercise) return { type: "ignore" };
  const { explicitSets: _s, explicitReps: _r, ...exercise } = parsed;
  const technique = spokenTechnique(raw);
  return { type: "exercise", exercise: technique ? { ...exercise, technique } : exercise };
}

/**
 * Uma fala inteira vira vários comandos. Exemplos:
 *   "supino reto, supino inclinado e supino declinado, quatro séries de
 *    dez a doze, vai ser um bi-set combinando exercício com exercício"
 *   "treino A peito, supino reto combinando com crucifixo 4 por 10 a 12"
 * Séries/reps faladas uma vez valem para os exercícios da mesma fala que
 * não tiveram as suas; a técnica falada combina os exercícios da fala.
 */
export function parseVoiceWorkoutBatch(raw: string): VoiceCommand[] {
  // Ajuste falado primeiro ("apague o anterior e escreva crucifixo..."):
  // faz o ajuste e o resto da fala monta o exercício em seguida.
  const adjustment = parseVoiceWorkoutAdjustment(raw);
  if (adjustment) {
    return adjustment.rest
      ? [adjustment.command, ...parseVoiceWorkoutBatch(adjustment.rest)]
      : [adjustment.command];
  }
  // "combinando com" sem dizer a técnica é bi-set, como o professor fala.
  const technique = spokenTechnique(raw) || (/\b(combinando|combina|junto)\b/i.test(raw) ? "bi-set" : "");
  let rest = raw.trim();
  const commands: VoiceCommand[] = [];
  // Comandos falados na mesma frase dos exercícios: "..., salvar o treino"
  // salva depois de preencher; "apaga tudo" limpa a ficha. Saem do texto
  // para não virarem exercício e voltam como comando no fim da lista.
  let tailCommand: VoiceCommand | null = null;
  const plain = normalize(rest);
  if (/\b(apaga|apague|limpa|limpe|exclui|exclua) (tudo|todos|a ficha|o treino)\b/.test(plain)) {
    tailCommand = { type: "clear" };
    rest = rest.replace(/\b(apaga|apague|limpa|limpe|exclui|exclua)\s+(tudo|todos|a ficha|o treino)\b/gi, " ");
  } else if (/\b(pode\s+)?(salvar|salva|salve)(\s+o\s+treino|\s+a\s+ficha)?\b/i.test(rest)) {
    tailCommand = { type: "save" };
    rest = rest.replace(/\b(pode\s+)?(salvar|salva|salve)(\s+o\s+treino|\s+a\s+ficha)?\b/gi, " ");
  }
  // "elevação lateral bi-set com elevação frontal": a técnica + "com" separa
  // os dois exercícios combinados. O "é" acentuado é ligação ("o segundo é
  // um crucifixo"), não o "e" que separa exercícios.
  rest = rest
    .replace(/\b(bi|tri|super|drop|cluster)[\s-]?set\s+com\b/gi, ", combinando com")
    .replace(/\s+(é|eh)\s+/gi, " ");

  const header = rest.match(/^treino\s+([a-d])\b\s*([^,;]*?)(?:[,;]\s*(.*))?$/i);
  if (header && (header[3] != null || !/\b(séries|series|por)\b/i.test(rest))) {
    const letter = header[1].toUpperCase();
    const name = (header[2] ?? "").trim();
    commands.push({ type: "workout", letter, name: name ? capitalize(name) : `Treino ${letter}` });
    rest = header[3] ?? "";
    if (!rest.trim()) return tailCommand ? [...commands, tailCommand] : commands;
  }

  const segments = rest
    .split(/[,;]|\b(?:e depois|depois|em seguida|combinando com|combina com|junto com|mais)\b|\be\b/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const exercises: RawVoiceExercise[] = [];
  for (const segment of segments) {
    const parsed = parseVoiceExercise(segment);
    if (!parsed) continue;
    if (!parsed.exercise) {
      // Trecho só com séries/reps: vale para os exercícios já falados.
      for (const ex of exercises) {
        if (parsed.explicitSets && !ex.explicitSets) { ex.sets = parsed.sets; ex.explicitSets = true; }
        if (parsed.explicitReps && !ex.explicitReps) { ex.reps = parsed.reps; ex.explicitReps = true; }
        if (parsed.load && !ex.load) ex.load = parsed.load;
      }
      continue;
    }
    exercises.push(parsed);
  }

  // Séries/reps faladas num exercício valem para os outros da mesma fala.
  const spokenSets = exercises.find((e) => e.explicitSets)?.sets;
  const spokenReps = exercises.find((e) => e.explicitReps)?.reps;
  for (const ex of exercises) {
    if (!ex.explicitSets && spokenSets) ex.sets = spokenSets;
    if (!ex.explicitReps && spokenReps) ex.reps = spokenReps;
    const { explicitSets: _s, explicitReps: _r, ...exercise } = ex;
    commands.push({
      type: "exercise",
      exercise: technique && (exercises.length > 1 || technique === "drop-set" || technique === "cluster-set") ? { ...exercise, technique } : exercise,
    });
  }
  if (tailCommand) commands.push(tailCommand);
  return commands.length ? commands : [{ type: "ignore" }];
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** Professor/instrutor que não é administrador: regras restritas do PRD. */
export function isProfessorStaff(staff: { isAdmin: boolean; cargo: string } | null | undefined): boolean {
  return !!staff && !staff.isAdmin && /professor|instrutor/i.test(staff.cargo ?? "");
}

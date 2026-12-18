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
  /** Técnica falada: "bi-set", "tri-set", "super-set", "drop-set", "cluster-set". */
  technique?: string;
}

export type VoiceCommand =
  | { type: "workout"; letter: string; name: string }
  | { type: "exercise"; exercise: VoiceExercise }
  | { type: "save" }
  | { type: "clear" }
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

function parseVoiceExercise(raw: string): RawVoiceExercise | null {
  // Técnica e frases de ligação saem do nome do exercício.
  const text = normalize(raw)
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
  };
}

export function parseVoiceWorkout(raw: string): VoiceCommand {
  const text = normalize(raw);
  if (!text) return { type: "ignore" };
  if (/\b(apaga|apague|limpa|limpe|exclui|exclua)( tudo| todos| a ficha| o treino)?$/.test(text)) return { type: "clear" };
  if (/^(pode )?(salvar|salva|salve)( o treino| a ficha)?$/.test(text)) return { type: "save" };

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
      exercise: technique && exercises.length > 1 ? { ...exercise, technique } : exercise,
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

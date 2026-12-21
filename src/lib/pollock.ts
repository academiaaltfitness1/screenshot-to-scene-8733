// Avaliação física no padrão Body Move usado na academia, dentro do ALT:
// coleta pela equipe (cadastro/professor) e demonstrativo de evolução para
// o aluno, sem integração/API externa inventada.
// Protocolo Pollock (Jackson & Pollock) de 7 dobras cutâneas:
// peitoral, axilar média, tríceps, subescapular, abdominal, suprailíaca e coxa.
// Densidade corporal pela equação de Jackson-Pollock e percentual de
// gordura pela equação de Siri.
export const POLLOCK7_SITES = [
  ["peitoral", "Peitoral (mm)"],
  ["axilar", "Axilar média (mm)"],
  ["triceps", "Tríceps (mm)"],
  ["subescapular", "Subescapular (mm)"],
  ["abdominal", "Abdominal (mm)"],
  ["suprailiaca", "Suprailíaca (mm)"],
  ["coxa", "Coxa (mm)"],
] as const;

export type PollockSex = "masculino" | "feminino";

export interface Pollock7Result {
  soma: number;
  densidade: number;
  percentualGordura: number;
  massaGorda: number | null;
  massaMagra: number | null;
}

const round = (v: number, casas = 1) => Math.round(v * 10 ** casas) / 10 ** casas;

export function pollock7(
  dobras: Partial<Record<(typeof POLLOCK7_SITES)[number][0], number | null | undefined>>,
  sexo: PollockSex,
  idade: number,
  peso?: number | null,
): Pollock7Result | null {
  const valores = POLLOCK7_SITES.map(([key]) => Number(dobras[key]));
  if (valores.some((v) => !Number.isFinite(v) || v <= 0)) return null;
  if (!Number.isFinite(idade) || idade <= 0) return null;
  const soma = valores.reduce((a, b) => a + b, 0);
  const densidade = sexo === "masculino"
    ? 1.112 - 0.00043499 * soma + 0.00000055 * soma * soma - 0.00028826 * idade
    : 1.097 - 0.00046971 * soma + 0.00000056 * soma * soma - 0.00012828 * idade;
  if (densidade <= 0) return null;
  const percentualGordura = 495 / densidade - 450;
  const temPeso = !!peso && Number.isFinite(peso) && peso > 0;
  return {
    soma: round(soma),
    densidade: round(densidade, 4),
    percentualGordura: round(percentualGordura),
    massaGorda: temPeso ? round((peso * percentualGordura) / 100) : null,
    massaMagra: temPeso ? round(peso - (peso * percentualGordura) / 100) : null,
  };
}

// Parâmetro de referência do percentual de gordura (faixas ACE):
// mostra onde o aluno está e onde fica o corpo atlético para o sexo dele.
export interface BodyFatBand { label: string; min: number; max: number }
export const BODY_FAT_BANDS: Record<PollockSex, BodyFatBand[]> = {
  masculino: [
    { label: "Essencial", min: 2, max: 5 },
    { label: "Atlético", min: 6, max: 13 },
    { label: "Em forma", min: 14, max: 17 },
    { label: "Aceitável", min: 18, max: 24 },
    { label: "Acima do ideal", min: 25, max: 40 },
  ],
  feminino: [
    { label: "Essencial", min: 10, max: 13 },
    { label: "Atlético", min: 14, max: 20 },
    { label: "Em forma", min: 21, max: 24 },
    { label: "Aceitável", min: 25, max: 31 },
    { label: "Acima do ideal", min: 32, max: 45 },
  ],
};

export function bodyFatParameter(percentual: number, sexo: PollockSex) {
  const bands = BODY_FAT_BANDS[sexo];
  const atual = bands.find((b) => percentual <= b.max) ?? bands[bands.length - 1];
  const atletico = bands[1];
  const faltam = percentual > atletico.max ? round(percentual - atletico.max) : 0;
  return { bands, atual, atletico, faltam, dentroDoAtletico: percentual >= atletico.min && percentual <= atletico.max };
}

// Lê o marcador gravado na observação da avaliação feita pelo professor.
export function parsePollockNote(notes: string | null | undefined) {
  const m = notes?.match(/\[\[ALT_POLLOCK7:(\{.*?\})\]\]/);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1]);
    return {
      sexo: (parsed.sexo === "feminino" ? "feminino" : "masculino") as PollockSex,
      idade: Number(parsed.idade) || null,
      dobras: (parsed.dobras ?? {}) as Record<string, string | number>,
      soma: Number(parsed.soma) || null,
      densidade: Number(parsed.densidade) || null,
      pescoco: Number(parsed.pescoco) || null,
    };
  } catch { return null; }
}

// Pescoço não tem coluna própria: mora em marcador na observação.
export function parseNeckCm(notes: string | null | undefined): number | null {
  const fromPollock = parsePollockNote(notes)?.pescoco;
  if (fromPollock) return fromPollock;
  const m = notes?.match(/\[\[ALT_NECK:([\d.,]+)\]\]/);
  return m ? Number(m[1].replace(",", ".")) || null : null;
}

export function cleanAssessmentNotes(notes: string | null | undefined): string {
  return (notes ?? "")
    .replace(/\[\[ALT_POLLOCK7:\{.*?\}\]\]/g, "")
    .replace(/\[\[ALT_NECK:[\d.,]+\]\]/g, "")
    .replace(/\[\[ALT_FOTO:[^\]]+\]\]/g, "")
    .replace(/Pollock 7 dobras \([^)]*\):[^.]*\./g, "")
    .trim();
}

export function ageFromBirthDate(birthDate: string | null | undefined, today = new Date()): number | null {
  if (!birthDate) return null;
  const born = new Date(`${birthDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(born.getTime())) return null;
  let age = today.getFullYear() - born.getFullYear();
  const monthDiff = today.getMonth() - born.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < born.getDate())) age--;
  return age > 0 ? age : null;
}


// Indicadores do demonstrativo Body Move calculados dos dados coletados:
// IMC, relação cintura/quadril (RCQ) e faixa de peso ideal pelo IMC.
export function waistHipRatio(cintura?: number | null, quadril?: number | null): number | null {
  if (!cintura || !quadril || cintura <= 0 || quadril <= 0) return null;
  return round(cintura / quadril, 2);
}

export function waistHipLabel(rcq: number, sexo: PollockSex): string {
  const limite = sexo === "masculino" ? 0.9 : 0.85;
  return rcq <= limite ? "Dentro do ideal" : "Acima do ideal";
}

export function idealWeightRange(altura?: number | null): { min: number; max: number } | null {
  if (!altura || altura <= 0) return null;
  const h = altura > 3 ? altura / 100 : altura;
  return { min: round(18.5 * h * h), max: round(24.9 * h * h) };
}

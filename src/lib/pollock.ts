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
    .replace(/\[\[ALT_BODYMOVE:[^\]]+\]\]/g, "")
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

// ---- BodyMove completo (fotos do programa usado na academia) ----
// Dobras cutâneas coletadas em 1ª/2ª/3ª medida, valor pela mediana
// (pelo menos duas amostras, como no BodyMove). São 9 dobras; o Pollock
// de 7 usa tricipital (= tríceps), peitoral, subescapular, axilar-média,
// suprailíaca, abdominal e coxa. Bicipital e panturrilha ficam registradas
// e entram no comparativo.
export const BODYMOVE_SKINFOLDS = [
  ["tricipital", "Tricipital"], ["bicipital", "Bicipital"], ["peitoral", "Peitoral"],
  ["subescapular", "Subescapular"], ["axilar", "Axilar-média"], ["suprailiaca", "Suprailíaca"],
  ["abdominal", "Abdominal"], ["coxa", "Coxa"], ["panturrilha", "Panturrilha"],
] as const;

export function skinfoldMedian(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (v.length === 0) return null;
  if (v.length === 1) return v[0];
  const mid = Math.floor(v.length / 2);
  return round(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2, 2);
}

export type SkinfoldMeasures = Record<string, (string | number | null | undefined)[]>;

export function skinfoldMedians(measures: SkinfoldMeasures): Record<string, number | null> {
  return Object.fromEntries(BODYMOVE_SKINFOLDS.map(([key]) => [
    key,
    skinfoldMedian((measures[key] ?? []).map((x) => (x === "" || x == null ? null : Number(String(x).replace(",", "."))))),
  ]));
}

// Medianas das 9 dobras -> entrada do Pollock 7 (tricipital é o tríceps).
export function pollockFromMedians(medians: Record<string, number | null>) {
  return {
    peitoral: medians.peitoral, axilar: medians.axilar, triceps: medians.tricipital,
    subescapular: medians.subescapular, abdominal: medians.abdominal,
    suprailiaca: medians.suprailiaca, coxa: medians.coxa,
  };
}

// Composição corporal como na tela do BodyMove: gordura atual, ideal
// mínimo/máximo, peso atual/ideal mínimo/máximo, peso gordo/magro e
// resultado. Faixa ideal = "Em forma" do parâmetro; peso ideal calculado
// mantendo a massa magra nessa faixa de gordura.
export interface BodyComposition {
  gorduraAtual: number; idealMin: number; idealMax: number;
  pesoAtual: number; pesoIdealMin: number; pesoIdealMax: number;
  pesoGordo: number; pesoMagro: number; resultado: string;
}
export function bodyComposition(peso: number | null | undefined, percentual: number | null | undefined, sexo: PollockSex): BodyComposition | null {
  if (!peso || !percentual || peso <= 0 || percentual <= 0 || percentual >= 100) return null;
  const pesoGordo = (peso * percentual) / 100;
  const pesoMagro = peso - pesoGordo;
  const ideal = BODY_FAT_BANDS[sexo][2]; // Em forma
  const atual = bodyFatParameter(percentual, sexo).atual;
  return {
    gorduraAtual: round(percentual, 2), idealMin: ideal.min, idealMax: ideal.max,
    pesoAtual: round(peso, 2),
    pesoIdealMin: round(pesoMagro / (1 - ideal.min / 100), 2),
    pesoIdealMax: round(pesoMagro / (1 - ideal.max / 100), 2),
    pesoGordo: round(pesoGordo, 2), pesoMagro: round(pesoMagro, 2),
    resultado: atual.label === "Aceitável" ? "Na Média" : atual.label,
  };
}

// Antropometria/perimetria sem coluna própria (ombro, antebraço e
// panturrilha direita/esquerda), padrão de pontos anatômicos, medidas
// 1ª/2ª/3ª + medianas das 9 dobras e composição: marcador na observação,
// sem migração de banco. Avaliação salva assim compara com as próximas.
export interface BodyMoveExtra {
  ombro: number | null; antebracoDireito: number | null; antebracoEsquerdo: number | null;
  panturrilhaDireita: number | null; panturrilhaEsquerda: number | null;
  padrao: string; medidas: Record<string, (number | null)[]>;
  medianas: Record<string, number | null>; composicao: BodyComposition | null;
}
export function bodyMoveMarker(extra: BodyMoveExtra): string {
  return `[[ALT_BODYMOVE:${encodeURIComponent(JSON.stringify(extra))}]]`;
}
export function parseBodyMoveNote(notes: string | null | undefined): BodyMoveExtra | null {
  const m = notes?.match(/\[\[ALT_BODYMOVE:([^\]]+)\]\]/);
  if (!m) return null;
  try {
    const p = JSON.parse(decodeURIComponent(m[1]));
    const n = (v: unknown) => (Number(v) > 0 ? Number(v) : null);
    return {
      ombro: n(p.ombro), antebracoDireito: n(p.antebracoDireito), antebracoEsquerdo: n(p.antebracoEsquerdo),
      panturrilhaDireita: n(p.panturrilhaDireita), panturrilhaEsquerda: n(p.panturrilhaEsquerda),
      padrao: String(p.padrao ?? "Pollock"),
      medidas: (p.medidas ?? {}) as Record<string, (number | null)[]>,
      medianas: (p.medianas ?? {}) as Record<string, number | null>,
      composicao: (p.composicao ?? null) as BodyComposition | null,
    };
  } catch { return null; }
}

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

export function ageFromBirthDate(birthDate: string | null | undefined, today = new Date()): number | null {
  if (!birthDate) return null;
  const born = new Date(`${birthDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(born.getTime())) return null;
  let age = today.getFullYear() - born.getFullYear();
  const monthDiff = today.getMonth() - born.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < born.getDate())) age--;
  return age > 0 ? age : null;
}

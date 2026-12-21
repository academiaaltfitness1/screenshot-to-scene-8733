// Planos do panfleto da ALT FITNESS (foto de 21/12/2026).
// O preco guardado e SEMPRE o valor mensal. Semestral e 59,90/mes
// (nao 359,40) e anual e 54,90/mes (nao 658,80): o sistema multiplica
// pelos meses ao lancar. A 1a parcela sai no dinheiro/Pix com a taxa
// de matricula (R$ 10); o restante vai no cartao de credito
// (semestral ate 5x, anual ate 11x).
export interface FlyerPlan {
  name: string;
  modality: string;
  months: number;
  price: number;
  active: boolean;
}

export const FLYER_PLANS: FlyerPlan[] = [
  { name: "Mensal — 1 modalidade", modality: "1 modalidade", months: 1, price: 70, active: true },
  { name: "Semestral — 1 modalidade", modality: "1 modalidade", months: 6, price: 59.9, active: true },
  { name: "Anual — 1 modalidade", modality: "1 modalidade", months: 12, price: 54.9, active: true },
  { name: "Combo mensal — 2 modalidades", modality: "2 modalidades", months: 1, price: 120, active: true },
  { name: "Combo anual — 2 modalidades", modality: "2 modalidades", months: 12, price: 105, active: true },
  { name: "Master — todas as modalidades", modality: "Todas as modalidades", months: 1, price: 180, active: true },
];

export const ENROLLMENT_FEE = 10;
export const DROP_IN_PRICE = 20;
export const ASSESSMENT_PRICE = 70;

export interface PlanLike {
  id?: string;
  name: string;
  modality: string;
  months: number;
  price: number;
  active?: boolean;
}

function norm(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function category(plan: PlanLike): "master" | "combo" | "single" {
  const text = norm(`${plan.name} ${plan.modality}`);
  if (text.includes("master") || text.includes("todas")) return "master";
  if (text.includes("combo") || text.includes("2 modalidade")) return "combo";
  return "single";
}

const close = (a: number, b: number) => Math.abs(Number(a) - b) < 0.005;

/** Plano do panfleto correspondente, quando este registro e ele ou uma
 *  copia antiga dele (mesmo periodo/categoria, com preco mensal ou com
 *  o valor total lancado no lugar do mensal). Plano personalizado com
 *  outro preco nao casa e continua aparecendo normalmente. */
export function flyerPlanFor(plan: PlanLike): FlyerPlan | null {
  const cat = category(plan);
  return (
    FLYER_PLANS.find(
      (preset) =>
        preset.months === plan.months &&
        category(preset) === cat &&
        (close(plan.price, preset.price) || close(plan.price, preset.price * preset.months)),
    ) ?? null
  );
}

export function isExactFlyerPlan(plan: PlanLike): boolean {
  const preset = flyerPlanFor(plan);
  return !!preset && plan.name === preset.name && close(plan.price, preset.price) && plan.active !== false;
}

function score(plan: PlanLike): number {
  const preset = flyerPlanFor(plan);
  if (!preset) return 0;
  let s = 0;
  if (plan.name === preset.name) s += 4;
  if (close(plan.price, preset.price)) s += 2;
  if (plan.active !== false) s += 1;
  return s;
}

/** Um plano de cada: copias repetidas do panfleto (inclusive a antiga
 *  com valor total, ex. semestral 359,40) somem da lista e da escolha,
 *  ficando a versao certa com valor mensal. Nada e apagado do banco. */
export function dedupePlans<T extends PlanLike>(plans: T[]): T[] {
  const best = new Map<string, T>();
  const rest: T[] = [];
  for (const plan of plans) {
    const preset = flyerPlanFor(plan);
    if (!preset) {
      rest.push(plan);
      continue;
    }
    const current = best.get(preset.name);
    if (!current || score(plan) > score(current)) best.set(preset.name, plan);
  }
  const order = new Map(FLYER_PLANS.map((p, i) => [p.name, i]));
  const canonical = [...best.values()].sort(
    (a, b) => (order.get(flyerPlanFor(a)!.name) ?? 99) - (order.get(flyerPlanFor(b)!.name) ?? 99),
  );
  return [...canonical, ...rest];
}

/** Copias repetidas do panfleto que nao sao a versao escolhida. */
export function duplicateFlyerPlans<T extends PlanLike>(plans: T[]): T[] {
  const kept = new Set(dedupePlans(plans));
  return plans.filter((plan) => flyerPlanFor(plan) && !kept.has(plan));
}

/** Resolve o plano escolhido mesmo se o rascunho apontava para uma
 *  copia repetida: devolve a versao certa do mesmo plano. */
export function resolvePlan<T extends PlanLike>(plans: T[], planId: string): T | undefined {
  const deduped = dedupePlans(plans);
  const direct = deduped.find((p) => p.id === planId);
  if (direct) return direct;
  const original = plans.find((p) => p.id === planId);
  const preset = original ? flyerPlanFor(original) : null;
  if (preset) return deduped.find((p) => flyerPlanFor(p)?.name === preset.name);
  return original;
}

export interface InstallmentBreakdown {
  first: number;
  restCount: number;
  restEach: number;
  total: number;
}

/** Conta certinha ao escolher o plano: 1a parcela (mensalidade + taxa
 *  de matricula) no dinheiro/Pix e o restante no cartao.
 *  Semestral: 69,90 + 5x 59,90 = 369,40.
 *  Anual: 64,90 + 11x 54,90 = 668,80. */
export function installmentBreakdown(monthlyPrice: number, months: number, enrollmentFee: number): InstallmentBreakdown {
  const first = monthlyPrice + enrollmentFee;
  const restCount = Math.max(0, months - 1);
  return {
    first,
    restCount,
    restEach: monthlyPrice,
    total: first + restCount * monthlyPrice,
  };
}

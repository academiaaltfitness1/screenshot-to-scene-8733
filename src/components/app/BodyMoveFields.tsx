import {
  BODYMOVE_SKINFOLDS, bodyComposition, skinfoldMedians,
  type PollockSex, type SkinfoldMeasures,
} from "@/lib/pollock";

const fmt = (v: number | null | undefined, casas = 2) =>
  v == null || !Number.isFinite(Number(v)) ? "—"
    : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

type Variant = "light" | "dark";
const cls = (v: Variant) => v === "dark"
  ? { box: "rounded-xl border border-[#facc15]/30 bg-black p-3", title: "font-extrabold", sub: "text-xs text-zinc-400",
      label: "text-xs text-zinc-400", input: "mt-1 w-full rounded-lg border border-white/15 bg-[#151515] p-2.5 text-white",
      cell: "rounded-lg bg-[#151515] p-2.5", strong: "text-[#facc15]" }
  : { box: "rounded-md border border-border bg-card/60 p-3", title: "text-sm font-semibold", sub: "text-xs text-muted-foreground",
      label: "text-xs text-muted-foreground", input: "mt-1 w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm",
      cell: "rounded-md bg-secondary p-2.5", strong: "" };

/** Antropometria extra + padrão anatômico + dobras cutâneas 1ª/2ª/3ª
 * medida com mediana, igual às telas do BodyMove. Usado no cadastro do
 * aluno (recepção) e no ALT Professor; quem salva é a tela de cada um. */
export function BodyMoveFields({ variant, extra, onExtra, measures, onMeasures }: {
  variant: Variant;
  extra: Record<string, string>;
  onExtra: (key: string, value: string) => void;
  measures: SkinfoldMeasures;
  onMeasures: (m: SkinfoldMeasures) => void;
}) {
  const c = cls(variant);
  const medianas = skinfoldMedians(measures);
  const setMeasure = (key: string, idx: number, value: string) => {
    const row = [...(measures[key] ?? ["", "", ""])];
    row[idx] = value;
    onMeasures({ ...measures, [key]: row });
  };
  const antropometria: [string, string][] = [
    ["ombro", "Ombro (cm)"],
    ["forearm_right", "Antebraço dir. (cm)"], ["forearm_left", "Antebraço esq. (cm)"],
    ["calf_right", "Panturrilha dir. (cm)"], ["calf_left", "Panturrilha esq. (cm)"],
  ];
  return (
    <div className="space-y-3">
      <div className={c.box}>
        <p className={c.title}>Antropometria — perimetria direita e esquerda</p>
        <p className={c.sub}>Massa corporal, estatura, pescoço, tórax, cintura, abdome e quadril ficam nos campos acima; braço e coxa direita/esquerda nas circunferências. Aqui vão ombro, antebraço e panturrilha dos dois lados.</p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {antropometria.map(([key, label]) => (
            <label key={key} className={c.label}>{label}
              <input inputMode="decimal" value={extra[key] ?? ""} onChange={(e) => onExtra(key, e.target.value)} className={c.input} />
            </label>
          ))}
          <label className={c.label}>Padrão de pontos anatômicos
            <select value={extra.padrao ?? "Pollock"} onChange={(e) => onExtra("padrao", e.target.value)} className={c.input}>
              {["Pollock", "McArdle", "Lohman", "Outro"].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          {(extra.padrao ?? "Pollock") === "Outro" && (
            <label className={c.label}>Outro padrão (qual?)
              <input value={extra.padrao_outro ?? ""} onChange={(e) => onExtra("padrao_outro", e.target.value)} className={c.input} />
            </label>
          )}
        </div>
      </div>

      <div className={c.box}>
        <p className={c.title}>Dobras cutâneas (mm) — 1ª, 2ª e 3ª medida</p>
        <p className={c.sub}>Como no BodyMove: a dobra é calculada pela mediana — preencha pelo menos duas amostras de cada dobra para obter o valor mediano. O Pollock de 7 usa as medianas de tricipital, peitoral, subescapular, axilar-média, suprailíaca, abdominal e coxa.</p>
        <div className="mt-2 space-y-1.5">
          <div className="grid grid-cols-[1fr_repeat(4,minmax(0,0.72fr))] items-center gap-1.5 text-[11px] font-bold">
            <span>Dobra</span><span>1ª medida</span><span>2ª medida</span><span>3ª medida</span><span>Mediana</span>
          </div>
          {BODYMOVE_SKINFOLDS.map(([key, label]) => (
            <div key={key} className="grid grid-cols-[1fr_repeat(4,minmax(0,0.72fr))] items-center gap-1.5">
              <span className="text-sm">{label}</span>
              {[0, 1, 2].map((idx) => (
                <input key={idx} inputMode="decimal" aria-label={`${label} ${idx + 1}ª medida`}
                  value={String(measures[key]?.[idx] ?? "")}
                  onChange={(e) => setMeasure(key, idx, e.target.value)} className={c.input + " mt-0 px-2 py-1.5 text-right"} />
              ))}
              <strong className={`text-right ${c.strong}`}>{fmt(medianas[key])}</strong>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Composição corporal igual à tela do BodyMove: resultados + gráfico de
 * barras Atual / P. Mín / P. Máx / Gordo / Magro. */
export function BodyCompositionPanel({ variant, peso, percentual, sexo }: {
  variant: Variant; peso: number | null | undefined; percentual: number | null | undefined; sexo: PollockSex;
}) {
  const comp = bodyComposition(peso, percentual, sexo);
  if (!comp) return null;
  const c = cls(variant);
  const barras: [string, number, string][] = [
    ["Atual", comp.pesoAtual, "bg-sky-500"], ["P. Mín", comp.pesoIdealMin, "bg-red-500"],
    ["P. Máx", comp.pesoIdealMax, "bg-slate-400"], ["Gordo", comp.pesoGordo, "bg-amber-500"],
    ["Magro", comp.pesoMagro, "bg-emerald-500"],
  ];
  const max = Math.max(...barras.map(([, v]) => v), 1);
  const linhas: [string, string][] = [
    ["Gordura atual", `${fmt(comp.gorduraAtual)} %`], ["Ideal mínimo", `${fmt(comp.idealMin)} %`],
    ["Ideal máximo", `${fmt(comp.idealMax)} %`], ["Peso atual", `${fmt(comp.pesoAtual)} kg`],
    ["Ideal mínimo", `${fmt(comp.pesoIdealMin)} kg`], ["Ideal máximo", `${fmt(comp.pesoIdealMax)} kg`],
    ["Peso gordo", `${fmt(comp.pesoGordo)} kg`], ["Peso magro", `${fmt(comp.pesoMagro)} kg`],
  ];
  return (
    <div className={c.box}>
      <p className={c.title}>Composição corporal — Protocolo Pollock (7 dobras)</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-sm font-bold">Resultados</p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {linhas.map(([label, value], i) => (
              <li key={i} className="flex justify-between"><span>{label}:</span><strong className={c.strong}>{value}</strong></li>
            ))}
            <li className="flex justify-between border-t pt-1"><span>Resultado:</span><strong className={c.strong}>{comp.resultado}</strong></li>
          </ul>
        </div>
        <div>
          <p className="text-center text-sm font-bold">Composição corporal (kg)</p>
          <div className="mt-2 flex h-36 items-end gap-2">
            {barras.map(([label, value, color]) => (
              <div key={label} className="flex flex-1 flex-col items-center justify-end gap-1">
                <span className="text-[11px] font-bold">{fmt(value)}</span>
                <div className={`w-full rounded-t ${color}`} style={{ height: `${Math.max(6, (value / max) * 104)}px` }} />
                <span className="text-[11px]">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

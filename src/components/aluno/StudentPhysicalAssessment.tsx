import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Ruler } from "lucide-react";
import { supabase } from "@/lib/supabase-app";
import { BODYMOVE_SKINFOLDS, POLLOCK7_SITES, bodyFatParameter, cleanAssessmentNotes, idealWeightRange, parseBodyMoveNote, parseNeckCm, parsePollockNote, waistHipLabel, waistHipRatio } from "@/lib/pollock";
import { BodyCompositionPanel } from "@/components/app/BodyMoveFields";
import { bmi, bmiLabel } from "@/lib/bmi";

const fmt = (v: number | null | undefined, casas = 1) =>
  v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const fmtDate = (iso: string) => new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("pt-BR");

/** Avaliação física do aluno: resultado do Pollock 7 dobras feito pelo
 * professor (peso, % de gordura, massa magra/gorda, as 7 dobras) e o
 * parâmetro de onde ele está e onde fica o corpo atlético. */
export function StudentPhysicalAssessment({ studentId }: { studentId: string }) {
  const { data = [], isLoading } = useQuery({
    queryKey: ["student-assessments", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("assessments").select("*")
        .eq("student_id", studentId).order("assessed_at", { ascending: false }).limit(12);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 60000,
  });
  const latest: any = data[0] ?? null;
  const pollock = latest ? parsePollockNote(latest.notes) : null;
  const percentual = latest?.body_fat != null ? Number(latest.body_fat) : null;
  const peso = latest?.weight != null ? Number(latest.weight) : null;
  const massaGorda = peso != null && percentual != null ? (peso * percentual) / 100 : null;
  const massaMagra = latest?.muscle_mass != null ? Number(latest.muscle_mass)
    : peso != null && massaGorda != null ? peso - massaGorda : null;
  const parametro = percentual != null && pollock ? bodyFatParameter(percentual, pollock.sexo) : null;
  const bodyMove = latest ? parseBodyMoveNote(latest.notes) : null;
  const medidas: [string, any][] = latest ? [
    ["Pescoço", parseNeckCm(latest.notes)], ["Ombro", bodyMove?.ombro], ["Tórax", latest.chest],
    ["Cintura", latest.waist], ["Abdômen", latest.abdomen], ["Quadril", latest.hip],
    ["Braço dir.", latest.arm_right], ["Braço esq.", latest.arm_left],
    ["Antebraço dir.", bodyMove?.antebracoDireito], ["Antebraço esq.", bodyMove?.antebracoEsquerdo],
    ["Coxa dir.", latest.thigh_right], ["Coxa esq.", latest.thigh_left],
    ["Panturrilha dir.", bodyMove?.panturrilhaDireita ?? latest.calf], ["Panturrilha esq.", bodyMove?.panturrilhaEsquerda],
  ].filter(([, v]) => v != null) as [string, any][] : [];
  const observacao = latest ? cleanAssessmentNotes(latest.notes) : "";
  const imc = latest ? bmi(peso, latest.height != null ? Number(latest.height) : null) : null;
  const rcq = latest ? waistHipRatio(latest.waist != null ? Number(latest.waist) : null, latest.hip != null ? Number(latest.hip) : null) : null;
  const pesoIdeal = latest ? idealWeightRange(latest.height != null ? Number(latest.height) : null) : null;

  return (
    <section className="rounded-xl border border-[#facc15]/30 bg-[#151515] p-3">
      <h2 className="flex items-center gap-2 text-lg font-extrabold">
        <Ruler className="text-[#facc15]" /> Avaliação física
      </h2>
      <p className="mt-0.5 text-xs text-zinc-400">Body Move · Protocolo Pollock — 7 dobras cutâneas, medido pelo professor. Seu demonstrativo e sua evolução ficam aqui.</p>

      {isLoading ? <p className="mt-3 text-sm text-zinc-400">Carregando sua avaliação…</p>
      : !latest ? (
        <div className="mt-3 rounded-lg bg-black p-3">
          <p className="text-sm text-zinc-300">Você ainda não tem avaliação física registrada.</p>
          <p className="mt-1 text-sm text-zinc-400">
            Peça ao professor na academia: ele mede seu peso e as 7 dobras
            ({POLLOCK7_SITES.map(([, label]) => label.replace(" (mm)", "").toLowerCase()).join(", ")})
            e o resultado aparece aqui — percentual de gordura, massa magra e o parâmetro do corpo atlético.
          </p>
        </div>
      ) : (<>
        <p className="mt-2 text-xs font-bold text-zinc-400">Última avaliação: {fmtDate(latest.assessed_at)}</p>
        <div className="mt-2 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          {[
            [percentual != null ? `${fmt(percentual)}%` : "—", "gordura corporal"],
            [peso != null ? `${fmt(peso)} kg` : "—", "peso corporal"],
            [massaMagra != null ? `${fmt(massaMagra)} kg` : "—", "peso magro: músculos + ossos + vísceras"],
            [massaGorda != null ? `${fmt(massaGorda)} kg` : "—", "peso gordo: só a gordura"],
          ].map(([value, label]) => (
            <div key={label} className="rounded-lg bg-black p-2">
              <p className="text-2xl font-black text-[#facc15]">{value}</p>
              <p className="text-[11px] text-zinc-400">{label}</p>
            </div>
          ))}
        </div>

        {(imc != null || rcq != null || pesoIdeal) && (
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-black p-2"><p className="text-xl font-black text-[#facc15]">{imc != null ? fmt(imc) : "—"}</p><p className="text-[11px] text-zinc-400">IMC{imc != null ? ` · ${bmiLabel(imc)}` : ""}</p></div>
            <div className="rounded-lg bg-black p-2"><p className="text-xl font-black text-[#facc15]">{rcq != null ? fmt(rcq, 2) : "—"}</p><p className="text-[11px] text-zinc-400">cintura/quadril{rcq != null && pollock ? ` · ${waistHipLabel(rcq, pollock.sexo)}` : ""}</p></div>
            <div className="rounded-lg bg-black p-2"><p className="text-xl font-black text-[#facc15]">{pesoIdeal ? `${fmt(pesoIdeal.min)}–${fmt(pesoIdeal.max)} kg` : "—"}</p><p className="text-[11px] text-zinc-400">peso ideal (IMC)</p></div>
          </div>
        )}

        {parametro && percentual != null && (
          <div className="mt-3 rounded-lg bg-black p-3">
            <p className="text-sm">
              Você está em <strong className="text-[#facc15]">{parametro.atual.label}</strong> ({fmt(percentual)}%).
              {" "}O corpo atlético {pollock!.sexo === "feminino" ? "feminino" : "masculino"} fica entre{" "}
              <strong>{parametro.atletico.min}% e {parametro.atletico.max}%</strong>
              {parametro.dentroDoAtletico
                ? " — você já está nessa faixa. Parabéns, mantenha!"
                : parametro.faltam > 0
                  ? ` — faltam ${fmt(parametro.faltam)} pontos para entrar nela.`
                  : "."}
            </p>
            {/* Escala: cada faixa com largura proporcional, marcador onde ele está. */}
            <div className="relative mt-3">
              <div className="flex h-3 overflow-hidden rounded-full">
                {parametro.bands.map((b, i) => (
                  <div key={b.label} title={`${b.label}: ${b.min}–${b.max}%`}
                    className={["bg-sky-500", "bg-emerald-500", "bg-lime-500", "bg-amber-500", "bg-red-500"][i]}
                    style={{ width: `${((b.max - (i === 0 ? b.min : parametro.bands[i - 1].max)) / (parametro.bands[parametro.bands.length - 1].max - parametro.bands[0].min)) * 100}%` }} />
                ))}
              </div>
              <div className="absolute -top-1 h-5 w-1 -translate-x-1/2 rounded bg-white shadow"
                style={{ left: `${Math.min(100, Math.max(0, ((percentual - parametro.bands[0].min) / (parametro.bands[parametro.bands.length - 1].max - parametro.bands[0].min)) * 100))}%` }} />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
              {parametro.bands.map((b, i) => (
                <span key={b.label} className={b.label === parametro.atual.label ? "font-black text-white" : ""}>
                  <span className={"mr-1 inline-block h-2 w-2 rounded-sm " + ["bg-sky-500", "bg-emerald-500", "bg-lime-500", "bg-amber-500", "bg-red-500"][i]} />
                  {b.label} {b.min}–{b.max}%
                </span>
              ))}
            </div>
          </div>
        )}

        {pollock && (
          <div className="mt-3">
            <BodyCompositionPanel variant="dark" peso={peso} percentual={percentual} sexo={pollock.sexo} />
          </div>
        )}

        {(pollock || bodyMove) && (
          <details className="mt-3 rounded-lg bg-black p-3">
            <summary className="cursor-pointer text-sm font-bold text-zinc-200">
              Dobras cutâneas medidas{pollock?.soma ? ` · soma das 7 do Pollock ${fmt(pollock.soma)} mm` : ""}{bodyMove ? ` · padrão ${bodyMove.padrao}` : ""}
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-sm sm:grid-cols-3">
              {BODYMOVE_SKINFOLDS.map(([key, label]) => {
                const mediana = bodyMove?.medianas[key]
                  ?? (key === "tricipital" ? pollock?.dobras.triceps : pollock?.dobras[key]);
                const amostras = (bodyMove?.medidas[key] ?? []).filter((v) => v != null);
                return (
                  <p key={key} className="rounded bg-[#151515] px-2 py-1.5">
                    {label}: <strong className="text-[#facc15]">{mediana != null ? `${fmt(Number(mediana))} mm` : "—"}</strong>
                    {amostras.length > 1 && <span className="block text-[11px] text-zinc-400">medidas {amostras.map((v) => fmt(Number(v))).join(" · ")} → mediana</span>}
                  </p>
                );
              })}
              {pollock?.densidade != null && (
                <p className="rounded bg-[#151515] px-2 py-1.5">Densidade: <strong className="text-[#facc15]">{fmt(pollock.densidade, 4)}</strong></p>
              )}
            </div>
          </details>
        )}

        {medidas.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
            {medidas.map(([label, v]) => (
              <span key={label} className="rounded-full border border-white/15 px-2.5 py-1">{label}: <strong>{fmt(Number(v))} cm</strong></span>
            ))}
          </div>
        )}
        {observacao && <p className="mt-3 whitespace-pre-wrap text-sm text-zinc-300">{observacao}</p>}

        {data.length > 1 && (() => {
          const anterior: any = data[1];
          const linhas: [string, number | null, string, boolean][] = [
            ["Peso corporal", latest.weight != null && anterior.weight != null ? Number(latest.weight) - Number(anterior.weight) : null, "kg", false],
            ["% de gordura", latest.body_fat != null && anterior.body_fat != null ? Number(latest.body_fat) - Number(anterior.body_fat) : null, "pontos", true],
            ["Massa magra", latest.muscle_mass != null && anterior.muscle_mass != null ? Number(latest.muscle_mass) - Number(anterior.muscle_mass) : null, "kg", false],
            ["Cintura", latest.waist != null && anterior.waist != null ? Number(latest.waist) - Number(anterior.waist) : null, "cm", true],
            ["Abdômen", latest.abdomen != null && anterior.abdomen != null ? Number(latest.abdomen) - Number(anterior.abdomen) : null, "cm", true],
            ["Quadril", latest.hip != null && anterior.hip != null ? Number(latest.hip) - Number(anterior.hip) : null, "cm", true],
            ["Braço dir.", latest.arm_right != null && anterior.arm_right != null ? Number(latest.arm_right) - Number(anterior.arm_right) : null, "cm", false],
            ["Coxa dir.", latest.thigh_right != null && anterior.thigh_right != null ? Number(latest.thigh_right) - Number(anterior.thigh_right) : null, "cm", false],
            ["Panturrilha", latest.calf != null && anterior.calf != null ? Number(latest.calf) - Number(anterior.calf) : null, "cm", false],
            ["Soma das 7 dobras", (() => { const a = parsePollockNote(latest.notes)?.soma; const b = parsePollockNote(anterior.notes)?.soma; return a != null && b != null ? a - b : null; })(), "mm", true],
            ...((): [string, number | null, string, boolean][] => {
              const a = parseBodyMoveNote(latest.notes); const b = parseBodyMoveNote(anterior.notes);
              const d = (x?: number | null, y?: number | null) => x != null && y != null ? x - y : null;
              return [
                ["Massa gorda", d(a?.composicao?.pesoGordo, b?.composicao?.pesoGordo), "kg", true],
                ["Ombro", d(a?.ombro, b?.ombro), "cm", false],
                ["Antebraço dir.", d(a?.antebracoDireito, b?.antebracoDireito), "cm", false],
                ["Antebraço esq.", d(a?.antebracoEsquerdo, b?.antebracoEsquerdo), "cm", false],
                ["Panturrilha dir.", d(a?.panturrilhaDireita, b?.panturrilhaDireita), "cm", false],
                ["Panturrilha esq.", d(a?.panturrilhaEsquerda, b?.panturrilhaEsquerda), "cm", false],
              ];
            })(),
          ];
          if (!linhas.some(([, d]) => d != null)) return null;
          return (
            <div className="mt-3 rounded-lg bg-black p-3">
              <p className="text-sm font-bold">Sua evolução — última × anterior ({fmtDate(anterior.assessed_at)} → {fmtDate(latest.assessed_at)})</p>
              <ul className="mt-1.5 grid gap-x-6 text-sm sm:grid-cols-2">
                {linhas.map(([label, d, unit, menorMelhor]) => d == null ? null : (
                  <li key={label} className="flex justify-between">
                    <span className="text-zinc-300">{label}</span>
                    <strong className={d === 0 ? "text-zinc-400" : (d < 0) === menorMelhor ? "text-emerald-400" : "text-amber-300"}>
                      {d > 0 ? "+" : ""}{fmt(d)} {unit}
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
        {data.length > 1 && (
          <details className="mt-3 rounded-lg bg-black p-3">
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold text-zinc-200">
              <ClipboardList size={15} className="text-[#facc15]" /> Avaliações anteriores ({data.length - 1})
            </summary>
            <ul className="mt-2 space-y-1 text-sm">
              {data.slice(1).map((a: any) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 rounded bg-[#151515] px-2.5 py-2">
                  <span>{fmtDate(a.assessed_at)}</span>
                  <span className="text-zinc-400">
                    {a.weight != null ? `${fmt(Number(a.weight))} kg` : ""}
                    {a.body_fat != null ? ` · ${fmt(Number(a.body_fat))}% gordura` : ""}
                    {a.muscle_mass != null ? ` · massa magra ${fmt(Number(a.muscle_mass))} kg` : ""}
                    {parsePollockNote(a.notes)?.soma ? ` · soma dobras ${fmt(parsePollockNote(a.notes)!.soma)} mm` : ""}
                    {a.waist != null ? ` · cintura ${fmt(Number(a.waist))} cm` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </>)}
    </section>
  );
}

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { Field } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fmtDate, errMsg } from "@/lib/format";
import { todayISO } from "@/lib/access";
import {
  BODYMOVE_SKINFOLDS, ageFromBirthDate, bodyComposition, bodyFatParameter, bodyMoveMarker,
  idealWeightRange, parseBodyMoveNote, parseNeckCm, parsePollockNote, pollock7, pollockFromMedians,
  skinfoldMedians, waistHipLabel, waistHipRatio, type PollockSex, type SkinfoldMeasures,
} from "@/lib/pollock";
import { AssessmentVoiceButton, BodyCompositionPanel, BodyMoveFields, handleAssessmentEnter } from "@/components/app/BodyMoveFields";
import { bmi, bmiLabel } from "@/lib/bmi";

const num = (v?: string) => (v?.trim() ? Number(v.replace(",", ".")) : null);
const fmt = (v: number | null | undefined, casas = 1) =>
  v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

const CIRCUNFERENCIAS: [string, string][] = [
  ["pescoco", "Pescoço (cm)"], ["chest", "Tórax (cm)"],
  ["arm_right", "Braço dir. (cm)"], ["arm_left", "Braço esq. (cm)"],
  ["waist", "Cintura (cm)"], ["abdomen", "Abdômen (cm)"], ["hip", "Quadril (cm)"],
  ["thigh_right", "Coxa dir. (cm)"], ["thigh_left", "Coxa esq. (cm)"],
  ["calf", "Panturrilha (cm)"],
];

/** Aba Avaliação dentro do cadastro do aluno (ALT principal): a equipe
 * lança peso, Pollock 7 dobras e circunferências; o aluno só visualiza
 * o resultado e a evolução no aplicativo dele. */
export function StudentAssessmentTab({ studentId, gender, birthDate }: {
  studentId: string; gender?: string | null; birthDate?: string | null;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({ assessed_at: todayISO() });
  const [sexo, setSexo] = useState<PollockSex>("masculino");
  const [idade, setIdade] = useState("");
  const [medidas, setMedidas] = useState<SkinfoldMeasures>({});
  useEffect(() => {
    setSexo(/^(f|fem|mulher)/i.test(gender ?? "") ? "feminino" : "masculino");
    const age = ageFromBirthDate(birthDate);
    setIdade(age ? String(age) : "");
  }, [studentId, gender, birthDate]);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["assessments", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("assessments").select("*")
        .eq("student_id", studentId).order("assessed_at", { ascending: false }).limit(24);
      if (error) throw error;
      return data ?? [];
    },
  });
  const latest: any = rows[0] ?? null;
  const previous: any = rows[1] ?? null;

  const peso = num(form.weight);
  const medianas = skinfoldMedians(medidas);
  const pollock = pollock7(pollockFromMedians(medianas), sexo, Number(idade) || 0, peso);
  const percentual = pollock?.percentualGordura ?? num(form.body_fat);
  const parametro = percentual != null ? bodyFatParameter(percentual, sexo) : null;
  const imc = bmi(peso, num(form.height));
  const rcq = waistHipRatio(num(form.waist), num(form.hip));
  const pesoIdeal = idealWeightRange(num(form.height));

  const save = useMutation({
    mutationFn: async () => {
      const pescoco = num(form.pescoco);
      const dobras7 = Object.fromEntries(Object.entries(pollockFromMedians(medianas)).map(([k, v]) => [k, v ?? ""]));
      const pollockNote = pollock
        ? `Pollock 7 dobras (${sexo}, ${idade} anos): ${BODYMOVE_SKINFOLDS.map(([key, label]) => `${label} ${medianas[key] ?? "—"}mm`).join(", ")} · soma ${pollock.soma}mm · densidade ${pollock.densidade} · ${pollock.percentualGordura}% de gordura${pollock.massaMagra ? ` · massa magra ${pollock.massaMagra}kg` : ""}. [[ALT_POLLOCK7:${JSON.stringify({ sexo, idade: Number(idade), dobras: dobras7, soma: pollock.soma, densidade: pollock.densidade, percentualGordura: pollock.percentualGordura, pescoco })}]]`
        : pescoco ? `[[ALT_NECK:${pescoco}]]` : "";
      const bodyMoveNote = bodyMoveMarker({
        ombro: num(form.ombro), antebracoDireito: num(form.forearm_right), antebracoEsquerdo: num(form.forearm_left),
        panturrilhaDireita: num(form.calf_right), panturrilhaEsquerda: num(form.calf_left),
        padrao: (form.padrao ?? "Pollock") === "Outro" ? (form.padrao_outro?.trim() || "Outro") : (form.padrao ?? "Pollock"),
        medidas: Object.fromEntries(BODYMOVE_SKINFOLDS.map(([key]) => [key, [0, 1, 2].map((i) => num(String(medidas[key]?.[i] ?? "")))])),
        medianas, composicao: bodyComposition(peso, percentual, sexo),
      });
      const payload: Record<string, unknown> = {
        student_id: studentId,
        assessed_at: form.assessed_at || todayISO(),
        weight: peso,
        height: num(form.height),
        body_fat: percentual,
        muscle_mass: num(form.muscle_mass) ?? pollock?.massaMagra ?? null,
        notes: `${form.notes ?? ""}${pollockNote ? ` ${pollockNote}` : ""} ${bodyMoveNote}`.trim() || null,
      };
      for (const [key] of CIRCUNFERENCIAS) {
        if (key !== "pescoco") payload[key] = num(form[key]);
      }
      if (payload.calf == null) payload.calf = num(form.calf_right) ?? num(form.calf_left);
      const { data: u } = await supabase.auth.getUser();
      const { error } = await supabase.from("assessments")
        .insert({ ...payload, created_by: u.user?.id ?? null } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Avaliação salva. O aluno já visualiza no aplicativo dele.");
      setForm({ assessed_at: todayISO() }); setMedidas({});
      qc.invalidateQueries({ queryKey: ["assessments", studentId] });
      qc.invalidateQueries({ queryKey: ["professor-assessments", studentId] });
      qc.invalidateQueries({ queryKey: ["professor-assessments-meta"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const delta = (a: any, b: any, key: string) =>
    a?.[key] != null && b?.[key] != null ? Number(a[key]) - Number(b[key]) : null;
  const comparativo: [string, number | null, string, boolean][] = latest && previous ? [
    ["Peso corporal", delta(latest, previous, "weight"), "kg", false],
    ["% de gordura", delta(latest, previous, "body_fat"), "pontos", true],
    ["Massa magra", delta(latest, previous, "muscle_mass"), "kg", false],
    ["Cintura", delta(latest, previous, "waist"), "cm", true],
    ["Abdômen", delta(latest, previous, "abdomen"), "cm", true],
    ["Quadril", delta(latest, previous, "hip"), "cm", true],
    ["Braço dir.", delta(latest, previous, "arm_right"), "cm", false],
    ["Coxa dir.", delta(latest, previous, "thigh_right"), "cm", false],
    ["Panturrilha", delta(latest, previous, "calf"), "cm", false],
    ["Soma das 7 dobras", (() => { const a = parsePollockNote(latest.notes)?.soma; const b = parsePollockNote(previous.notes)?.soma; return a != null && b != null ? a - b : null; })(), "mm", true],
    ...((): [string, number | null, string, boolean][] => {
      const a = parseBodyMoveNote(latest.notes); const b = parseBodyMoveNote(previous.notes);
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
  ] : [];

  const input = (key: string, label: string, value: string, onChange: (v: string) => void) => (
    <Field key={key} label={label}>
      <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );

  return (
    <div className="space-y-2">
      <div className="rounded-md border border-border bg-card/60 p-2.5" data-assessment-form onKeyDown={handleAssessmentEnter}>
        <p className="text-sm font-semibold">Nova avaliação física — Body Move · Pollock 7 dobras cutâneas</p>
        <p className="text-xs text-muted-foreground">
          Equipe lança peso, altura, dobras e circunferências; o aluno vê o resultado e a evolução no ALT Aluno. Enter vai ao próximo campo.
        </p>
        <div className="mt-2"><AssessmentVoiceButton variant="light" /></div>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label="Data">
            <Input type="date" value={form.assessed_at ?? todayISO()} onChange={(e) => setForm({ ...form, assessed_at: e.target.value })} />
          </Field>
          {input("weight", "Peso corporal (kg)", form.weight ?? "", (v) => setForm({ ...form, weight: v }))}
          {input("height", "Altura (cm)", form.height ?? "", (v) => setForm({ ...form, height: v }))}
          {input("muscle_mass", "Massa magra (kg)", form.muscle_mass ?? "", (v) => setForm({ ...form, muscle_mass: v }))}
          <p className="col-span-2 self-end pb-1 text-[11px] leading-tight text-muted-foreground sm:col-span-4">
            Peso magro (massa magra) = músculos + ossos + vísceras, tudo que não é gordura. Em branco, calcula pelo Pollock.
          </p>
          <Field label="Sexo">
            <Select value={sexo} onValueChange={(v) => setSexo(v as PollockSex)}>
              <SelectTrigger data-voice-label="Sexo"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="masculino">Masculino</SelectItem>
                <SelectItem value="feminino">Feminino</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Idade (anos)">
            <Input inputMode="numeric" value={idade} onChange={(e) => setIdade(e.target.value.replace(/\D/g, ""))} />
          </Field>
          {input("body_fat", "% Gordura (sem Pollock)", form.body_fat ?? "", (v) => setForm({ ...form, body_fat: v }))}
        </div>

        {pollock ? (
          <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
            {[[`${fmt(pollock.soma)} mm`, "soma das dobras"], [fmt(pollock.densidade, 4), "densidade corporal"],
              [`${fmt(pollock.percentualGordura)}%`, "gordura corporal"],
              [pollock.massaMagra ? `${fmt(pollock.massaMagra)} kg` : "—", "massa magra"]].map(([value, label]) => (
              <div key={label} className="rounded-md bg-secondary p-1.5">
                <p className="text-lg font-black sm:text-xl">{value}</p>
                <p className="text-[11px] text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">Preencha as dobras (pelo menos duas medidas de cada), a idade e o peso para ver o cálculo na hora.</p>
        )}
        {parametro && percentual != null && (
          <p className="mt-1.5 rounded-md bg-secondary px-2.5 py-1.5 text-sm">
            Onde está: <strong>{parametro.atual.label}</strong> ({fmt(percentual)}%).
            Onde deveria estar (corpo atlético): <strong>{parametro.atletico.min}% a {parametro.atletico.max}%</strong>
            {parametro.dentroDoAtletico ? " — já está nessa faixa." : parametro.faltam > 0 ? ` — faltam ${fmt(parametro.faltam)} pontos.` : "."}
          </p>
        )}

        {(imc != null || rcq != null || pesoIdeal) && (
          <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-md bg-secondary p-1.5"><p className="text-lg font-black sm:text-xl">{imc != null ? fmt(imc) : "—"}</p><p className="text-[11px] text-muted-foreground">IMC{imc != null ? ` · ${bmiLabel(imc)}` : ""}</p></div>
            <div className="rounded-md bg-secondary p-1.5"><p className="text-lg font-black sm:text-xl">{rcq != null ? fmt(rcq, 2) : "—"}</p><p className="text-[11px] text-muted-foreground">cintura/quadril{rcq != null ? ` · ${waistHipLabel(rcq, sexo)}` : ""}</p></div>
            <div className="rounded-md bg-secondary p-1.5"><p className="text-lg font-black sm:text-xl">{pesoIdeal ? `${fmt(pesoIdeal.min)}–${fmt(pesoIdeal.max)} kg` : "—"}</p><p className="text-[11px] text-muted-foreground">peso ideal (IMC)</p></div>
          </div>
        )}

        <div className="mt-2">
          <BodyMoveFields variant="light" extra={form} measures={medidas} onMeasures={setMedidas}
            onExtra={(key, v) => setForm({ ...form, [key]: v })} />
        </div>
        <div className="mt-2">
          <BodyCompositionPanel variant="light" peso={peso} percentual={percentual} sexo={sexo} />
        </div>

        <p className="mt-2 text-sm font-semibold">Circunferências</p>
        <div className="mt-1 grid grid-cols-3 gap-2 sm:grid-cols-5">
          {CIRCUNFERENCIAS.map(([key, label]) =>
            input(key, label, form[key] ?? "", (v) => setForm({ ...form, [key]: v })))}
        </div>
        <Field label="Observações" className="mt-2">
          <Textarea rows={2} value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <Button className="mt-2 w-full" variant="hero" data-assessment-save disabled={save.isPending} onClick={() => save.mutate()}>
          Salvar avaliação
        </Button>
      </div>

      <div className="rounded-md border border-border bg-card/60 p-2.5">
        <p className="text-sm font-semibold">Histórico e evolução</p>
        {isLoading ? <p className="mt-2 text-sm text-muted-foreground">Carregando…</p>
        : rows.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Nenhuma avaliação registrada ainda.</p>
        : (<>
          {comparativo.some(([, d]) => d != null) && (
            <div className="mt-1.5 rounded-md bg-secondary px-2.5 py-1.5 text-sm">
              <p className="font-bold">Última × anterior ({fmtDate(previous.assessed_at)} → {fmtDate(latest.assessed_at)})</p>
              <ul className="mt-1 grid gap-x-6 sm:grid-cols-2">
                {comparativo.map(([label, d, unit, menorMelhor]) => d == null ? null : (
                  <li key={label} className="flex justify-between">
                    <span>{label}</span>
                    <strong className={d === 0 ? "" : (d < 0) === menorMelhor ? "text-emerald-600" : "text-amber-600"}>
                      {d > 0 ? "+" : ""}{fmt(d)} {unit}
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ul className="mt-2 space-y-1 text-sm">
            {rows.map((r: any) => {
              const p = parsePollockNote(r.notes);
              const pescoco = parseNeckCm(r.notes);
              return (
                <li key={r.id} className="rounded bg-secondary/60 px-2.5 py-2">
                  <strong>{fmtDate(r.assessed_at)}</strong>
                  {r.weight != null ? ` · ${fmt(Number(r.weight))} kg` : ""}
                  {r.body_fat != null ? ` · ${fmt(Number(r.body_fat))}% gordura` : ""}
                  {r.muscle_mass != null ? ` · massa magra ${fmt(Number(r.muscle_mass))} kg` : ""}
                  {p ? ` · Pollock soma ${fmt(p.soma)} mm` : ""}
                  <span className="block text-xs text-muted-foreground">
                    {[
                      pescoco ? `pescoço ${fmt(pescoco)}` : null,
                      r.arm_right ? `braço ${fmt(Number(r.arm_right))}` : null,
                      r.waist ? `cintura ${fmt(Number(r.waist))}` : null,
                      r.abdomen ? `abdômen ${fmt(Number(r.abdomen))}` : null,
                      r.hip ? `quadril ${fmt(Number(r.hip))}` : null,
                      r.thigh_right ? `coxa ${fmt(Number(r.thigh_right))}` : null,
                      r.calf ? `panturrilha ${fmt(Number(r.calf))}` : null,
                      ...(() => { const bm = parseBodyMoveNote(r.notes); return [
                        bm?.ombro ? `ombro ${fmt(bm.ombro)}` : null,
                        bm?.antebracoDireito ? `antebraço dir. ${fmt(bm.antebracoDireito)}` : null,
                        bm?.antebracoEsquerdo ? `antebraço esq. ${fmt(bm.antebracoEsquerdo)}` : null,
                        bm?.panturrilhaDireita ? `panturrilha dir. ${fmt(bm.panturrilhaDireita)}` : null,
                        bm?.panturrilhaEsquerda ? `panturrilha esq. ${fmt(bm.panturrilhaEsquerda)}` : null,
                        bm ? `padrão ${bm.padrao}` : null,
                        bm?.composicao ? `resultado ${bm.composicao.resultado}` : null,
                      ]; })(),
                    ].filter(Boolean).join(" · ") || "sem circunferências"}
                  </span>
                </li>
              );
            })}
          </ul>
        </>)}
      </div>
    </div>
  );
}

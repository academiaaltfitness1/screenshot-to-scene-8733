import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/lib/supabase-app";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, ModuleBar, EmptyRow, grid } from "@/components/app/common";
import { StudentPicker } from "@/components/app/StudentPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useStaff } from "@/hooks/use-staff";
import { fmtDate, errMsg } from "@/lib/format";
import { todayISO } from "@/lib/access";
import { bmi, bmiLabel } from "@/lib/bmi";
import {
  BODYMOVE_SKINFOLDS, ageFromBirthDate, bodyComposition, bodyFatParameter, bodyMoveMarker,
  cleanAssessmentNotes, parseBodyMoveNote, parseNeckCm, parsePollockNote, pollock7,
  pollockFromMedians, skinfoldMedians, type PollockSex, type SkinfoldMeasures,
} from "@/lib/pollock";
import { AssessmentVoiceButton, BodyCompositionPanel, BodyMoveFields, handleAssessmentEnter } from "@/components/app/BodyMoveFields";

export const Route = createFileRoute("/_authenticated/avaliacao")({
  head: () => ({
    meta: [
      { title: "Avaliação Física — ALT FITNESS" },
      { name: "description", content: "Medidas, peso, gordura, IMC e evolução dos alunos." },
      { property: "og:title", content: "Avaliação Física — ALT FITNESS" },
      { property: "og:description", content: "Medidas, peso, gordura, IMC e evolução dos alunos." },
    ],
  }),
  component: AvaliacaoPage,
});

type Assessment = Tables<"assessments">;
const MEASURES: [keyof Assessment, string][] = [
  ["weight", "Peso corporal (kg)"],
  ["height", "Altura (cm)"],
  ["body_fat", "% Gordura"],
  ["muscle_mass", "Massa magra — ossos, músculos e vísceras (kg)"],
  ["chest", "Tórax (cm)"],
  ["waist", "Cintura (cm)"],
  ["abdomen", "Abdômen (cm)"],
  ["hip", "Quadril (cm)"],
  ["arm_right", "Braço D (cm)"],
  ["arm_left", "Braço E (cm)"],
  ["thigh_right", "Coxa D (cm)"],
  ["thigh_left", "Coxa E (cm)"],
  ["calf", "Panturrilha (cm)"],
];

function AvaliacaoPage() {
  const [student, setStudent] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<Assessment> | null>(null);
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["assessments", student],
    enabled: !!student,
    queryFn: async () => (await supabase.from("assessments").select("*").eq("student_id", student!).order("assessed_at")).data ?? [],
  });
  const chart = rows.map((r) => ({ data: fmtDate(r.assessed_at), Peso: r.weight, "% Gordura": r.body_fat, IMC: bmi(r.weight, r.height) }));
  const first = rows[0];
  const last = rows[rows.length - 1];

  return (
    <ModuleWindow
      module="avaliacao"
      overlay
      actions={
        student && (
          <Button size="sm" variant="accent" onClick={() => setEdit({ student_id: student, assessed_at: todayISO(), height: last?.height ?? null })}>
            <Plus /> Nova avaliação
          </Button>
        )
      }
    >
      <ModuleBar>
        <div className="w-80">
          <StudentPicker value={student} onChange={setStudent} />
        </div>
      </ModuleBar>
      {!student ? (
        <p className="p-8 text-center text-muted-foreground">Selecione um aluno para ver ou registrar avaliações.</p>
      ) : (
        <div className="space-y-4 p-3">
          {rows.length >= 2 && first && last && (
            <div className="grid gap-3 lg:grid-cols-[1fr_300px]">
              <div className="h-64 rounded-lg border border-border bg-card p-2">
                <ResponsiveContainer>
                  <LineChart data={chart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                    <XAxis dataKey="data" fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="Peso" stroke="var(--color-chart-1)" strokeWidth={2} />
                    <Line type="monotone" dataKey="% Gordura" stroke="var(--color-chart-4)" strokeWidth={2} />
                    <Line type="monotone" dataKey="IMC" stroke="var(--color-chart-3)" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="rounded-lg border border-border bg-card p-3 text-sm">
                <h4 className="mb-2 font-bold">Comparação (1ª × última)</h4>
                <ul className="space-y-1">
                  {MEASURES.map(([k, label]) => {
                    const a = first[k] as number | null;
                    const b = last[k] as number | null;
                    if (a == null || b == null) return null;
                    const d = Number(b) - Number(a);
                    return (
                      <li key={k} className="flex justify-between">
                        <span>{label}</span>
                        <span>
                          {a} → {b}{" "}
                          <strong className={d < 0 ? "text-success" : d > 0 ? "text-primary" : ""}>
                            ({d > 0 ? "+" : ""}
                            {d.toFixed(1)})
                          </strong>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}
          <table className={grid.table}>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Data</th>
                <th className={grid.th}>Peso</th>
                <th className={grid.th}>Altura</th>
                <th className={grid.th}>IMC</th>
                <th className={grid.th}>% Gordura</th>
                <th className={grid.th}>Cintura</th>
                <th className={grid.th}>Abdômen</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <EmptyRow cols={7} text="Carregando…" />}
              {!isLoading && rows.length === 0 && <EmptyRow cols={7} text="Nenhuma avaliação registrada." />}
              {[...rows].reverse().map((r) => {
                const i = bmi(r.weight, r.height);
                return (
                  <tr key={r.id} className={`${grid.tr} cursor-pointer`} onClick={() => setEdit(r)}>
                    <td className={grid.td}>{fmtDate(r.assessed_at)}</td>
                    <td className={grid.td}>{r.weight ?? "—"}</td>
                    <td className={grid.td}>{r.height ?? "—"}</td>
                    <td className={grid.td}>{i ? `${i} · ${bmiLabel(i)}` : "—"}</td>
                    <td className={grid.td}>{r.body_fat ?? "—"}</td>
                    <td className={grid.td}>{r.waist ?? "—"}</td>
                    <td className={grid.td}>{r.abdomen ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {edit && <AssessmentDialog a={edit} onClose={() => setEdit(null)} />}
    </ModuleWindow>
  );
}

function AssessmentDialog({ a, onClose }: { a: Partial<Assessment>; onClose: () => void }) {
  const qc = useQueryClient();
  const { staff } = useStaff();
  // Mesma avaliação BodyMove da aba dentro do cadastro do aluno e do
  // professor: antropometria, dobras 1ª/2ª/3ª com mediana, composição com
  // gráfico, Enter campo a campo e botão de voz. Esta tela do menu tinha
  // ficado com o formulário antigo (21/12/2026: publicado e Ctrl+F5, mas
  // sem Enter e sem voz para o Ademar).
  const bmInicial = parseBodyMoveNote(a.notes);
  const pollockInicial = parsePollockNote(a.notes);
  const [f, setF] = useState<Record<string, unknown>>({ ...a, notes: cleanAssessmentNotes(a.notes) });
  const [extra, setExtra] = useState<Record<string, string>>({
    pescoco: parseNeckCm(a.notes) ? String(parseNeckCm(a.notes)) : "",
    ombro: bmInicial?.ombro ? String(bmInicial.ombro) : "",
    forearm_right: bmInicial?.antebracoDireito ? String(bmInicial.antebracoDireito) : "",
    forearm_left: bmInicial?.antebracoEsquerdo ? String(bmInicial.antebracoEsquerdo) : "",
    calf_right: bmInicial?.panturrilhaDireita ? String(bmInicial.panturrilhaDireita) : "",
    calf_left: bmInicial?.panturrilhaEsquerda ? String(bmInicial.panturrilhaEsquerda) : "",
    padrao: ["Pollock", "McArdle", "Lohman"].includes(bmInicial?.padrao ?? "") ? (bmInicial!.padrao) : bmInicial ? "Outro" : "Pollock",
    padrao_outro: bmInicial && !["Pollock", "McArdle", "Lohman", "Outro"].includes(bmInicial.padrao) ? bmInicial.padrao : "",
  });
  const [medidas, setMedidas] = useState<SkinfoldMeasures>(bmInicial?.medidas ?? {});
  const [sexo, setSexo] = useState<PollockSex>(pollockInicial?.sexo ?? "masculino");
  const [idade, setIdade] = useState(pollockInicial?.idade ? String(pollockInicial.idade) : "");
  const { data: aluno } = useQuery({
    queryKey: ["assessment-student", a.student_id],
    enabled: !!a.student_id,
    queryFn: async () => (await supabase.from("students").select("gender, birth_date").eq("id", a.student_id!).maybeSingle()).data,
  });
  useEffect(() => {
    if (!aluno || pollockInicial) return;
    setSexo(/^(f|fem|mulher)/i.test(aluno.gender ?? "") ? "feminino" : "masculino");
    const age = ageFromBirthDate(aluno.birth_date);
    if (age) setIdade(String(age));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aluno]);

  const num = (v: unknown) => {
    const t = String(v ?? "").trim().replace(",", ".");
    return t === "" ? null : Number(t);
  };
  const peso = num(f["weight"]);
  const medianas = skinfoldMedians(medidas);
  const pollock = pollock7(pollockFromMedians(medianas), sexo, Number(idade) || 0, peso);
  const percentual = pollock?.percentualGordura ?? num(f["body_fat"]);
  const parametro = percentual != null ? bodyFatParameter(percentual, sexo) : null;
  const i = bmi(peso, num(f["height"]));

  const save = useMutation({
    mutationFn: async () => {
      const pescoco = num(extra.pescoco);
      const dobras7 = Object.fromEntries(Object.entries(pollockFromMedians(medianas)).map(([k, v]) => [k, v ?? ""]));
      const pollockNote = pollock
        ? `Pollock 7 dobras (${sexo}, ${idade} anos): ${BODYMOVE_SKINFOLDS.map(([key, label]) => `${label} ${medianas[key] ?? "—"}mm`).join(", ")} · soma ${pollock.soma}mm · densidade ${pollock.densidade} · ${pollock.percentualGordura}% de gordura${pollock.massaMagra ? ` · massa magra ${pollock.massaMagra}kg` : ""}. [[ALT_POLLOCK7:${JSON.stringify({ sexo, idade: Number(idade), dobras: dobras7, soma: pollock.soma, densidade: pollock.densidade, percentualGordura: pollock.percentualGordura, pescoco })}]]`
        : pescoco ? `[[ALT_NECK:${pescoco}]]` : "";
      const bodyMoveNote = bodyMoveMarker({
        ombro: num(extra.ombro), antebracoDireito: num(extra.forearm_right), antebracoEsquerdo: num(extra.forearm_left),
        panturrilhaDireita: num(extra.calf_right), panturrilhaEsquerda: num(extra.calf_left),
        padrao: (extra.padrao ?? "Pollock") === "Outro" ? (extra.padrao_outro?.trim() || "Outro") : (extra.padrao ?? "Pollock"),
        medidas: Object.fromEntries(BODYMOVE_SKINFOLDS.map(([key]) => [key, [0, 1, 2].map((idx) => num(medidas[key]?.[idx]))])),
        medianas, composicao: bodyComposition(peso, percentual, sexo),
      });
      const payload: Record<string, unknown> = {
        student_id: a.student_id, assessed_at: f["assessed_at"],
        notes: `${cleanAssessmentNotes(String(f["notes"] ?? ""))}${pollockNote ? ` ${pollockNote}` : ""} ${bodyMoveNote}`.trim() || null,
      };
      for (const [k] of MEASURES) payload[k] = num(f[k]);
      if (pollock) {
        payload.body_fat = pollock.percentualGordura;
        if (pollock.massaMagra && payload.muscle_mass == null) payload.muscle_mass = pollock.massaMagra;
      }
      if (payload.calf == null) payload.calf = num(extra.calf_right) ?? num(extra.calf_left);
      const { data: u } = await supabase.auth.getUser();
      const { error } = a.id
        ? await supabase.from("assessments").update(payload as never).eq("id", a.id)
        : await supabase.from("assessments").insert({ ...(payload as Tables<"assessments">), created_by: u.user?.id ?? null });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Avaliação salva. O aluno já visualiza no aplicativo dele.");
      qc.invalidateQueries({ queryKey: ["assessments"] });
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = async () => {
    if (!confirm("Excluir avaliação?")) return;
    await supabase.from("assessments").delete().eq("id", a.id!);
    qc.invalidateQueries({ queryKey: ["assessments"] });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-auto">
        <DialogHeader>
          <DialogTitle>Avaliação física — Body Move · Pollock 7 dobras cutâneas</DialogTitle>
        </DialogHeader>
        <div data-assessment-form onKeyDown={handleAssessmentEnter} className="space-y-3">
          <AssessmentVoiceButton variant="light" />
          <p className="text-xs text-muted-foreground">
            Digite e aperte Enter para ir ao próximo campo, ou toque em Preencher avaliação por voz.
            Antropometria, dobras cutâneas com mediana e composição corporal iguais às telas do BodyMove.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Data">
              <Input type="date" value={String(f["assessed_at"] ?? "")} onChange={(e) => setF({ ...f, assessed_at: e.target.value })} />
            </Field>
            {MEASURES.map(([k, label]) => (
              <Field key={k} label={label}>
                <Input inputMode="decimal" value={f[k] == null ? "" : String(f[k])} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              </Field>
            ))}
            <Field label="Pescoço (cm)">
              <Input inputMode="decimal" value={extra.pescoco ?? ""} onChange={(e) => setExtra({ ...extra, pescoco: e.target.value })} />
            </Field>
            <Field label="Sexo">
              <select value={sexo} onChange={(e) => setSexo(e.target.value as PollockSex)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm">
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
              </select>
            </Field>
            <Field label="Idade (anos)">
              <Input inputMode="numeric" value={idade} onChange={(e) => setIdade(e.target.value.replace(/\D/g, ""))} />
            </Field>
            <div className="col-span-2 flex items-end rounded-md bg-secondary p-2 text-sm">
              IMC: <strong className="ml-1">{i ? `${i} — ${bmiLabel(i)}` : "informe peso e altura"}</strong>
            </div>
          </div>
          {pollock ? (
            <p className="rounded-md bg-secondary p-2.5 text-sm">
              Pollock 7 dobras: soma <strong>{pollock.soma} mm</strong> · gordura <strong>{pollock.percentualGordura}%</strong>
              {pollock.massaMagra ? <> · massa magra <strong>{pollock.massaMagra} kg</strong></> : null}
              {parametro && percentual != null ? <> · onde está: <strong>{parametro.atual.label}</strong>; corpo atlético: <strong>{parametro.atletico.min}% a {parametro.atletico.max}%</strong></> : null}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Preencha as dobras (pelo menos duas medidas de cada), a idade e o peso para ver o cálculo na hora.</p>
          )}
          <BodyMoveFields variant="light" extra={extra} measures={medidas} onMeasures={setMedidas}
            onExtra={(key, v) => setExtra({ ...extra, [key]: v })} />
          <BodyCompositionPanel variant="light" peso={peso} percentual={percentual} sexo={sexo} />
          <Field label="Observações">
            <Textarea rows={2} value={String(f["notes"] ?? "")} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </Field>
        </div>
        <DialogFooter className="gap-2">
          {a.id && staff?.isAdmin && (
            <Button variant="destructive" className="mr-auto" onClick={remove}>
              <Trash2 /> Excluir
            </Button>
          )}
          <Button variant="hero" data-assessment-save disabled={save.isPending} onClick={() => save.mutate()}>
            Salvar avaliação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

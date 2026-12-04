import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Save, Trash2, X, Printer, Search, Play, Dumbbell } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { ModuleBar } from "@/components/app/common";
import { StudentPicker } from "@/components/app/StudentPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errMsg } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/treinos")({
  head: () => ({
    meta: [
      { title: "Prescrição de Treinos — ALT FITNESS" },
      { name: "description", content: "Biblioteca ilustrada e fichas de treino A, B, C." },
      { property: "og:title", content: "Prescrição de Treinos — ALT FITNESS" },
      { property: "og:description", content: "Biblioteca ilustrada e fichas de treino A, B, C." },
    ],
  }),
  component: TreinosPage,
});

type Technique = "normal" | "bi_set" | "tri_set" | "super_set" | "drop_set" | "rest_pause" | "piramide";
interface Ex {
  id?: string;
  exercise: string;
  sets: string;
  reps: string;
  load: string;
  rest: string;
  catalog_exercise_id?: string | null;
  image_url?: string | null;
  video_url?: string | null;
  technique?: Technique;
  technique_group_id?: string | null;
  notes?: string | null;
}
interface Workout {
  id?: string;
  letter: string;
  name: string;
  notes: string;
  exercises: Ex[];
}
interface CatalogExercise {
  id: string;
  name_pt: string;
  body_part_pt: string | null;
  primary_muscles_pt: string[];
  equipment_pt: string | null;
  image_start_url: string | null;
  image_end_url: string | null;
}

const SUGGESTIONS = [
  "Supino reto", "Supino inclinado", "Crucifixo", "Puxada frontal", "Remada baixa", "Remada curvada", "Agachamento livre",
  "Leg press 45°", "Cadeira extensora", "Mesa flexora", "Stiff", "Elevação lateral", "Desenvolvimento", "Rosca direta",
  "Rosca alternada", "Tríceps pulley", "Tríceps testa", "Panturrilha em pé", "Abdominal supra", "Prancha",
];
const METHOD_LABEL: Record<Technique, string> = {
  normal: "Normal", bi_set: "Bi-Set", tri_set: "Tri-Set", super_set: "Super-Set",
  drop_set: "Drop-Set", rest_pause: "Rest-Pause", piramide: "Pirâmide",
};
const METHOD_INFO: Record<Technique, string> = {
  normal: "Execução tradicional, respeitando o intervalo indicado.",
  bi_set: "Execute os 2 exercícios em sequência, sem descanso entre eles.",
  tri_set: "Execute os 3 exercícios em sequência, sem descanso entre eles.",
  super_set: "Alterne os 2 exercícios (agonista e antagonista) sem descanso entre eles.",
  drop_set: "Ao atingir a falha, reduza a carga e continue sem descanso.",
  rest_pause: "Faça a série, descanse 10–15 segundos e continue com a mesma carga.",
  piramide: "Altere a carga e as repetições de forma crescente ou decrescente conforme orientação do professor.",
};
const newEx = (): Ex => ({ exercise: "", sets: "3", reps: "12", load: "", rest: "60s", technique: "normal" });
const db = supabase as any;

function youtubeHref(value?: string | null) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"].includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

function TreinosPage() {
  const qc = useQueryClient();
  const [student, setStudent] = useState<string | null>(null);
  const [plan, setPlan] = useState<Workout[]>([]);
  const [saving, setSaving] = useState(false);
  const [activeWorkoutIndex, setActiveWorkoutIndex] = useState(0);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [muscleFilter, setMuscleFilter] = useState("todos");
  const [equipmentFilter, setEquipmentFilter] = useState("todos");

  const { data } = useQuery({
    queryKey: ["workouts", student],
    enabled: !!student,
    queryFn: async () => {
      const { data: rows, error } = await db.from("workouts").select("*, workout_exercises(*)").eq("student_id", student!).eq("active", true).order("letter");
      if (error) throw error;
      return rows;
    },
  });
  const { data: catalog = [], isLoading: catalogLoading } = useQuery<CatalogExercise[]>({
    queryKey: ["exercise-catalog"],
    queryFn: async () => {
      const { data: rows, error } = await db.from("exercise_catalog")
        .select("id,name_pt,body_part_pt,primary_muscles_pt,equipment_pt,image_start_url,image_end_url")
        .order("name_pt");
      if (error) throw error;
      return rows ?? [];
    },
    staleTime: 1000 * 60 * 30,
  });

  useEffect(() => {
    if (!data) return;
    setPlan(data.map((w: any) => ({
      id: w.id, letter: w.letter, name: w.name, notes: w.notes ?? "",
      exercises: [...w.workout_exercises].sort((a: any, b: any) => a.sort_order - b.sort_order).map((e: any) => ({
        id: e.id, exercise: e.exercise, sets: e.sets, reps: e.reps, load: e.load, rest: e.rest,
        catalog_exercise_id: e.catalog_exercise_id ?? null, image_url: e.image_url ?? null,
        video_url: e.video_url ?? null, technique: e.technique ?? "normal",
        technique_group_id: e.technique_group_id ?? null, notes: e.notes ?? null,
      })),
    })));
    setActiveWorkoutIndex(0);
  }, [data]);

  const muscles = useMemo(() => [...new Set(catalog.flatMap((e) => e.primary_muscles_pt ?? []))].sort(), [catalog]);
  const equipment = useMemo(() => [...new Set(catalog.map((e) => e.equipment_pt).filter(Boolean) as string[])].sort(), [catalog]);
  const filteredCatalog = useMemo(() => {
    const term = catalogSearch.trim().toLocaleLowerCase("pt-BR");
    return catalog.filter((e) => {
      if (term && !e.name_pt.toLocaleLowerCase("pt-BR").includes(term)) return false;
      if (muscleFilter !== "todos" && !(e.primary_muscles_pt ?? []).includes(muscleFilter)) return false;
      if (equipmentFilter !== "todos" && e.equipment_pt !== equipmentFilter) return false;
      return true;
    });
  }, [catalog, catalogSearch, muscleFilter, equipmentFilter]);

  const addWorkout = () => {
    const letter = String.fromCharCode(65 + plan.length);
    setPlan((p) => [...p, { letter, name: `Treino ${letter}`, notes: "", exercises: [newEx()] }]);
    setActiveWorkoutIndex(plan.length);
  };
  const upd = (i: number, w: Partial<Workout>) => setPlan((p) => p.map((x, j) => (j === i ? { ...x, ...w } : x)));
  const updEx = (i: number, k: number, e: Partial<Ex>) => upd(i, { exercises: plan[i]!.exercises.map((x, j) => (j === k ? { ...x, ...e } : x)) });

  function chooseCatalog(i: number, k: number, ex: CatalogExercise) {
    updEx(i, k, { exercise: ex.name_pt, catalog_exercise_id: ex.id, image_url: ex.image_start_url });
  }
  function applyTechnique(i: number, k: number, technique: Technique) {
    const current = plan[i]!.exercises;
    const oldGroup = current[k]?.technique_group_id;
    let next = current.map((x) => oldGroup && x.technique_group_id === oldGroup
      ? { ...x, technique: "normal" as Technique, technique_group_id: null } : x);
    const groupSize = technique === "tri_set" ? 3 : technique === "bi_set" || technique === "super_set" ? 2 : 1;
    if (groupSize === 1) {
      next = next.map((x, j) => j === k ? { ...x, technique, technique_group_id: null } : x);
    } else {
      while (next.length < k + groupSize) next = [...next, newEx()];
      const groupId = crypto.randomUUID();
      next = next.map((x, j) => j >= k && j < k + groupSize
        ? { ...x, technique, technique_group_id: groupId } : x);
    }
    upd(i, { exercises: next });
  }
  function addFromLibrary(ex: CatalogExercise) {
    if (!plan.length) {
      toast.error("Adicione primeiro um treino (A, B ou C).");
      return;
    }
    const index = Math.min(activeWorkoutIndex, plan.length - 1);
    upd(index, { exercises: [...plan[index]!.exercises, {
      ...newEx(), exercise: ex.name_pt, catalog_exercise_id: ex.id, image_url: ex.image_start_url,
    }] });
    toast.success(`${ex.name_pt} adicionado ao ${plan[index]!.name}`);
  }

  async function save() {
    if (!student) return;
    setSaving(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      const keepWorkouts = plan.filter((w) => w.id).map((w) => w.id!);
      const removedWorkouts = (data ?? []).map((w: any) => w.id).filter((id: string) => !keepWorkouts.includes(id));
      if (removedWorkouts.length) {
        const { error } = await db.from("workouts").delete().in("id", removedWorkouts);
        if (error) throw error;
      }
      for (const w of plan) {
        let id = w.id;
        if (id) {
          const { error } = await db.from("workouts").update({ letter: w.letter, name: w.name, notes: w.notes || null }).eq("id", id);
          if (error) throw error;
        } else {
          const { data: nw, error } = await db.from("workouts")
            .insert({ student_id: student, letter: w.letter, name: w.name, notes: w.notes || null, created_by: u.user?.id ?? null })
            .select().single();
          if (error) throw error;
          id = nw.id;
        }
        const oldRows = (data ?? []).find((x: any) => x.id === id)?.workout_exercises ?? [];
        const keepExercises = w.exercises.filter((e) => e.id).map((e) => e.id!);
        const removedExercises = oldRows.map((e: any) => e.id).filter((x: string) => !keepExercises.includes(x));
        if (removedExercises.length) {
          const { error } = await db.from("workout_exercises").delete().in("id", removedExercises);
          if (error) throw error;
        }
        for (let k = 0; k < w.exercises.length; k++) {
          const e = w.exercises[k]!;
          if (!e.exercise.trim()) continue;
          const payload = {
            exercise: e.exercise.trim(), sets: e.sets, reps: e.reps, load: e.load, rest: e.rest,
            sort_order: k, catalog_exercise_id: e.catalog_exercise_id ?? null,
            image_url: e.image_url ?? null, video_url: e.video_url?.trim() || null,
            technique: e.technique ?? "normal", technique_group_id: e.technique_group_id ?? null,
            notes: e.notes ?? null,
          };
          if (e.id) {
            const { error } = await db.from("workout_exercises").update(payload).eq("id", e.id);
            if (error) throw error;
          } else {
            const { error } = await db.from("workout_exercises").insert({ ...payload, workout_id: id });
            if (error) throw error;
          }
        }
      }
      toast.success("Ficha salva — biblioteca, técnicas e vídeos atualizados.");
      qc.invalidateQueries({ queryKey: ["workouts", student] });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModuleWindow
      module="treinos"
      actions={student ? <>
        <Button size="sm" variant="outline" onClick={() => window.print()}><Printer /> Imprimir</Button>
        <Button size="sm" variant="accent" onClick={save} disabled={saving}><Save /> Salvar ficha</Button>
      </> : null}
    >
      <ModuleBar>
        <div className="w-80"><StudentPicker value={student} onChange={setStudent} /></div>
        {student && plan.length > 0 && (
          <select className="h-9 rounded-md border border-border bg-card px-2 text-sm" value={activeWorkoutIndex}
            onChange={(e) => setActiveWorkoutIndex(Number(e.target.value))}>
            {plan.map((w, i) => <option key={w.id ?? i} value={i}>{w.name}</option>)}
          </select>
        )}
        {student && <Button size="sm" variant="outline" onClick={addWorkout}><Plus /> Adicionar treino {String.fromCharCode(65 + plan.length)}</Button>}
      </ModuleBar>
      <datalist id="ex-suggest">
        {[...new Set([...SUGGESTIONS, ...catalog.map((e) => e.name_pt)])].map((s) => <option key={s} value={s} />)}
      </datalist>
      {!student ? (
        <p className="p-8 text-center text-muted-foreground">Selecione um aluno para montar a ficha de treino.</p>
      ) : (
        <div className="grid gap-4 p-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            {plan.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">Nenhum treino. Clique em “Adicionar treino A”.</p>}
            {plan.map((w, i) => (
              <div key={w.id ?? i} className="overflow-hidden rounded-lg border border-border bg-card shadow-tile">
                <div className="flex items-center gap-2 bg-window-title px-3 py-1.5 text-primary-foreground">
                  <span className="flex h-7 w-7 items-center justify-center rounded bg-accent font-display text-lg font-extrabold text-accent-foreground">{w.letter}</span>
                  <input className="flex-1 bg-transparent font-display text-lg font-bold outline-none placeholder:text-primary-foreground/60"
                    value={w.name} onChange={(e) => upd(i, { name: e.target.value })} />
                  <button type="button" aria-label="Remover treino" onClick={() => { setPlan(plan.filter((_, j) => j !== i)); setActiveWorkoutIndex(0); }}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="bg-secondary text-xs uppercase text-secondary-foreground">
                      <tr>
                        <th className="px-2 py-1 text-left">Exercício / Técnica / Vídeo</th>
                        <th className="w-14 px-1 py-1">Séries</th><th className="w-16 px-1 py-1">Reps</th>
                        <th className="w-16 px-1 py-1">Carga</th><th className="w-16 px-1 py-1">Desc.</th><th className="w-7"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {w.exercises.map((e, k) => {
                        const linked = catalog.find((c) => c.id === e.catalog_exercise_id);
                        const img = e.image_url || linked?.image_start_url;
                        const method = e.technique ?? "normal";
                        const firstInGroup = !!e.technique_group_id && (k === 0 || w.exercises[k - 1]?.technique_group_id !== e.technique_group_id);
                        return (
                          <tr key={e.id ?? k} className={`border-b border-border align-top ${e.technique_group_id ? "border-l-4 border-l-amber-500 bg-amber-50/50" : ""}`}>
                            <td className="px-1.5 py-1">
                              <div className="flex min-w-0 items-start gap-2">
                                {img ? <div className="mt-0.5 flex shrink-0 gap-0.5">
                                  <img src={img} alt="Posição inicial" title="Posição inicial" className="h-12 w-12 rounded border bg-white object-contain" />
                                  {linked?.image_end_url && linked.image_end_url !== img && <img src={linked.image_end_url} alt="Posição final" title="Posição final" className="h-12 w-12 rounded border bg-white object-contain" />}
                                </div> : <div className="mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded border bg-muted"><Dumbbell className="h-5 w-5 text-muted-foreground" /></div>}
                                <div className="min-w-0 flex-1 space-y-1">
                                  <Input list="ex-suggest" className="h-8" value={e.exercise}
                                    onChange={(ev) => {
                                      const match = catalog.find((c) => c.name_pt.toLocaleLowerCase("pt-BR") === ev.target.value.toLocaleLowerCase("pt-BR"));
                                      updEx(i, k, { exercise: ev.target.value, ...(match ? { catalog_exercise_id: match.id, image_url: match.image_start_url } : { catalog_exercise_id: null, image_url: null }) });
                                    }} />
                                  <div className="flex flex-wrap items-center gap-1">
                                    <select aria-label="Técnica de treino" className="h-7 max-w-36 rounded border border-border bg-background px-1 text-xs"
                                      value={method} onChange={(ev) => applyTechnique(i, k, ev.target.value as Technique)}>
                                      {Object.entries(METHOD_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                    </select>
                                    {firstInGroup && <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">{METHOD_LABEL[method].toUpperCase()}</span>}
                                    <span className="text-[10px] text-muted-foreground">{METHOD_INFO[method]}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Input className="h-7 min-w-0 text-xs" placeholder="Link do YouTube da academia (opcional)" value={e.video_url ?? ""}
                                      onChange={(ev) => updEx(i, k, { video_url: ev.target.value })} />
                                    {youtubeHref(e.video_url) && <a className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary hover:underline" href={youtubeHref(e.video_url)!} target="_blank" rel="noreferrer"><Play className="h-3 w-3" /> Ver</a>}
                                  </div>
                                </div>
                              </div>
                            </td>
                            {(["sets", "reps", "load", "rest"] as const).map((f) => (
                              <td key={f} className="px-0.5 py-1"><Input className="h-8 px-1 text-center" value={e[f]} onChange={(ev) => updEx(i, k, { [f]: ev.target.value })} /></td>
                            ))}
                            <td><button type="button" aria-label="Remover exercício" onClick={() => upd(i, { exercises: w.exercises.filter((_, j) => j !== k) })}><X className="h-4 w-4 text-destructive" /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center gap-2 p-2">
                  <Button size="sm" variant="ghost" onClick={() => upd(i, { exercises: [...w.exercises, newEx()] })}><Plus /> Exercício</Button>
                  <Input className="h-8 flex-1" placeholder="Observações do treino" value={w.notes} onChange={(e) => upd(i, { notes: e.target.value })} />
                </div>
              </div>
            ))}
          </div>
          <aside className="min-w-0 rounded-lg border border-border bg-card p-3">
            <div className="mb-3 flex items-center gap-2"><Dumbbell className="h-5 w-5 text-primary" /><h3 className="font-semibold">Biblioteca de exercícios</h3></div>
            <div className="relative mb-2">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Buscar exercício..." value={catalogSearch} onChange={(e) => setCatalogSearch(e.target.value)} />
            </div>
            <select className="mb-2 h-9 w-full rounded-md border border-border bg-background px-2 text-sm" value={muscleFilter} onChange={(e) => setMuscleFilter(e.target.value)}>
              <option value="todos">Todos os grupos musculares</option>{muscles.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <select className="mb-3 h-9 w-full rounded-md border border-border bg-background px-2 text-sm" value={equipmentFilter} onChange={(e) => setEquipmentFilter(e.target.value)}>
              <option value="todos">Todos os equipamentos</option>{equipment.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <p className="mb-2 text-xs text-muted-foreground">{catalogLoading ? "Carregando biblioteca..." : `${filteredCatalog.length} de ${catalog.length} exercícios`}</p>
            <div className="max-h-[62vh] space-y-2 overflow-y-auto pr-1">
              {filteredCatalog.slice(0, 100).map((ex) => (
                <div key={ex.id} className="flex items-center gap-2 rounded-md border border-border p-2">
                  {ex.image_start_url && <div className="flex shrink-0 gap-0.5">
                    <img src={ex.image_start_url} alt="Posição inicial" loading="lazy" className="h-12 w-12 rounded bg-white object-contain" />
                    {ex.image_end_url && ex.image_end_url !== ex.image_start_url && <img src={ex.image_end_url} alt="Posição final" loading="lazy" className="h-12 w-12 rounded bg-white object-contain" />}
                  </div>}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold leading-tight">{ex.name_pt}</p>
                    <p className="mt-1 text-[10px] text-muted-foreground">{ex.primary_muscles_pt?.join(", ") || ex.body_part_pt} · {ex.equipment_pt || "Sem equipamento"}</p>
                  </div>
                  <Button size="icon" variant="outline" className="h-8 w-8 shrink-0" title="Adicionar ao treino selecionado" onClick={() => addFromLibrary(ex)}><Plus className="h-4 w-4" /></Button>
                </div>
              ))}
              {!catalogLoading && filteredCatalog.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">Nenhum exercício encontrado com esses filtros.</p>}
            </div>
            <p className="mt-3 border-t border-border pt-2 text-[10px] text-muted-foreground">Imagens e dados: <a className="underline" href="https://repdb.co" target="_blank" rel="noreferrer">RepDB</a>. Biblioteca gratuita para uso comercial dentro do app com atribuição obrigatória.</p>
          </aside>
        </div>
      )}
    </ModuleWindow>
  );
}

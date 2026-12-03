import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState, type PointerEvent } from "react";
import { toast } from "sonner";
import { Plus, Save, Trash2, X, Printer, Copy, ClipboardList } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { ModuleBar } from "@/components/app/common";
import { StudentPicker } from "@/components/app/StudentPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errMsg } from "@/lib/format";
import { StudentGoalManager } from "@/components/aluno/StudentGoalManager";
import { StudentWorkoutHistoryReview } from "@/components/aluno/StudentWorkoutHistoryReview";
import { ExerciseIllustration } from "@/components/aluno/StudentWorkoutExecution";

export const Route = createFileRoute("/_authenticated/treinos")({
  validateSearch: z.object({ studentId: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Prescrição de Treinos — ALT FITNESS" },
      { name: "description", content: "Fichas de treino A, B, C com séries, repetições, carga e descanso." },
      { property: "og:title", content: "Prescrição de Treinos — ALT FITNESS" },
      { property: "og:description", content: "Fichas de treino A, B, C com séries, repetições, carga e descanso." },
    ],
  }),
  component: TreinosPage,
});

interface Ex {
  exercise: string;
  sets: string;
  reps: string;
  load: string;
  rest: string;
  video_url?: string;
  method?: string;
}
interface Workout {
  id?: string;
  letter: string;
  name: string;
  notes: string;
  exercises: Ex[];
}

const SUGGESTIONS = [
  "Supino reto", "Supino inclinado", "Crucifixo", "Crucifixo reto", "Crucifixo inclinado", "Puxada frontal", "Remada baixa", "Remada curvada", "Agachamento livre",
  "Leg press 45°", "Cadeira extensora", "Mesa flexora", "Stiff", "Elevação lateral", "Desenvolvimento", "Rosca direta",
  "Rosca alternada", "Tríceps pulley", "Tríceps testa", "Panturrilha em pé", "Abdominal supra", "Prancha",
];

function getTechnique(value: string) {
  const match = value.match(/^\\[\\[ALT_TECHNIQUE:([a-z-]+):([a-zA-Z0-9_-]+)\\]\\]/);
  return match ? { type: match[1], group: match[2], text: value.slice(match[0].length).replace(/^\\s*\\|\\s*/, "").trim() } : { type: "", group: "", text: value };
}
function setTechniqueValue(value: string, type: string, group: string) {
  const parsed = getTechnique(value);
  const marker = type ? `[[ALT_TECHNIQUE:${type}:${group}]]` : "";
  return [marker, parsed.text].filter(Boolean).join(parsed.text ? " | " : "");
}
const TECHNIQUE_OPTIONS = [
  { value: "none", label: "Sem técnica especial" },
  { value: "drop-set", label: "Drop set — reduzir carga sem pausa" },
  { value: "bi-set", label: "Bi-set — 2 exercícios ligados" },
  { value: "tri-set", label: "Tri-set — 3 exercícios ligados" },
  { value: "super-set", label: "Super set — 2 exercícios em sequência" },
];

const newEx = (): Ex => ({ exercise: "", sets: "3", reps: "12", load: "", rest: "60s", video_url: "", method: "" });

function isAllowedYoutubeUrl(value: string) { try { const url = new URL(value); return url.protocol === "https:" && ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"].includes(url.hostname); } catch { return false; } }

type CatalogExercise = { id: string; name_en: string; name_es?: string; body_part?: string; equipment?: string; difficulty?: string };
const PT_EXERCISE_NAMES: Record<string, string> = {
  "barbell bench press": "Supino reto com barra", "bench press": "Supino reto",
  "incline barbell bench press": "Supino inclinado com barra", "incline dumbbell bench press": "Supino inclinado com halteres",
  "dumbbell bench press": "Supino reto com halteres", "chest press": "Supino na máquina", "push up": "Flexão de braços",
  "barbell squat": "Agachamento livre com barra", "barbell back squat": "Agachamento livre com barra",
  "dumbbell squat": "Agachamento com halteres", "goblet squat": "Agachamento goblet com halter", "front squat": "Agachamento frontal com barra",
  "leg press": "Leg press", "45 degree leg press": "Leg press 45 graus", "lat pulldown": "Puxada frontal",
  "seated cable row": "Remada baixa no cabo", "bent over barbell row": "Remada curvada com barra", "one arm dumbbell row": "Remada unilateral com halter",
  "dumbbell lateral raise": "Elevação lateral com halteres", "lateral raise": "Elevação lateral",
  "overhead press": "Desenvolvimento com barra", "seated dumbbell shoulder press": "Desenvolvimento com halteres",
  "barbell curl": "Rosca direta com barra", "dumbbell curl": "Rosca direta com halteres", "alternating dumbbell curl": "Rosca alternada com halteres",
  "triceps pushdown": "Tríceps pulley", "cable triceps pushdown": "Tríceps pulley com corda", "romanian deadlift": "Levantamento terra romeno (stiff)",
  "leg extension": "Cadeira extensora", "lying leg curl": "Mesa flexora", "standing calf raise": "Panturrilha em pé", "crunch": "Abdominal supra", "plank": "Prancha",
};
function catalogLabel(item: CatalogExercise) { const key = item.name_en.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim(); return PT_EXERCISE_NAMES[key] ?? item.name_es ?? item.name_en; }
function normalizeExerciseSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
const EXERCISE_SEARCH_TERMS: Record<string, string[]> = {
  supino: ["bench press", "chest press", "press de peito", "push up"],
  agachamento: ["squat", "squats"],
  remada: ["row", "rowing", "cable row"],
  puxada: ["pulldown", "pull down", "lat pull"],
  "cadeira extensora": ["leg extension", "knee extension"],
  extensora: ["leg extension", "knee extension"],
  "mesa flexora": ["leg curl", "hamstring curl"],
  flexora: ["leg curl", "hamstring curl"],
  crucifixo: ["fly", "chest fly", "pec deck"],
  rosca: ["curl", "biceps curl"],
  triceps: ["triceps", "pushdown", "skull crusher"],
  panturrilha: ["calf raise", "calves"],
  desenvolvimento: ["shoulder press", "overhead press"],
  "elevacao lateral": ["lateral raise"],
  stiff: ["romanian deadlift", "rdl"],
  abdominal: ["crunch", "sit up", "plank"],
};
function ExerciseLibraryPicker({ onSelect }: { onSelect: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const { data: exercises = [], isLoading, isError } = useQuery<CatalogExercise[]>({
    queryKey: ["repdb-exercise-catalog"],
    queryFn: async () => {
      const response = await fetch("https://exercise-dataset.com/exercises.json");
      if (!response.ok) throw new Error("Falha ao carregar biblioteca");
      const payload = await response.json();
      const rows = Array.isArray(payload) ? payload : Array.isArray(payload.exercises) ? payload.exercises : [];
      return rows.filter((item: any) => item && (item.name_en || item.name || item.name_es)).map((item: any, index: number) => ({
        id: String(item.id ?? item.exercise_id ?? index),
        name_en: String(item.name_en ?? item.name ?? item.name_es ?? ""),
        name_es: item.name_es ? String(item.name_es) : undefined,
        body_part: item.body_part ? String(item.body_part) : undefined,
        equipment: item.equipment ? String(item.equipment) : undefined,
        difficulty: item.difficulty ? String(item.difficulty) : undefined,
      }));
    },
    staleTime: 1000 * 60 * 60 * 24, retry: 1,
  });
  const normalizedQuery = normalizeExerciseSearch(query);
  const expandedTerms = Object.entries(EXERCISE_SEARCH_TERMS)
    .filter(([term]) => normalizedQuery && (normalizeExerciseSearch(term).includes(normalizedQuery) || normalizedQuery.includes(normalizeExerciseSearch(term))))
    .flatMap(([, terms]) => terms.map(normalizeExerciseSearch));
  const searchTerms = [normalizedQuery, ...expandedTerms].filter(Boolean);
  const filtered = exercises.filter(item => {
    if (!normalizedQuery) return true;
    const haystack = normalizeExerciseSearch([catalogLabel(item), item.name_en, item.name_es, item.body_part, item.equipment].filter(Boolean).join(" "));
    return searchTerms.some(term => haystack.includes(term) || term.includes(haystack));
  });
  const staticResults = SUGGESTIONS.filter(name => !normalizedQuery || normalizeExerciseSearch(name).includes(normalizedQuery) ||
    searchTerms.some(term => normalizeExerciseSearch(name).includes(term))).filter(name =>
      !filtered.some(item => normalizeExerciseSearch(catalogLabel(item)) === normalizeExerciseSearch(name))).slice(0, 12);
  const visibleResults = filtered.slice(0, 708);
  return <section className="rounded-lg border border-border bg-muted/20 p-3">
    <div className="mb-2">
      <h3 className="text-sm font-bold text-foreground">Biblioteca de exercícios</h3>
      <p className="text-xs text-muted-foreground">Pesquise nos 708 exercícios pelo nome em português ou inglês e adicione ao treino selecionado.</p>
    </div>
    <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar: supino, agachamento, remada..." className="h-10 text-sm" />
    <p className="my-2 text-xs text-muted-foreground">{isLoading ? "Carregando exercícios..." : isError ? "Catálogo online indisponível; verifique a conexão." : query.trim() ? `${filtered.length + staticResults.length} resultado(s) de ${exercises.length} exercícios` : `${exercises.length} exercícios disponíveis na biblioteca`}</p>
    <div className="max-h-64 space-y-1 overflow-y-auto">
      {staticResults.map(name => <button type="button" key={name} onClick={() => onSelect(name)} className="flex w-full items-center rounded-md px-3 py-2 text-left text-sm font-semibold hover:bg-accent">{name}<span className="ml-auto text-[10px] text-muted-foreground">ALT</span></button>)}
      {visibleResults.map(item => <button type="button" key={item.id} onClick={() => onSelect(catalogLabel(item))} className="flex w-full flex-col rounded-md border border-transparent px-3 py-2 text-left hover:border-border hover:bg-accent">
        <span className="whitespace-normal break-words text-sm font-semibold leading-snug">{catalogLabel(item)}</span>
        <span className="mt-0.5 text-xs text-muted-foreground">{item.body_part ?? "Geral"} · {item.equipment ?? "Peso corporal"}</span>
      </button>)}
      {!isLoading && !staticResults.length && !visibleResults.length && <p className="p-3 text-sm text-muted-foreground">Nenhum resultado. Tente outro nome.</p>}
    </div>
  </section>;
}

const WORKOUT_TEMPLATES: Record<string, Workout[]> = {
  adaptacao: [{ letter: "A", name: "Adaptação — Corpo todo", notes: "Priorizar técnica, amplitude confortável e cargas leves.", exercises: [
    { exercise: "Leg press 45°", sets: "2", reps: "15", load: "Leve", rest: "60s" },
    { exercise: "Supino máquina", sets: "2", reps: "15", load: "Leve", rest: "60s" },
    { exercise: "Puxada frontal", sets: "2", reps: "15", load: "Leve", rest: "60s" },
    { exercise: "Cadeira extensora", sets: "2", reps: "15", load: "Leve", rest: "60s" },
    { exercise: "Abdominal supra", sets: "2", reps: "15", load: "Peso corporal", rest: "45s" },
  ] }],
  hipertrofia_a_b: [
    { letter: "A", name: "Hipertrofia — A (Peito, ombro e tríceps)", notes: "Ajustar cargas e volume à avaliação individual.", exercises: [
      { exercise: "Supino reto", sets: "3", reps: "8–12", load: "", rest: "90s" },
      { exercise: "Supino inclinado", sets: "3", reps: "8–12", load: "", rest: "90s" },
      { exercise: "Crucifixo", sets: "3", reps: "10–12", load: "", rest: "60s" },
      { exercise: "Elevação lateral", sets: "3", reps: "12", load: "", rest: "60s" },
      { exercise: "Tríceps pulley", sets: "3", reps: "10–12", load: "", rest: "60s" },
    ] },
    { letter: "B", name: "Hipertrofia — B (Costas e bíceps)", notes: "Ajustar cargas e volume à avaliação individual.", exercises: [
      { exercise: "Puxada frontal", sets: "3", reps: "8–12", load: "", rest: "90s" },
      { exercise: "Remada baixa", sets: "3", reps: "8–12", load: "", rest: "90s" },
      { exercise: "Remada curvada", sets: "3", reps: "10", load: "", rest: "90s" },
      { exercise: "Rosca direta", sets: "3", reps: "10–12", load: "", rest: "60s" },
      { exercise: "Rosca alternada", sets: "2", reps: "12", load: "", rest: "60s" },
    ] },
  ],
  emagrecimento: [{ letter: "A", name: "Emagrecimento — Resistência geral", notes: "Combinar com atividade aeróbica conforme condição e avaliação do aluno.", exercises: [
    { exercise: "Leg press 45°", sets: "3", reps: "12–15", load: "", rest: "45s" },
    { exercise: "Puxada frontal", sets: "3", reps: "12–15", load: "", rest: "45s" },
    { exercise: "Supino máquina", sets: "3", reps: "12–15", load: "", rest: "45s" },
    { exercise: "Cadeira extensora", sets: "3", reps: "12–15", load: "", rest: "45s" },
    { exercise: "Remada baixa", sets: "3", reps: "12–15", load: "", rest: "45s" },
    { exercise: "Prancha", sets: "3", reps: "20–30s", load: "Peso corporal", rest: "45s" },
  ] }],
};

function TreinosPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [student, setStudent] = useState<string | null>(null);
  const [plan, setPlan] = useState<Workout[]>([]);
  const [activeWorkoutIndex, setActiveWorkoutIndex] = useState(0);
  const [expandedExercise, setExpandedExercise] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [templateKey, setTemplateKey] = useState("");
  const [copySource, setCopySource] = useState<string | null>(null);
  const [loadingCopy, setLoadingCopy] = useState(false);
  const [windowTop, setWindowTop] = useState(8);
  const [windowLeft, setWindowLeft] = useState(8);
  const dragRef = useRef<{ startX: number; startY: number; startLeft: number; startTop: number } | null>(null);

  useEffect(() => {
    if (!search.studentId) return;
    setStudent(search.studentId);
    setCopySource(null);
    setPlan([]);
    navigate({ to: "/treinos", search: {}, replace: true });
  }, [search.studentId, navigate]);

  const { data } = useQuery({
    queryKey: ["workouts", student],
    enabled: !!student,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("workouts")
        .select("*, workout_exercises(*)")
        .eq("student_id", student!)
        .eq("active", true)
        .order("letter");
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (!data) return;
    setPlan(
      data.map((w) => ({
        id: w.id,
        letter: w.letter,
        name: w.name,
        notes: w.notes ?? "",
        exercises: [...w.workout_exercises].sort((a, b) => a.sort_order - b.sort_order).map((e) => ({ exercise: e.exercise, sets: e.sets, reps: e.reps, load: e.load, rest: e.rest, video_url: e.video_url ?? "", method: e.notes ?? "" })),
      })),
    );
  }, [data]);

  const addWorkout = () => {
    const letter = String.fromCharCode(65 + plan.length);
    setPlan([...plan, { letter, name: `Treino ${letter}`, notes: "", exercises: [] }]);
    setActiveWorkoutIndex(plan.length);
    setExpandedExercise(null);
  };
  const upd = (i: number, w: Partial<Workout>) => setPlan(plan.map((x, j) => (j === i ? { ...x, ...w } : x)));

  function applyTemplate() {
    const template = WORKOUT_TEMPLATES[templateKey];
    if (!template) return;
    if (plan.length && !confirm("Aplicar este modelo substituirá a ficha que está sendo editada. Continuar?")) return;
    setPlan(template.map((w) => ({ ...w, exercises: w.exercises.map((e) => ({ ...e })) })));
    toast.success("Modelo aplicado. Revise e personalize antes de salvar.");
  }

  async function copyFromStudent() {
    if (!student || !copySource) return;
    if (student === copySource) { toast.error("Selecione outro aluno para copiar."); return; }
    if (plan.length && !confirm("Copiar a ficha substituirá a ficha que está sendo editada. Continuar?")) return;
    setLoadingCopy(true);
    try {
      const { data: source, error } = await supabase.from("workouts").select("*, workout_exercises(*)")
        .eq("student_id", copySource).eq("active", true).order("letter");
      if (error) throw error;
      if (!source?.length) { toast.error("Este aluno não possui ficha ativa para copiar."); return; }
      setPlan(source.map((w) => ({
        letter: w.letter, name: w.name, notes: w.notes ?? "",
        exercises: [...w.workout_exercises].sort((a, b) => a.sort_order - b.sort_order).map((e) => ({
          exercise: e.exercise, sets: e.sets, reps: e.reps, load: e.load, rest: e.rest, video_url: e.video_url ?? "", method: e.notes ?? "",
        })),
      })));
      toast.success("Ficha copiada para edição. O aluno de origem não será alterado.");
    } catch (e) { toast.error(errMsg(e)); }
    finally { setLoadingCopy(false); }
  }
  const updEx = (i: number, k: number, e: Partial<Ex>) => upd(i, { exercises: plan[i]!.exercises.map((x, j) => (j === k ? { ...x, ...e } : x)) });

  async function save() {
    if (!student) return;
    const invalidVideo = plan.flatMap((w) => w.exercises).find((e) => (e.video_url ?? "").trim() && !isAllowedYoutubeUrl((e.video_url ?? "").trim()));
    if (invalidVideo) { toast.error("Use um link válido do YouTube (youtube.com ou youtu.be)."); return; }
    setSaving(true);
    const createdIds: string[] = [];
    try {
      const { data: u } = await supabase.auth.getUser();
      const previousIds = (data ?? []).map((w) => w.id);

      // Cada salvamento cria uma nova versão. As fichas e exercícios anteriores
      // permanecem no banco para preservar o histórico de treino do aluno.
      for (const w of plan) {
        const { data: nw, error } = await supabase
          .from("workouts")
          .insert({
            student_id: student,
            letter: w.letter,
            name: w.name,
            notes: w.notes || null,
            created_by: u.user?.id ?? null,
          })
          .select()
          .single();
        if (error) throw error;
        createdIds.push(nw.id);

        const exs = w.exercises
          .filter((e) => e.exercise.trim())
          .map((e, k) => ({
            exercise: e.exercise,
            sets: e.sets,
            reps: e.reps,
            load: e.load,
            rest: e.rest,
            video_url: (e.video_url ?? "").trim() || null,
            notes: (e.method ?? "").trim() || null,
            workout_id: nw.id,
            sort_order: k,
          }));
        if (exs.length) {
          const { error: exerciseError } = await supabase.from("workout_exercises").insert(exs);
          if (exerciseError) throw exerciseError;
        }
      }

      if (previousIds.length) {
        const { error } = await supabase.from("workouts").update({ active: false }).in("id", previousIds);
        if (error) throw error;
      }

      toast.success("Nova versão da ficha salva. O histórico anterior foi preservado.");
      qc.invalidateQueries({ queryKey: ["workouts", student] });
    } catch (e) {
      // Se houver falha no meio, a versão anterior continua ativa e a nova
      // fica inativa; nenhum treino ou exercício histórico é apagado.
      if (createdIds.length) {
        await supabase.from("workouts").update({ active: false }).in("id", createdIds);
      }
      toast.error(errMsg(e));
    } finally {
      setSaving(false);
    }
  }

  const onDragStart = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.closest("header") || target.closest("button, input")) return;
    dragRef.current = { startX: event.clientX, startY: event.clientY, startLeft: windowLeft, startTop: windowTop };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onDragMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const maxTop = Math.max(8, window.innerHeight - 180);
    const maxLeft = Math.max(8, window.innerWidth - 360);
    setWindowTop(Math.max(8, Math.min(maxTop, dragRef.current.startTop + event.clientY - dragRef.current.startY)));
    setWindowLeft(Math.max(8, Math.min(maxLeft, dragRef.current.startLeft + event.clientX - dragRef.current.startX)));
  };
  const onDragEnd = () => { dragRef.current = null; };

  return (
    <div className="fixed z-50" style={{ top: windowTop, left: windowLeft, width: "min(1180px, calc(100vw - 16px))", height: `min(88dvh, calc(100dvh - ${windowTop + 8}px))` }} onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}>
    <ModuleWindow
      module="treinos"
      className="h-full w-full [&_header]:cursor-move [&_header]:select-none [&_header]:touch-none"
      actions={
        student && (
          <>
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer /> Imprimir
            </Button>
            <Button size="sm" variant="accent" onClick={save} disabled={saving}>
              <Save /> Salvar ficha
            </Button>
          </>
        )
      }
    >
      <ModuleBar>
        <div className="w-80">
          <StudentPicker value={student} onChange={(id) => { setStudent(id); setCopySource(null); setPlan([]); }} />
        </div>
        {student && (
          <>
            <div className="flex min-w-52 items-center gap-2">
              <Select value={templateKey} onValueChange={setTemplateKey}>
                <SelectTrigger className="h-9"><SelectValue placeholder="Modelos de treino" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="adaptacao">Adaptação</SelectItem>
                  <SelectItem value="hipertrofia_a_b">Hipertrofia iniciante A/B</SelectItem>
                  <SelectItem value="emagrecimento">Emagrecimento</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={applyTemplate} disabled={!templateKey}><ClipboardList /> Aplicar</Button>
            </div>
            <div className="flex min-w-64 items-center gap-2">
              <div className="w-44"><StudentPicker value={copySource} onChange={setCopySource} placeholder="Copiar de outro aluno…" /></div>
              <Button size="sm" variant="outline" onClick={copyFromStudent} disabled={!copySource || loadingCopy}><Copy /> Copiar ficha</Button>
            </div>
            <Button size="sm" variant="outline" onClick={addWorkout}>
              <Plus /> Adicionar treino {String.fromCharCode(65 + plan.length)}
            </Button>
          </>
        )}
      </ModuleBar>
      {student && <div className="px-3 pt-3"><StudentGoalManager studentId={student} /><StudentWorkoutHistoryReview studentId={student} /></div>}
      <datalist id="ex-suggest">
        {SUGGESTIONS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {!student ? (
        <p className="p-8 text-center text-muted-foreground">Selecione um aluno para montar a ficha de treino.</p>
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-2 md:p-3">
          {plan.length === 0 ? <p className="text-muted-foreground">Nenhum treino. Clique em “Adicionar treino A”.</p> : (
            <>
              <div className="flex flex-wrap gap-2 border-b border-border pb-2">
                {plan.map((w, i) => <button key={i} type="button" onClick={() => { setActiveWorkoutIndex(i); setExpandedExercise(null); }} className={`rounded-md border px-4 py-2 text-sm font-bold ${activeWorkoutIndex === i ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent"}`}>
                  Treino {w.letter} <span className="ml-1 text-xs opacity-75">({w.exercises.filter(e => e.exercise.trim()).length})</span>
                </button>)}
              </div>
              {plan[activeWorkoutIndex] && (() => {
                const w = plan[activeWorkoutIndex]!;
                const i = activeWorkoutIndex;
                return <div className="grid min-h-0 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
                  <section className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded bg-accent font-bold text-accent-foreground">{w.letter}</span>
                      <Input aria-label="Nome do treino" className="min-w-0 flex-1 font-semibold" value={w.name} onChange={e => upd(i, { name: e.target.value })} />
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => { const next=plan.filter((_,j)=>j!==i); setPlan(next); setActiveWorkoutIndex(Math.max(0,Math.min(i,next.length-1))); setExpandedExercise(null); }}><Trash2 /> Remover treino</Button>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between"><h3 className="text-sm font-bold">Exercícios do treino {w.letter}</h3><span className="text-xs text-muted-foreground">{w.exercises.length} exercício(s)</span></div>
                      {w.exercises.map((e,k) => {
                        const key = `${i}-${k}`;
                        const opened = expandedExercise === key;
                        return <div key={key} className="overflow-hidden rounded-lg border border-border bg-card">
                          <button type="button" onClick={() => setExpandedExercise(opened ? null : key)} className="flex w-full items-center gap-2 px-3 py-3 text-left hover:bg-accent/50">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-bold">{k+1}</span>
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{e.exercise.trim() || "Novo exercício — informe o nome"}</span>
                            <span className="text-xs text-muted-foreground">{e.sets} × {e.reps}</span>{getTechnique(e.method ?? "").type && <span className="rounded bg-[#facc15]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#a16207]">{getTechnique(e.method ?? "").type.toUpperCase()}</span>}
                            <span className="text-xs text-muted-foreground">{opened ? "Recolher" : "Abrir"}</span>
                          </button>
                          {opened && <div className="grid gap-3 border-t border-border p-3 lg:grid-cols-[minmax(0,1fr)_minmax(260px,340px)]">
                            <div className="grid min-w-0 grid-cols-2 gap-2">
                              <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-muted-foreground">Exercício</label><Input value={e.exercise} onChange={ev => updEx(i,k,{exercise:ev.target.value})} placeholder="Nome do exercício" /></div>
                              {([["sets","Séries"],["reps","Repetições"],["load","Carga"],["rest","Descanso"]] as const).map(([field,label]) => <div key={field}><label className="mb-1 block text-xs font-semibold text-muted-foreground">{label}</label><Input value={e[field]} onChange={ev => updEx(i,k,{[field]:ev.target.value})} /></div>)}
                              <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-muted-foreground">Técnica avançada</label><Select value={getTechnique(e.method ?? "").type || "none"} onValueChange={type => {
                                const count = type === "tri-set" ? 3 : type === "bi-set" || type === "super-set" ? 2 : 1;
                                const group = type === "none" ? "" : `alt${Date.now().toString(36)}`;
                                const nextExercises = [...w.exercises];
                                for (let offset = 0; offset < count && k + offset < nextExercises.length; offset++) {
                                  const target = nextExercises[k + offset]!;
                                  nextExercises[k + offset] = { ...target, method: setTechniqueValue(target.method ?? "", type === "none" ? "" : type, group) };
                                }
                                upd(i, { exercises: nextExercises });
                                if (type !== "none" && k + count > nextExercises.length) toast.message(`A técnica exige ${count} exercícios. Adicione mais exercício(s) para completar o bloco.`);
                              }}><SelectTrigger className="h-9"><SelectValue placeholder="Escolher técnica" /></SelectTrigger><SelectContent>{TECHNIQUE_OPTIONS.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select></div>
                              <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-muted-foreground">Observações do exercício</label><Input value={getTechnique(e.method ?? "").text} onChange={ev => { const parsed = getTechnique(e.method ?? ""); const marker = parsed.type ? `[[ALT_TECHNIQUE:${parsed.type}:${parsed.group}]]` : ""; updEx(i,k,{method:[marker,ev.target.value].filter(Boolean).join(" | ")}); }} placeholder="Orientações adicionais (opcional)" /></div>
                              <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-muted-foreground">Link do YouTube (opcional)</label><Input type="url" value={e.video_url ?? ""} onChange={ev => updEx(i,k,{video_url:ev.target.value})} placeholder="Cole aqui o link do vídeo" />{e.video_url?.trim() && <p className={`mt-1 text-[11px] ${isAllowedYoutubeUrl(e.video_url.trim()) ? "text-emerald-600" : "text-destructive"}`}>{isAllowedYoutubeUrl(e.video_url.trim()) ? "Link válido do YouTube." : "Link inválido. Use youtube.com ou youtu.be."}</p>}</div>
                              <div className="col-span-2 flex flex-wrap items-center justify-between gap-2"><Button type="button" size="sm" variant="ghost" onClick={() => upd(i,{exercises:[...w.exercises,newEx()]})}><Plus /> Adicionar manualmente</Button><div className="flex gap-2"><Button type="button" size="sm" variant="accent" onClick={() => setExpandedExercise(k + 1 < w.exercises.length ? `${i}-${k+1}` : null)}>OK · {k + 1 < w.exercises.length ? "Próximo exercício" : "Finalizar lista"}</Button><Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => { upd(i,{exercises:w.exercises.filter((_,j)=>j!==k)}); setExpandedExercise(null); }}><X /> Remover</Button></div></div>
                            </div>
                            <div className="min-w-0"><p className="mb-2 text-xs font-bold uppercase text-muted-foreground">Demonstração do exercício</p>{e.exercise.trim() ? <ExerciseIllustration exercise={e.exercise} videoUrl={e.video_url ?? null} /> : <div className="flex min-h-64 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">Informe o nome para carregar a ilustração.</div>}</div>
                          </div>}
                        </div>;
                      })}
                      <Button size="sm" variant="outline" onClick={() => { const next=[...w.exercises,newEx()]; upd(i,{exercises:next}); setExpandedExercise(`${i}-${next.length-1}`); }}><Plus /> Adicionar exercício vazio</Button>
                    </div>
                    <div><label className="mb-1 block text-xs font-semibold text-muted-foreground">Observações do treino {w.letter}</label><Input value={w.notes} onChange={e => upd(i,{notes:e.target.value})} placeholder="Observações gerais deste treino" /></div>
                  </section>
                  <aside className="min-w-0 space-y-2">
                    <ExerciseLibraryPicker onSelect={name => { const next=[...w.exercises,{...newEx(),exercise:name}]; upd(i,{exercises:next}); setExpandedExercise(`${i}-${next.length-1}`); }} />
                  </aside>
                </div>;
              })()}
            </>
          )}
        </div>
      )}
    </ModuleWindow>
    </div>
  );
}

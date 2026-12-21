import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState, type PointerEvent } from "react";
import { toast } from "sonner";
import { Plus, Save, Trash2, X, Printer, Copy, ClipboardList, ArrowUp, ArrowDown } from "lucide-react";
import { supabase } from "@/lib/supabase-app";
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
import { useServerFn } from "@tanstack/react-start";
import { searchYoutubeVideos } from "@/lib/youtube.functions";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { parseVoiceWorkoutBatch, workoutSavedAnnouncement } from "@/lib/professor";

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
  const match = value.match(/^\[\[ALT_TECHNIQUE:([a-z-]+):([a-zA-Z0-9_-]+)\]\]/);
  return match ? { type: match[1] ?? "", group: match[2] ?? "", text: value.slice(match[0].length).replace(/^\s*\|\s*/, "").trim() } : { type: "", group: "", text: value };
}
function setTechniqueValue(value: string, type: string, group: string) {
  const parsed = getTechnique(value);
  const marker = type ? `[[ALT_TECHNIQUE:${type}:${group}]]` : "";
  return [marker, parsed.text].filter(Boolean).join(parsed.text ? " | " : "");
}
const TECHNIQUE_OPTIONS = [
  { value: "none", label: "Sem técnica" }, { value: "bi-set", label: "Bi-set" },
  { value: "tri-set", label: "Tri-set" }, { value: "super-set", label: "Super set" },
  { value: "drop-set", label: "Drop set" }, { value: "cluster-set", label: "Cluster set" },
];

const newEx = (): Ex => ({ exercise: "", sets: "3", reps: "12", load: "", rest: "60s", video_url: "", method: "" });

function normalizeYoutubeUrl(value: string) {
  const raw = value.trim();
  if (!raw) return "";
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : "https://" + raw.replace(/^www\./i, "www.");
  try {
    const url = new URL(withProtocol);
    if (!["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"].includes(url.hostname)) return "";
    let id = "";
    if (url.hostname === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    else if (url.pathname.startsWith("/shorts/") || url.pathname.startsWith("/live/") || url.pathname.startsWith("/embed/")) id = url.pathname.split("/").filter(Boolean)[1] ?? "";
    else id = url.searchParams.get("v") ?? "";
    return id ? "https://www.youtube.com/watch?v=" + id : "";
  } catch { return ""; }
}
function isAllowedYoutubeUrl(value: string) { return !!normalizeYoutubeUrl(value); }

type CatalogExercise = {
  id: string; name_en: string; name_es?: string; equipment?: string;
  primary_muscles?: string[]; secondary_muscles?: string[]; body_part?: string;
  category?: string; tags?: string[];
};
const PT_LIBRARY_TERMS: Record<string, string[]> = {
  "triceps testa": ["skull crusher", "lying tricep extension", "ez bar lying triceps extension", "dumbbell skull crusher"],
  "triceps frances": ["overhead tricep extension", "barbell overhead extension", "ez bar overhead extension"],
  "supino": ["bench press", "chest press"], "supino reto": ["barbell bench press", "bench press", "dumbbell bench press"],
  "supino inclinado": ["incline bench press", "incline dumbbell press"], "agachamento": ["squat", "front squat", "back squat"],
  "remada": ["row", "rowing", "barbell row", "cable row"], "puxada": ["pulldown", "pull down", "lat pull"],
  "cadeira extensora": ["leg extension", "knee extension"], "mesa flexora": ["leg curl", "hamstring curl"],
  "crucifixo": ["fly", "chest fly", "pec deck"], "rosca": ["curl", "biceps curl"],
  "triceps": ["triceps", "pushdown", "skull crusher", "tricep extension"],
  "panturrilha": ["calf raise", "calves"], "desenvolvimento": ["shoulder press", "overhead press"],
  "elevacao lateral": ["lateral raise"], "stiff": ["romanian deadlift", "stiff leg deadlift", "rdl"],
  "abdominal": ["crunch", "sit up", "plank", "ab roller"], "leg press": ["leg press"],
  "barra fixa": ["pull up", "chin up"], "flexao": ["push up"],
};
const PT_LABELS: Record<string, string> = {
  "skull-crusher": "Tríceps testa com barra", "ez-bar-lying-tricep-extension": "Tríceps testa com barra W",
  "lying-tricep-extension": "Tríceps testa com halteres", "db-skull-crusher": "Tríceps testa com halteres",
  "barbell-overhead-extension": "Tríceps francês com barra", "ez-bar-overhead-extension": "Tríceps francês com barra W",
  "machine-triceps-extension": "Tríceps na máquina", "cable-overhead-tricep-extension": "Tríceps francês no cabo",
  "barbell-bench-press": "Supino reto com barra", "bench-press": "Supino reto", "dumbbell-bench-press": "Supino reto com halteres",
  "incline-barbell-bench-press": "Supino inclinado com barra", "incline-dumbbell-bench-press": "Supino inclinado com halteres",
  "barbell-squat": "Agachamento livre com barra", "front-squat": "Agachamento frontal", "leg-press": "Leg press",
  "lat-pulldown": "Puxada frontal", "seated-cable-row": "Remada baixa", "bent-over-barbell-row": "Remada curvada",
  "leg-extension": "Cadeira extensora", "lying-leg-curl": "Mesa flexora", "romanian-deadlift": "Stiff",
  "barbell-curl": "Rosca direta", "alternating-dumbbell-curl": "Rosca alternada", "triceps-pushdown": "Tríceps pulley",
  "standing-calf-raise": "Panturrilha em pé", "dumbbell-lateral-raise": "Elevação lateral", "overhead-press": "Desenvolvimento",
};
function normalizeExerciseSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function exerciseDisplayName(item: CatalogExercise) {
  return PT_LABELS[item.id] ?? item.name_en;
}
const MUSCLE_GROUPS: { label: string; terms: string[] }[] = [
  { label: "TODOS", terms: [] },
  { label: "ABDOME", terms: ["abs", "abdominal", "core", "oblique"] },
  { label: "ANTEBRAÇO", terms: ["forearm", "wrist"] },
  { label: "BÍCEPS", terms: ["biceps", "brachialis"] },
  { label: "CORPO", terms: ["full body", "cardio"] },
  { label: "COSTAS", terms: ["back", "lat", "trap", "rhomboid", "erector"] },
  { label: "GLÚTEO", terms: ["glute"] },
  { label: "OMBRO", terms: ["shoulder", "delt"] },
  { label: "PEITO", terms: ["chest", "pec"] },
  { label: "PERNA", terms: ["quad", "hamstring", "calf", "calves", "adductor", "abductor", "leg"] },
  { label: "TRÍCEPS", terms: ["triceps"] },
];
function ExerciseLibraryPicker({ onSelect }: { onSelect: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("TODOS");
  const { data: exercises = [], isLoading, isError } = useQuery<CatalogExercise[]>({
    queryKey: ["repdb-exercise-illustrations"],
    queryFn: async () => {
      const response = await fetch("https://exercise-dataset.com/exercises.json");
      if (!response.ok) throw new Error("Falha ao carregar a biblioteca RepDB");
      const payload = await response.json();
      if (!Array.isArray(payload.exercises)) throw new Error("Formato inesperado da biblioteca RepDB");
      return payload.exercises.filter((item: any) => item?.id && item?.name_en);
    },
    staleTime: 1000 * 60 * 60 * 24, retry: 2,
  });
  const normalizedQuery = normalizeExerciseSearch(query);
  const aliases = Object.entries(PT_LIBRARY_TERMS)
    .filter(([pt]) => normalizedQuery && normalizeExerciseSearch(pt).includes(normalizedQuery))
    .flatMap(([, terms]) => terms.map(normalizeExerciseSearch));
  const groupTerms = MUSCLE_GROUPS.find(g => g.label === group)?.terms ?? [];
  const matches = exercises.filter(item => {
    if (groupTerms.length) {
      const muscles = normalizeExerciseSearch([...(item.primary_muscles ?? []), item.body_part ?? "", item.category ?? ""].join(" "));
      if (!groupTerms.some(term => muscles.includes(term))) return false;
    }
    if (!normalizedQuery) return true;
    const haystack = normalizeExerciseSearch([
      item.name_en, item.name_es, exerciseDisplayName(item), item.equipment, item.body_part,
      item.category, ...(item.primary_muscles ?? []), ...(item.secondary_muscles ?? []), ...(item.tags ?? []),
    ].filter(Boolean).join(" "));
    return haystack.includes(normalizedQuery) || aliases.some(term => haystack.includes(term));
  });
  const equipmentLabel = (value?: string) => value ? value.replace(/_/g, " ") : "Peso corporal";
  return <section className="rounded border border-border bg-muted/20 p-2">
    <div className="mb-1 flex flex-wrap gap-1">{MUSCLE_GROUPS.map(g => <button key={g.label} type="button" onClick={() => setGroup(g.label)} className={"rounded border px-1.5 py-0.5 text-[10px] font-bold " + (group === g.label ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent")}>{g.label}</button>)}</div>
    <select aria-label="Escolher exercício" className="h-8 w-full rounded border border-border bg-background px-2 text-xs font-semibold" value="" onChange={e => { if (e.target.value) onSelect(e.target.value); }}>
      <option value="">{isLoading ? "Carregando exercícios..." : isError ? "Não foi possível carregar" : `Escolher exercício (${matches.length}) — clique para abrir`}</option>
      {matches.slice(0, 400).map(item => <option key={item.id} value={exerciseDisplayName(item)}>{exerciseDisplayName(item)}</option>)}
    </select>
    <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar exercício..." className="mt-1 h-7 text-xs" />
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
  const [selectedRow, setSelectedRow] = useState(0);
  const [showDetails, setShowDetails] = useState(false);
  const [methodType, setMethodType] = useState<string | null>(null);
  const [ytResults, setYtResults] = useState<{ id: string; title: string; channel: string; thumb: string }[]>([]);
  const [ytBusy, setYtBusy] = useState(false);
  const searchVideos = useServerFn(searchYoutubeVideos);
  const [saving, setSaving] = useState(false);
  const [templateKey, setTemplateKey] = useState("");
  const [copySource, setCopySource] = useState<string | null>(null);
  const [loadingCopy, setLoadingCopy] = useState(false);
  // Janela grande centralizada (nao tela toda), arrastavel pelo titulo.
  const [windowTop, setWindowTop] = useState(() =>
    typeof window === "undefined" ? 8 : Math.max(8, Math.round(window.innerHeight * 0.04)),
  );
  const [windowLeft, setWindowLeft] = useState(() =>
    typeof window === "undefined"
      ? 8
      : Math.max(8, Math.round((window.innerWidth - Math.min(1180, window.innerWidth - 16)) / 2)),
  );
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

  // Agente de voz da prescrição (recepção e celular do administrador):
  // uma fala monta vários exercícios, bi-set/tri-set combina os da fala.
  const planRef = useRef<Workout[]>([]);
  planRef.current = plan;
  const activeRef = useRef(0);
  activeRef.current = activeWorkoutIndex;
  // "Volta" desfaz a última mexida por voz na ficha.
  const undoStackRef = useRef<{ plan: Workout[]; idx: number }[]>([]);
  function applyVoice(text: string) {
    const commands = parseVoiceWorkoutBatch(text);
    if (commands.some((c) => ["workout", "exercise", "clear", "remove", "move", "swap"].includes(c.type))) {
      undoStackRef.current = [...undoStackRef.current.slice(-19),
        { plan: JSON.parse(JSON.stringify(planRef.current)), idx: activeRef.current }];
    }
    const resolvePos = (pos: number | "last", len: number) => (pos === "last" ? len - 1 : pos);
    let planNow = planRef.current;
    let idxNow = activeRef.current;
    const group = "voz" + Date.now().toString(36);
    let added = 0;
    let wantSave = false;
    let cleared = false;
    for (const cmd of commands) {
      if (cmd.type === "workout") {
        const existing = planNow.findIndex((w) => w.letter === cmd.letter);
        if (existing >= 0) {
          planNow = planNow.map((w, i) => i === existing ? { ...w, name: cmd.name } : w);
          idxNow = existing;
        } else {
          planNow = [...planNow, { letter: cmd.letter, name: cmd.name, notes: "", exercises: [] }];
          idxNow = planNow.length - 1;
        }
        toast.success(`Treino ${cmd.letter} — ${cmd.name}`);
        continue;
      }
      if (cmd.type === "save") { wantSave = true; continue; }
      if (cmd.type === "undo") {
        const prev = undoStackRef.current.pop();
        if (prev) { planNow = prev.plan; idxNow = prev.idx; cleared = true; toast.success("Voltei. Desfiz a última mexida na ficha."); }
        else toast.info("Nada para desfazer por voz ainda.");
        continue;
      }
      if (cmd.type === "focus" || cmd.type === "remove" || cmd.type === "move" || cmd.type === "swap") {
        if (!planNow.length) { toast.error("A ficha ainda não tem exercício."); continue; }
        const idx = Math.min(idxNow, planNow.length - 1);
        const list = planNow[idx].exercises.filter((e) => e.exercise.trim());
        if (!list.length) { toast.error("A ficha ainda não tem exercício."); continue; }
        if (cmd.type === "focus") {
          const at = resolvePos(cmd.index, list.length);
          if (at < 0 || at >= list.length) { toast.error(`Não achei esse exercício. A ficha tem ${list.length}.`); continue; }
          toast.success(`${at + 1}º exercício: ${list[at].exercise}`);
          continue;
        }
        if (cmd.type === "remove") {
          let at = resolvePos(cmd.index, list.length);
          if (cmd.name) {
            const wanted = cmd.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
            at = list.findIndex((e) => e.exercise.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(wanted));
          }
          if (at < 0 || at >= list.length) { toast.error("Não achei esse exercício na ficha."); continue; }
          const removed = list[at];
          planNow = planNow.map((w, i) => i === idx ? { ...w, exercises: list.filter((_, j) => j !== at) } : w);
          cleared = true;
          toast.success(`Apaguei ${removed.exercise}. Pode ditar de novo.`);
          continue;
        }
        if (cmd.type === "move") {
          const from = resolvePos(cmd.from, list.length);
          const to = resolvePos(cmd.to, list.length);
          if (from < 0 || from >= list.length || to < 0 || to >= list.length) {
            toast.error(`Não achei essa posição. A ficha tem ${list.length} exercício(s).`); continue;
          }
          const next = [...list];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          planNow = planNow.map((w, i) => i === idx ? { ...w, exercises: next } : w);
          cleared = true;
          toast.success(`${moved.exercise} mudou de lugar na ficha.`);
          continue;
        }
        const a = resolvePos(cmd.a, list.length);
        const b = resolvePos(cmd.b, list.length);
        if (a < 0 || a >= list.length || b < 0 || b >= list.length) {
          toast.error(`Não achei essa posição. A ficha tem ${list.length} exercício(s).`); continue;
        }
        const next = [...list];
        [next[a], next[b]] = [next[b], next[a]];
        planNow = planNow.map((w, i) => i === idx ? { ...w, exercises: next } : w);
        cleared = true;
        toast.success(`Troquei ${next[b].exercise} e ${next[a].exercise} de lugar.`);
        continue;
      }
      if (cmd.type === "clear") {
        planNow = planNow.map((w) => ({ ...w, exercises: [] }));
        cleared = true;
        continue;
      }
      if (cmd.type !== "exercise") continue;
      if (!planNow.length) planNow = [{ letter: "A", name: "Treino A", notes: "", exercises: [] }];
      const idx = Math.min(idxNow, planNow.length - 1);
      const method = cmd.exercise.technique ? `[[ALT_TECHNIQUE:${cmd.exercise.technique}:${group}]]` : "";
      const exercise: Ex = {
        exercise: cmd.exercise.exercise, sets: cmd.exercise.sets, reps: cmd.exercise.reps,
        load: cmd.exercise.load, rest: cmd.exercise.rest, video_url: "", method,
      };
      planNow = planNow.map((w, i) => i === idx
        ? { ...w, exercises: [...w.exercises.filter((e) => e.exercise.trim()), exercise] }
        : w);
      added++;
      toast.success(`${exercise.exercise} ${exercise.sets}×${exercise.reps}${cmd.exercise.technique ? " · " + cmd.exercise.technique.toUpperCase() : ""}`);
    }
    if (added || cleared || commands.some((c) => c.type === "workout")) {
      planRef.current = planNow;
      setPlan(planNow);
      setActiveWorkoutIndex(idxNow);
      setShowDetails(false);
    }
    if (cleared) toast.success("Apaguei todos os exercícios da ficha. Pode ditar de novo.");
    if (wantSave) void save(planNow);
  }


  // Agente de voz global: "monta um treino" abre esta tela e a fala vai
  // entrando na ficha; "pode salvar" salva sem tocar.
  const saveRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const onVoice = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; text?: string }>).detail;
      if (detail?.type === "salvar") void saveRef.current();
      else if (detail?.type === "dictate" && detail.text) applyVoice(detail.text);
    };
    window.addEventListener("alt-voice-workout", onVoice);
    return () => window.removeEventListener("alt-voice-workout", onVoice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(planToSave: Workout[] = planRef.current) {
    if (!student) return;
    const invalidVideo = planToSave.flatMap((w) => w.exercises).find((e) => (e.video_url ?? "").trim() && !isAllowedYoutubeUrl((e.video_url ?? "").trim()));
    if (invalidVideo) { toast.error("Use um link válido do YouTube (youtube.com ou youtu.be)."); return; }
    setSaving(true);
    const createdIds: string[] = [];
    try {
      const { data: u } = await supabase.auth.getUser();
      const previousIds = (data ?? []).map((w) => w.id);

      // Cada salvamento cria uma nova versão. As fichas e exercícios anteriores
      // permanecem no banco para preservar o histórico de treino do aluno.
      for (const w of planToSave) {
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
            video_url: normalizeYoutubeUrl(e.video_url ?? "") || null,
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

      // Única mensagem de quem monta o treino para o aluno: ao salvar a
      // nova periodização, ele recebe o aviso com o nome de quem montou.
      let messageSent = false;
      if (u.user?.id) {
        const [{ data: profile }, { data: studentRow }] = await Promise.all([
          supabase.from("profiles").select("full_name").eq("id", u.user.id).maybeSingle(),
          supabase.from("students").select("name").eq("id", student).maybeSingle(),
        ]);
        const { error: messageError } = await supabase.from("announcements").insert(
          workoutSavedAnnouncement(student, studentRow?.name ?? "aluno", profile?.full_name ?? "equipe ALT FITNESS", u.user.id),
        );
        messageSent = !messageError;
      }
      toast.success(messageSent
        ? "Nova periodização salva. O aluno recebeu o aviso com seu nome no aplicativo."
        : "Nova versão da ficha salva. O histórico anterior foi preservado.");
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

  saveRef.current = save;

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
    <>
    {/* Fundo visivel em volta da janela; clicar nele fecha e volta ao painel. */}
    <div className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] print:hidden" onMouseDown={() => navigate({ to: "/painel" })} />
    <div className="fixed z-50" style={{ top: windowTop, left: windowLeft, width: "min(1180px, calc(100vw - 16px))", height: `min(88dvh, calc(100dvh - ${windowTop + 8}px))` }} onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}>
    <ModuleWindow
      module="treinos"
      className="h-full w-full shadow-2xl ring-1 ring-black/30 [&_header]:cursor-move [&_header]:select-none [&_header]:touch-none"
      actions={
        student && (
          <>
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer /> Imprimir
            </Button>
            <Button size="sm" variant="accent" onClick={() => void save()} disabled={saving}>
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
            <VoiceAgentButton
              label="Montar treino por voz"
              hint="Ouvindo… fale: “treino A peito”, “supino reto, supino inclinado e crucifixo, quatro séries de dez a doze, bi-set”. Termine com “pode salvar”."
              onFinal={applyVoice}
              className="min-h-9 px-3 py-1"
            />
          </>
        )}
      </ModuleBar>
      {student && showDetails && <div className="max-h-40 overflow-auto px-3 pt-2"><StudentGoalManager studentId={student} /><StudentWorkoutHistoryReview studentId={student} /></div>}
      <datalist id="ex-suggest">
        {SUGGESTIONS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {!student ? (
        <p className="p-8 text-center text-muted-foreground">Selecione um aluno para montar a ficha de treino.</p>
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-1 overflow-hidden p-2 text-sm">
          {plan.length === 0 ? <p className="text-muted-foreground">Nenhum treino. Clique em “Adicionar treino A”.</p> : (
            <>
              <div className="flex flex-wrap items-center gap-1 border-b border-border pb-1">
                <button type="button" onClick={() => setShowDetails(true)} className={`rounded-t border px-3 py-1 text-xs font-bold ${showDetails ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"}`}>Detalhes</button>
                {plan.map((w, i) => <button key={i} type="button" onClick={() => { setShowDetails(false); setActiveWorkoutIndex(i); setSelectedRow(0); setMethodType(null); }} className={`rounded-t border px-3 py-1 text-xs font-bold ${!showDetails && activeWorkoutIndex === i ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent"}`}>
                  Treino {w.letter} ({w.exercises.filter(e => e.exercise.trim()).length})
                </button>)}
              </div>
              {showDetails ? (
                <section className="space-y-2 rounded border border-border bg-card p-3">
                  <h3 className="text-xs font-bold">Detalhes / observações para o aluno</h3>
                  {plan.map((w, i) => <div key={i} className="grid gap-2 md:grid-cols-[180px_1fr]">
                    <Input aria-label={"Nome do treino " + w.letter} className="h-8 text-xs font-semibold" value={w.name} onChange={e => upd(i, { name: e.target.value })} />
                    <Input aria-label={"Observações do treino " + w.letter} className="h-8 text-xs" value={w.notes} onChange={e => upd(i, { notes: e.target.value })} placeholder={"Observações do treino " + w.letter} />
                  </div>)}
                </section>
              ) : plan[activeWorkoutIndex] && (() => {
                const w = plan[activeWorkoutIndex]!;
                const i = activeWorkoutIndex;
                const sel = Math.min(selectedRow, Math.max(0, w.exercises.length - 1));
                const methodCount = methodType === "super-set" ? 4 : methodType === "tri-set" ? 3 : methodType === "bi-set" ? 2 : 1;
                const applyMethod = () => {
                  if (!methodType) return;
                  const next = [...w.exercises];
                  while (next.length < sel + methodCount) next.push(newEx());
                  const group = "alt" + Date.now().toString(36);
                  for (let o = 0; o < methodCount; o++) {
                    const t = next[sel + o]!;
                    next[sel + o] = { ...t, method: methodType === "none" ? setTechniqueValue(t.method ?? "", "", "") : setTechniqueValue(t.method ?? "", methodType, group) };
                  }
                  upd(i, { exercises: next });
                  toast.success(methodType === "none" ? "Método removido." : "Método aplicado aos exercícios selecionados.");
                };
                return <div className="grid min-h-0 gap-2 xl:grid-cols-[minmax(0,1fr)_300px]">
                  <section className="min-w-0 space-y-2">
                    <div className="max-h-[42dvh] overflow-auto rounded border border-border">
                      <table className="w-full border-collapse text-xs">
                        <thead><tr className="bg-muted text-left">
                          <th className="border-b border-border px-2 py-1 w-12">Ordem</th>
                          <th className="border-b border-border px-2 py-1">Exercício</th>
                          <th className="border-b border-border px-2 py-1 w-16">Série</th>
                          <th className="border-b border-border px-2 py-1 w-24">Repetições</th>
                          <th className="border-b border-border px-2 py-1 w-24">Carga(s)</th>
                          <th className="border-b border-border px-2 py-1 w-24">Método</th>
                        </tr></thead>
                        <tbody>
                          {w.exercises.map((e, k) => {
                            const tech = getTechnique(e.method ?? "").type;
                            return <tr key={k} onClick={() => setSelectedRow(k)} className={k === sel ? "bg-primary/15" : "hover:bg-accent/40"}>
                              <td className="border-b border-border px-2 py-0.5 font-bold">{k + 1}</td>
                              <td className="border-b border-border px-1 py-0.5"><input list="ex-suggest" value={e.exercise} onFocus={() => setSelectedRow(k)} onChange={ev => updEx(i, k, { exercise: ev.target.value })} placeholder="Nome do exercício" className="h-7 w-full min-w-44 rounded bg-transparent px-1 font-semibold uppercase outline-none focus:bg-background" /></td>
                              <td className="border-b border-border px-1 py-0.5"><input value={e.sets} onChange={ev => updEx(i, k, { sets: ev.target.value })} className="h-7 w-12 rounded bg-transparent px-1 text-center outline-none focus:bg-background" /></td>
                              <td className="border-b border-border px-1 py-0.5"><input value={e.reps} onChange={ev => updEx(i, k, { reps: ev.target.value })} className="h-7 w-20 rounded bg-transparent px-1 text-center outline-none focus:bg-background" /></td>
                              <td className="border-b border-border px-1 py-0.5"><input value={e.load} onChange={ev => updEx(i, k, { load: ev.target.value })} className="h-7 w-20 rounded bg-transparent px-1 outline-none focus:bg-background" /></td>
                              <td className="border-b border-border px-2 py-0.5 font-bold text-[#a16207]">{tech ? tech.replace("-set", "-set").toUpperCase() : ""}</td>
                            </tr>;
                          })}
                          {!w.exercises.length && <tr><td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">Nenhum exercício. Clique no + ou escolha na biblioteca ao lado.</td></tr>}
                        </tbody>
                      </table>
                    </div>

                    {methodType !== null && <section className="rounded border-2 border-primary/50 bg-card p-2">
                      <p className="mb-1 text-xs font-black">Método — escolha e confira os exercícios</p>
                      <div className="mb-2 flex flex-wrap gap-3 text-xs font-bold">
                        {[["none", "Único"], ["bi-set", "Bi-set"], ["tri-set", "Tri-set"], ["super-set", "Super-set"], ["drop-set", "Drop-set"], ["cluster-set", "Cluster-set"]].map(([value, label]) => (
                          <label key={value} className="flex cursor-pointer items-center gap-1">
                            <input type="radio" name="metodo" checked={methodType === value} onChange={() => setMethodType(value)} /> {label}
                          </label>
                        ))}
                      </div>
                      <p className="mb-2 rounded bg-muted px-2 py-1 text-[11px] font-semibold">
                        {methodType === "drop-set" ? "Drop-set: carga pesada, diminui a carga sem descanso (umas 3 reduções) — isso fecha 1 série; descansa e faz de novo."
                        : methodType === "cluster-set" ? "Cluster-set: mesma carga pesada, umas 5 repetições, descanso curtinho e de novo, sem mudar a carga."
                        : methodType === "super-set" ? "Super-set: 4 exercícios juntos, um atrás do outro sem descanso; descansa só depois do 4º."
                        : methodType === "tri-set" ? "Tri-set: 3 exercícios juntos, um atrás do outro sem descanso; descansa só depois do 3º."
                        : methodType === "bi-set" ? "Bi-set: 2 exercícios juntos, um atrás do outro sem descanso; descansa só depois do 2º."
                        : "Único: 1 exercício só, sem combinação."}
                      </p>
                      <div className="space-y-1">
                        {Array.from({ length: methodCount }, (_, o) => {
                          const k = sel + o;
                          const e = w.exercises[k] ?? newEx();
                          return <div key={o} className="grid grid-cols-[28px_1fr_56px_84px_84px] items-center gap-1 text-xs">
                            <span className="font-black">{o + 1}º</span>
                            <input list="ex-suggest" value={e.exercise} placeholder={"Exercício " + (o + 1)} onChange={ev => { const next = [...w.exercises]; while (next.length <= k) next.push(newEx()); next[k] = { ...next[k]!, exercise: ev.target.value }; upd(i, { exercises: next }); }} className="h-8 min-w-0 rounded border border-border bg-background px-2 font-semibold uppercase" />
                            <input value={e.sets} aria-label="Séries" onChange={ev => { const next = [...w.exercises]; while (next.length <= k) next.push(newEx()); next[k] = { ...next[k]!, sets: ev.target.value }; upd(i, { exercises: next }); }} className="h-8 rounded border border-border bg-background px-1 text-center" />
                            <input value={e.reps} aria-label="Repetições" onChange={ev => { const next = [...w.exercises]; while (next.length <= k) next.push(newEx()); next[k] = { ...next[k]!, reps: ev.target.value }; upd(i, { exercises: next }); }} className="h-8 rounded border border-border bg-background px-1 text-center" />
                            <input value={e.load} aria-label="Carga" placeholder="Carga" onChange={ev => { const next = [...w.exercises]; while (next.length <= k) next.push(newEx()); next[k] = { ...next[k]!, load: ev.target.value }; upd(i, { exercises: next }); }} className="h-8 rounded border border-border bg-background px-1" />
                          </div>;
                        })}
                      </div>
                      <div className="mt-2 flex flex-wrap justify-end gap-2">
                        {getTechnique(w.exercises[sel]?.method ?? "").type && <>
                          <Button size="sm" variant="outline" className="text-destructive" onClick={() => {
                            const g = getTechnique(w.exercises[sel]!.method ?? "").group;
                            if (!window.confirm("Tirar o método destes exercícios? Os exercícios ficam na ficha, só sai a combinação.")) return;
                            upd(i, { exercises: w.exercises.map(e => getTechnique(e.method ?? "").group === g ? { ...e, method: setTechniqueValue(e.method ?? "", "", "") } : e) });
                            setMethodType(null); toast.success("Método apagado. Exercícios mantidos.");
                          }}>Apagar método</Button>
                          <Button size="sm" variant="outline" className="text-destructive" onClick={() => {
                            const g = getTechnique(w.exercises[sel]!.method ?? "").group;
                            const names = w.exercises.filter(e => getTechnique(e.method ?? "").group === g).map(e => e.exercise || "(sem nome)").join(", ");
                            if (!window.confirm(`Apagar os exercícios deste método (${names})?`)) return;
                            upd(i, { exercises: w.exercises.filter(e => getTechnique(e.method ?? "").group !== g) });
                            setSelectedRow(0); setMethodType(null); toast.success("Exercícios do método apagados.");
                          }}>Apagar exercícios do método</Button>
                        </>}
                        <Button size="sm" variant="accent" onClick={applyMethod}>✓ Incluir método</Button>
                        <Button size="sm" variant="outline" onClick={() => setMethodType(null)}>Fechar</Button>
                      </div>
                    </section>}

                    {w.exercises[sel] && <div className="grid gap-1 rounded border border-border bg-card p-2 text-xs md:grid-cols-3">
                      <label>Descanso<input value={w.exercises[sel]!.rest} onChange={ev => updEx(i, sel, { rest: ev.target.value })} className="mt-0.5 h-8 w-full rounded border border-border bg-background px-2" /></label>
                      <label>Observação do exercício<input value={getTechnique(w.exercises[sel]!.method ?? "").text} onChange={ev => { const parsed = getTechnique(w.exercises[sel]!.method ?? ""); const marker = parsed.type ? `[[ALT_TECHNIQUE:${parsed.type}:${parsed.group}]]` : ""; updEx(i, sel, { method: [marker, ev.target.value].filter(Boolean).join(" | ") }); }} className="mt-0.5 h-8 w-full rounded border border-border bg-background px-2" placeholder="Opcional" /></label>
                      <label>Vídeo do YouTube
                        <span className="mt-0.5 flex gap-1">
                          <input value={w.exercises[sel]!.video_url ?? ""} onChange={ev => updEx(i, sel, { video_url: ev.target.value })} className="h-8 min-w-0 flex-1 rounded border border-border bg-background px-2" placeholder="Cole o link ou busque →" />
                          <Button type="button" size="sm" variant="accent" disabled={ytBusy || !w.exercises[sel]!.exercise.trim()} onClick={async () => { setYtBusy(true); try { setYtResults(await searchVideos({ data: { query: w.exercises[sel]!.exercise } })); } catch (e) { toast.error(errMsg(e)); } finally { setYtBusy(false); } }}>{ytBusy ? "Buscando..." : "Buscar vídeo"}</Button>
                        </span>
                      </label>
                    </div>}

                    {ytResults.length > 0 && <div className="grid grid-cols-2 gap-1 rounded border border-border bg-card p-1 md:grid-cols-4">
                      {ytResults.map(v => <button key={v.id} type="button" className="text-left hover:opacity-80" onClick={() => { updEx(i, sel, { video_url: "https://www.youtube.com/watch?v=" + v.id }); setYtResults([]); toast.success("Vídeo escolhido para este exercício. Salve a ficha para guardar."); }}>
                        <img src={v.thumb} alt={v.title} className="aspect-video w-full rounded object-cover" />
                        <span className="mt-0.5 line-clamp-2 block text-[10px] font-semibold leading-tight">{v.title}</span>
                        <span className="block text-[10px] text-muted-foreground">{v.channel}</span>
                      </button>)}
                    </div>}
                    <div className="flex flex-wrap items-center gap-1">
                      <Button size="sm" variant="outline" onClick={() => { const next = [...w.exercises, newEx()]; upd(i, { exercises: next }); setSelectedRow(next.length - 1); }}><Plus /> Exercício</Button>
                      <Button size="sm" variant="accent" onClick={() => setMethodType(getTechnique(w.exercises[sel]?.method ?? "").type || "bi-set")}>Método</Button>
                      <Button size="sm" variant="outline" disabled={sel === 0} onClick={() => { const next = [...w.exercises]; [next[sel - 1], next[sel]] = [next[sel]!, next[sel - 1]!]; upd(i, { exercises: next }); setSelectedRow(sel - 1); }}><ArrowUp size={15} /></Button>
                      <Button size="sm" variant="outline" disabled={sel >= w.exercises.length - 1} onClick={() => { const next = [...w.exercises]; [next[sel + 1], next[sel]] = [next[sel]!, next[sel + 1]!]; upd(i, { exercises: next }); setSelectedRow(sel + 1); }}><ArrowDown size={15} /></Button>
                      <Button size="sm" variant="ghost" className="text-destructive" disabled={!w.exercises.length} onClick={() => { if (!window.confirm(`Apagar o exercício ${sel + 1} (${w.exercises[sel]?.exercise || "sem nome"})?`)) return; upd(i, { exercises: w.exercises.filter((_, j) => j !== sel) }); setSelectedRow(Math.max(0, sel - 1)); }}><X /> Apagar</Button>
                      <Button size="sm" variant="outline" onClick={() => window.print()}><Printer /> Impressão da Ficha</Button>
                      <Button size="sm" variant="ghost" className="ml-auto text-destructive" onClick={() => { const next = plan.filter((_, j) => j !== i); setPlan(next); setActiveWorkoutIndex(Math.max(0, Math.min(i, next.length - 1))); }}><Trash2 /> Remover treino {w.letter}</Button>
                    </div>
                  </section>
                  <aside className="min-w-0 space-y-2">
                    {w.exercises[sel]?.exercise.trim() && <div className="rounded border border-border bg-card p-1 [&_img]:mx-auto [&_img]:max-h-28 [&_img]:object-contain"><p className="mb-0.5 truncate text-[10px] font-bold uppercase text-muted-foreground">Ilustração · {w.exercises[sel]!.exercise}</p><ExerciseIllustration exercise={w.exercises[sel]!.exercise} videoUrl={w.exercises[sel]!.video_url ?? null} compact /></div>}
                    <ExerciseLibraryPicker onSelect={name => { const next = [...w.exercises, { ...newEx(), exercise: name }]; upd(i, { exercises: next }); setSelectedRow(next.length - 1); }} />
                  </aside>
                </div>;
              })()}
            </>
          )}
        </div>
      )}
    </ModuleWindow>
    </div>
    </>
  );
}

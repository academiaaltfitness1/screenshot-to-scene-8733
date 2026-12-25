import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowDown, ArrowLeft, ArrowUp, BadgeCheck, Bell, CalendarClock, ChevronDown, ChevronRight, ClipboardList, Dumbbell, Home, LayoutGrid,
  Loader2, LogOut, MessageCircle, Music, Ruler, Save, Search,
  Trash2, Unlock, UserRound, Users,
} from "lucide-react";
import { supabase } from "@/lib/supabase-app";
import { staffSignIn } from "@/lib/staff.functions";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { todayISO } from "@/lib/access";
import { errMsg } from "@/lib/format";
import {
  altMessageBody, canForwardWorkoutChangeRequest, canSeeWorkoutChangeRequest, parseAltMessage, parseStudentThread, parseWorkoutReply, parseVoiceWorkoutBatch, parseWorkoutChangeNote, stripWorkoutMarkers, workoutReplyBody,
  withWorkoutValidity, workoutChangeNote, workoutSavedAnnouncement, workoutValidity, type VoiceExercise,
} from "@/lib/professor";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { PartnerCheckins } from "@/components/app/PartnerCheckins";
import { ExerciseIllustration } from "@/components/aluno/StudentWorkoutExecution";
import { TECHNIQUE_COUNT, TECHNIQUE_DESCRIPTIONS, parseTechnique, withTechnique } from "@/lib/technique";
import { GymMusicRemote } from "@/components/app/GymMusic";
import { GymMessages } from "@/components/app/GymMessages";
import { activateAppSession, rememberAppSession, signOutApp } from "@/lib/app-session";
import { queryWithTimeout } from "@/lib/query-timeout";
import { registerAppServiceWorker } from "@/lib/service-worker";
import { BODYMOVE_SKINFOLDS, ageFromBirthDate, bodyComposition, bodyFatParameter, bodyMoveMarker, idealWeightRange, parseBodyMoveNote, parseNeckCm, parsePollockNote, pollock7, pollockFromMedians, skinfoldMedians, waistHipLabel, waistHipRatio, type PollockSex, type SkinfoldMeasures } from "@/lib/pollock";
import { AssessmentVoiceButton, BodyCompositionPanel, BodyMoveFields, handleAssessmentEnter } from "@/components/app/BodyMoveFields";
import { bmi, bmiLabel } from "@/lib/bmi";
import {
  WORKOUT_TEMPLATE_LOG_TITLE, cloneWorkoutTemplatePlan, newWorkoutTemplateId,
  parseWorkoutTemplateOp, reconstructWorkoutTemplates, workoutTemplateOpBody,
  workoutTemplateSummary, type WorkoutTemplate,
} from "@/lib/workout-templates";

const shark = sharkAsset.url;

export const Route = createFileRoute("/professor")({
  ssr: false,
  head: () => ({
    links: [{ rel: "manifest", href: "/manifest-professor-v2.webmanifest" }],
    meta: [
      { title: "ALT PROFESSOR — Academia ALT FITNESS" },
      { name: "description", content: "Aplicativo do professor ALT FITNESS: alunos, treino, aulas e presença." },
    ],
  }),
  component: ProfessorApp,
});

// Colunas seguras do aluno: NUNCA whatsapp, e-mail, CPF, endereço ou senha.
// O professor não vê contato pessoal de aluno (pedido do administrador).
const STUDENT_COLS = "id,name,matricula,status,photo_url,medical_notes,notes,birth_date,gender,created_at";

interface Student {
  id: string; name: string; matricula: number; status: string;
  photo_url: string | null; medical_notes: string | null; notes: string | null;
  birth_date: string | null; gender: string | null; created_at: string;
}
interface Ex { exercise: string; sets: string; reps: string; load: string; rest: string; notes: string }
interface WorkoutDraft { letter: string; name: string; notes: string; validUntil: string; exercises: Ex[] }

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const daysAgo = (iso: string | null | undefined) =>
  iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : 9999;

function ProfessorApp() {
  useEffect(() => { registerAppServiceWorker("professor"); }, []);
  const [me, setMe] = useState<{ id: string; name: string; cargo: string; isAdmin: boolean } | null>(null);
  const [checking, setChecking] = useState(true);
  const [checkError, setCheckError] = useState(false);

  async function loadMe() {
    setChecking(true);
    setCheckError(false);
    try {
      const { data } = await supabase.auth.getUser();
      const user = data.user;
      if (!user || user.app_metadata?.["kind"] === "student") { setMe(null); return; }
      // Prazo nas consultas da abertura: sem ele, rede lenta prendia o
      // professor no giro eterno, sem erro e sem saída.
      const [profile, roles] = await Promise.all([
        queryWithTimeout((signal) =>
          supabase.from("profiles").select("full_name,cargo,active").eq("id", user.id).abortSignal(signal).maybeSingle(),
        ),
        queryWithTimeout((signal) =>
          supabase.from("user_roles").select("role").eq("user_id", user.id).abortSignal(signal),
        ),
      ]);
      const roleList = (roles ?? []).map((r) => r.role);
      if (!profile || profile.active !== true || (!roleList.includes("admin") && !roleList.includes("staff"))) {
        setMe(null); return;
      }
      setMe({
        id: user.id,
        name: profile.full_name || "Professor",
        cargo: profile.cargo ?? "",
        isAdmin: roleList.includes("admin"),
      });
    } catch {
      // Falha de rede não é "sem acesso": mostra erro com saída.
      setCheckError(true);
    } finally {
      setChecking(false);
    }
  }
  // Sessão própria do ALT Professor: abrir aqui não derruba o ALT Aluno
  // nem o ALT principal neste aparelho, e vice-versa.
  useEffect(() => { void activateAppSession("professor").then(() => loadMe()); }, []);

  if (checking) return (
    <main className="flex min-h-screen items-center justify-center bg-[#080808] text-white">
      <Loader2 className="animate-spin text-[#facc15]" size={36} />
    </main>
  );
  if (checkError && !me) return (
    <main className="flex min-h-screen items-center justify-center bg-[#080808] px-6 text-center text-white">
      <div>
        <img src={shark} alt="Mascote ALT FITNESS" className="mx-auto h-24 w-24 object-contain" />
        <p className="mt-3 font-bold text-zinc-300">Não foi possível conferir seu acesso. O servidor da academia não respondeu. Tente novamente em alguns minutos.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button onClick={() => void loadMe()} className="rounded-lg bg-[#facc15] px-4 py-2 font-black text-black">Tentar novamente</button>
          <button onClick={() => setCheckError(false)} className="rounded-lg border border-white/30 px-4 py-2 font-black text-white">Entrar com nome e senha</button>
        </div>
      </div>
    </main>
  );
  if (!me) return <ProfessorLogin onSignedIn={() => void loadMe()} />;
  return <ProfessorHome me={me} onLogout={async () => { await signOutApp("professor"); setMe(null); }} />;
}

function ProfessorLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const signInFn = useServerFn(staffSignIn);
  const [selected, setSelected] = useState<{ id: string; full_name: string; cargo: string } | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: team = [], isLoading: teamLoading, isError: teamError, refetch: refetchTeam } = useQuery({
    queryKey: ["professor-login-team"],
    retry: 1,
    queryFn: async () => {
      const data = await queryWithTimeout((signal) => supabase.rpc("login_staff_list").abortSignal(signal));
      return (data ?? []).filter((t) => /professor|instrutor|admin/i.test(t.cargo ?? ""));
    },
  });

  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      const r = await signInFn({ data: { userId: selected.id, password } });
      if (!r.ok) throw new Error(r.error);
      const { error } = await supabase.auth.setSession({ access_token: r.access_token, refresh_token: r.refresh_token });
      if (error) throw error;
      await rememberAppSession("professor");
      onSignedIn();
    } catch (err) {
      toast.error(errMsg(err).includes("Invalid login") ? "Senha incorreta." : errMsg(err));
    } finally { setBusy(false); }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-[#080808] px-4 py-6 text-white">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <div className="text-center">
          <img src={shark} alt="Mascote ALT FITNESS" className="mx-auto h-44 w-44 object-contain" />
          <h1 className="mt-1 text-4xl font-black tracking-wide">ALT <span className="text-[#facc15]">PROFESSOR</span></h1>
          <p className="mt-1 text-sm text-zinc-400">Escolha seu nome e digite sua senha de 6 dígitos.</p>
        </div>
        {!selected ? (
          <div className="mt-6 grid gap-2.5">
            {team.map((t) => (
              <button key={t.id} onClick={() => { setSelected(t); setPassword(""); }}
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#151515] p-4 text-left active:border-[#facc15]/60">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#facc15]/15 text-lg font-black text-[#facc15]">
                  {t.full_name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-lg font-black leading-tight">{t.full_name}</span>
                  <span className="block text-xs capitalize text-zinc-400">{t.cargo}</span>
                </span>
                <UserRound className="ml-auto shrink-0 text-[#facc15]" />
              </button>
            ))}
            {team.length === 0 && teamError && (
              <div className="space-y-3 text-center">
                <p className="text-sm text-zinc-400">Não foi possível carregar os professores. O servidor da academia não respondeu. Tente novamente em alguns minutos.</p>
                <button onClick={() => void refetchTeam()} className="rounded-lg bg-[#facc15] px-4 py-2 font-black text-black">Tentar novamente</button>
              </div>
            )}
            {team.length === 0 && !teamError && teamLoading && <p className="text-center text-sm text-zinc-400">Carregando professores…</p>}
            {team.length === 0 && !teamError && !teamLoading && (
              <div className="space-y-3 text-center">
                <p className="text-sm text-zinc-400">Nenhum professor apareceu. Tente de novo.</p>
                <button onClick={() => void refetchTeam()} className="rounded-lg bg-[#facc15] px-4 py-2 font-black text-black">Tentar novamente</button>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={login} className="mt-6 space-y-3 rounded-xl border border-white/10 bg-[#151515] p-4">
            <p className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#facc15]/15 text-lg font-black text-[#facc15]">
                {selected.full_name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-black leading-tight">{selected.full_name}</span>
                <span className="block text-xs capitalize text-zinc-400">{selected.cargo}</span>
              </span>
              <button type="button" aria-label="Voltar aos nomes" className="flex shrink-0 items-center gap-1 rounded-lg border border-white/15 px-2 py-1.5 text-sm font-bold text-[#facc15]" onClick={() => setSelected(null)}><ArrowLeft size={16} /> Voltar</button>
            </p>
            <input type="password" inputMode="numeric" autoFocus required maxLength={6} value={password}
              onChange={(e) => setPassword(e.target.value.replace(/\D/g, ""))}
              placeholder="Senha de 6 dígitos"
              className="w-full rounded-lg border border-white/15 bg-black p-4 text-center text-2xl tracking-[0.4em]" />
            <button disabled={busy || password.length < 6}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-4 font-black text-black disabled:opacity-50">
              {busy && <Loader2 className="animate-spin" size={18} />} Entrar
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

type Tab = "hoje" | "alunos" | "treino" | "aulas" | "mais";

function ProfessorHome({ me, onLogout }: { me: { id: string; name: string; cargo: string; isAdmin: boolean }; onLogout: () => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("hoje");
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [onlyMine, setOnlyMine] = useState(true);
  const [search, setSearch] = useState("");
  // Recados já vistos neste aparelho: o selinho da casinha só conta
  // recado NOVO e pedido de troca pendente de verdade — aviso de
  // trabalho (treino vencendo, aniversário) não entra no selinho.
  const [seenRecados, setSeenRecados] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`alt-professor-recados-vistos-${me.id}`) ?? "[]"); }
    catch { return []; }
  });
  // Pedidos de troca já lidos neste aparelho (assinatura = pedido +
  // último comentário do aluno): pedido lido ou já respondido não
  // continua contando no selinho vermelho. O pedido continua em
  // Pedidos até montar o treino — só o número some.
  const [seenChangeRequests, setSeenChangeRequests] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`alt-professor-pedidos-vistos-${me.id}`) ?? "[]"); }
    catch { return []; }
  });
  const today = todayISO();

  const { data: students = [] } = useQuery({
    queryKey: ["professor-students"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select(STUDENT_COLS)
        .eq("status", "ativo").order("name").limit(1000);
      if (error) throw error;
      return (data ?? []) as Student[];
    },
    refetchInterval: 60000,
  });
  // Origem para copiar treino: aluno INATIVO também entra — a ficha que
  // já foi montada para ele continua aproveitável para outro aluno.
  // As outras listas do professor seguem só com alunos ativos.
  const { data: copySourceStudents = [] } = useQuery({
    queryKey: ["professor-copy-source-students"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students")
        .select("id,name,matricula,status")
        .in("status", ["ativo", "inativo"]).order("name").limit(1000);
      if (error) throw error;
      return (data ?? []) as Student[];
    },
    refetchInterval: 60000,
  });
  const { data: myStudentIds = [] } = useQuery({
    queryKey: ["professor-my-students", me.id],
    queryFn: async () => {
      const [workouts, classes] = await Promise.all([
        supabase.from("workouts").select("student_id").eq("created_by", me.id).eq("active", true),
        supabase.from("classes").select("id").eq("instructor_id", me.id),
      ]);
      const ids = new Set<string>((workouts.data ?? []).map((w) => w.student_id));
      const classIds = (classes.data ?? []).map((c) => c.id);
      if (classIds.length) {
        const { data } = await supabase.from("class_students").select("student_id").in("class_id", classIds);
        (data ?? []).forEach((r) => ids.add(r.student_id));
      }
      return [...ids];
    },
  });
  const { data: classes = [] } = useQuery({
    queryKey: ["professor-classes", me.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("classes")
        .select("id,name,modality,weekdays,start_time,end_time,capacity,active,instructor_id,class_students(student_id)")
        .eq("active", true).order("start_time");
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: attendance = [] } = useQuery({
    queryKey: ["professor-attendance"],
    queryFn: async () => {
      const since = new Date(Date.now() - 45 * 86400000).toISOString();
      const { data, error } = await supabase.from("attendance")
        .select("id,student_id,occurred_at,direction,allowed,source,reason")
        .gte("occurred_at", since).order("occurred_at", { ascending: false }).limit(2000);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 60000,
  });
  const { data: workoutsMeta = [] } = useQuery({
    queryKey: ["professor-workouts-meta"],
    queryFn: async () => {
      const { data, error } = await supabase.from("workouts")
        .select("id,student_id,letter,name,notes,created_at,created_by").eq("active", true);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: assessmentsMeta = [] } = useQuery({
    queryKey: ["professor-assessments-meta"],
    queryFn: async () => {
      const { data, error } = await supabase.from("assessments")
        .select("student_id,assessed_at").order("assessed_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: recados = [] } = useQuery({
    queryKey: ["professor-recados", me.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("announcements")
        .select("id,title,body,created_at,ends_at").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? [])
        .map((a) => ({ ...a, parsed: parseAltMessage(a.body) }))
        .filter((a) => !a.ends_at && a.parsed.target.kind === "professor" && a.parsed.target.professorId === me.id);
    },
    refetchInterval: 60000,
  });

  const { data: changeRequests = [] } = useQuery({
    queryKey: ["professor-change-requests"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("student_workout_review_requests")
        .select("id,student_id,note,created_at,students(name,matricula,photo_url)")
        .eq("status", "pendente").order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 30000,
  });
  // Pedido chega para o professor escolhido montar. Só o administrador vê
  // todos (inclusive sem professor escolhido) e pode encaminhar para o
  // professor do horário; professor comum não repassa para outro.
  const myChangeRequests = changeRequests.filter((r: any) =>
    canSeeWorkoutChangeRequest(me, parseWorkoutChangeNote(r.note).professorId));

  // Respostas já enviadas e comentários do aluno, para saber quais
  // pedidos já foram respondidos (não contam mais no selinho).
  const changeRequestIds = myChangeRequests.map((r: any) => r.id).join(",");
  const { data: changeThread = { replies: [] as any[], goals: [] as any[] } } = useQuery({
    queryKey: ["professor-change-answered", changeRequestIds],
    enabled: myChangeRequests.length > 0,
    queryFn: async () => {
      const studentIds = [...new Set(myChangeRequests.map((r: any) => r.student_id))];
      const [replies, goals] = await Promise.all([
        supabase.from("announcements").select("body,created_at")
          .like("body", "%ALT_RESPOSTA_TROCA:%")
          .order("created_at", { ascending: false }).limit(100),
        supabase.from("student_goals").select("student_id,note").in("student_id", studentIds),
      ]);
      return { replies: replies.data ?? [], goals: goals.data ?? [] };
    },
    refetchInterval: 30000,
  });
  const changeRequestState = myChangeRequests.map((r: any) => {
    const requestText = parseWorkoutChangeNote(r.note).text;
    const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
    const goal = changeThread.goals.find((g: any) => g.student_id === r.student_id);
    const comments = parseStudentThread(goal?.note).messages
      .filter((m: any) => norm(m.text) && norm(m.text) !== norm(requestText ?? ""));
    const lastCommentAt = comments.length ? comments[comments.length - 1].at : "";
    const replies = changeThread.replies.filter((a: any) => parseWorkoutReply(a.body).requestId === r.id);
    const lastReplyAt = replies.length ? replies[0].created_at : "";
    const answered = !!lastReplyAt && (!lastCommentAt || lastReplyAt >= lastCommentAt);
    return { id: r.id, signature: `${r.id}:${lastCommentAt}`, answered };
  });
  const unreadChangeRequests = changeRequestState
    .filter((r) => !r.answered && !seenChangeRequests.includes(r.signature)).length;
  function markChangeRequestsSeen() {
    const signatures = changeRequestState.map((r) => r.signature);
    if (!signatures.some((sig) => !seenChangeRequests.includes(sig))) return;
    const next = [...new Set([...seenChangeRequests, ...signatures])].slice(-200);
    setSeenChangeRequests(next);
    try { localStorage.setItem(`alt-professor-pedidos-vistos-${me.id}`, JSON.stringify(next)); } catch { /* segue */ }
  }
  const newRecados = recados.filter((r: any) => !seenRecados.includes(r.id));
  const hojeBadge = unreadChangeRequests + newRecados.length;
  // Abrir a tela Hoje mostra os recados: eles deixam de ser novos e o
  // selinho some. Pedido de troca lido ou respondido também sai do
  // selinho, mas continua em Pedidos até montar o treino.
  useEffect(() => {
    if (tab !== "hoje" || newRecados.length === 0) return;
    const next = [...new Set([...seenRecados, ...recados.map((r: any) => r.id)])].slice(-200);
    setSeenRecados(next);
    try { localStorage.setItem(`alt-professor-recados-vistos-${me.id}`, JSON.stringify(next)); } catch { /* segue */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, recados.length]);

  const myClasses = classes.filter((c) => c.instructor_id === me.id);
  const visibleStudents = useMemo(() => {
    const base = onlyMine && myStudentIds.length ? students.filter((s) => myStudentIds.includes(s.id)) : students;
    const t = search.trim().toLowerCase();
    if (!t) return base;
    return base.filter((s) => s.name.toLowerCase().includes(t) || String(s.matricula).includes(t));
  }, [students, myStudentIds, onlyMine, search]);

  // Quem está na academia AGORA: última passagem de hoje foi entrada,
  // há no máximo 3 horas (sem saída registrada depois).
  const nowStudents = useMemo(() => {
    const latest = new Map<string, any>();
    for (const a of attendance) {
      if (!a.student_id || !a.allowed || a.occurred_at.slice(0, 10) !== today) continue;
      if (!latest.has(a.student_id)) latest.set(a.student_id, a);
    }
    return [...latest.values()]
      .filter((a) => a.direction !== "saida" && Date.now() - new Date(a.occurred_at).getTime() <= 3 * 3600000)
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .map((a) => ({ student: students.find((st) => st.id === a.student_id), enteredAt: a.occurred_at }))
      .filter((x) => x.student) as { student: Student; enteredAt: string }[];
  }, [attendance, students, today]);
  const weekday = WEEKDAYS[new Date().getDay()];
  const todayClasses = myClasses.filter((c) => (c.weekdays ?? "").split(/[,\s]+/).some((d) => d.startsWith(weekday)));

  const avisos = useMemo(() => {
    const list: { student: Student; text: string }[] = [];
    const scope = onlyMine && myStudentIds.length ? students.filter((s) => myStudentIds.includes(s.id)) : students;
    for (const s of scope) {
      const w = workoutsMeta.filter((x) => x.student_id === s.id);
      const validity = w.map((x) => workoutValidity(x.notes)).filter(Boolean).sort()[0];
      if (validity && daysAgo(validity) >= -7) list.push({ student: s, text: `Treino vencendo em ${fmtDate(validity)}` });
      else if (w.length && Math.min(...w.map((x) => daysAgo(x.created_at))) > 60) list.push({ student: s, text: "Ficha de treino com mais de 60 dias" });
      const lastAssessment = assessmentsMeta.find((a) => a.student_id === s.id)?.assessed_at;
      if (lastAssessment && daysAgo(lastAssessment) > 90) list.push({ student: s, text: `Avaliação vencida (última em ${fmtDate(lastAssessment)})` });
      if (s.birth_date && s.birth_date.slice(5) === today.slice(5)) list.push({ student: s, text: "Aniversariante de hoje 🎂" });
    }
    return list.slice(0, 40);
  }, [students, myStudentIds, onlyMine, workoutsMeta, assessmentsMeta, today]);

  const tabs = [
    { id: "hoje" as const, label: "Hoje", icon: Home },
    { id: "alunos" as const, label: "Alunos", icon: Users },
    { id: "treino" as const, label: "Treino", icon: Dumbbell },
    { id: "aulas" as const, label: "Aulas", icon: CalendarClock },
    { id: "mais" as const, label: "Mais", icon: LayoutGrid },
  ];

  function openStudent(s: Student, goTab: Tab = "alunos") {
    setSelectedStudent(s);
    setTab(goTab);
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-[#080808] text-white">
      {/* Mensagens da academia sempre montadas (ocultas): entrou com a
          conta de professor ou administrador, a programação já vale e
          dispara sozinha na recepção, sem abrir painel nenhum. No celular
          nunca vira alto-falante. */}
      <div className="hidden" aria-hidden="true">
        <GymMessages />
      </div>
      <header className="shrink-0 bg-[#111] px-3 py-2">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          {tab !== "hoje" && (
            <button aria-label="Voltar para a tela Hoje"
              onClick={() => { setSelectedStudent(null); setTab("hoje"); }}
              className="flex shrink-0 items-center gap-1 rounded-lg border border-white/15 px-2.5 py-2 text-sm font-bold text-[#facc15]">
              <ArrowLeft size={18} /> Voltar
            </button>
          )}
          <img src={shark} alt="Mascote ALT FITNESS" className="h-9 w-9 object-contain" />
          <div className="min-w-0">
            <p className="truncate text-base font-black leading-tight">{me.name}</p>
            <p className="text-xs text-zinc-400">ALT PROFESSOR · {me.cargo || "Professor"}</p>
          </div>
          <button onClick={() => setConfirmLogout(true)} className="ml-auto flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-sm font-bold">
            <LogOut size={16} /> Sair
          </button>
        </div>
      </header>

      <div className={"mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-2 px-3 py-2 " + (tab === "hoje" ? "overflow-hidden" : "overflow-y-auto")}>
        {tab === "hoje" && (
          <HojeTab
            me={me} todayClasses={todayClasses} classes={classes}
            nowStudents={nowStudents} changeRequests={myChangeRequests}
            unreadChangeRequests={unreadChangeRequests} onOpenPedidos={markChangeRequestsSeen}
            avisos={avisos} recados={recados} onOpenStudent={openStudent}
            onGoAulas={() => setTab("aulas")}
          />
        )}
        {tab === "alunos" && (
          <AlunosTab
            me={me} students={visibleStudents} allCount={students.length} myCount={myStudentIds.length}
            onlyMine={onlyMine} setOnlyMine={setOnlyMine} search={search} setSearch={setSearch}
            selected={selectedStudent} onSelect={setSelectedStudent}
            onGoTreino={(s) => openStudent(s, "treino")}
          />
        )}
        {tab === "treino" && (
          <TreinoTab me={me} students={visibleStudents} copyStudents={copySourceStudents} selected={selectedStudent} onSelect={setSelectedStudent} />
        )}
        {tab === "aulas" && (
          <AulasTab me={me} myClasses={myClasses} allClasses={classes} students={students} attendance={attendance} />
        )}
        {tab === "mais" && (
          <MaisTab me={me} students={visibleStudents} selected={selectedStudent} onSelect={setSelectedStudent}
            avisos={avisos} recados={recados} />
        )}
      </div>

      <nav className="shrink-0 border-t border-white/10 bg-[#111]">
        <div className="mx-auto grid max-w-3xl grid-cols-5">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)}
              className={"relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-bold " + (tab === id ? "text-[#facc15]" : "text-zinc-400")}>
              <Icon size={21} />{label}
              {id === "hoje" && hojeBadge > 0 && (
                <span className="absolute right-3 top-1 rounded-full bg-red-500 px-1.5 text-[10px] font-black text-white">{hojeBadge}</span>
              )}
            </button>
          ))}
        </div>
      </nav>
      {confirmLogout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-xs rounded-2xl border border-white/15 bg-[#151515] p-4 text-center">
            <p className="text-base font-black">Deseja sair mesmo?</p>
            <p className="mt-1 text-sm text-zinc-400">Você vai precisar entrar de novo com sua senha.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button onClick={() => setConfirmLogout(false)}
                className="rounded-xl border border-white/20 p-2.5 font-black">Cancelar</button>
              <button onClick={() => { setConfirmLogout(false); onLogout(); }}
                className="rounded-xl bg-red-500 p-2.5 font-black text-white">Sair</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function Card({ title, icon: Icon, children }: { title: string; icon: any; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-white/10 bg-[#151515] p-3">
      <h2 className="mb-2 flex items-center gap-2 text-base font-extrabold"><Icon className="text-[#facc15]" size={18} /> {title}</h2>
      {children}
    </section>
  );
}

function StudentRow({ s, hint, onClick }: { s: Student; hint?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-2.5 rounded-lg bg-black p-2.5 text-left">
      {s.photo_url
        ? <img src={s.photo_url} alt="" className="h-9 w-9 rounded-full object-cover" />
        : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-700 font-black">{s.name.slice(0, 1)}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold">{s.name}</span>
        <span className="block text-xs text-zinc-400">Matrícula {s.matricula}{hint ? ` · ${hint}` : ""}</span>
      </span>
    </button>
  );
}

async function sendAltMessage(target: Parameters<typeof altMessageBody>[0], title: string, text: string, createdBy: string) {
  const { error } = await supabase.from("announcements").insert({
    title, body: altMessageBody(target, text), created_by: createdBy,
  });
  if (error) throw error;
}

function ChangeRequestConversation({ me, request, studentName, requestText }: any) {
  const qc = useQueryClient();
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [open, setOpen] = useState(false);
  const { data: goal } = useQuery({
    queryKey: ["professor-student-thread", request.student_id],
    queryFn: async () => {
      const { data, error } = await supabase.from("student_goals")
        .select("note").eq("student_id", request.student_id).maybeSingle();
      if (error) throw error;
      return data;
    },
    refetchInterval: 15000,
  });
  // Respostas já enviadas neste pedido: quem já respondeu não vê a mesma
  // conversa aberta de novo — fica só o selo "Respondido" e o que falta
  // é montar o treino (responder não encerra o pedido).
  const { data: replies = [] } = useQuery({
    queryKey: ["professor-change-replies", request.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("announcements")
        .select("id,title,body,created_at")
        .like("body", `%ALT_RESPOSTA_TROCA:${request.id}%`)
        .order("created_at", { ascending: true }).limit(30);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ id: r.id, at: r.created_at, text: parseWorkoutReply(r.body).text }));
    },
    refetchInterval: 15000,
  });
  const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
  const seen = new Set<string>();
  // Sem repetir: comentário igual ao texto do pedido (ou repetido) sai.
  const comments = parseStudentThread(goal?.note).messages.filter((m: any) => {
    const key = norm(m.text);
    if (!key || key === norm(requestText ?? "") || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const lastCommentAt = comments.length ? new Date(comments[comments.length - 1].at).getTime() : 0;
  const lastReplyAt = replies.length ? new Date(replies[replies.length - 1].at).getTime() : 0;
  const answered = replies.length > 0 && lastReplyAt >= lastCommentAt;
  const thread = [
    ...comments.map((m: any) => ({ who: studentName.split(" ")[0], at: m.at, text: m.text, mine: false })),
    ...replies.map((m: any) => ({ who: "Você", at: m.at, text: m.text, mine: true })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  async function sendReply() {
    if (!reply.trim()) { toast.error("Escreva a resposta para o aluno."); return; }
    setSending(true);
    try {
      const { error } = await supabase.from("announcements").insert({
        title: `Resposta de ${me.name}`,
        body: workoutReplyBody(request.student_id, request.id, reply),
        created_by: me.id,
      });
      if (error) throw error;
      setReply("");
      setOpen(false);
      toast.success(`${studentName.split(" ")[0]} recebeu sua resposta no aplicativo dele.`);
      qc.invalidateQueries({ queryKey: ["professor-change-replies", request.id] });
      qc.invalidateQueries({ queryKey: ["professor-change-answered"] });
      qc.invalidateQueries({ queryKey: ["professor-change-requests"] });
    } catch (e) { toast.error(errMsg(e)); } finally { setSending(false); }
  }
  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        {answered && (
          <span className="rounded-full bg-emerald-400/15 px-2 py-1 text-[11px] font-black text-emerald-300">
            Respondido ✓ · falta montar o treino
          </span>
        )}
        <button onClick={() => setOpen((v) => !v)} aria-expanded={open}
          className="ml-auto flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-black text-[#facc15]">
          {open ? "Fechar conversa" : answered ? "Responder de novo" : "Responder"}
          <ChevronDown size={14} className={"transition-transform " + (open ? "rotate-180" : "")} />
        </button>
      </div>
      {open && (
        <div className="mt-2">
          {thread.length > 0 && (
            <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg bg-[#151515] p-2.5">
              {thread.map((m: any, i: number) => (
                <p key={i} className="whitespace-pre-wrap text-sm text-zinc-200">
                  <span className={"text-[11px] font-bold " + (m.mine ? "text-emerald-300" : "text-[#facc15]")}>{m.who}</span>{" "}
                  {m.text}
                </p>
              ))}
            </div>
          )}
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} maxLength={500} rows={2}
            placeholder={`Responder para ${studentName.split(" ")[0]} no aplicativo dele…`}
            className="mt-2 w-full rounded-lg border border-white/15 bg-[#151515] p-2.5 text-sm text-white" />
          <button onClick={() => void sendReply()} disabled={sending || !reply.trim()}
            className="mt-1.5 w-full rounded-lg border border-[#facc15] px-3 py-2 text-sm font-black text-[#facc15] disabled:opacity-50">
            Enviar resposta
          </button>
        </div>
      )}
    </div>
  );
}

// Cada assunto da tela Hoje colorido como aprovado (Música roxo/rosa,
// Aulas azul, Na academia verde, Pedidos amarelo/laranja), com o
// tubarão inteiro da ALT FITNESS como marca d'água em cada botão —
// identidade da academia sem tirar as cores. Nome inteiro (sem
// cortar) e contagem clara.
const HOJE_TONES: Record<string, { bg: string; border: string; chip: string; icon: string; hint: string }> = {
  musica: { bg: "linear-gradient(150deg,#3b0764 0%,#701a75 55%,#831843 100%)", border: "#e879f9", chip: "#e879f9", icon: "#2a0a3a", hint: "#f5d0fe" },
  aulas: { bg: "linear-gradient(150deg,#082f49 0%,#075985 55%,#155e75 100%)", border: "#38bdf8", chip: "#38bdf8", icon: "#06202e", hint: "#bae6fd" },
  agora: { bg: "linear-gradient(150deg,#052e16 0%,#166534 55%,#3f6212 100%)", border: "#4ade80", chip: "#4ade80", icon: "#0a2413", hint: "#bbf7d0" },
  pedidos: { bg: "linear-gradient(150deg,#451a03 0%,#92400e 45%,#a16207 100%)", border: "#facc15", chip: "#facc15", icon: "#2a1a02", hint: "#fef08a" },
  recados: { bg: "linear-gradient(150deg,#083344 0%,#155e75 55%,#115e59 100%)", border: "#2dd4bf", chip: "#2dd4bf", icon: "#062a2a", hint: "#99f6e4" },
  avisos: { bg: "linear-gradient(150deg,#450a0a 0%,#991b1b 55%,#9a3412 100%)", border: "#f87171", chip: "#f87171", icon: "#2a0808", hint: "#fecaca" },
};

function HojeButton({ icon: Icon, label, hint, badge, open, onClick, tone = "pedidos" }: any) {
  const t = HOJE_TONES[tone] ?? HOJE_TONES.pedidos;
  return (
    <button onClick={onClick} aria-expanded={open}
      style={{ background: t.bg, borderColor: t.border }}
      className="relative flex h-full min-h-[58px] flex-col justify-between gap-2 overflow-hidden rounded-2xl border-2 p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] active:brightness-125">
      {/* Tubarão inteiro da ALT FITNESS como marca d'água do botão:
          object-contain, sem cortar nem deformar, atrás do texto. */}
      <img src={shark} alt="" aria-hidden draggable={false}
        className="pointer-events-none absolute bottom-1 right-1 h-[76%] max-w-[72%] select-none object-contain opacity-30 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]" />
      {/* Ícone gigante de fundo, bem apagado, preenchendo o botão */}
      <Icon aria-hidden size={150} strokeWidth={1}
        className="pointer-events-none absolute -bottom-8 -right-6 rotate-[-12deg] text-white/10" />
      <span className="relative flex items-start justify-between gap-2">
        <span style={{ background: t.chip, color: t.icon }}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl shadow-lg">
          <Icon size={32} strokeWidth={2.4} />
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {badge > 0 && (
            <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-black text-white shadow">{badge} novo{badge > 1 ? "s" : ""}</span>
          )}
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/35 text-white">
            <ChevronRight size={20} strokeWidth={3} />
          </span>
        </span>
      </span>
      <span className="relative min-w-0">
        <span className="block text-[19px] font-black leading-tight text-white [overflow-wrap:anywhere] [text-shadow:0_1px_6px_rgba(0,0,0,0.65)]">{label}</span>
        {hint ? <span style={{ color: t.hint }} className="mt-0.5 block text-[13px] font-bold leading-snug">{hint}</span> : null}
      </span>
    </button>
  );
}

function HojeTab({ me, todayClasses, classes, nowStudents, changeRequests, unreadChangeRequests, onOpenPedidos, avisos, recados, onOpenStudent, onGoAulas }: any) {
  const [releasing, setReleasing] = useState(false);
  // Uma coisa aberta por vez: o principal fica numa tela, sem rolar.
  const [open, setOpen] = useState<string | null>(null);
  // Entrar numa opção mostra SÓ ela, em tela cheia do assunto; voltar
  // para ver as outras opções. Nada de botões na frente com o
  // conteúdo espremido embaixo.
  const toggle = (id: string) => setOpen(id);
  async function release() {
    setReleasing(true);
    try {
      const r = await releaseTurnstileSmart();
      toast.success(r.confirmed ? "Catraca liberada pela recepção." : "Pedido enviado. A recepção ainda não confirmou — confira o computador ligado.");
    } catch (e) { toast.error(errMsg(e)); } finally { setReleasing(false); }
  }
  const qc = useQueryClient();
  const { data: team = [] } = useQuery({
    queryKey: ["professor-login-team"],
    enabled: canForwardWorkoutChangeRequest(me) && changeRequests.length > 0,
    retry: 1,
    queryFn: async () => {
      const data = await queryWithTimeout((signal) => supabase.rpc("login_staff_list").abortSignal(signal));
      return (data ?? []).filter((t) => /professor|instrutor|admin/i.test(t.cargo ?? ""));
    },
  });
  // Excluir mensagem/pedido: sai da lista de vez, com confirmação.
  async function deleteRequest(request: any, studentName: string) {
    if (!confirm(`Excluir a mensagem de ${studentName}? O pedido sai da lista.`)) return;
    const { error } = await (supabase as any).from("student_workout_review_requests")
      .delete().eq("id", request.id);
    if (error) {
      // Sem permissão de apagar a linha: encerra o pedido, que sai da
      // lista de pendentes do mesmo jeito.
      const { error: updateError } = await (supabase as any).from("student_workout_review_requests")
        .update({ status: "atendido", reviewed_by: me.id, reviewed_at: new Date().toISOString() })
        .eq("id", request.id).eq("status", "pendente");
      if (updateError) { toast.error("Não foi possível excluir a mensagem."); return; }
    }
    toast.success("Mensagem excluída.");
    qc.invalidateQueries({ queryKey: ["professor-change-requests"] });
  }
  // Recado excluído some neste aparelho (não apaga para os outros).
  const [hiddenRecados, setHiddenRecados] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`alt-professor-recados-excluidos-${me.id}`) ?? "[]"); }
    catch { return []; }
  });
  const visibleRecados = recados.filter((r: any) => !hiddenRecados.includes(r.id));
  function deleteRecado(id: string) {
    const next = [...new Set([...hiddenRecados, id])].slice(-200);
    setHiddenRecados(next);
    try { localStorage.setItem(`alt-professor-recados-excluidos-${me.id}`, JSON.stringify(next)); } catch { /* segue */ }
    toast.success("Recado excluído neste aparelho.");
  }
  async function forward(request: any, professor: { id: string; full_name: string }) {
    // Só o administrador dispara o pedido para outro professor.
    if (!canForwardWorkoutChangeRequest(me)) return;
    const parsed = parseWorkoutChangeNote(request.note);
    const { error } = await (supabase as any).from("student_workout_review_requests")
      .update({ note: workoutChangeNote(professor.id, professor.full_name, parsed.text) })
      .eq("id", request.id).eq("status", "pendente");
    if (error) { toast.error("Não foi possível encaminhar o pedido."); return; }
    toast.success(`Pedido encaminhado para ${professor.full_name.split(" ")[0]}.`);
    qc.invalidateQueries({ queryKey: ["professor-change-requests"] });
  }
  const muayNext = (() => {
    // No momento, a aula da academia é Muay Thai, terça e quinta às 19:30.
    const now = new Date();
    for (let add = 0; add < 8; add++) {
      const d = new Date(now); d.setDate(now.getDate() + add);
      if ([2, 4].includes(d.getDay()) && (add > 0 || now.getHours() * 60 + now.getMinutes() < 19 * 60 + 30)) {
        return add === 0 ? "hoje, às 19:30" : `${["domingo","segunda","terça","quarta","quinta","sexta","sábado"][d.getDay()]}, às 19:30`;
      }
    }
    return "terça e quinta, às 19:30";
  })();
  // Recado/aviso vazio não ocupa a frente: o botão só aparece quando há
  // alguma coisa (recados e avisos continuam na aba Mais). Aviso da
  // academia o administrador chama direto no WhatsApp.
  const activeOpen = (open === "recados" && visibleRecados.length === 0) || (open === "avisos" && avisos.length === 0) ? null : open;
  // Abrir Pedidos marca como lido: o selinho vermelho some, o pedido
  // continua lá até montar o treino.
  useEffect(() => { if (activeOpen === "pedidos") onOpenPedidos?.(); }, [activeOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const openTitle = ({ musica: "Música", aulas: "Aulas", agora: "Na academia agora", pedidos: "Pedidos de treino", recados: "Recados", avisos: "Avisos" } as Record<string, string>)[activeOpen ?? ""] ?? "";
  if (activeOpen) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={() => setOpen(null)}
            className="flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-2 text-sm font-bold text-[#facc15]">
            <ArrowLeft size={18} /> Voltar
          </button>
          <h2 className="truncate text-lg font-black">{openTitle}</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {renderOpenSection()}
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* O que mais usa, tudo na primeira tela, sem rolar: check-ins
          compactos lado a lado e LIBERAR CATRACA logo abaixo. */}
      <section className="shrink-0 rounded-xl border border-white/10 bg-[#151515] p-2.5">
        <h2 className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold"><BadgeCheck className="text-[#facc15]" size={16} /> Check-ins</h2>
        <PartnerCheckins validatorName={me.name} compact />
        <button onClick={() => void release()} disabled={releasing}
          className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-2.5 text-sm font-black text-black disabled:opacity-50">
          {releasing ? <Loader2 className="animate-spin" size={17} /> : <Unlock size={17} />} LIBERAR CATRACA
        </button>
      </section>

      {/* Botões específicos: cada assunto fechado, abre só o tocado.
          Sem nada aberto, os botões preenchem o resto da tela — nada de
          espaço preto embaixo nem rolar para cima e para baixo. */}
      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2">
        <HojeButton tone="musica" icon={Music} label="Música" hint="tocar, pausar e volume" open={false} onClick={() => toggle("musica")} />
        <HojeButton tone="aulas" icon={CalendarClock} label="Aulas" hint={todayClasses.length ? `${todayClasses.length} aula(s) hoje` : `Muay Thai ${muayNext}`} open={false} onClick={() => toggle("aulas")} />
        <HojeButton tone="agora" icon={Users} label="Na academia" hint={nowStudents.length === 1 ? "1 aluno agora" : `${nowStudents.length} alunos agora`} open={false} onClick={() => toggle("agora")} />
        <HojeButton tone="pedidos" icon={Dumbbell} label="Pedidos de treino" hint={changeRequests.length ? `${changeRequests.length} para montar` : "nenhum pendente"} badge={unreadChangeRequests} open={false} onClick={() => toggle("pedidos")} />
        {visibleRecados.length > 0 && (
          <HojeButton tone="recados" icon={MessageCircle} label="Recados" hint={`${visibleRecados.length} da academia`} open={false} onClick={() => toggle("recados")} />
        )}
        {avisos.length > 0 && (
          <HojeButton tone="avisos" icon={Bell} label="Avisos" hint={`${avisos.length} do seu trabalho`} open={false} onClick={() => toggle("avisos")} />
        )}
      </div>

    </div>
  );

  function renderOpenSection() {
    return (
      <>

      {activeOpen === "musica" && (
        <Card title="Música da academia" icon={Music}>
          <GymMusicRemote byName={me.name} />
        </Card>
      )}

      {activeOpen === "aulas" && (
      <Card title="Aulas" icon={CalendarClock}>
        {todayClasses.length ? (
          <div className="space-y-2">
            {todayClasses.map((c: any) => (
              <button key={c.id} onClick={onGoAulas} className="flex w-full items-center justify-between rounded-lg bg-black p-2.5 text-left">
                <span><strong>{c.name}</strong><small className="block text-zinc-400">{c.modality} · {c.weekdays}</small></span>
                <span className="font-black text-[#facc15]">{String(c.start_time).slice(0, 5)}</span>
              </button>
            ))}
          </div>
        ) : (
          <button onClick={onGoAulas} className="flex w-full items-center justify-between rounded-lg bg-black p-2.5 text-left">
            <span><strong>Muay Thai</strong><small className="block text-zinc-400">Terça e quinta · próxima aula {muayNext}</small></span>
            <span className="font-black text-[#facc15]">19:30</span>
          </button>
        )}
      </Card>
      )}

      {activeOpen === "agora" && (
      <Card title={`Na academia agora (${nowStudents.length})`} icon={Users}>
        {nowStudents.length ? (
          <div className="space-y-1.5">{nowStudents.map(({ student, enteredAt }: any) => (
            <StudentRow key={student.id} s={student}
              hint={`entrou às ${new Date(enteredAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
              onClick={() => onOpenStudent(student)} />
          ))}</div>
        ) : <p className="text-sm text-zinc-400">Ninguém na academia neste momento.</p>}
      </Card>
      )}

      {activeOpen === "pedidos" && (changeRequests.length > 0 ? (
        <Card title={`Pedidos de troca de treino (${changeRequests.length})`} icon={Dumbbell}>
          <div className="space-y-2">{changeRequests.map((r: any) => {
            const parsed = parseWorkoutChangeNote(r.note);
            const student = { id: r.student_id, name: r.students?.name ?? "Aluno", matricula: r.students?.matricula ?? "—", photo_url: r.students?.photo_url ?? null };
            return (
              <div key={r.id} className="rounded-xl border border-white/10 bg-black p-2.5">
                <div className="flex items-center gap-2.5">
                  {student.photo_url
                    ? <img src={student.photo_url} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
                    : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#facc15]/15 font-black text-[#facc15]">{student.name.slice(0, 1)}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-black leading-tight">{student.name}</span>
                    <span className="block truncate text-[11px] text-zinc-400">
                      pediu em {new Date(r.created_at).toLocaleDateString("pt-BR")}{parsed.professorName ? ` · para ${parsed.professorName.split(" ")[0]}` : " · sem professor escolhido"}
                    </span>
                  </span>
                  <button onClick={() => onOpenStudent(student, "treino")}
                    className="shrink-0 rounded-lg bg-[#facc15] px-3 py-2 text-sm font-black text-black">Montar treino</button>
                  <button aria-label={`Excluir mensagem de ${student.name}`} onClick={() => void deleteRequest(r, student.name)}
                    className="shrink-0 rounded-lg border border-red-400/40 px-2.5 py-2 text-sm font-black text-red-400">Excluir</button>
                </div>
                {parsed.text && <p className="mt-2 line-clamp-2 whitespace-pre-wrap text-sm text-zinc-300">“{parsed.text}”</p>}
                <ChangeRequestConversation me={me} request={r} studentName={student.name} requestText={parsed.text} />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {canForwardWorkoutChangeRequest(me) && team.filter((t: any) => t.id !== parsed.professorId).length > 0 && (
                    <select defaultValue="" aria-label="Encaminhar para outro professor"
                      onChange={(e) => { const t = team.find((x: any) => x.id === e.target.value); if (t) void forward(r, t); e.currentTarget.value = ""; }}
                      className="w-full rounded-lg border border-white/20 bg-[#151515] px-3 py-2 text-sm font-bold">
                      <option value="">Encaminhar para…</option>
                      {team.filter((t: any) => t.id !== parsed.professorId).map((t: any) => (
                        <option key={t.id} value={t.id}>{t.full_name}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            );
          })}</div>
        </Card>
      ) : (
        <Card title="Pedidos de troca de treino" icon={Dumbbell}>
          <p className="text-sm text-zinc-400">Nenhum pedido pendente.</p>
        </Card>
      ))}

      {activeOpen === "recados" && (visibleRecados.length > 0 ? (
        <Card title="Recados da academia" icon={MessageCircle}>
          <div className="space-y-1.5">{visibleRecados.map((r: any) => (
            <article key={r.id} className="rounded-lg bg-black p-3">
              <div className="flex items-start gap-2"><p className="min-w-0 flex-1 font-bold">{r.title}</p><button aria-label="Excluir recado" onClick={() => deleteRecado(r.id)} className="shrink-0 rounded border border-white/15 px-2 py-1 text-xs font-bold text-red-400">Excluir</button></div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-300">{r.parsed.text}</p>
            </article>
          ))}</div>
        </Card>
      ) : (
        <Card title="Recados da academia" icon={MessageCircle}>
          <p className="text-sm text-zinc-400">Nenhum recado.</p>
        </Card>
      ))}

      {activeOpen === "avisos" && (
      <Card title={`Avisos do seu trabalho (${avisos.length})`} icon={Bell}>
        {avisos.length ? (
          <div className="space-y-1.5">{avisos.map((a: any, i: number) => (
            <StudentRow key={i} s={a.student} hint={a.text} onClick={() => onOpenStudent(a.student)} />
          ))}</div>
        ) : <p className="text-sm text-zinc-400">Nenhum aviso: treinos e avaliações dos seus alunos estão em dia.</p>}
      </Card>
      )}
      </>
    );
  }
}

function AlunosTab({ me, students, allCount, myCount, onlyMine, setOnlyMine, search, setSearch, selected, onSelect, onGoTreino }: any) {
  if (selected) return (
    <StudentProfile me={me} student={selected} onBack={() => onSelect(null)} onGoTreino={() => onGoTreino(selected)} />
  );
  return (
    <Card title="Alunos" icon={Users}>
      <div className="mb-3 flex items-center gap-2 rounded-lg border border-white/15 bg-black px-3">
        <Search size={18} className="text-zinc-400" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome ou matrícula"
          className="w-full bg-transparent p-3 outline-none" />
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <button onClick={() => setOnlyMine(true)}
          className={"rounded-lg p-3 font-bold " + (onlyMine ? "bg-[#facc15] text-black" : "border border-white/15")}>
          Meus alunos ({myCount})
        </button>
        <button onClick={() => setOnlyMine(false)}
          className={"rounded-lg p-3 font-bold " + (!onlyMine ? "bg-[#facc15] text-black" : "border border-white/15")}>
          Todos ({allCount})
        </button>
      </div>
      {onlyMine && myCount === 0 && (
        <p className="mb-3 text-sm text-amber-300">Você ainda não tem aluno vinculado (treino feito por você ou turma sua). Mostrando todos por enquanto.</p>
      )}
      <div className="space-y-2">
        {students.slice(0, 200).map((s: Student) => (
          <StudentRow key={s.id} s={s} onClick={() => onSelect(s)} />
        ))}
        {students.length === 0 && <p className="text-sm text-zinc-400">Nenhum aluno encontrado.</p>}
      </div>
    </Card>
  );
}

function StudentProfile({ me, student, onBack, onGoTreino }: any) {
  const qc = useQueryClient();
  const [attention, setAttention] = useState("");
  const [sending, setSending] = useState(false);
  const { data: enrollments = [] } = useQuery({
    queryKey: ["professor-student-enrollments", student.id],
    queryFn: async () => {
      // Sem preço: professor não vê valores.
      const { data, error } = await supabase.from("enrollments")
        .select("id,modality,plan_name,start_date,end_date,status")
        .eq("student_id", student.id).order("end_date", { ascending: false }).limit(5);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: history = [] } = useQuery({
    queryKey: ["professor-student-history", student.id],
    queryFn: async () => {
      const [sessions, assessments] = await Promise.all([
        supabase.from("workout_sessions").select("id,letter,workout_name,status,started_at,finished_at")
          .eq("student_id", student.id).order("started_at", { ascending: false }).limit(10),
        supabase.from("assessments").select("id,assessed_at,weight,body_fat")
          .eq("student_id", student.id).order("assessed_at", { ascending: false }).limit(5),
      ]);
      return { sessions: sessions.data ?? [], assessments: assessments.data ?? [] };
    },
  });
  const active = enrollments.find((e: any) => e.status === "ativa") ?? enrollments[0];

  async function markAttention() {
    if (!attention.trim()) return;
    setSending(true);
    try {
      await sendAltMessage({ kind: "admin" },
        `⚠ Precisa de atenção: ${student.name} (matrícula ${student.matricula})`,
        `Professor ${me.name}: ${attention.trim()}`, me.id);
      toast.success("Marcado. O administrador vê em Comunicados.");
      setAttention("");
      qc.invalidateQueries({ queryKey: ["staff-announcements"] });
    } catch (e) { toast.error(errMsg(e)); } finally { setSending(false); }
  }

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 font-bold text-[#facc15]"><ArrowLeft size={18} /> Voltar aos alunos</button>
      <Card title={student.name} icon={UserRound}>
        <div className="flex items-center gap-3">
          {student.photo_url
            ? <img src={student.photo_url} alt="" className="h-20 w-20 rounded-full object-cover" />
            : <span className="flex h-20 w-20 items-center justify-center rounded-full bg-zinc-700 text-3xl font-black">{student.name.slice(0, 1)}</span>}
          <div className="text-sm text-zinc-300">
            <p>Matrícula <strong className="text-white">{student.matricula}</strong> · {student.status}</p>
            {active && <p>{active.modality} · {active.plan_name}<br />Válido até {fmtDate(active.end_date)}</p>}
            {student.birth_date && <p>Aniversário: {fmtDate(student.birth_date).slice(0, 5)}</p>}
          </div>
        </div>
        {student.medical_notes && (
          <p className="mt-3 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200"><strong>Restrições/lesões:</strong> {student.medical_notes}</p>
        )}
        {student.notes && <p className="mt-2 text-sm text-zinc-400">{student.notes}</p>}
        <button onClick={onGoTreino} className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-3 font-black text-black">
          <Dumbbell size={18} /> Montar / ver treino
        </button>
        <p className="mt-2 text-center text-xs text-zinc-500">Contato pessoal do aluno não é exibido aqui. Ao salvar a periodização, ele recebe o aviso no aplicativo.</p>
      </Card>

      <Card title="Precisa de atenção" icon={Bell}>
        <textarea value={attention} onChange={(e) => setAttention(e.target.value)} rows={2}
          placeholder="Ex.: reclamando de dor no joelho durante o treino…"
          className="w-full rounded-lg border border-white/15 bg-black p-3 outline-none" />
        <button onClick={() => void markAttention()} disabled={sending || !attention.trim()}
          className="mt-2 w-full rounded-lg border border-amber-400/50 p-3 font-bold text-amber-300 disabled:opacity-50">
          Marcar para o administrador
        </button>
      </Card>

      <Card title="Últimos treinos" icon={ClipboardList}>
        <div className="space-y-1 text-sm">
          {(history as any).sessions?.map((s: any) => (
            <p key={s.id} className="rounded bg-black p-2">Treino {s.letter} {s.workout_name} · {s.status}</p>
          ))}
          {!(history as any).sessions?.length && (
            <p className="text-zinc-400">Sem registros recentes.</p>
          )}
        </div>
        {(history as any).assessments?.length > 0 && (
          <p className="mt-3 text-sm text-zinc-300">
            Última avaliação: {fmtDate((history as any).assessments[0].assessed_at)}
            {(history as any).assessments[0].weight ? ` · ${(history as any).assessments[0].weight} kg` : ""}
            {(history as any).assessments[0].body_fat ? ` · ${(history as any).assessments[0].body_fat}% gordura` : ""}
          </p>
        )}
      </Card>
    </div>
  );
}

const EXERCISE_SUGGESTIONS = [
  "Supino reto", "Supino inclinado", "Crucifixo", "Puxada frontal", "Remada baixa", "Remada curvada",
  "Agachamento livre", "Leg press 45°", "Cadeira extensora", "Mesa flexora", "Stiff", "Elevação lateral",
  "Desenvolvimento", "Rosca direta", "Rosca alternada", "Tríceps pulley", "Tríceps testa",
  "Panturrilha em pé", "Abdominal supra", "Prancha", "Barra fixa", "Flexão de braço",
];
const TEMPLATES: Record<string, WorkoutDraft[]> = {
  "ABC básico": [
    { letter: "A", name: "Peito e tríceps", notes: "", validUntil: "", exercises: [
      { exercise: "Supino reto", sets: "4", reps: "12", load: "", rest: "60s", notes: "" },
      { exercise: "Supino inclinado", sets: "3", reps: "12", load: "", rest: "60s", notes: "" },
      { exercise: "Crucifixo", sets: "3", reps: "15", load: "", rest: "45s", notes: "" },
      { exercise: "Tríceps pulley", sets: "3", reps: "15", load: "", rest: "45s", notes: "" },
    ] },
    { letter: "B", name: "Costas e bíceps", notes: "", validUntil: "", exercises: [
      { exercise: "Puxada frontal", sets: "4", reps: "12", load: "", rest: "60s", notes: "" },
      { exercise: "Remada baixa", sets: "3", reps: "12", load: "", rest: "60s", notes: "" },
      { exercise: "Rosca direta", sets: "3", reps: "12", load: "", rest: "45s", notes: "" },
    ] },
    { letter: "C", name: "Pernas", notes: "", validUntil: "", exercises: [
      { exercise: "Agachamento livre", sets: "4", reps: "10", load: "", rest: "90s", notes: "" },
      { exercise: "Leg press 45°", sets: "3", reps: "12", load: "", rest: "60s", notes: "" },
      { exercise: "Mesa flexora", sets: "3", reps: "12", load: "", rest: "60s", notes: "" },
      { exercise: "Panturrilha em pé", sets: "4", reps: "15", load: "", rest: "45s", notes: "" },
    ] },
  ],
};

function TreinoTab({ me, students, copyStudents, selected, onSelect }: any) {
  const qc = useQueryClient();
  const [plan, setPlan] = useState<WorkoutDraft[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);
  // Exercício sendo ditado: aparece na ficha ao vivo, enquanto ele fala,
  // antes mesmo de a frase fechar. Ao fechar, entra de verdade nos campos.
  const [voicePreview, setVoicePreview] = useState<VoiceExercise[]>([]);
  const [lastAdded, setLastAdded] = useState(-1);
  // Posição onde o próximo exercício ditado entra: "volte no exercício
  // 1" / "começa pelo 1" coloca o cursor ali; sem cursor, entra no fim.
  const [voiceCursor, setVoiceCursor] = useState<number | null>(null);
  const voiceCursorRef = useRef<number | null>(null);
  voiceCursorRef.current = voiceCursor;
  // "Volta" desfaz a última mexida por voz na ficha.
  const undoStackRef = useRef<{ plan: WorkoutDraft[]; idx: number }[]>([]);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const planRef = useRef<WorkoutDraft[]>([]);
  planRef.current = plan;
  const activeIdxRef = useRef(0);
  activeIdxRef.current = activeIdx;

  const { data: current } = useQuery({
    queryKey: ["professor-workouts", selected?.id],
    enabled: !!selected?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("workouts")
        .select("id,letter,name,notes,workout_exercises(exercise,sets,reps,load,rest,notes,sort_order)")
        .eq("student_id", selected.id).eq("active", true).order("letter");
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: savedTemplates = [] } = useQuery({
    queryKey: ["professor-workout-templates"],
    queryFn: async () => {
      const { data, error } = await supabase.from("announcements")
        .select("body,created_at").eq("title", WORKOUT_TEMPLATE_LOG_TITLE)
        .order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      const ops = (data ?? []).reverse()
        .map((row: any) => parseWorkoutTemplateOp(row.body))
        .filter(Boolean) as NonNullable<ReturnType<typeof parseWorkoutTemplateOp>>[];
      return reconstructWorkoutTemplates(ops);
    },
  });
  useEffect(() => {
    if (!current) return;
    setPlan(current.map((w: any) => ({
      letter: w.letter, name: w.name, notes: stripWorkoutMarkers(w.notes),
      validUntil: workoutValidity(w.notes) ?? "",
      exercises: [...(w.workout_exercises ?? [])].sort((a: any, b: any) => a.sort_order - b.sort_order)
        .map((e: any) => ({ exercise: e.exercise, sets: e.sets, reps: e.reps, load: e.load, rest: e.rest, notes: e.notes ?? "" })),
    })));
    setActiveIdx(0);
  }, [current]);

  const { data: doneLogs = [] } = useQuery({
    queryKey: ["professor-done-logs", selected?.id],
    enabled: !!selected?.id,
    queryFn: async () => {
      const { data: sessions } = await supabase.from("workout_sessions")
        .select("id,letter,status,started_at").eq("student_id", selected.id)
        .order("started_at", { ascending: false }).limit(10);
      const ids = (sessions ?? []).map((s) => s.id);
      if (!ids.length) return [];
      const { data } = await supabase.from("workout_set_logs")
        .select("exercise_name,load,reps,status,created_at").in("session_id", ids)
        .order("created_at", { ascending: false }).limit(40);
      return data ?? [];
    },
  });

  function applyVoice(text: string) {
    // Uma fala monta vários exercícios direto nos campos da ficha;
    // bi-set/tri-set falado combina os exercícios da mesma fala (mesmo
    // marcador que o app do aluno lê). "Salvar o treino" salva depois de
    // preencher e "apaga tudo" limpa os exercícios, na mesma frase ou não.
    setVoicePreview([]);
    const commands = parseVoiceWorkoutBatch(text);
    const mutates = commands.some((c) => ["workout", "exercise", "clear", "remove", "move", "swap"].includes(c.type));
    if (mutates) {
      undoStackRef.current = [...undoStackRef.current.slice(-19),
        { plan: JSON.parse(JSON.stringify(planRef.current)), idx: activeIdxRef.current }];
    }
    const resolvePos = (pos: number | "last", len: number) => (pos === "last" ? len - 1 : pos);
    const posLabel = (pos: number | "last", len: number) =>
      pos === "last" || pos === len - 1 ? "último" : `${pos + 1}º`;
    let focusIdx = -1;
    let planNow = planRef.current;
    let idxNow = activeIdxRef.current;
    const group = "voz" + Date.now().toString(36);
    let added = 0;
    let lastIdx = -1;
    let wantSave = false;
    let cleared = false;
    for (const cmd of commands) {
      if (cmd.type === "workout") {
        const existing = planNow.findIndex((w) => w.letter === cmd.letter);
        if (existing >= 0) {
          planNow = planNow.map((w, i) => i === existing ? { ...w, name: cmd.name } : w);
          idxNow = existing;
        } else {
          planNow = [...planNow, { letter: cmd.letter, name: cmd.name, notes: "", validUntil: "", exercises: [] }];
          idxNow = planNow.length - 1;
        }
        toast.success(`Treino ${cmd.letter} — ${cmd.name}`);
        continue;
      }
      if (cmd.type === "save") { wantSave = true; continue; }
      if (cmd.type === "undo") {
        const prev = undoStackRef.current.pop();
        if (prev) {
          planNow = prev.plan;
          idxNow = prev.idx;
          cleared = true; // força atualizar a tela com a ficha desfeita
          toast.success("Voltei. Desfiz a última mexida na ficha.");
        } else {
          toast.info("Nada para desfazer por voz ainda.");
        }
        continue;
      }
      if (cmd.type === "focus" || cmd.type === "remove" || cmd.type === "move" || cmd.type === "swap") {
        if (!planNow.length) planNow = [{ letter: "A", name: "Treino A", notes: "", validUntil: "", exercises: [] }];
        const idx = Math.min(idxNow, planNow.length - 1);
        const list = planNow[idx].exercises;
        if (!list.length && cmd.type !== "focus") { toast.error("A ficha ainda não tem exercício."); continue; }
        if (!list.length && cmd.type === "focus") {
          // Ficha vazia: "começa pelo exercício 1" só posiciona o cursor.
          voiceCursorRef.current = 0;
          setVoiceCursor(0);
          toast.success("Começando pelo exercício 1. Pode ditar.");
          continue;
        }
        if (cmd.type === "focus") {
          const at = resolvePos(cmd.index, list.length);
          if (at < 0 || at >= list.length) { toast.error(`Não achei esse exercício. A ficha tem ${list.length}.`); continue; }
          focusIdx = at;
          // O próximo ditado entra nesta posição, começando por ela.
          voiceCursorRef.current = at;
          setVoiceCursor(at);
          toast.success(`${at + 1}º exercício: ${list[at].exercise}. O próximo que ditar entra aqui.`);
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
          focusIdx = Math.min(at, list.length - 2);
          voiceCursorRef.current = at;
          setVoiceCursor(at);
          toast.success(`Apaguei o ${at + 1}º (${removed.exercise}). O próximo que ditar entra aqui.`);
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
          focusIdx = to;
          toast.success(`${moved.exercise} agora é o ${posLabel(cmd.to, list.length)} exercício.`);
          continue;
        }
        // swap
        const a = resolvePos(cmd.a, list.length);
        const b = resolvePos(cmd.b, list.length);
        if (a < 0 || a >= list.length || b < 0 || b >= list.length) {
          toast.error(`Não achei essa posição. A ficha tem ${list.length} exercício(s).`); continue;
        }
        const next = [...list];
        [next[a], next[b]] = [next[b], next[a]];
        planNow = planNow.map((w, i) => i === idx ? { ...w, exercises: next } : w);
        cleared = true;
        focusIdx = b;
        toast.success(`Troquei ${next[b].exercise} e ${next[a].exercise} de lugar.`);
        continue;
      }
      if (cmd.type === "clear") {
        planNow = planNow.map((w) => ({ ...w, exercises: [] }));
        voiceCursorRef.current = 0;
        setVoiceCursor(0);
        cleared = true;
        continue;
      }
      if (cmd.type !== "exercise") continue;
      if (!planNow.length) planNow = [{ letter: "A", name: "Treino A", notes: "", validUntil: "", exercises: [] }];
      const idx = Math.min(idxNow, planNow.length - 1);
      const notes = cmd.exercise.technique ? `[[ALT_TECHNIQUE:${cmd.exercise.technique}:${group}]]` : "";
      const { technique: _t, position, ...exercise } = cmd.exercise;
      // Posição falada ("exercício 1 leg press") ou cursor ("volte no
      // exercício 1") manda: entra naquela posição, substituindo o que
      // estava ali. Sem posição, entra no fim, na sequência.
      const target = position ?? voiceCursorRef.current;
      const current = planNow[idx].exercises;
      if (target != null && target < current.length) {
        lastIdx = target;
        planNow = planNow.map((w, i) => i === idx
          ? { ...w, exercises: current.map((e, j) => j === target ? { ...exercise, notes } : e) } : w);
      } else {
        lastIdx = current.length;
        planNow = planNow.map((w, i) => i === idx ? { ...w, exercises: [...w.exercises, { ...exercise, notes }] } : w);
      }
      // O cursor anda para o próximo: ditar em seguida continua a
      // sequência a partir da posição onde ele mandou começar.
      if (target != null) {
        voiceCursorRef.current = lastIdx + 1;
        setVoiceCursor(lastIdx + 1);
      }
      added++;
      toast.success(`${lastIdx + 1}º · ${exercise.exercise} ${exercise.sets}×${exercise.reps}${exercise.load ? " " + exercise.load : ""}${cmd.exercise.technique ? " · " + cmd.exercise.technique.toUpperCase() : ""}`);
    }
    if (added || cleared || commands.some((c) => c.type === "workout")) {
      planRef.current = planNow;
      setPlan(planNow);
      setActiveIdx(idxNow);
      setLastAdded(added ? lastIdx : focusIdx);
    } else if (focusIdx >= 0) {
      setLastAdded(focusIdx);
    }
    const highlight = added ? lastIdx : focusIdx;
    if (highlight >= 0) {
      window.setTimeout(() => {
        document.getElementById(`alt-prof-ex-${highlight}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 80);
    }
    if (cleared) toast.success("Apaguei todos os exercícios da ficha. Pode ditar de novo.");
    if (wantSave) void save(planNow);
  }

  // Enquanto ele fala, o exercício já aparece preenchido na ficha
  // (prévia destacada); quando a frase fecha, entra nos campos de verdade.
  function previewVoice(text: string) {
    const exercises = parseVoiceWorkoutBatch(text)
      .filter((c) => c.type === "exercise")
      .map((c) => (c as { exercise: VoiceExercise }).exercise);
    setVoicePreview(exercises);
  }
  useEffect(() => {
    if (voicePreview.length) previewRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [voicePreview.length]);

  async function copyFrom(otherId: string) {
    if (!otherId) return;
    const { data, error } = await supabase.from("workouts")
      .select("letter,name,notes,workout_exercises(exercise,sets,reps,load,rest,notes,sort_order)")
      .eq("student_id", otherId).eq("active", true).order("letter");
    if (error) { toast.error(errMsg(error)); return; }
    let sourcePlan = data ?? [];
    if (!sourcePlan.length) {
      // Aluno inativo pode não ter ficha marcada como ativa: copia a
      // ficha mais recente dele (última versão de cada letra).
      const { data: latest, error: latestError } = await supabase.from("workouts")
        .select("letter,name,notes,created_at,workout_exercises(exercise,sets,reps,load,rest,notes,sort_order)")
        .eq("student_id", otherId).order("created_at", { ascending: false }).limit(50);
      if (latestError) { toast.error(errMsg(latestError)); return; }
      const byLetter = new Map<string, any>();
      for (const w of latest ?? []) if (!byLetter.has(w.letter)) byLetter.set(w.letter, w);
      sourcePlan = [...byLetter.values()].sort((a, b) => a.letter.localeCompare(b.letter));
    }
    if (!sourcePlan.length) { toast.error("Esse aluno não tem ficha para copiar."); return; }
    if (plan.length && !confirm("Copiar substitui a ficha que está sendo editada. Continuar?")) return;
    setPlan(sourcePlan.map((w: any) => ({
      letter: w.letter, name: w.name, notes: stripWorkoutMarkers(w.notes),
      validUntil: workoutValidity(w.notes) ?? "",
      exercises: [...(w.workout_exercises ?? [])].sort((a: any, b: any) => a.sort_order - b.sort_order)
        .map((e: any) => ({ exercise: e.exercise, sets: e.sets, reps: e.reps, load: e.load, rest: e.rest, notes: e.notes ?? "" })),
    })));
    const source = (copyStudents ?? students).find((s: Student) => s.id === otherId);
    setActiveIdx(0);
    toast.success(`Treino de ${source?.name ?? "outro aluno"} copiado para ${selected.name.split(" ")[0]}. Ajuste e salve.`);
  }

  function applyTemplate(name: string, templatePlan: WorkoutDraft[]) {
    if (plan.length && !confirm(`Aplicar o modelo “${name}” substitui a ficha que está sendo editada. Continuar?`)) return;
    setPlan(cloneWorkoutTemplatePlan(templatePlan));
    setActiveIdx(0);
    toast.success(`Modelo “${name}” aplicado. Ajuste e salve para ${selected.name.split(" ")[0]}.`);
  }

  async function saveAsTemplate() {
    const name = templateName.trim();
    if (!name) { toast.error("Dê um nome ao modelo, ex.: ABC iniciante."); return; }
    const cleanPlan = cloneWorkoutTemplatePlan(planRef.current);
    if (!cleanPlan.length) { toast.error("Monte pelo menos um exercício antes de salvar o modelo."); return; }
    const existing = savedTemplates.find((t) => t.name.trim().toLowerCase() === name.toLowerCase());
    if (existing && !confirm(`Já existe o modelo “${existing.name}”. Atualizar com a ficha atual?`)) return;
    setSavingTemplate(true);
    try {
      const template: WorkoutTemplate = {
        id: existing?.id ?? newWorkoutTemplateId(), name, plan: cleanPlan,
        updatedBy: me.name, updatedAt: Date.now(),
      };
      const { error } = await supabase.from("announcements").insert({
        title: WORKOUT_TEMPLATE_LOG_TITLE,
        body: workoutTemplateOpBody({
          v: 1, id: newWorkoutTemplateId(), at: Date.now(), by: me.name,
          kind: "save", template,
        }),
        created_by: me.id,
      });
      if (error) throw error;
      setTemplateName("");
      toast.success(existing ? `Modelo “${name}” atualizado.` : `Modelo “${name}” salvo. Ele fica disponível para toda a equipe.`);
      qc.invalidateQueries({ queryKey: ["professor-workout-templates"] });
    } catch (e) { toast.error(errMsg(e)); } finally { setSavingTemplate(false); }
  }

  async function deleteTemplate(template: WorkoutTemplate) {
    if (!confirm(`Excluir o modelo “${template.name}” da lista? As fichas já salvas nos alunos não mudam.`)) return;
    try {
      const { error } = await supabase.from("announcements").insert({
        title: WORKOUT_TEMPLATE_LOG_TITLE,
        body: workoutTemplateOpBody({
          v: 1, id: newWorkoutTemplateId(), at: Date.now(), by: me.name,
          kind: "delete", templateId: template.id,
        }),
        created_by: me.id,
      });
      if (error) throw error;
      toast.success(`Modelo “${template.name}” excluído da lista.`);
      qc.invalidateQueries({ queryKey: ["professor-workout-templates"] });
    } catch (e) { toast.error(errMsg(e)); }
  }

  async function save(planToSave: WorkoutDraft[] = planRef.current) {
    if (!selected) return;
    if (!planToSave.length || planToSave.every((w) => !w.exercises.some((e) => e.exercise.trim()))) {
      toast.error("Monte pelo menos um exercício antes de salvar."); return;
    }
    setSaving(true);
    const createdIds: string[] = [];
    try {
      const previousIds = (current ?? []).map((w: any) => w.id);
      for (const w of planToSave) {
        const { data: nw, error } = await supabase.from("workouts").insert({
          student_id: selected.id, letter: w.letter, name: w.name || `Treino ${w.letter}`,
          notes: withWorkoutValidity(w.notes, w.validUntil || null) || null, created_by: me.id,
        }).select().single();
        if (error) throw error;
        createdIds.push(nw.id);
        const exs = w.exercises.filter((e) => e.exercise.trim()).map((e, k) => ({
          exercise: e.exercise.trim(), sets: e.sets || "3", reps: e.reps || "12",
          load: e.load || "", rest: e.rest || "60s", notes: e.notes.trim() || null,
          workout_id: nw.id, sort_order: k,
        }));
        if (exs.length) {
          const { error: exError } = await supabase.from("workout_exercises").insert(exs);
          if (exError) throw exError;
        }
      }
      if (previousIds.length) {
        const { error } = await supabase.from("workouts").update({ active: false }).in("id", previousIds);
        if (error) throw error;
      }
      const { error: messageError } = await supabase.from("announcements")
        .insert(workoutSavedAnnouncement(selected.id, selected.name, me.name, me.id));
      if (messageError) {
        toast.warning("Treino salvo, mas o aviso para o aluno não foi enviado. Confira em Comunicados.");
      } else {
        toast.success(`Treino salvo. ${selected.name.split(" ")[0]} recebeu o aviso com seu nome no aplicativo.`);
      }
      // Pedido de troca desse aluno fica atendido ao salvar a ficha nova.
      await (supabase as any).from("student_workout_review_requests")
        .update({ status: "atendido", reviewed_by: me.id, reviewed_at: new Date().toISOString() })
        .eq("student_id", selected.id).eq("status", "pendente");
      qc.invalidateQueries({ queryKey: ["professor-change-requests"] });
      qc.invalidateQueries({ queryKey: ["professor-workouts", selected.id] });
      qc.invalidateQueries({ queryKey: ["professor-workouts-meta"] });
      qc.invalidateQueries({ queryKey: ["professor-my-students", me.id] });
    } catch (e) {
      if (createdIds.length) await supabase.from("workouts").update({ active: false }).in("id", createdIds);
      toast.error(errMsg(e));
    } finally { setSaving(false); }
  }

  const active = plan[activeIdx];
  const updWorkout = (patch: Partial<WorkoutDraft>) =>
    setPlan(plan.map((w, i) => i === activeIdx ? { ...w, ...patch } : w));
  const updEx = (k: number, patch: Partial<Ex>) =>
    active && updWorkout({ exercises: active.exercises.map((e, j) => j === k ? { ...e, ...patch } : e) });
  // Setas subir/descer: troca com o vizinho e a numeração (k + 1) se refaz
  // sozinha — subir até o 1 empurra os demais para baixo, na ordem.
  const moveEx = (k: number, dir: -1 | 1) => {
    if (!active) return;
    const to = k + dir;
    if (to < 0 || to >= active.exercises.length) return;
    const exercises = [...active.exercises];
    [exercises[k], exercises[to]] = [exercises[to], exercises[k]];
    updWorkout({ exercises });
    setLastAdded(to);
  };

  return (
    <div className="space-y-2">
      <Card title="Treino do aluno" icon={Dumbbell}>
        <select value={selected?.id ?? ""} onChange={(e) => onSelect(students.find((s: Student) => s.id === e.target.value) ?? null)}
          className="w-full rounded-lg border border-white/15 bg-black p-2.5 text-sm font-semibold">
          <option value="">Escolha o aluno…</option>
          {students.map((s: Student) => <option key={s.id} value={s.id}>{s.matricula} — {s.name}</option>)}
        </select>
        {selected && (
          <>
            <VoiceAgentButton
              label="Montar treino por voz"
              hint="Ouvindo… fale exercício por exercício e veja entrando na ficha. Termine com “salvar o treino” e o aluno já visualiza."
              onInterim={previewVoice}
              onFinal={applyVoice}
              className="mt-2 w-full p-2 text-sm"
              heardClassName="text-sm text-zinc-300"
            />
            <details className="mt-1.5">
              <summary className="cursor-pointer text-xs font-bold text-zinc-400">Como falar o treino</summary>
              <p className="mt-1 text-xs text-zinc-400">
                Fale um por um: “exercício 1 leg press”, “exercício 2 cadeira extensora”,
                “exercício 3 mesa flexora”, “cadeira extensora bi-set com mesa flexora”.
                Cada um entra direto nos campos da ficha, na posição falada. Ajustes por
                voz: “volte no exercício 1”, “exercício 3”, “apague” tira o atual,
                “apague o exercício 3”, “volta” desfaz. “Salvar o treino” salva e
                “apaga tudo” limpa a ficha e recomeça pelo 1.
              </p>
            </details>
            <details className="mt-2 rounded-xl border border-[#facc15]/30 bg-black p-2.5">
              <summary className="cursor-pointer text-sm font-black text-[#facc15]">Copiar treino ou usar modelo pré-definido</summary>
              <select defaultValue="" onChange={(e) => { void copyFrom(e.target.value); e.target.value = ""; }}
                className="mt-2 w-full rounded-lg border border-white/15 bg-[#151515] p-2.5 text-sm font-semibold">
                <option value="">Copiar treino de outro aluno…</option>
                {(copyStudents?.length ? copyStudents : students)
                  .filter((s: Student) => s.id !== selected.id).map((s: Student) => (
                  <option key={s.id} value={s.id}>
                    {s.matricula} — {s.name}{s.status === "inativo" ? " (inativo)" : ""}
                  </option>
                ))}
              </select>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries(TEMPLATES).map(([name, templatePlan]) => (
                  <button key={name} onClick={() => applyTemplate(name, templatePlan)}
                    className="rounded-lg bg-[#facc15] px-2.5 py-2 text-left text-sm font-black text-black">
                    {name}
                    <span className="block text-[11px] font-bold">{workoutTemplateSummary(templatePlan)}</span>
                  </button>
                ))}
                {savedTemplates.map((template) => (
                  <span key={template.id} className="flex overflow-hidden rounded-lg border border-[#facc15]/50">
                    <button onClick={() => applyTemplate(template.name, template.plan)}
                      className="px-2.5 py-2 text-left text-sm font-black text-[#facc15]">
                      {template.name}
                      <span className="block text-[11px] font-bold text-zinc-400">
                        {workoutTemplateSummary(template.plan)}{template.updatedBy ? ` · ${template.updatedBy.split(" ")[0]}` : ""}
                      </span>
                    </button>
                    <button aria-label={`Excluir modelo ${template.name}`} onClick={() => void deleteTemplate(template)}
                      className="border-l border-white/10 px-2 text-red-400"><Trash2 size={16} /></button>
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input value={templateName} onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Nome do novo modelo, ex.: ABC iniciante"
                  className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#151515] p-2.5 text-sm" />
                <button onClick={() => void saveAsTemplate()} disabled={savingTemplate}
                  className="shrink-0 rounded-lg border border-[#facc15] px-2.5 py-2.5 text-sm font-black text-[#facc15] disabled:opacity-50">
                  {savingTemplate ? "Salvando…" : "Salvar ficha como modelo"}
                </button>
              </div>
            </details>
          </>
        )}
      </Card>

      {selected && (
        <Card title={`Ficha de ${selected.name.split(" ")[0]}`} icon={ClipboardList}>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {plan.map((w, i) => (
              <button key={i} onClick={() => setActiveIdx(i)}
                className={"rounded-lg px-3.5 py-1.5 font-black " + (i === activeIdx ? "bg-[#facc15] text-black" : "border border-white/15")}>
                {w.letter}
              </button>
            ))}
            <button onClick={() => {
              const letter = String.fromCharCode(65 + plan.length);
              setPlan([...plan, { letter, name: `Treino ${letter}`, notes: "", validUntil: "", exercises: [] }]);
              setActiveIdx(plan.length);
            }} className="rounded-lg border border-dashed border-white/25 px-3.5 py-1.5 text-sm font-bold">+ Treino</button>
          </div>
          {active ? (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <input value={active.name} onChange={(e) => updWorkout({ name: e.target.value })} placeholder="Nome do treino"
                  className="rounded-lg border border-white/15 bg-black p-2 text-sm font-semibold" />
                <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">Validade
                  <input type="date" value={active.validUntil} onChange={(e) => updWorkout({ validUntil: e.target.value })}
                    className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black p-2 text-sm text-white" />
                </label>
              </div>
              <div className="mt-2 space-y-1">
                {active.exercises.map((e, k) => (
                  <div key={k} id={`alt-prof-ex-${k}`} className={"rounded-lg bg-black p-1.5 " + (k === lastAdded ? "ring-2 ring-[#facc15]" : "")}>
                    {(() => {
                      const tech = e.notes.match(/^\[\[ALT_TECHNIQUE:([a-z-]+):([a-zA-Z0-9_-]+)\]\]/);
                      if (!tech) return null;
                      const partners = active.exercises.filter((x) => x.notes.includes(`:${tech[2]}]]`));
                      if (partners.length < 2 && tech[1] !== "drop-set" && tech[1] !== "cluster-set") return null;
                      const isFirst = partners[0] === e;
                      return (
                        <>
                          <p className="mb-1 rounded bg-[#facc15]/15 px-2 py-0.5 text-[11px] font-black text-[#facc15]">
                            {tech[1].toUpperCase()}{partners.length > 1 ? ` — combinação: ${partners.map((x) => x.exercise).join(" + ")} (executar juntos)` : ""}{TECHNIQUE_DESCRIPTIONS[tech[1]] ? ` · ${TECHNIQUE_DESCRIPTIONS[tech[1]]}` : ""}
                          </p>
                          {isFirst && (
                            <div className={`mb-1 grid gap-1.5 ${partners.length > 3 ? "grid-cols-4" : partners.length > 2 ? "grid-cols-3" : "grid-cols-2"}`}>
                              {partners.map((x, pi) => (
                                <div key={pi}>
                                  <p className="truncate text-center text-[11px] font-black text-[#facc15]">{pi + 1}. {x.exercise}</p>
                                  <ExerciseIllustration exercise={x.exercise} compact bare />
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      );
                    })()}
                    <div className="flex items-center gap-1">
                      <span className="w-5 shrink-0 text-center text-sm font-black text-[#facc15]">{k + 1}</span>
                      <input list="alt-exercicios" value={e.exercise} onChange={(ev) => updEx(k, { exercise: ev.target.value })}
                        placeholder="Exercício" aria-label={`Exercício ${k + 1}`}
                        className="min-w-0 flex-1 rounded border border-[#facc15]/40 bg-[#151515] px-2 py-2 text-sm font-black text-[#facc15] placeholder:font-semibold placeholder:text-zinc-500" />
                      <button aria-label="Remover exercício" title="Excluir exercício" onClick={() => { if (window.confirm(`Apagar o exercício ${k + 1} (${e.exercise || "sem nome"})?`)) updWorkout({ exercises: active.exercises.filter((_, j) => j !== k) }); }}
                        className="flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-lg border border-white/15 text-red-400 active:bg-white/10"><Trash2 size={18} /></button>
                    </div>
                    <div className="mt-1 flex items-end gap-1.5">
                      <div className="grid min-w-0 flex-1 grid-cols-4 gap-1.5">
                      {(["sets", "reps", "load", "rest"] as const).map((field) => (
                        <label key={field} className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-center text-[10px] font-bold uppercase leading-none text-zinc-400">
                            {field === "sets" ? "Séries" : field === "reps" ? "Reps" : field === "load" ? "Carga" : "Desc."}
                          </span>
                          <input value={e[field]} onChange={(ev) => updEx(k, { [field]: ev.target.value })}
                            aria-label={field === "sets" ? "Séries" : field === "reps" ? "Repetições" : field === "load" ? "Carga" : "Descanso"}
                            className="h-11 w-full min-w-0 rounded-lg border border-white/15 bg-[#151515] px-1 text-center text-sm font-bold text-white" />
                        </label>
                      ))}
                      </div>
                      <button aria-label={`Subir exercício ${k + 1}`} title="Subir" disabled={k === 0} onClick={() => moveEx(k, -1)}
                        className="flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-lg border border-white/25 bg-white/5 text-white active:bg-white/15 disabled:opacity-25"><ArrowUp size={24} strokeWidth={2.5} /></button>
                      <button aria-label={`Descer exercício ${k + 1}`} title="Descer" disabled={k === active.exercises.length - 1} onClick={() => moveEx(k, 1)}
                        className="flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-lg border border-white/25 bg-white/5 text-white active:bg-white/15 disabled:opacity-25"><ArrowDown size={24} strokeWidth={2.5} /></button>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-6">
                      <label className="text-[11px] font-black text-zinc-300">Método
                        <select aria-label={`Método do exercício ${k + 1}`} value={parseTechnique(e.notes).type || "none"}
                          onChange={(ev) => {
                            const type = ev.target.value;
                            const count = TECHNIQUE_COUNT[type] ?? 1;
                            const next = [...active.exercises];
                            while (next.length < k + count) next.push({ exercise: "", sets: "3", reps: "12", load: "", rest: "60s", notes: "" });
                            const group = "alt" + Date.now().toString(36);
                            for (let o = 0; o < count; o++) next[k + o] = { ...next[k + o]!, notes: type === "none" ? withTechnique(next[k + o]!.notes, "", "") : withTechnique(next[k + o]!.notes, type, group) };
                            updWorkout({ exercises: next });
                            toast.success(type === "none" ? "Método apagado. Exercício mantido." : `Método aplicado a ${count} exercício(s). Preencha os campos e salve.`);
                          }}
                          className="ml-1 rounded border border-white/20 bg-[#151515] px-1.5 py-1 text-xs font-bold text-white">
                          <option value="none">Único (1)</option><option value="bi-set">Bi-set (2)</option>
                          <option value="tri-set">Tri-set (3)</option><option value="super-set">Super-set (4)</option>
                          <option value="drop-set">Drop-set</option><option value="cluster-set">Cluster-set</option>
                        </select>
                      </label>
                      {parseTechnique(e.notes).type && <>
                        <button type="button" className="rounded border border-red-400/50 px-2 py-1 text-[11px] font-black text-red-300"
                          onClick={() => { const g = parseTechnique(e.notes).group; if (window.confirm("Apagar o método? Os exercícios ficam na ficha.")) updWorkout({ exercises: active.exercises.map((x) => parseTechnique(x.notes).group === g ? { ...x, notes: withTechnique(x.notes, "", "") } : x) }); }}>
                          Apagar método</button>
                        <button type="button" className="rounded border border-red-400/50 px-2 py-1 text-[11px] font-black text-red-300"
                          onClick={() => { const g = parseTechnique(e.notes).group; const names = active.exercises.filter((x) => parseTechnique(x.notes).group === g).map((x) => x.exercise || "(sem nome)").join(", "); if (window.confirm(`Apagar os exercícios deste método (${names})?`)) updWorkout({ exercises: active.exercises.filter((x) => parseTechnique(x.notes).group !== g) }); }}>
                          Apagar exercícios do método</button>
                      </>}
                    </div>
                    <details className="pl-6 leading-none">
                      <summary className="cursor-pointer py-0.5 text-[10px] font-bold leading-none text-zinc-500">
                        Observação{e.notes.replace(/^\[\[ALT_TECHNIQUE:[^\]]+\]\]\s*\|?\s*/, "") ? `: ${e.notes.replace(/^\[\[ALT_TECHNIQUE:[^\]]+\]\]\s*\|?\s*/, "")}` : ""}
                      </summary>
                      <input value={e.notes.replace(/^\[\[ALT_TECHNIQUE:[^\]]+\]\]\s*\|?\s*/, "")}
                        onChange={(ev) => {
                          const marker = e.notes.match(/^\[\[ALT_TECHNIQUE:[^\]]+\]\]/)?.[0];
                          updEx(k, { notes: marker ? `${marker}${ev.target.value ? " | " + ev.target.value : ""}` : ev.target.value });
                        }}
                        placeholder="Observação para o aluno (ex.: cuidar do joelho)"
                        className="mt-1 w-full rounded border border-white/10 bg-[#151515] p-1.5 text-sm" />
                    </details>
                  </div>
                ))}
                {voicePreview.map((e, k) => (
                  <div key={"voz" + k} ref={k === 0 ? previewRef : undefined}
                    className="rounded-lg border-2 border-dashed border-[#facc15] bg-[#facc15]/10 p-2">
                    <p className="text-xs font-black text-[#facc15]">OUVINDO — ENTRANDO NA FICHA</p>
                    <p className="font-black text-[#facc15]">{(e.position ?? ((voiceCursor ?? active?.exercises.length ?? 0) + k)) + 1}º · {e.exercise}{e.technique ? ` · ${e.technique.toUpperCase()}` : ""}</p>
                    <p className="text-sm text-zinc-300">{e.sets} séries × {e.reps} repetições{e.load ? ` · ${e.load}` : ""} · descanso {e.rest}</p>
                  </div>
                ))}
                <datalist id="alt-exercicios">{EXERCISE_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
                <button onClick={() => updWorkout({ exercises: [...active.exercises, { exercise: "", sets: "3", reps: "12", load: "", rest: "60s", notes: "" }] })}
                  className="w-full rounded-lg border border-dashed border-white/25 p-2 text-sm font-bold">+ Exercício</button>
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-bold text-zinc-400">Observações do treino{active.notes ? `: ${active.notes}` : ""}</summary>
                <textarea value={active.notes} onChange={(e) => updWorkout({ notes: e.target.value })} rows={2}
                  placeholder="Observações do treino" className="mt-1 w-full rounded-lg border border-white/15 bg-black p-2 text-sm" />
              </details>
            </>
          ) : voicePreview.length ? (
            <div ref={previewRef} className="space-y-2">
              {voicePreview.map((e, k) => (
                <div key={"voz" + k} className="rounded-lg border-2 border-dashed border-[#facc15] bg-[#facc15]/10 p-2">
                  <p className="text-xs font-black text-[#facc15]">OUVINDO — ENTRANDO NA FICHA</p>
                  <p className="font-black text-[#facc15]">{(e.position ?? ((voiceCursor ?? active?.exercises.length ?? 0) + k)) + 1}º · {e.exercise}{e.technique ? ` · ${e.technique.toUpperCase()}` : ""}</p>
                  <p className="text-sm text-zinc-300">{e.sets} séries × {e.reps} repetições{e.load ? ` · ${e.load}` : ""} · descanso {e.rest}</p>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-zinc-400">Sem ficha ainda. Use a voz, um modelo pronto ou “+ Treino”.</p>}
          <button onClick={() => void save()} disabled={saving}
            className="sticky bottom-0 mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#facc15] p-2.5 text-base font-black text-black shadow-[0_-6px_16px_rgba(0,0,0,0.7)] disabled:opacity-50">
            {saving ? <Loader2 className="animate-spin" /> : <Save />} Salvar treino
          </button>
        </Card>
      )}

      {selected && doneLogs.length > 0 && (
        <details className="rounded-xl border border-white/10 bg-[#151515] p-3">
          <summary className="cursor-pointer text-sm font-extrabold">O que o aluno fez ({doneLogs.length})</summary>
          <div className="mt-2 space-y-1 text-sm">
            {doneLogs.slice(0, 20).map((l: any, i: number) => (
              <p key={i} className="flex justify-between rounded bg-black p-2">
                <span>{l.exercise_name}</span>
                <span className="text-zinc-400">{l.status}{l.load ? ` · ${l.load}kg` : ""}{l.reps ? ` · ${l.reps} reps` : ""} · {fmtDate(l.created_at)}</span>
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function AulasTab({ me, myClasses, allClasses, students, attendance }: any) {
  const qc = useQueryClient();
  const [openClass, setOpenClass] = useState<string | null>(null);
  const today = todayISO();
  const studentById = new Map(students.map((s: Student) => [s.id, s]));
  const presentToday = (className: string) => new Set(
    attendance.filter((a: any) => a.occurred_at.slice(0, 10) === today && a.source === "professor_app" && a.reason === `Aula: ${className}`)
      .map((a: any) => a.student_id),
  );
  const classCount = (studentId: string) =>
    attendance.filter((a: any) => a.student_id === studentId && a.source === "professor_app" && a.allowed).length;

  async function togglePresence(cls: any, studentId: string, present: boolean) {
    try {
      if (present) {
        toast.info("Presença já marcada hoje. Para corrigir, fale com a recepção.");
        return;
      }
      const { error } = await supabase.from("attendance").insert({
        student_id: studentId, direction: "entrada", allowed: true,
        source: "professor_app", reason: `Aula: ${cls.name}`, credential: null,
      });
      if (error) throw error;
      toast.success("Presença marcada.");
      qc.invalidateQueries({ queryKey: ["professor-attendance"] });
    } catch (e) { toast.error(errMsg(e)); }
  }
  const list = myClasses.length ? myClasses : allClasses;
  return (
    <div className="space-y-4">
      <Card title={myClasses.length ? "Minhas turmas" : "Turmas da academia"} icon={CalendarClock}>
        {list.length ? (
          <div className="space-y-2">
            {list.map((c: any) => {
              const members = (c.class_students ?? []).map((r: any) => studentById.get(r.student_id)).filter(Boolean) as Student[];
              const present = presentToday(c.name);
              const open = openClass === c.id;
              return (
                <div key={c.id} className="rounded-lg bg-black p-3">
                  <button onClick={() => setOpenClass(open ? null : c.id)} className="flex w-full items-center justify-between text-left">
                    <span><strong>{c.name}</strong>
                      <small className="block text-zinc-400">{c.modality} · {c.weekdays} · {String(c.start_time).slice(0, 5)}–{String(c.end_time).slice(0, 5)} · {members.length}/{c.capacity} alunos</small>
                    </span>
                    <span className="font-black text-[#facc15]">{present.size} hoje</span>
                  </button>
                  {open && (
                    <div className="mt-3 space-y-2">
                      {members.map((s) => {
                        const isPresent = present.has(s.id);
                        return (
                          <div key={s.id} className="flex items-center gap-3 rounded-lg bg-[#151515] p-2">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-bold">{s.name}</span>
                              <span className="block text-xs text-zinc-400">Matrícula {s.matricula} · {classCount(s.id)} aula(s) registradas</span>
                            </span>
                            <button onClick={() => void togglePresence(c, s.id, isPresent)}
                              className={"rounded-lg px-3.5 py-1.5 font-black " + (isPresent ? "bg-emerald-500 text-black" : "border border-white/20")}>
                              {isPresent ? "✓ Presente" : "Presença"}
                            </button>
                          </div>
                        );
                      })}
                      {members.length === 0 && <p className="text-sm text-zinc-400">Nenhum aluno vinculado a esta turma ainda (a recepção vincula em Turmas).</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : <p className="text-sm text-zinc-400">Aula da academia: <strong className="text-white">Muay Thai, terça e quinta às 19:30</strong>. A turma aparece aqui quando a recepção vincular os alunos em Turmas.</p>}
      </Card>
      <p className="text-center text-xs text-zinc-500">Presença com um toque. A contagem de aulas ajuda na graduação do Muay Thai.</p>
    </div>
  );
}

function MaisTab({ me, students, selected, onSelect, avisos, recados }: any) {
  const [section, setSection] = useState<"menu" | "avaliacao" | "mensagens">("menu");
  if (section === "avaliacao") return <AvaliacaoSection me={me} students={students} selected={selected} onSelect={onSelect} onBack={() => setSection("menu")} />;
  if (section === "mensagens") return <RecadosSection recados={recados} onBack={() => setSection("menu")} />;

  const items = [
    { id: "avaliacao" as const, label: "Avaliação física", hint: "Body Move · Pollock 7 dobras, medidas, fotos e evolução", icon: Ruler },
    { id: "mensagens" as const, label: "Recados da academia", hint: "Recados recebidos da recepção", icon: MessageCircle },
  ];
  return (
    <div className="space-y-2">
      {items.map(({ id, label, hint, icon: Icon }) => (
        <button key={id} onClick={() => setSection(id)}
          className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-[#151515] p-4 text-left">
          <Icon className="text-[#facc15]" />
          <span><strong className="block">{label}</strong><span className="text-xs text-zinc-400">{hint}</span></span>
        </button>
      ))}
      <button onClick={async () => {
        if (!("Notification" in window)) { toast.error("Este navegador não suporta notificações."); return; }
        const permission = await Notification.requestPermission();
        if (permission === "granted") {
          new Notification("ALT PROFESSOR", { body: `Você tem ${avisos.length} aviso(s) hoje: aulas e treinos vencendo.` });
          toast.success("Notificações ativadas neste celular.");
        } else toast.error("Notificação não permitida neste celular.");
      }} className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-[#151515] p-4 text-left">
        <Bell className="text-[#facc15]" />
        <span><strong className="block">Notificações</strong>
          <span className="text-xs text-zinc-400">Avisos de treinos vencendo, avaliações e recados ({avisos.length} hoje)</span></span>
      </button>
      <p className="pt-2 text-center text-xs text-zinc-500">
        Link do seu aplicativo: {typeof window !== "undefined" ? `${window.location.origin}/professor` : "/professor"} — adicione à tela inicial, sem Play Store.
      </p>
    </div>
  );
}

function BackButton({ onBack, title }: { onBack: () => void; title: string }) {
  return (
    <div className="mb-1 flex items-center gap-3">
      <button onClick={onBack} aria-label="Voltar" className="flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 font-bold text-[#facc15]"><ArrowLeft size={18} /> Voltar</button>
      <h2 className="text-lg font-extrabold">{title}</h2>
    </div>
  );
}

function AvaliacaoSection({ me, students, selected, onSelect, onBack }: any) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);
  // Protocolo Pollock de 7 dobras: sexo e idade vêm do cadastro do aluno
  // (dá para corrigir aqui), o cálculo aparece ao vivo e o percentual
  // calculado é o que salva em % de gordura.
  const [sexo, setSexo] = useState<PollockSex>("masculino");
  const [idade, setIdade] = useState("");
  const [medidas, setMedidas] = useState<SkinfoldMeasures>({});
  useEffect(() => {
    if (!selected) return;
    setSexo(/fem|mulher/i.test(selected.gender ?? "") ? "feminino" : "masculino");
    const age = ageFromBirthDate(selected.birth_date);
    setIdade(age ? String(age) : "");
    setMedidas({});
  }, [selected?.id]);
  const medianas = skinfoldMedians(medidas);
  const pollock = pollock7(pollockFromMedians(medianas), sexo, Number(idade) || 0,
    form.weight ? Number(form.weight.replace(",", ".")) : null);
  const { data: history = [] } = useQuery({
    queryKey: ["professor-assessments", selected?.id],
    enabled: !!selected?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("assessments").select("*")
        .eq("student_id", selected.id).order("assessed_at", { ascending: false }).limit(12);
      if (error) throw error;
      return data ?? [];
    },
  });
  const fields: [string, string][] = [
    ["weight", "Peso corporal (kg)"], ["height", "Altura (cm)"], ["body_fat", "Gordura (%)"],
    ["muscle_mass", "Peso magro — músculos+ossos+vísceras (kg)"], ["pescoco", "Pescoço (cm)"],
    ["chest", "Tórax (cm)"], ["waist", "Cintura (cm)"],
    ["abdomen", "Abdômen (cm)"], ["hip", "Quadril (cm)"], ["arm_right", "Braço dir. (cm)"],
    ["arm_left", "Braço esq. (cm)"], ["thigh_right", "Coxa dir. (cm)"], ["thigh_left", "Coxa esq. (cm)"],
    ["calf", "Panturrilha (cm)"],
  ];
  async function save(photo: File | null) {
    if (!selected) return;
    setSaving(true);
    try {
      let photoNote = "";
      if (photo) {
        const path = `avaliacoes/${selected.id}/${crypto.randomUUID()}-${photo.name}`;
        const { error: uploadError } = await supabase.storage.from("comunicados").upload(path, photo, { upsert: false });
        if (uploadError) throw uploadError;
        photoNote = ` [[ALT_FOTO:${path}]]`;
      }
      const n = (k: string) => form[k] ? Number(form[k].replace(",", ".")) : null;
      const pescoco = n("pescoco");
      const dobras7 = Object.fromEntries(Object.entries(pollockFromMedians(medianas)).map(([k, v]) => [k, v ?? ""]));
      const pollockNote = pollock
        ? `Pollock 7 dobras (${sexo}, ${idade} anos): ${BODYMOVE_SKINFOLDS.map(([key, label]) => `${label} ${medianas[key] ?? "—"}mm`).join(", ")} · soma ${pollock.soma}mm · densidade ${pollock.densidade} · ${pollock.percentualGordura}% de gordura${pollock.massaMagra ? ` · massa magra ${pollock.massaMagra}kg` : ""}. [[ALT_POLLOCK7:${JSON.stringify({ sexo, idade: Number(idade), dobras: dobras7, soma: pollock.soma, densidade: pollock.densidade, percentualGordura: pollock.percentualGordura, pescoco })}]]`
        : pescoco ? `[[ALT_NECK:${pescoco}]]` : "";
      const percentualSalvar = pollock?.percentualGordura ?? n("body_fat");
      const bodyMoveNote = bodyMoveMarker({
        ombro: n("ombro"), antebracoDireito: n("forearm_right"), antebracoEsquerdo: n("forearm_left"),
        panturrilhaDireita: n("calf_right"), panturrilhaEsquerda: n("calf_left"),
        padrao: (form.padrao ?? "Pollock") === "Outro" ? (form.padrao_outro?.trim() || "Outro") : (form.padrao ?? "Pollock"),
        medidas: Object.fromEntries(BODYMOVE_SKINFOLDS.map(([key]) => [key, [0, 1, 2].map((i) => { const v = medidas[key]?.[i]; return v === "" || v == null ? null : Number(String(v).replace(",", ".")); })])),
        medianas, composicao: bodyComposition(n("weight"), percentualSalvar, sexo),
      });
      const payload: Record<string, unknown> = {
        student_id: selected.id, assessed_at: todayISO(), created_by: me.id,
        notes: `${form.notes ?? ""}${pollockNote ? ` ${pollockNote}` : ""} ${bodyMoveNote}${photoNote}`.trim() || null,
      };
      for (const [key] of fields) {
        if (key === "pescoco") continue; // sem coluna: vai no marcador da observação
        const value = form[key]?.replace(",", ".");
        payload[key] = value ? Number(value) : null;
      }
      if (pollock) {
        payload.body_fat = pollock.percentualGordura;
        if (pollock.massaMagra && !payload.muscle_mass) payload.muscle_mass = pollock.massaMagra;
      }
      if (payload.calf == null) payload.calf = n("calf_right") ?? n("calf_left");
      const { error } = await supabase.from("assessments").insert(payload as never);
      if (error) throw error;
      toast.success("Avaliação salva. Próxima em 90 dias — o aviso aparece na tela Hoje.");
      setForm({}); setMedidas({});
      qc.invalidateQueries({ queryKey: ["professor-assessments", selected.id] });
      qc.invalidateQueries({ queryKey: ["professor-assessments-meta"] });
    } catch (e) { toast.error(errMsg(e)); } finally { setSaving(false); }
  }
  const weights = [...history].reverse().filter((h: any) => h.weight);
  const maxWeight = Math.max(...weights.map((h: any) => Number(h.weight)), 1);
  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} title="Avaliação física" />
      <Card title="Aluno" icon={Ruler}>
        <select value={selected?.id ?? ""} onChange={(e) => onSelect(students.find((s: Student) => s.id === e.target.value) ?? null)}
          className="w-full rounded-lg border border-white/15 bg-black p-3">
          <option value="">Escolha o aluno…</option>
          {students.map((s: Student) => <option key={s.id} value={s.id}>{s.matricula} — {s.name}</option>)}
        </select>
        {selected && (
          <div data-assessment-form onKeyDown={handleAssessmentEnter}>
            <div className="mt-3"><AssessmentVoiceButton variant="dark" /></div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {fields.map(([key, label]) => (
                <label key={key} className="text-xs text-zinc-400">{label}
                  <input inputMode="decimal" value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-white/15 bg-black p-2.5 text-white" />
                </label>
              ))}
            </div>
            <div className="mt-2 rounded-xl border border-[#facc15]/30 bg-black p-2.5">
              <p className="font-extrabold">Body Move · Protocolo Pollock — 7 dobras cutâneas</p>
              <p className="mt-0.5 text-xs text-zinc-400">Dobras em 1ª/2ª/3ª medida com mediana abaixo. Peso magro = músculos + ossos + vísceras. Enter vai ao próximo campo.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="text-xs text-zinc-400">Sexo
                  <select value={sexo} onChange={(e) => setSexo(e.target.value as PollockSex)}
                    className="mt-1 w-full rounded-lg border border-white/15 bg-[#151515] p-2.5 text-white">
                    <option value="masculino">Masculino</option>
                    <option value="feminino">Feminino</option>
                  </select>
                </label>
                <label className="text-xs text-zinc-400">Idade (anos)
                  <input inputMode="numeric" value={idade} onChange={(e) => setIdade(e.target.value.replace(/\D/g, ""))}
                    placeholder="Idade" className="mt-1 w-full rounded-lg border border-white/15 bg-[#151515] p-2.5 text-white" />
                </label>
              </div>
              {pollock ? (
                <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
                  {[[`${pollock.soma} mm`, "soma das dobras"], [String(pollock.densidade), "densidade corporal"],
                    [`${pollock.percentualGordura}%`, "gordura corporal"],
                    [pollock.massaMagra ? `${pollock.massaMagra} kg` : "—", "massa magra"]].map(([value, label]) => (
                    <div key={label} className="rounded-lg bg-[#151515] p-2.5">
                      <p className="text-xl font-black text-[#facc15]">{value}</p>
                      <p className="text-[11px] text-zinc-400">{label}</p>
                    </div>
                  ))}
                </div>
              ) : null}
              {pollock && (() => { const par = bodyFatParameter(pollock.percentualGordura, sexo); return (
                <p className="mt-2 rounded-lg bg-[#151515] p-2.5 text-sm">
                  Onde está: <strong className="text-[#facc15]">{par.atual.label}</strong> ({pollock.percentualGordura}%).
                  Onde deveria estar (corpo atlético): <strong>{par.atletico.min}% a {par.atletico.max}%</strong>
                  {par.dentroDoAtletico ? " — já está nessa faixa." : par.faltam > 0 ? ` — faltam ${par.faltam} pontos.` : "."}
                  {" "}O aluno só visualiza o resultado no aplicativo dele.
                </p>); })()}
              {(() => {
                const n = (k: string) => form[k] ? Number(form[k].replace(",", ".")) : null;
                const imc = bmi(n("weight"), n("height"));
                const rcq = waistHipRatio(n("waist"), n("hip"));
                const ideal = idealWeightRange(n("height"));
                if (imc == null && rcq == null && !ideal) return null;
                return (
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded-lg bg-[#151515] p-2.5"><p className="text-xl font-black text-[#facc15]">{imc != null ? imc : "—"}</p><p className="text-[11px] text-zinc-400">IMC{imc != null ? ` · ${bmiLabel(imc)}` : ""}</p></div>
                    <div className="rounded-lg bg-[#151515] p-2.5"><p className="text-xl font-black text-[#facc15]">{rcq != null ? rcq.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "—"}</p><p className="text-[11px] text-zinc-400">cintura/quadril{rcq != null ? ` · ${waistHipLabel(rcq, sexo)}` : ""}</p></div>
                    <div className="rounded-lg bg-[#151515] p-2.5"><p className="text-xl font-black text-[#facc15]">{ideal ? `${ideal.min}–${ideal.max} kg` : "—"}</p><p className="text-[11px] text-zinc-400">peso ideal (IMC)</p></div>
                  </div>
                );
              })()}
              {!pollock && (
                <p className="mt-3 text-sm text-zinc-400">Preencha as dobras (pelo menos duas medidas de cada) e a idade para ver o cálculo{pollock === null && !form.weight ? " (informe o peso acima para massa magra/gorda)" : ""}.</p>
              )}
            </div>
            <div className="mt-2">
              <BodyMoveFields variant="dark" extra={form} measures={medidas} onMeasures={setMedidas}
                onExtra={(key, v) => setForm({ ...form, [key]: v })} />
            </div>
            <div className="mt-2">
              <BodyCompositionPanel variant="dark" sexo={sexo}
                peso={form.weight ? Number(form.weight.replace(",", ".")) : null}
                percentual={pollock?.percentualGordura ?? (form.body_fat ? Number(form.body_fat.replace(",", ".")) : null)} />
            </div>
            <textarea value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2}
              placeholder="Observações da avaliação" className="mt-3 w-full rounded-lg border border-white/15 bg-black p-3" />
            <label className="mt-3 block cursor-pointer rounded-lg border border-dashed border-white/25 p-3 text-center font-bold">
              📷 Foto de evolução (com autorização do aluno)
              <input type="file" accept="image/*" className="hidden" disabled={saving}
                onChange={(e) => { const f = e.target.files?.[0] ?? null; void save(f); e.target.value = ""; }} />
            </label>
            <button onClick={() => void save(null)} disabled={saving} data-assessment-save
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#facc15] p-4 font-black text-black disabled:opacity-50">
              {saving ? <Loader2 className="animate-spin" /> : <Save />} Salvar avaliação
            </button>
          </div>
        )}
      </Card>
      {selected && history.length > 0 && (
        <Card title="Evolução" icon={ClipboardList}>
          {weights.length > 1 && (
            <div className="mb-3 flex h-24 items-end gap-1">
              {weights.map((h: any) => (
                <div key={h.id} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-[10px] text-zinc-400">{h.weight}kg</span>
                  <div className="w-full rounded-t bg-[#facc15]" style={{ height: `${Math.max(12, (Number(h.weight) / maxWeight) * 64)}px` }} />
                  <span className="text-[10px] text-zinc-500">{fmtDate(h.assessed_at).slice(0, 5)}</span>
                </div>
              ))}
            </div>
          )}
          {history.length > 1 && (() => {
            const atual: any = history[0]; const anterior: any = history[1];
            const d = (k: string) => atual[k] != null && anterior[k] != null ? Number(atual[k]) - Number(anterior[k]) : null;
            const somaAtual = parsePollockNote(atual.notes)?.soma; const somaAnterior = parsePollockNote(anterior.notes)?.soma;
            const linhas: [string, number | null, string, boolean][] = [
              ["Peso corporal", d("weight"), "kg", false], ["% de gordura", d("body_fat"), "pontos", true],
              ["Massa magra", d("muscle_mass"), "kg", false], ["Cintura", d("waist"), "cm", true],
              ["Abdômen", d("abdomen"), "cm", true], ["Quadril", d("hip"), "cm", true],
              ["Soma das 7 dobras", somaAtual != null && somaAnterior != null ? somaAtual - somaAnterior : null, "mm", true],
              ...((): [string, number | null, string, boolean][] => {
                const a = parseBodyMoveNote(atual.notes); const b = parseBodyMoveNote(anterior.notes);
                const dd = (x?: number | null, y?: number | null) => x != null && y != null ? x - y : null;
                return [
                  ["Massa gorda", dd(a?.composicao?.pesoGordo, b?.composicao?.pesoGordo), "kg", true],
                  ["Ombro", dd(a?.ombro, b?.ombro), "cm", false],
                  ["Antebraço dir.", dd(a?.antebracoDireito, b?.antebracoDireito), "cm", false],
                  ["Antebraço esq.", dd(a?.antebracoEsquerdo, b?.antebracoEsquerdo), "cm", false],
                  ["Panturrilha dir.", dd(a?.panturrilhaDireita, b?.panturrilhaDireita), "cm", false],
                  ["Panturrilha esq.", dd(a?.panturrilhaEsquerda, b?.panturrilhaEsquerda), "cm", false],
                ];
              })(),
            ];
            if (!linhas.some(([, v]) => v != null)) return null;
            return (
              <div className="mb-3 rounded-lg bg-black p-3">
                <p className="text-sm font-bold">Comparativo Body Move — última × anterior ({fmtDate(anterior.assessed_at)} → {fmtDate(atual.assessed_at)})</p>
                <ul className="mt-1.5 space-y-1 text-sm">
                  {linhas.map(([label, v, unit, menorMelhor]) => v == null ? null : (
                    <li key={label} className="flex justify-between"><span className="text-zinc-300">{label}</span>
                      <strong className={v === 0 ? "text-zinc-400" : (v < 0) === menorMelhor ? "text-emerald-400" : "text-amber-300"}>{v > 0 ? "+" : ""}{v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} {unit}</strong></li>
                  ))}
                </ul>
              </div>
            );
          })()}
          <div className="space-y-1 text-sm">
            {history.map((h: any) => (
              <p key={h.id} className="rounded bg-black p-2">
                {fmtDate(h.assessed_at)}{h.weight ? ` · ${h.weight} kg` : ""}{h.body_fat ? ` · ${h.body_fat}% gordura` : ""}
                {parseNeckCm(h.notes) ? ` · pescoço ${parseNeckCm(h.notes)} cm` : ""}
                {h.waist ? ` · cintura ${h.waist} cm` : ""}
              </p>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">Próxima avaliação sugerida: {fmtDate(new Date(Date.now() + 90 * 86400000).toISOString())}.</p>
        </Card>
      )}
    </div>
  );
}

function RecadosSection({ recados, onBack }: any) {
  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} title="Recados da academia" />
      <Card title="Recados recebidos" icon={Bell}>
        {recados.length ? (
          <div className="max-h-96 space-y-1.5 overflow-y-auto pr-0.5">{recados.map((r: any) => (
            <article key={r.id} className="rounded-lg bg-black p-3">
              <p className="font-bold">{r.title}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-300">{r.parsed.text}</p>
            </article>
          ))}</div>
        ) : <p className="text-sm text-zinc-400">Nenhum recado da academia para você.</p>}
      </Card>
      <p className="text-center text-xs text-zinc-500">
        Para o aluno, a mensagem é automática: ao salvar a nova periodização, ele recebe o aviso com seu nome no aplicativo.
      </p>
    </div>
  );
}


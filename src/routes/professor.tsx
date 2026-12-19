import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  BadgeCheck, Bell, CalendarClock, ClipboardList, Dumbbell, Home, LayoutGrid,
  Loader2, LogOut, MessageCircle, Music, Ruler, Save, Search,
  Trash2, Unlock, UserRound, Users,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { staffSignIn } from "@/lib/staff.functions";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { todayISO } from "@/lib/access";
import { errMsg } from "@/lib/format";
import {
  altMessageBody, parseAltMessage, parseVoiceWorkoutBatch, stripWorkoutMarkers,
  withWorkoutValidity, workoutValidity, type VoiceExercise,
} from "@/lib/professor";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { PartnerCheckins } from "@/components/app/PartnerCheckins";
import { GymMusicRemote } from "@/components/app/GymMusic";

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
const STUDENT_COLS = "id,name,matricula,status,photo_url,medical_notes,notes,birth_date,created_at";

interface Student {
  id: string; name: string; matricula: number; status: string;
  photo_url: string | null; medical_notes: string | null; notes: string | null;
  birth_date: string | null; created_at: string;
}
interface Ex { exercise: string; sets: string; reps: string; load: string; rest: string; notes: string }
interface WorkoutDraft { letter: string; name: string; notes: string; validUntil: string; exercises: Ex[] }

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const daysAgo = (iso: string | null | undefined) =>
  iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : 9999;

function ProfessorApp() {
  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);
  const [me, setMe] = useState<{ id: string; name: string; cargo: string; isAdmin: boolean } | null>(null);
  const [checking, setChecking] = useState(true);

  async function loadMe() {
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user || user.app_metadata?.["kind"] === "student") { setMe(null); setChecking(false); return; }
    const [profile, roles] = await Promise.all([
      supabase.from("profiles").select("full_name,cargo,active").eq("id", user.id).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", user.id),
    ]);
    const roleList = (roles.data ?? []).map((r) => r.role);
    if (!profile.data || profile.data.active !== true || (!roleList.includes("admin") && !roleList.includes("staff"))) {
      setMe(null); setChecking(false); return;
    }
    setMe({
      id: user.id,
      name: profile.data.full_name || "Professor",
      cargo: profile.data.cargo ?? "",
      isAdmin: roleList.includes("admin"),
    });
    setChecking(false);
  }
  useEffect(() => { void loadMe(); }, []);

  if (checking) return (
    <main className="flex min-h-screen items-center justify-center bg-[#080808] text-white">
      <Loader2 className="animate-spin text-[#facc15]" size={36} />
    </main>
  );
  if (!me) return <ProfessorLogin onSignedIn={() => void loadMe()} />;
  return <ProfessorHome me={me} onLogout={async () => { await supabase.auth.signOut(); setMe(null); }} />;
}

function ProfessorLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const signInFn = useServerFn(staffSignIn);
  const [selected, setSelected] = useState<{ id: string; full_name: string; cargo: string } | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: team = [] } = useQuery({
    queryKey: ["professor-login-team"],
    queryFn: async () => {
      const { data } = await supabase.rpc("login_staff_list");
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
      onSignedIn();
    } catch (err) {
      toast.error(errMsg(err).includes("Invalid login") ? "Senha incorreta." : errMsg(err));
    } finally { setBusy(false); }
  }

  return (
    <main className="min-h-screen bg-[#080808] px-4 py-10 text-white">
      <div className="mx-auto max-w-md">
        <div className="text-center">
          <img src={shark} alt="Mascote ALT FITNESS" className="mx-auto h-24 w-24 object-contain" />
          <h1 className="mt-2 text-3xl font-black">ALT <span className="text-[#facc15]">PROFESSOR</span></h1>
          <p className="mt-1 text-sm text-zinc-400">Escolha seu nome e digite sua senha de 6 dígitos.</p>
        </div>
        {!selected ? (
          <div className="mt-6 grid gap-2">
            {team.map((t) => (
              <button key={t.id} onClick={() => { setSelected(t); setPassword(""); }}
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#151515] p-4 text-left font-bold">
                <UserRound className="text-[#facc15]" /> {t.full_name}
                <span className="ml-auto text-xs font-normal text-zinc-400">{t.cargo}</span>
              </button>
            ))}
            {team.length === 0 && <p className="text-center text-sm text-zinc-400">Carregando professores…</p>}
          </div>
        ) : (
          <form onSubmit={login} className="mt-6 space-y-3 rounded-xl border border-white/10 bg-[#151515] p-4">
            <p className="font-bold">{selected.full_name}
              <button type="button" className="ml-3 text-sm font-normal text-[#facc15]" onClick={() => setSelected(null)}>Trocar</button>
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
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [onlyMine, setOnlyMine] = useState(true);
  const [search, setSearch] = useState("");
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

  const myClasses = classes.filter((c) => c.instructor_id === me.id);
  const visibleStudents = useMemo(() => {
    const base = onlyMine && myStudentIds.length ? students.filter((s) => myStudentIds.includes(s.id)) : students;
    const t = search.trim().toLowerCase();
    if (!t) return base;
    return base.filter((s) => s.name.toLowerCase().includes(t) || String(s.matricula).includes(t));
  }, [students, myStudentIds, onlyMine, search]);

  const lastSeen = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of attendance) {
      if (a.student_id && a.allowed && !map.has(a.student_id)) map.set(a.student_id, a.occurred_at);
    }
    return map;
  }, [attendance]);
  const todayAttendance = attendance.filter((a) => a.occurred_at.slice(0, 10) === today && a.allowed);
  const todayStudentIds = [...new Set(todayAttendance.map((a) => a.student_id).filter(Boolean))] as string[];
  const weekday = WEEKDAYS[new Date().getDay()];
  const todayClasses = myClasses.filter((c) => (c.weekdays ?? "").split(/[,\s]+/).some((d) => d.startsWith(weekday)));

  const avisos = useMemo(() => {
    const list: { student: Student; text: string }[] = [];
    const scope = onlyMine && myStudentIds.length ? students.filter((s) => myStudentIds.includes(s.id)) : students;
    for (const s of scope) {
      const seen = lastSeen.get(s.id);
      if (seen && daysAgo(seen) >= 7) list.push({ student: s, text: `Sem treinar há ${daysAgo(seen)} dias` });
      const w = workoutsMeta.filter((x) => x.student_id === s.id);
      const validity = w.map((x) => workoutValidity(x.notes)).filter(Boolean).sort()[0];
      if (validity && daysAgo(validity) >= -7) list.push({ student: s, text: `Treino vencendo em ${fmtDate(validity)}` });
      else if (w.length && Math.min(...w.map((x) => daysAgo(x.created_at))) > 60) list.push({ student: s, text: "Ficha de treino com mais de 60 dias" });
      const lastAssessment = assessmentsMeta.find((a) => a.student_id === s.id)?.assessed_at;
      if (lastAssessment && daysAgo(lastAssessment) > 90) list.push({ student: s, text: `Avaliação vencida (última em ${fmtDate(lastAssessment)})` });
      if (s.birth_date && s.birth_date.slice(5) === today.slice(5)) list.push({ student: s, text: "Aniversariante de hoje 🎂" });
    }
    return list.slice(0, 40);
  }, [students, myStudentIds, onlyMine, lastSeen, workoutsMeta, assessmentsMeta, today]);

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
    <main className="min-h-screen bg-[#080808] pb-20 text-white">
      <header className="bg-[#111] px-4 pb-3 pt-3">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <img src={shark} alt="Mascote ALT FITNESS" className="h-11 w-11 object-contain" />
          <div className="min-w-0">
            <p className="truncate text-base font-black leading-tight">{me.name}</p>
            <p className="text-xs text-zinc-400">ALT PROFESSOR · {me.cargo || "Professor"}</p>
          </div>
          <button onClick={onLogout} className="ml-auto flex items-center gap-1 rounded-lg border border-white/15 px-3 py-2 text-sm font-bold">
            <LogOut size={16} /> Sair
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-3 px-3 py-3">
        {tab === "hoje" && (
          <HojeTab
            me={me} todayClasses={todayClasses} classes={classes}
            todayStudents={students.filter((s) => todayStudentIds.includes(s.id))}
            avisos={avisos} recados={recados} onOpenStudent={openStudent}
            onGoAulas={() => setTab("aulas")}
          />
        )}
        {tab === "alunos" && (
          <AlunosTab
            me={me} students={visibleStudents} allCount={students.length} myCount={myStudentIds.length}
            onlyMine={onlyMine} setOnlyMine={setOnlyMine} search={search} setSearch={setSearch}
            selected={selectedStudent} onSelect={setSelectedStudent} lastSeen={lastSeen}
            onGoTreino={(s) => openStudent(s, "treino")}
          />
        )}
        {tab === "treino" && (
          <TreinoTab me={me} students={visibleStudents} selected={selectedStudent} onSelect={setSelectedStudent} />
        )}
        {tab === "aulas" && (
          <AulasTab me={me} myClasses={myClasses} allClasses={classes} students={students} attendance={attendance} />
        )}
        {tab === "mais" && (
          <MaisTab me={me} students={visibleStudents} selected={selectedStudent} onSelect={setSelectedStudent}
            myClasses={myClasses} attendance={attendance} avisos={avisos} recados={recados}
            onOpenStudent={openStudent} />
        )}
      </div>

      <nav className="fixed inset-x-0 bottom-0 border-t border-white/10 bg-[#111]">
        <div className="mx-auto grid max-w-3xl grid-cols-5">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)}
              className={"relative flex flex-col items-center gap-1 py-3 text-[11px] font-bold " + (tab === id ? "text-[#facc15]" : "text-zinc-400")}>
              <Icon size={21} />{label}
              {id === "hoje" && avisos.length > 0 && (
                <span className="absolute right-3 top-1 rounded-full bg-red-500 px-1.5 text-[10px] font-black text-white">{avisos.length}</span>
              )}
            </button>
          ))}
        </div>
      </nav>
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

function MessageStudentButton({ me, student, hint }: { me: any; student: Student; hint?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const firstName = student.name.split(" ")[0];
  async function send() {
    if (!text.trim()) return;
    setSending(true);
    try {
      await sendAltMessage({ kind: "aluno", studentId: student.id },
        `Mensagem do professor ${me.name.split(" ")[0]}`, text.trim(), me.id);
      toast.success(`Mensagem enviada para o aplicativo de ${firstName}.`);
      setText("");
      setOpen(false);
    } catch (e) { toast.error(errMsg(e)); } finally { setSending(false); }
  }
  if (!open) return (
    <button onClick={() => { setOpen(true); setText(`Oi, ${firstName}! Sentimos sua falta na academia. ${hint ? hint + ". " : ""}Volta a treinar com a gente — qualquer dúvida, me chama aqui pelo aplicativo.`); }}
      className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-2.5 text-sm font-black text-black">
      <MessageCircle size={16} /> Mandar mensagem para {firstName} no app
    </button>
  );
  return (
    <div className="rounded-lg border border-[#facc15]/40 bg-black p-3">
      <p className="mb-2 text-sm font-bold">Mensagem para {student.name} <span className="font-normal text-zinc-400">(vai para o app do aluno, sem WhatsApp)</span></p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} autoFocus
        className="w-full rounded-lg border border-white/15 bg-[#151515] p-3 outline-none" />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button onClick={() => setOpen(false)} className="rounded-lg border border-white/20 p-3 font-bold">Cancelar</button>
        <button onClick={() => void send()} disabled={sending || !text.trim()}
          className="rounded-lg bg-[#facc15] p-3 font-black text-black disabled:opacity-50">
          {sending ? "Enviando…" : "Enviar para o app do aluno"}
        </button>
      </div>
    </div>
  );
}

function HojeTab({ me, todayClasses, classes, todayStudents, avisos, recados, onOpenStudent, onGoAulas }: any) {
  const [releasing, setReleasing] = useState(false);
  async function release() {
    setReleasing(true);
    try {
      const r = await releaseTurnstileSmart();
      toast.success(r.confirmed ? "Catraca liberada pela recepção." : "Pedido enviado. A recepção ainda não confirmou — confira o computador ligado.");
    } catch (e) { toast.error(errMsg(e)); } finally { setReleasing(false); }
  }
  return (
    <>
      {/* O que mais usa, tudo na primeira tela, sem rolar: check-ins
          compactos lado a lado e LIBERAR CATRACA logo abaixo. */}
      <Card title="Check-ins e catraca" icon={BadgeCheck}>
        <PartnerCheckins validatorName={me.name} compact />
        <button onClick={() => void release()} disabled={releasing}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#facc15] p-3.5 text-base font-black text-black disabled:opacity-50">
          {releasing ? <Loader2 className="animate-spin" size={20} /> : <Unlock size={20} />} LIBERAR CATRACA
        </button>
      </Card>

      <Card title="Música da academia" icon={Music}>
        <GymMusicRemote byName={me.name} />
      </Card>

      <Card title="Aulas de hoje" icon={CalendarClock}>
        {todayClasses.length ? (
          <div className="space-y-2">
            {todayClasses.map((c: any) => (
              <button key={c.id} onClick={onGoAulas} className="flex w-full items-center justify-between rounded-lg bg-black p-2.5 text-left">
                <span><strong>{c.name}</strong><small className="block text-zinc-400">{c.modality} · {c.weekdays}</small></span>
                <span className="font-black text-[#facc15]">{String(c.start_time).slice(0, 5)}</span>
              </button>
            ))}
          </div>
        ) : <p className="text-sm text-zinc-400">Nenhuma aula sua hoje{classes.length ? " (suas turmas aparecem na aba Aulas)" : ""}.</p>}
      </Card>

      <Card title={`Na academia hoje (${todayStudents.length})`} icon={Users}>
        {todayStudents.length ? (
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">{todayStudents.slice(0, 30).map((s: Student) => (
            <StudentRow key={s.id} s={s} hint="treinou hoje" onClick={() => onOpenStudent(s)} />
          ))}</div>
        ) : <p className="text-sm text-zinc-400">Ninguém passou na catraca ainda hoje.</p>}
      </Card>

      {recados.length > 0 && (
        <Card title="Recados da academia" icon={MessageCircle}>
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">{recados.map((r: any) => (
            <article key={r.id} className="rounded-lg bg-black p-3">
              <p className="font-bold">{r.title}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-300">{r.parsed.text}</p>
            </article>
          ))}</div>
        </Card>
      )}

      <Card title={`Avisos (${avisos.length})`} icon={Bell}>
        {avisos.length ? (
          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-0.5">{avisos.map((a: any, i: number) => (
            <div key={i} className="space-y-2">
              <StudentRow s={a.student} hint={a.text} onClick={() => onOpenStudent(a.student)} />
              {a.text.startsWith("Sem treinar") && (
                <MessageStudentButton me={me} student={a.student} hint={a.text} />
              )}
            </div>
          ))}</div>
        ) : <p className="text-sm text-zinc-400">Nenhum aviso: treinos, avaliações e frequência em dia.</p>}
      </Card>
      <p className="text-center text-xs text-zinc-500">Olá, {me.name.split(" ")[0]}. Você não vê contas nem valores aqui — só o trabalho com os alunos.</p>
    </>
  );
}

function AlunosTab({ me, students, allCount, myCount, onlyMine, setOnlyMine, search, setSearch, selected, onSelect, lastSeen, onGoTreino }: any) {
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
        {students.slice(0, 200).map((s: Student) => {
          const seen = lastSeen.get(s.id);
          return <StudentRow key={s.id} s={s}
            hint={seen ? (daysAgo(seen) === 0 ? "treinou hoje" : `último treino há ${daysAgo(seen)} dia(s)`) : "sem frequência recente"}
            onClick={() => onSelect(s)} />;
        })}
        {students.length === 0 && <p className="text-sm text-zinc-400">Nenhum aluno encontrado.</p>}
      </div>
    </Card>
  );
}

function StudentProfile({ me, student, onBack, onGoTreino }: any) {
  const qc = useQueryClient();
  const [message, setMessage] = useState("");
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
      const [sessions, assessments, attendance] = await Promise.all([
        supabase.from("workout_sessions").select("id,letter,workout_name,status,started_at,finished_at")
          .eq("student_id", student.id).order("started_at", { ascending: false }).limit(10),
        supabase.from("assessments").select("id,assessed_at,weight,body_fat")
          .eq("student_id", student.id).order("assessed_at", { ascending: false }).limit(5),
        supabase.from("attendance").select("id,occurred_at,direction,allowed,source,reason")
          .eq("student_id", student.id).order("occurred_at", { ascending: false }).limit(15),
      ]);
      return { sessions: sessions.data ?? [], assessments: assessments.data ?? [], attendance: attendance.data ?? [] };
    },
  });
  const active = enrollments.find((e: any) => e.status === "ativa") ?? enrollments[0];

  async function sendMessage() {
    if (!message.trim()) return;
    setSending(true);
    try {
      await sendAltMessage({ kind: "aluno", studentId: student.id },
        `Mensagem do professor ${me.name.split(" ")[0]}`, message.trim(), me.id);
      toast.success("Mensagem enviada para o aplicativo do aluno.");
      setMessage("");
    } catch (e) { toast.error(errMsg(e)); } finally { setSending(false); }
  }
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
      <button onClick={onBack} className="font-bold text-[#facc15]">← Voltar aos alunos</button>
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
        <p className="mt-2 text-center text-xs text-zinc-500">Contato pessoal do aluno não é exibido aqui. Fale com ele pelo aplicativo.</p>
      </Card>

      <Card title="Mensagem para o aluno" icon={MessageCircle}>
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3}
          placeholder="Ex.: Não esquece o treino de pernas hoje. Qualquer dúvida, me chama aqui no aplicativo."
          className="w-full rounded-lg border border-white/15 bg-black p-3 outline-none" />
        <button onClick={() => void sendMessage()} disabled={sending || !message.trim()}
          className="mt-2 w-full rounded-lg bg-[#facc15] p-3 font-black text-black disabled:opacity-50">
          Enviar para o app do aluno
        </button>
      </Card>

      <Card title="Precisa de atenção" icon={Bell}>
        <textarea value={attention} onChange={(e) => setAttention(e.target.value)} rows={2}
          placeholder="Ex.: reclamando de dor no joelho, sumiu há 2 semanas…"
          className="w-full rounded-lg border border-white/15 bg-black p-3 outline-none" />
        <button onClick={() => void markAttention()} disabled={sending || !attention.trim()}
          className="mt-2 w-full rounded-lg border border-amber-400/50 p-3 font-bold text-amber-300 disabled:opacity-50">
          Marcar para o administrador
        </button>
      </Card>

      <Card title="Últimos treinos e frequência" icon={ClipboardList}>
        <div className="space-y-1 text-sm">
          {(history as any).sessions?.map((s: any) => (
            <p key={s.id} className="rounded bg-black p-2">Treino {s.letter} {s.workout_name} · {s.status} · {fmtDate(s.started_at)}</p>
          ))}
          {(history as any).attendance?.slice(0, 8).map((a: any) => (
            <p key={a.id} className="rounded bg-black p-2 text-zinc-300">
              {new Date(a.occurred_at).toLocaleString("pt-BR")} · {a.direction} · {a.allowed ? "liberado" : "bloqueado"}{a.reason ? ` · ${a.reason}` : ""}
            </p>
          ))}
          {!(history as any).sessions?.length && !(history as any).attendance?.length && (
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

function TreinoTab({ me, students, selected, onSelect }: any) {
  const qc = useQueryClient();
  const [plan, setPlan] = useState<WorkoutDraft[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  // Exercício sendo ditado: aparece na ficha ao vivo, enquanto ele fala,
  // antes mesmo de a frase fechar. Ao fechar, entra de verdade nos campos.
  const [voicePreview, setVoicePreview] = useState<VoiceExercise[]>([]);
  const [lastAdded, setLastAdded] = useState(-1);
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
        if (!planNow.length) { toast.error("A ficha ainda não tem exercício."); continue; }
        const idx = Math.min(idxNow, planNow.length - 1);
        const list = planNow[idx].exercises;
        if (!list.length) { toast.error("A ficha ainda não tem exercício."); continue; }
        if (cmd.type === "focus") {
          const at = resolvePos(cmd.index, list.length);
          if (at < 0 || at >= list.length) { toast.error(`Não achei esse exercício. A ficha tem ${list.length}.`); continue; }
          focusIdx = at;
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
          focusIdx = Math.min(at, list.length - 2);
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
        cleared = true;
        continue;
      }
      if (cmd.type !== "exercise") continue;
      if (!planNow.length) planNow = [{ letter: "A", name: "Treino A", notes: "", validUntil: "", exercises: [] }];
      const idx = Math.min(idxNow, planNow.length - 1);
      const notes = cmd.exercise.technique ? `[[ALT_TECHNIQUE:${cmd.exercise.technique}:${group}]]` : "";
      const { technique: _t, ...exercise } = cmd.exercise;
      lastIdx = planNow[idx].exercises.length;
      planNow = planNow.map((w, i) => i === idx ? { ...w, exercises: [...w.exercises, { ...exercise, notes }] } : w);
      added++;
      toast.success(`${exercise.exercise} ${exercise.sets}×${exercise.reps}${exercise.load ? " " + exercise.load : ""}${cmd.exercise.technique ? " · " + cmd.exercise.technique.toUpperCase() : ""}`);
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
    if (!data?.length) { toast.error("Esse aluno não tem ficha ativa para copiar."); return; }
    if (plan.length && !confirm("Copiar substitui a ficha que está sendo editada. Continuar?")) return;
    setPlan(data.map((w: any) => ({
      letter: w.letter, name: w.name, notes: stripWorkoutMarkers(w.notes),
      validUntil: workoutValidity(w.notes) ?? "",
      exercises: [...(w.workout_exercises ?? [])].sort((a: any, b: any) => a.sort_order - b.sort_order)
        .map((e: any) => ({ exercise: e.exercise, sets: e.sets, reps: e.reps, load: e.load, rest: e.rest, notes: e.notes ?? "" })),
    })));
    toast.success("Ficha copiada. Ajuste e salve.");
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
      toast.success("Treino salvo. O aluno já visualiza no aplicativo dele.");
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

  return (
    <div className="space-y-4">
      <Card title="Treino do aluno" icon={Dumbbell}>
        <select value={selected?.id ?? ""} onChange={(e) => onSelect(students.find((s: Student) => s.id === e.target.value) ?? null)}
          className="w-full rounded-lg border border-white/15 bg-black p-3">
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
              className="mt-3 w-full p-4 text-lg"
              heardClassName="text-sm text-zinc-300"
            />
            <p className="mt-2 text-sm text-zinc-400">
              Fale um por um: “supino reto dez a quinze repetições”, “o segundo é um crucifixo
              de dez a quinze”, “elevação lateral bi-set com elevação frontal”. Cada um entra
              direto nos campos da ficha. Ajustes por voz: “volta” desfaz, “apague esse
              exercício”, “volta lá no segundo exercício”, “coloque o segundo no último”,
              “coloque o último no primeiro”. “Salvar o treino” salva e “apaga tudo” limpa.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <select defaultValue="" onChange={(e) => { const t = TEMPLATES[e.target.value]; if (t) { if (!plan.length || confirm("Aplicar o modelo substitui a ficha em edição. Continuar?")) setPlan(JSON.parse(JSON.stringify(t))); } e.target.value = ""; }}
                className="rounded-lg border border-white/15 bg-black p-3">
                <option value="">Modelo pronto…</option>
                {Object.keys(TEMPLATES).map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <select defaultValue="" onChange={(e) => { void copyFrom(e.target.value); e.target.value = ""; }}
                className="rounded-lg border border-white/15 bg-black p-3">
                <option value="">Copiar de outro aluno…</option>
                {students.filter((s: Student) => s.id !== selected.id).map((s: Student) => (
                  <option key={s.id} value={s.id}>{s.matricula} — {s.name}</option>
                ))}
              </select>
            </div>
          </>
        )}
      </Card>

      {selected && (
        <Card title={`Ficha de ${selected.name.split(" ")[0]}`} icon={ClipboardList}>
          <div className="mb-3 flex flex-wrap gap-2">
            {plan.map((w, i) => (
              <button key={i} onClick={() => setActiveIdx(i)}
                className={"rounded-lg px-4 py-2 font-black " + (i === activeIdx ? "bg-[#facc15] text-black" : "border border-white/15")}>
                {w.letter}
              </button>
            ))}
            <button onClick={() => {
              const letter = String.fromCharCode(65 + plan.length);
              setPlan([...plan, { letter, name: `Treino ${letter}`, notes: "", validUntil: "", exercises: [] }]);
              setActiveIdx(plan.length);
            }} className="rounded-lg border border-dashed border-white/25 px-4 py-2 font-bold">+ Treino</button>
          </div>
          {active ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <input value={active.name} onChange={(e) => updWorkout({ name: e.target.value })} placeholder="Nome do treino"
                  className="rounded-lg border border-white/15 bg-black p-3" />
                <label className="text-xs text-zinc-400">Validade
                  <input type="date" value={active.validUntil} onChange={(e) => updWorkout({ validUntil: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-white/15 bg-black p-2.5 text-sm text-white" />
                </label>
              </div>
              <div className="mt-3 space-y-2">
                {active.exercises.map((e, k) => (
                  <div key={k} id={`alt-prof-ex-${k}`} className={"rounded-lg bg-black p-2 " + (k === lastAdded ? "ring-2 ring-[#facc15]" : "")}>
                    {(() => {
                      const tech = e.notes.match(/^\[\[ALT_TECHNIQUE:([a-z-]+):([a-zA-Z0-9_-]+)\]\]/);
                      if (!tech) return null;
                      const partners = active.exercises.filter((x) => x.notes.includes(`:${tech[2]}]]`));
                      if (partners.length < 2) return null;
                      return (
                        <p className="mb-1.5 rounded bg-[#facc15]/15 px-2 py-1 text-xs font-black text-[#facc15]">
                          {tech[1].toUpperCase()} — combinação: {partners.map((x) => x.exercise).join(" + ")} (executar juntos)
                        </p>
                      );
                    })()}
                    <div className="flex gap-2">
                      <input list="alt-exercicios" value={e.exercise} onChange={(ev) => updEx(k, { exercise: ev.target.value })}
                        placeholder="Exercício" className="min-w-0 flex-1 rounded border border-white/15 bg-[#151515] p-2 font-semibold" />
                      <button aria-label="Remover exercício" onClick={() => updWorkout({ exercises: active.exercises.filter((_, j) => j !== k) })}
                        className="rounded border border-white/15 px-2 text-red-400"><Trash2 size={16} /></button>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-2 text-center text-xs text-zinc-400">
                      {(["sets", "reps", "load", "rest"] as const).map((field) => (
                        <label key={field}>{field === "sets" ? "Séries" : field === "reps" ? "Reps" : field === "load" ? "Carga" : "Descanso"}
                          <input value={e[field]} onChange={(ev) => updEx(k, { [field]: ev.target.value })}
                            className="mt-1 w-full rounded border border-white/15 bg-[#151515] p-2 text-center text-sm text-white" />
                        </label>
                      ))}
                    </div>
                    <input value={e.notes.replace(/^\[\[ALT_TECHNIQUE:[^\]]+\]\]\s*\|?\s*/, "")}
                      onChange={(ev) => {
                        const marker = e.notes.match(/^\[\[ALT_TECHNIQUE:[^\]]+\]\]/)?.[0];
                        updEx(k, { notes: marker ? `${marker}${ev.target.value ? " | " + ev.target.value : ""}` : ev.target.value });
                      }}
                      placeholder="Observação para o aluno (ex.: cuidar do joelho)"
                      className="mt-2 w-full rounded border border-white/10 bg-[#151515] p-2 text-sm" />
                  </div>
                ))}
                {voicePreview.map((e, k) => (
                  <div key={"voz" + k} ref={k === 0 ? previewRef : undefined}
                    className="rounded-lg border-2 border-dashed border-[#facc15] bg-[#facc15]/10 p-2">
                    <p className="text-xs font-black text-[#facc15]">OUVINDO — ENTRANDO NA FICHA</p>
                    <p className="font-semibold">{e.exercise}{e.technique ? ` · ${e.technique.toUpperCase()}` : ""}</p>
                    <p className="text-sm text-zinc-300">{e.sets} séries × {e.reps} repetições{e.load ? ` · ${e.load}` : ""} · descanso {e.rest}</p>
                  </div>
                ))}
                <datalist id="alt-exercicios">{EXERCISE_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
                <button onClick={() => updWorkout({ exercises: [...active.exercises, { exercise: "", sets: "3", reps: "12", load: "", rest: "60s", notes: "" }] })}
                  className="w-full rounded-lg border border-dashed border-white/25 p-3 font-bold">+ Exercício</button>
              </div>
              <textarea value={active.notes} onChange={(e) => updWorkout({ notes: e.target.value })} rows={2}
                placeholder="Observações do treino" className="mt-3 w-full rounded-lg border border-white/15 bg-black p-3" />
            </>
          ) : voicePreview.length ? (
            <div ref={previewRef} className="space-y-2">
              {voicePreview.map((e, k) => (
                <div key={"voz" + k} className="rounded-lg border-2 border-dashed border-[#facc15] bg-[#facc15]/10 p-2">
                  <p className="text-xs font-black text-[#facc15]">OUVINDO — ENTRANDO NA FICHA</p>
                  <p className="font-semibold">{e.exercise}{e.technique ? ` · ${e.technique.toUpperCase()}` : ""}</p>
                  <p className="text-sm text-zinc-300">{e.sets} séries × {e.reps} repetições{e.load ? ` · ${e.load}` : ""} · descanso {e.rest}</p>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-zinc-400">Sem ficha ainda. Use a voz, um modelo pronto ou “+ Treino”.</p>}
          <button onClick={() => void save()} disabled={saving}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#facc15] p-4 text-lg font-black text-black disabled:opacity-50">
            {saving ? <Loader2 className="animate-spin" /> : <Save />} Salvar treino
          </button>
          <p className="mt-2 text-center text-xs text-zinc-500">Ao salvar, o aluno já visualiza no aplicativo dele. A ficha anterior fica no histórico.</p>
        </Card>
      )}

      {selected && doneLogs.length > 0 && (
        <Card title="O que o aluno fez" icon={ClipboardList}>
          <div className="space-y-1 text-sm">
            {doneLogs.slice(0, 20).map((l: any, i: number) => (
              <p key={i} className="flex justify-between rounded bg-black p-2">
                <span>{l.exercise_name}</span>
                <span className="text-zinc-400">{l.status}{l.load ? ` · ${l.load}kg` : ""}{l.reps ? ` · ${l.reps} reps` : ""} · {fmtDate(l.created_at)}</span>
              </p>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function AulasTab({ me, myClasses, allClasses, students, attendance }: any) {
  const qc = useQueryClient();
  const [openClass, setOpenClass] = useState<string | null>(null);
  const [message, setMessage] = useState("");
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
  async function messageClass(cls: any) {
    if (!message.trim()) return;
    try {
      await sendAltMessage({ kind: "turma", classId: cls.id },
        `Aviso da turma ${cls.name}`, message.trim(), me.id);
      toast.success("Aviso enviado para o aplicativo dos alunos da turma.");
      setMessage("");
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
                              className={"rounded-lg px-4 py-2 font-black " + (isPresent ? "bg-emerald-500 text-black" : "border border-white/20")}>
                              {isPresent ? "✓ Presente" : "Presença"}
                            </button>
                          </div>
                        );
                      })}
                      {members.length === 0 && <p className="text-sm text-zinc-400">Nenhum aluno vinculado a esta turma ainda (a recepção vincula em Turmas).</p>}
                      <div className="flex gap-2 pt-1">
                        <input value={message} onChange={(e) => setMessage(e.target.value)}
                          placeholder="Aviso para a turma (cancelamento, troca de horário…)"
                          className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#151515] p-3" />
                        <button onClick={() => void messageClass(c)} disabled={!message.trim()}
                          className="rounded-lg bg-[#facc15] px-4 font-black text-black disabled:opacity-50">Enviar</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : <p className="text-sm text-zinc-400">Nenhuma turma cadastrada ainda.</p>}
      </Card>
      <p className="text-center text-xs text-zinc-500">Presença com um toque. A contagem de aulas ajuda na graduação do Muay Thai.</p>
    </div>
  );
}

function MaisTab({ me, students, selected, onSelect, myClasses, attendance, avisos, recados, onOpenStudent }: any) {
  const [section, setSection] = useState<"menu" | "avaliacao" | "frequencia" | "mensagens" | "escala" | "pagamento">("menu");
  if (section === "avaliacao") return <AvaliacaoSection me={me} students={students} selected={selected} onSelect={onSelect} onBack={() => setSection("menu")} />;
  if (section === "frequencia") return <FrequenciaSection me={me} students={students} attendance={attendance} avisos={avisos} onBack={() => setSection("menu")} onOpenStudent={onOpenStudent} />;
  if (section === "mensagens") return <MensagensSection me={me} students={students} recados={recados} onBack={() => setSection("menu")} />;
  if (section === "escala") return <EscalaSection me={me} myClasses={myClasses} onBack={() => setSection("menu")} />;
  if (section === "pagamento") return <PagamentoSection me={me} attendance={attendance} onBack={() => setSection("menu")} />;

  const items = [
    { id: "avaliacao" as const, label: "Avaliação física", hint: "Medidas, fotos e evolução", icon: Ruler },
    { id: "frequencia" as const, label: "Frequência e sumidos", hint: "Quem veio, faltou e sumiu", icon: ClipboardList },
    { id: "mensagens" as const, label: "Mensagens", hint: "Para aluno ou todos os meus, pelo aplicativo", icon: MessageCircle },
    { id: "escala" as const, label: "Minha escala e ponto", hint: "Horários, troca/folga e entrada/saída", icon: CalendarClock },
    { id: "pagamento" as const, label: "Meu pagamento", hint: "Aulas dadas e alunos presentes no mês", icon: BadgeCheck },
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
          new Notification("ALT PROFESSOR", { body: `Você tem ${avisos.length} aviso(s) hoje: aulas, treinos vencendo e alunos sumidos.` });
          toast.success("Notificações ativadas neste celular.");
        } else toast.error("Notificação não permitida neste celular.");
      }} className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-[#151515] p-4 text-left">
        <Bell className="text-[#facc15]" />
        <span><strong className="block">Notificações</strong>
          <span className="text-xs text-zinc-400">Avisos de aluno novo, vencimentos, sumidos e recados ({avisos.length} hoje)</span></span>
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
      <button onClick={onBack} className="font-bold text-[#facc15]">← Mais</button>
      <h2 className="text-lg font-extrabold">{title}</h2>
    </div>
  );
}

function AvaliacaoSection({ me, students, selected, onSelect, onBack }: any) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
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
    ["weight", "Peso (kg)"], ["height", "Altura (cm)"], ["body_fat", "Gordura (%)"],
    ["muscle_mass", "Massa muscular (kg)"], ["chest", "Peito (cm)"], ["waist", "Cintura (cm)"],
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
      const payload: Record<string, unknown> = {
        student_id: selected.id, assessed_at: todayISO(), created_by: me.id,
        notes: `${form.notes ?? ""}${photoNote}`.trim() || null,
      };
      for (const [key] of fields) {
        const value = form[key]?.replace(",", ".");
        payload[key] = value ? Number(value) : null;
      }
      const { error } = await supabase.from("assessments").insert(payload as never);
      if (error) throw error;
      toast.success("Avaliação salva. Próxima em 90 dias — o aviso aparece na tela Hoje.");
      setForm({});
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
          <>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {fields.map(([key, label]) => (
                <label key={key} className="text-xs text-zinc-400">{label}
                  <input inputMode="decimal" value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-white/15 bg-black p-2.5 text-white" />
                </label>
              ))}
            </div>
            <textarea value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2}
              placeholder="Observações da avaliação" className="mt-3 w-full rounded-lg border border-white/15 bg-black p-3" />
            <label className="mt-3 block cursor-pointer rounded-lg border border-dashed border-white/25 p-3 text-center font-bold">
              📷 Foto de evolução (com autorização do aluno)
              <input type="file" accept="image/*" className="hidden" disabled={saving}
                onChange={(e) => { const f = e.target.files?.[0] ?? null; void save(f); e.target.value = ""; }} />
            </label>
            <button onClick={() => void save(null)} disabled={saving}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#facc15] p-4 font-black text-black disabled:opacity-50">
              {saving ? <Loader2 className="animate-spin" /> : <Save />} Salvar avaliação
            </button>
          </>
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
          <div className="space-y-1 text-sm">
            {history.map((h: any) => (
              <p key={h.id} className="rounded bg-black p-2">
                {fmtDate(h.assessed_at)}{h.weight ? ` · ${h.weight} kg` : ""}{h.body_fat ? ` · ${h.body_fat}% gordura` : ""}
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

function FrequenciaSection({ me, students, attendance, avisos, onBack, onOpenStudent }: any) {
  const today = todayISO();
  const todayIds = [...new Set(attendance.filter((a: any) => a.occurred_at.slice(0, 10) === today && a.allowed).map((a: any) => a.student_id).filter(Boolean))];
  const lastSeen = new Map<string, string>();
  for (const a of attendance) if (a.student_id && a.allowed && !lastSeen.has(a.student_id)) lastSeen.set(a.student_id, a.occurred_at);
  const sumidos = students.filter((s: Student) => { const seen = lastSeen.get(s.id); return seen && daysAgo(seen) >= 7; })
    .sort((a: Student, b: Student) => daysAgo(lastSeen.get(b.id)) - daysAgo(lastSeen.get(a.id)));
  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} title="Frequência e sumidos" />
      <Card title={`Entraram hoje (${todayIds.length})`} icon={Users}>
        <div className="space-y-2">
          {students.filter((s: Student) => todayIds.includes(s.id)).slice(0, 40).map((s: Student) => (
            <StudentRow key={s.id} s={s} hint="presente hoje" onClick={() => onOpenStudent(s)} />
          ))}
          {todayIds.length === 0 && <p className="text-sm text-zinc-400">Ninguém ainda hoje.</p>}
        </div>
      </Card>
      <Card title={`Sumidos há 7+ dias (${sumidos.length})`} icon={Bell}>
        <p className="mb-3 text-sm text-zinc-400">O botão amarelo embaixo de cada aluno manda a mensagem direto para o aplicativo dele — sem expor WhatsApp nem contato pessoal.</p>
        <div className="space-y-3">
          {sumidos.slice(0, 40).map((s: Student) => (
            <div key={s.id} className="space-y-2">
              <StudentRow s={s} hint={`sem treinar há ${daysAgo(lastSeen.get(s.id))} dias`} onClick={() => onOpenStudent(s)} />
              <MessageStudentButton me={me} student={s} hint={`Faz ${daysAgo(lastSeen.get(s.id))} dias que você não treina`} />
            </div>
          ))}
          {sumidos.length === 0 && <p className="text-sm text-zinc-400">Nenhum aluno sumido. 🎉</p>}
        </div>
      </Card>
      {avisos.length > 0 && <p className="text-center text-xs text-zinc-500">{avisos.length} aviso(s) no total na tela Hoje.</p>}
    </div>
  );
}

function MensagensSection({ me, students, recados, onBack }: any) {
  const [target, setTarget] = useState("todos");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  async function send() {
    if (!text.trim()) return;
    setSending(true);
    try {
      if (target === "todos") {
        // Uma mensagem direcionada por aluno: ninguém vê a do outro e
        // nenhum contato pessoal é exposto.
        for (const s of students.slice(0, 200)) {
          await sendAltMessage({ kind: "aluno", studentId: s.id },
            `Mensagem do professor ${me.name.split(" ")[0]}`, text.trim(), me.id);
        }
        toast.success(`Mensagem enviada para ${Math.min(students.length, 200)} aluno(s) no aplicativo.`);
      } else {
        await sendAltMessage({ kind: "aluno", studentId: target },
          `Mensagem do professor ${me.name.split(" ")[0]}`, text.trim(), me.id);
        toast.success("Mensagem enviada para o aplicativo do aluno.");
      }
      setText("");
    } catch (e) { toast.error(errMsg(e)); } finally { setSending(false); }
  }
  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} title="Mensagens" />
      <Card title="Nova mensagem" icon={MessageCircle}>
        <select value={target} onChange={(e) => setTarget(e.target.value)}
          className="w-full rounded-lg border border-white/15 bg-black p-3">
          <option value="todos">Todos os meus alunos ({students.length})</option>
          {students.map((s: Student) => <option key={s.id} value={s.id}>{s.matricula} — {s.name}</option>)}
        </select>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4}
          placeholder="Escreva a mensagem. Ela aparece no aplicativo do aluno, sem expor telefone de ninguém."
          className="mt-3 w-full rounded-lg border border-white/15 bg-black p-3" />
        <button onClick={() => void send()} disabled={sending || !text.trim()}
          className="mt-3 w-full rounded-xl bg-[#facc15] p-4 font-black text-black disabled:opacity-50">
          {sending ? "Enviando…" : "Enviar pelo aplicativo"}
        </button>
      </Card>
      {recados.length > 0 && (
        <Card title="Recados da academia para você" icon={Bell}>
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">{recados.map((r: any) => (
            <article key={r.id} className="rounded-lg bg-black p-3">
              <p className="font-bold">{r.title}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-300">{r.parsed.text}</p>
            </article>
          ))}</div>
        </Card>
      )}
    </div>
  );
}

function EscalaSection({ me, myClasses, onBack }: any) {
  const [request, setRequest] = useState("");
  const [clock, setClock] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`alt-professor-ponto-${me.id}`) ?? "[]"); } catch { return []; }
  });
  function punch(kind: string) {
    const entry = `${kind} — ${new Date().toLocaleString("pt-BR")}`;
    const next = [entry, ...clock].slice(0, 60);
    setClock(next);
    try { localStorage.setItem(`alt-professor-ponto-${me.id}`, JSON.stringify(next)); } catch { /* aparelho sem armazenamento */ }
    toast.success(entry);
  }
  async function sendRequest() {
    if (!request.trim()) return;
    try {
      await sendAltMessage({ kind: "admin" }, `Pedido de troca/folga — ${me.name}`, request.trim(), me.id);
      toast.success("Pedido enviado para o administrador aprovar.");
      setRequest("");
    } catch (e) { toast.error(errMsg(e)); }
  }
  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} title="Minha escala e ponto" />
      <Card title="Minhas aulas na semana" icon={CalendarClock}>
        {myClasses.length ? (
          <div className="space-y-2">{myClasses.map((c: any) => (
            <p key={c.id} className="flex justify-between rounded-lg bg-black p-3">
              <span><strong>{c.name}</strong><small className="block text-zinc-400">{c.modality} · {c.weekdays}</small></span>
              <span className="font-black text-[#facc15]">{String(c.start_time).slice(0, 5)}–{String(c.end_time).slice(0, 5)}</span>
            </p>
          ))}</div>
        ) : <p className="text-sm text-zinc-400">Nenhuma turma vinculada a você ainda. A recepção vincula em Turmas.</p>}
      </Card>
      <Card title="Ponto" icon={ClipboardList}>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => punch("Entrada")} className="rounded-lg bg-emerald-500 p-3 font-black text-black">Registrar entrada</button>
          <button onClick={() => punch("Saída")} className="rounded-lg border border-white/20 p-3 font-black">Registrar saída</button>
        </div>
        <div className="mt-3 space-y-1 text-sm text-zinc-300">
          {clock.slice(0, 10).map((c, i) => <p key={i} className="rounded bg-black p-2">{c}</p>)}
          {clock.length === 0 && <p className="text-zinc-400">Nenhum registro neste celular ainda.</p>}
        </div>
      </Card>
      <Card title="Pedir troca de horário / folga" icon={MessageCircle}>
        <textarea value={request} onChange={(e) => setRequest(e.target.value)} rows={3}
          placeholder="Ex.: Preciso trocar a aula de sexta 19h com outro professor."
          className="w-full rounded-lg border border-white/15 bg-black p-3" />
        <button onClick={() => void sendRequest()} disabled={!request.trim()}
          className="mt-3 w-full rounded-xl bg-[#facc15] p-3 font-black text-black disabled:opacity-50">
          Enviar para o administrador
        </button>
      </Card>
    </div>
  );
}

function PagamentoSection({ me, attendance, onBack }: any) {
  const month = todayISO().slice(0, 7);
  const mine = attendance.filter((a: any) => a.source === "professor_app" && a.allowed && a.occurred_at.slice(0, 7) === month);
  const aulas = new Set(mine.map((a: any) => `${a.reason}|${a.occurred_at.slice(0, 10)}`)).size;
  const presentes = mine.length;
  const alunosUnicos = new Set(mine.map((a: any) => a.student_id)).size;
  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} title="Meu pagamento" />
      <Card title={`Resumo de ${new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}`} icon={BadgeCheck}>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[[aulas, "aulas dadas"], [presentes, "presenças"], [alunosUnicos, "alunos"]].map(([value, label]) => (
            <div key={label as string} className="rounded-lg bg-black p-3">
              <p className="text-3xl font-black text-[#facc15]">{value}</p>
              <p className="text-xs text-zinc-400">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-sm text-zinc-400">
          Contagem das presenças que você marcou nas suas aulas, {me.name.split(" ")[0]}.
          O valor da comissão por aula/aluno presente é definido pelo administrador e fechado com ele no fim do mês —
          aqui você acompanha a contagem, sem ver nenhum outro número da academia.
        </p>
      </Card>
    </div>
  );
}

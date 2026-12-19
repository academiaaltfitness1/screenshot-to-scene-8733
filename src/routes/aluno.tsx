import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Dumbbell, Wallet, LogOut, ShieldCheck, Home, ClipboardList, LayoutGrid, QrCode, Trophy, History, Lock, Camera } from "lucide-react";
import { supabase } from "@/lib/supabase-app";
import { StudentLogin } from "@/components/aluno/StudentLogin";
import { ExerciseIllustration, StudentWorkoutExecution } from "@/components/aluno/StudentWorkoutExecution";
import { StudentFinanceAnnouncements } from "@/components/aluno/StudentFinanceAnnouncements";
import { RequestWorkoutChange, StudentGoalProgress } from "@/components/aluno/StudentGoalProgress";
import { StudentAttendanceHistory } from "@/components/aluno/StudentAttendanceHistory";
import { StudentPhysicalAssessment } from "@/components/aluno/StudentPhysicalAssessment";
import { StudentMembershipQr } from "@/components/aluno/StudentMembershipQr";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
import { stripWorkoutMarkers, workoutValidity } from "@/lib/professor";
import { checkAccess, todayISO } from "@/lib/access";
import { activateAppSession, rememberAppSession, signOutApp } from "@/lib/app-session";
import { registerAppServiceWorker } from "@/lib/service-worker";
import { resolvePixKey } from "@/lib/pix-key";
const shark = sharkAsset.url;

export const Route = createFileRoute("/aluno")({
  ssr: false,
  head: () => ({ links: [{ rel: "manifest", href: "/manifest-aluno.webmanifest" }], meta: [
    { title: "ALT ALUNO — Academia ALT FITNESS" },
    { name: "description", content: "Treinos, mensalidades e informações do aluno ALT FITNESS." },
  ] }),
  component: StudentPortal,
});

// Sessão guardada neste aparelho, lida direto do armazenamento, sem rede:
// se o token venceu, o Supabase tenta renovar pela internet antes de
// responder getSession(), e sem limite de tempo a abertura ficava presa
// na tela do tubarão ("Entrando…") para sempre numa rede lenta.
function storedStudentSignedIn(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    for (const key of ["alt-auth-aluno-v2", "alt-sessao-aluno"]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const session = parsed?.access_token ? parsed : parsed?.currentSession;
      if (!session?.access_token) continue;
      const kind = session.user?.app_metadata?.["kind"] ?? session.user?.user_metadata?.["kind"];
      if (!kind || kind === "student") return true;
    }
  } catch { /* sem armazenamento legível */ }
  return null;
}

function StudentPortal() {
  useEffect(() => { registerAppServiceWorker("aluno"); }, []);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(() => storedStudentSignedIn());
  // Abertura com o tubarão uma vez por abertura do aplicativo: se a página
  // recarregar sozinha procurando versão nova, ela não recomeça a contagem
  // e prende o aluno na tela do tubarão. Toque também pula a abertura.
  const [splash, setSplash] = useState(() => {
    try { return sessionStorage.getItem("alt-aluno-abertura") !== "1"; } catch { return true; }
  });
  useEffect(() => {
    if (!splash) return;
    try { sessionStorage.setItem("alt-aluno-abertura", "1"); } catch { /* segue */ }
    const t = setTimeout(() => setSplash(false), 5000);
    return () => clearTimeout(t);
  }, [splash]);
  // Nunca preso no tubarão: se a abertura demorar, aparecem as saídas.
  const [slowOpen, setSlowOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlowOpen(true), 10000);
    return () => clearTimeout(t);
  }, []);
  const [tab, setTab] = useState<"home" | "pagamentos" | "treino" | "avaliacao" | "mais">("home");
  const [showQr, setShowQr] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => { try { setPhoto(localStorage.getItem("alt-aluno-foto")); } catch {} }, []);
  // signedIn começa null ("ainda conferindo"): enabled só aceita sim/não.
  // Passar null derrubava a abertura inteira em "Esta página não carregou"
  // no celular e na recepção (19/12/2026). Por isso: signedIn === true.
  const { data: profile, isLoading: profileLoading, isError: profileError, refetch: refetchProfile } = useQuery({
    queryKey: ["student-portal-profile"],
    enabled: signedIn === true,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("aluno_me").abortSignal(AbortSignal.timeout(12000));
      if (error) throw error;
      return Array.isArray(data) ? data[0] ?? null : data;
    },
    refetchInterval: 50000,
  });
  const { data: pix } = useQuery({
    queryKey: ["student-pix-details"],
    enabled: signedIn === true,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("aluno_pix").abortSignal(AbortSignal.timeout(12000));
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] ?? null : data;
      return { ...(row ?? {}), pix_key: resolvePixKey(row?.pix_key) };
    },
  });
  // Matrícula em dia libera o aplicativo; irregular só acessa pagamento.
  const access = profile
    ? checkAccess(
        { status: profile.status ?? "", valid_until: profile.valid_until ?? null, overdue_since: profile.overdue_since ?? null },
        todayISO(),
        Number(pix?.tolerance_days ?? 0),
      )
    : null;
  const regular = access?.allowed === true;
  const blocked = !!access && !access.allowed;
  useEffect(() => { if (blocked) setTab("pagamentos"); }, [blocked]);
  const { data: workouts = [] } = useQuery({
    queryKey: ["student-portal-workouts", profile?.id],
    enabled: signedIn === true && regular && !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("workouts")
        .select("id,letter,name,notes,workout_exercises(id,exercise,sets,reps,load,rest,sort_order,video_url,notes)")
        .eq("student_id", profile!.id).eq("active", true).order("letter");
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: bills = [] } = useQuery({
    queryKey: ["student-portal-bills", profile?.id],
    enabled: signedIn === true && !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("receivables")
        .select("id,description,amount,due_date,paid_at").eq("student_id", profile!.id).order("due_date", { ascending: false }).limit(30);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 50000,
  });

  const { data: doneSessions = [] } = useQuery({
    queryKey: ["student-done-sessions", profile?.id],
    enabled: signedIn === true && regular && !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("workout_sessions")
        .select("id,letter,status,finished_at").eq("status", "concluido")
        .order("finished_at", { ascending: false }).limit(60);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: previousWorkouts = [] } = useQuery({
    queryKey: ["student-previous-workouts", profile?.id],
    enabled: signedIn === true && regular && tab === "treino" && !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("workouts")
        .select("id,letter,name,notes,created_at,workout_exercises(id,exercise,sets,reps,load,rest,sort_order,notes)")
        .eq("student_id", profile!.id).eq("active", false)
        .order("created_at", { ascending: false }).limit(24);
      if (error) throw error;
      return data ?? [];
    },
  });
  const nextWorkout = (() => {
    if (!workouts.length) return null;
    const lastLetter = doneSessions[0]?.letter;
    const idx = workouts.findIndex((w) => w.letter === lastLetter);
    return workouts[(idx + 1) % workouts.length] ?? workouts[0];
  })();
  const openBills = bills.filter((b) => !b.paid_at);
  const openTotal = openBills.reduce((sum, b) => sum + Number(b.amount || 0), 0);
  // Foto do aluno: mesma da aba Mais, guardada só neste aparelho.
  function pickPhoto(file?: File) {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => { const v = String(r.result); setPhoto(v); try { localStorage.setItem("alt-aluno-foto", v); } catch {} };
    r.readAsDataURL(file);
  }

  useEffect(() => {
    // Sessão guardada neste aparelho: primeiro acesso uma vez só, depois
    // entra direto. Lê a sessão local (sem depender de rede) e acompanha
    // mudanças; senha só é pedida se não houver sessão de aluno.
    const apply = (user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> } | null | undefined) => {
      if (!user) { setSignedIn(false); return; }
      const kind = user.app_metadata?.["kind"] ?? user.user_metadata?.["kind"];
      setSignedIn(!kind || kind === "student");
    };
    // Sessão própria do ALT Aluno: abrir aqui usa só a chave do aluno,
    // sem ler nem derrubar o ALT Professor ou o ALT principal.
    let activated = false;
    const sessionCheck = activateAppSession("aluno").then(() => supabase.auth.getSession());
    void Promise.race([
      sessionCheck,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
    ])
      .then(({ data }) => { activated = true; apply(data.session?.user); })
      .catch(() => {
        activated = true;
        // Rede lenta renovando a sessão não prende a abertura: com sessão
        // guardada de aluno, entra; sem ela, vai para matrícula e senha.
        setSignedIn((prev) => prev ?? storedStudentSignedIn() ?? false);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // O aviso inicial pode chegar antes da migração terminar; ele não
      // pode derrubar a abertura para a tela de senha.
      if (!activated && event === "INITIAL_SESSION") return;
      apply(session?.user);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function logout() {
    await signOutApp("aluno");
    queryClient.removeQueries({ predicate: (query) => String(query.queryKey[0] ?? "").startsWith("student-") });
    setSignedIn(false);
    navigate({ to: "/aluno", replace: true });
  }

  if (splash) return (
    <main onClick={() => setSplash(false)} className="flex min-h-screen flex-col items-center justify-center bg-black px-6 text-center text-white">
      <img src={shark} alt="Mascote ALT FITNESS" className="w-64 max-w-[80vw] object-contain" />
      <h1 className="mt-4 text-4xl font-black tracking-wide">ALT <span className="text-yellow-400">FITNESS</span></h1>
      <p className="mt-2 text-sm text-zinc-300">Seu treino, sua evolução.</p>
      <div className="mt-8 h-1.5 w-40 overflow-hidden rounded-full bg-zinc-800"><div className="h-full w-1/2 animate-pulse rounded-full bg-yellow-400" /></div>
    </main>
  );

  if (signedIn === null) return (
    <main className="flex min-h-screen items-center justify-center bg-[#080808] px-6 text-center text-white">
      <div>
        <img src={shark} alt="Mascote ALT FITNESS" className="mx-auto h-24 w-24 object-contain" />
        <p className="mt-3 font-bold text-zinc-300">Entrando no seu aplicativo…</p>
        {slowOpen && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button onClick={() => window.location.reload()} className="rounded-lg bg-[#facc15] px-4 py-2 font-black text-black">Tentar novamente</button>
            <button onClick={() => setSignedIn(false)} className="rounded-lg border border-white/30 px-4 py-2 font-black text-white">Entrar com matrícula e senha</button>
          </div>
        )}
      </div>
    </main>
  );

  if (!signedIn) return (
    <main className="min-h-screen bg-[#080808] px-4 py-10 text-white">
      <StudentLogin onSignedIn={() => { void rememberAppSession("aluno"); setSignedIn(true); }} />
    </main>
  );

  if (profileLoading) return (
    <main className="flex min-h-screen items-center justify-center bg-[#080808] px-6 text-center text-white">
      <div>
        <img src={shark} alt="Mascote ALT FITNESS" className="mx-auto h-24 w-24 object-contain" />
        <p className="mt-3 font-bold text-zinc-300">Carregando seu aplicativo…</p>
        {slowOpen && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button onClick={() => void refetchProfile()} className="rounded-lg bg-[#facc15] px-4 py-2 font-black text-black">Tentar novamente</button>
            <button onClick={logout} className="rounded-lg border border-white/30 px-4 py-2 font-black text-white">Entrar com matrícula e senha</button>
          </div>
        )}
      </div>
    </main>
  );
  if (!profile || profileError) return (
    <main className="flex min-h-screen items-center justify-center bg-[#080808] px-6 text-center text-white">
      <div>
        <img src={shark} alt="Mascote ALT FITNESS" className="mx-auto h-24 w-24 object-contain" />
        <p className="mt-3 font-bold text-zinc-300">Não foi possível carregar seu cadastro. Feche e abra o aplicativo ou procure a recepção.</p>
        <div className="mt-4 flex justify-center gap-2">
          <button onClick={() => void refetchProfile()} className="rounded-lg bg-[#facc15] px-4 py-2 font-black text-black">Tentar novamente</button>
          <button onClick={logout} className="rounded-lg border border-white/30 px-4 py-2 font-black text-white">Deslogar</button>
        </div>
      </div>
    </main>
  );

  const tabs = [
    { id: "home" as const, label: "Home", icon: Home },
    { id: "pagamentos" as const, label: "Pagamentos", icon: Wallet },
    { id: "treino" as const, label: "Treino", icon: Dumbbell },
    { id: "avaliacao" as const, label: "Avaliação", icon: ClipboardList },
    { id: "mais" as const, label: "Mais", icon: LayoutGrid },
  ];

  const renderWorkout = (w: any, featured = false) => (
    <article key={w.id} className={"rounded-lg border bg-black p-3 " + (featured ? "border-[#facc15]/50" : "border-white/10")}>
      <div className="flex items-center gap-2">
        <span className="rounded bg-[#facc15] px-2 py-1 font-black text-black">{w.letter}</span>
        <h3 className="font-bold">{w.name}</h3>
        <span className="ml-auto text-xs text-zinc-400">{(w.workout_exercises ?? []).length} exercícios</span>
      </div>
      {featured && <p className="mt-1 text-xs font-black uppercase tracking-wide text-[#facc15]">Treino ativo para realizar agora</p>}
      {stripWorkoutMarkers(w.notes) && <p className="mt-2 text-sm text-zinc-400">{stripWorkoutMarkers(w.notes)}</p>}
      {workoutValidity(w.notes) && <p className="mt-1 text-xs font-bold text-amber-300">Ficha válida até {new Date(workoutValidity(w.notes)! + "T12:00:00").toLocaleDateString("pt-BR")}</p>}
      <ul className="mt-3 space-y-2">{[...(w.workout_exercises ?? [])].sort((a: any, b: any) => a.sort_order - b.sort_order).map((ex: any) => {
        const tech = ex.notes?.match(/^\[\[ALT_TECHNIQUE:([a-z-]+):([a-zA-Z0-9_-]+)\]\]/);
        const partners = tech ? (w.workout_exercises ?? []).filter((x: any) => x.notes?.includes(`:${tech[2]}]]`)) : [];
        const combined = !!tech && partners.length > 1 && ["bi-set", "tri-set", "super-set"].includes(tech[1]);
        return (
        <li key={ex.id} className={"border-b border-white/5 pb-2 text-sm " + (combined ? "rounded-lg border border-[#facc15]/40 bg-[#facc15]/5 px-2 pt-2" : "")}>
          {combined && (
            <p className="mb-1 text-xs font-black text-[#facc15]">
              {tech![1].toUpperCase()} — combinação de {partners.length} exercícios juntos: {partners.map((x: any) => x.exercise).join(" + ")}. Faça um atrás do outro, sem descanso entre eles.
            </p>
          )}
          <div className="flex justify-between gap-3">
            <span className="min-w-0 flex-1 font-semibold">{ex.exercise}</span>
            <span className="shrink-0 text-zinc-400">{ex.sets} × {ex.reps}</span>
          </div>
          <details className="mt-1"><summary className="cursor-pointer text-xs font-bold text-[#facc15]">Ver demonstração</summary><ExerciseIllustration exercise={ex.exercise} videoUrl={ex.video_url ?? null} compact /></details>
        </li>); })}</ul>
    </article>
  );

  return (
    <main className="min-h-screen bg-[#080808] pb-24 text-white">
      <header className="border-b border-[#facc15]/20 bg-[#111] px-4 pb-4 pt-4">
        <div className="mx-auto max-w-3xl">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <img src={shark} alt="Mascote ALT FITNESS" className="h-9 w-9 object-contain" />
              <p className="text-sm font-black tracking-widest">ALT <span className="text-[#facc15]">FITNESS</span></p>
            </div>
            <button onClick={() => setTab("pagamentos")} className="text-right">
              <span className="block text-[11px] text-zinc-400">Faturas pendentes</span>
              <span className={"text-base font-black leading-tight " + (openTotal > 0 ? "text-amber-300" : "text-emerald-400")}>
                R$ {openTotal.toFixed(2).replace(".", ",")}
              </span>
            </button>
          </div>
          {/* Boas-vindas de cara, com a foto do aluno clicável para trocar. */}
          <div className="mt-3 flex items-center gap-3">
            <label className="relative shrink-0 cursor-pointer" title="Colocar minha foto">
              {photo
                ? <img src={photo} alt="Sua foto" className="h-16 w-16 rounded-full border-2 border-[#facc15] object-cover" />
                : <span className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-[#facc15] bg-zinc-700 text-2xl font-black">{(profile?.name ?? "A").slice(0, 1)}</span>}
              <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-[#facc15] text-black"><Camera size={13} /></span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { pickPhoto(e.target.files?.[0]); e.currentTarget.value = ""; }} />
            </label>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wide text-zinc-400">Seja bem-vindo,</p>
              <h1 className="truncate text-2xl font-black leading-tight">{profile?.name ?? "Aluno"}!</h1>
              <p className="text-xs text-zinc-400">
                Matrícula {profile?.matricula ?? "—"} · {profile?.status ?? ""}
                {profile?.valid_until ? " · válido até " + new Date(profile.valid_until + "T12:00:00").toLocaleDateString("pt-BR") : ""}
              </p>
              {!photo && <p className="mt-0.5 text-[11px] font-semibold text-[#facc15]">Toque na foto para colocar a sua</p>}
            </div>
            {regular && (
              <button onClick={() => setShowQr((v) => !v)} className="ml-auto flex shrink-0 flex-col items-center gap-1 rounded-lg border border-[#facc15]/40 px-3 py-2 text-[11px] font-bold">
                <QrCode size={22} className="text-[#facc15]" /> QR Code
              </button>
            )}
          </div>
          {/* QR já gerado e renovando por trás desde a abertura: tocar no
              botão só mostra na hora, sem esperar carregar. */}
          {regular && <div className={showQr ? "mt-3" : "hidden"} aria-hidden={!showQr}><StudentMembershipQr /></div>}
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-4 px-4 py-4">
        {regular && tab === "home" && (<>
          {/* Mensagens acima do player: botão vermelho piscando chamando
              o aluno para abrir; ele só abre e fecha, não tira. */}
          {profile?.id && <StudentFinanceAnnouncements studentId={profile.id} bills={bills as any} mode="mensagens" />}
          {/* Promoção fixa logo depois: player e descrição ficam, sem X. */}
          {profile?.id && <StudentFinanceAnnouncements studentId={profile.id} bills={bills as any} mode="promocao" />}
          {/* Treino e sessões em destaque, logo depois da promoção — é o
              mais importante da Home, não fica por último embaixo de tudo. */}
          <section className="rounded-xl border border-[#facc15]/30 bg-[#151515] p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-lg font-extrabold"><Trophy className="text-[#facc15]" size={22} /> Sessões realizadas</p>
              <p className="text-4xl font-black text-[#facc15]">{doneSessions.length}<span className="text-lg text-zinc-400">/30</span></p>
            </div>
            <button onClick={() => setTab("treino")} className="mt-4 w-full rounded-lg bg-[#facc15] p-4 text-left text-lg font-black text-black">
              Treino ativo para realizar agora: {nextWorkout?.letter ?? "—"}{nextWorkout?.name ? " · " + nextWorkout.name : ""}
            </button>
            {openBills[0] && <p className="mt-3 text-sm text-amber-300">Próximo vencimento: {new Date(openBills[openBills.length - 1].due_date + "T12:00:00").toLocaleDateString("pt-BR")}</p>}
          </section>
        </>)}

        {tab === "pagamentos" && (<>
          {blocked && (
            <section className="rounded-xl border border-red-400/40 bg-red-500/10 p-4 text-center">
              <Lock className="mx-auto text-red-300" size={28} />
              <h2 className="mt-2 text-lg font-black">Matrícula irregular</h2>
              <p className="mt-1 text-sm text-zinc-300">
                {access?.message}. Para voltar a ver seu treino e usar o aplicativo, regularize o pagamento abaixo
                e envie o comprovante pelo aplicativo ou pelo WhatsApp da academia.
              </p>
            </section>
          )}
          <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold"><Wallet className="text-[#facc15]" /> Pagamentos</h2>
            {bills.length ? <div className="space-y-2">{bills.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-black p-3 text-sm">
                <span>{b.description}<small className="block text-zinc-500">Vencimento: {new Date(b.due_date + "T12:00:00").toLocaleDateString("pt-BR")}</small></span>
                <span className="text-right font-bold">R$ {Number(b.amount).toFixed(2).replace(".", ",")}
                  <small className={"block " + (b.paid_at ? "text-emerald-400" : "text-amber-300")}>{b.paid_at ? "Pago" : "Em aberto"}</small></span>
              </div>))}</div>
            : <p className="text-sm text-zinc-400">Nenhum pagamento em aberto.</p>}
          </section>
          {profile?.id && <StudentFinanceAnnouncements studentId={profile.id} bills={bills as any} mode="pagamentos" />}
          {blocked && (
            <button onClick={logout} className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#151515] p-4 font-bold text-zinc-200">
              <LogOut size={18} /> Deslogar
            </button>
          )}
        </>)}

        {regular && tab === "treino" && (<>
          {/* Treino direto: entra já no treino montado para executar, com
              ilustração e vídeo do exercício atual. Sem a visualização
              exercício por exercício antes, que deixava a tela longa
              rolando até o executar lá embaixo. */}
          <StudentWorkoutExecution workouts={workouts as any} featuredWorkoutId={nextWorkout?.id ?? null} />
          {workouts.filter((w) => w.id !== nextWorkout?.id).length > 0 && (
            <details className="rounded-xl border border-white/10 bg-[#151515] p-3">
              <summary className="cursor-pointer text-sm font-bold text-zinc-300">Outros treinos da ficha atual</summary>
              <div className="mt-3 space-y-3">
                {workouts.filter((w) => w.id !== nextWorkout?.id).map((w) => renderWorkout(w))}
              </div>
            </details>
          )}
          {profile?.id && (
            <details className="rounded-xl border border-white/10 bg-[#151515] p-3">
              <summary className="cursor-pointer text-sm font-bold text-zinc-300">Pedir revisão / troca de treino — escolher professor</summary>
              <div className="mt-3"><RequestWorkoutChange studentId={profile.id} /></div>
            </details>
          )}
          {/* Histórico fechado e discreto: abre só se ele clicar. */}
          <details className="rounded-xl border border-white/10 bg-[#151515] p-3">
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold text-zinc-300">
              <History size={16} className="text-[#facc15]" /> Histórico de treinos anteriores
            </summary>
            <p className="mt-2 text-sm text-zinc-400">Toque numa ficha antiga para ver o treino que você fazia antes.</p>
            <div className="mt-3 space-y-2">
              {previousWorkouts.length ? previousWorkouts.map((w: any) => (
                <details key={w.id} className="rounded-lg border border-white/10 bg-black p-3">
                  <summary className="cursor-pointer font-bold">
                    Treino {w.letter} · {w.name}
                    <small className="block font-normal text-zinc-500">
                      {w.created_at ? new Date(w.created_at).toLocaleDateString("pt-BR") : ""} · {(w.workout_exercises ?? []).length} exercícios
                    </small>
                  </summary>
                  <ul className="mt-3 space-y-1.5 text-sm">
                    {[...(w.workout_exercises ?? [])].sort((a: any, b: any) => a.sort_order - b.sort_order).map((ex: any) => (
                      <li key={ex.id} className="flex justify-between gap-3 border-b border-white/5 pb-1.5">
                        <span className="font-semibold">{ex.exercise}</span>
                        <span className="shrink-0 text-zinc-400">{ex.sets} × {ex.reps}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )) : <p className="text-sm text-zinc-400">Nenhuma ficha anterior ainda.</p>}
            </div>
          </details>
        </>)}

        {regular && tab === "avaliacao" && (<>
          {/* Avaliação física de verdade primeiro: Pollock 7 dobras, peso,
              % de gordura e o parâmetro do corpo atlético. Meta depois e
              frequência fechada, sem repetir o pedido de revisão do Treino. */}
          {profile?.id && <StudentPhysicalAssessment studentId={profile.id} />}
          {profile?.id && <StudentGoalProgress studentId={profile.id} />}
          <StudentAttendanceHistory />
        </>)}

        {regular && tab === "mais" && (
          <section className="space-y-2">
            <div className="rounded-xl border border-white/10 bg-[#151515] p-4 text-center">
              {photo ? <img src={photo} alt="Sua foto" className="mx-auto h-24 w-24 rounded-full object-cover" /> : <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-zinc-700 text-3xl font-black">{(profile?.name ?? "A").slice(0,1)}</div>}
              <label className="mt-3 inline-block cursor-pointer rounded-lg bg-[#facc15] px-4 py-2 font-bold text-black">Colocar minha foto<input type="file" accept="image/*" className="hidden" onChange={(e)=>{pickPhoto(e.target.files?.[0]); e.currentTarget.value="";}} /></label>
              <p className="mt-2 text-xs text-zinc-400">A foto fica só neste aparelho, no seu aplicativo.</p>
            </div>
            {[
              ["Perfil", profile?.name ?? "—"],
              ["Matrícula", String(profile?.matricula ?? "—")],
              ["Situação", profile?.status ?? "—"],
              ["Validade", profile?.valid_until ? new Date(profile.valid_until + "T12:00:00").toLocaleDateString("pt-BR") : "Consulte a recepção"],
              ["Sessões realizadas", doneSessions.length + "/30"],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between rounded-xl border border-white/10 bg-[#151515] p-4">
                <span className="font-bold">{label}</span><span className="text-zinc-300">{value}</span>
              </div>
            ))}
            <button onClick={logout} className="flex w-full items-center gap-2 rounded-xl border border-white/15 bg-[#151515] p-4 font-bold text-zinc-200">
              <LogOut size={18} /> Deslogar
            </button>
            <p className="flex items-center justify-center gap-2 pt-2 text-center text-xs text-zinc-500">
              <ShieldCheck size={14} /> Seus dados são privados e visíveis apenas na sua conta.
            </p>
          </section>
        )}
      </div>

      <nav className="fixed inset-x-0 bottom-0 border-t border-white/10 bg-[#111]">
        <div className={"mx-auto grid max-w-3xl " + (blocked ? "grid-cols-1" : "grid-cols-5")}>
          {(blocked ? tabs.filter((t) => t.id === "pagamentos") : tabs).map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)}
              className={"flex flex-col items-center gap-1 py-3 text-[11px] font-bold " + (tab === id ? "text-[#facc15]" : "text-zinc-400")}>
              <Icon size={21} />{label}
            </button>
          ))}
        </div>
      </nav>
    </main>
  );
}

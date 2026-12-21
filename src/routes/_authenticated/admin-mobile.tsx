import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LogOut, Users, UserCheck, AlertTriangle, ClipboardList, ChevronRight, Megaphone, Unlock, BadgePercent } from "lucide-react";
import { GymMessages } from "@/components/app/GymMessages";
import { PartnerCheckins } from "@/components/app/PartnerCheckins";
import { GymMusicRemote } from "@/components/app/GymMusic";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { signOutApp } from "@/lib/app-session";
import { useStaff } from "@/hooks/use-staff";
import { MODULES } from "@/lib/modules";
import type { ModuleDef } from "@/lib/modules";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
const shark = sharkAsset.url;
import { todayISO } from "@/lib/access";

export const Route = createFileRoute("/_authenticated/admin-mobile")({
  head: () => ({ meta: [
    { title: "ALT ADMIN — Academia ALT FITNESS" },
    { name: "description", content: "Painel móvel de gestão da Academia ALT FITNESS." },
  ] }),
  component: AdminMobile,
});

function AdminMobile() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { staff, can, isLoading } = useStaff();
  const today = todayISO();
  const { data: stats } = useQuery({
    queryKey: ["admin-mobile-stats", today, can("alunos"), can("receber"), can("treinos")],
    enabled: !!staff,
    queryFn: async () => {
      const [students, ready, overdue, proofs, proofRows, goals, reviews] = await Promise.all([
        can("alunos") ? supabase.from("students").select("id", { count: "exact", head: true }).eq("status", "ativo") : Promise.resolve({ count: null }),
        can("alunos") ? supabase.from("students").select("id", { count: "exact", head: true }).eq("status", "ativo").not("cpf", "is", null).neq("cpf", "").not("birth_date", "is", null) : Promise.resolve({ count: null }),
        can("receber") ? supabase.from("receivables").select("id", { count: "exact", head: true }).is("paid_at", null).lt("due_date", today) : Promise.resolve({ count: null }),
        can("receber") ? supabase.from("payment_proofs").select("id", { count: "exact", head: true }).eq("status", "pendente") : Promise.resolve({ count: null }),
        can("receber") ? (supabase as any).from("payment_proofs").select("id,file_path,note,created_at,student_id,receivable_id").eq("status", "pendente").order("created_at", { ascending: true }).limit(20) : Promise.resolve({ data: [] }),
        can("treinos") ? (supabase as any).from("student_goal_events").select("id,student_id,week_start,target_sessions,completed_sessions,reached_at,students(name,matricula)").order("reached_at", { ascending: false }).limit(5) : Promise.resolve({ data: [] }),
        can("treinos") ? (supabase as any).from("student_workout_review_requests").select("id,student_id,note,created_at,students(name,matricula)").eq("status", "pendente").order("created_at", { ascending: false }).limit(10) : Promise.resolve({ data: [] }),
      ]);
      const pendingProofs = proofRows.data ?? [];
      const studentIds = [...new Set<string>(pendingProofs.map((proof: any) => proof.student_id as string))];
      const receivableIds = [...new Set<string>(pendingProofs.map((proof: any) => proof.receivable_id as string))];
      const [proofStudents, proofReceivables] = await Promise.all([
        studentIds.length ? supabase.from("students").select("id,name,matricula").in("id", studentIds) : Promise.resolve({ data: [] }),
        receivableIds.length ? supabase.from("receivables").select("id,description,amount,due_date").in("id", receivableIds) : Promise.resolve({ data: [] }),
      ]);
      const studentMap = new Map((proofStudents.data ?? []).map((student: any) => [student.id, student]));
      const receivableMap = new Map((proofReceivables.data ?? []).map((receivable: any) => [receivable.id, receivable]));
      const enrichedProofs = pendingProofs.map((proof: any) => ({ ...proof, students: studentMap.get(proof.student_id), receivables: receivableMap.get(proof.receivable_id) }));
      return { students: students.count ?? 0, ready: ready.count ?? 0, overdue: overdue.count ?? 0, proofs: proofs.count ?? 0, proofRows: enrichedProofs, goals: goals.data ?? [], reviews: reviews.data ?? [] };
    },
    refetchInterval: 15000,
  });
  const modules = (Object.values(MODULES) as ModuleDef[])
    .filter(module => can(module.key));

  const [showMessages, setShowMessages] = useState(false);
  const [releasing, setReleasing] = useState(false);
  async function releaseTurnstile() {
    if (releasing) return;
    if (!can("catraca")) { toast.error("Seu usuário não tem permissão para liberar a catraca."); return; }
    setReleasing(true);
    try {
      // No celular: pedido para a recepção liberar, com confirmação.
      // Nunca abre tela do aluno/câmera nem pede agente local aqui.
      const result = await releaseTurnstileSmart();
      if (result.mode === "remote" && !result.confirmed) {
        toast.warning("Pedido enviado, mas a recepção ainda não confirmou. Confira o computador e o agente da recepção ligados.", { duration: 5000 });
      } else {
        toast.success(result.mode === "remote" ? "Catraca liberada pela recepção." : "Catraca liberada.", { duration: 3000 });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível liberar a catraca.", { duration: 5000 });
    } finally { setReleasing(false); }
  }

  async function logout() {
    await signOutApp("principal");
    navigate({ to: "/auth", replace: true });
  }

  if (isLoading) return <div className="min-h-screen bg-[#080808] p-6 text-white">Carregando ALT ADMIN…</div>;
  return <main className="min-h-screen bg-[#080808] px-4 py-5 text-white">
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex items-center justify-between rounded-2xl border border-white/10 bg-[#151515] p-4">
        <div className="flex items-center gap-3"><img src={shark} alt="Mascote ALT FITNESS" className="h-16 w-16 object-contain"/><div><p className="text-xs font-bold tracking-[.25em] text-[#facc15]">ACADEMIA</p><h1 className="text-2xl font-black">ALT ADMIN</h1><p className="text-xs text-zinc-400">{staff?.name} · {staff?.cargo || "Equipe"}</p></div></div>
        <button onClick={logout} className="rounded-lg border border-white/15 p-3 text-zinc-300" aria-label="Sair"><LogOut size={20}/></button>
      </header>
      <section className="grid grid-cols-2 gap-2">
        <button onClick={releaseTurnstile} disabled={releasing || !can("catraca")} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-yellow-200 bg-yellow-400 px-3 py-2 text-base font-black text-black disabled:opacity-60">
          <Unlock size={20}/> {releasing ? "ENVIANDO..." : "LIBERAR CATRACA"}
        </button>
        <button onClick={() => setShowMessages(true)} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-white/40 bg-black/40 px-3 py-2 text-base font-black text-white">
          <Megaphone size={20}/> MENSAGENS
        </button>
        {can("comunicados") && <button onClick={() => navigate({to:"/comunicados"})} className="col-span-2 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-yellow-200/70 bg-black/40 px-3 py-2 text-base font-black text-yellow-300">
          <BadgePercent size={20}/> PROMOÇÕES — publicar no ALT Aluno
        </button>}
      </section>
      {/* Sempre montado (oculto quando fechado): a mensagem clicada no
          celular é enviada para tocar no alto-falante da academia. */}
      <div className={showMessages ? "fixed inset-0 z-50 overflow-auto bg-black/60 p-4" : "hidden"} onClick={(e) => { if (e.target === e.currentTarget) setShowMessages(false); }}>
        <div className="mx-auto max-w-4xl">
          <GymMessages defaultOpen onClose={() => setShowMessages(false)} />
        </div>
      </div>
      <section className="rounded-xl border border-white/10 bg-[#151515] p-3">
        <h2 className="mb-2 text-lg font-extrabold text-[#facc15]">Check-ins dos parceiros</h2>
        <PartnerCheckins validatorName={staff?.name ?? "Administrador"} />
      </section>
      <section>
        <h2 className="mb-2 text-lg font-extrabold text-[#facc15]">Música da academia</h2>
        <GymMusicRemote byName={staff?.name ?? "Administrador"} />
      </section>
      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {can("alunos") && <article className="rounded-xl border border-white/10 bg-[#151515] p-3"><Users className="mb-2 text-[#facc15]"/><strong className="text-2xl">{stats?.students ?? "—"}</strong><p className="text-xs text-zinc-400">Alunos ativos</p></article>}
        {can("alunos") && <article className="rounded-xl border border-white/10 bg-[#151515] p-3"><UserCheck className="mb-2 text-emerald-400"/><strong className="text-2xl">{stats?.ready ?? "—"}</strong><p className="text-xs text-zinc-400">Prontos para ativar</p></article>}
        {can("alunos") && <article className="rounded-xl border border-white/10 bg-[#151515] p-3"><ClipboardList className="mb-2 text-amber-400"/><strong className="text-2xl">{Math.max(0, (stats?.students ?? 0) - (stats?.ready ?? 0))}</strong><p className="text-xs text-zinc-400">Completar cadastro</p></article>}
        {can("receber") && <article className="rounded-xl border border-white/10 bg-[#151515] p-3"><AlertTriangle className="mb-2 text-amber-400"/><strong className="text-2xl">{stats?.overdue ?? "—"}</strong><p className="text-xs text-zinc-400">Em atraso</p></article>}
        {can("receber") && <article className="rounded-xl border border-white/10 bg-[#151515] p-3"><ClipboardList className="mb-2 text-[#facc15]"/><strong className="text-2xl">{stats?.proofs ?? "—"}</strong><p className="text-xs text-zinc-400">Comprovantes</p></article>}
      </section>
      {can("receber") && <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
        <h2 className="mb-2 text-lg font-extrabold text-[#facc15]">Comprovantes Pix para conferir</h2>
        {stats?.proofRows?.length ? <ul className="space-y-3">{stats.proofRows.map((proof: any)=><li key={proof.id} className="rounded-lg bg-black p-3 text-sm">
          <strong>{proof.students?.name ?? "Aluno"} · {proof.students?.matricula ?? "—"}</strong>
          <p className="mt-1 text-zinc-300">{proof.receivables?.description ?? "Mensalidade"} · R$ {Number(proof.receivables?.amount ?? 0).toFixed(2).replace(".", ",")}</p>
          <p className="text-xs text-zinc-500">Vencimento: {proof.receivables?.due_date ? new Date(proof.receivables.due_date+"T12:00:00").toLocaleDateString("pt-BR") : "—"} · Enviado: {new Date(proof.created_at).toLocaleString("pt-BR")}</p>
          {proof.note && <p className="mt-1 text-zinc-300">Observação: {proof.note}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={async()=>{const {data,error}=await supabase.storage.from("comprovantes").createSignedUrl(proof.file_path,300);if(error||!data?.signedUrl){toast.error("Não foi possível abrir o comprovante.");return;}window.open(data.signedUrl,"_blank","noopener,noreferrer");}} className="rounded border border-white/20 px-3 py-2 text-xs font-bold text-white">Ver comprovante</button>
            <button onClick={async()=>{const {error}=await (supabase as any).rpc("review_student_payment_proof",{_proof_id:proof.id,_approved:true,_note:"Pagamento Pix confirmado pela administração."});if(error){toast.error(error.message??"Não foi possível aprovar.");return;}toast.success("Pagamento confirmado e mensalidade baixada.");await queryClient.invalidateQueries({queryKey:["admin-mobile-stats"]});}} className="rounded bg-[#facc15] px-3 py-2 text-xs font-bold text-black">Confirmar pagamento</button>
            <button onClick={async()=>{const reason=window.prompt("Motivo da recusa do comprovante:");if(!reason?.trim())return;const {error}=await (supabase as any).rpc("review_student_payment_proof",{_proof_id:proof.id,_approved:false,_note:reason.trim().slice(0,300)});if(error){toast.error(error.message??"Não foi possível recusar.");return;}toast.success("Comprovante recusado.");await queryClient.invalidateQueries({queryKey:["admin-mobile-stats"]});}} className="rounded border border-red-500/40 px-3 py-2 text-xs font-bold text-red-300">Recusar</button>
          </div>
        </li>)}</ul> : <p className="text-sm text-zinc-400">Nenhum comprovante pendente.</p>}
      </section>}
      {can("treinos") && <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
        <h2 className="mb-2 text-lg font-extrabold text-[#facc15]">Pedidos de revisão de treino</h2>
        {stats?.reviews?.length ? <ul className="space-y-2">{stats.reviews.map((request: any)=><li key={request.id} className="rounded-lg bg-black p-3 text-sm">
          <strong>{request.students?.name ?? "Aluno"} · {request.students?.matricula ?? "—"}</strong>
          {request.note && <p className="mt-1 text-zinc-300">{request.note}</p>}
          <p className="mt-1 text-xs text-zinc-500">{new Date(request.created_at).toLocaleString("pt-BR")}</p>
          <button onClick={async()=>{const {data:{user}}=await supabase.auth.getUser();const {error}=await (supabase as any).from("student_workout_review_requests").update({status:"atendido",reviewed_by:user?.id??null,reviewed_at:new Date().toISOString()}).eq("id",request.id).eq("status","pendente");if(error){toast.error("Não foi possível atualizar o pedido.");return;}toast.success("Pedido marcado como atendido.");await queryClient.invalidateQueries({queryKey:["admin-mobile-stats"]});}} className="mt-2 rounded bg-[#facc15] px-3 py-1.5 text-xs font-bold text-black">Marcar como atendido</button>
        </li>)}</ul> : <p className="text-sm text-zinc-400">Nenhum pedido pendente.</p>}
      </section>}
      {can("treinos") && <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
        <h2 className="mb-2 text-lg font-extrabold text-[#facc15]">Metas de alunos alcançadas</h2>
        {stats?.goals?.length ? <ul className="space-y-2">{stats.goals.map((event: any)=><li key={event.id} className="rounded-lg bg-black p-3 text-sm">
          <strong>{event.students?.name ?? "Aluno"} · {event.students?.matricula ?? "—"}</strong>
          <p className="text-zinc-400">{event.completed_sessions}/{event.target_sessions} treinos na semana · {new Date(event.reached_at).toLocaleString("pt-BR")}</p>
        </li>)}</ul> : <p className="text-sm text-zinc-400">Nenhuma meta alcançada recentemente.</p>}
      </section>}
      <section className="space-y-2">
        <h2 className="text-lg font-extrabold">Módulos disponíveis</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {modules.map(module=>{const Icon=module.icon;return <button key={module.key} onClick={()=>navigate({to:module.path})} className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#151515] p-4 text-left transition hover:border-[#facc15]/60">
            <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#facc15] text-black"><Icon/></span>
            <span className="min-w-0 flex-1"><strong className="block">{module.label}</strong><small className="text-zinc-400">{module.title}</small></span><ChevronRight className="text-zinc-500"/>
          </button>;})}
        </div>
        {modules.length===0 && <p className="rounded-lg bg-[#151515] p-4 text-sm text-zinc-400">Nenhum módulo foi liberado para este usuário. Solicite permissão ao administrador.</p>}
      </section>
      <button onClick={()=>navigate({to:"/painel"})} className="w-full rounded-lg border border-white/15 p-3 text-sm text-zinc-300">Abrir sistema completo</button>
      <p className="text-center text-xs text-zinc-600">ALT FITNESS · Acesso administrativo protegido por permissões</p>
    </div>
  </main>;
}

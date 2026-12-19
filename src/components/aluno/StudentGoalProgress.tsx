import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Target, Trophy, MessageSquareText } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { appendStudentThread, parseStudentThread, parseWorkoutChangeNote, parseWorkoutReply, workoutChangeNote } from "@/lib/professor";

export function StudentGoalProgress({ studentId }: { studentId: string }) {
  const client = useQueryClient();
  const weekStart = new Date();
  weekStart.setHours(0,0,0,0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekIso = weekStart.toISOString();
  const { data } = useQuery({
    queryKey: ["student-goal-progress", weekIso.slice(0,10)],
    queryFn: async () => {
      const [{ data: goal, error: goalError }, { count, error: countError }, { data: event, error: eventError }] = await Promise.all([
        supabase.from("student_goals").select("weekly_sessions,target_weight,note").maybeSingle(),
        supabase.from("workout_sessions").select("id", { count: "exact", head: true })
          .eq("status", "concluido").gte("finished_at", weekIso)
          .lt("finished_at", new Date(new Date(weekIso).getTime() + 7 * 86400000).toISOString()),
        (supabase as any).from("student_goal_events").select("id,week_start,reached_at")
          .eq("week_start", weekIso.slice(0,10)).maybeSingle(),
      ]);
      if (goalError) throw goalError;
      if (countError) throw countError;
      if (eventError) throw eventError;
      return { goal, count: count ?? 0, reached: !!event };
    },
    refetchInterval: 60000,
  });
  const target = data?.goal?.weekly_sessions ?? 0;
  const progress = target > 0 ? Math.min(100, Math.round(((data?.count ?? 0) / target) * 100)) : 0;
  return <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
    <h2 className="mb-2 flex items-center gap-2 text-lg font-extrabold"><Target className="text-[#facc15]"/> Minha meta da semana</h2>
    {target > 0 ? <>
      <div className="flex items-end justify-between gap-3">
        <p className="text-sm text-zinc-300">{data?.count ?? 0} de {target} treinos concluídos</p>
        <strong className="text-[#facc15]">{progress}%</strong>
      </div>
      <div className="mt-2 h-3 overflow-hidden rounded-full bg-black"><div className="h-full rounded-full bg-[#facc15] transition-all" style={{width: progress+"%"}}/></div>
      {data?.goal?.target_weight != null && <p className="mt-2 text-sm text-zinc-300">Meta de peso: {Number(data.goal.target_weight).toLocaleString("pt-BR")} kg</p>}
      {parseStudentThread(data?.goal?.note).cleanNote && <p className="mt-2 text-sm text-zinc-400">{parseStudentThread(data?.goal?.note).cleanNote}</p>}
      {data?.reached && <p className="mt-3 flex items-center gap-2 font-bold text-emerald-400"><Trophy size={17}/> Meta semanal alcançada. Parabéns!</p>}
    </> : <p className="text-sm text-zinc-400">O professor ainda não definiu uma meta semanal.</p>}
    <div className="mt-4 border-t border-white/10 pt-3"><RequestWorkoutChange studentId={studentId} bare /></div>
  </section>;
}

/** Aluno pede troca de treino escolhendo o professor pelo nome, escreve o
 * que quer (ex.: tirar um exercício) e conversa com ele dentro dos
 * aplicativos, sem expor WhatsApp/contato. O professor responde pelo app
 * dele e a resposta aparece aqui e na Home do aluno. */
const DEFAULT_REVIEW_NOTE = "Olá, professor! Gostaria de revisar e trocar meu treino. Pode montar um treino novo para mim?";

export function RequestWorkoutChange({ studentId, bare = false }: { studentId: string; bare?: boolean }) {
  const client = useQueryClient();
  // Mensagem pré-definida sempre no campo ao abrir/voltar: o aluno edita,
  // apaga e escreve do jeito que quiser.
  const [note, setNote] = useState(DEFAULT_REVIEW_NOTE);
  const [professor, setProfessor] = useState<{ id: string; full_name: string } | null>(null);
  const [sending, setSending] = useState(false);
  const { data: team = [], isLoading: teamLoading } = useQuery({
    queryKey: ["student-professors"],
    queryFn: async () => {
      const { data } = await supabase.rpc("login_staff_list");
      return (data ?? []).filter((t: any) => /professor|instrutor|admin/i.test(t.cargo ?? ""));
    },
  });
  const { data: requests = [] } = useQuery({
    queryKey: ["student-workout-review-requests"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("student_workout_review_requests")
        .select("id,note,status,created_at,reviewed_at").order("created_at", { ascending: false }).limit(10);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 15000,
  });
  const { data: goal } = useQuery({
    queryKey: ["student-goal-thread", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("student_goals")
        .select("student_id,weekly_sessions,target_weight,note").eq("student_id", studentId).maybeSingle();
      if (error) throw error;
      return data;
    },
    refetchInterval: 15000,
  });
  const { data: replies = [] } = useQuery({
    queryKey: ["student-workout-replies", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("announcements")
        .select("id,title,body,created_at").order("created_at", { ascending: true }).limit(100);
      if (error) throw error;
      return (data ?? [])
        .map((a: any) => ({ ...a, reply: parseWorkoutReply(a.body) }))
        .filter((a: any) => a.reply.requestId);
    },
    refetchInterval: 15000,
  });
  const pending = requests.find((r: any) => r.status === "pendente");
  const pendingParsed = pending ? parseWorkoutChangeNote(pending.note) : null;
  const chosenId = professor?.id ?? pendingParsed?.professorId ?? null;
  const chosenName = professor?.full_name ?? pendingParsed?.professorName ?? null;
  const myComments = parseStudentThread(goal?.note).messages;
  // Sem a bolha fixa com o texto do pedido pendente: a conversa mostra só
  // os comentários e as respostas; o pedido continua existindo no banco.
  const thread = [
    ...myComments.map((m) => ({ at: m.at, who: "Você", text: m.text })),
    ...replies
      .filter((a: any) => !pending || a.reply.requestId === pending.id)
      .map((a: any) => ({ at: a.created_at, who: a.title.replace(/^Resposta de\s+/i, "") || "Professor", text: a.reply.text })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  async function send() {
    if (!pending && !professor) { toast.error("Toque no nome do professor que vai montar seu treino novo."); return; }
    if (pending && !note.trim()) { toast.error("Escreva o que você quer comentar para o professor."); return; }
    setSending(true);
    try {
      if (pending) {
        if (professor && professor.id !== pendingParsed?.professorId) {
          await (supabase as any).from("student_workout_review_requests")
            .update({ note: workoutChangeNote(professor.id, professor.full_name, pendingParsed?.text ?? note) })
            .eq("id", pending.id);
        }
        // Comentário na conversa: guardado na meta do aluno, que a equipe lê
        // no aplicativo do professor. Nada de WhatsApp/contato exposto.
        const { error } = await supabase.from("student_goals").upsert({
          student_id: studentId,
          weekly_sessions: goal?.weekly_sessions ?? null,
          target_weight: goal?.target_weight ?? null,
          note: appendStudentThread(goal?.note, note),
          updated_at: new Date().toISOString(),
        }, { onConflict: "student_id" });
        if (error) throw error;
        toast.success(`Comentário enviado para ${chosenName ?? "o professor"}. A resposta aparece aqui no aplicativo.`);
      } else {
        const { error } = await (supabase as any).from("student_workout_review_requests").insert({
          student_id: studentId,
          note: workoutChangeNote(professor!.id, professor!.full_name, note),
          status: "pendente",
        });
        if (error) throw error;
        toast.success(`Pedido enviado para ${professor!.full_name}. Ele responde aqui no aplicativo.`);
      }
      setNote(DEFAULT_REVIEW_NOTE);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["student-workout-review-requests"] }),
        client.invalidateQueries({ queryKey: ["student-goal-thread", studentId] }),
      ]);
    } catch {
      toast.error("Não foi possível enviar. Tente novamente.");
    } finally { setSending(false); }
  }
  const body = <>
    <h3 className="flex items-center gap-2 font-bold"><MessageSquareText size={17} className="text-[#facc15]"/> Pedir revisão / troca de treino</h3>
    <p className="mt-1 text-xs text-zinc-400">
      {pending
        ? `Pedido direcionado para ${chosenName ?? "o professor escolhido"}. Escreva abaixo o que você quer — por exemplo, tirar um exercício — e ele responde aqui, sem WhatsApp.`
        : "Toque no nome do professor para quem você quer direcionar o pedido e escreva o que você quer — por exemplo, tirar um exercício. Ele responde aqui no aplicativo, sem WhatsApp."}
    </p>
    <div className="mt-2 flex flex-wrap gap-2">
      {team.map((t: any) => (
        <button key={t.id} type="button"
          onClick={() => setProfessor(t)}
          className={"rounded-full px-3 py-1.5 text-[13px] font-black " + (chosenId === t.id ? "bg-[#facc15] text-black" : "border border-white/20 text-zinc-200")}>
          {t.full_name}{chosenId === t.id ? " ✓" : ""}
        </button>
      ))}
      {team.length === 0 && <p className="text-sm text-zinc-400">{teamLoading ? "Carregando professores…" : "Nenhum professor encontrado. Avise na recepção."}</p>}
    </div>
    {thread.length > 0 && (
      <div className="mt-3 space-y-2 rounded-lg bg-black p-3">
        <p className="text-xs font-bold text-zinc-400">Conversa com {chosenName ?? "o professor"}</p>
        {thread.map((m, i) => (
          <div key={i} className={m.who === "Você" ? "ml-6 rounded-lg bg-[#262626] p-2.5" : "mr-6 rounded-lg bg-[#1c2a1c] p-2.5"}>
            <p className="text-[11px] font-bold text-[#facc15]">{m.who}</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-zinc-100">{m.text}</p>
          </div>
        ))}
      </div>
    )}
    <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={3}
      placeholder={pending ? `Escreva para ${chosenName ?? "o professor"}: o que você quer mudar no treino?` : "Mensagem sugerida acima — altere como quiser. Ex.: tirar o agachamento, focar em pernas…"}
      className="mt-2 w-full rounded-lg border border-white/15 bg-black p-2.5 text-sm text-white" />
    <button type="button" onClick={() => void send()} disabled={sending || (!pending && !professor)}
      className="mt-2 w-full rounded-lg bg-[#facc15] px-4 py-3 font-black text-black disabled:opacity-50">
      {pending
        ? `Enviar comentário para ${chosenName ?? "o professor"}`
        : professor ? `Enviar pedido para ${professor.full_name}` : "Toque no nome do professor acima"}
    </button>
    {pending && <p className="mt-2 text-xs text-zinc-400">Assim que o treino novo for salvo, você recebe o aviso aqui no aplicativo.</p>}
    {requests.filter((r: any) => r.status !== "pendente").length > 0 && (
      <ul className="mt-3 space-y-2">{requests.filter((r: any) => r.status !== "pendente").slice(0, 3).map((r: any) => {
        const parsed = parseWorkoutChangeNote(r.note);
        return <li key={r.id} className="rounded-md bg-black p-2 text-xs">
          <span className={r.status === "atendido" ? "text-emerald-400" : "text-zinc-500"}>
            {r.status === "atendido" ? "Treino trocado ✓" : "Cancelado"}{parsed.professorName ? ` · pedido para ${parsed.professorName.split(" ")[0]}` : ""}
          </span>
        </li>;
      })}</ul>
    )}
  </>;
  return bare ? body : <section className="rounded-xl border border-white/10 bg-[#151515] p-4">{body}</section>;
}

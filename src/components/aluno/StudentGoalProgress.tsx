import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Target, Trophy, MessageSquareText } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { parseWorkoutChangeNote, workoutChangeNote } from "@/lib/professor";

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
      {data?.goal?.note && <p className="mt-2 text-sm text-zinc-400">{data.goal.note}</p>}
      {data?.reached && <p className="mt-3 flex items-center gap-2 font-bold text-emerald-400"><Trophy size={17}/> Meta semanal alcançada. Parabéns!</p>}
    </> : <p className="text-sm text-zinc-400">O professor ainda não definiu uma meta semanal.</p>}
    <div className="mt-4 border-t border-white/10 pt-3"><RequestWorkoutChange studentId={studentId} bare /></div>
  </section>;
}

/** Aluno pede troca de treino escolhendo o professor; o pedido chega no
 * aplicativo do professor escolhido e, ao salvar a ficha nova, o aluno
 * recebe o aviso com o nome de quem trocou. */
export function RequestWorkoutChange({ studentId, bare = false }: { studentId: string; bare?: boolean }) {
  const client = useQueryClient();
  const [note, setNote] = useState("");
  const [professor, setProfessor] = useState<{ id: string; full_name: string } | null>(null);
  const [sending, setSending] = useState(false);
  const { data: team = [] } = useQuery({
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
  const pending = requests.find((r: any) => r.status === "pendente");
  async function send() {
    if (!professor) { toast.error("Escolha o professor que vai montar seu treino novo."); return; }
    setSending(true);
    const { error } = await (supabase as any).from("student_workout_review_requests").insert({
      student_id: studentId,
      note: workoutChangeNote(professor.id, professor.full_name, note),
      status: "pendente",
    });
    setSending(false);
    if (error) { toast.error("Não foi possível enviar o pedido. Tente novamente."); return; }
    setNote("");
    toast.success(`Pedido enviado para ${professor.full_name}. Quando o treino novo estiver pronto, você recebe o aviso aqui.`);
    await client.invalidateQueries({ queryKey: ["student-workout-review-requests"] });
  }
  const body = <>
    <h3 className="flex items-center gap-2 font-bold"><MessageSquareText size={17} className="text-[#facc15]"/> Pedir revisão / troca de treino</h3>
    {pending ? (
      <p className="mt-2 rounded-lg bg-black p-3 text-sm text-amber-300">
        Pedido direcionado para {parseWorkoutChangeNote(pending.note).professorName ?? "o professor escolhido"}.
        Assim que o treino novo for salvo, você recebe o aviso aqui no aplicativo.
      </p>
    ) : (<>
      <p className="mt-1 text-xs text-zinc-400">Toque no nome do professor para quem você quer direcionar o pedido. Ele recebe no aplicativo dele; seu treino atual e seu histórico ficam guardados.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {team.map((t: any) => (
          <button key={t.id} type="button" onClick={() => setProfessor(t)}
            className={"rounded-full px-3 py-1.5 text-[13px] font-black " + (professor?.id === t.id ? "bg-[#facc15] text-black" : "border border-white/20 text-zinc-200")}>
            {t.full_name}
          </button>
        ))}
        {team.length === 0 && <p className="text-sm text-zinc-400">Carregando professores…</p>}
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={2}
        placeholder="Recado para o professor escolhido (opcional)" className="mt-2 w-full rounded-lg border border-white/15 bg-black p-2.5 text-sm text-white" />
      <button type="button" onClick={() => void send()} disabled={sending || !professor}
        className="mt-2 w-full rounded-lg bg-[#facc15] px-4 py-3 font-black text-black disabled:opacity-50">
        {professor ? `Enviar pedido para ${professor.full_name}` : "Toque no nome do professor acima"}
      </button>
    </>)}
    {requests.filter((r: any) => r.status !== "pendente").length > 0 && (
      <ul className="mt-3 space-y-2">{requests.filter((r: any) => r.status !== "pendente").slice(0, 3).map((r: any) => {
        const parsed = parseWorkoutChangeNote(r.note);
        return <li key={r.id} className="rounded-md bg-black p-2 text-xs">
          <span className={r.status === "atendido" ? "text-emerald-400" : "text-zinc-500"}>
            {r.status === "atendido" ? "Treino trocado ✓" : "Cancelado"}{parsed.professorName ? ` · pedido para ${parsed.professorName.split(" ")[0]}` : ""}
          </span>
          <p className="mt-1 text-zinc-500">{new Date(r.created_at).toLocaleString("pt-BR")}</p>
        </li>;
      })}</ul>
    )}
  </>;
  return bare ? body : <section className="rounded-xl border border-white/10 bg-[#151515] p-4">{body}</section>;
}

import { useQuery } from "@tanstack/react-query";
import { CalendarCheck } from "lucide-react";
import { supabase } from "@/lib/supabase-app";
import { attendanceDays } from "@/lib/attendance-days";

const fmtDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("pt-BR");
const fmtTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Sao_Paulo",
      })
    : null;

/** Frequência fechada e discreta, contada por DIA: entrada e saída no
 * mesmo dia = uma frequência; digitar de novo ou liberação extra no
 * mesmo dia não aumenta. Abre só se o aluno clicar. */
export function StudentAttendanceHistory() {
  const { data = [], isLoading } = useQuery({
    queryKey: ["student-attendance-history"],
    queryFn: async () => {
      const { data, error } = await supabase.from("attendance")
        .select("id,direction,allowed,reason,source,occurred_at")
        .order("occurred_at", { ascending: false }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 60000,
  });
  const days = attendanceDays(data);
  const last = days[0];
  return (
    <details className="rounded-xl border border-white/10 bg-[#151515] p-3">
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold text-zinc-200">
        <CalendarCheck size={16} className="text-[#facc15]" /> Minha frequência
        <span className="ml-auto text-xs font-normal text-zinc-400">
          {isLoading ? "carregando…" : last
            ? `última: ${fmtDay(last.day)} · ${days.length} ${days.length === 1 ? "dia" : "dias"}`
            : "nenhum registro"}
        </span>
      </summary>
      {days.length ? (
        <>
          <p className="mt-2 text-xs text-zinc-500">
            Um dia conta uma frequência: entrada e saída no mesmo dia não
            contam duas vezes.
          </p>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto pr-0.5">
            {days.map((d) => {
              const entry = fmtTime(d.firstEntry);
              const exit = fmtTime(d.lastExit);
              return (
                <li key={d.day} className="flex items-center justify-between gap-3 rounded bg-black px-2.5 py-1.5 text-[13px]">
                  <span>
                    {fmtDay(d.day)}
                    <small className="ml-2 text-zinc-500">
                      {entry ? `entrou ${entry}` : "sem entrada registrada"}
                      {exit ? ` · saiu ${exit}` : ""}
                    </small>
                  </span>
                  <span className="shrink-0 text-emerald-400">1 frequência</span>
                </li>
              );
            })}
          </ul>
        </>
      ) : <p className="mt-2 text-sm text-zinc-400">Nenhum registro de frequência encontrado.</p>}
    </details>
  );
}

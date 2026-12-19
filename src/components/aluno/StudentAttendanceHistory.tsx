import { useQuery } from "@tanstack/react-query";
import { CalendarCheck } from "lucide-react";
import { supabase } from "@/lib/supabase-app";

/** Frequência fechada e discreta: abre só se o aluno clicar, sem ocupar
 * a tela de Avaliação com a lista longa de entradas. */
export function StudentAttendanceHistory() {
  const { data = [], isLoading } = useQuery({
    queryKey: ["student-attendance-history"],
    queryFn: async () => {
      const { data, error } = await supabase.from("attendance")
        .select("id,direction,allowed,reason,source,occurred_at")
        .order("occurred_at", { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 60000,
  });
  const last = data[0];
  return (
    <details className="rounded-xl border border-white/10 bg-[#151515] p-3">
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold text-zinc-200">
        <CalendarCheck size={16} className="text-[#facc15]" /> Minha frequência
        <span className="ml-auto text-xs font-normal text-zinc-400">
          {isLoading ? "carregando…" : last
            ? `última: ${new Date(last.occurred_at).toLocaleDateString("pt-BR")} · ${data.length} registros`
            : "nenhum registro"}
        </span>
      </summary>
      {data.length ? (
        <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto pr-0.5">
          {data.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 rounded bg-black px-2.5 py-1.5 text-[13px]">
              <span>
                {item.direction === "entrada" ? "Entrada" : "Saída"}
                <small className="ml-2 text-zinc-500">{new Date(item.occurred_at).toLocaleString("pt-BR")}</small>
              </span>
              <span className={item.allowed ? "text-emerald-400" : "text-amber-300"}>
                {item.allowed ? "Registrada" : "Não autorizada"}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-zinc-400">Nenhum registro de frequência encontrado.</p>}
    </details>
  );
}

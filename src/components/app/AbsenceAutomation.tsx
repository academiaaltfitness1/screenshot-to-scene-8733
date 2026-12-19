import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { todayISO } from "@/lib/access";
import { absenceAnnouncement, selectAbsenceRecipients } from "@/lib/absence";

// Disparo automático de ausência, sistema para sistema.
//
// Com o ALT FITNESS aberto (recepção ou celular do administrador), o
// próprio sistema confere a frequência, identifica aluno regular há 7 dias
// sem vir e grava a mensagem nos avisos do ALT Aluno. O professor não vê
// campo de ausência nem manda essa mensagem: é só do ALT para o ALT Aluno.
// Uma mensagem por período de ausência (ver lib/absence.ts).

const LAST_RUN_KEY = "alt-ausencia-automatica-ultima-conferencia";
const RUN_EVERY_MS = 6 * 60 * 60 * 1000;

export function AbsenceAutomation({ userId, toleranceDays }: { userId: string; toleranceDays: number }) {
  const runningRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    async function run(force = false) {
      if (runningRef.current || cancelled) return;
      try {
        const lastRun = Number(localStorage.getItem(LAST_RUN_KEY) ?? 0);
        if (!force && Date.now() - lastRun < RUN_EVERY_MS) return;
      } catch { /* aparelho sem armazenamento: confere mesmo assim */ }
      runningRef.current = true;
      try {
        const since = new Date(Date.now() - 90 * 86400000).toISOString();
        const [studentsRes, attendanceRes, existingRes] = await Promise.all([
          supabase.from("student_overview")
            .select("id,name,status,valid_until,overdue_since,created_at")
            .eq("status", "ativo").limit(2000),
          supabase.from("attendance")
            .select("student_id,occurred_at")
            .eq("allowed", true).gte("occurred_at", since)
            .order("occurred_at", { ascending: false }).limit(10000),
          supabase.from("announcements")
            .select("body,created_at")
            .ilike("body", "%[[ALT_AUSENCIA:%")
            .order("created_at", { ascending: false }).limit(1000),
        ]);
        if (studentsRes.error) throw studentsRes.error;
        if (attendanceRes.error) throw attendanceRes.error;
        if (existingRes.error) throw existingRes.error;
        if (cancelled) return;

        const recipients = selectAbsenceRecipients(
          (studentsRes.data ?? []).filter((s) => s.id && s.name) as never,
          attendanceRes.data ?? [],
          existingRes.data ?? [],
          new Date(),
          todayISO(),
          toleranceDays,
        );

        // Um por vez, reconferindo o marcador antes de gravar: recepção e
        // celular abertos ao mesmo tempo não disparam duplicado para o
        // mesmo aluno.
        for (const recipient of recipients) {
          if (cancelled) return;
          const { data: already, error: checkError } = await supabase.from("announcements")
            .select("id,created_at")
            .ilike("body", `%[[ALT_MSG:aluno:${recipient.student.id}]]%[[ALT_AUSENCIA:%`)
            .order("created_at", { ascending: false }).limit(1);
          if (checkError) throw checkError;
          const lastSent = already?.[0]?.created_at;
          if (lastSent && (!recipient.lastSeenAt || lastSent > recipient.lastSeenAt)) continue;
          const { error } = await supabase.from("announcements")
            .insert(absenceAnnouncement(recipient, userId));
          if (error) throw error;
        }

        try { localStorage.setItem(LAST_RUN_KEY, String(Date.now())); } catch { /* idem */ }
      } catch (error) {
        // Automação silenciosa: falha aqui não pode travar a recepção.
        // Na próxima abertura/conferência o sistema tenta de novo.
        console.error("Ausência automática: não foi possível conferir agora", error);
      } finally {
        runningRef.current = false;
      }
    }

    void run();
    const timer = window.setInterval(() => void run(), 30 * 60 * 1000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [userId, toleranceDays]);

  return null;
}

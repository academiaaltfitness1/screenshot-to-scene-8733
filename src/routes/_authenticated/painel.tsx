import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BellRing, CalendarCheck, Unlock, Users } from "lucide-react";
import gymBg from "@/assets/gym-bg.webp";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
const shark = sharkAsset.url;
import { supabase } from "@/integrations/supabase/client";
import { useStaff, settingsQuery } from "@/hooks/use-staff";
import { MODULES, SHORTCUTS } from "@/lib/modules";
import { brl, fmtDate, addDaysISO } from "@/lib/format";
import { todayISO } from "@/lib/access";
import { cn } from "@/lib/utils";
import { checkAccess } from "@/lib/access";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/painel")({
  head: () => ({
    meta: [
      { title: "Painel — ALT FITNESS" },
      { name: "description", content: "Tela principal do sistema de gestão da Academia ALT FITNESS." },
      { property: "og:title", content: "Painel — ALT FITNESS" },
      { property: "og:description", content: "Tela principal do sistema de gestão da Academia ALT FITNESS." },
    ],
  }),
  component: Painel,
});

function Painel() {
  const navigate = useNavigate();
  const { can } = useStaff();
  const { data: settings } = useQuery(settingsQuery);
  const [releasingTurnstile, setReleasingTurnstile] = useState(false);

  async function releaseTurnstile() {
    if (releasingTurnstile) return;
    if (!can("catraca")) {
      toast.error("Seu usuário não tem permissão para liberar a catraca.");
      return;
    }
    setReleasingTurnstile(true);
    const startedAt = performance.now();
    try {
      const response = await fetch("http://127.0.0.1:3001/liberar", {
        method: "POST",
        cache: "no-store",
      });
      const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) {
        throw new Error(result.message || "O agente local não conseguiu enviar o comando à catraca.");
      }
      toast.success(`Comando enviado à catraca em ${Math.round(performance.now() - startedAt)} ms.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível comunicar com o agente local.");
    } finally {
      setReleasingTurnstile(false);
    }
  }
  const alertDays = settings?.bill_alert_days ?? 3;
  const tolerance = settings?.tolerance_days ?? 5;
  const today = todayISO();
  const tomorrow = addDaysISO(today, 1);
  const [detail, setDetail] = useState<"students" | "entries" | "overdue" | null>(null);

  const { data: alerts } = useQuery({
    queryKey: ["home-alerts", today, alertDays, tolerance, can("pagar"), can("frequencia")],
    queryFn: async () => {
      const limit = addDaysISO(today, alertDays);
      const start = new Date(`${today}T00:00:00`).toISOString();
      const end = new Date(`${tomorrow}T00:00:00`).toISOString();
      const [pay, rec, students, freq] = await Promise.all([
        can("pagar")
          ? supabase.from("payables").select("id, description, amount, due_date").is("paid_at", null).lte("due_date", limit).order("due_date")
          : Promise.resolve({ data: [] as { id: string; description: string; amount: number; due_date: string }[], error: null }),
        supabase.from("receivables").select("id, amount, due_date, description, students(name, matricula)").is("paid_at", null).lt("due_date", today).order("due_date"),
        supabase.from("student_overview").select("id, name, matricula, status, valid_until, overdue_since").order("name"),
        can("frequencia")
          ? supabase.from("attendance").select("id, occurred_at, direction, allowed, source, credential, students(name, matricula)").eq("allowed", true).eq("direction", "entrada").gte("occurred_at", start).lt("occurred_at", end).order("occurred_at", { ascending: false })
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (pay.error) throw pay.error;
      if (rec.error) throw rec.error;
      if (students.error) throw students.error;
      if (freq.error) throw freq.error;
      const regularStudents = (students.data ?? []).filter((s) =>
        checkAccess({ status: s.status ?? "ativo", valid_until: s.valid_until, overdue_since: s.overdue_since }, today, tolerance).allowed
      );
      return {
        payables: pay.data ?? [],
        overdueRec: rec.data ?? [],
        regularStudents,
        activeStudents: regularStudents.length,
        todayEntries: freq.data?.length ?? 0,
        entries: freq.data ?? [],
      };
    },
  });

  return (
    <div className="relative h-full min-h-0 overflow-hidden">
      <img src={gymBg} alt="" className="absolute inset-0 h-full w-full object-cover opacity-45" />
      <div className="absolute inset-0 bg-gradient-to-br from-background/70 via-background/40 to-primary/20" />
      <div className="relative flex h-full flex-col gap-2.5 overflow-hidden p-2.5 md:flex-row md:items-stretch">
        {/* Quadro flutuante de teclas de atalho */}
        <div className="w-full shrink-0 space-y-2 md:w-[290px]">
          <button
            type="button"
            onClick={releaseTurnstile}
            disabled={releasingTurnstile}
            title={can("catraca") ? "Enviar liberação diretamente ao agente local deste computador" : "Seu usuário não tem permissão para liberar a catraca"}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border-2 border-yellow-300 bg-yellow-400 px-4 py-2 text-base font-black tracking-wide text-black shadow-lg transition hover:bg-yellow-300 disabled:cursor-wait disabled:opacity-70"
          >
            <Unlock className="h-6 w-6" />
            {releasingTurnstile ? "ENVIANDO COMANDO..." : "LIBERAR CATRACA"}
          </button>
          <div className="overflow-hidden rounded-lg border border-primary-deep/30 bg-card/95 shadow-window backdrop-blur">
          <div className="bg-window-title px-3 py-1.5 text-primary-foreground">
            <h2 className="text-base font-bold tracking-wide">Teclas de atalho</h2>
          </div>
          <ul className="divide-y divide-border">
            {SHORTCUTS.map((key) => {
              const m = MODULES[key];
              const allowed = can(key);
              return (
                <li key={key}>
                  <button
                    type="button"
                    disabled={!allowed}
                    onClick={() => navigate({ to: m.path })}
                    className="flex w-full items-center gap-2 px-2.5 py-[3px] text-left text-[12.5px] leading-tight transition hover:bg-secondary disabled:opacity-40"
                  >
                    <span className="kbd-key">{m.fkey}</span>
                    <span className="font-medium">{m.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-2 md:w-[300px]">
          <div className="grid grid-cols-2 gap-2">
            <Stat icon={Users} label="Alunos ativos" value={alerts?.activeStudents ?? "…"} onClick={() => setDetail("students")} />
            <Stat icon={CalendarCheck} label="Entradas hoje" value={alerts?.todayEntries ?? "—"} onClick={() => setDetail("entries")} />
          </div>

          <div className="overflow-hidden rounded-lg border border-border bg-card/95 shadow-window backdrop-blur">
            <div className="flex items-center gap-2 bg-accent px-3 py-1.5 text-accent-foreground">
              <BellRing className="h-4 w-4" />
              <h2 className="font-bold tracking-wide">Alertas</h2>
            </div>
            <div className="max-h-44 space-y-1.5 overflow-auto p-2 text-sm">
              {alerts && alerts.overdueRec.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDetail("overdue")}
                  className="flex w-full items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-left"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  <span>
                    <strong>{alerts.overdueRec.length} mensalidade(s) vencida(s)</strong> —{" "}
                    {brl(alerts.overdueRec.reduce((a, r) => a + Number(r.amount), 0))}
                  </span>
                </button>
              )}
              {alerts?.payables.map((p) => {
                const overdue = p.due_date < today;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => navigate({ to: "/pagar" })}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-md border p-2 text-left",
                      overdue ? "border-destructive/30 bg-destructive/10" : "border-warning/40 bg-warning/15",
                    )}
                  >
                    <AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", overdue ? "text-destructive" : "text-warning-foreground")} />
                    <span>
                      <strong>{overdue ? "Conta vencida" : "Conta a vencer"}:</strong> {p.description} — {brl(p.amount)} ·{" "}
                      {fmtDate(p.due_date)}
                    </span>
                  </button>
                );
              })}
              {alerts && alerts.overdueRec.length === 0 && alerts.payables.length === 0 && (
                <p className="text-muted-foreground">Nenhuma conta vencida ou a vencer nos próximos {alertDays} dias.</p>
              )}
              {!alerts && <p className="text-muted-foreground">Carregando…</p>}
            </div>
          </div>
        </div>

        <div className="relative hidden min-w-0 flex-1 overflow-hidden rounded-lg border border-primary-deep/30 shadow-window lg:block">
          <img
            src={settings?.dashboard_mascot_url || shark}
            alt="Imagem do painel ALT FITNESS"
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        </div>
      </div>

      {detail && (
        <Dialog open onOpenChange={(open) => !open && setDetail(null)}>
          <DialogContent className="max-h-[85vh] max-w-2xl overflow-auto">
            <DialogHeader>
              <DialogTitle>
                {detail === "students" ? "Alunos ativos — acesso regular" : detail === "entries" ? "Entradas de hoje — " + today.split("-").reverse().join("/") : "Mensalidades vencidas"}
              </DialogTitle>
            </DialogHeader>

            {detail === "students" && (
              <div className="space-y-2">
                {(alerts?.regularStudents ?? []).map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
                    <div><strong>{s.name}</strong><div className="text-xs text-muted-foreground">Matrícula {s.matricula} · Válida até {fmtDate(s.valid_until)}</div></div>
                    <Badge variant="success">Regular</Badge>
                  </div>
                ))}
                {alerts && alerts.regularStudents.length === 0 && <p className="text-sm text-muted-foreground">Nenhum aluno com acesso regular hoje.</p>}
              </div>
            )}

            {detail === "entries" && (
              <div className="space-y-2">
                {(alerts?.entries ?? []).map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
                    <div><strong>{entry.students?.name ?? "Não identificado"}</strong><div className="text-xs text-muted-foreground">Matrícula {entry.students?.matricula ?? entry.credential ?? "—"} · {entry.source}</div></div>
                    <span className="whitespace-nowrap tabular-nums">{new Date(entry.occurred_at).toLocaleTimeString("pt-BR")}</span>
                  </div>
                ))}
                {alerts && alerts.entries.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma entrada liberada registrada hoje.</p>}
              </div>
            )}

            {detail === "overdue" && (
              <div className="space-y-2">
                {(alerts?.overdueRec ?? []).map((bill) => (
                  <div key={bill.id} className="flex items-center justify-between gap-3 rounded-md border border-destructive/20 p-3 text-sm">
                    <div><strong>{bill.students?.name ?? "Aluno não identificado"}</strong><div className="text-xs text-muted-foreground">{bill.description} · Vencimento {fmtDate(bill.due_date)}</div></div>
                    <strong className="whitespace-nowrap">{brl(bill.amount)}</strong>
                  </div>
                ))}
                {alerts && alerts.overdueRec.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma mensalidade vencida.</p>}
                {alerts && alerts.overdueRec.length > 0 && <div className="border-t pt-3 text-right font-bold">Total vencido: {brl(alerts.overdueRec.reduce((sum, bill) => sum + Number(bill.amount), 0))}</div>}
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Stat({ icon: Icon, label, value, onClick }: { icon: typeof Users; label: string; value: number | string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-lg border border-border bg-card/95 p-2 text-left shadow-window backdrop-blur transition hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <Icon className="h-4 w-4 text-primary" />
        {label}
      </div>
      <div className="mt-0.5 font-display text-2xl font-extrabold leading-none text-primary-deep">{value}</div>
    </button>
  );
}

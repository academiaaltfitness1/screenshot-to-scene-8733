import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, AlertTriangle, Check, ChevronDown, Printer, FileText, Info, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, EmptyRow, grid } from "@/components/app/common";
import { StudentPicker } from "@/components/app/StudentPicker";
import { PaymentProofReview } from "@/components/aluno/PaymentProofReview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useStaff, settingsQuery } from "@/hooks/use-staff";
import { brl, fmtDate, addDaysISO, addMonthsSameDayISO, errMsg } from "@/lib/format";
import { todayISO } from "@/lib/access";
import { PAYMENT_METHODS, recordCash } from "@/lib/cash";

export const Route = createFileRoute("/_authenticated/receber")({
  head: () => ({
    meta: [
      { title: "Contas a Receber — ALT FITNESS" },
      { name: "description", content: "Mensalidades pagas, pendentes e vencidas." },
      { property: "og:title", content: "Contas a Receber — ALT FITNESS" },
      { property: "og:description", content: "Mensalidades pagas, pendentes e vencidas." },
    ],
  }),
  component: ReceberPage,
});

type Receivable = Tables<"receivables"> & {
  students: { name: string; matricula: number | string; whatsapp: string | null } | null;
};

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** Valor efetivamente recebido (pode diferir do valor da conta). */
function receivedAmount(r: Receivable): number | null {
  if (!r.paid_at) return null;
  return r.paid_amount != null ? Number(r.paid_amount) : Number(r.amount);
}

function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ReceberPage() {
  const qc = useQueryClient();
  const { staff } = useStaff();
  const { data: settings } = useQuery(settingsQuery);
  const today = todayISO();
  const [mode, setMode] = useState<"mes" | "periodo">("mes");
  const [month, setMonth] = useState(String(Number(today.slice(5, 7))));
  const [year, setYear] = useState(today.slice(0, 4));
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [situation, setSituation] = useState("todas");
  const [method, setMethod] = useState("todas");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<Receivable> | null>(null);
  const [receiving, setReceiving] = useState<Receivable | null>(null);
  const [details, setDetails] = useState<Receivable | null>(null);
  const [showProofs, setShowProofs] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const soonLimit = addDaysISO(today, settings?.bill_alert_days ?? 3);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["receivables"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("receivables")
        .select("*, students(name, matricula, whatsapp)")
        .order("due_date")
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as unknown as Receivable[];
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (mode === "mes") {
        if (r.due_date.slice(0, 4) !== year || Number(r.due_date.slice(5, 7)) !== Number(month)) return false;
      } else if (r.due_date < from || r.due_date > to) return false;
      if (situation === "abertas" && r.paid_at) return false;
      if (situation === "recebidas" && !r.paid_at) return false;
      if (situation === "vencidas" && (r.paid_at || r.due_date >= today)) return false;
      if (method !== "todas" && r.payment_method !== method) return false;
      if (q && !`${r.students?.name ?? ""} ${r.students?.matricula ?? ""} ${r.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, mode, month, year, from, to, situation, method, search, today]);

  const totals = useMemo(
    () => ({
      geral: filtered.reduce((a, r) => a + Number(r.amount), 0),
      recebido: filtered.reduce((a, r) => a + (receivedAmount(r) ?? 0), 0),
      aReceber: filtered.filter((r) => !r.paid_at).reduce((a, r) => a + Number(r.amount), 0),
      vencido: filtered.filter((r) => !r.paid_at && r.due_date < today).reduce((a, r) => a + Number(r.amount), 0),
    }),
    [filtered, today],
  );
  const alerts = useMemo(() => rows.filter((r) => !r.paid_at && r.due_date <= soonLimit), [rows, soonLimit]);
  const selected = filtered.find((r) => r.id === selectedId) ?? null;

  const remove = async () => {
    if (!selected) return;
    const who = selected.students?.name ? `${selected.students.name} — ` : "";
    if (!confirm(`Excluir a conta "${who}${selected.description}" de ${fmtDate(selected.due_date)} (${brl(selected.amount)})?`)) return;
    const { error } = await supabase.from("receivables").delete().eq("id", selected.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Conta excluída");
    setSelectedId(null);
    qc.invalidateQueries({ queryKey: ["receivables"] });
    qc.invalidateQueries({ queryKey: ["students-overview"] });
    qc.invalidateQueries({ queryKey: ["home-alerts"] });
  };

  const printHtml = (title: string, body: string) => {
    const w = window.open("", "_blank", "width=800,height=600");
    if (!w) {
      toast.error("O navegador bloqueou a janela de impressão.");
      return;
    }
    w.document.write(
      `<html><head><title>${esc(title)}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border-bottom:1px solid #ccc;padding:4px 6px;text-align:left}.r{text-align:right}h1{font-size:18px}</style></head><body>${body}</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  };

  const receipt = () => {
    if (!selected) return;
    const r = selected;
    printHtml(
      "Recibo de recebimento",
      `<h1>ALT FITNESS — Recibo de recebimento</h1>
       <p><strong>Aluno:</strong> ${esc(r.students?.name ?? "—")}${r.students?.matricula != null ? ` (matrícula ${esc(String(r.students.matricula))})` : ""}</p>
       <p><strong>Histórico:</strong> ${esc(r.description)}</p>
       <p><strong>Vencimento:</strong> ${fmtDate(r.due_date)} &nbsp; <strong>Valor da conta:</strong> ${brl(r.amount)}</p>
       <p><strong>Pagamento:</strong> ${r.paid_at ? fmtDate(r.paid_at) : "em aberto"} &nbsp; <strong>Valor recebido:</strong> ${receivedAmount(r) != null ? brl(receivedAmount(r)) : "—"} &nbsp; <strong>Forma:</strong> ${esc(r.payment_method ?? "—")}</p>`,
    );
  };

  const report = () => {
    const lines = filtered
      .map(
        (r) =>
          `<tr><td>${esc(r.students?.name ?? "—")}</td><td>${esc(r.description)}</td><td>${fmtDate(r.due_date)}</td><td class="r">${brl(r.amount)}</td><td>${r.paid_at ? fmtDate(r.paid_at) : "—"}</td><td class="r">${receivedAmount(r) != null ? brl(receivedAmount(r)) : "—"}</td><td>${esc(r.payment_method ?? "—")}</td><td>${r.paid_at ? "✓" : ""}</td></tr>`,
      )
      .join("");
    printHtml(
      "Relatório de Contas a Receber",
      `<h1>ALT FITNESS — Relatório de Contas a Receber</h1>
       <table><thead><tr><th>Aluno</th><th>Histórico da conta</th><th>Vencimento</th><th class="r">Valor a Receber</th><th>Pagamento</th><th class="r">Valor Recebido</th><th>Forma</th><th>Pago</th></tr></thead><tbody>${lines}</tbody></table>
       <p><strong>Total Geral:</strong> ${brl(totals.geral)} &nbsp; <strong>Total Recebido:</strong> ${brl(totals.recebido)} &nbsp; <strong>Total a Receber:</strong> ${brl(totals.aReceber)}</p>`,
    );
  };

  const selCls = "h-8 bg-card text-[13px]";
  const labelCls = "text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

  return (
    <ModuleWindow module="receber" overlay>
      <div className="flex h-full min-h-0 flex-col">
        {alerts.length > 0 && (
          <div className="flex items-center gap-2 border-b border-warning/40 bg-warning/15 px-3 py-1 text-[13px]">
            <button
              type="button"
              onClick={() => setAlertsOpen((open) => !open)}
              aria-expanded={alertsOpen}
              title={alertsOpen ? "Ocultar alertas" : "Alertas ocultos — clique para ver"}
              className="flex shrink-0 items-center gap-1.5 font-semibold"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning-foreground" />
              Alertas ({alerts.length})
              <span className="text-[11px] font-medium text-muted-foreground">{alertsOpen ? "Ocultar" : "Clique para ver"}</span>
            </button>
            {alertsOpen && (
              <span>
                <strong>{alerts.length} conta(s) vencida(s) ou a vencer</strong> nos próximos {settings?.bill_alert_days ?? 3} dias —{" "}
                {brl(alerts.reduce((a, r) => a + Number(r.amount), 0))}
              </span>
            )}
          </div>
        )}

        {/* Filtros */}
        <div className="flex flex-wrap items-end gap-x-2 gap-y-1 border-b border-border bg-toolbar-gradient px-2 py-1.5">
          <div className="space-y-0.5">
            <div className={labelCls}>Consultar</div>
            <div className="flex overflow-hidden rounded-md border border-input">
              {(["mes", "periodo"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`h-8 px-2.5 text-[13px] ${mode === m ? "bg-primary font-semibold text-primary-foreground" : "bg-card hover:bg-secondary"}`}
                >
                  {m === "mes" ? "Por mês" : "Por período"}
                </button>
              ))}
            </div>
          </div>
          {mode === "mes" ? (
            <>
              <div className="space-y-0.5">
                <div className={labelCls}>Mês</div>
                <Select value={month} onValueChange={setMonth}>
                  <SelectTrigger className={`${selCls} w-32`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MESES.map((nome, i) => (
                      <SelectItem key={nome} value={String(i + 1)}>
                        {nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-0.5">
                <div className={labelCls}>Ano</div>
                <Input className={`${selCls} w-20`} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-0.5">
                <div className={labelCls}>De</div>
                <Input type="date" className={`${selCls} w-36`} value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="space-y-0.5">
                <div className={labelCls}>Até</div>
                <Input type="date" className={`${selCls} w-36`} value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            </>
          )}
          <div className="space-y-0.5">
            <div className={labelCls}>Situação</div>
            <Select value={situation} onValueChange={setSituation}>
              <SelectTrigger className={`${selCls} w-28`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas</SelectItem>
                <SelectItem value="abertas">Em aberto</SelectItem>
                <SelectItem value="recebidas">Recebidas</SelectItem>
                <SelectItem value="vencidas">Vencidas</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-0.5">
            <div className={labelCls}>Forma</div>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className={`${selCls} w-36`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas</SelectItem>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-40 flex-1 space-y-0.5">
            <div className={labelCls}>Procurar</div>
            <Input className={selCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Aluno, matrícula ou histórico…" />
          </div>
        </div>

        {/* Totais */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-0.5 border-b border-border bg-card px-3 py-1 text-[13px]">
          <span>
            Total Geral: <strong>{brl(totals.geral)}</strong>
          </span>
          <span>
            Total Recebido: <strong className="text-success">{brl(totals.recebido)}</strong>
          </span>
          <span>
            Total a Receber: <strong>{brl(totals.aReceber)}</strong>
          </span>
          {totals.vencido > 0 && (
            <span>
              Vencido: <strong className="text-destructive">{brl(totals.vencido)}</strong>
            </span>
          )}
          <span className="text-muted-foreground">{filtered.length} conta(s)</span>
        </div>

        {/* Grade */}
        <div className="min-h-0 flex-1 overflow-auto">
          <table className={grid.table}>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Aluno</th>
                <th className={grid.th}>Histórico da conta</th>
                <th className={`${grid.th} whitespace-nowrap`}>Data Vencimento</th>
                <th className={`${grid.th} text-right`}>Valor a Receber</th>
                <th className={`${grid.th} whitespace-nowrap`}>Data Pagamento</th>
                <th className={`${grid.th} text-right`}>Valor Recebido</th>
                <th className={grid.th}>Forma</th>
                <th className={`${grid.th} text-center`}>Pago</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <EmptyRow cols={8} text="Carregando…" />}
              {!isLoading && filtered.length === 0 && <EmptyRow cols={8} text="Nenhuma conta neste filtro. Use Lançar para incluir." />}
              {filtered.map((r) => {
                const overdue = !r.paid_at && r.due_date < today;
                const isSel = r.id === selectedId;
                return (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedId(r.id)}
                    onDoubleClick={() => setEdit(r)}
                    className={`${grid.tr} cursor-pointer ${isSel ? "bg-primary/15" : ""} ${overdue ? "font-semibold text-destructive" : ""}`}
                  >
                    <td className={grid.td}>
                      {r.students?.matricula != null && (
                        <span className="mr-1 font-mono text-xs text-muted-foreground">{r.students.matricula}</span>
                      )}
                      {r.students?.name ?? "—"}
                    </td>
                    <td className={grid.td}>{r.description}</td>
                    <td className={`${grid.td} whitespace-nowrap`}>{fmtDate(r.due_date)}</td>
                    <td className={`${grid.td} whitespace-nowrap text-right`}>{brl(r.amount)}</td>
                    <td className={`${grid.td} whitespace-nowrap`}>{r.paid_at ? fmtDate(r.paid_at) : "—"}</td>
                    <td className={`${grid.td} whitespace-nowrap text-right`}>{receivedAmount(r) != null ? brl(receivedAmount(r)) : "—"}</td>
                    <td className={grid.td}>{r.payment_method ?? "—"}</td>
                    <td className={`${grid.td} text-center`}>
                      {r.paid_at ? <Check className="mx-auto h-4 w-4 text-success" /> : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Operações */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border bg-toolbar-gradient px-2 py-1.5">
          <span className={`mr-1 ${labelCls}`}>Operações</span>
          <Button size="sm" variant="accent" onClick={() => setEdit({ description: "Mensalidade", due_date: today })}>
            <Plus /> Lançar
          </Button>
          <Button size="sm" variant="outline" disabled={!selected} onClick={() => selected && setEdit(selected)}>
            <Pencil /> Alterar
          </Button>
          <Button size="sm" variant="outline" disabled={!selected || !staff?.isAdmin} onClick={() => void remove()}>
            <Trash2 className="text-destructive" /> Excluir
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                Mais opções <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem disabled={!selected || !!selected?.paid_at} onClick={() => selected && setReceiving(selected)}>
                <CheckCircle2 /> Receber pagamento
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selected} onClick={receipt}>
                <FileText /> Recibo de recebimento
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selected} onClick={() => selected && setDetails(selected)}>
                <Info /> Detalhes do recebimento
              </DropdownMenuItem>
              <DropdownMenuItem onClick={report}>
                <Printer /> Relatório de Contas a Receber
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant={showProofs ? "secondary" : "outline"} className="ml-auto" onClick={() => setShowProofs((v) => !v)}>
            Comprovantes do aplicativo
          </Button>
          {selected && (
            <span className="w-full truncate text-[13px] text-muted-foreground sm:w-auto">
              {selected.students?.name ? `${selected.students.name} — ` : ""}
              {selected.description}
            </span>
          )}
        </div>

        {/* Comprovantes enviados pelo ALT ALUNO (mesma revisão de antes) */}
        {showProofs && (
          <div className="max-h-[40%] shrink-0 overflow-auto border-t border-border px-2 pb-2 [&>section]:mt-2">
            <PaymentProofReview />
          </div>
        )}
      </div>

      {edit && <ReceivableDialog r={edit} onClose={() => setEdit(null)} />}
      {receiving && <ReceiveDialog r={receiving} onClose={() => setReceiving(null)} />}
      {details && (
        <Dialog open onOpenChange={(o) => !o && setDetails(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Detalhes do recebimento</DialogTitle>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="font-semibold">Aluno</dt>
              <dd>
                {details.students?.name ?? "—"}
                {details.students?.matricula != null ? ` (matrícula ${details.students.matricula})` : ""}
              </dd>
              {details.students?.whatsapp && (
                <>
                  <dt className="font-semibold">WhatsApp</dt>
                  <dd>{details.students.whatsapp}</dd>
                </>
              )}
              <dt className="font-semibold">Histórico</dt>
              <dd>{details.description}</dd>
              <dt className="font-semibold">Vencimento</dt>
              <dd>
                {fmtDate(details.due_date)} — {brl(details.amount)}
              </dd>
              <dt className="font-semibold">Pagamento</dt>
              <dd>
                {details.paid_at
                  ? `${fmtDate(details.paid_at)} — ${brl(receivedAmount(details))} (${details.payment_method ?? "forma não informada"})`
                  : "Em aberto"}
              </dd>
            </dl>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDetails(null)}>
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </ModuleWindow>
  );
}

function parseMoney(v: string): number {
  return Number(v.replace(/\./g, "").replace(",", "."));
}

function invalidateReceivables(qc: ReturnType<typeof useQueryClient>) {
  ["receivables", "students-overview", "home-alerts"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

function ReceiveDialog({ r, onClose }: { r: Receivable; onClose: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState(String(r.amount).replace(".", ","));
  const [method, setMethod] = useState("Dinheiro");
  const save = useMutation({
    mutationFn: async () => {
      const value = parseMoney(amount);
      if (!date || !(value > 0)) throw new Error("Informe a data e o valor recebido.");
      const { error } = await supabase
        .from("receivables")
        .update({ paid_at: `${date}T12:00:00`, paid_amount: value, payment_method: method })
        .eq("id", r.id);
      if (error) throw error;
      return recordCash("entrada", value, method, `Recebimento: ${r.students?.name ?? ""} — ${r.description}`);
    },
    onSuccess: (inCash) => {
      toast.success(inCash ? "Pagamento recebido e lançado no caixa" : "Pagamento recebido (caixa fechado)");
      invalidateReceivables(qc);
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Receber pagamento</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          <strong>{r.students?.name ?? "Aluno"}</strong> — {r.description}, vencimento {fmtDate(r.due_date)}, valor {brl(r.amount)}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data do pagamento">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Valor recebido">
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Forma" className="col-span-2">
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="success" disabled={save.isPending} onClick={() => save.mutate()}>
            Confirmar recebimento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceivableDialog({ r, onClose }: { r: Partial<Receivable>; onClose: () => void }) {
  const qc = useQueryClient();
  const [student, setStudent] = useState<string | null>(r.student_id ?? null);
  const [desc, setDesc] = useState(r.description ?? "Mensalidade");
  const [amount, setAmount] = useState(r.amount != null ? String(r.amount).replace(".", ",") : "");
  const [due, setDue] = useState(r.due_date ?? todayISO());
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [repeatMonths, setRepeatMonths] = useState("12");
  const [isPaid, setIsPaid] = useState(!!r.paid_at);
  const [paidDate, setPaidDate] = useState(r.paid_at ? r.paid_at.slice(0, 10) : todayISO());
  const [paidValue, setPaidValue] = useState(
    r.id && r.paid_at ? String(r.paid_amount ?? r.amount).replace(".", ",") : "",
  );
  const [method, setMethod] = useState(r.payment_method ?? "Dinheiro");

  const save = useMutation({
    mutationFn: async () => {
      if (!r.id && !student) throw new Error("Selecione o aluno.");
      if (!desc.trim()) throw new Error("Informe o histórico da conta.");
      if (!due) throw new Error("Informe o vencimento.");
      const value = parseMoney(amount);
      if (!(value > 0)) throw new Error("Informe o valor a receber.");
      const paid = isPaid ? (paidValue ? parseMoney(paidValue) : value) : null;
      if (isPaid && !(paid! > 0)) throw new Error("Informe o valor recebido.");
      const base = {
        student_id: student,
        description: desc.trim(),
        amount: value,
        paid_at: isPaid ? `${paidDate}T12:00:00` : null,
        paid_amount: paid,
        payment_method: isPaid ? method : null,
      };
      const cashDesc = `Recebimento: ${r.students?.name ?? ""} — ${base.description}`;
      if (r.id) {
        const { error } = await supabase.from("receivables").update({ ...base, due_date: due }).eq("id", r.id);
        if (error) throw error;
        if (!r.paid_at && isPaid) await recordCash("entrada", paid!, method, cashDesc);
        return 1;
      }
      const n = repeatMonthly ? Math.max(2, Math.min(36, Number(repeatMonths) || 12)) : 1;
      const rows = Array.from({ length: n }, (_, i) => ({
        ...base,
        due_date: addMonthsSameDayISO(due, i),
        // Só a primeira nasce recebida; as repetições dos próximos meses ficam em aberto.
        paid_at: i === 0 ? base.paid_at : null,
        paid_amount: i === 0 ? base.paid_amount : null,
        payment_method: i === 0 ? base.payment_method : null,
      }));
      const { error } = await supabase.from("receivables").insert(rows);
      if (error) throw error;
      if (isPaid) await recordCash("entrada", paid!, method, cashDesc);
      return n;
    },
    onSuccess: (n) => {
      toast.success(n > 1 ? `Conta lançada e repetida por ${n} meses` : "Conta salva");
      invalidateReceivables(qc);
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{r.id ? "Alterar conta" : "Lançar conta a receber"}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Aluno" className="col-span-2">
            <StudentPicker
              value={student}
              onChange={setStudent}
              {...(r.id ? { allowEmpty: "Sem aluno (avulso)" } : {})}
            />
          </Field>
          <Field label="Histórico da conta" className="col-span-2">
            <Input value={desc} onChange={(e) => setDesc(e.target.value)} />
          </Field>
          <Field label="Valor a receber">
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" />
          </Field>
          <Field label="Data de vencimento">
            <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          {!r.id && (
            <div className="col-span-2 flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <Checkbox checked={repeatMonthly} onCheckedChange={(v) => setRepeatMonthly(v === true)} />
                Repetir todo mês
              </label>
              {repeatMonthly ? (
                <label className="flex items-center gap-2 text-sm">
                  por
                  <Input
                    type="number"
                    min={2}
                    max={36}
                    className="h-8 w-20"
                    value={repeatMonths}
                    onChange={(e) => setRepeatMonths(e.target.value)}
                  />
                  meses
                </label>
              ) : (
                <span className="text-sm text-muted-foreground">Conta única, só neste vencimento.</span>
              )}
            </div>
          )}
          <div className="col-span-2 flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox checked={isPaid} onCheckedChange={(v) => setIsPaid(v === true)} />
              Já está recebida
            </label>
            {isPaid && (
              <>
                <Input type="date" className="h-8 w-36" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} aria-label="Data do pagamento" />
                <Input
                  className="h-8 w-28"
                  value={paidValue}
                  onChange={(e) => setPaidValue(e.target.value)}
                  inputMode="decimal"
                  placeholder="Valor recebido"
                  aria-label="Valor recebido"
                />
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger className="h-8 w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="hero" disabled={save.isPending} onClick={() => save.mutate()}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

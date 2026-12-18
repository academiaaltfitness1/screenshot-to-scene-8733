import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, AlertTriangle, Check, ChevronDown, Printer, FileText, Info, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, EmptyRow, grid } from "@/components/app/common";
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

export const Route = createFileRoute("/_authenticated/pagar")({
  head: () => ({
    meta: [
      { title: "Contas a Pagar — ALT FITNESS" },
      { name: "description", content: "Despesas da academia com alertas de vencimento." },
      { property: "og:title", content: "Contas a Pagar — ALT FITNESS" },
      { property: "og:description", content: "Despesas da academia com alertas de vencimento." },
    ],
  }),
  component: PagarPage,
});

type Payable = Tables<"payables">;
const CATEGORIES = [
  "Aluguel",
  "Energia",
  "Água",
  "Internet",
  "Salários",
  "Contabilidade",
  "Sistema",
  "Cartão de crédito",
  "Higiene / Limpeza",
  "Manutenção",
  "Equipamentos",
  "Impostos",
  "Fornecedores",
  "Despesas gerais",
];
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** O valor efetivamente pago pode diferir do valor da conta (ex.: luz).
 *  Como a tabela não tem coluna própria, ele fica guardado no início das
 *  observações, num marcador que a tela lê e não mostra. */
const PAID_RE = /^\[\[pago:([0-9]+(?:\.[0-9]+)?)\]\]\s?/;
function paidAmount(p: Payable): number | null {
  if (!p.paid_at) return null;
  const m = PAID_RE.exec(p.notes ?? "");
  return m ? Number(m[1]) : Number(p.amount);
}
function cleanNotes(notes: string | null | undefined): string {
  return (notes ?? "").replace(PAID_RE, "");
}
function withPaidAmount(notes: string, paid: number | null): string | null {
  const rest = notes.trim();
  if (paid == null) return rest || null;
  return `[[pago:${paid.toFixed(2)}]]${rest ? ` ${rest}` : ""}`;
}

/** Contas de dezembro/2026 lançadas a pedido do Ademar (referência do SCA).
 *  Entram uma única vez por computador e só as que ainda não existirem. */
const SEED_KEY = "alt-pagar-seed-2026-12-v1";
const SEED: Array<Partial<Payable> & { description: string; due_date: string; amount: number }> = [
  { description: "CONTA DE LUZ", category: "Energia", due_date: "2026-12-03", amount: 385, paid_at: "2026-12-03T12:00:00", notes: "[[pago:499.00]]" },
  { description: "PAGAMENTO DE FUNCIONÁRIO (ADEMAR PEDRO DE ALMEIDA)", category: "Salários", due_date: "2026-12-05", amount: 2500 },
  { description: "CONTA DE ÁGUA", category: "Água", due_date: "2026-12-07", amount: 163, paid_at: "2026-12-07T12:00:00", notes: "[[pago:184.00]]" },
  { description: "ÁGUA/ ITENS DE NATAL PARA FUNCIONARIOS", category: "Despesas gerais", due_date: "2026-12-10", amount: 190 },
  { description: "INSS", category: "Impostos", due_date: "2026-12-12", amount: 178, paid_at: "2026-12-11T12:00:00", notes: "[[pago:155.00]]" },
  { description: "PAGAMENTO DE FUNCIONÁRIO (CARLOS ROBERTO SOUZA ROLL)", category: "Salários", due_date: "2026-12-15", amount: 633, paid_at: "2026-12-15T12:00:00", notes: "[[pago:575.00]]" },
  { description: "ALUGUEL", category: "Aluguel", due_date: "2026-12-18", amount: 4600 },
  { description: "CARTAO CREDITO", category: "Cartão de crédito", due_date: "2026-12-20", amount: 1760 },
  { description: "INTERNET", category: "Internet", due_date: "2026-12-26", amount: 120 },
  { description: "SISTEMA SCA", category: "Sistema", due_date: "2026-12-27", amount: 126 },
  { description: "CONTABILIDADE", category: "Contabilidade", due_date: "2026-12-30", amount: 300 },
  { description: "PRODUTOS HIGIENE / LIMPEZA", category: "Higiene / Limpeza", due_date: "2026-12-30", amount: 400 },
  { description: "PAGAMENTO DE FUNCIONÁRIO (ROSEMEIRE ANDRADE DA SILVA BALBINO)", category: "Salários", due_date: "2026-12-30", amount: 450 },
  { description: "PAGAMENTO DE FUNCIONÁRIO (ANA BEATRIZ ACÁCIO DA SILVA)", category: "Salários", due_date: "2026-12-30", amount: 390 },
  { description: "PAGAMENTO DE FUNCIONÁRIO (HENRIQUE ZANCHETTA)", category: "Salários", due_date: "2026-12-30", amount: 815 },
  { description: "PAGAMENTO DE FUNCIONÁRIO (CARLOS ROBERTO SOUZA ROLL)", category: "Salários", due_date: "2026-12-30", amount: 575 },
  { description: "PAGAMENTO DE FUNCIONÁRIO (GILMAR (MUAY THAI))", category: "Salários", due_date: "2026-12-30", amount: 300 },
];

function PagarPage() {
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
  const [category, setCategory] = useState("todas");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<Payable> | null>(null);
  const [paying, setPaying] = useState<Payable | null>(null);
  const [details, setDetails] = useState<Payable | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const soonLimit = addDaysISO(today, settings?.bill_alert_days ?? 3);
  const seeded = useRef(false);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["payables"],
    queryFn: async () => {
      const { data, error } = await supabase.from("payables").select("*").order("due_date").limit(2000);
      if (error) throw error;
      return data;
    },
  });

  // Lança as contas de dezembro/2026 uma única vez neste computador,
  // sem duplicar as que já existirem. Excluir depois não traz de volta.
  useEffect(() => {
    if (seeded.current || isLoading) return;
    seeded.current = true;
    try {
      if (localStorage.getItem(SEED_KEY)) return;
    } catch {
      return;
    }
    const missing = SEED.filter(
      (s) => !rows.some((r) => r.description === s.description && r.due_date === s.due_date && Number(r.amount) === s.amount),
    );
    const finish = () => {
      try {
        localStorage.setItem(SEED_KEY, "1");
      } catch {
        /* sem armazenamento local, a conferência por descrição evita duplicar */
      }
    };
    if (missing.length === 0) {
      finish();
      return;
    }
    void supabase
      .from("payables")
      .insert(missing)
      .then(({ error }) => {
        if (error) return; // tenta de novo na próxima abertura
        finish();
        qc.invalidateQueries({ queryKey: ["payables"] });
      });
  }, [isLoading, rows, qc]);

  const categories = useMemo(
    () => Array.from(new Set([...CATEGORIES, ...rows.map((r) => r.category)])).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (mode === "mes") {
        if (r.due_date.slice(0, 4) !== year || Number(r.due_date.slice(5, 7)) !== Number(month)) return false;
      } else if (r.due_date < from || r.due_date > to) return false;
      if (situation === "abertas" && r.paid_at) return false;
      if (situation === "pagas" && !r.paid_at) return false;
      if (situation === "vencidas" && (r.paid_at || r.due_date >= today)) return false;
      if (method !== "todas" && r.payment_method !== method) return false;
      if (category !== "todas" && r.category !== category) return false;
      if (q && !`${r.description} ${r.supplier ?? ""} ${r.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, mode, month, year, from, to, situation, method, category, search, today]);

  const totals = useMemo(
    () => ({
      geral: filtered.reduce((a, r) => a + Number(r.amount), 0),
      pago: filtered.reduce((a, r) => a + (paidAmount(r) ?? 0), 0),
      aPagar: filtered.filter((r) => !r.paid_at).reduce((a, r) => a + Number(r.amount), 0),
    }),
    [filtered],
  );
  const alerts = useMemo(() => rows.filter((r) => !r.paid_at && r.due_date <= soonLimit), [rows, soonLimit]);
  const selected = filtered.find((r) => r.id === selectedId) ?? null;

  const remove = async () => {
    if (!selected) return;
    if (!confirm(`Excluir a conta "${selected.description}" de ${fmtDate(selected.due_date)} (${brl(selected.amount)})?`)) return;
    const { error } = await supabase.from("payables").delete().eq("id", selected.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Conta excluída");
    setSelectedId(null);
    qc.invalidateQueries({ queryKey: ["payables"] });
    qc.invalidateQueries({ queryKey: ["home-alerts"] });
  };

  const printHtml = (title: string, body: string) => {
    const w = window.open("", "_blank", "width=800,height=600");
    if (!w) {
      toast.error("O navegador bloqueou a janela de impressão.");
      return;
    }
    w.document.write(
      `<html><head><title>${title}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border-bottom:1px solid #ccc;padding:4px 6px;text-align:left}.r{text-align:right}h1{font-size:18px}</style></head><body>${body}</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  };

  const receipt = () => {
    if (!selected) return;
    const p = selected;
    printHtml(
      "Recibo de pagamento",
      `<h1>ALT FITNESS — Recibo de pagamento</h1>
       <p><strong>Histórico:</strong> ${p.description}</p>
       <p><strong>Vencimento:</strong> ${fmtDate(p.due_date)} &nbsp; <strong>Valor da conta:</strong> ${brl(p.amount)}</p>
       <p><strong>Pagamento:</strong> ${p.paid_at ? fmtDate(p.paid_at) : "em aberto"} &nbsp; <strong>Valor pago:</strong> ${paidAmount(p) != null ? brl(paidAmount(p)) : "—"} &nbsp; <strong>Forma:</strong> ${p.payment_method ?? "—"}</p>
       ${cleanNotes(p.notes) ? `<p><strong>Observações:</strong> ${cleanNotes(p.notes)}</p>` : ""}`,
    );
  };

  const report = () => {
    const lines = filtered
      .map(
        (r) =>
          `<tr><td>${r.description}</td><td>${fmtDate(r.due_date)}</td><td class="r">${brl(r.amount)}</td><td>${r.paid_at ? fmtDate(r.paid_at) : "—"}</td><td class="r">${paidAmount(r) != null ? brl(paidAmount(r)) : "—"}</td><td>${r.payment_method ?? "—"}</td><td>${r.paid_at ? "✓" : ""}</td></tr>`,
      )
      .join("");
    printHtml(
      "Relatório de Contas a Pagar",
      `<h1>ALT FITNESS — Relatório de Contas a Pagar</h1>
       <table><thead><tr><th>Histórico da conta</th><th>Vencimento</th><th class="r">Valor a Pagar</th><th>Pagamento</th><th class="r">Valor Pago</th><th>Forma</th><th>Pago</th></tr></thead><tbody>${lines}</tbody></table>
       <p><strong>Total Geral:</strong> ${brl(totals.geral)} &nbsp; <strong>Total Pago:</strong> ${brl(totals.pago)} &nbsp; <strong>Total a Pagar:</strong> ${brl(totals.aPagar)}</p>`,
    );
  };

  const selCls = "h-8 bg-card text-[13px]";
  const labelCls = "text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

  return (
    <ModuleWindow module="pagar" overlay>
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
                <SelectItem value="pagas">Pagas</SelectItem>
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
          <div className="space-y-0.5">
            <div className={labelCls}>Plano de Conta</div>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className={`${selCls} w-40`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todos</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-40 flex-1 space-y-0.5">
            <div className={labelCls}>Procurar</div>
            <Input className={selCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Histórico, fornecedor…" />
          </div>
        </div>

        {/* Totais */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-0.5 border-b border-border bg-card px-3 py-1 text-[13px]">
          <span>
            Total Geral: <strong>{brl(totals.geral)}</strong>
          </span>
          <span>
            Total Pago: <strong className="text-success">{brl(totals.pago)}</strong>
          </span>
          <span>
            Total a Pagar: <strong className="text-destructive">{brl(totals.aPagar)}</strong>
          </span>
          <span className="text-muted-foreground">{filtered.length} conta(s)</span>
        </div>

        {/* Grade */}
        <div className="min-h-0 flex-1 overflow-auto">
          <table className={grid.table}>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Histórico da conta</th>
                <th className={`${grid.th} whitespace-nowrap`}>Data Vencimento</th>
                <th className={`${grid.th} text-right`}>Valor a Pagar</th>
                <th className={`${grid.th} whitespace-nowrap`}>Data Pagamento</th>
                <th className={`${grid.th} text-right`}>Valor Pago</th>
                <th className={grid.th}>Forma</th>
                <th className={`${grid.th} text-center`}>Pago</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <EmptyRow cols={7} text="Carregando…" />}
              {!isLoading && filtered.length === 0 && <EmptyRow cols={7} text="Nenhuma conta neste filtro. Use Lançar para incluir." />}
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
                    <td className={grid.td}>{r.description}</td>
                    <td className={`${grid.td} whitespace-nowrap`}>{fmtDate(r.due_date)}</td>
                    <td className={`${grid.td} whitespace-nowrap text-right`}>{brl(r.amount)}</td>
                    <td className={`${grid.td} whitespace-nowrap`}>{r.paid_at ? fmtDate(r.paid_at) : "—"}</td>
                    <td className={`${grid.td} whitespace-nowrap text-right`}>{paidAmount(r) != null ? brl(paidAmount(r)) : "—"}</td>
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
          <Button size="sm" variant="accent" onClick={() => setEdit({ category: "Despesas gerais", due_date: today })}>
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
              <DropdownMenuItem disabled={!selected || !!selected?.paid_at} onClick={() => selected && setPaying(selected)}>
                <CheckCircle2 /> Baixar pagamento
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selected} onClick={receipt}>
                <FileText /> Recibo de pagamento
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selected} onClick={() => selected && setDetails(selected)}>
                <Info /> Detalhes do pagamento
              </DropdownMenuItem>
              <DropdownMenuItem onClick={report}>
                <Printer /> Relatório de Contas a Pagar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {selected && <span className="ml-2 truncate text-[13px] text-muted-foreground">{selected.description}</span>}
        </div>
      </div>

      {edit && <PayableDialog p={edit} categories={categories} onClose={() => setEdit(null)} />}
      {paying && <PayDialog p={paying} onClose={() => setPaying(null)} />}
      {details && (
        <Dialog open onOpenChange={(o) => !o && setDetails(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Detalhes do pagamento</DialogTitle>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="font-semibold">Histórico</dt>
              <dd>{details.description}</dd>
              <dt className="font-semibold">Plano de Conta</dt>
              <dd>{details.category}</dd>
              {details.supplier && (
                <>
                  <dt className="font-semibold">Fornecedor</dt>
                  <dd>{details.supplier}</dd>
                </>
              )}
              <dt className="font-semibold">Vencimento</dt>
              <dd>
                {fmtDate(details.due_date)} — {brl(details.amount)}
              </dd>
              <dt className="font-semibold">Pagamento</dt>
              <dd>
                {details.paid_at
                  ? `${fmtDate(details.paid_at)} — ${brl(paidAmount(details))} (${details.payment_method ?? "forma não informada"})`
                  : "Em aberto"}
              </dd>
              {cleanNotes(details.notes) && (
                <>
                  <dt className="font-semibold">Observações</dt>
                  <dd>{cleanNotes(details.notes)}</dd>
                </>
              )}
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

function PayDialog({ p, onClose }: { p: Payable; onClose: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState(String(p.amount).replace(".", ","));
  const [method, setMethod] = useState(p.payment_method ?? "Pix");
  const save = useMutation({
    mutationFn: async () => {
      const value = parseMoney(amount);
      if (!date || !(value > 0)) throw new Error("Informe a data e o valor pago.");
      const { error } = await supabase
        .from("payables")
        .update({ paid_at: `${date}T12:00:00`, payment_method: method, notes: withPaidAmount(cleanNotes(p.notes), value) })
        .eq("id", p.id);
      if (error) throw error;
      return recordCash("saida", value, method, `Pagamento: ${p.description}`);
    },
    onSuccess: (inCash) => {
      toast.success(inCash ? "Conta paga e lançada no caixa" : "Conta paga");
      qc.invalidateQueries({ queryKey: ["payables"] });
      qc.invalidateQueries({ queryKey: ["home-alerts"] });
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Baixar pagamento</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          <strong>{p.description}</strong> — vencimento {fmtDate(p.due_date)}, valor {brl(p.amount)}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data do pagamento">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Valor pago">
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
          <Button variant="hero" disabled={save.isPending} onClick={() => save.mutate()}>
            Confirmar pagamento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PayableDialog({ p, categories, onClose }: { p: Partial<Payable>; categories: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Partial<Payable>>(p);
  const [amount, setAmount] = useState(p.amount != null ? String(p.amount).replace(".", ",") : "");
  const [notes, setNotes] = useState(cleanNotes(p.notes));
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [repeatMonths, setRepeatMonths] = useState("12");
  const [isPaid, setIsPaid] = useState(!!p.paid_at);
  const [paidDate, setPaidDate] = useState(p.paid_at ? p.paid_at.slice(0, 10) : todayISO());
  const [paidValue, setPaidValue] = useState(
    p.id && paidAmount(p as Payable) != null ? String(paidAmount(p as Payable)).replace(".", ",") : "",
  );

  const save = useMutation({
    mutationFn: async () => {
      if (!f.description?.trim()) throw new Error("Informe o histórico da conta.");
      if (!f.due_date) throw new Error("Informe o vencimento.");
      const value = parseMoney(amount);
      if (!(value > 0)) throw new Error("Informe o valor a pagar.");
      const paid = isPaid ? (paidValue ? parseMoney(paidValue) : value) : null;
      if (isPaid && !(paid! > 0)) throw new Error("Informe o valor pago.");
      const base = {
        description: f.description.trim(),
        supplier: f.supplier?.trim() || null,
        category: f.category ?? "Despesas gerais",
        amount: value,
        notes: withPaidAmount(notes, paid),
        payment_method: isPaid ? (f.payment_method ?? "Pix") : (f.payment_method ?? null),
        paid_at: isPaid ? `${paidDate}T12:00:00` : null,
      };
      if (f.id) {
        const { error } = await supabase.from("payables").update({ ...base, due_date: f.due_date }).eq("id", f.id);
        if (error) throw error;
        if (!p.paid_at && isPaid) await recordCash("saida", paid!, base.payment_method!, `Pagamento: ${base.description}`);
        return 1;
      }
      const n = repeatMonthly ? Math.max(2, Math.min(36, Number(repeatMonths) || 12)) : 1;
      const rows = Array.from({ length: n }, (_, i) => ({
        ...base,
        due_date: addMonthsSameDayISO(f.due_date!, i),
        // Só a primeira nasce paga; as repetições dos próximos meses ficam em aberto.
        paid_at: i === 0 ? base.paid_at : null,
        notes: i === 0 ? base.notes : notes.trim() || null,
      }));
      const { error } = await supabase.from("payables").insert(rows);
      if (error) throw error;
      if (isPaid) await recordCash("saida", paid!, base.payment_method!, `Pagamento: ${base.description}`);
      return n;
    },
    onSuccess: (n) => {
      toast.success(n > 1 ? `Conta lançada e repetida por ${n} meses` : "Conta salva");
      qc.invalidateQueries({ queryKey: ["payables"] });
      qc.invalidateQueries({ queryKey: ["home-alerts"] });
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{f.id ? "Alterar conta" : "Lançar conta a pagar"}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Histórico da conta" className="col-span-2">
            <Input value={f.description ?? ""} onChange={(e) => setF({ ...f, description: e.target.value })} autoFocus />
          </Field>
          <Field label="Plano de Conta">
            <Select value={f.category ?? "Despesas gerais"} onValueChange={(v) => setF({ ...f, category: v })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Fornecedor">
            <Input value={f.supplier ?? ""} onChange={(e) => setF({ ...f, supplier: e.target.value })} />
          </Field>
          <Field label="Valor a pagar">
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" />
          </Field>
          <Field label="Data de vencimento">
            <Input type="date" value={f.due_date ?? ""} onChange={(e) => setF({ ...f, due_date: e.target.value })} />
          </Field>
          {!f.id && (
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
              Já está paga
            </label>
            {isPaid && (
              <>
                <Input type="date" className="h-8 w-36" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} aria-label="Data do pagamento" />
                <Input
                  className="h-8 w-28"
                  value={paidValue}
                  onChange={(e) => setPaidValue(e.target.value)}
                  inputMode="decimal"
                  placeholder="Valor pago"
                  aria-label="Valor pago"
                />
                <Select value={f.payment_method ?? "Pix"} onValueChange={(v) => setF({ ...f, payment_method: v })}>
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
          <Field label="Observações" className="col-span-2">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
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

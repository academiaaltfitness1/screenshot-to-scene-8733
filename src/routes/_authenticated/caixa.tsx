import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Lock, Unlock, ArrowDownCircle, ArrowUpCircle, ShieldAlert } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, EmptyRow, grid } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStaff } from "@/hooks/use-staff";
import { brl, fmtDate, fmtDateTime, errMsg } from "@/lib/format";
import { getOpenSession } from "@/lib/cash";

export const Route = createFileRoute("/_authenticated/caixa")({
  head: () => ({
    meta: [
      { title: "Controle do Caixa — ALT FITNESS" },
      { name: "description", content: "Abertura, movimentos e fechamento do caixa diário." },
      { property: "og:title", content: "Controle do Caixa — ALT FITNESS" },
      { property: "og:description", content: "Abertura, movimentos e fechamento do caixa diário." },
    ],
  }),
  component: CaixaPage,
});

/** Formas do filtro, na ordem pedida. "Cartão" junta débito e crédito. */
const FORMAS = ["Dinheiro", "Cartão", "Cheque", "Boleto", "Depósito", "Pix"] as const;
/** Formas aceitas ao lançar um movimento manual no caixa. */
const FORMAS_LANCAMENTO = ["Dinheiro", "Pix", "Cartão de débito", "Cartão de crédito", "Cheque", "Boleto", "Depósito"];

type FiltroData = "atual" | "hoje" | "ontem" | "periodo";

function isoLocal(d: Date): string {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}
function inicioDia(iso: string): string {
  return new Date(`${iso}T00:00:00`).toISOString();
}
function fimDia(iso: string): string {
  return new Date(`${iso}T23:59:59.999`).toISOString();
}
function formaDoMovimento(method: string): string {
  const m = (method ?? "").toLowerCase();
  if (m.includes("cart")) return "Cartão";
  if (m.includes("pix")) return "Pix";
  if (m.includes("cheque")) return "Cheque";
  if (m.includes("boleto")) return "Boleto";
  if (m.includes("dep")) return "Depósito";
  if (m.includes("dinheiro")) return "Dinheiro";
  return method || "—";
}

function CaixaPage() {
  const qc = useQueryClient();
  const { staff, isLoading: staffLoading } = useStaff();
  const hoje = isoLocal(new Date());
  const ontem = isoLocal(new Date(Date.now() - 86_400_000));
  const [filtro, setFiltro] = useState<FiltroData>("atual");
  const [de, setDe] = useState(`${hoje.slice(0, 8)}01`);
  const [ate, setAte] = useState(hoje);
  const [forma, setForma] = useState("todas");
  const [tipo, setTipo] = useState("todas");
  const [search, setSearch] = useState("");
  const [opening, setOpening] = useState("0");
  const [counted, setCounted] = useState("");
  const [mov, setMov] = useState({ type: "entrada" as "entrada" | "saida", amount: "", method: "Dinheiro", description: "" });

  const { data: session, isLoading } = useQuery({ queryKey: ["cash-session"], queryFn: getOpenSession });
  // Movimentos do caixa aberto (saldo atual), independente do filtro da grade.
  const { data: movsAtual = [] } = useQuery({
    queryKey: ["cash-movs", session?.id],
    enabled: !!session,
    queryFn: async () => (await supabase.from("cash_movements").select("*").eq("session_id", session!.id).order("created_at", { ascending: false })).data ?? [],
  });
  // Movimentos do filtro escolhido: caixa atual, hoje, ontem ou período livre
  // (dá para voltar a dezembro de anos anteriores).
  const range = filtro === "hoje" ? { de: hoje, ate: hoje } : filtro === "ontem" ? { de: ontem, ate: ontem } : { de, ate };
  const { data: movsFiltro = [], isLoading: movsLoading } = useQuery({
    queryKey: ["cash-movs-filtro", filtro, range.de, range.ate, session?.id],
    enabled: filtro !== "atual" || !!session,
    queryFn: async () => {
      let q = supabase.from("cash_movements").select("*").order("created_at", { ascending: false }).limit(5000);
      if (filtro === "atual") q = q.eq("session_id", session!.id);
      else q = q.gte("created_at", inicioDia(range.de)).lte("created_at", fimDia(range.ate));
      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: history = [] } = useQuery({
    queryKey: ["cash-history"],
    queryFn: async () => (await supabase.from("cash_sessions").select("*").not("closed_at", "is", null).order("closed_at", { ascending: false }).limit(5)).data ?? [],
  });

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return movsFiltro.filter((m) => {
      if (forma !== "todas" && formaDoMovimento(m.method) !== forma) return false;
      if (tipo !== "todas" && m.type !== tipo) return false;
      if (term && !`${m.description ?? ""} ${m.method ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [movsFiltro, forma, tipo, search]);

  const entradaFiltro = rows.filter((m) => m.type === "entrada").reduce((a, m) => a + Number(m.amount), 0);
  const saidaFiltro = rows.filter((m) => m.type === "saida").reduce((a, m) => a + Number(m.amount), 0);
  const entradasPorForma = FORMAS.map((f) => ({
    f,
    v: rows.filter((m) => m.type === "entrada" && formaDoMovimento(m.method) === f).reduce((a, m) => a + Number(m.amount), 0),
  }));
  const outrasFormas = rows
    .filter((m) => m.type === "entrada" && !(FORMAS as readonly string[]).includes(formaDoMovimento(m.method)))
    .reduce((a, m) => a + Number(m.amount), 0);

  const insAtual = movsAtual.filter((m) => m.type === "entrada").reduce((a, m) => a + Number(m.amount), 0);
  const outsAtual = movsAtual.filter((m) => m.type === "saida").reduce((a, m) => a + Number(m.amount), 0);
  const saldoAtual = Number(session?.opening_amount ?? 0) + insAtual - outsAtual;
  const cashIn = movsAtual.filter((m) => formaDoMovimento(m.method) === "Dinheiro").reduce((a, m) => a + (m.type === "entrada" ? 1 : -1) * Number(m.amount), 0);
  const expectedCash = Number(session?.opening_amount ?? 0) + cashIn;
  const refresh = () => ["cash-session", "cash-movs", "cash-movs-filtro", "cash-history"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const open = useMutation({
    mutationFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      const { error } = await supabase.from("cash_sessions").insert({ opening_amount: Number(opening.replace(",", ".")), opened_by: u.user?.id ?? null });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Caixa aberto");
      setFiltro("atual");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const close = useMutation({
    mutationFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      const { error } = await supabase
        .from("cash_sessions")
        .update({ closed_at: new Date().toISOString(), closed_by: u.user?.id ?? null, closing_amount: Number((counted || String(expectedCash)).replace(",", ".")) })
        .eq("id", session!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Caixa fechado");
      setCounted("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const addMov = useMutation({
    mutationFn: async () => {
      const amount = Number(mov.amount.replace(",", "."));
      if (!amount) throw new Error("Informe o valor.");
      const { data: u } = await supabase.auth.getUser();
      const { error } = await supabase.from("cash_movements").insert({ session_id: session!.id, type: mov.type, amount, method: mov.method, description: mov.description || (mov.type === "entrada" ? "Suprimento" : "Sangria"), created_by: u.user?.id ?? null });
      if (error) throw error;
    },
    onSuccess: () => {
      setMov({ ...mov, amount: "", description: "" });
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  // Caixa é só do administrador: professor não visualiza, mesmo com o módulo liberado.
  if (!staffLoading && staff && !staff.isAdmin) {
    return (
      <ModuleWindow module="caixa" overlay>
        <div className="mx-auto max-w-sm space-y-3 p-6 text-center">
          <ShieldAlert className="mx-auto h-12 w-12 text-muted-foreground" />
          <h3 className="text-xl font-bold">Caixa restrito ao administrador</h3>
          <p className="text-sm text-muted-foreground">Somente o administrador visualiza o controle do caixa.</p>
        </div>
      </ModuleWindow>
    );
  }

  const filtroBtn = (value: FiltroData, label: string) => (
    <Button key={value} size="sm" variant={filtro === value ? "default" : "outline"} className="h-8 px-3 text-[13px] font-semibold" onClick={() => setFiltro(value)}>
      {label}
    </Button>
  );

  return (
    <ModuleWindow module="caixa" overlay>
      {isLoading || staffLoading ? (
        <p className="p-6 text-sm text-muted-foreground">Carregando…</p>
      ) : (
        <div className="grid lg:grid-cols-[1fr_300px]">
          <div className="min-w-0">
            <div className="space-y-2 border-b border-border bg-toolbar-gradient px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Filtrar por</span>
                {filtroBtn("atual", "CAIXA ATUAL")}
                {filtroBtn("hoje", "HOJE")}
                {filtroBtn("ontem", "ONTEM")}
                {filtroBtn("periodo", "PERÍODO")}
                {filtro === "periodo" && (
                  <>
                    <Input type="date" className="h-8 w-36 bg-card text-[13px]" value={de} onChange={(e) => setDe(e.target.value)} aria-label="Data inicial" />
                    <span className="text-xs text-muted-foreground">até</span>
                    <Input type="date" className="h-8 w-36 bg-card text-[13px]" value={ate} onChange={(e) => setAte(e.target.value)} aria-label="Data final" />
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Forma</span>
                <Select value={forma} onValueChange={setForma}>
                  <SelectTrigger className="h-8 w-36 bg-card text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todas">TODAS</SelectItem>
                    {FORMAS.map((f) => (
                      <SelectItem key={f} value={f}>
                        {f.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="ml-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Entrada/Saída</span>
                <Select value={tipo} onValueChange={setTipo}>
                  <SelectTrigger className="h-8 w-32 bg-card text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todas">TODAS</SelectItem>
                    <SelectItem value="entrada">ENTRADA</SelectItem>
                    <SelectItem value="saida">SAÍDA</SelectItem>
                  </SelectContent>
                </Select>
                <span className="ml-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Procurar</span>
                <Input className="h-8 w-52 bg-card text-[13px]" placeholder="Histórico ou nome…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            <div className="max-h-[calc(100vh-260px)] overflow-auto">
              <table className={grid.table}>
                <thead className={grid.thead}>
                  <tr>
                    <th className={grid.th}>Recibo nº</th>
                    <th className={grid.th}>Data</th>
                    <th className={grid.th}>Hora</th>
                    <th className={grid.th}>Histórico</th>
                    <th className={`${grid.th} text-right`}>Valor</th>
                    <th className={grid.th}>Forma</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <EmptyRow
                      cols={6}
                      text={
                        movsLoading
                          ? "Carregando movimentos…"
                          : filtro === "atual" && !session
                            ? "Caixa fechado. Abra o caixa nas Opções do Caixa ou filtre por Hoje/Período."
                            : "Nenhum movimento neste filtro."
                      }
                    />
                  )}
                  {rows.map((m) => (
                    <tr key={m.id} className={grid.tr}>
                      <td className={`${grid.td} tabular-nums text-muted-foreground`}>{String(m.id).slice(0, 6).toUpperCase()}</td>
                      <td className={`${grid.td} tabular-nums`}>{fmtDate(m.created_at)}</td>
                      <td className={`${grid.td} tabular-nums`}>{new Date(m.created_at).toLocaleTimeString("pt-BR", { timeStyle: "short" })}</td>
                      <td className={grid.td}>
                        <span className="inline-flex items-center gap-1.5">
                          {m.type === "entrada" ? <ArrowDownCircle className="h-4 w-4 shrink-0 text-success" /> : <ArrowUpCircle className="h-4 w-4 shrink-0 text-destructive" />}
                          {m.description}
                        </span>
                      </td>
                      <td className={`${grid.td} text-right font-semibold tabular-nums ${m.type === "entrada" ? "text-success" : "text-destructive"}`}>
                        {m.type === "saida" ? "-" : ""}
                        {brl(m.amount)}
                      </td>
                      <td className={grid.td}>{m.method}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <aside className="space-y-3 border-l border-border bg-muted/40 p-3 text-sm">
            <section className="rounded-lg border border-border bg-card p-3">
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Abertura do Caixa</h3>
              {session ? (
                <div className="space-y-0.5">
                  <p className="flex justify-between">
                    <span>Data/hora</span>
                    <strong>{fmtDateTime(session.opened_at)}</strong>
                  </p>
                  <p className="flex justify-between">
                    <span>Valor inicial (troco)</span>
                    <strong>{brl(session.opening_amount)}</strong>
                  </p>
                </div>
              ) : (
                <p className="font-semibold">Caixa fechado</p>
              )}
            </section>

            <section className="rounded-lg border border-border bg-card p-3">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Opções do Caixa</h3>
              {!session ? (
                <div className="space-y-2">
                  <Field label="Valor inicial (troco)">
                    <Input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal" className="text-center" />
                  </Field>
                  <Button variant="hero" className="w-full" onClick={() => open.mutate()}>
                    <Unlock /> Abrir caixa
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-1.5">
                    <Select value={mov.type} onValueChange={(v) => setMov({ ...mov, type: v as "entrada" | "saida" })}>
                      <SelectTrigger className="h-8 flex-1 bg-card text-[13px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="entrada">Suprimento</SelectItem>
                        <SelectItem value="saida">Sangria / saída</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input className="h-8 w-24 bg-card text-[13px]" placeholder="Valor" value={mov.amount} onChange={(e) => setMov({ ...mov, amount: e.target.value })} />
                  </div>
                  <div className="flex gap-1.5">
                    <Select value={mov.method} onValueChange={(v) => setMov({ ...mov, method: v })}>
                      <SelectTrigger className="h-8 flex-1 bg-card text-[13px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FORMAS_LANCAMENTO.map((m) => (
                          <SelectItem key={m} value={m}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" className="h-8" onClick={() => addMov.mutate()}>
                      Lançar
                    </Button>
                  </div>
                  <Input className="h-8 bg-card text-[13px]" placeholder="Descrição" value={mov.description} onChange={(e) => setMov({ ...mov, description: e.target.value })} />
                  <Field label="Dinheiro contado na gaveta">
                    <Input value={counted} placeholder={String(expectedCash.toFixed(2))} onChange={(e) => setCounted(e.target.value)} className="h-8 bg-card" />
                  </Field>
                  {counted && (
                    <p>
                      Diferença:{" "}
                      <strong className={Number(counted.replace(",", ".")) - expectedCash < 0 ? "text-destructive" : "text-success"}>
                        {brl(Number(counted.replace(",", ".")) - expectedCash)}
                      </strong>
                    </p>
                  )}
                  <Button variant="destructive" className="w-full" onClick={() => confirm("Fechar o caixa agora?") && close.mutate()}>
                    <Lock /> Fechar caixa
                  </Button>
                </div>
              )}
              {history.length > 0 && (
                <div className="mt-3 border-t border-border pt-2">
                  <h4 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Últimos fechamentos</h4>
                  <ul className="space-y-0.5">
                    {history.map((r) => (
                      <li key={r.id} className="flex justify-between">
                        <span>{fmtDateTime(r.closed_at)}</span>
                        <strong>{brl(r.closing_amount)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="rounded-lg border border-border bg-card p-3">
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Saldo do Caixa</h3>
              <p className="flex justify-between text-base">
                <span>Saldo atual</span>
                <strong className="text-primary-deep">{session ? brl(saldoAtual) : "—"}</strong>
              </p>
              <div className="mt-2 space-y-0.5 border-t border-border pt-2">
                <p className="flex justify-between">
                  <span>Entrada (filtro)</span>
                  <strong className="text-success">{brl(entradaFiltro)}</strong>
                </p>
                <p className="flex justify-between">
                  <span>Saída (filtro)</span>
                  <strong className="text-destructive">{brl(saidaFiltro)}</strong>
                </p>
                <p className="flex justify-between">
                  <span>Saldo (filtro)</span>
                  <strong>{brl(entradaFiltro - saidaFiltro)}</strong>
                </p>
              </div>
            </section>

            <section className="rounded-lg border border-border bg-card p-3">
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Entradas por forma (filtro)</h3>
              <ul className="space-y-0.5">
                {entradasPorForma.map((b) => (
                  <li key={b.f} className="flex justify-between">
                    <span>{b.f}</span>
                    <strong>{brl(b.v)}</strong>
                  </li>
                ))}
                {outrasFormas !== 0 && (
                  <li className="flex justify-between">
                    <span>Outras</span>
                    <strong>{brl(outrasFormas)}</strong>
                  </li>
                )}
              </ul>
            </section>
          </aside>
        </div>
      )}
    </ModuleWindow>
  );
}

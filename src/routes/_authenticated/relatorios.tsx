import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Send, Settings2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, ModuleBar, EmptyRow, grid } from "@/components/app/common";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { settingsQuery } from "@/hooks/use-staff";
import { brl, fmtDate, addDaysISO } from "@/lib/format";
import { todayISO } from "@/lib/access";

export const Route = createFileRoute("/_authenticated/relatorios")({
  head: () => ({
    meta: [
      { title: "Relatório de Vencimentos — ALT FITNESS" },
      { name: "description", content: "Consulte mensalidades por data e situação." },
    ],
  }),
  component: RelatoriosPage,
});

type StatusFilter = "todos" | "recebidos" | "hoje" | "a_vencer" | "vencidos" | "regua";
type MessageTemplates = { a_vencer: string; hoje: string; vencidos: string; recebidos: string };
const defaultTemplates: MessageTemplates = {
  a_vencer: "Olá {nome}! Aqui é da {academia}. Passando para lembrar que sua mensalidade de {valor} vence em {vencimento}. Se quiser antecipar, pode pagar pelo Pix.{pix}",
  hoje: "Olá {nome}! Aqui é da {academia}. Hoje é o vencimento da sua mensalidade de {valor}. Evite taxas e mantenha seu acesso liberado.{pix}",
  vencidos: "Olá {nome}! Aqui é da {academia}. Sua mensalidade de {valor} venceu em {vencimento} e está em aberto. Regularize para continuar treinando sem interrupção.{pix}",
  recebidos: "Olá {nome}! Aqui é da {academia}. Confirmamos o recebimento da sua mensalidade de {valor}, com vencimento em {vencimento}. Obrigado!",
};

// ---- Central de Relatorios (menu lateral estilo referencia, dados existentes) ----
type ReportKey = "vencimentos"|"aniversariantes"|"alunos"|"funcionarios"|"produtos"|"matriculas"|"planos"|"turmas"|"freq_aluno"|"freq_turma"|"mais_frequentes"|"liberacoes"|"receber"|"pagar"|"caixa"|"plano_contas"|"banco"|"cartao_cheque"|"visitantes"|"etiquetas";
const REPORT_GROUPS: { label: string; items: { key: ReportKey; label: string }[] }[] = [
  { label: "Cadastro", items: [
    { key: "aniversariantes", label: "Aniversariantes" }, { key: "alunos", label: "Alunos" },
    { key: "funcionarios", label: "Funcionários" }, { key: "produtos", label: "Produtos" },
    { key: "matriculas", label: "Matrículas" }, { key: "planos", label: "Planos" },
    { key: "turmas", label: "Turmas" }, { key: "visitantes", label: "Visitantes" },
    { key: "etiquetas", label: "Etiquetas" },
  ]},
  { label: "Frequência", items: [
    { key: "freq_aluno", label: "Frequência por aluno" }, { key: "freq_turma", label: "Frequência por turma" },
    { key: "mais_frequentes", label: "Alunos mais frequentes" }, { key: "liberacoes", label: "Liberações da catraca" },
  ]},
  { label: "Financeiro", items: [
    { key: "vencimentos", label: "Vencimentos / Régua" }, { key: "receber", label: "Contas a Receber" },
    { key: "pagar", label: "Contas a Pagar" }, { key: "caixa", label: "Controle do Caixa" },
    { key: "plano_contas", label: "Plano de Contas" }, { key: "banco", label: "Conta Bancária / Pix" },
    { key: "cartao_cheque", label: "Cartão / Cheque" },
  ]},
];
type Row = Record<string, unknown>;
const str = (v: unknown) => v == null || v === "" ? "—" : String(v);
const money = (v: unknown) => brl(Number(v ?? 0));
const dateBR = (v: unknown) => v ? fmtDate(String(v).slice(0, 10)) : "—";
const dateTimeBR = (v: unknown) => v ? new Date(String(v)).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";

function GenericReport({ report }: { report: Exclude<ReportKey, "vencimentos"> }) {
  const [start, setStart] = useState(""); const [end, setEnd] = useState("");
  const [q, setQ] = useState(""); const [situation, setSituation] = useState("todas");
  const [sort, setSort] = useState("nome");
  const { data, isLoading, error } = useQuery({
    queryKey: ["report", report],
    queryFn: async (): Promise<{ cols: string[]; rows: string[][]; total?: string }> => {
      const sb = supabase as never as { from: (t: string) => any };
      const all = async (t: string, sel = "*") => { const { data, error } = await sb.from(t).select(sel).limit(5000); if (error) throw error; return (data ?? []) as Row[]; };
      const inPeriod = (v: unknown) => { const d = String(v ?? "").slice(0, 10); return (!start || d >= start) && (!end || d <= end); };
      switch (report) {
        case "aniversariantes": {
          const rows = (await all("students", "name,matricula,birth_date,whatsapp,status")).filter((r) => r.birth_date);
          return { cols: ["Dia", "Aluno", "Matrícula", "Nascimento", "WhatsApp", "Situação"], rows: rows.map((r) => [String(r.birth_date).slice(8, 10) + "/" + String(r.birth_date).slice(5, 7), str(r.name), str(r.matricula), dateBR(r.birth_date), str(r.whatsapp), str(r.status)]) };
        }
        case "alunos": case "etiquetas": {
          const rows = await all("students", "name,matricula,whatsapp,status,birth_date,address");
          return { cols: ["Matrícula", "Aluno", "WhatsApp", "Nascimento", "Endereço", "Situação"], rows: rows.map((r) => [str(r.matricula), str(r.name), str(r.whatsapp), dateBR(r.birth_date), str(r.address), str(r.status)]) };
        }
        case "funcionarios": {
          const rows = await all("profiles", "full_name,cargo,active");
          return { cols: ["Funcionário", "Cargo", "Situação"], rows: rows.map((r) => [str(r.full_name), str(r.cargo), r.active === false ? "Inativo" : "Ativo"]) };
        }
        case "produtos": {
          const rows = await all("products");
          return { cols: ["Produto", "Categoria", "Preço", "Custo", "Estoque", "Mínimo", "Situação"], rows: rows.map((r) => [str(r.name), str(r.category), money(r.price), money(r.cost), str(r.stock), str(r.min_stock), r.active === false ? "Inativo" : "Ativo"]) };
        }
        case "matriculas": {
          const rows = await all("enrollments", "*, students(name, matricula)");
          return { cols: ["Aluno", "Matrícula", "Plano", "Modalidade", "Início", "Fim", "Valor", "Situação"], rows: rows.filter((r) => inPeriod(r.start_date)).map((r) => [str((r.students as Row)?.name), str((r.students as Row)?.matricula), str(r.plan_name), str(r.modality), dateBR(r.start_date), dateBR(r.end_date), money(r.price), str(r.status)]) };
        }
        case "planos": {
          const rows = await all("plans");
          return { cols: ["Plano", "Modalidade", "Meses", "Preço", "Situação"], rows: rows.map((r) => [str(r.name), str(r.modality), str(r.months), money(r.price), r.active === false ? "Inativo" : "Ativo"]) };
        }
        case "turmas": case "freq_turma": {
          const rows = await all("classes", "*, profiles(full_name), class_students(student_id)");
          return { cols: ["Turma", "Modalidade", "Dias", "Horário", "Professor", "Alunos", "Capacidade"], rows: rows.map((r) => [str(r.name), str(r.modality), str(r.weekdays), `${str(r.start_time)}–${str(r.end_time)}`, str((r.profiles as Row)?.full_name), String(((r.class_students as unknown[]) ?? []).length), str(r.capacity)]) };
        }
        case "freq_aluno": case "mais_frequentes": case "liberacoes": case "visitantes": {
          const rows = (await all("attendance", "*, students(name, matricula)")).filter((r) => inPeriod(r.occurred_at));
          if (report === "liberacoes" || report === "visitantes") {
            const list = report === "visitantes" ? rows.filter((r) => !r.student_id) : rows;
            return { cols: ["Data/hora", "Aluno", "Matrícula", "Entrada/Saída", "Origem", "Liberado"], rows: list.map((r) => [dateTimeBR(r.occurred_at), str((r.students as Row)?.name ?? "Visitante / não identificado"), str((r.students as Row)?.matricula), str(r.direction), str(r.source), r.allowed ? "Sim" : "Não"]) };
          }
          const counts = new Map<string, { name: string; mat: string; n: number; last: string }>();
          rows.filter((r) => r.allowed && r.direction === "entrada").forEach((r) => {
            const key = str(r.student_id); const cur = counts.get(key) ?? { name: str((r.students as Row)?.name), mat: str((r.students as Row)?.matricula), n: 0, last: "" };
            cur.n += 1; if (String(r.occurred_at) > cur.last) cur.last = String(r.occurred_at); counts.set(key, cur);
          });
          const list = [...counts.values()].sort((a, b) => b.n - a.n);
          return { cols: ["Aluno", "Matrícula", "Entradas no período", "Última entrada"], rows: list.map((r) => [r.name, r.mat, String(r.n), dateTimeBR(r.last)]) };
        }
        case "receber": case "banco": case "cartao_cheque": {
          let rows = (await all("receivables", "*, students(name, matricula)")).filter((r) => inPeriod(r.due_date));
          if (report === "banco") rows = rows.filter((r) => /pix|banc|transfer/i.test(str(r.payment_method)));
          if (report === "cartao_cheque") rows = rows.filter((r) => /cart|cheque/i.test(str(r.payment_method)));
          const total = rows.reduce((s, r) => s + Number(r.amount ?? 0), 0);
          return { cols: ["Vencimento", "Aluno", "Descrição / plano de conta", "Valor", "Pagamento", "Forma", "Situação"], total: money(total),
            rows: rows.map((r) => [dateBR(r.due_date), str((r.students as Row)?.name), str(r.description), money(r.amount), dateBR(r.paid_at), str(r.payment_method), r.paid_at ? "Recebido" : "Em aberto"]) };
        }
        case "pagar": {
          const rows = (await all("payables")).filter((r) => inPeriod(r.due_date));
          const total = rows.reduce((s, r) => s + Number(r.amount ?? 0), 0);
          return { cols: ["Vencimento", "Descrição", "Plano de conta", "Valor", "Pagamento", "Forma", "Situação"], total: money(total),
            rows: rows.map((r) => [dateBR(r.due_date), str(r.description), str(r.category), money(r.amount), dateBR(r.paid_at), str(r.payment_method), r.paid_at ? "Pago" : "Em aberto"]) };
        }
        case "caixa": {
          const rows = (await all("cash_movements")).filter((r) => inPeriod(r.created_at));
          const total = rows.reduce((s, r) => s + (r.type === "saida" ? -Number(r.amount ?? 0) : Number(r.amount ?? 0)), 0);
          return { cols: ["Data/hora", "Tipo", "Descrição", "Forma", "Valor"], total: money(total),
            rows: rows.map((r) => [dateTimeBR(r.created_at), str(r.type), str(r.description), str(r.method), money(r.amount)]) };
        }
        case "plano_contas": {
          const [pay, rec] = await Promise.all([all("payables"), all("receivables")]);
          const groups = new Map<string, { n: number; total: number }>();
          pay.forEach((r) => { const k = "Pagar · " + str(r.category); const g = groups.get(k) ?? { n: 0, total: 0 }; g.n += 1; g.total += Number(r.amount ?? 0); groups.set(k, g); });
          rec.forEach((r) => { const k = "Receber · " + str(r.description); const g = groups.get(k) ?? { n: 0, total: 0 }; g.n += 1; g.total += Number(r.amount ?? 0); groups.set(k, g); });
          return { cols: ["Plano de conta", "Lançamentos", "Total"], rows: [...groups.entries()].map(([k, g]) => [k, String(g.n), money(g.total)]) };
        }
      }
    },
  });
  const rows = useMemo(() => {
    let list = data?.rows ?? [];
    if (q) list = list.filter((r) => r.join(" ").toLowerCase().includes(q.toLowerCase()));
    if (situation !== "todas") list = list.filter((r) => r.join(" ").toLowerCase().includes(situation));
    const sorted = [...list];
    if (sort === "nome") sorted.sort((a, b) => (a[1] ?? a[0]).localeCompare(b[1] ?? b[0], "pt-BR"));
    if (sort === "data") sorted.sort((a, b) => a[0].localeCompare(b[0]));
    if (sort === "valor") sorted.sort((a, b) => b.join(" ").localeCompare(a.join(" ")));
    return sorted;
  }, [data, q, situation, sort]);
  const exportCsv = () => {
    if (!data) return;
    const csv = [data.cols, ...rows].map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(";")).join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `relatorio-${report}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-2 p-2">
      <ModuleBar>
        <Field label="Período inicial"><Input type="date" className="h-8 bg-card" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Período final"><Input type="date" className="h-8 bg-card" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <Field label="Filtrar"><Input className="h-8 w-44 bg-card" placeholder="Nome, plano, descrição…" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <Field label="Situação">
          <Select value={situation} onValueChange={setSituation}>
            <SelectTrigger className="h-8 w-36 bg-card"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas</SelectItem><SelectItem value="ativo">Ativos</SelectItem>
              <SelectItem value="inativo">Inativos</SelectItem><SelectItem value="em aberto">Em aberto</SelectItem>
              <SelectItem value="recebido">Recebidos</SelectItem><SelectItem value="pago">Pagos</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Ordenar">
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="h-8 w-32 bg-card"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="nome">Nome</SelectItem><SelectItem value="data">Data</SelectItem><SelectItem value="valor">Valor</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <div className="ml-auto flex items-center gap-1.5">
          <Badge variant="secondary">{rows.length} registro(s){data?.total ? ` · Total ${data.total}` : ""}</Badge>
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rows.length}>Exportar CSV</Button>
          <Button size="sm" variant="outline" onClick={() => window.print()} disabled={!rows.length}>Imprimir</Button>
        </div>
      </ModuleBar>
      {error && <p className="text-sm text-destructive">Não foi possível carregar este relatório.</p>}
      {report === "etiquetas" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {rows.map((r, i) => (
            <div key={i} className="rounded border border-dashed border-border bg-card p-2 text-center">
              <p className="text-[13px] font-bold">{r[1]}</p><p className="text-xs text-muted-foreground">Matrícula {r[0]} · ALT FITNESS</p>
            </div>
          ))}
          {!isLoading && rows.length === 0 && <p className="text-sm text-muted-foreground">Nenhum aluno encontrado.</p>}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className={grid.table}>
            <thead className={grid.thead}><tr>{(data?.cols ?? []).map((c) => <th key={c} className={grid.th}>{c}</th>)}</tr></thead>
            <tbody>
              {isLoading && <EmptyRow cols={data?.cols.length || 1} text="Carregando…" />}
              {!isLoading && rows.length === 0 && <EmptyRow cols={data?.cols.length || 1} text="Nenhum registro nesse filtro." />}
              {rows.map((r, i) => <tr key={i} className={grid.tr}>{r.map((c, j) => <td key={j} className={`${grid.td} whitespace-nowrap`}>{c}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RelatoriosPage() {
  const [report, setReport] = useState<ReportKey>("vencimentos");
  return (
    <ModuleWindow module="relatorios" overlay>
      <div className="grid h-full lg:grid-cols-[218px_1fr]">
        <aside className="overflow-auto border-r border-border bg-muted/40 p-1.5">
          {REPORT_GROUPS.map((group) => (
            <div key={group.label} className="mb-2">
              <p className="px-1.5 pb-0.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{group.label}</p>
              {group.items.map((item) => (
                <button key={item.key} type="button" onClick={() => setReport(item.key)}
                  className={`block w-full rounded px-2 py-1 text-left text-[13px] leading-tight ${report === item.key ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-primary/10"}`}>
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </aside>
        <div className="min-w-0 overflow-auto">
          {report === "vencimentos" ? <VencimentosReport /> : <GenericReport report={report} />}
        </div>
      </div>
    </ModuleWindow>
  );
}

function VencimentosReport() {
  const today = todayISO();
  const { data: settings } = useQuery(settingsQuery);
  const queryClient = useQueryClient();
  const [showMessageSettings, setShowMessageSettings] = useState(false);
  const [templates, setTemplates] = useState<MessageTemplates>(defaultTemplates);
  const [savingTemplates, setSavingTemplates] = useState(false);
  const savedTemplates = (settings as unknown as { receivables_message_templates?: (Partial<MessageTemplates> & { _history?: { id: string; at: string; name: string }[] }) | null } | undefined)?.receivables_message_templates;
  const messageHistory = savedTemplates?._history ?? [];
  useEffect(() => {
    if (savedTemplates) setTemplates({ ...defaultTemplates, ...savedTemplates });
    const fromDb = (savedTemplates?._history ?? []).filter((h) => h.at.startsWith(today)).map((h) => h.id);
    if (fromDb.length) setSentToday((current) => [...new Set([...current, ...fromDb])]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedTemplates]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [status, setStatus] = useState<StatusFilter>("regua");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [messageIndex, setMessageIndex] = useState(0);
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({});
  const [sentToday, setSentToday] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`alt-regua-enviados-${todayISO()}`) ?? "[]"); } catch { return []; }
  });
  const soonLimit = addDaysISO(today, settings?.bill_alert_days ?? 3);

  const { data: rows = [], isLoading, error } = useQuery({
    queryKey: ["receivables-report"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("receivables")
        .select("*, students(name, matricula, whatsapp)")
        .order("due_date", { ascending: true })
        .limit(5000);
      if (error) throw error;
      return data;
    },
  });

  const filtered = useMemo(() => rows.filter((row) => {
    if (startDate && row.due_date < startDate) return false;
    if (endDate && row.due_date > endDate) return false;
    if (status === "recebidos" && !row.paid_at) return false;
    if (status !== "recebidos" && status !== "todos" && row.paid_at) return false;
    if (status === "hoje" && row.due_date !== today) return false;
    if (status === "a_vencer" && (row.due_date <= today || row.due_date > soonLimit)) return false;
    if (status === "vencidos" && row.due_date >= today) return false;
    // Régua de cobrança: 3 dias antes, no vencimento e 3 dias depois.
    if (status === "regua" && (row.due_date < addDaysISO(today, -3) || row.due_date > addDaysISO(today, 3))) return false;
    return true;
  }), [rows, startDate, endDate, status, today, soonLimit]);

  const phoneDigits = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "");
  const selectableRows = filtered.filter((row) => phoneDigits(row.students?.whatsapp).length >= 10);
  const selectedRows = selectableRows.filter((row) => selectedIds.includes(row.id));
  const allSelectableSelected = selectableRows.length > 0 && selectableRows.every((row) => selectedIds.includes(row.id));
  const toggleAllSelectable = () => {
    // Seleção em lote considera todos os alunos visíveis que possuem WhatsApp válido.
    // Se a seleção estiver parcial, completa; se estiver completa, limpa.
    setSelectedIds(allSelectableSelected ? [] : selectableRows.map((row) => row.id));
    setMessageIndex(0);
  };
  const messageTextFor = (row: (typeof rows)[number]) => {
    const name = row.students?.name ?? "aluno";
    const templateKey: keyof MessageTemplates = row.paid_at ? "recebidos" : row.due_date < today ? "vencidos" : row.due_date === today ? "hoje" : "a_vencer";
    const message = templates[templateKey]
      .replaceAll("{nome}", name.split(" ")[0] ?? name)
      .replaceAll("{academia}", settings?.gym_name ?? "Academia ALT FITNESS")
      .replaceAll("{valor}", brl(Number(row.amount)))
      .replaceAll("{vencimento}", fmtDate(row.due_date))
      .replaceAll("{chave_pix}", settings?.pix_key ?? "")
      .replaceAll("{pix}", settings?.pix_key ? ` Chave Pix: ${settings.pix_key}` : "");
    return customTexts[row.id] ?? message;
  };
  const messageFor = (row: (typeof rows)[number]) => {
    const phone = phoneDigits(row.students?.whatsapp);
    return `https://wa.me/${phone.length <= 11 ? "55" + phone : phone}?text=${encodeURIComponent(messageTextFor(row))}`;
  };
  const saveTemplates = async () => {
    setSavingTemplates(true);
    const { error } = await supabase.from("settings").update({ receivables_message_templates: { ...templates, _history: messageHistory } } as never).eq("id", 1);
    setSavingTemplates(false);
    if (error) { toast.error("Não foi possível salvar os modelos de mensagem."); return; }
    await queryClient.invalidateQueries({ queryKey: ["settings"] });
    toast.success("Modelos de mensagem salvos.");
  };
  const openNextSelectedMessage = () => {
    if (!selectedRows.length) { toast.error("Selecione pelo menos um aluno com WhatsApp."); return; }
    const selectedRow = selectedRows[messageIndex];
    if (!selectedRow) { toast.success("Todas as conversas selecionadas já foram abertas."); return; }
    const opened = window.open(messageFor(selectedRow), "_blank");
    if (!opened) { toast.error("O navegador bloqueou a nova aba. Permita pop-ups para este sistema e tente novamente."); return; }
    opened.opener = null;
    setSentToday((current) => {
      const next = current.includes(selectedRow.id) ? current : [...current, selectedRow.id];
      try { localStorage.setItem(`alt-regua-enviados-${today}`, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    void supabase.from("settings").update({ receivables_message_templates: { ...templates, _history: [...messageHistory, { id: selectedRow.id, at: new Date().toISOString(), name: selectedRow.students?.name ?? "" }].slice(-500) } } as never).eq("id", 1);
    setMessageIndex((index) => index + 1);
    toast.success(`Conversa ${messageIndex + 1} de ${selectedRows.length} aberta. Envie a mensagem no WhatsApp e avance para a próxima.`);
  };

  const totals = useMemo(() => ({
    received: filtered.reduce((sum, row) => sum + (row.paid_at ? Number(row.paid_amount ?? row.amount) : 0), 0),
    pending: filtered.reduce((sum, row) => sum + (!row.paid_at ? Number(row.amount) : 0), 0),
  }), [filtered]);

  return (
      <div className="space-y-2 p-2">
        <div>
          <h2 className="text-base font-bold">Vencimentos de Alunos</h2>
          <p className="text-sm text-muted-foreground">Use a Régua do dia para disparar as mensagens: 3, 2 e 1 dia antes, no dia, e 1, 2 e 3 dias depois se não pagou. “Venceu e não pagou” é cobrança; “Já pagos” é só consulta de quem pagou.</p>
        </div>
        <div className="flex justify-end"><Button size="sm" variant="outline" onClick={() => setShowMessageSettings((value) => !value)}><Settings2 className="mr-2 h-4 w-4" />{showMessageSettings ? "Fechar modelos" : "Configurar mensagens"}</Button></div>
        {showMessageSettings && <section className="space-y-3 rounded-lg border border-border bg-card p-3">
          <div><h3 className="font-semibold">Modelos de mensagens do WhatsApp</h3><p className="text-xs text-muted-foreground">Edite os textos. Variáveis disponíveis: {`{nome}`}, {`{academia}`}, {`{valor}`}, {`{vencimento}`}, {`{pix}`} e {`{chave_pix}`}.</p></div>
          {([{ key: "a_vencer", label: "Régua: 3, 2 e 1 dia antes do vencimento" }, { key: "hoje", label: "Régua: no dia do vencimento" }, { key: "vencidos", label: "Régua: 1, 2 e 3 dias depois (não pagou)" }, { key: "recebidos", label: "Recebidos" }] as const).map(({ key, label }) => <Field key={key} label={label}><Textarea value={templates[key]} onChange={(event) => setTemplates((current) => ({ ...current, [key]: event.target.value }))} rows={3} /></Field>)}
          <div className="flex justify-end"><Button size="sm" onClick={saveTemplates} disabled={savingTemplates}>{savingTemplates ? "Salvando…" : "Salvar modelos"}</Button></div>
        </section>}
        <ModuleBar>
          <Field label="Data inicial">
            <Input type="date" value={startDate} onChange={(event) => { setStartDate(event.target.value); setSelectedIds([]); setMessageIndex(0); }} />
          </Field>
          <Field label="Data final">
            <Input type="date" value={endDate} onChange={(event) => { setEndDate(event.target.value); setSelectedIds([]); setMessageIndex(0); }} />
          </Field>
          <Field label="Situação">
            <Select value={status} onValueChange={(value) => { setStatus(value as StatusFilter); setSelectedIds([]); setMessageIndex(0); }}>
              <SelectTrigger className="w-40 bg-card"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="regua">Régua do dia (-3 a +3)</SelectItem>
                <SelectItem value="a_vencer">Vai vencer (próximos dias)</SelectItem>
                <SelectItem value="hoje">Vence hoje</SelectItem>
                <SelectItem value="vencidos">Venceu e não pagou</SelectItem>
                <SelectItem value="recebidos">Já pagos (recebidos)</SelectItem>
                <SelectItem value="todos">Todos</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Button size="sm" variant="outline" disabled={!selectableRows.length} onClick={toggleAllSelectable}>
            {allSelectableSelected ? "Desmarcar todos" : `Marcar todos (${selectableRows.length})`}
          </Button>
          <Button size="sm" variant="ghost" disabled={!selectedIds.length} onClick={() => { setSelectedIds([]); setMessageIndex(0); }}>Limpar seleção</Button>
          <Badge variant="secondary">Selecionados: {selectedRows.length} de {selectableRows.length}</Badge>
          <Button size="sm" disabled={!selectedRows.length || messageIndex >= selectedRows.length} onClick={openNextSelectedMessage}><Send /> Abrir próxima conversa ({Math.max(0, selectedRows.length - messageIndex)})</Button>
        </ModuleBar>
        {selectedRows[messageIndex] && (
          <div className="rounded-lg border border-primary/50 bg-card p-3 text-sm">
            <p className="font-bold">Próxima mensagem — {selectedRows[messageIndex].students?.name} ({selectedRows[messageIndex].paid_at ? "já pago" : selectedRows[messageIndex].due_date < today ? "venceu e não pagou" : selectedRows[messageIndex].due_date === today ? "vence hoje" : "vai vencer"}):</p>
            <Textarea className="mt-1" rows={3} value={messageTextFor(selectedRows[messageIndex])} onChange={(event) => setCustomTexts((current) => ({ ...current, [selectedRows[messageIndex].id]: event.target.value }))} />
            <p className="mt-1 text-xs text-muted-foreground">Você pode ajustar o texto aqui mesmo, só para este aluno, antes de clicar em “Abrir próxima conversa”. Para mudar o texto padrão de todos, use “Configurar mensagens”.</p>
          </div>
        )}
        {startDate && endDate && startDate > endDate && (
          <p className="text-sm text-destructive">A data inicial não pode ser posterior à data final.</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-card p-3">
            <p className="text-xs font-semibold uppercase text-muted-foreground">Total recebido no período</p>
            <p className="text-xl font-bold text-success">{brl(totals.received)}</p>
          </div>
          <div className="rounded-lg border border-border bg-card p-3">
            <p className="text-xs font-semibold uppercase text-muted-foreground">Total pendente no período</p>
            <p className="text-xl font-bold text-destructive">{brl(totals.pending)}</p>
          </div>
        </div>
        {status === "regua" && (
          <p className="rounded border border-primary/40 bg-card p-2 text-sm">
            <strong>Régua de hoje:</strong> {filtered.length} aluno(s) para avisar
            {" · "}antes: {filtered.filter((r) => r.due_date > today).length}
            {" · "}hoje: {filtered.filter((r) => r.due_date === today).length}
            {" · "}depois: {filtered.filter((r) => r.due_date < today).length}
            {" · "}já abertos hoje: {filtered.filter((r) => sentToday.includes(r.id)).length}.
            Marque todos e clique em “Abrir próxima conversa”: abre o WhatsApp com a mensagem pronta, você envia e clica de novo para o próximo.
          </p>
        )}
        {error && <p className="text-sm text-destructive">Não foi possível carregar os recebimentos.</p>}
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className={grid.table}>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Selecionar</th>
                <th className={grid.th}>Vencimento</th>
                <th className={grid.th}>Matrícula</th>
                <th className={grid.th}>Aluno</th>
                <th className={grid.th}>Descrição</th>
                <th className={grid.th}>Valor</th>
                <th className={grid.th}>Etapa da régua</th>
                <th className={grid.th}>Situação</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <EmptyRow cols={8} text="Carregando…" />}
              {!isLoading && filtered.length === 0 && <EmptyRow cols={8} text="Nenhum vencimento encontrado nesse filtro." />}
              {!(startDate && endDate && startDate > endDate) && filtered.map((row) => (
                <tr key={row.id} className={grid.tr}>
                  <td className={grid.td}>{phoneDigits(row.students?.whatsapp).length >= 10 ? <input aria-label={`Selecionar ${row.students?.name}`} type="checkbox" checked={selectedIds.includes(row.id)} onChange={() => { setSelectedIds((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]); setMessageIndex(0); }} /> : "—"}</td>
                  <td className={grid.td}>{fmtDate(row.due_date)}</td>
                  <td className={grid.td}>{row.students?.matricula ?? "—"}</td>
                  <td className={grid.td}>{row.students?.name ?? "—"}</td>
                  <td className={grid.td}>{row.description}</td>
                  <td className={grid.td}>{brl(row.amount)}</td>
                  <td className={grid.td}>{(() => {
                    const offset = Math.round((new Date(row.due_date + "T00:00:00").getTime() - new Date(today + "T00:00:00").getTime()) / 86400000);
                    const label = offset > 0 ? `Vence em ${offset} dia(s)` : offset === 0 ? "Vence hoje" : `Venceu há ${Math.abs(offset)} dia(s)`;
                    return <span className="font-semibold">{label}{sentToday.includes(row.id) ? " · ✓ enviado hoje" : ""}</span>;
                  })()}</td>
                  <td className={grid.td}>
                    {row.paid_at ? <Badge variant="success">Recebido · {fmtDate(row.paid_at)}</Badge>
                      : row.due_date < today ? <Badge variant="destructive">Vencido</Badge>
                      : row.due_date === today ? <Badge variant="warning">Vence hoje</Badge>
                      : row.due_date <= soonLimit ? <Badge variant="warning">A vencer</Badge>
                      : <Badge variant="secondary">Pendente</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Exibindo {filtered.length} lançamento(s). Somente alunos com WhatsApp cadastrado podem ser selecionados. Marque individualmente ou use “Marcar todos”; depois você pode desmarcar qualquer aluno antes de abrir as conversas.</p>
      </div>
  );
}

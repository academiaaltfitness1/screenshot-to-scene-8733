import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, RefreshCw, Ban, Pencil } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { usePlans } from "@/hooks/use-data";
import { settingsQuery } from "@/hooks/use-staff";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, ModuleBar, SearchBox, EmptyRow, grid } from "@/components/app/common";
import { StudentPicker } from "@/components/app/StudentPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { brl, fmtDate, addMonthsSameDayISO, addDaysISO, errMsg } from "@/lib/format";
import { todayISO, checkAccess, ACCESS_LABEL } from "@/lib/access";

export const Route = createFileRoute("/_authenticated/matriculas")({
  validateSearch: z.object({ studentId: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Controle de Matrículas — ALT FITNESS" },
      { name: "description", content: "Planos, matrículas e renovações da Academia ALT FITNESS." },
      { property: "og:title", content: "Controle de Matrículas — ALT FITNESS" },
      { property: "og:description", content: "Planos, matrículas e renovações da Academia ALT FITNESS." },
    ],
  }),
  component: MatriculasPage,
});

type Plan = Tables<"plans">;
type EnrollmentRow = Tables<"enrollments"> & { students: { name: string; matricula: number } | null };
type StudentAccessRow = Pick<Tables<"student_overview">, "id" | "status" | "valid_until" | "overdue_since">;


interface Draft {
  student_id: string | null;
  plan_id: string;
  start_date: string;
  price: string;
  enrollmentFee: string;
  createBill: boolean;
  paidNow: boolean;
  method: string;
  replaceEnrollmentId?: string;
}

function MatriculasPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [onlyActive, setOnlyActive] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const qc = useQueryClient();
  const today = todayISO();
  const { data: plans = [] } = usePlans();
  const { data: settings } = useQuery(settingsQuery);
  const tolerance = settings?.tolerance_days ?? 5;

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["enrollments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("enrollments")
        .select("*, students(name, matricula)")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return data as EnrollmentRow[];
    },
  });

  const { data: studentAccess = [] } = useQuery({
    queryKey: ["enrollment-student-access"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_overview")
        .select("id, status, valid_until, overdue_since");
      if (error) throw error;
      return data as StudentAccessRow[];
    },
  });

  const accessByStudent = useMemo(
    () => new Map(studentAccess.filter((s) => s.id).map((s) => [s.id!, s])),
    [studentAccess],
  );

  // "Somente ativas" mostra apenas matrículas vigentes cujo acesso está liberado.
  // A situação financeira é calculada com a mesma regra usada no controle de acesso.
  const filtered = useMemo(() => {
    const t = q.toLowerCase();
    return rows.filter((r) => {
      const student = accessByStudent.get(r.student_id);
      const access = student
        ? checkAccess(
            { status: student.status ?? "ativo", valid_until: student.valid_until, overdue_since: student.overdue_since },
            today,
            tolerance,
          )
        : null;
      const regular = r.status === "ativa" && access?.code === "liberado";
      return (!onlyActive || regular) &&
        (!t || r.students?.name.toLowerCase().includes(t) || String(r.students?.matricula).includes(t));
    });
  }, [rows, q, onlyActive, accessByStudent, today, tolerance]);

  const restore = useMutation({
    mutationFn: async (row: EnrollmentRow) => {
      const { error } = await supabase.from("enrollments").update({ status: "ativa" }).eq("id", row.id);
      if (error) throw error;
      await supabase.from("students").update({ status: "ativo" }).eq("id", row.student_id).eq("status", "inativo");
    },
    onSuccess: () => {
      toast.success("Matrícula reativada. Confira o vencimento e a situação financeira do aluno.");
      ["enrollments", "students-overview", "enrollment-student-access", "home-alerts"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("enrollments").update({ status: "cancelada" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Matrícula cancelada");
      qc.invalidateQueries({ queryKey: ["enrollments"] });
      qc.invalidateQueries({ queryKey: ["students-overview"] });
      qc.invalidateQueries({ queryKey: ["enrollment-student-access"] });
      qc.invalidateQueries({ queryKey: ["home-alerts"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function openNew(studentId: string | null = null, planId?: string, start?: string, replaceEnrollmentId?: string) {
    const p = plans.find((x) => x.id === planId) ?? plans.find((x) => x.active);
    setDraft({
      student_id: studentId,
      plan_id: p?.id ?? "",
      start_date: start ?? todayISO(),
      price: String(p?.price ?? ""),
      enrollmentFee: "10",
      createBill: true,
      paidNow: !replaceEnrollmentId,
      method: "Dinheiro",
      ...(replaceEnrollmentId ? { replaceEnrollmentId } : {}),
    });
  }

  useEffect(() => {
    if (!search.studentId || plans.length === 0) return;
    openNew(search.studentId);
    navigate({ to: "/matriculas", search: {}, replace: true });
  }, [search.studentId, plans]);

  return (
    <ModuleWindow
      module="matriculas"
      actions={
        <Button size="sm" variant="accent" onClick={() => openNew()}>
          <Plus /> Nova matrícula
        </Button>
      }
    >
      <Tabs defaultValue="matriculas" className="flex h-full flex-col">
        <div className="border-b border-border bg-toolbar-gradient px-3 pt-2">
          <TabsList>
            <TabsTrigger value="matriculas">Matrículas</TabsTrigger>
            <TabsTrigger value="planos">Planos</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="matriculas" className="mt-0 flex-1">
          <ModuleBar>
            <SearchBox value={q} onChange={setQ} placeholder="Aluno ou matrícula" />
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={onlyActive} onCheckedChange={(v) => setOnlyActive(!!v)} /> Somente ativas
            </label>
          </ModuleBar>
          <table className={grid.table}>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Matr.</th>
                <th className={grid.th}>Aluno</th>
                <th className={grid.th}>Plano</th>
                <th className={grid.th}>Início</th>
                <th className={grid.th}>Vencimento</th>
                <th className={grid.th}>Valor/mês</th>
                <th className={grid.th}>Situação</th>
                <th className={grid.th}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <EmptyRow cols={8} text="Carregando…" />}
              {!isLoading && filtered.length === 0 && <EmptyRow cols={8} text="Nenhuma matrícula." />}
              {filtered.map((r) => {
                const expired = r.end_date < today;
                const soon = !expired && r.end_date <= addDaysISO(today, 7);
                const student = accessByStudent.get(r.student_id);
                const access = student
                  ? checkAccess(
                      { status: student.status ?? "ativo", valid_until: student.valid_until, overdue_since: student.overdue_since },
                      today,
                      tolerance,
                    )
                  : null;
                const situation = r.status === "cancelada"
                  ? "Cancelada"
                  : access
                    ? ACCESS_LABEL[access.code]
                    : expired
                      ? "Matrícula vencida"
                      : soon
                        ? "Vence em breve"
                        : "Em dia";
                const variant = r.status === "cancelada"
                  ? "secondary"
                  : access?.code === "liberado"
                    ? soon ? "warning" : "success"
                    : access?.code === "inativo" || access?.code === "sem_matricula"
                      ? "secondary"
                      : access?.code === "vencido"
                        ? "warning"
                        : access?.code === "inadimplente" || access?.code === "bloqueado"
                          ? "destructive"
                          : expired
                            ? "destructive"
                            : soon
                              ? "warning"
                              : "success";
                return (
                  <tr key={r.id} className={`${grid.tr} cursor-pointer`} onDoubleClick={() => openNew(r.student_id, r.plan_id ?? undefined, today, r.status === "ativa" ? r.id : undefined)} title="Dê dois cliques para alterar a modalidade ou renovar a matrícula">
                    <td className={`${grid.td} font-mono`}>{r.students?.matricula}</td>
                    <td className={grid.td}>{r.students?.name}</td>
                    <td className={grid.td}>
                      {r.plan_name} <span className="text-xs text-muted-foreground">· {r.modality}</span>
                    </td>
                    <td className={grid.td}>{fmtDate(r.start_date)}</td>
                    <td className={grid.td}>{fmtDate(r.end_date)}</td>
                    <td className={grid.td}>{brl(r.price)}</td>
                    <td className={grid.td}>
                      <Badge variant={variant}>{situation}</Badge>
                    </td>
                    <td className={`${grid.td} whitespace-nowrap text-right`}>
                      {r.status === "ativa" ? (
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="outline" title="Alterar modalidade ou plano" onClick={() => openNew(r.student_id, r.plan_id ?? undefined, today, r.id)}>
                            <Pencil /> Alterar
                          </Button>
                          <Button size="icon" variant="ghost" title="Cancelar matrícula" onClick={() => confirm("Cancelar esta matrícula?") && cancel.mutate(r.id)}>
                            <Ban className="text-destructive" />
                          </Button>
                        </div>
                      ) : r.status === "cancelada" ? (
                        <Button size="icon" variant="ghost" title="Reativar matrícula" onClick={() => confirm("Reativar esta matrícula?") && restore.mutate(r)}>
                          <RefreshCw className="text-emerald-600" />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TabsContent>
        <TabsContent value="planos" className="mt-0 flex-1">
          <PlansTab plans={plans} />
        </TabsContent>
      </Tabs>
      {draft && <EnrollDialog draft={draft} setDraft={setDraft} plans={plans} onAfterEnroll={(studentId) => { if (confirm("Matrícula registrada! Deseja montar a prescrição de treino agora?")) navigate({ to: "/treinos", search: { studentId } }); }} />}
    </ModuleWindow>
  );
}

function EnrollDialog({ draft, setDraft, plans, onAfterEnroll }: { draft: Draft; setDraft: (d: Draft | null) => void; plans: Plan[]; onAfterEnroll: (studentId: string) => void }) {
  const qc = useQueryClient();
  const plan = plans.find((p) => p.id === draft.plan_id);
  const end = plan ? addMonthsSameDayISO(draft.start_date, plan.months) : "";
  const upd = (p: Partial<Draft>) => setDraft({ ...draft, ...p });

  const save = useMutation({
    mutationFn: async () => {
      if (!draft.student_id) throw new Error("Selecione o aluno.");
      if (!plan) throw new Error("Selecione o plano.");
      const monthlyPrice = Number(draft.price.replace(",", "."));
      const enrollmentFee = Number(draft.enrollmentFee.replace(",", ".") || 0);
      const price = monthlyPrice * plan.months + enrollmentFee;
      const { data: enr, error } = await supabase
        .from("enrollments")
        .insert({
          student_id: draft.student_id,
          plan_id: plan.id,
          plan_name: plan.name,
          modality: plan.modality,
          start_date: draft.start_date,
          end_date: end,
          price,
        })
        .select()
        .single();
      if (error) throw error;
      if (draft.createBill) {
        // Ex.: anual divulgado a R$ 54,90/mês: 1ª parcela R$ 64,90
        // (mensalidade + R$ 10 de matrícula) e 11 parcelas de R$ 54,90.
        const installments = Array.from({ length: plan.months }, (_, i) => {
          const amount = monthlyPrice + (i === 0 ? enrollmentFee : 0);
          return {
            student_id: draft.student_id,
            enrollment_id: enr.id,
            description: `${plan.name} — parcela ${i + 1}/${plan.months}${i === 0 && enrollmentFee ? " (com taxa de matrícula)" : ""}`,
            amount,
            due_date: addMonthsSameDayISO(draft.start_date, i),
            ...(draft.paidNow && i === 0
              ? { paid_at: new Date().toISOString(), paid_amount: amount, payment_method: draft.method }
              : {}),
          };
        });
        const { error: e2 } = await supabase.from("receivables").insert(installments);
        if (e2) throw e2;
      }
      // Na troca de modalidade, encerra a matrícula anterior somente depois
      // de criar a nova. A matrícula e as cobranças anteriores ficam no histórico.
      if (draft.replaceEnrollmentId) {
        const { error: closeError } = await supabase.from("enrollments")
          .update({ status: "cancelada" }).eq("id", draft.replaceEnrollmentId);
        if (closeError) throw closeError;
      }
      // Reactivate student if they were inactive
      await supabase.from("students").update({ status: "ativo" }).eq("id", draft.student_id).eq("status", "inativo");
    },
    onSuccess: () => {
      toast.success("Matrícula registrada");
      ["enrollments", "students-overview", "receivables", "enrollment-student-access", "home-alerts"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      setDraft(null);
      if (draft.student_id) onAfterEnroll(draft.student_id);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && setDraft(null)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{draft.replaceEnrollmentId ? "Alterar modalidade / plano" : "Matrícula / Renovação"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Aluno">
            <StudentPicker value={draft.student_id} onChange={(id) => upd({ student_id: id })} />
          </Field>
          {draft.replaceEnrollmentId && <p className="text-xs text-muted-foreground">A nova matrícula será registrada com a modalidade escolhida. A matrícula anterior será mantida no histórico e encerrada automaticamente após a confirmação.</p>}
          <Field label="Plano">
            <Select
              value={draft.plan_id}
              onValueChange={(v) => upd({ plan_id: v, price: String(plans.find((p) => p.id === v)?.price ?? "") })}
            >
              <SelectTrigger>
                <SelectValue placeholder="Selecione" />
              </SelectTrigger>
              <SelectContent>
                {plans
                  .filter((p) => p.active)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} — {brl(p.price)}/mês
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Início">
              <Input type="date" value={draft.start_date} onChange={(e) => upd({ start_date: e.target.value })} />
            </Field>
            <Field label="Vencimento">
              <Input value={end ? fmtDate(end) : "—"} disabled />
            </Field>
            <Field label="Valor mensal (R$)">
              <Input value={draft.price} onChange={(e) => upd({ price: e.target.value })} inputMode="decimal" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Taxa de matrícula (R$)">
              <Input value={draft.enrollmentFee} onChange={(e) => upd({ enrollmentFee: e.target.value })} inputMode="decimal" />
            </Field>
            <p className="self-end text-sm font-semibold">
              {plan ? `1ª parcela: ${brl(Number(draft.price.replace(",", ".") || 0) + Number(draft.enrollmentFee.replace(",", ".") || 0))} · ${plan.months - 1} de ${brl(Number(draft.price.replace(",", ".") || 0))}` : ""}
            </p>
          </div>
          <div className="grid gap-2 rounded-md border border-border p-3">
            <p className="text-sm font-semibold">Situação do pagamento da 1ª parcela</p>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="enrollment-payment-status"
                checked={draft.paidNow}
                onChange={() => upd({ createBill: true, paidNow: true })}
                className="h-4 w-4 accent-primary"
              />
              Já foi pago
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="enrollment-payment-status"
                checked={!draft.paidNow}
                onChange={() => upd({ createBill: true, paidNow: false })}
                className="h-4 w-4 accent-primary"
              />
              Lançar em Contas a Receber (pagamento posterior)
            </label>
            {draft.paidNow && (
              <Field label="Forma de pagamento">
                <Select value={draft.method} onValueChange={(v) => upd({ method: v })}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["Dinheiro", "Pix", "Cartão de débito", "Cartão de crédito"].map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setDraft(null)}>
            Cancelar
          </Button>
          <Button variant="hero" onClick={() => save.mutate()} disabled={save.isPending}>
            Confirmar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PlansTab({ plans }: { plans: Plan[] }) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Partial<Plan> | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      if (!edit?.name) throw new Error("Informe o nome do plano.");
      const payload = {
        name: edit.name,
        modality: edit.modality ?? "Musculação",
        months: Number(edit.months ?? 1),
        price: Number(String(edit.price ?? 0).replace(",", ".")),
        active: edit.active ?? true,
      };
      const { error } = edit.id
        ? await supabase.from("plans").update(payload).eq("id", edit.id)
        : await supabase.from("plans").insert(payload);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Plano salvo");
      qc.invalidateQueries({ queryKey: ["plans"] });
      setEdit(null);
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const seedFlyerPlans = useMutation({
    mutationFn: async () => {
      const presets = [
        { name: "Mensal — 1 modalidade", modality: "1 modalidade", months: 1, price: 70, active: true },
        { name: "Semestral — 1 modalidade", modality: "1 modalidade", months: 6, price: 59.9, active: true },
        { name: "Anual — 1 modalidade", modality: "1 modalidade", months: 12, price: 54.9, active: true },
        { name: "Combo mensal — 2 modalidades", modality: "2 modalidades", months: 1, price: 120, active: true },
        { name: "Combo anual — 2 modalidades", modality: "2 modalidades", months: 12, price: 105, active: true },
        { name: "Master — todas as modalidades", modality: "Todas as modalidades", months: 1, price: 180, active: true },
      ];
      const missing = presets.filter((preset) => !plans.some((plan) => plan.name === preset.name));
      if (missing.length) {
        const { error } = await supabase.from("plans").insert(missing);
        if (error) throw error;
      }
      return missing.length;
    },
    onSuccess: (count) => {
      toast.success(count ? `${count} plano(s) do panfleto cadastrado(s)` : "Os planos do panfleto já estão cadastrados");
      qc.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div>
      <ModuleBar>
        <Button size="sm" variant="outline" onClick={() => setEdit({ months: 1, modality: "Musculação", active: true })}>
          <Plus /> Novo plano
        </Button>
        {!["Mensal — 1 modalidade","Semestral — 1 modalidade","Anual — 1 modalidade","Combo mensal — 2 modalidades","Combo anual — 2 modalidades","Master — todas as modalidades"].every((name) => plans.some((plan) => plan.name === name)) && (
          <Button size="sm" variant="accent" disabled={seedFlyerPlans.isPending} onClick={() => seedFlyerPlans.mutate()}>
            Cadastrar planos do panfleto
          </Button>
        )}
      </ModuleBar>
      <table className={grid.table}>
        <thead className={grid.thead}>
          <tr>
            <th className={grid.th}>Plano</th>
            <th className={grid.th}>Modalidade</th>
            <th className={grid.th}>Meses</th>
            <th className={grid.th}>Valor/mês</th>
            <th className={grid.th}>Ativo</th>
            <th className={grid.th}></th>
          </tr>
        </thead>
        <tbody>
          {plans.map((p) => (
            <tr key={p.id} className={grid.tr}>
              <td className={grid.td}>{p.name}</td>
              <td className={grid.td}>{p.modality}</td>
              <td className={grid.td}>{p.months}</td>
              <td className={grid.td}>{brl(p.price)}</td>
              <td className={grid.td}>{p.active ? "Sim" : "Não"}</td>
              <td className={`${grid.td} text-right`}>
                <Button size="icon" variant="ghost" onClick={() => setEdit(p)}>
                  <Pencil />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Dialog open onOpenChange={(o) => !o && setEdit(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{edit.id ? "Editar plano" : "Novo plano"}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-3">
              <Field label="Nome">
                <Input value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Modalidade">
                  <Input list="modalidades-alt" value={edit.modality ?? ""} onChange={(e) => setEdit({ ...edit, modality: e.target.value })} placeholder="Digite ou escolha" />
                  <datalist id="modalidades-alt">
                    {["Musculação", "Muay Thai", "1 modalidade", "2 modalidades", "Todas as modalidades"].map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Meses">
                  <Input type="number" min={1} value={edit.months ?? 1} onChange={(e) => setEdit({ ...edit, months: Number(e.target.value) })} />
                </Field>
                <Field label="Valor mensal">
                  <Input value={edit.price ?? ""} onChange={(e) => setEdit({ ...edit, price: e.target.value as unknown as number })} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={edit.active ?? true} onCheckedChange={(v) => setEdit({ ...edit, active: !!v })} /> Plano ativo
              </label>
            </div>
            <DialogFooter>
              <Button variant="hero" onClick={() => save.mutate()}>
                Salvar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

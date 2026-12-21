import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import type { Tables } from "@/integrations/supabase/types";
import { Field } from "@/components/app/common";
import { StudentPicker } from "@/components/app/StudentPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { brl, fmtDate, addMonthsSameDayISO, errMsg } from "@/lib/format";
import { dedupePlans, installmentBreakdown, resolvePlan } from "@/lib/plans";

export type Plan = Tables<"plans">;

export interface Draft {
  student_id: string | null;
  plan_id: string;
  modality?: string;
  start_date: string;
  price: string;
  enrollmentFee: string;
  createBill: boolean;
  paidNow: boolean;
  paidAll?: boolean;
  method: string;
  replaceEnrollmentId?: string;
  // Renovacao do plano que o aluno ja tinha: estende a partir do
  // vencimento atual (mensal +1 mes, anual +12 meses), sem duplicar
  // mensalidade ja lancada naquele vencimento.
  renewFromEnrollmentId?: string;
  renewPreviousEnd?: string;
  renewPlanName?: string;
}

export function EnrollDialog({ draft, setDraft, plans, onAfterEnroll }: { draft: Draft; setDraft: (d: Draft | null) => void; plans: Plan[]; onAfterEnroll: (studentId: string) => void }) {
  const qc = useQueryClient();
  // Um plano de cada: copia repetida antiga (ex. semestral com valor
  // total) nao aparece na escolha nem e usada no lancamento.
  const visiblePlans = dedupePlans(plans);
  const plan = resolvePlan(plans, draft.plan_id);
  const monthly = Number(draft.price.replace(",", ".") || 0);
  const fee = Number(draft.enrollmentFee.replace(",", ".") || 0);
  const breakdown = plan ? installmentBreakdown(monthly, plan.months, fee) : null;
  const end = plan ? addMonthsSameDayISO(draft.start_date, plan.months) : "";
  const upd = (p: Partial<Draft>) => setDraft({ ...draft, ...p });

  const save = useMutation({
    mutationFn: async () => {
      if (!draft.student_id) throw new Error("Selecione o aluno.");
      if (!plan) throw new Error("Selecione o plano.");
      const monthlyPrice = Number(draft.price.replace(",", "."));
      const enrollmentFee = Number(draft.enrollmentFee.replace(",", ".") || 0);
      const price = monthlyPrice * plan.months + enrollmentFee;
      // Renovar duas vezes (clique repetido) nao duplica a matricula:
      // se ja existe renovacao ativa deste plano comecando nesta data,
      // avisa em vez de lancar outra igual.
      if (draft.renewFromEnrollmentId) {
        const { data: dup, error: dupError } = await supabase
          .from("enrollments")
          .select("id")
          .eq("student_id", draft.student_id)
          .eq("plan_id", plan.id)
          .eq("start_date", draft.start_date)
          .eq("status", "ativa")
          .neq("id", draft.renewFromEnrollmentId)
          .limit(1);
        if (dupError) throw dupError;
        if (dup && dup.length > 0) {
          throw new Error("Essa renovação já foi lançada para este aluno neste vencimento. Confira na aba Matrícula/Pagamentos antes de renovar de novo.");
        }
      }
      const { data: enr, error } = await supabase
        .from("enrollments")
        .insert({
          student_id: draft.student_id,
          plan_id: plan.id,
          plan_name: plan.name,
          modality: draft.modality || plan.modality,
          start_date: draft.start_date,
          end_date: end,
          price,
        })
        .select()
        .single();
      if (error) throw error;
      if (draft.createBill) {
        // Primeira parcela no dinheiro/Pix com a taxa de matricula e o
        // restante no cartao de credito. Ex.: semestral 69,90 + 5x
        // 59,90; anual 64,90 + 11x 54,90.
        const installments = Array.from({ length: plan.months }, (_, i) => {
          const amount = monthlyPrice + (i === 0 ? enrollmentFee : 0);
          return {
            student_id: draft.student_id,
            enrollment_id: enr.id,
            description: `${plan.name} — parcela ${i + 1}/${plan.months}${i === 0 && enrollmentFee ? " (com taxa de matrícula)" : i > 0 ? " (cartão de crédito)" : ""}`,
            amount,
            due_date: addMonthsSameDayISO(draft.start_date, i),
            ...(draft.paidNow && (i === 0 || draft.paidAll)
              ? {
                  paid_at: new Date().toISOString(),
                  paid_amount: amount,
                  payment_method: i === 0 ? draft.method : "Cartão de crédito",
                }
              : {}),
          };
        });
        // Nao duplica mensalidade ja lancada naquele vencimento (ex.: a
        // proxima do mensalista ja estava em aberto, ou a do mes seguinte
        // ao fim do anual). Se a ja lancada esta em aberto e a renovacao
        // foi paga, ela mesma recebe a baixa em vez de nascer outra igual.
        const { data: existing, error: exError } = await supabase
          .from("receivables")
          .select("id, description, due_date, amount, paid_at, enrollment_id")
          .eq("student_id", draft.student_id)
          .in("due_date", installments.map((i) => i.due_date));
        if (exError) throw exError;
        const samePlan = (r: NonNullable<typeof existing>[number]) =>
          r.enrollment_id === draft.renewFromEnrollmentId || r.description.startsWith(plan.name);
        const toInsert: typeof installments = [];
        for (const inst of installments) {
          const found = (existing ?? []).find((r) => r.due_date === inst.due_date && samePlan(r));
          if (!found) {
            toInsert.push(inst);
            continue;
          }
          const shouldBePaid = "paid_at" in inst;
          if (shouldBePaid && !found.paid_at) {
            const { error: payError } = await supabase
              .from("receivables")
              .update({
                paid_at: new Date().toISOString(),
                paid_amount: found.amount,
                payment_method: "payment_method" in inst ? inst.payment_method : draft.method,
              })
              .eq("id", found.id);
            if (payError) throw payError;
          }
        }
        if (toInsert.length > 0) {
          const { error: e2 } = await supabase.from("receivables").insert(toInsert);
          if (e2) throw e2;
        }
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
      toast.success(draft.renewFromEnrollmentId ? `Plano renovado — válido até ${fmtDate(end)}` : "Matrícula registrada");
      ["enrollments", "students-overview", "receivables", "enrollment-student-access", "home-alerts", "student-enrollments", "student-enrollments-dialog", "student-receivables", "student-active-enrollment"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      setDraft(null);
      if (draft.student_id) onAfterEnroll(draft.student_id);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && setDraft(null)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{draft.replaceEnrollmentId ? "Alterar modalidade / plano" : draft.renewFromEnrollmentId ? "Renovar plano atual" : "Matrícula / Renovação"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          {draft.renewFromEnrollmentId && plan && (
            <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-[13px] leading-snug">
              Renovando o plano que o aluno já tinha
              {draft.renewPlanName ? <> (<strong>{draft.renewPlanName}</strong>)</> : null}:{" "}
              {plan.months >= 12
                ? <>mais <strong>1 ano</strong> ({plan.months} meses lançados)</>
                : plan.months > 1
                  ? <>mais <strong>{plan.months} meses</strong></>
                  : <>mais <strong>1 mês</strong></>}
              , a partir do vencimento atual
              {draft.renewPreviousEnd ? <> (<strong>{fmtDate(draft.renewPreviousEnd)}</strong>)</> : null}.
              Nova validade até <strong>{fmtDate(end)}</strong>: treina até essa data.
              {plan.months >= 12 && (
                <> Sem renovar de novo, fica bloqueado a partir de <strong>{fmtDate(addMonthsSameDayISO(end, 1))}</strong>.</>
              )}{" "}
              Mensalidade já lançada naquele vencimento não é duplicada.
            </p>
          )}
          <Field label="Aluno">
            <StudentPicker value={draft.student_id} onChange={(id) => upd({ student_id: id })} />
          </Field>
          {draft.replaceEnrollmentId && <p className="text-xs text-muted-foreground">A nova matrícula será registrada com a modalidade escolhida. A matrícula anterior será mantida no histórico e encerrada automaticamente após a confirmação.</p>}
          <Field label="Modalidade">
            <Select value={draft.modality || plan?.modality || ""} onValueChange={(v) => upd({ modality: v })}>
              <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
              <SelectContent>
                {["Musculação", "Muay Thai", "Musculação + Muay Thai", "Todas as modalidades"].map((mod) => (
                  <SelectItem key={mod} value={mod}>{mod}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Plano">
            <Select
              value={draft.plan_id}
              onValueChange={(v) => upd({ plan_id: v, price: String(visiblePlans.find((p) => p.id === v)?.price ?? "") })}
            >
              <SelectTrigger>
                <SelectValue placeholder="Selecione" />
              </SelectTrigger>
              <SelectContent>
                {visiblePlans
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
            <p className="self-end text-sm font-semibold leading-snug">
              {plan && breakdown
                ? breakdown.restCount > 0
                  ? `1ª no dinheiro/Pix: ${brl(breakdown.first)} · restante no cartão: ${breakdown.restCount}x de ${brl(breakdown.restEach)} · total ${brl(breakdown.total)}`
                  : `No dinheiro/Pix: ${brl(breakdown.first)}`
                : ""}
            </p>
          </div>
          <div className="grid gap-2 rounded-md border border-border p-3">
            <p className="text-sm font-semibold">
              Situação do pagamento{plan && plan.months > 1 ? ` (${plan.months} parcelas lançadas)` : " da 1ª parcela"}
            </p>
            {plan && end && (
              <p className="text-[13px] leading-snug text-muted-foreground">
                Plano válido até <strong className="text-foreground">{fmtDate(end)}</strong>: treina até essa data.
                {plan.months >= 12 && (
                  <>
                    {" "}Sem renovar, fica bloqueado a partir de{" "}
                    <strong className="text-foreground">{fmtDate(addMonthsSameDayISO(end, 1))}</strong> e precisa renovar.
                  </>
                )}
              </p>
            )}
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="enrollment-payment-status"
                checked={draft.paidNow}
                onChange={() => upd({ createBill: true, paidNow: true })}
                className="h-4 w-4 accent-primary"
              />
              1ª parcela já paga no dinheiro/Pix{breakdown ? ` (${brl(breakdown.first)})` : ""}
            </label>
            {draft.paidNow && plan && plan.months > 1 && (
              <label className="flex cursor-pointer items-center gap-2 pl-6 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={!!draft.paidAll}
                  onChange={(e) => upd({ paidAll: e.target.checked })}
                  className="h-4 w-4 accent-primary"
                />
                Restante já passado no cartão de crédito ({plan.months - 1}x de {brl(monthly)})
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="enrollment-payment-status"
                checked={!draft.paidNow}
                onChange={() => upd({ createBill: true, paidNow: false, paidAll: false })}
                className="h-4 w-4 accent-primary"
              />
              Lançar em Contas a Receber (pagamento posterior)
            </label>
            {draft.paidNow && (
              <Field label="1ª parcela paga em">
                <Select value={draft.method} onValueChange={(v) => upd({ method: v })}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["Dinheiro", "Pix"].map((m) => (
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

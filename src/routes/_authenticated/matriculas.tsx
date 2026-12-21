import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Pencil } from "lucide-react";
import { supabase } from "@/lib/supabase-app";
import type { Tables } from "@/integrations/supabase/types";
import { usePlans } from "@/hooks/use-data";
import { settingsQuery } from "@/hooks/use-staff";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, ModuleBar, SearchBox, EmptyRow, grid } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { brl, fmtDate, addDaysISO, errMsg } from "@/lib/format";
import type { Plan } from "@/components/app/EnrollDialog";
import { todayISO, checkAccess, ACCESS_LABEL } from "@/lib/access";
import { ASSESSMENT_PRICE, dedupePlans, DROP_IN_PRICE, duplicateFlyerPlans, ENROLLMENT_FEE, FLYER_PLANS, isExactFlyerPlan } from "@/lib/plans";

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

type EnrollmentRow = Tables<"enrollments"> & { students: { name: string; matricula: number } | null };
type StudentAccessRow = Pick<Tables<"student_overview">, "id" | "status" | "valid_until" | "overdue_since">;



function MatriculasPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [onlyActive, setOnlyActive] = useState(true);
  const [modalityFilter, setModalityFilter] = useState("todas");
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
  const modalityCounts = useMemo(() => {
    const counts = new Map<string, number>();
    rows.filter((r) => r.status === "ativa").forEach((r) => counts.set(r.modality || "Sem modalidade", (counts.get(r.modality || "Sem modalidade") ?? 0) + 1));
    return [...counts.entries()].sort((x, y) => y[1] - x[1]);
  }, [rows]);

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
      return (!onlyActive || regular) && (modalityFilter === "todas" || (r.modality || "Sem modalidade") === modalityFilter) &&
        (!t || r.students?.name.toLowerCase().includes(t) || String(r.students?.matricula).includes(t));
    });
  }, [rows, q, onlyActive, modalityFilter, accessByStudent, today, tolerance]);



  useEffect(() => {
    if (!search.studentId) return;
    navigate({ to: "/alunos", search: { id: search.studentId, enroll: true }, replace: true });
  }, [search.studentId, navigate]);

  return (
    <ModuleWindow
      module="matriculas"
      overlay
      actions={
        <Button size="sm" variant="accent" onClick={() => navigate({ to: "/alunos", search: {} })}>
          <Plus /> Cadastrar / matricular em Alunos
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
            <span className="text-xs text-muted-foreground">Visualização por modalidade — cadastro e matrícula são feitos em Alunos.</span>
            <div className="flex flex-wrap gap-1">
              <Button size="sm" variant={modalityFilter === "todas" ? "accent" : "outline"} onClick={() => setModalityFilter("todas")}>Todas ({modalityCounts.reduce((s, [, n]) => s + n, 0)})</Button>
              {modalityCounts.map(([mod, n]) => (
                <Button key={mod} size="sm" variant={modalityFilter === mod ? "accent" : "outline"} onClick={() => setModalityFilter(mod)}>{mod} ({n})</Button>
              ))}
            </div>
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
                  <tr key={r.id} className={grid.tr}>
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
                      <Button size="sm" variant="outline" title="Abrir o cadastro em Alunos" onClick={() => navigate({ to: "/alunos", search: { id: r.student_id } })}>Alunos</Button>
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
    </ModuleWindow>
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
  const visiblePlans = dedupePlans(plans);
  const duplicates = duplicateFlyerPlans(plans);
  const needsAdjust =
    duplicates.length > 0 || !FLYER_PLANS.every((preset) => plans.some((plan) => isExactFlyerPlan(plan) && plan.name === preset.name));
  const seedFlyerPlans = useMutation({
    mutationFn: async () => {
      // Ajusta sem apagar nada: cadastra o que falta do panfleto com
      // valor mensal e desativa as copias repetidas (inclusive a antiga
      // com valor total, ex. semestral 359,40), que somem da escolha.
      const missing = FLYER_PLANS.filter(
        (preset) => !plans.some((plan) => plan.name === preset.name && isExactFlyerPlan(plan)),
      ).filter((preset) => !plans.some((plan) => plan.name === preset.name));
      if (missing.length) {
        const { error } = await supabase.from("plans").insert(missing);
        if (error) throw error;
      }
      for (const preset of FLYER_PLANS) {
        const wrong = plans.find((plan) => plan.name === preset.name && !isExactFlyerPlan(plan));
        if (wrong) {
          const { error } = await supabase
            .from("plans")
            .update({ modality: preset.modality, months: preset.months, price: preset.price, active: true })
            .eq("id", wrong.id);
          if (error) throw error;
        }
      }
      for (const dup of duplicates) {
        if (dup.active) {
          const { error } = await supabase.from("plans").update({ active: false }).eq("id", dup.id);
          if (error) throw error;
        }
      }
      return duplicates.length;
    },
    onSuccess: (count) => {
      toast.success(count ? `Planos do panfleto ajustados — ${count} repetido(s) desativado(s)` : "Planos do panfleto ajustados");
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
        {needsAdjust && (
          <Button size="sm" variant="accent" disabled={seedFlyerPlans.isPending} onClick={() => seedFlyerPlans.mutate()}>
            Ajustar planos do panfleto (tirar repetidos)
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          Valor sempre mensal: semestral {brl(59.9)}/mês, anual {brl(54.9)}/mês. 1ª parcela no dinheiro/Pix com matrícula de {brl(ENROLLMENT_FEE)}; restante no cartão (semestral até 5x, anual até 11x). Avulso {brl(DROP_IN_PRICE)} · avaliação física {brl(ASSESSMENT_PRICE)} opcional.
        </span>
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
          {visiblePlans.map((p) => (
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

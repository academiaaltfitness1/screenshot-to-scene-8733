import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { assertCatracaPasswordNotProfessor } from "@/lib/staff.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Plus, Upload, Printer, MessageCircle, Mail, Pencil, Trash2, ClipboardList, Ban, RefreshCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, SearchBox, SituationBadge, EmptyRow, grid } from "@/components/app/common";
import { StudentPhoto } from "@/components/app/StudentPhoto";
import { FacialAccess } from "@/components/app/FacialAccess";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { settingsQuery } from "@/hooks/use-staff";
import { usePlans } from "@/hooks/use-data";
import { EnrollDialog, type Draft } from "@/components/app/EnrollDialog";
import { fmtDate, errMsg } from "@/lib/format";
import { todayISO } from "@/lib/access";

export const Route = createFileRoute("/_authenticated/alunos")({
  validateSearch: z.object({ id: z.string().optional(), enroll: z.boolean().optional() }),
  head: () => ({
    meta: [
      { title: "Cadastro de Alunos — ALT FITNESS" },
      { name: "description", content: "Cadastro de alunos da Academia ALT FITNESS." },
      { property: "og:title", content: "Cadastro de Alunos — ALT FITNESS" },
      { property: "og:description", content: "Cadastro de alunos da Academia ALT FITNESS." },
    ],
  }),
  component: AlunosPage,
});

type Student = Tables<"students">;
type Overview = Tables<"student_overview">;

const EMPTY: Partial<Student> = { name: "", status: "ativo" };
// Professor e cadastrado em Funcionarios (senha unica sistema/catraca).
// Cadastros antigos de professor feitos aqui em Alunos (marcador nas
// observacoes) continuam passando ilimitado, sem plano nem vencimento.
const PROFESSOR_MARK = "[PROFESSOR — acesso ilimitado]";
const isProfessorNotes = (notes?: string | null) => /professor/i.test(notes ?? "");

const bairroOf = (address?: string | null) => {
  if (!address) return "—";
  const parts = address.split(/\s[-–]\s|,/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : address;
};

function AlunosPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [editing, setEditing] = useState<Partial<Student> | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [enrollDraft, setEnrollDraft] = useState<Draft | null>(null);
  const { data: settings } = useQuery(settingsQuery);
  const { data: plans = [] } = usePlans();
  const tolerance = settings?.tolerance_days ?? 5;

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["students-overview"],
    queryFn: async () => {
      const { data, error } = await supabase.from("student_overview").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  function openEnroll(studentId: string | null) {
    const p = plans.find((x) => x.active);
    setEnrollDraft({
      student_id: studentId,
      plan_id: p?.id ?? "",
      modality: p && ["Musculação", "Muay Thai"].includes(p.modality) ? p.modality : "Musculação",
      start_date: todayISO(),
      price: String(p?.price ?? ""),
      enrollmentFee: "10",
      createBill: true,
      paidNow: true,
      method: "Dinheiro",
    });
  }

  useEffect(() => {
    if (search.id && rows.length) {
      const s = rows.find((r) => r.id === search.id);
      if (s) {
        setSelectedId(s.id);
        if (search.enroll) openEnroll(s.id);
        else setEditing(s as Student);
      }
      navigate({ to: "/alunos", search: {}, replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.id, search.enroll, rows, navigate]);

  const classifiedRows = useMemo(() => {
    const today = todayISO();
    return rows.map((r) => {
      let accessSituation: string;
      if (isProfessorNotes(r.notes) && r.status !== "bloqueado" && r.status !== "inativo") accessSituation = "professor";
      else if (r.status === "bloqueado") accessSituation = "bloqueado";
      else if (r.status === "inativo") accessSituation = "inativo";
      else if (r.overdue_since && r.overdue_since < today) accessSituation = "inadimplente";
      else if (!r.valid_until) accessSituation = "sem_matricula";
      else if (r.valid_until < today) accessSituation = "vencido";
      else accessSituation = "liberado";
      return { ...r, accessSituation };
    });
  }, [rows]);

  const cadastroCounts = useMemo(() => {
    const inativos = classifiedRows.filter((r) => r.status === "inativo").length;
    const excluidos = classifiedRows.filter((r) => r.status === "excluido").length;
    return { cadastrados: classifiedRows.length, ativos: classifiedRows.length - inativos - excluidos, inativos, excluidos };
  }, [classifiedRows]);

  const situationCounts = useMemo(() => ({
    todos: classifiedRows.length,
    regular: classifiedRows.filter((r) => r.accessSituation === "liberado").length,
    inadimplente: classifiedRows.filter((r) => r.accessSituation === "inadimplente" || r.accessSituation === "vencido").length,
    bloqueado: classifiedRows.filter((r) => r.accessSituation === "bloqueado").length,
    inativo: classifiedRows.filter((r) => r.accessSituation === "inativo").length,
    sem_matricula: classifiedRows.filter((r) => r.accessSituation === "sem_matricula").length,
    professor: classifiedRows.filter((r) => r.accessSituation === "professor").length,
  }), [classifiedRows]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return classifiedRows.filter((r) => {
      if (statusFilter === "ativos" && (r.status === "inativo" || r.status === "excluido")) return false;
      if (statusFilter === "regular" && r.accessSituation !== "liberado") return false;
      if (statusFilter === "inadimplente" && !["inadimplente", "vencido"].includes(r.accessSituation)) return false;
      if (!["todos", "ativos", "regular", "inadimplente"].includes(statusFilter) && r.accessSituation !== statusFilter) return false;
      if (!t) return true;
      return (
        r.name?.toLowerCase().includes(t) ||
        String(r.matricula).includes(t) ||
        (r.cpf ?? "").includes(t) ||
        (r.whatsapp ?? "").includes(t) ||
        (r.address ?? "").toLowerCase().includes(t)
      );
    });
  }, [classifiedRows, q, statusFilter]);

  const selected = classifiedRows.find((r) => r.id === selectedId) ?? filtered[0] ?? null;

  const { data: selectedEnrollments = [] } = useQuery({
    queryKey: ["student-enrollments", selected?.id],
    enabled: !!selected?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("enrollments").select("*").eq("student_id", selected!.id!).order("created_at", { ascending: false }).limit(5);
      if (error) throw error;
      return data;
    },
  });
  const activeEnrollment = selectedEnrollments.find((e) => e.status === "ativa");
  const cancelledEnrollment = selectedEnrollments.find((e) => e.status === "cancelada");

  const invalidateStudents = () => ["students-overview", "students-mini", "enrollments", "home-alerts"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const excluir = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("students").update({ status: "inativo" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Aluno excluído da lista ativa (inativado, histórico preservado)"); invalidateStudents(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const cancelEnrollment = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("enrollments").update({ status: "cancelada" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Matrícula cancelada"); invalidateStudents(); qc.invalidateQueries({ queryKey: ["student-enrollments"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const restoreEnrollment = useMutation({
    mutationFn: async (enrollment: { id: string; student_id: string }) => {
      const { error } = await supabase.from("enrollments").update({ status: "ativa" }).eq("id", enrollment.id);
      if (error) throw error;
      await supabase.from("students").update({ status: "ativo" }).eq("id", enrollment.student_id).eq("status", "inativo");
    },
    onSuccess: () => { toast.success("Matrícula reativada. Confira o vencimento e a situação financeira do aluno."); invalidateStudents(); qc.invalidateQueries({ queryKey: ["student-enrollments"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <ModuleWindow
      module="alunos"
      overlay
      actions={
        <>
          <Button size="sm" variant="outline" title="Professor é cadastrado em Funcionários, com uma senha só para o sistema e para a catraca" onClick={() => navigate({ to: "/funcionarios" })}>
            <Plus /> Novo professor (em Funcionários)
          </Button>
          <Button size="sm" variant="accent" onClick={() => setEditing({ ...EMPTY })}>
            <Plus /> Cadastrar aluno
          </Button>
        </>
      }
    >
      <div className="flex h-full min-h-0">
        <div className="min-w-0 flex-1 overflow-auto">
          <table className={`${grid.table} text-[15px] [&_td]:px-4 [&_td]:py-2.5 [&_th]:px-4 [&_th]:py-2.5`}>
            <colgroup><col className="w-[110px]" /><col /><col className="w-[18%]" /><col className="w-[170px]" /><col className="w-[130px]" /><col className="w-[170px]" /></colgroup>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Matrícula</th>
                <th className={grid.th}>Nome</th>
                <th className={grid.th}>Bairro</th>
                <th className={grid.th}>WhatsApp</th>
                <th className={grid.th}>Vencimento</th>
                <th className={grid.th}>Situação</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <EmptyRow cols={6} text="Carregando…" />}
              {!isLoading && filtered.length === 0 && <EmptyRow cols={6} text="Nenhum aluno encontrado. Clique em “Cadastrar”." />}
              {filtered.map((r) => (
                <tr
                  key={r.id}
                  className={`${grid.tr} cursor-pointer ${selected?.id === r.id ? "bg-primary/15" : ""}`}
                  onClick={() => setSelectedId(r.id)}
                  onDoubleClick={() => setEditing(r as Student)}
                  title="Clique para selecionar, dois cliques para alterar"
                >
                  <td className={`${grid.td} font-mono font-semibold text-primary-deep`}>{r.matricula}</td>
                  <td className={`${grid.td} font-semibold`}>{r.name}{r.accessSituation === "professor" && <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-bold text-primary-deep">PROFESSOR</span>}</td>
                  <td className={`${grid.td} uppercase`}>{bairroOf(r.address)}</td>
                  <td className={grid.td}>{r.whatsapp ?? "—"}</td>
                  <td className={grid.td}>{fmtDate(r.valid_until)}</td>
                  <td className={grid.td}>
                    {r.accessSituation === "professor" ? <span className="text-xs font-semibold text-emerald-600">Professor — ilimitado</span> : <SituationBadge
                      s={{ status: r.status ?? "ativo", valid_until: r.valid_until, overdue_since: r.overdue_since }}
                      tolerance={tolerance}
                    />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <aside className="flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-card/60 p-4 xl:w-[380px]">
          <p className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Informações</p>
          <div className="flex flex-col items-center gap-1">
            <StudentPhoto path={selected?.photo_url} className="h-36 w-32" />
            <p className="text-center text-base font-semibold leading-tight">{selected ? `${selected.matricula} — ${selected.name}` : "Nenhum aluno selecionado"}</p>
            {selected && <p className="text-center text-xs uppercase text-muted-foreground">{bairroOf(selected.address)}</p>}
          </div>
          <Field label="Procurar aluno">
            <SearchBox value={q} onChange={setQ} placeholder="Nome, matrícula, CPF, WhatsApp ou bairro" />
          </Field>
          <Field label="Listar">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-10 w-full bg-card text-[15px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos os alunos</SelectItem>
                <SelectItem value="ativos">Alunos ativos</SelectItem>
                <SelectItem value="inativo">Alunos inativos</SelectItem>
                <SelectItem value="regular">Regulares ({situationCounts.regular})</SelectItem>
                <SelectItem value="inadimplente">Inadimplentes ({situationCounts.inadimplente})</SelectItem>
                <SelectItem value="bloqueado">Bloqueados ({situationCounts.bloqueado})</SelectItem>
                <SelectItem value="sem_matricula">Sem matrícula ({situationCounts.sem_matricula})</SelectItem>
                <SelectItem value="professor">Professores ({situationCounts.professor})</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <div className="rounded-md border border-border bg-background/60 p-3">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Informações sobre o cadastro de alunos</p>
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-md bg-card px-2 py-2"><p className="font-mono text-xl font-bold leading-none">{cadastroCounts.cadastrados}</p><p className="mt-1 text-xs text-muted-foreground">Cadastrados</p></div>
              <div className="rounded-md bg-card px-2 py-2"><p className="font-mono text-xl font-bold leading-none text-emerald-600">{cadastroCounts.ativos}</p><p className="mt-1 text-xs text-muted-foreground">Ativos</p></div>
              <div className="rounded-md bg-card px-2 py-2"><p className="font-mono text-xl font-bold leading-none">{cadastroCounts.inativos}</p><p className="mt-1 text-xs text-muted-foreground">Inativos</p></div>
              <div className="rounded-md bg-card px-2 py-2"><p className="font-mono text-xl font-bold leading-none">{cadastroCounts.excluidos}</p><p className="mt-1 text-xs text-muted-foreground">Excluídos</p></div>
            </div>
            <p className="mt-2 text-center text-xs text-muted-foreground">{filtered.length} aluno(s) na lista</p>
          </div>
          <div className="grid grid-cols-2 gap-2 [&_button]:h-10 [&_button]:text-sm">
            <Button size="sm" variant="accent" onClick={() => setEditing({ ...EMPTY })}><Plus /> Cadastrar</Button>
            <Button size="sm" variant="outline" disabled={!selected} onClick={() => selected && setEditing(selected as Student)}><Pencil /> Alterar</Button>
            <Button size="sm" variant="outline" disabled={!selected || selected.status === "inativo"} onClick={() => selected?.id && confirm(`Excluir ${selected.name} da lista ativa? O cadastro fica inativo e o histórico é preservado.`) && excluir.mutate(selected.id)}><Trash2 /> Excluir</Button>
            <Button size="sm" variant="hero" className="col-span-2" disabled={!selected} onClick={() => selected && openEnroll(selected.id)}><ClipboardList /> Nova matrícula / Renovar</Button>
            {activeEnrollment && (
              <Button size="sm" variant="ghost" className="col-span-2" onClick={() => confirm("Cancelar a matrícula ativa deste aluno?") && cancelEnrollment.mutate(activeEnrollment.id)}><Ban className="text-destructive" /> Cancelar matrícula</Button>
            )}
            {!activeEnrollment && cancelledEnrollment && (
              <Button size="sm" variant="ghost" className="col-span-2" onClick={() => confirm("Reativar a matrícula deste aluno?") && restoreEnrollment.mutate(cancelledEnrollment)}><RefreshCw className="text-emerald-600" /> Reativar matrícula</Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Cadastro e matrícula são feitos aqui em Alunos. A tela Matrículas é só para visualizar quem está em cada modalidade.</p>
        </aside>
      </div>
      {editing && <StudentDialog student={editing} onClose={() => setEditing(null)} onEnroll={(id) => { setEditing(null); openEnroll(id); }} onWorkout={(id) => navigate({ to: "/treinos", search: { studentId: id } })} />}
      {enrollDraft && <EnrollDialog draft={enrollDraft} setDraft={setEnrollDraft} plans={plans} onAfterEnroll={(studentId) => { if (confirm("Matrícula registrada! Deseja montar a prescrição de treino agora?")) navigate({ to: "/treinos", search: { studentId } }); }} />}
    </ModuleWindow>
  );
}

function StudentDialog({ student, onClose, onEnroll, onWorkout }: { student: Partial<Student> | Overview; onClose: () => void; onEnroll: (id: string) => void; onWorkout: (id: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Partial<Student>>(student as Partial<Student>);
  const [tipo, setTipo] = useState<"aluno" | "professor">(isProfessorNotes((student as Partial<Student>).notes) ? "professor" : "aluno");
  const isProfessor = tipo === "professor";
  const set = <K extends keyof Student>(k: K, v: Student[K] | null) => setF((p) => ({ ...p, [k]: v }));
  const isNew = !f.id;

  const checkCatracaPassword = useServerFn(assertCatracaPasswordNotProfessor);
  const save = useMutation({
    mutationFn: async () => {
      // Trava: senha da catraca do aluno nao pode ser igual a de professor.
      if ((f.access_password ?? "").trim()) {
        await checkCatracaPassword({ data: { password: (f.access_password ?? "").trim() } });
      }
      if (!f.name?.trim()) throw new Error(isProfessor ? "Informe o nome do professor." : "Informe o nome do aluno.");
      if (isProfessor && (f.access_password ?? "").replace(/\D/g, "").length < 4) throw new Error("Informe a senha da catraca do professor (mínimo 4 números), na aba Acesso / Catraca.");
      const payload = {
        name: f.name.trim(),
        cpf: f.cpf || null,
        birth_date: f.birth_date || null,
        gender: f.gender || null,
        whatsapp: f.whatsapp || null,
        email: f.email || null,
        address: f.address || null,
        access_password: f.access_password || null,
        card_number: f.card_number || null,
        status: f.status ?? "ativo",
        medical_notes: f.medical_notes || null,
        notes: (() => { const base = (f.notes ?? "").replace(PROFESSOR_MARK, "").trim(); return isProfessor ? (base ? `${PROFESSOR_MARK} ${base}` : PROFESSOR_MARK) : (base || null); })(),
        photo_url: f.photo_url || null,
      };
      if (isNew) {
        const { data, error } = await supabase.from("students").insert(payload).select().single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase.from("students").update(payload).eq("id", f.id!).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: (d) => {
      toast.success(isNew ? `${isProfessor ? "Professor" : "Aluno"} cadastrado — matrícula ${d.matricula}` : "Cadastro atualizado");
      qc.invalidateQueries({ queryKey: ["students-overview"] });
      qc.invalidateQueries({ queryKey: ["students-mini"] });
      setF(d);
      if (!isNew) onClose();
      else if (!isProfessor && confirm("Cadastro confirmado! Deseja fazer a matrícula agora?")) onEnroll(d.id);
    },
    onError: (e) => {
      const m = errMsg(e);
      toast.error(m.includes("access_password") ? "Esta senha de acesso já é usada por outro cadastro." : m.includes("card_number") ? "Este cartão já está cadastrado." : m);
    },
  });



  async function uploadPhoto(file: File) {
    const path = `${crypto.randomUUID()}.${file.name.split(".").pop() ?? "jpg"}`;
    const { error } = await supabase.storage.from("fotos").upload(path, file, { upsert: true });
    if (error) { toast.error(error.message); return; }
    set("photo_url", path);
    toast.success("Foto carregada — clique em Salvar");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[96dvh] w-[96vw] max-w-6xl overflow-auto p-5">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <DialogTitle>{isNew ? (isProfessor ? "Novo professor" : "Novo aluno") : `${isProfessor ? "Professor" : "Aluno"} ${f.matricula} — ${f.name}`}</DialogTitle>
            {!isNew && f.id && <Button type="button" variant="accent" onClick={() => onWorkout(f.id!)}>Prescrever / trocar treino</Button>}
          </div>
        </DialogHeader>
        <Tabs defaultValue="dados">
          <TabsList>
            <TabsTrigger value="dados">Dados pessoais</TabsTrigger>
            <TabsTrigger value="acesso">Acesso / Catraca</TabsTrigger>
            <TabsTrigger value="obs">Observações</TabsTrigger>
            {!isNew && <TabsTrigger value="facial">Facial</TabsTrigger>}
          </TabsList>
          <TabsContent value="dados" className="mt-4">
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="flex flex-col items-center gap-2">
                <StudentPhoto path={f.photo_url} className="h-32 w-28" />
                <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary hover:underline">
                  <Upload className="h-3.5 w-3.5" /> Foto
                  <input type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => e.target.files?.[0] && uploadPhoto(e.target.files[0])} />
                </label>
              </div>
              <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Tipo de cadastro" className="sm:col-span-2">
                  <Select value={tipo} onValueChange={(v) => setTipo(v as "aluno" | "professor")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="aluno">Aluno</SelectItem>
                      <SelectItem value="professor">Professor — acesso ilimitado, sem plano nem vencimento</SelectItem>
                    </SelectContent>
                  </Select>
                  {isProfessor && <p className="mt-1 text-xs text-muted-foreground">Professor novo é cadastrado em Funcionários (uma senha só para sistema e catraca). Este cadastro antigo continua passando ilimitado com a matrícula gerada ou a senha dele.</p>}
                </Field>
                <Field label="Nome completo" className="sm:col-span-2">
                  <Input value={f.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus />
                </Field>
                <Field label="CPF">
                  <Input value={f.cpf ?? ""} onChange={(e) => set("cpf", e.target.value)} />
                </Field>
                <Field label="Data de nascimento">
                  <Input type="date" value={f.birth_date ?? ""} onChange={(e) => set("birth_date", e.target.value)} />
                </Field>
                <Field label="WhatsApp">
                  <Input value={f.whatsapp ?? ""} onChange={(e) => set("whatsapp", e.target.value)} placeholder="(00) 00000-0000" />
                </Field>
                <Field label="E-mail">
                  <Input type="email" value={f.email ?? ""} onChange={(e) => set("email", e.target.value)} />
                </Field>
                <Field label="Sexo">
                  <Select value={f.gender ?? ""} onValueChange={(v) => set("gender", v)}>
                    <SelectTrigger>
                      <SelectValue placeholder="—" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="F">Feminino</SelectItem>
                      <SelectItem value="M">Masculino</SelectItem>
                      <SelectItem value="O">Outro</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Status">
                  <Select value={f.status ?? "ativo"} onValueChange={(v) => set("status", v)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ativo">Ativo</SelectItem>
                      <SelectItem value="inativo">Inativo</SelectItem>
                      <SelectItem value="bloqueado">Bloqueado</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Endereço (rua, número - bairro)" className="sm:col-span-2">
                  <Input value={f.address ?? ""} onChange={(e) => set("address", e.target.value)} />
                </Field>
              </div>
            </div>
          </TabsContent>
          <TabsContent value="acesso" className="mt-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <div className="grid gap-3">
                <Field label="Número de matrícula">
                  <Input value={f.matricula ?? "Gerado automaticamente ao salvar"} disabled />
                </Field>
                {!isNew && <div className="sm:col-span-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                  <p className="text-sm font-semibold">Primeiro acesso ao ALT ALUNO</p>
                  <p className="mt-1 text-xs text-muted-foreground">O aluno informa o código padrão, sua matrícula e cria a própria senha. Não é necessário gerar código individual, informar CPF, data de nascimento ou e-mail.</p>
                  <p className="mt-2 font-mono text-xl font-bold tracking-widest">02226770</p>
                  <p className="mt-1 text-xs text-muted-foreground">O código é fixo e não expira. A senha do aplicativo é pessoal e diferente da senha da catraca.</p>
                </div>}
                <Field label={isProfessor ? "Senha do professor na catraca (obrigatória)" : "Senha da catraca (não é a senha do app)"}>
                  <Input value={f.access_password ?? ""} onChange={(e) => set("access_password", e.target.value.replace(/\D/g, ""))} placeholder="Somente números, ex.: 4321" inputMode="numeric" />
                </Field>
                <Field label="Cartão / biometria (código)">
                  <Input value={f.card_number ?? ""} onChange={(e) => set("card_number", e.target.value)} />
                </Field>
                <p className="text-xs text-muted-foreground">
                  {isProfessor ? "Na catraca o professor usa a matrícula gerada ou a senha dele no teclado de senhas, QR Code ou facial — ilimitado, sem plano nem vencimento." : "Na catraca o aluno pode usar: QR Code da carteirinha, número de matrícula, senha própria, cartão ou digital cadastrada com o número de matrícula."}
                </p>
              </div>
              {f.qr_code && (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-card p-3">
                  <QRCodeSVG value={f.qr_code} size={140} />
                  <span className="font-mono text-xs">{f.qr_code}</span>
                  <Button size="sm" variant="outline" onClick={() => window.print()}>
                    <Printer /> Imprimir
                  </Button>
                </div>
              )}
            </div>
          </TabsContent>
          {!isNew && f.matricula != null && (
            <TabsContent value="facial" className="mt-2 grid gap-2">
              <p className="text-xs text-muted-foreground">Facial deste aluno (matrícula {f.matricula}): abra a câmera, confirme a autorização e capture — tudo nesta tela, sem rolar.</p>
              <FacialAccess enabled onIdentify={() => {}} fixedMatricula={f.matricula} registerOnly />
            </TabsContent>
          )}
          <TabsContent value="obs" className="mt-4 grid gap-3">
            <Field label="Observações médicas">
              <Textarea rows={3} value={f.medical_notes ?? ""} onChange={(e) => set("medical_notes", e.target.value)} />
            </Field>
            <Field label="Observações gerais">
              <Textarea rows={3} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
            </Field>
          </TabsContent>
        </Tabs>
        <DialogFooter className="gap-2">
          {!isNew && (
            <p className="mr-auto max-w-xs text-xs text-muted-foreground">
              Para preservar matrícula, treinos e histórico, altere a situação do aluno para “Inativo” em vez de excluí-lo.
            </p>
          )}
          {!isNew && f.id && <Button variant="outline" onClick={() => onEnroll(f.id!)}>Nova matrícula / Renovar</Button>}
          {!isNew && f.whatsapp && (
            <Button variant="outline" onClick={() => {
              const digits = f.whatsapp!.replace(/\D/g, "");
              const phone = digits.length <= 11 ? `55${digits}` : digits;
              const message = `Olá ${(f.name ?? "").split(" ")[0]}! Seja bem-vindo(a) à Academia ALT FITNESS! Estamos felizes em ter você conosco. Qualquer dúvida, conte com nossa equipe!`;
              window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
            }}>
              <MessageCircle /> Boas-vindas
            </Button>
          )}
          {!isNew && f.email && (
            <Button variant="outline" onClick={() => {
              const subject = "Boas-vindas à Academia ALT FITNESS";
              const body = `Olá ${(f.name ?? "").split(" ")[0]}!\n\nSeja bem-vindo(a) à Academia ALT FITNESS! Estamos felizes em ter você conosco.\n\nConte com nossa equipe!`;
              window.location.href = `mailto:${encodeURIComponent(f.email!)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
            }}>
              <Mail /> E-mail
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button variant="hero" onClick={() => save.mutate()} disabled={save.isPending}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

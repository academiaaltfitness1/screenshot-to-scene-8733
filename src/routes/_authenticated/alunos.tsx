import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { assertCatracaPasswordNotProfessor } from "@/lib/staff.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Plus, Upload, Printer, MessageCircle, Mail, Pencil, Trash2, Ban, RefreshCw, Check, CheckCircle2, ChevronDown, FileText, Dumbbell, MapPin } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase-app";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field, SearchBox, SituationBadge, EmptyRow, grid } from "@/components/app/common";
import { StudentPhoto } from "@/components/app/StudentPhoto";
import { FacialAccess } from "@/components/app/FacialAccess";
import { StudentAssessmentTab } from "@/components/app/StudentAssessmentTab";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { settingsQuery, useStaff } from "@/hooks/use-staff";
import { usePlans } from "@/hooks/use-data";
import { dedupePlans, resolvePlan } from "@/lib/plans";
import { EnrollDialog, type Draft } from "@/components/app/EnrollDialog";
import { fmtDate, fmtDateTime, brl, addMonthsSameDayISO, errMsg } from "@/lib/format";
import { todayISO } from "@/lib/access";
import { PAYMENT_METHODS, recordCash } from "@/lib/cash";
import { isProfessorStaff } from "@/lib/professor";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import {
  composeVoiceAddress, isStudentRegistrationCommand, joinVoiceChunk, nextVoiceStudentField,
  parseVoiceFieldFocus, parseVoiceFieldSegments, parseVoiceFormCommand,
  parseVoiceStudentRegistration, spokenDigits, spokenEmail, voiceDraftFields, voiceValueForField,
  VOICE_FIELD_LABELS, type VoiceAddressPart, type VoiceStudentDraft,
  type VoiceStudentField,
} from "@/lib/voice-agent";
import { clickVoiceButton, handleVoiceOnScreen, voiceScreenMatches } from "@/lib/voice-dom";
import {
  ageFromBirthDate, composeStudentAddress, composeStudentNotes, parseStudentFicha,
  type StudentFichaParts,
} from "@/lib/student-ficha";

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
type Receivable = Tables<"receivables">;
type Enrollment = Tables<"enrollments">;

const EMPTY: Partial<Student> = { name: "", status: "ativo" };
// Professor e cadastrado em Funcionarios (senha unica sistema/catraca).
// Cadastros antigos de professor feitos aqui em Alunos (marcador nas
// observacoes) continuam passando ilimitado, sem plano nem vencimento.
const PROFESSOR_MARK = "[PROFESSOR — acesso ilimitado]";
const isProfessorNotes = (notes?: string | null) => /professor/i.test(notes ?? "");

// Coluna Bairro mostra so o bairro, nunca o endereco inteiro.
// Formatos aceitos: "Rua X, 123 - Bairro, Cidade - UF",
// "Rua X, 123, Bairro, Cidade", "Rua X - Bairro".
const bairroOf = (address?: string | null) => {
  if (!address?.trim()) return "—";
  const clean = address.replace(/\b\d{5}-?\d{3}\b/g, " ").replace(/\s+/g, " ").trim();
  const dash = clean.split(/\s[-–—]\s/).map((x) => x.trim()).filter(Boolean);
  if (dash.length > 1) {
    // Depois do primeiro traco vem o bairro (antes da cidade/UF).
    const after = dash[1].split(",")[0].trim();
    if (after && !/^\d+$/.test(after)) return after;
  }
  const parts = clean.split(",").map((x) => x.trim()).filter(Boolean);
  const isNumber = (x: string) => /^(n[ºo.]?\s*)?\d+[a-z]?$/i.test(x);
  if (parts.length >= 4) return parts[parts.length - 2];
  if (parts.length === 3) return isNumber(parts[1]) ? "—" : parts[1];
  if (parts.length === 2) return isNumber(parts[1]) ? "—" : parts[1];
  return "—";
};

// Cadastro ditado: o agente de voz só preenche; conferir e salvar é do
// administrador. RG e ponto de referência não têm coluna própria: vão nas
// observações gerais / endereço para ele conferir na tela.
function studentFromVoiceDraft(draft: VoiceStudentDraft): Partial<Student> {
  const notes = [
    draft.rg ? `RG: ${draft.rg}` : "",
    draft.reference ? `Ponto de referência: ${draft.reference}` : "",
  ].filter(Boolean).join(" · ");
  return {
    ...EMPTY,
    name: draft.name ?? "",
    cpf: draft.cpf ?? null,
    birth_date: draft.birth_date ?? null,
    gender: draft.gender ?? null,
    whatsapp: draft.whatsapp ?? null,
    email: draft.email ?? null,
    address: draft.address ?? null,
    notes: notes || null,
  };
}

function AlunosPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [editing, setEditing] = useState<Partial<Student> | null>(null);
  const [dialogNonce, setDialogNonce] = useState(0);
  const editingRef = useRef<Partial<Student> | null>(null);
  editingRef.current = editing;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [enrollDraft, setEnrollDraft] = useState<Draft | null>(null);
  const { staff } = useStaff();
  // Professor (nao administrador): nao ve contato pessoal de aluno, nao
  // cadastra/exclui/cancela e nao lanca pagamento nem na recepcao.
  const professor = isProfessorStaff(staff);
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

  // Renovar = renovar o plano que o aluno ja tinha: vem preenchido com
  // plano/modalidade/valor atuais e estende a partir do vencimento atual
  // (mensal +1 mes, anual +12 meses). Aluno sem matricula anterior abre
  // como matricula nova, a partir de hoje.
  async function openEnroll(studentId: string | null) {
    if (professor) { toast.error("Professor não lança matrícula nem pagamento. Fale com a recepção."); return; }
    const fallback = dedupePlans(plans).find((x) => x.active);
    const base: Draft = {
      student_id: studentId,
      plan_id: fallback?.id ?? "",
      modality: fallback && ["Musculação", "Muay Thai"].includes(fallback.modality) ? fallback.modality : "Musculação",
      start_date: todayISO(),
      price: String(fallback?.price ?? ""),
      enrollmentFee: "10",
      createBill: true,
      paidNow: true,
      method: "Dinheiro",
    };
    if (!studentId) {
      setEnrollDraft(base);
      return;
    }
    try {
      const { data: enrollments, error } = await supabase
        .from("enrollments")
        .select("*")
        .eq("student_id", studentId)
        .order("end_date", { ascending: false })
        .limit(10);
      if (error) throw error;
      const current =
        (enrollments ?? []).find((e) => e.status === "ativa") ?? (enrollments ?? [])[0] ?? null;
      if (!current) {
        setEnrollDraft(base);
        return;
      }
      const plan =
        (current.plan_id ? resolvePlan(plans, current.plan_id) : undefined) ??
        dedupePlans(plans).find((p) => p.name === current.plan_name) ??
        fallback;
      // Valor mensal atual: o da ultima mensalidade lancada desta
      // matricula (respeita desconto); sem lancamento, o preco do plano.
      let monthly = plan?.price ?? 0;
      const { data: lastBill } = await supabase
        .from("receivables")
        .select("amount")
        .eq("enrollment_id", current.id)
        .order("due_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastBill?.amount != null) monthly = Number(lastBill.amount);
      const today = todayISO();
      setEnrollDraft({
        ...base,
        plan_id: plan?.id ?? "",
        modality: current.modality || plan?.modality || base.modality,
        // Plano ainda vigente: a renovacao comeca no vencimento atual e
        // estende dali. Plano ja vencido: comeca hoje.
        start_date: current.end_date >= today ? current.end_date : today,
        price: String(monthly),
        // Renovacao do mesmo plano nao cobra taxa de matricula de novo.
        enrollmentFee: "0",
        renewFromEnrollmentId: current.id,
        renewPreviousEnd: current.end_date,
        renewPlanName: current.plan_name,
      });
    } catch (e) {
      toast.error(errMsg(e));
      setEnrollDraft(base);
    }
  }

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("alt-voice-student-draft");
      if (saved && !professor) {
        sessionStorage.removeItem("alt-voice-student-draft");
        setEditing(studentFromVoiceDraft(JSON.parse(saved) as VoiceStudentDraft));
        toast.success("Cadastro preenchido pela voz. Confira tudo e clique em Salvar.");
      }
    } catch { /* sem rascunho */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return classifiedRows.filter((r) => {
      if (statusFilter === "ativos" && (r.status === "inativo" || r.status === "excluido")) return false;
      if (statusFilter === "inativo" && r.status !== "inativo") return false;
      if (!t) return true;
      return (
        r.name?.toLowerCase().includes(t) ||
        String(r.matricula).includes(t) ||
        (!professor && (r.cpf ?? "").includes(t)) ||
        (!professor && (r.whatsapp ?? "").includes(t)) ||
        (r.address ?? "").toLowerCase().includes(t)
      );
    });
  }, [classifiedRows, q, statusFilter, professor]);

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

  // Agente de voz: "faça um cadastro" abre a tela de cadastro NA HORA e a
  // fala seguinte já vai escrevendo nos campos, na frente dele.
  const openVoiceStudentForm = (text: string) => {
    if (professor) return;
    const draft = parseVoiceStudentRegistration(text);
    setDialogNonce((n) => n + 1);
    setEditing(studentFromVoiceDraft(draft));
  };
  useEffect(() => {
    const onOpen = (event: Event) => {
      if (professor) return;
      const text = (event as CustomEvent<{ text?: string }>).detail?.text ?? "";
      // Cadastro novo já aberto: a frase vai direto para os campos dele.
      if (editingRef.current && !editingRef.current.id) {
        window.dispatchEvent(new CustomEvent("alt-voice-student-form", { detail: { type: "dictate", text } }));
        return;
      }
      openVoiceStudentForm(text);
    };
    window.addEventListener("alt-voice-open-student-form", onOpen);
    return () => window.removeEventListener("alt-voice-open-student-form", onOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [professor]);
  // Botão "Cadastrar aluno por voz" da lista: abre o formulário ao tocar e
  // a fala escreve nos campos abertos (interim já mostra escrevendo).
  const voiceFormProps = {
    onStart: () => { if (!editingRef.current) openVoiceStudentForm(""); },
    onInterim: (text: string) => window.dispatchEvent(new CustomEvent("alt-voice-student-form", { detail: { type: "dictate", text, interim: true } })),
    onFinal: (text: string) => window.dispatchEvent(new CustomEvent("alt-voice-student-form", { detail: { type: "dictate", text } })),
  };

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
        professor ? null : (
          <span className="flex items-start gap-1.5">
            <VoiceAgentButton
              label="Cadastrar aluno por voz"
              hint="Cadastro aberto. Fale nome, rua, número, bairro, cidade e WhatsApp — vai escrevendo na tela. Diga “pode salvar” ou “pode cancelar”."
              {...voiceFormProps}
              className="min-h-9 px-3 py-1"
            />
            <Button size="sm" variant="accent" onClick={() => setEditing({ ...EMPTY })}>
              <Plus /> Cadastrar aluno
            </Button>
          </span>
        )
      }
    >
      <div className="flex h-full min-h-0 flex-col md:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto">
          <table className={`${grid.table} table-fixed text-[13px] leading-tight [&_td]:truncate [&_td]:px-2.5 [&_td]:py-1 [&_th]:px-2.5 [&_th]:py-1.5`}>
            <colgroup><col className="w-[76px] sm:w-[92px]" /><col /><col className="hidden w-[17%] lg:table-column" /><col className="hidden w-[152px] md:table-column" /><col className="hidden w-[112px] sm:table-column" /><col className="w-[112px] sm:w-[158px]" /></colgroup>
            <thead className={grid.thead}>
              <tr>
                <th className={grid.th}>Matrícula</th>
                <th className={grid.th}>Nome</th>
                <th className={`${grid.th} hidden lg:table-cell`}>Bairro</th>
                <th className={`${grid.th} hidden md:table-cell`}>WhatsApp</th>
                <th className={`${grid.th} hidden sm:table-cell`}>Vencimento</th>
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
                  <td className={`${grid.td} hidden uppercase lg:table-cell`} title={bairroOf(r.address)}>{bairroOf(r.address)}</td>
                  <td className={`${grid.td} hidden md:table-cell`}>{professor ? "•••" : (r.whatsapp ?? "—")}</td>
                  <td className={`${grid.td} hidden sm:table-cell`}>{fmtDate(r.valid_until)}</td>
                  <td className={`${grid.td} whitespace-nowrap`}>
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
        <aside className="order-first flex max-h-[52dvh] w-full shrink-0 flex-col gap-2 overflow-y-auto border-b border-border bg-card/60 p-3 md:order-none md:max-h-none md:w-[300px] md:overflow-hidden md:border-b-0 md:border-l xl:w-[324px]">
          <p className="hidden text-xs font-bold uppercase tracking-wide text-muted-foreground md:block">Informações</p>
          <div className="hidden flex-col items-center gap-1 md:flex">
            <StudentPhoto path={selected?.photo_url} className="h-28 w-24" />
            <p className="w-full truncate text-center text-sm font-semibold leading-tight">{selected ? `${selected.matricula} — ${selected.name}` : "Nenhum aluno selecionado"}</p>
            {selected && <p className="w-full truncate text-center text-[11px] uppercase text-muted-foreground">{bairroOf(selected.address)}</p>}
          </div>
          <Field label="Procurar aluno">
            <SearchBox value={q} onChange={setQ} placeholder={professor ? "Nome ou matrícula" : "Nome, matrícula, CPF, WhatsApp ou bairro"} />
          </Field>
          <Field label="Listar">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-9 w-full bg-card text-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos os alunos</SelectItem>
                <SelectItem value="ativos">Alunos ativos</SelectItem>
                <SelectItem value="inativo">Alunos inativos</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <div className="hidden rounded-md border border-border bg-background/60 p-2 md:block">
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Informações sobre o cadastro</p>
            <div className="grid grid-cols-4 gap-1 text-center">
              <div className="rounded-md bg-card px-1 py-1.5"><p className="font-mono text-base font-bold leading-none">{cadastroCounts.cadastrados}</p><p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground">Cadastrados</p></div>
              <div className="rounded-md bg-card px-1 py-1.5"><p className="font-mono text-base font-bold leading-none text-emerald-600">{cadastroCounts.ativos}</p><p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground">Ativos</p></div>
              <div className="rounded-md bg-card px-1 py-1.5"><p className="font-mono text-base font-bold leading-none">{cadastroCounts.inativos}</p><p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground">Inativos</p></div>
              <div className="rounded-md bg-card px-1 py-1.5"><p className="font-mono text-base font-bold leading-none">{cadastroCounts.excluidos}</p><p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground">Excluídos</p></div>
            </div>
            <p className="mt-1.5 text-center text-[11px] text-muted-foreground">{filtered.length} aluno(s) na lista</p>
          </div>
          {/* Cadastrar e Cadastrar por voz moram só no cabeçalho, em cima;
              repetir aqui embaixo confundia (foto dele no celular). */}
          <div className="grid grid-cols-2 gap-1.5 [&_button]:h-9 [&_button]:text-[13px]">
            <Button size="sm" variant="outline" disabled={!selected} onClick={() => selected && setEditing(selected as Student)}><Pencil /> Alterar</Button>
            {!professor && <Button size="sm" variant="outline" disabled={!selected || selected.status === "inativo"} onClick={() => selected?.id && confirm(`Excluir ${selected.name} da lista ativa? O cadastro fica inativo e o histórico é preservado.`) && excluir.mutate(selected.id)}><Trash2 /> Excluir</Button>}
            <Button size="sm" variant="outline" onClick={() => navigate({ to: "/painel" })}>Fechar</Button>
            {!professor && activeEnrollment && (
              <Button size="sm" variant="ghost" className="col-span-2" onClick={() => confirm("Cancelar a matrícula ativa deste aluno?") && cancelEnrollment.mutate(activeEnrollment.id)}><Ban className="text-destructive" /> Cancelar matrícula</Button>
            )}
            {!professor && !activeEnrollment && cancelledEnrollment && (
              <Button size="sm" variant="ghost" className="col-span-2" onClick={() => confirm("Reativar a matrícula deste aluno?") && restoreEnrollment.mutate(cancelledEnrollment)}><RefreshCw className="text-emerald-600" /> Reativar matrícula</Button>
            )}
          </div>
          <p className="hidden text-[11px] leading-tight text-muted-foreground md:block">Confira os dados abrindo o cadastro do aluno; a nova matrícula fica lá dentro. Matrículas é só visualização por modalidade.</p>
        </aside>
      </div>
      {editing && <StudentDialog key={`${editing.id ?? "novo"}-${dialogNonce}`} student={editing} onClose={() => setEditing(null)} onEnroll={(id) => { setEditing(null); openEnroll(id); }} onWorkout={(id) => navigate({ to: "/treinos", search: { studentId: id } })} />}
      {enrollDraft && <EnrollDialog draft={enrollDraft} setDraft={setEnrollDraft} plans={plans} onAfterEnroll={(studentId) => { if (confirm("Matrícula registrada! Deseja montar a prescrição de treino agora?")) navigate({ to: "/treinos", search: { studentId } }); }} />}
    </ModuleWindow>
  );
}

function StudentDialog({ student, onClose, onEnroll, onWorkout }: { student: Partial<Student> | Overview; onClose: () => void; onEnroll: (id: string) => void; onWorkout: (id: string) => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState("dados");
  const { staff, can } = useStaff();
  const professor = isProfessorStaff(staff);
  // Professor nunca lanca pagamento, mesmo se o modulo estiver marcado.
  const canFinance = can("receber") && !professor;
  const [f, setF] = useState<Partial<Student>>(student as Partial<Student>);
  // Ficha física de matrícula: RG, endereço, número, bairro, cidade, CEP e
  // ponto de referência aparecem campo a campo, como no papel. Por baixo,
  // RG/referência moram nas observações e o endereço numa coluna só
  // (sem coluna nova: migração via Git não implanta na sincronização).
  const [ficha, setFicha] = useState<StudentFichaParts>(() =>
    parseStudentFicha((student as Partial<Student>).address, (student as Partial<Student>).notes),
  );
  const setFichaField = (k: keyof StudentFichaParts, v: string) =>
    setFicha((prev) => ({ ...prev, [k]: v }));
  // Plano e vencimento da ficha vêm da matrícula ativa (aba Matrícula e
  // Pagamentos continuam sendo onde renova e controla pagamento).
  const { data: fichaEnrollments = [] } = useQuery({
    queryKey: ["student-enrollments-dialog", f.id],
    enabled: !!f.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("enrollments").select("*").eq("student_id", f.id!)
        .order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return data;
    },
  });
  const fichaActive = fichaEnrollments.find((e) => e.status === "ativa") ?? fichaEnrollments[0];
  const fichaValidUntil = fichaActive?.end_date ?? (student as Overview).valid_until ?? null;
  const fichaAge = ageFromBirthDate(f.birth_date);
  // Cadastro de aluno é só aluno: professor novo é em Funcionários
  // ("Novo professor"). Só um cadastro antigo de professor feito aqui
  // continua reconhecido como professor, sem opção de trocar o tipo.
  const isProfessor = isProfessorNotes((student as Partial<Student>).notes);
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
      if (professor) {
        if (isNew) throw new Error("Professor não cadastra aluno. Fale com a recepção.");
        const { data, error } = await supabase.from("students").update({
          medical_notes: f.medical_notes || null,
          notes: composeStudentNotes(f.notes, ficha.rg, ficha.reference),
          photo_url: f.photo_url || null,
        }).eq("id", f.id!).select().single();
        if (error) throw error;
        return data;
      }
      const payload = {
        name: f.name.trim(),
        cpf: f.cpf || null,
        birth_date: f.birth_date || null,
        gender: f.gender || null,
        whatsapp: f.whatsapp || null,
        email: f.email || null,
        address: composeStudentAddress(ficha) || f.address || null,
        access_password: f.access_password || null,
        card_number: f.card_number || null,
        status: f.status ?? "ativo",
        medical_notes: f.medical_notes || null,
        notes: (() => { const base = (composeStudentNotes(f.notes, ficha.rg, ficha.reference) ?? "").replace(PROFESSOR_MARK, "").trim(); return isProfessor ? (base ? `${PROFESSOR_MARK} ${base}` : PROFESSOR_MARK) : (base || null); })(),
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
      window.dispatchEvent(new CustomEvent("alt-voice-student-form-result", { detail: { status: "saved" } }));
      toast.success(isNew ? `${isProfessor ? "Professor" : "Aluno"} cadastrado — matrícula ${d.matricula}` : "Cadastro atualizado");
      qc.invalidateQueries({ queryKey: ["students-overview"] });
      qc.invalidateQueries({ queryKey: ["students-mini"] });
      setF(d);
      if (!isNew) onClose();
      else if (!isProfessor && confirm("Cadastro confirmado! Deseja fazer a matrícula agora?")) onEnroll(d.id);
    },
    onError: (e) => {
      window.dispatchEvent(new CustomEvent("alt-voice-student-form-result", { detail: { status: "error", message: errMsg(e) } }));
      const m = errMsg(e);
      toast.error(m.includes("access_password") ? "Esta senha de acesso já é usada por outro cadastro." : m.includes("card_number") ? "Este cartão já está cadastrado." : m);
    },
  });



  // --- Cadastro ditado na tela aberta -------------------------------------
  // A fala escreve nos campos ao vivo (interim inclusive); "pode salvar",
  // "pode cancelar" e "escreve Jefferson com J" funcionam sem tocar.
  const voicePartsRef = useRef<Pick<VoiceStudentDraft, "street" | "number" | "district" | "city" | "state" | "zip">>({
    street: ficha.street || undefined, number: ficha.number || undefined,
    district: ficha.district || undefined, city: ficha.city || undefined,
    state: ficha.state || undefined, zip: ficha.zip || undefined,
  });
  const [voiceField, setVoiceField] = useState<VoiceStudentField>("name");
  const voiceFieldRef = useRef<VoiceStudentField>("name");
  const voicePartRef = useRef<VoiceAddressPart | undefined>(undefined);
  // true quando ele falou o nome do campo: a fala seguinte entra nele.
  const explicitFieldRef = useRef(false);
  const pendingBirthRef = useRef("");
  // Número ditado em pedaços com pausa (RG/CPF/WhatsApp/CEP): a prévia da
  // fala parcial já entra depois do que está no campo; quando a frase fecha,
  // o pedaço final substitui só a prévia, sem duplicar nem voltar ao começo.
  const interimChunkRef = useRef<{ key: string; chunk: string } | null>(null);
  // Chamou o campo pelo nome ou clicou nele: o próximo pedaço falado é
  // número novo (substitui); os pedaços depois das pausas continuam dele.
  const restartChunkRef = useRef<string | null>(null);
  const lastFinalChunkRef = useRef<{ key: string; chunk: string }>({ key: "", chunk: "" });
  const executedCommandRef = useRef<{ key: string; at: number; interim: boolean }>({ key: "", at: 0, interim: false });
  // Exclusão pedida por voz aguardando "confirma"/"cancela" falado.
  const pendingVoiceConfirmRef = useRef<{ run: () => void; expires: number } | null>(null);

  function armVoiceConfirm(run: () => void) {
    pendingVoiceConfirmRef.current = { run, expires: Date.now() + 30000 };
    voiceStatus("Diga “confirma” para excluir, ou “cancela”.");
  }
  const fRef = useRef(f);
  fRef.current = f;
  const fichaRef = useRef(ficha);
  fichaRef.current = ficha;
  const saveRef = useRef(save);
  saveRef.current = save;

  // Sequência EXATA dos campos como aparecem na ficha da tela: "próximo"
  // anda um campo de cada vez nessa ordem (nome, RG, CPF, nascimento,
  // sexo, WhatsApp, e-mail, rua, número, bairro, cidade, UF, CEP,
  // referência) e falar o nome do campo vai direto nele. Status fica
  // fora da sequência: é ativo/inativo/bloqueado, já nasce ativo.
  const VOICE_PART_LABELS: Record<VoiceAddressPart, string> = {
    street: "Endereço (rua)", number: "Número", district: "Bairro",
    city: "Cidade", state: "UF", zip: "CEP",
  };
  const voiceFieldLabel = (field: VoiceStudentField, part?: VoiceAddressPart) =>
    field === "address" && part ? VOICE_PART_LABELS[part] : VOICE_FIELD_LABELS[field];

  function voiceStatus(message: string) {
    window.dispatchEvent(new CustomEvent("alt-voice-status", { detail: { message } }));
  }

  /** Foco muda NA HORA para o campo falado, com destaque e rolagem até ele. */
  function focusVoiceField(field: VoiceStudentField, part?: VoiceAddressPart, announce = true) {
    voiceFieldRef.current = field;
    voicePartRef.current = part;
    explicitFieldRef.current = true;
    setVoiceField(field);
    setTab(field === "notes" || field === "medical_notes" ? "adicionais" : field === "card_number" ? "acesso" : "dados");
    window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        part
          ? `[data-voice-field="${field}"][data-voice-part="${part}"]`
          : `[data-voice-field="${field}"]`,
      );
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.focus({ preventScroll: true });
      }
    }, 30);
    if (announce) voiceStatus(`Campo ${voiceFieldLabel(field, part)} — pode falar, vai escrevendo aí.`);
  }

  function applyVoiceDraft(draft: VoiceStudentDraft, correction = false) {
    const filled = voiceDraftFields(draft);
    const fieldByDraft: [keyof VoiceStudentDraft, VoiceStudentField][] = [
      ["name", "name"], ["cpf", "cpf"], ["birth_date", "birth_date"],
      ["whatsapp", "whatsapp"], ["email", "email"], ["gender", "gender"],
      ["status", "status"], ["address", "address"], ["reference", "reference"],
      ["rg", "rg"], ["notes", "notes"], ["medical_notes", "medical_notes"],
    ];
    const lastField = [...fieldByDraft].reverse().find(([key]) => draft[key])?.[1];
    if (lastField && lastField !== voiceFieldRef.current) {
      voiceFieldRef.current = lastField;
      setVoiceField(lastField);
    }
    // Parte do endereço que entrou manda na sequência do "próximo":
    // ditou o número, o próximo é o bairro — não volta para a rua.
    const draftPart = (["zip", "state", "city", "district", "number", "street"] as VoiceAddressPart[])
      .find((part) => draft[part]);
    if (draftPart) {
      voiceFieldRef.current = "address";
      voicePartRef.current = draftPart;
      setVoiceField("address");
    } else if (lastField && lastField !== "address") {
      voicePartRef.current = undefined;
    }
    // Mescla a partir do estado ATUAL (refs), fora de qualquer atualizador:
    // antes o setFicha rodava dentro do atualizador do setF e uma cópia
    // velha da ficha podia apagar o campo já ditado ao trocar de campo
    // (ditou o RG em pedaços, falou "CPF" e o RG sumiu). Aplicar um campo
    // NUNCA limpa outro: o que já foi escrito fica salvo na tela.
    const prev = fRef.current;
    const prevFicha = fichaRef.current;
    const next: Partial<Student> = { ...prev };
    if (draft.name) {
      // Correção de um nome só ("escreve Jefferson com J") troca o primeiro
      // nome e mantém o sobrenome que já estava na tela.
      const current = (prev.name ?? "").trim().split(/\s+/).filter(Boolean);
      next.name = correction && draft.name.trim().split(/\s+/).length === 1 && current.length > 1
        ? [draft.name.trim(), ...current.slice(1)].join(" ")
        : draft.name;
    }
    if (draft.cpf) next.cpf = draft.cpf;
    if (draft.whatsapp) next.whatsapp = draft.whatsapp;
    if (draft.email) next.email = draft.email;
    if (draft.birth_date) next.birth_date = draft.birth_date;
    if (draft.gender) next.gender = draft.gender;
    if (draft.status) next.status = draft.status;
    if (draft.notes) next.notes = draft.notes;
    if (draft.medical_notes) next.medical_notes = draft.medical_notes;
    const parts = voicePartsRef.current;
    if (draft.street) parts.street = draft.street;
    if (draft.number) parts.number = draft.number;
    if (draft.district) parts.district = draft.district;
    if (draft.city) parts.city = draft.city;
    if (draft.state) parts.state = draft.state;
    if (draft.zip) parts.zip = draft.zip;
    const address = composeVoiceAddress(parts);
    if (address) next.address = address;
    else if (draft.address) next.address = draft.address;
    // Campos da ficha visíveis na tela acompanham a fala na hora, sem
    // apagar os que já estavam preenchidos.
    const fromAddress = !address && draft.address
      ? parseStudentFicha(draft.address, null)
      : null;
    // Só valor de verdade entra: parte vazia vinda da leitura do endereço
    // nunca apaga campo já preenchido/ditado ao trocar de campo.
    const nextFicha: StudentFichaParts = {
      ...prevFicha,
      rg: draft.rg || prevFicha.rg,
      reference: draft.reference || prevFicha.reference,
      street: draft.street || fromAddress?.street || prevFicha.street,
      number: draft.number || fromAddress?.number || prevFicha.number,
      district: draft.district || fromAddress?.district || prevFicha.district,
      city: draft.city || fromAddress?.city || prevFicha.city,
      state: draft.state || fromAddress?.state || prevFicha.state,
      zip: draft.zip || fromAddress?.zip || prevFicha.zip,
    };
    if (draft.rg || draft.reference) {
      let notes = (next.notes ?? prev.notes ?? "")
        .replace(/RG: [^·]+/g, "")
        .replace(/Ponto de referência: [^·]+/g, "")
        .replace(/\s*·\s*/g, " · ")
        .replace(/^\s*·\s*|\s*·\s*$/g, "")
        .trim();
      // RG e referência já ditados continuam nas observações mesmo quando
      // só um dos dois entra agora.
      const extra = [
        nextFicha.rg ? `RG: ${nextFicha.rg}` : "",
        nextFicha.reference ? `Ponto de referência: ${nextFicha.reference}` : "",
      ].filter(Boolean).join(" · ");
      notes = [notes, extra].filter(Boolean).join(" · ");
      next.notes = notes || null;
    }
    // Refs atualizadas na hora: o próximo pedaço/campo falado já enxerga
    // o que acabou de entrar, sem esperar a tela redesenhar.
    fRef.current = next;
    fichaRef.current = nextFicha;
    setF(next);
    setFicha(nextFicha);
    return filled;
  }

  // Endereço ditado lendo a ficha: fechou a frase do bairro, o campo
  // atual já vira Cidade (depois UF, CEP, referência). Sem isso, ele
  // falava a cidade sem repetir o rótulo e ela caía dentro do bairro,
  // perdendo a sequência. Só na frase final (a parcial repetida não
  // avança duas vezes) e só nas partes de texto: CEP continua no CEP
  // para os pedaços pausados juntarem, e falar o nome de qualquer
  // campo continua indo direto nele.
  const effectiveAddressPart = (draft: VoiceStudentDraft): VoiceAddressPart | undefined =>
    (["zip", "state", "city", "district", "number", "street"] as VoiceAddressPart[])
      .find((part) => draft[part]);

  function advanceVoiceAddress(part?: VoiceAddressPart) {
    if (!part || part === "zip") return;
    const next = nextVoiceStudentField({ field: "address", part }, 1);
    focusVoiceField(next.field, next.part, false);
    voiceStatus(
      `${voiceFieldLabel("address", part)} escrito. Campo ${voiceFieldLabel(next.field, next.part)} — pode falar.`,
    );
  }

  function clearVoiceField(field: VoiceStudentField, part?: VoiceAddressPart) {
    // Apaga SÓ o campo falado ("apaga o e-mail" não toca em mais nada;
    // "apaga o número" não apaga o endereço inteiro), já nas refs, para
    // o pedaço seguinte não enxergar valor velho e ressuscitar prefixo.
    const key = field === "address" && part === "zip" ? "zip" : field;
    restartChunkRef.current = key;
    interimChunkRef.current = null;
    lastFinalChunkRef.current = { key: "", chunk: "" };
    const nextFicha: StudentFichaParts = { ...fichaRef.current };
    if (field === "address") {
      if (part) {
        delete voicePartsRef.current[part];
        nextFicha[part] = "";
      } else {
        voicePartsRef.current = {};
        nextFicha.street = ""; nextFicha.number = ""; nextFicha.district = "";
        nextFicha.city = ""; nextFicha.state = ""; nextFicha.zip = "";
      }
    }
    if (field === "rg") nextFicha.rg = "";
    if (field === "reference") nextFicha.reference = "";
    if (field === "birth_date") pendingBirthRef.current = "";
    const next: Partial<Student> = { ...fRef.current };
    if (field === "name") next.name = "";
    else if (field === "cpf") next.cpf = null;
    else if (field === "birth_date") next.birth_date = null;
    else if (field === "whatsapp") next.whatsapp = null;
    else if (field === "email") next.email = null;
    else if (field === "gender") next.gender = null;
    else if (field === "status") next.status = "ativo";
    else if (field === "address") {
      const address = composeVoiceAddress(voicePartsRef.current);
      next.address = address || null;
    }
    else if (field === "notes") next.notes = null;
    else if (field === "medical_notes") next.medical_notes = null;
    else if (field === "card_number") next.card_number = null;
    else if (field === "rg" || field === "reference") {
      next.notes = (next.notes ?? "")
        .replace(field === "rg" ? /RG: [^·]+/g : /Ponto de referência: [^·]+/g, "")
        .replace(/\s*·\s*/g, " · ").replace(/^\s*·\s*|\s*·\s*$/g, "").trim() || null;
    }
    fRef.current = next;
    fichaRef.current = nextFicha;
    setF(next);
    setFicha(nextFicha);
    voiceStatus(`Apaguei o campo ${voiceFieldLabel(field, part)}. Pode falar de novo.`);
  }

  /** RG/CPF/WhatsApp/CEP ditados em pedaços com pausa: cada pedaço novo
   *  entra DEPOIS do que já está no campo, dando sequência no número
   *  inteiro ("quarenta e um" + pausa + "cento e quarenta e nove" + pausa
   *  + "setecentos e vinte e sete" = 41149727). Devolve false quando a
   *  fala não é número ou o campo não é numérico. */
  function applyVoiceNumberChunk(
    field: VoiceStudentField,
    part: VoiceAddressPart | undefined,
    text: string,
    interim: boolean,
  ): boolean {
    const isZip = field === "address" && part === "zip";
    if (field !== "rg" && field !== "cpf" && field !== "whatsapp" && !isZip) return false;
    const chunk = spokenDigits(text);
    if (!chunk) return false;
    const max = field === "rg" ? 14 : isZip ? 8 : 11;
    const key = isZip ? "zip" : field;
    const current = String(
      field === "rg" ? fichaRef.current.rg ?? ""
      : field === "cpf" ? fRef.current.cpf ?? ""
      : field === "whatsapp" ? fRef.current.whatsapp ?? ""
      : voicePartsRef.current.zip ?? fichaRef.current.zip ?? "",
    ).replace(/[^0-9Xx]/g, "").toUpperCase();
    // Pedaço depois da pausa continua o número; chamar o campo de novo
    // ou clicar nele NÃO recomeça (era o que apagava o prefixo). Só
    // "apaga o campo" ou campo já completo começa número novo.
    const preview = interimChunkRef.current?.key === key ? interimChunkRef.current.chunk : "";
    const restart = restartChunkRef.current === key || current.length >= max;
    const joinedRaw = joinVoiceChunk(
      current, chunk, preview, restart, interim,
      lastFinalChunkRef.current.key === key ? lastFinalChunkRef.current.chunk : "",
    );
    if (restartChunkRef.current === key && !interim) restartChunkRef.current = null;
    const joined = joinedRaw.value.slice(0, max);
    const draft = voiceValueForField(field, joined, part);
    if (!Object.keys(draft).length) return false;
    applyVoiceDraft(draft);
    interimChunkRef.current = interim ? { key, chunk: joinedRaw.preview } : null;
    if (!interim) lastFinalChunkRef.current = { key, chunk };
    if (!interim) {
      voiceStatus(`${isZip ? "CEP" : VOICE_FIELD_LABELS[field]}: ${joined}. Continue falando ou chame o próximo campo.`);
    }
    return true;
  }

  /** E-mail ditado em pedaços com pausa ("guitar" + pausa + "underline
   *  vinte e dois" + pausa + "arroba hotmail ponto com"): cada pedaço
   *  continua depois do que já está no campo, com símbolo falado virando
   *  símbolo. Chamou "e-mail" pelo nome, o primeiro pedaço é e-mail novo. */
  function applyVoiceEmailChunk(text: string, interim: boolean): boolean {
    const chunk = spokenEmail(text);
    if (!chunk) return false;
    const current = String(fRef.current.email ?? "");
    const preview = interimChunkRef.current?.key === "email" ? interimChunkRef.current.chunk : "";
    const restart = restartChunkRef.current === "email";
    const joinedRaw = joinVoiceChunk(
      current, chunk, preview, restart, interim,
      lastFinalChunkRef.current.key === "email" ? lastFinalChunkRef.current.chunk : "",
    );
    if (restart && !interim) restartChunkRef.current = null;
    const joined = joinedRaw.value;
    applyVoiceDraft({ email: joined });
    interimChunkRef.current = interim ? { key: "email", chunk: joinedRaw.preview } : null;
    if (!interim) lastFinalChunkRef.current = { key: "email", chunk };
    if (!interim) voiceStatus(`E-mail: ${joined}. Continue falando ou chame o próximo campo.`);
    return true;
  }

  function handleVoicePhrase(text: string, interim = false) {
    if (professor) return;
    const pendingConfirm = pendingVoiceConfirmRef.current;
    if (pendingConfirm && !interim) {
      const said = text.trim().toLowerCase();
      if (/^(confirma|confirmar|pode|sim)$/.test(said) && Date.now() < pendingConfirm.expires) {
        pendingVoiceConfirmRef.current = null;
        pendingConfirm.run();
        voiceStatus("Excluído. Confira na tela.");
        return;
      }
      if (/^(cancela|cancelar)$/.test(said)) {
        pendingVoiceConfirmRef.current = null;
        voiceStatus("Exclusão cancelada.");
        return;
      }
      if (Date.now() >= pendingConfirm.expires) pendingVoiceConfirmRef.current = null;
    }
    // O comando que abriu a tela não é dado do aluno.
    if (isStudentRegistrationCommand(text) && !parseVoiceFieldFocus(text)) return;
    const command = parseVoiceFormCommand(text);

    // Comandos executam NA HORA, já na fala parcial, uma vez só por fala
    // (a frase final igual, logo depois, não repete a ação).
    const instantKinds = ["salvar", "cancelar", "fechar", "apagar-atual", "voltar-inicio", "voltar", "proximo-campo", "campo-anterior", "clicar-botao", "apagar-campo", "excluir"];
    if (command && instantKinds.includes(command.kind)) {
      // Uma fala só executa uma vez: executou na parcial, a frase final
      // igual logo depois é a MESMA fala e não repete — era isso que fazia
      // o "próximo" pular dois campos (a chave antiga incluía o campo
      // atual, que já tinha mudado quando a frase final chegava). Fala
      // nova, mesmo repetindo "próximo" em seguida, avança de novo.
      const key = `${command.kind}:${command.kind === "clicar-botao" ? command.label : command.kind === "apagar-campo" ? `${command.field}:${command.part ?? ""}` : ""}`;
      const now = Date.now();
      const prevCommand = executedCommandRef.current;
      if (prevCommand.key === key && now - prevCommand.at < 4000) {
        if (interim && prevCommand.interim) return;
        if (!interim && prevCommand.interim) {
          executedCommandRef.current = { key, at: now, interim: false };
          return;
        }
      }
      executedCommandRef.current = { key, at: now, interim };

      if (command.kind === "salvar") {
        if (!fRef.current.name?.trim()) {
          toast.error("Ainda falta o nome do aluno. Fale “nome do aluno” e o nome, depois diga “salva”.");
          voiceStatus("Falta o nome do aluno. Fale “nome do aluno” e o nome.");
          focusVoiceField("name");
          return;
        }
        toast.success("Salvando o cadastro…");
        voiceStatus("Salvando o cadastro…");
        saveRef.current.mutate();
        return;
      }
      if (command.kind === "cancelar" || command.kind === "fechar") {
        window.dispatchEvent(new CustomEvent("alt-voice-student-form-result", { detail: { status: "cancelled" } }));
        onClose();
        return;
      }
      if (command.kind === "voltar-inicio") {
        window.dispatchEvent(new CustomEvent("alt-voice-student-form-result", { detail: { status: "home" } }));
        onClose();
        navigate({ to: "/painel" });
        return;
      }
      if (command.kind === "voltar") {
        // "Volta" é o par do "próximo": campo anterior, sem fechar nem
        // perder o que já foi ditado. Fechar é "cancela"/"fecha".
        const prev = nextVoiceStudentField(
          { field: voiceFieldRef.current, part: voicePartRef.current }, -1,
        );
        focusVoiceField(prev.field, prev.part);
        return;
      }
      if (command.kind === "apagar-atual") {
        clearVoiceField(voiceFieldRef.current);
        focusVoiceField(voiceFieldRef.current, voicePartRef.current, false);
        return;
      }
      if (command.kind === "apagar-campo") {
        clearVoiceField(command.field, command.part);
        focusVoiceField(command.field, command.part, false);
        return;
      }
      if (command.kind === "proximo-campo" || command.kind === "campo-anterior") {
        const next = nextVoiceStudentField(
          { field: voiceFieldRef.current, part: voicePartRef.current },
          command.kind === "proximo-campo" ? 1 : -1,
        );
        focusVoiceField(next.field, next.part);
        return;
      }
      if (command.kind === "excluir") {
        // Botão Excluir que está na tela (mensalidade, aluno): a própria
        // tela pede a confirmação, e "confirma" por voz confirma nela.
        void handleVoiceOnScreen(text).then((result) => {
          voiceStatus(result.status ?? "Não achei o botão Excluir nesta tela.");
          if (result.confirm) armVoiceConfirm(result.confirm.run);
        });
        return;
      }
      if (command.kind === "clicar-botao") {
        const clicked = clickVoiceButton(command.label);
        voiceStatus(clicked ? `Cliquei em “${clicked}”.` : `Não achei o botão “${command.label}” nesta tela.`);
        if (!clicked) toast.error(`Não achei o botão “${command.label}” nesta tela.`);
        return;
      }
    }
    if (command?.kind === "corrigir" && !interim) {
      const filled = applyVoiceDraft(command.draft, true);
      toast.success(`Corrigido: ${filled.join(", ") || "campo"}. Confira na tela.`);
      voiceStatus(`Corrigido: ${filled.join(", ") || "campo"}. Confira na tela.`);
      return;
    }

    // Troca de campo no meio da fala ("...WhatsApp onze..., e-mail
    // theo@..., data de nascimento dezoito..."): cada pedaço entra no
    // campo dele, na ordem, sem misturar com o anterior. O texto antes
    // do primeiro rótulo é o resto do valor do campo em que ele estava.
    const segments = parseVoiceFieldSegments(text);
    if (segments.length) {
      const prefix = segments[0].prefix;
      if (prefix && !/^(agora|entao|e|ai)$/i.test(prefix)) {
        const current = voiceFieldRef.current;
        // Resto do número que ele vinha ditando: continua a sequência.
        if (!(current === "email" && applyVoiceEmailChunk(prefix, interim)) &&
            !applyVoiceNumberChunk(current, voicePartRef.current, prefix, interim)) {
          const prefixDraft = voiceValueForField(current, prefix, voicePartRef.current);
          if (Object.keys(prefixDraft).length) applyVoiceDraft(prefixDraft);
        }
      }
      for (const segment of segments) {
        focusVoiceField(segment.field, segment.part, false);
        if (segment.value) {
          if (segment.field === "email" && applyVoiceEmailChunk(segment.value, interim)) continue;
          if (applyVoiceNumberChunk(segment.field, segment.part, segment.value, interim)) continue;
          const draft = voiceValueForField(segment.field, segment.value, segment.part);
          if (Object.keys(draft).length) applyVoiceDraft(draft);
          else if (segment.field === "birth_date" && !interim) {
            pendingBirthRef.current = segment.value;
          }
        }
      }
      const last = segments[segments.length - 1];
      // Depois da troca de campo, pausa e pedaço novo continuam a sequência.
      restartChunkRef.current = null;
      interimChunkRef.current = null;
      if (!interim && last.field === "address" && last.value) {
        // Bairro fechado já cai na Cidade; cidade fechada cai na UF.
        advanceVoiceAddress(
          effectiveAddressPart(voiceValueForField(last.field, last.value, last.part)) ?? last.part,
        );
      } else if (!interim) {
        voiceStatus(`${voiceFieldLabel(last.field, last.part)}${last.value ? " escrito" : ""}. Fale o próximo campo, ou diga “salva”.`);
      }
      return;
    }

    // Falou o nome do campo: foco muda na hora e o resto da frase já entra.
    const focus = parseVoiceFieldFocus(text);
    if (focus) {
      if (focus.field === "password") {
        voiceStatus("Senha nunca por voz. Digite a senha no campo, sem falar.");
        toast.error("Senha nunca por voz.");
        return;
      }
      focusVoiceField(focus.field, focus.part, !focus.value);
      // Chamar o campo de novo no meio do ditado não recomeça o pedaço:
      // "underline..." depois de soletrar continua do prefixo escrito.
      interimChunkRef.current = null;
      if (!focus.value) return;
      // Frase com vários campos ("nome Theo, CPF ...") usa o parser completo;
      // um campo só entra direto nele.
      if (focus.field === "email" && applyVoiceEmailChunk(focus.value, interim)) {
        if (!interim) voiceStatus("E-mail escrito. Continue falando ou chame o próximo campo.");
        return;
      }
      if (applyVoiceNumberChunk(focus.field, focus.part, focus.value, interim)) return;
      const full = parseVoiceStudentRegistration(text);
      const draft = Object.keys(full).length > 1 ? full : voiceValueForField(focus.field, focus.value, focus.part);
      if (focus.field === "card_number") {
        setF((prev) => ({ ...prev, card_number: focus.value.replace(/\s+/g, "") }));
      } else if (Object.keys(draft).length) {
        applyVoiceDraft(draft);
      }
      if (!interim && focus.field === "address" && Object.keys(draft).length) {
        advanceVoiceAddress(effectiveAddressPart(draft) ?? focus.part);
      } else if (!interim) {
        voiceStatus(`${voiceFieldLabel(focus.field, focus.part)} escrito. Continue falando ou chame o próximo campo.`);
        if (focus.field === "name") explicitFieldRef.current = false;
      }
      return;
    }

    // Frase com rótulos no meio ("Theo Gomes, CPF 123..."): escreve tudo.
    const draft = parseVoiceStudentRegistration(text);
    if (Object.keys(draft).length) {
      applyVoiceDraft(draft);
      return;
    }

    // O que ele está vendo manda: aba ("matrícula", "pagamentos"), botão
    // ("lançar", "alterar", "renovar") e campo fora do cadastro
    // ("modalidade", "plano", "valor") obedecem pelo nome falado.
    if (!interim && voiceScreenMatches(text, { skipStudentFields: true })) {
      void handleVoiceOnScreen(text, { skipStudentFields: true, allowFocusedValue: false }).then((result) => {
        if (result.handled) {
          voiceStatus(result.status ?? "Feito. Confira na tela.");
          if (result.confirm) armVoiceConfirm(result.confirm.run);
        }
      });
      return;
    }

    // Sem rótulo: entra no campo atual (ele falou o campo antes e agora
    // está falando o valor). Nome só recebe se estiver vazio ou se ele
    // acabou de chamar o campo nome, para comando desconhecido não apagar.
    const field = voiceFieldRef.current;
    const currentName = (fRef.current.name ?? "").trim().toLowerCase();
    const spoken = text.trim().toLowerCase();
    if (field === "name" && !explicitFieldRef.current && currentName &&
        !spoken.startsWith(currentName) && !currentName.startsWith(spoken)) {
      voiceStatus(`Não entendi “${text}”. Fale o nome do campo, ex.: “CPF”, ou diga “salva”.`);
      return;
    }
    if (field === "birth_date") {
      // Data em pedaços: "dezoito de dezembro" + "de dois mil e seis".
      const combined = `${pendingBirthRef.current} ${text}`.trim();
      const birthDraft = voiceValueForField("birth_date", combined);
      if (birthDraft.birth_date) {
        pendingBirthRef.current = "";
        applyVoiceDraft(birthDraft);
        if (!interim) voiceStatus("Data de nascimento escrita. Fale o próximo campo, ou diga “salva”.");
      } else if (!interim) {
        pendingBirthRef.current = combined;
        voiceStatus(`Ouvi “${combined}” — continue a data: dia, mês e ano.`);
      }
      return;
    }
    if (field === "card_number") {
      setF((prev) => ({ ...prev, card_number: text.replace(/\s+/g, "") }));
      return;
    }
    // Número ditado em pedaços com pausa (RG/CPF/WhatsApp/CEP): cada
    // pedaço continua a sequência do que já está no campo.
    if (applyVoiceNumberChunk(field, voicePartRef.current, text, interim)) return;
    // E-mail ditado em pedaços com pausa continua do que já entrou.
    if (field === "email" && applyVoiceEmailChunk(text, interim)) return;
    const valueDraft = voiceValueForField(field, text, voicePartRef.current);
    if (Object.keys(valueDraft).length) {
      const partBefore = voicePartRef.current;
      applyVoiceDraft(valueDraft);
      if (!interim && field === "address") {
        advanceVoiceAddress(effectiveAddressPart(valueDraft) ?? partBefore);
      } else if (!interim) {
        voiceStatus(`${voiceFieldLabel(field, voicePartRef.current)} escrito. Fale o próximo campo, ou diga “salva”.`);
        if (field === "name") explicitFieldRef.current = false;
      }
    } else if (!interim) {
      voiceStatus(`Não entendi “${text}” para o campo ${voiceFieldLabel(field, voicePartRef.current)}. Fale de novo ou chame outro campo.`);
    }
  }
  const handleVoicePhraseRef = useRef(handleVoicePhrase);
  handleVoicePhraseRef.current = handleVoicePhrase;

  useEffect(() => {
    const onVoice = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; text?: string; interim?: boolean }>).detail;
      if (detail?.type === "dictate" && detail.text) handleVoicePhraseRef.current(detail.text, !!detail.interim);
    };
    window.addEventListener("alt-voice-student-form", onVoice);
    return () => window.removeEventListener("alt-voice-student-form", onVoice);
  }, []);

  // Cadastro aberto manda na voz: a barrinha geral passa a falar com este
  // formulário (modo cadastro), sem o caminho genérico escrever por cima
  // nos campos ao mesmo tempo. Fechou, a barrinha volta ao modo geral.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("alt-voice-student-form-open"));
    return () => {
      window.dispatchEvent(new CustomEvent("alt-voice-student-form-closed"));
    };
  }, []);

  async function uploadPhoto(file: File) {
    const path = `${crypto.randomUUID()}.${file.name.split(".").pop() ?? "jpg"}`;
    const { error } = await supabase.storage.from("fotos").upload(path, file, { upsert: true });
    if (error) { toast.error(error.message); return; }
    set("photo_url", path);
    toast.success("Foto carregada — clique em Salvar");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        onFocusCapture={(e) => {
          // Clicou/tocou num campo: ele vira o campo atual do agente, e a
          // fala seguinte entra nele. A troca sozinha pelo nome falado
          // continua valendo — as duas opções juntas.
          const el = (e.target as HTMLElement).closest?.("[data-voice-field]") as HTMLElement | null;
          const field = el?.getAttribute("data-voice-field") as VoiceStudentField | null;
          const part = (el?.getAttribute("data-voice-part") || undefined) as VoiceAddressPart | undefined;
          if (field && (field !== voiceFieldRef.current || part !== voicePartRef.current)) {
            voiceFieldRef.current = field;
            voicePartRef.current = part;
            explicitFieldRef.current = true;
            interimChunkRef.current = null;
            setVoiceField(field);
          }
        }}
        className="h-[100dvh] max-h-[100dvh] w-[100dvw] max-w-none overflow-auto rounded-none p-3 pb-28 sm:h-auto sm:pb-5 sm:max-h-[96dvh] sm:w-[96vw] sm:max-w-6xl sm:rounded-lg sm:p-5">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <DialogTitle>{isNew ? "Novo aluno" : `${isProfessor ? "Professor" : "Aluno"} ${f.matricula} — ${f.name}`}</DialogTitle>
            {!isNew && f.id && <Button type="button" variant="accent" onClick={() => onWorkout(f.id!)}>Prescrever / trocar treino</Button>}
          </div>
        </DialogHeader>
        {isNew && !professor && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#facc15]/60 bg-[#facc15]/10 p-2">
            <VoiceAgentButton
              label="Preencher por voz"
              hint="Ouvindo… fale o nome do campo e o valor: “nome do aluno…”, “CPF…”, “data de nascimento…”, “telefone…”. O foco muda na hora e vai escrevendo; diga “apague”, “salva” ou “cancela”."
              onInterim={(text) => handleVoicePhrase(text, true)}
              onFinal={(text) => handleVoicePhrase(text)}
              className="min-h-9 px-3 py-1"
            />
            <p className="text-xs text-muted-foreground">
              Fale o nome do campo e o valor, campo a campo: o foco muda na hora e escreve na tela. “Apague” limpa o campo, “salva” salva, “cancela” fecha, “volta na tela inicial” volta. Senha nunca por voz.
            </p>
          </div>
        )}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex h-auto w-full justify-start gap-1 overflow-x-auto p-1 [&>button]:shrink-0 [&>button]:px-2.5 [&>button]:text-[13px]">
            <TabsTrigger value="dados">Dados pessoais</TabsTrigger>
            {!isNew && canFinance && <TabsTrigger value="pagamentos">Pagamentos</TabsTrigger>}
            {!isNew && !professor && <TabsTrigger value="matricula">Matrícula</TabsTrigger>}
            {!isNew && <TabsTrigger value="horario">Horário</TabsTrigger>}
            {!isNew && <TabsTrigger value="frequencia">Frequência</TabsTrigger>}
            {!isNew && <TabsTrigger value="avaliacao">Avaliação</TabsTrigger>}
            {!isNew && !professor && <TabsTrigger value="contato">Contato</TabsTrigger>}
            <TabsTrigger value="adicionais">Adicionais</TabsTrigger>
            <TabsTrigger value="acesso">Acesso / Catraca</TabsTrigger>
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
              <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-4">
                {/* Ficha física de matrícula, campo a campo como no papel:
                    data, vencimento, nº matrícula e plano vêm do cadastro
                    e da matrícula ativa; o resto ele preenche aqui. */}
                <Field label="Data">
                  <Input value={f.created_at ? fmtDate(f.created_at) : fmtDate(todayISO())} disabled />
                </Field>
                <Field label="Vencimento">
                  <Input value={fichaValidUntil ? fmtDate(fichaValidUntil) : "Sem matrícula"} disabled />
                </Field>
                <Field label="Nº matrícula">
                  <Input value={f.matricula ?? "Gerado ao salvar"} disabled />
                </Field>
                <Field label="Plano">
                  <Input value={fichaActive ? `${fichaActive.modality} · ${fichaActive.plan_name}` : "Sem matrícula"} disabled title={fichaActive ? `${fichaActive.modality} · ${fichaActive.plan_name}` : undefined} />
                </Field>
                <Field label="Nome completo" className="sm:col-span-4">
                  <Input data-voice-field="name" value={f.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus disabled={professor} className={voiceField === "name" ? "ring-2 ring-[#facc15]" : undefined} />
                </Field>
                {!professor && (<Field label="RG" className="sm:col-span-2">
                  <Input data-voice-field="rg" value={ficha.rg} onChange={(e) => setFichaField("rg", e.target.value)} className={voiceField === "rg" ? "ring-2 ring-[#facc15]" : undefined} />
                </Field>)}
                {!professor && (<Field label="CPF" className="sm:col-span-2">
                  <Input data-voice-field="cpf" value={f.cpf ?? ""} onChange={(e) => set("cpf", e.target.value)} className={voiceField === "cpf" ? "ring-2 ring-[#facc15]" : undefined} />
                </Field>)}
                <Field label="Data de nascimento" className="sm:col-span-2">
                  <Input data-voice-field="birth_date" type="date" value={f.birth_date ?? ""} onChange={(e) => set("birth_date", e.target.value)} className={voiceField === "birth_date" ? "ring-2 ring-[#facc15]" : undefined} />
                </Field>
                <Field label="Idade">
                  <Input value={fichaAge != null ? `${fichaAge} anos` : "—"} disabled />
                </Field>
                <Field label="Sexo">
                  <Select value={f.gender ?? ""} onValueChange={(v) => set("gender", v)}>
                    <SelectTrigger data-voice-field="gender" className={voiceField === "gender" ? "ring-2 ring-[#facc15]" : undefined}>
                      <SelectValue placeholder="—" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="F">Feminino</SelectItem>
                      <SelectItem value="M">Masculino</SelectItem>
                      <SelectItem value="O">Outro</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {!professor && (<Field label="WhatsApp" className="sm:col-span-2">
                  <Input data-voice-field="whatsapp" value={f.whatsapp ?? ""} onChange={(e) => set("whatsapp", e.target.value)} placeholder="(00) 00000-0000" className={voiceField === "whatsapp" ? "ring-2 ring-[#facc15]" : undefined} />
                </Field>)}
                {!professor && (<Field label="E-mail" className="sm:col-span-2">
                  <Input data-voice-field="email" type="email" value={f.email ?? ""} onChange={(e) => set("email", e.target.value)} className={voiceField === "email" ? "ring-2 ring-[#facc15]" : undefined} />
                </Field>)}
                {!professor && (<>
                  <Field label="Endereço" className="sm:col-span-3">
                    <Input data-voice-field="address" data-voice-part="street" value={ficha.street} onChange={(e) => setFichaField("street", e.target.value)} placeholder="Rua, avenida…" className={voiceField === "address" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                  <Field label="Número">
                    <Input data-voice-field="address" data-voice-part="number" value={ficha.number} onChange={(e) => setFichaField("number", e.target.value)} className={voiceField === "address" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                  <Field label="Bairro" className="sm:col-span-2">
                    <Input data-voice-field="address" data-voice-part="district" value={ficha.district} onChange={(e) => setFichaField("district", e.target.value)} className={voiceField === "address" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                  <Field label="Cidade">
                    <Input data-voice-field="address" data-voice-part="city" value={ficha.city} onChange={(e) => setFichaField("city", e.target.value)} className={voiceField === "address" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                  <Field label="UF">
                    <Input data-voice-field="address" data-voice-part="state" value={ficha.state} onChange={(e) => setFichaField("state", e.target.value.toUpperCase().slice(0, 2))} maxLength={2} className={voiceField === "address" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                  <Field label="CEP" className="sm:col-span-2">
                    <Input data-voice-field="address" data-voice-part="zip" value={ficha.zip} onChange={(e) => setFichaField("zip", e.target.value)} placeholder="00000-000" inputMode="numeric" className={voiceField === "address" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                  <Field label="Ponto de referência" className="sm:col-span-2">
                    <Input data-voice-field="reference" value={ficha.reference} onChange={(e) => setFichaField("reference", e.target.value)} className={voiceField === "reference" ? "ring-2 ring-[#facc15]" : undefined} />
                  </Field>
                </>)}
                <Field label="Status (ativo, inativo ou bloqueado)" className="sm:col-span-2">
                  <Select value={f.status ?? "ativo"} onValueChange={(v) => set("status", v)} disabled={professor}>
                    <SelectTrigger data-voice-field="status" className={voiceField === "status" ? "ring-2 ring-[#facc15]" : undefined}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ativo">Ativo</SelectItem>
                      <SelectItem value="inativo">Inativo</SelectItem>
                      <SelectItem value="bloqueado">Bloqueado</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {!isNew && !professor && (
                  <p className="self-end pb-1 text-[11px] leading-tight text-muted-foreground sm:col-span-2">
                    Controle de pagamento na aba Pagamentos; plano e vencimento, na aba Matrícula.
                  </p>
                )}
              </div>
            </div>
          </TabsContent>
          {!isNew && f.id && canFinance && (
            <TabsContent value="pagamentos" className="mt-3">
              <StudentPaymentsTab studentId={f.id} studentName={f.name ?? "Aluno"} matricula={f.matricula} canFinance={canFinance} />
            </TabsContent>
          )}
          {!isNew && f.id && (
            <TabsContent value="matricula" className="mt-3">
              <StudentEnrollmentTab studentId={f.id} onEnroll={() => onEnroll(f.id!)} />
            </TabsContent>
          )}
          {!isNew && f.id && (
            <TabsContent value="horario" className="mt-3">
              <StudentScheduleTab studentId={f.id} />
            </TabsContent>
          )}
          {!isNew && f.id && (
            <TabsContent value="frequencia" className="mt-3">
              <StudentAttendanceTab studentId={f.id} />
            </TabsContent>
          )}
          {!isNew && f.id && (
            <TabsContent value="avaliacao" className="mt-3">
              <StudentAssessmentTab studentId={f.id} gender={f.gender} birthDate={f.birth_date} />
            </TabsContent>
          )}
          {!isNew && (
            <TabsContent value="contato" className="mt-3">
              <StudentContactTab student={f} />
            </TabsContent>
          )}
          <TabsContent value="acesso" className="mt-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <div className="grid gap-3">
                <Field label="Número de matrícula">
                  <Input value={f.matricula ?? "Gerado automaticamente ao salvar"} disabled />
                </Field>
                {!isNew && <div className="sm:col-span-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                  <p className="text-sm font-semibold">Primeiro acesso ao ALT ALUNO</p>
                  <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground">O aluno informa o código padrão, sua matrícula e cria a própria senha. Não é necessário gerar código individual, informar CPF, data de nascimento ou e-mail.</p>
                  <p className="mt-2 font-mono text-xl font-bold tracking-widest">02226770</p>
                  <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground">O código é fixo e não expira. A senha do aplicativo é pessoal e diferente da senha da catraca.</p>
                </div>}
                <Field label={isProfessor ? "Senha do professor na catraca (obrigatória)" : "Senha da catraca (não é a senha do app)"}>
                  <Input value={f.access_password ?? ""} onChange={(e) => set("access_password", e.target.value.replace(/\D/g, ""))} placeholder="Somente números, ex.: 4321" inputMode="numeric" />
                </Field>
                <Field label="Cartão / biometria (código)">
                  <Input data-voice-field="card_number" value={f.card_number ?? ""} onChange={(e) => set("card_number", e.target.value)} className={voiceField === "card_number" ? "ring-2 ring-[#facc15]" : undefined} />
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
          <TabsContent value="adicionais" className="mt-4 grid gap-3">
            {!isNew && f.id && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card/60 p-3">
                <div>
                  <p className="text-sm font-semibold">Prescrição de treino</p>
                  <p className="text-xs text-muted-foreground">Montar ou trocar o treino deste aluno.</p>
                </div>
                <Button type="button" variant="accent" onClick={() => onWorkout(f.id!)}>
                  <Dumbbell /> Prescrever / trocar treino
                </Button>
              </div>
            )}
            <Field label="Observações médicas">
              <Textarea data-voice-field="medical_notes" rows={3} value={f.medical_notes ?? ""} onChange={(e) => set("medical_notes", e.target.value)} className={voiceField === "medical_notes" ? "ring-2 ring-[#facc15]" : undefined} />
            </Field>
            <Field label="Observações gerais">
              <Textarea data-voice-field="notes" rows={3} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} className={voiceField === "notes" ? "ring-2 ring-[#facc15]" : undefined} />
            </Field>
          </TabsContent>
        </Tabs>
        <DialogFooter className="flex-wrap gap-2">
          {!isNew && (
            <p className="mr-auto max-w-xs text-xs text-muted-foreground">
              Para preservar matrícula, treinos e histórico, altere a situação do aluno para “Inativo” em vez de excluí-lo.
            </p>
          )}
          {!isNew && f.id && !professor && <Button variant="outline" onClick={() => onEnroll(f.id!)}>Nova matrícula / Renovar</Button>}
          {!isNew && !professor && f.whatsapp && (
            <Button variant="outline" onClick={() => {
              const digits = f.whatsapp!.replace(/\D/g, "");
              const phone = digits.length <= 11 ? `55${digits}` : digits;
              const message = `Olá ${(f.name ?? "").split(" ")[0]}! Seja bem-vindo(a) à Academia ALT FITNESS! Estamos felizes em ter você conosco. Qualquer dúvida, conte com nossa equipe!`;
              window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
            }}>
              <MessageCircle /> Boas-vindas
            </Button>
          )}
          {!isNew && !professor && f.email && (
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

// ---------------------------------------------------------------------------
// Abas do cadastro do aluno (fluxo matrícula -> dois cliques -> Pagamentos).
// Reaproveitam as tabelas e a baixa/caixa existentes; sem schema novo.
// ---------------------------------------------------------------------------

function parseMoney(v: string): number {
  return Number(v.replace(/\./g, "").replace(",", "."));
}

function moneyInput(v: number | string | null | undefined): string {
  return v == null || v === "" ? "" : String(v).replace(".", ",");
}

function receivedAmount(r: Receivable): number | null {
  if (!r.paid_at) return null;
  return r.paid_amount != null ? Number(r.paid_amount) : Number(r.amount);
}

function escHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function invalidateStudentFinance(qc: ReturnType<typeof useQueryClient>, studentId: string) {
  qc.invalidateQueries({ queryKey: ["student-receivables", studentId] });
  ["receivables", "students-overview", "home-alerts", "cash-movs", "cash-movs-filtro"].forEach((k) =>
    qc.invalidateQueries({ queryKey: [k] }),
  );
}

type PaymentAction = { type: "receive"; r: Receivable } | { type: "edit"; r?: Receivable } | null;

function StudentPaymentsTab({
  studentId,
  studentName,
  matricula,
  canFinance,
}: {
  studentId: string;
  studentName: string;
  matricula?: number | undefined;
  canFinance: boolean;
}) {
  const qc = useQueryClient();
  const today = todayISO();
  const [action, setAction] = useState<PaymentAction>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Caixinhas para marcar varias mensalidades e excluir de uma vez.
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(new Set());
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["student-receivables", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("receivables")
        .select("*")
        .eq("student_id", studentId)
        .order("due_date", { ascending: true })
        .limit(240);
      if (error) throw error;
      return data;
    },
  });

  // Matricula ativa para mostrar ate quando vai o plano, sem o cliente
  // precisar perguntar: validade e data de bloqueio sem renovar.
  const { data: activeEnrollment } = useQuery({
    queryKey: ["student-active-enrollment", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("enrollments")
        .select("*")
        .eq("student_id", studentId)
        .eq("status", "ativa")
        .order("end_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const totals = useMemo(
    () => ({
      aberto: rows.filter((r) => !r.paid_at).reduce((a, r) => a + Number(r.amount), 0),
      vencido: rows.filter((r) => !r.paid_at && r.due_date < today).reduce((a, r) => a + Number(r.amount), 0),
      recebido: rows.reduce((a, r) => a + (receivedAmount(r) ?? 0), 0),
    }),
    [rows, today],
  );

  // Próxima mensalidade em aberto: já vem selecionada, pronta para baixar,
  // igual ao fluxo mensal de referência. Sem botão repetido em cada linha:
  // as ações ficam nas Operações embaixo, sobre a linha selecionada.
  const nextOpen = useMemo(() => rows.find((r) => !r.paid_at) ?? null, [rows]);
  const selected = rows.find((r) => r.id === selectedId) ?? nextOpen ?? rows[rows.length - 1] ?? null;
  const checkedRows = rows.filter((r) => checkedIds.has(r.id));
  const allChecked = rows.length > 0 && checkedRows.length === rows.length;
  const toggleChecked = (id: string) =>
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAllChecked = () =>
    setCheckedIds(allChecked ? new Set() : new Set(rows.map((r) => r.id)));
  const isAnnualPlan = !!activeEnrollment && /anual/i.test(activeEnrollment.plan_name);

  useEffect(() => {
    if (selected) {
      document.getElementById(`pay-row-${selected.id}`)?.scrollIntoView({ block: "nearest" });
    }
    // Só rola quando a seleção muda de linha, não a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // Sugestão do lançamento manual, um por um: valor da última mensalidade e
  // vencimento do mês seguinte à última paga (pulando mês que já tem conta
  // lançada), ou hoje se não houver histórico. Nunca lança vários meses
  // sozinho: repetir é opção explícita no formulário.
  const suggestion = useMemo(() => {
    const lastPaid = [...rows].reverse().find((r) => r.paid_at);
    const last = rows[rows.length - 1];
    let due = lastPaid ? addMonthsSameDayISO(lastPaid.due_date, 1) : today;
    const taken = new Set(rows.map((r) => r.due_date));
    while (taken.has(due)) due = addMonthsSameDayISO(due, 1);
    return { amount: last ? moneyInput(last.amount) : "", due };
  }, [rows, today]);

  // Excluir igual ao padrão do Contas a Receber/Pagar: confirmação mostrando
  // aluno, conta, data e valor; só para quem tem permissão financeira.
  const remove = async () => {
    if (!canFinance) return;
    // Com caixinhas marcadas, exclui todas de uma vez; sem nenhuma marcada,
    // exclui a linha selecionada, como antes.
    const targets = checkedRows.length > 0 ? checkedRows : selected ? [selected] : [];
    if (targets.length === 0) return;
    const list = targets
      .map((r) => `• ${r.description} — ${fmtDate(r.due_date)} (${brl(r.amount)})${r.paid_at ? " — PAGA" : ""}`)
      .join("\n");
    if (
      !confirm(
        targets.length === 1
          ? `Excluir a conta "${studentName} — ${targets[0].description}" de ${fmtDate(targets[0].due_date)} (${brl(targets[0].amount)})?`
          : `Excluir ${targets.length} mensalidades de ${studentName} de uma vez?\n\n${list}`,
      )
    )
      return;
    const { error } = await supabase
      .from("receivables")
      .delete()
      .in("id", targets.map((r) => r.id));
    if (error) {
      toast.error(errMsg(error));
      return;
    }
    toast.success(targets.length === 1 ? "Conta excluída" : `${targets.length} mensalidades excluídas`);
    setCheckedIds(new Set());
    setSelectedId(null);
    setAction(null);
    invalidateStudentFinance(qc, studentId);
  };

  function receipt(r: Receivable) {
    const w = window.open("", "_blank", "width=800,height=600");
    if (!w) {
      toast.error("O navegador bloqueou a janela de impressão.");
      return;
    }
    w.document.write(
      `<html><head><title>Recibo de recebimento</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}h1{font-size:18px}</style></head><body>` +
        `<h1>ALT FITNESS — Recibo de recebimento</h1>` +
        `<p><strong>Aluno:</strong> ${escHtml(studentName)}${matricula != null ? ` (matrícula ${matricula})` : ""}</p>` +
        `<p><strong>Histórico:</strong> ${escHtml(r.description)}</p>` +
        `<p><strong>Vencimento:</strong> ${fmtDate(r.due_date)} &nbsp; <strong>Valor da conta:</strong> ${brl(r.amount)}</p>` +
        `<p><strong>Pagamento:</strong> ${r.paid_at ? fmtDate(r.paid_at) : "em aberto"} &nbsp; <strong>Valor recebido:</strong> ${receivedAmount(r) != null ? brl(receivedAmount(r)) : "—"} &nbsp; <strong>Forma:</strong> ${escHtml(r.payment_method ?? "—")}</p>` +
        `</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
        <span>Em aberto: <strong>{brl(totals.aberto)}</strong></span>
        {totals.vencido > 0 && <span>Vencido: <strong className="text-destructive">{brl(totals.vencido)}</strong></span>}
        <span>Recebido: <strong className="text-success">{brl(totals.recebido)}</strong></span>
        <span className="text-muted-foreground">{rows.length} mensalidade(s)</span>
        {nextOpen && (
          <span className="text-muted-foreground">
            Próxima em aberto: <strong className="text-foreground">{fmtDate(nextOpen.due_date)}</strong>
          </span>
        )}
        {checkedRows.length > 0 && (
          <span>
            <strong>{checkedRows.length}</strong> marcada(s) para excluir{" "}
            <button type="button" className="underline" onClick={() => setCheckedIds(new Set())}>
              limpar
            </button>
          </span>
        )}
      </div>
      {activeEnrollment && (
        <div className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-[13px] leading-snug">
          <strong>{activeEnrollment.plan_name}</strong> — plano válido até{" "}
          <strong>{fmtDate(activeEnrollment.end_date)}</strong>: treina até essa data.
          {isAnnualPlan ? (
            <>
              {" "}Sem renovar, fica bloqueado a partir de{" "}
              <strong>{fmtDate(addMonthsSameDayISO(activeEnrollment.end_date, 1))}</strong> e precisa renovar o plano.
            </>
          ) : nextOpen ? (
            <>
              {" "}Próxima mensalidade em aberto: <strong>{fmtDate(nextOpen.due_date)}</strong> ({brl(nextOpen.amount)}),
              pronta para dar baixa quando pagar.
            </>
          ) : null}
        </div>
      )}

      {action && (
        <StudentPaymentForm
          key={action.type === "receive" ? `receive-${action.r.id}` : `edit-${action.r?.id ?? "new"}`}
          studentId={studentId}
          studentName={studentName}
          action={action}
          suggestion={suggestion}
          onClose={() => setAction(null)}
        />
      )}

      <div className="max-h-[52dvh] overflow-auto rounded-md border border-border">
        <table className={`${grid.table} min-w-[820px] text-[13px] leading-tight [&_td]:px-2.5 [&_td]:py-1 [&_th]:px-2.5 [&_th]:py-1.5`}>
          <thead className={grid.thead}>
            <tr>
              <th className={`${grid.th} w-10 text-center`}>
                <Checkbox
                  checked={allChecked}
                  onCheckedChange={toggleAllChecked}
                  aria-label="Marcar todas as mensalidades"
                  title="Marcar todas"
                />
              </th>
              <th className={grid.th}>Histórico</th>
              <th className={`${grid.th} whitespace-nowrap`}>Vencimento</th>
              <th className={`${grid.th} text-right`}>Valor</th>
              <th className={`${grid.th} whitespace-nowrap`}>Data Pagamento</th>
              <th className={`${grid.th} text-right`}>Valor Pago</th>
              <th className={grid.th}>Forma</th>
              <th className={`${grid.th} text-center`}>Pago</th>
              <th className={`${grid.th} text-center`}>Recibo</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <EmptyRow cols={9} text="Carregando…" />}
            {!isLoading && rows.length === 0 && (
              <EmptyRow cols={9} text="Nenhuma mensalidade lançada para este aluno. Use Lançar nas Operações." />
            )}
            {rows.map((r) => {
              const overdue = !r.paid_at && r.due_date < today;
              const isSel = selected?.id === r.id;
              return (
                <tr
                  key={r.id}
                  id={`pay-row-${r.id}`}
                  onClick={() => setSelectedId(r.id)}
                  onDoubleClick={() => setAction({ type: "edit", r })}
                  title="Clique para selecionar; dois cliques para alterar"
                  className={`${grid.tr} cursor-pointer ${isSel ? "bg-primary/15" : ""} ${overdue ? "font-semibold text-destructive" : ""}`}
                >
                  <td className={`${grid.td} text-center`} onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={checkedIds.has(r.id)}
                      onCheckedChange={() => toggleChecked(r.id)}
                      aria-label={`Marcar mensalidade de ${fmtDate(r.due_date)} para excluir`}
                      className="h-5 w-5"
                    />
                  </td>
                  <td className={grid.td}>{r.description}</td>
                  <td className={`${grid.td} whitespace-nowrap`}>{fmtDate(r.due_date)}</td>
                  <td className={`${grid.td} whitespace-nowrap text-right`}>{brl(r.amount)}</td>
                  <td className={`${grid.td} whitespace-nowrap`}>{r.paid_at ? fmtDate(r.paid_at) : "—"}</td>
                  <td className={`${grid.td} whitespace-nowrap text-right`}>{receivedAmount(r) != null ? brl(receivedAmount(r)) : "—"}</td>
                  <td className={grid.td}>{r.payment_method ?? "—"}</td>
                  <td className={`${grid.td} text-center`}>{r.paid_at ? <Check className="mx-auto h-4 w-4 text-success" /> : ""}</td>
                  <td className={`${grid.td} whitespace-nowrap text-center`}>{r.paid_at ? r.id.slice(0, 8).toUpperCase() : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Operações, igual ao Contas a Receber/Pagar: ações sobre a linha
          selecionada, sem botão repetido em cada linha. */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border bg-toolbar-gradient px-2 py-1.5">
        <span className="mr-1 text-[13px] font-medium text-muted-foreground">Operações</span>
        <Button size="sm" variant="accent" onClick={() => setAction({ type: "edit" })}>
          <Plus /> Lançar
        </Button>
        <Button size="sm" variant="outline" disabled={!selected} onClick={() => selected && setAction({ type: "edit", r: selected })}>
          <Pencil /> Alterar
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={(!selected && checkedRows.length === 0) || !canFinance}
          onClick={() => void remove()}
        >
          <Trash2 className="text-destructive" />{" "}
          {checkedRows.length > 1 ? `Excluir ${checkedRows.length} marcadas` : "Excluir"}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              Mais opções <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              disabled={!selected || !!selected?.paid_at}
              onClick={() => selected && setAction({ type: "receive", r: selected })}
            >
              <CheckCircle2 /> Baixar pagamento
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!selected} onClick={() => selected && receipt(selected)}>
              <FileText /> Recibo de recebimento
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {selected && (
          <span className="w-full truncate text-[13px] text-muted-foreground sm:w-auto">
            {studentName} — {selected.description} · {fmtDate(selected.due_date)} · {brl(selected.amount)}
          </span>
        )}
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground">
        A próxima mensalidade em aberto já vem selecionada: em Mais opções, Baixar pagamento confirma o recebimento,
        lança no caixa aberto e deixa a do mês seguinte lançada em aberto, pronta para a próxima baixa. Para excluir
        várias de uma vez, marque as caixinhas (ou a do topo, para todas) e clique em Excluir. Plano anual lança os
        12 meses de uma vez, podendo já constar todos pagos. Vencida fica em vermelho.
      </p>
    </div>
  );
}

function StudentPaymentForm({
  studentId,
  studentName,
  action,
  suggestion,
  onClose,
}: {
  studentId: string;
  studentName: string;
  action: NonNullable<PaymentAction>;
  suggestion: { amount: string; due: string };
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const existing = action.type === "receive" ? action.r : action.r;
  const isReceive = action.type === "receive";
  const [desc, setDesc] = useState(existing?.description ?? "Mensalidade");
  const [amount, setAmount] = useState(existing ? moneyInput(existing.amount) : suggestion.amount);
  const [due, setDue] = useState(existing?.due_date ?? suggestion.due);
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [repeatMonths, setRepeatMonths] = useState("12");
  const [annualPlan, setAnnualPlan] = useState(false);
  const [allPaid, setAllPaid] = useState(false);
  const [isPaid, setIsPaid] = useState(isReceive || !!existing?.paid_at);
  const [paidDate, setPaidDate] = useState(existing?.paid_at ? existing.paid_at.slice(0, 10) : todayISO());
  const [paidValue, setPaidValue] = useState(
    existing ? moneyInput(existing.paid_at ? (existing.paid_amount ?? existing.amount) : existing.amount) : suggestion.amount,
  );
  const [method, setMethod] = useState(existing?.payment_method ?? "Pix");
  // Fluxo mensal: ao baixar, a mensalidade do mês seguinte já fica lançada
  // em aberto, pronta para a próxima baixa (se ainda não houver uma futura).
  const [leaveNext, setLeaveNext] = useState(true);

  const save = useMutation({
    mutationFn: async () => {
      if (!desc.trim()) throw new Error("Informe o histórico da mensalidade.");
      if (!due) throw new Error("Informe o vencimento.");
      const value = parseMoney(amount);
      if (!(value > 0)) throw new Error("Informe o valor da mensalidade.");
      const paid = isPaid ? (paidValue ? parseMoney(paidValue) : value) : null;
      if (isPaid && (!paidDate || !(paid! > 0))) throw new Error("Informe a data e o valor recebido.");
      const base = {
        student_id: studentId,
        description: desc.trim(),
        amount: value,
        paid_at: isPaid ? `${paidDate}T12:00:00` : null,
        paid_amount: paid,
        payment_method: isPaid ? method : null,
      };
      const cashDesc = `Recebimento: ${studentName} — ${base.description}`;
      if (existing) {
        const { error } = await supabase.from("receivables").update({ ...base, due_date: due }).eq("id", existing.id);
        if (error) throw error;
        const inCash = !existing.paid_at && isPaid ? await recordCash("entrada", paid!, method, cashDesc) : null;
        let nextDue: string | null = null;
        if (!existing.paid_at && isPaid && leaveNext) {
          const { data: future, error: futureErr } = await supabase
            .from("receivables")
            .select("id")
            .eq("student_id", studentId)
            .is("paid_at", null)
            .gt("due_date", due)
            .limit(1);
          if (futureErr) throw futureErr;
          if (!future?.length) {
            nextDue = addMonthsSameDayISO(due, 1);
            const { error: nextErr } = await supabase.from("receivables").insert({
              student_id: studentId,
              description: base.description,
              amount: value,
              due_date: nextDue,
              paid_at: null,
              paid_amount: null,
              payment_method: null,
            });
            if (nextErr) throw nextErr;
          }
        }
        return { n: 1, inCash, nextDue };
      }
      const n = annualPlan ? 12 : repeatMonthly ? Math.max(2, Math.min(36, Number(repeatMonths) || 12)) : 1;
      const rows = Array.from({ length: n }, (_, i) => ({
        ...base,
        due_date: addMonthsSameDayISO(due, i),
        // Plano anual/repetido: todas pagas se marcar; senao so a primeira
        // nasce recebida e as demais ficam em aberto.
        paid_at: i === 0 || (allPaid && isPaid) ? base.paid_at : null,
        paid_amount: i === 0 || (allPaid && isPaid) ? base.paid_amount : null,
        payment_method: i === 0 || (allPaid && isPaid) ? base.payment_method : null,
      }));
      const { error } = await supabase.from("receivables").insert(rows);
      if (error) throw error;
      // Mensalista: baixou a deste mes, a do mes seguinte ja fica lancada
      // em aberto, pronta para dar baixa quando o Pix chegar.
      let nextDue: string | null = null;
      if (n === 1 && isPaid && leaveNext) {
        const candidate = addMonthsSameDayISO(due, 1);
        const { data: exists, error: existsErr } = await supabase
          .from("receivables")
          .select("id")
          .eq("student_id", studentId)
          .eq("due_date", candidate)
          .limit(1);
        if (existsErr) throw existsErr;
        if (!exists?.length) {
          nextDue = candidate;
          const { error: nextErr } = await supabase.from("receivables").insert({
            student_id: studentId,
            description: base.description,
            amount: value,
            due_date: nextDue,
            paid_at: null,
            paid_amount: null,
            payment_method: null,
          });
          if (nextErr) throw nextErr;
        }
      }
      const cashTotal = allPaid && isPaid && n > 1 ? value * n : paid!;
      const inCash = isPaid ? await recordCash("entrada", cashTotal, method, cashDesc) : null;
      return { n, inCash, nextDue };
    },
    onSuccess: ({ n, inCash, nextDue }) => {
      toast.success(
        (isReceive
          ? inCash
            ? "Pagamento baixado e lançado no caixa"
            : "Pagamento baixado (caixa fechado)"
          : n > 1
            ? `Lançadas ${n} mensalidades${allPaid && isPaid ? ", todas pagas" : ""}`
            : "Mensalidade salva") +
          (nextDue ? `. Próxima mensalidade pronta para baixar: ${fmtDate(nextDue)}` : ""),
      );
      invalidateStudentFinance(qc, studentId);
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="grid gap-3 rounded-md border border-primary/40 bg-primary/5 p-3">
      <p className="text-sm font-semibold">
        {isReceive ? `Baixar mensalidade — ${studentName}` : existing ? `Alterar mensalidade — ${studentName}` : `Lançar mensalidade — ${studentName}`}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Histórico" className="col-span-2">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} disabled={isReceive} />
        </Field>
        <Field label="Valor">
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" disabled={isReceive} />
        </Field>
        <Field label="Vencimento">
          <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} disabled={isReceive} />
        </Field>
      </div>
      {!existing && (
        <div className="grid gap-2 rounded-md border border-border bg-background/60 px-3 py-2">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={annualPlan}
                onCheckedChange={(v) => {
                  const on = v === true;
                  setAnnualPlan(on);
                  if (on) {
                    setRepeatMonthly(true);
                    setRepeatMonths("12");
                    if (desc.trim() === "Mensalidade") setDesc("Plano anual");
                  }
                }}
              />
              Plano anual (lança os 12 meses)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={repeatMonthly && !annualPlan}
                disabled={annualPlan}
                onCheckedChange={(v) => setRepeatMonthly(v === true)}
              />
              Repetir todo mês
            </label>
            {repeatMonthly && !annualPlan && (
              <label className="flex items-center gap-2 text-sm">
                por
                <Input type="number" min={2} max={36} className="h-8 w-20" value={repeatMonths} onChange={(e) => setRepeatMonths(e.target.value)} />
                meses
              </label>
            )}
            {!repeatMonthly && (
              <span className="text-sm text-muted-foreground">
                Sem marcar, lança uma só neste vencimento; a próxima fica lançada em aberto ao baixar.
              </span>
            )}
          </div>
          {(annualPlan || repeatMonthly) && due && (
            <p className="text-[13px] leading-snug text-muted-foreground">
              Lança {annualPlan ? 12 : Math.max(2, Math.min(36, Number(repeatMonths) || 12))} mensalidades de{" "}
              <strong className="text-foreground">{fmtDate(due)}</strong> até{" "}
              <strong className="text-foreground">
                {fmtDate(addMonthsSameDayISO(due, (annualPlan ? 12 : Math.max(2, Math.min(36, Number(repeatMonths) || 12))) - 1))}
              </strong>
              . Plano válido até{" "}
              <strong className="text-foreground">
                {fmtDate(addMonthsSameDayISO(due, annualPlan ? 12 : Math.max(2, Math.min(36, Number(repeatMonths) || 12))))}
              </strong>
              {annualPlan && (
                <>
                  {" "}(treina até essa data); sem renovar, fica bloqueado a partir de{" "}
                  <strong className="text-foreground">{fmtDate(addMonthsSameDayISO(due, 13))}</strong>.
                </>
              )}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-background/60 px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <Checkbox checked={isPaid} onCheckedChange={(v) => setIsPaid(v === true)} disabled={isReceive} />
          {isReceive ? "Recebida" : "Já está recebida"}
        </label>
        {isPaid && (
          <>
            <Input type="date" className="h-8 w-36" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} aria-label="Data do pagamento" />
            <Input className="h-8 w-28" value={paidValue} onChange={(e) => setPaidValue(e.target.value)} inputMode="decimal" placeholder="Valor recebido" aria-label="Valor recebido" />
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className="h-8 w-44">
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
            {!existing && (annualPlan || repeatMonthly) && (
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <Checkbox checked={allPaid} onCheckedChange={(v) => setAllPaid(v === true)} />
                Todas já pagas ({annualPlan ? "os 12 meses" : "todos os meses"})
              </label>
            )}
          </>
        )}
      </div>
      {((existing && !existing.paid_at) || (!existing && !annualPlan && !repeatMonthly)) && (
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <Checkbox checked={leaveNext} onCheckedChange={(v) => setLeaveNext(v === true)} disabled={!isPaid} />
          Deixar a próxima mensalidade lançada em aberto (mês seguinte, pronta para dar baixa)
        </label>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button size="sm" variant="success" disabled={save.isPending} onClick={() => save.mutate()}>
          {isReceive ? "Confirmar baixa" : "Salvar mensalidade"}
        </Button>
      </div>
    </div>
  );
}

function StudentEnrollmentTab({ studentId, onEnroll }: { studentId: string; onEnroll: () => void }) {
  const qc = useQueryClient();
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["student-enrollments-dialog", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("enrollments")
        .select("*")
        .eq("student_id", studentId)
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return data;
    },
  });
  const active = rows.find((e) => e.status === "ativa");

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["student-enrollments-dialog", studentId] });
    ["student-enrollments", "enrollments", "students-overview", "home-alerts"].forEach((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    );
  };

  const setStatus = useMutation({
    mutationFn: async (enrollment: Enrollment) => {
      const next = enrollment.status === "ativa" ? "cancelada" : "ativa";
      const { error } = await supabase.from("enrollments").update({ status: next }).eq("id", enrollment.id);
      if (error) throw error;
      if (next === "ativa") {
        await supabase.from("students").update({ status: "ativo" }).eq("id", studentId).eq("status", "inativo");
      }
      return next;
    },
    onSuccess: (next) => {
      toast.success(next === "ativa" ? "Matrícula reativada. Confira o vencimento e os pagamentos." : "Matrícula cancelada");
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span>
          Situação:{" "}
          <strong className={active ? "text-success" : "text-destructive"}>
            {active
              ? `Ativa — ${active.modality} · ${active.plan_name} válido até ${fmtDate(active.end_date)}${/anual/i.test(active.plan_name) ? ` · sem renovar, bloqueia a partir de ${fmtDate(addMonthsSameDayISO(active.end_date, 1))}` : ""}`
              : "Sem matrícula ativa"}
          </strong>
        </span>
        <Button size="sm" variant="accent" className="ml-auto" onClick={onEnroll}>
          <RefreshCw /> {active ? "Renovar plano atual" : "Nova matrícula / Renovar"}
        </Button>
      </div>
      <div className="max-h-[52dvh] overflow-auto rounded-md border border-border">
        <table className={`${grid.table} min-w-[760px] text-[13px] leading-tight [&_td]:px-2.5 [&_td]:py-1 [&_th]:px-2.5 [&_th]:py-1.5`}>
          <thead className={grid.thead}>
            <tr>
              <th className={grid.th}>Modalidade</th>
              <th className={grid.th}>Plano</th>
              <th className={`${grid.th} whitespace-nowrap`}>Início</th>
              <th className={`${grid.th} whitespace-nowrap`}>Vencimento</th>
              <th className={`${grid.th} text-right`}>Valor</th>
              <th className={grid.th}>Situação</th>
              <th className={`${grid.th} text-right`}>Ação</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <EmptyRow cols={7} text="Carregando…" />}
            {!isLoading && rows.length === 0 && <EmptyRow cols={7} text="Nenhuma matrícula registrada. Use Nova matrícula / Renovar." />}
            {rows.map((e) => (
              <tr key={e.id} className={`${grid.tr} ${e.status === "ativa" ? "bg-primary/10" : ""}`}>
                <td className={grid.td}>{e.modality}</td>
                <td className={grid.td}>{e.plan_name}</td>
                <td className={`${grid.td} whitespace-nowrap`}>{fmtDate(e.start_date)}</td>
                <td className={`${grid.td} whitespace-nowrap`}>{fmtDate(e.end_date)}</td>
                <td className={`${grid.td} whitespace-nowrap text-right`}>{brl(e.price)}</td>
                <td className={`${grid.td} capitalize`}>{e.status}</td>
                <td className={`${grid.td} whitespace-nowrap text-right`}>
                  {e.status === "ativa" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={setStatus.isPending}
                      onClick={() => confirm("Cancelar esta matrícula? O histórico e os pagamentos ficam preservados.") && setStatus.mutate(e)}
                    >
                      <Ban className="h-3.5 w-3.5 text-destructive" /> Cancelar
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={setStatus.isPending}
                      onClick={() => confirm("Reativar esta matrícula?") && setStatus.mutate(e)}
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-emerald-600" /> Reativar
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground">
        Renovar renova o plano que o aluno já tinha, a partir do vencimento atual: plano mensal renova mais 1 mês, plano anual renova mais 1 ano (12 meses lançados). O histórico não é apagado.
      </p>
    </div>
  );
}

type StudentClass = {
  class_id: string;
  classes: {
    name: string;
    modality: string;
    weekdays: string;
    start_time: string;
    end_time: string;
    active: boolean;
  } | null;
};

function StudentScheduleTab({ studentId }: { studentId: string }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["student-classes", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("class_students")
        .select("class_id, classes(name, modality, weekdays, start_time, end_time, active)")
        .eq("student_id", studentId);
      if (error) throw error;
      return (data ?? []) as unknown as StudentClass[];
    },
  });
  const sorted = [...rows].sort((a, b) =>
    `${a.classes?.weekdays ?? ""}${a.classes?.start_time ?? ""}`.localeCompare(
      `${b.classes?.weekdays ?? ""}${b.classes?.start_time ?? ""}`,
    ),
  );
  return (
    <div className="grid gap-2">
      <div className="overflow-auto rounded-md border border-border">
        <table className={`${grid.table} min-w-[620px] text-[13px] leading-tight [&_td]:px-2.5 [&_td]:py-1 [&_th]:px-2.5 [&_th]:py-1.5`}>
          <thead className={grid.thead}>
            <tr>
              <th className={grid.th}>Turma</th>
              <th className={grid.th}>Modalidade</th>
              <th className={grid.th}>Dias</th>
              <th className={`${grid.th} whitespace-nowrap`}>Horário</th>
              <th className={grid.th}>Situação</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <EmptyRow cols={5} text="Carregando…" />}
            {!isLoading && sorted.length === 0 && <EmptyRow cols={5} text="Nenhuma turma/horário vinculado a este aluno." />}
            {sorted.map((r) => (
              <tr key={r.class_id} className={grid.tr}>
                <td className={grid.td}>{r.classes?.name ?? "—"}</td>
                <td className={grid.td}>{r.classes?.modality ?? "—"}</td>
                <td className={grid.td}>{r.classes?.weekdays ?? "—"}</td>
                <td className={`${grid.td} whitespace-nowrap`}>
                  {r.classes ? `${r.classes.start_time.slice(0, 5)}–${r.classes.end_time.slice(0, 5)}` : "—"}
                </td>
                <td className={grid.td}>{r.classes?.active ? "Ativa" : "Inativa"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground">Horários reais das turmas em que o aluno está vinculado.</p>
    </div>
  );
}

const ATTENDANCE_SOURCE: Record<string, string> = {
  catraca: "Catraca",
  qrcode: "QR Code",
  teclado: "Teclado",
  cartao: "Cartão",
  digital: "Digital",
  manual: "Recepção",
  remoto: "Liberação manual",
  facial: "Facial",
};

function StudentAttendanceTab({ studentId }: { studentId: string }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["student-attendance", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance")
        .select("*")
        .eq("student_id", studentId)
        .order("occurred_at", { ascending: false })
        .limit(60);
      if (error) throw error;
      return data;
    },
  });
  const entries = rows.filter((r) => r.allowed && r.direction === "entrada").length;
  const blocked = rows.filter((r) => !r.allowed).length;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        <span>Entradas liberadas: <strong className="text-success">{entries}</strong></span>
        <span>Bloqueios: <strong className={blocked ? "text-destructive" : ""}>{blocked}</strong></span>
        <span className="text-muted-foreground">Últimos {rows.length} acessos</span>
      </div>
      <div className="max-h-[52dvh] overflow-auto rounded-md border border-border">
        <table className={`${grid.table} min-w-[620px] text-[13px] leading-tight [&_td]:px-2.5 [&_td]:py-1 [&_th]:px-2.5 [&_th]:py-1.5`}>
          <thead className={grid.thead}>
            <tr>
              <th className={`${grid.th} whitespace-nowrap`}>Data e hora</th>
              <th className={grid.th}>Movimento</th>
              <th className={grid.th}>Origem</th>
              <th className={grid.th}>Resultado</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <EmptyRow cols={4} text="Carregando…" />}
            {!isLoading && rows.length === 0 && <EmptyRow cols={4} text="Nenhum acesso registrado para este aluno." />}
            {rows.map((r) => (
              <tr key={r.id} className={`${grid.tr} ${r.allowed ? "" : "bg-destructive/5"}`}>
                <td className={`${grid.td} whitespace-nowrap tabular-nums`}>{fmtDateTime(r.occurred_at)}</td>
                <td className={`${grid.td} capitalize`}>{r.direction}</td>
                <td className={grid.td}>{ATTENDANCE_SOURCE[r.source] ?? r.source}</td>
                <td className={grid.td}>
                  {r.allowed ? (
                    <span className="font-semibold text-success">Liberado</span>
                  ) : (
                    <span className="font-semibold text-destructive">{r.reason ?? "Bloqueado"}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StudentContactTab({ student }: { student: Partial<Student> }) {
  const digits = (student.whatsapp ?? "").replace(/\D/g, "");
  const phone = digits.length <= 11 ? `55${digits}` : digits;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-md border border-border bg-card/60 p-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">WhatsApp</p>
        <p className="mt-1 text-sm font-semibold">{student.whatsapp || "Não informado"}</p>
        {digits && (
          <Button
            size="sm"
            variant="success"
            className="mt-2"
            onClick={() => window.open(`https://wa.me/${phone}`, "_blank", "noopener,noreferrer")}
          >
            <MessageCircle /> Abrir WhatsApp
          </Button>
        )}
      </div>
      <div className="rounded-md border border-border bg-card/60 p-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">E-mail</p>
        <p className="mt-1 break-all text-sm font-semibold">{student.email || "Não informado"}</p>
        {student.email && (
          <Button size="sm" variant="outline" className="mt-2" onClick={() => (window.location.href = `mailto:${encodeURIComponent(student.email!)}`)}>
            <Mail /> Enviar e-mail
          </Button>
        )}
      </div>
      <div className="rounded-md border border-border bg-card/60 p-3 sm:col-span-2">
        <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
          <MapPin className="h-3.5 w-3.5" /> Endereço
        </p>
        <p className="mt-1 text-sm font-semibold">{student.address || "Não informado"}</p>
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground sm:col-span-2">
        Para corrigir WhatsApp, e-mail ou endereço, altere em Dados pessoais e clique em Salvar.
      </p>
    </div>
  );
}

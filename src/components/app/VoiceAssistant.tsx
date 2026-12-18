import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Mic, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { parseVoiceIntent, parseVoiceStudentRegistration, voiceDraftFields } from "@/lib/voice-agent";
import { todayISO } from "@/lib/access";
import { brl, errMsg, fmtDate } from "@/lib/format";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { openStudentScreen } from "@/lib/tela-aluno";

// Agente de voz do administrador: controle total falando, no celular ou na
// recepção. Busca só mostra o resultado nesta tela para conferir; ação que
// altera dado (liberar catraca, anunciar, cadastrar, montar treino) só
// acontece depois do toque de confirmação / salvamento na tela própria.

interface ResultRow {
  title: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface PendingConfirm {
  label: string;
  description: string;
  run: () => Promise<void> | void;
}

function addDaysISO(days: number): string {
  const d = new Date(`${todayISO()}T12:00:00`);
  d.setDate(d.getDate() + days);
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

const EXAMPLES = [
  "Quem está vencendo daqui a três dias?",
  "Quem vence amanhã? / Quem venceu ontem?",
  "Quem está inadimplente?",
  "Procura o aluno José Antônio",
  "Faz um cadastro de aluno, nome..., rua..., número..., bairro..., cidade..., WhatsApp..., CPF..., RG...",
  "Abre contas a pagar / caixa / check-ins",
  "Aniversariantes de hoje",
  "Quanto entrou no caixa hoje?",
  "Quem treinou hoje? / Quem está sumido há 15 dias?",
  "Fala na academia: guardem os pesos",
  "Libera a catraca",
];

export function VoiceAssistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [heard, setHeard] = useState("");
  const [title, setTitle] = useState("Fale um comando");
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const show = (t: string, r: ResultRow[]) => {
    setTitle(t);
    setRows(r);
    setConfirm(null);
  };

  async function handle(text: string) {
    setHeard(text);
    setConfirm(null);
    const intent = parseVoiceIntent(text);
    setBusy(true);
    try {
      switch (intent.kind) {
        case "ajuda":
          show("Exemplos do que você pode falar", EXAMPLES.map((e) => ({ title: e })));
          break;
        case "vencimentos": {
          const from = addDaysISO(intent.fromDays);
          const to = addDaysISO(intent.toDays);
          const { data, error } = await supabase
            .from("receivables")
            .select("id,description,due_date,amount,student_id,students(name,matricula)")
            .is("paid_at", null)
            .gte("due_date", from)
            .lte("due_date", to)
            .order("due_date")
            .limit(100);
          if (error) throw error;
          const total = (data ?? []).reduce((a, r) => a + Number(r.amount), 0);
          show(
            `Vencendo ${intent.label}: ${data?.length ?? 0} mensalidade(s) · ${brl(total)}`,
            (data ?? []).map((r: any) => ({
              title: `${r.students?.matricula ?? "—"} — ${r.students?.name ?? r.description}`,
              detail: `Vence ${fmtDate(r.due_date)} · ${brl(Number(r.amount))} · ${r.description}`,
              actionLabel: r.student_id ? "Abrir aluno" : undefined,
              onAction: r.student_id
                ? () => { onClose(); navigate({ to: "/alunos", search: { id: r.student_id } }); }
                : undefined,
            })),
          );
          break;
        }
        case "contas-pagar": {
          const { data, error } = await supabase
            .from("payables")
            .select("id,description,due_date,amount,supplier")
            .is("paid_at", null)
            .gte("due_date", addDaysISO(intent.fromDays))
            .lte("due_date", addDaysISO(intent.toDays))
            .order("due_date")
            .limit(100);
          if (error) throw error;
          const total = (data ?? []).reduce((a, r) => a + Number(r.amount), 0);
          show(
            `Contas a pagar ${intent.label}: ${data?.length ?? 0} · ${brl(total)}`,
            (data ?? []).map((r) => ({
              title: r.description,
              detail: `Vence ${fmtDate(r.due_date)} · ${brl(Number(r.amount))}${r.supplier ? ` · ${r.supplier}` : ""}`,
              actionLabel: "Abrir A Pagar",
              onAction: () => { onClose(); navigate({ to: "/pagar" }); },
            })),
          );
          break;
        }
        case "buscar-aluno": {
          const q = intent.query.trim();
          const digits = q.replace(/\D/g, "");
          let query = supabase.from("student_overview").select("id,name,matricula,status,valid_until").limit(30);
          query = digits && digits === q ? query.eq("matricula", Number(digits)) : query.ilike("name", `%${q}%`);
          const { data, error } = await query.order("name");
          if (error) throw error;
          show(
            `Alunos encontrados para “${q}”: ${data?.length ?? 0}`,
            (data ?? []).map((s) => ({
              title: `${s.matricula ?? "—"} — ${s.name ?? ""}`,
              detail: `Situação: ${s.status ?? "—"}${s.valid_until ? ` · válido até ${fmtDate(s.valid_until)}` : ""}`,
              actionLabel: "Abrir cadastro",
              onAction: s.id ? () => { onClose(); navigate({ to: "/alunos", search: { id: s.id! } }); } : undefined,
            })),
          );
          break;
        }
        case "abrir":
          show(`Abrir ${intent.label}?`, []);
          setConfirm({
            label: `Abrir ${intent.label}`,
            description: "Só abre a tela, não altera nenhum dado.",
            run: () => { onClose(); navigate({ to: intent.path as any }); },
          });
          break;
        case "cadastro-aluno": {
          const draft = parseVoiceStudentRegistration(intent.text);
          const fields = voiceDraftFields(draft);
          show("Cadastro de aluno por voz", [
            { title: draft.name ?? "Nome ainda não ouvido", detail: fields.length ? `Preenchido: ${fields.join(", ")}` : "Fale nome, rua, número, bairro, cidade, WhatsApp, CPF e RG." },
            ...(draft.address ? [{ title: draft.address, detail: draft.reference ? `Referência: ${draft.reference}` : undefined }] : []),
            ...(draft.whatsapp ? [{ title: `WhatsApp ${draft.whatsapp}` }] : []),
          ]);
          setConfirm({
            label: "Abrir cadastro preenchido",
            description: "Abre o formulário para você conferir. Nada é salvo sem você clicar em Salvar.",
            run: () => {
              try { sessionStorage.setItem("alt-voice-student-draft", JSON.stringify(draft)); } catch { /* sem storage */ }
              onClose();
              navigate({ to: "/alunos" });
            },
          });
          break;
        }
        case "treino":
          show("Montar treino por voz", [{ title: intent.text, detail: "Abre a prescrição para escolher o aluno e ditar os exercícios." }]);
          setConfirm({
            label: "Abrir prescrição de treinos",
            description: "Na tela de treinos, toque em “Montar treino por voz” e fale os exercícios.",
            run: () => { onClose(); navigate({ to: "/treinos" }); },
          });
          break;
        case "liberar-catraca":
          show("Liberar a catraca?", []);
          setConfirm({
            label: "Confirmar liberação",
            description: "Libera uma passagem agora, pela recepção quando você estiver no celular.",
            run: async () => {
              const result = await releaseTurnstileSmart(() => { openStudentScreen(); });
              toast.success(result.mode === "remote" && !result.confirmed
                ? "Pedido enviado; a recepção ainda não confirmou."
                : "Catraca liberada.");
              onClose();
            },
          });
          break;
        case "anuncio":
          show("Anunciar na academia?", [{ title: `“${intent.text}”` }]);
          setConfirm({
            label: "Confirmar anúncio",
            description: "Toca no alto-falante da academia, na voz das mensagens.",
            run: () => {
              window.dispatchEvent(new CustomEvent("alt-voice-announce", { detail: { text: intent.text } }));
              toast.success("Anúncio enviado para a academia.");
              onClose();
            },
          });
          break;
        case "aniversariantes": {
          const { data, error } = await supabase
            .from("students").select("id,name,matricula,birth_date")
            .not("birth_date", "is", null).neq("status", "inativo").order("name").limit(1000);
          if (error) throw error;
          const today = new Date(`${todayISO()}T12:00:00`);
          const list = (data ?? []).filter((s) => {
            if (!s.birth_date) return false;
            const b = new Date(`${s.birth_date}T12:00:00`);
            return intent.scope === "mes"
              ? b.getMonth() === today.getMonth()
              : b.getMonth() === today.getMonth() && b.getDate() === today.getDate();
          });
          show(`Aniversariantes ${intent.scope === "mes" ? "do mês" : "de hoje"}: ${list.length}`,
            list.map((s) => ({
              title: `${s.matricula} — ${s.name}`,
              detail: s.birth_date ? fmtDate(s.birth_date) : undefined,
              actionLabel: "Abrir aluno",
              onAction: () => { onClose(); navigate({ to: "/alunos", search: { id: s.id } }); },
            })));
          break;
        }
        case "caixa-hoje": {
          const start = `${todayISO()}T00:00:00`;
          const { data, error } = await supabase
            .from("cash_movements").select("type,amount,method,description,created_at")
            .gte("created_at", start).order("created_at", { ascending: false }).limit(200);
          if (error) throw error;
          const entradas = (data ?? []).filter((m) => m.type === "entrada").reduce((a, m) => a + Number(m.amount), 0);
          const saidas = (data ?? []).filter((m) => m.type === "saida").reduce((a, m) => a + Number(m.amount), 0);
          show(`Caixa de hoje: entrou ${brl(entradas)} · saiu ${brl(saidas)} · saldo do dia ${brl(entradas - saidas)}`,
            (data ?? []).slice(0, 30).map((m) => ({
              title: `${m.type === "entrada" ? "+" : "-"} ${brl(Number(m.amount))} · ${m.method}`,
              detail: m.description,
            })));
          break;
        }
        case "frequencia-hoje": {
          const start = `${todayISO()}T00:00:00`;
          const { data, error } = await supabase
            .from("attendance").select("student_id,direction,allowed,occurred_at,students(name,matricula)")
            .gte("occurred_at", start).order("occurred_at", { ascending: false }).limit(200);
          if (error) throw error;
          const entries = (data ?? []).filter((r) => r.allowed && r.direction === "entrada");
          const unique = new Set(entries.map((r) => r.student_id).filter(Boolean));
          show(`Hoje: ${entries.length} entrada(s) de ${unique.size} aluno(s)`,
            entries.slice(0, 40).map((r: any) => ({
              title: `${r.students?.matricula ?? "—"} — ${r.students?.name ?? "Aluno"}`,
              detail: new Date(r.occurred_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
            })));
          break;
        }
        case "sumidos": {
          const cutoff = addDaysISO(-intent.days);
          const [{ data: students, error: e1 }, { data: attendance, error: e2 }] = await Promise.all([
            supabase.from("students").select("id,name,matricula").eq("status", "ativo").order("name").limit(1000),
            supabase.from("attendance").select("student_id,occurred_at").eq("allowed", true)
              .gte("occurred_at", `${cutoff}T00:00:00`).limit(5000),
          ]);
          if (e1) throw e1;
          if (e2) throw e2;
          const seen = new Set((attendance ?? []).map((a) => a.student_id));
          const missing = (students ?? []).filter((s) => !seen.has(s.id));
          show(`Sem treinar há ${intent.days} dias ou mais: ${missing.length} aluno(s) ativo(s)`,
            missing.slice(0, 60).map((s) => ({
              title: `${s.matricula} — ${s.name}`,
              actionLabel: "Abrir aluno",
              onAction: () => { onClose(); navigate({ to: "/alunos", search: { id: s.id } }); },
            })));
          break;
        }
        default:
          show("Não entendi esse comando", [
            { title: `Ouvi: “${text}”`, detail: "Toque no microfone e tente um dos exemplos abaixo." },
            ...EXAMPLES.slice(0, 5).map((e) => ({ title: e })),
          ]);
      }
    } catch (e) {
      toast.error(errMsg(e));
      show("Não consegui buscar agora", [{ title: errMsg(e) }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] overflow-auto bg-black/70 p-3" role="dialog" aria-label="Agente de voz">
      <div className="mx-auto max-w-2xl rounded-2xl bg-[#111] p-4 text-white shadow-2xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-black"><Mic className="h-5 w-5 text-[#facc15]" /> Agente de voz</h2>
          <button type="button" onClick={onClose} className="rounded-lg border border-white/20 p-2" aria-label="Fechar">
            <X className="h-5 w-5" />
          </button>
        </div>
        <VoiceAgentButton
          label="Falar comando"
          hint="Ouvindo… fale, por exemplo: “quem está vencendo daqui a três dias?”"
          onFinal={(text) => void handle(text)}
          className="w-full p-4 text-lg"
          heardClassName="text-sm text-zinc-300"
        />
        {heard && <p className="mt-2 text-sm text-zinc-300">Comando: “{heard}”</p>}
        <h3 className="mt-4 text-base font-black">{busy ? "Buscando…" : title}</h3>
        <div className="mt-2 max-h-[45dvh] space-y-1.5 overflow-auto">
          {rows.map((row, i) => (
            <div key={i} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-semibold">{row.title}</p>
                {row.detail && <p className="truncate text-xs text-zinc-400">{row.detail}</p>}
              </div>
              {row.actionLabel && row.onAction && (
                <button type="button" onClick={row.onAction} className="shrink-0 rounded-md bg-[#facc15] px-2.5 py-1.5 text-xs font-black text-black">
                  {row.actionLabel}
                </button>
              )}
            </div>
          ))}
          {!rows.length && !confirm && (
            <div className="space-y-1 text-sm text-zinc-400">
              {EXAMPLES.map((e) => <p key={e}>• {e}</p>)}
            </div>
          )}
        </div>
        {confirm && (
          <div className="mt-3 rounded-xl border border-[#facc15]/50 bg-[#facc15]/10 p-3">
            <p className="text-sm text-zinc-200">{confirm.description}</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => { setBusy(true); try { await confirm.run(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); } }}
                className="flex-1 rounded-lg bg-[#facc15] p-3 font-black text-black disabled:opacity-60"
              >
                {confirm.label}
              </button>
              <button type="button" onClick={() => setConfirm(null)} className="rounded-lg border border-white/25 px-4 font-bold">
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

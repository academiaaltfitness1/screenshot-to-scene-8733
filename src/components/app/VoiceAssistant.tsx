import { useEffect, useRef, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Mic, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { parseVoiceFormCommand, parseVoiceIntent, parseVoiceStudentRegistration } from "@/lib/voice-agent";
import { todayISO } from "@/lib/access";
import { brl, errMsg, fmtDate } from "@/lib/format";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { clickVoiceButton } from "@/lib/voice-dom";
import { openStudentScreen } from "@/lib/tela-aluno";

// Agente de voz do administrador, SEM tela preta: uma barrinha flutuante
// sobre o sistema, ouvindo e mostrando a fala ao vivo. O comando abre a
// tela de verdade na hora ("faça um cadastro" abre o cadastro) e a fala
// seguinte já vai escrevendo nos campos abertos. Busca abre a tela
// correspondente e mostra o resultado numa caixinha sobre ela; só ação que
// altera dado de verdade (liberar catraca, anunciar) pede confirmação.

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

type VoiceMode = "geral" | "cadastro" | "treino";

function addDaysISO(days: number): string {
  const d = new Date(`${todayISO()}T12:00:00`);
  d.setDate(d.getDate() + days);
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

const EXAMPLES = [
  "Faça um cadastro (abre na hora; fale o campo e o valor: “nome do aluno…”, “CPF…”, “data de nascimento…”, “telefone…”) ",
  "Apague (limpa o campo) / Salva / Cancela / Volta na tela inicial",
  "Entra no botão mensagens (clica no botão pelo nome)",
  "Quem está vencendo daqui a três dias? / Quem vence amanhã?",
  "Quem está inadimplente?",
  "Procura o aluno José Antônio",
  "Abre contas a pagar / caixa / check-ins",
  "Aniversariantes de hoje",
  "Quanto entrou no caixa hoje?",
  "Quem treinou hoje? / Quem está sumido há 15 dias?",
  "Monta um treino (abre a prescrição e você dita os exercícios)",
  "Fala na academia: guardem os pesos",
  "Libera a catraca",
];

export function VoiceAssistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [heard, setHeard] = useState("");
  const [status, setStatus] = useState("Ouvindo… fale um comando. Ex.: “faça um cadastro”.");
  const [title, setTitle] = useState("");
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<VoiceMode>("geral");
  const modeRef = useRef<VoiceMode>("geral");
  modeRef.current = mode;
  const confirmRef = useRef<PendingConfirm | null>(null);
  confirmRef.current = confirm;
  // Comando já executado na fala parcial: a frase final igual não repete.
  // Este hook fica ANTES do retorno de fechado: hook depois de retorno
  // condicional muda a contagem de hooks ao abrir e o React quebra a tela
  // (era por isso que clicar em VOZ não carregava o agente).
  const interimDoneRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });

  // Cadastro salvo/cancelado na tela: o agente volta ao modo geral.
  useEffect(() => {
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<{ status?: string; message?: string }>).detail;
      if (detail?.status === "saved") {
        setMode("geral");
        setStatus("Cadastro salvo. Pode falar outro comando.");
      } else if (detail?.status === "cancelled") {
        setMode("geral");
        setStatus("Cadastro cancelado, nada foi salvo. Pode falar outro comando.");
      } else if (detail?.status === "home") {
        setMode("geral");
        setStatus("Voltei para a tela inicial. Pode falar outro comando.");
      } else if (detail?.status === "error") {
        setStatus(`Não salvou: ${detail.message ?? "confira a tela"}. Continue falando ou diga “pode cancelar”.`);
      }
    };
    const onStatus = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message;
      if (message) setStatus(message);
    };
    window.addEventListener("alt-voice-student-form-result", onResult);
    window.addEventListener("alt-voice-status", onStatus);
    return () => {
      window.removeEventListener("alt-voice-student-form-result", onResult);
      window.removeEventListener("alt-voice-status", onStatus);
    };
  }, []);

  // Ao abrir, a barrinha aparece na hora já ouvindo (o botão Falar tem
  // autoStart); se o microfone estiver bloqueado, o aviso fica aqui.
  useEffect(() => {
    if (open) {
      setHeard("");
      setStatus("Ouvindo… fale um comando. Ex.: “faça um cadastro”.");
    }
  }, [open]);

  if (!open) return null;

  const show = (t: string, r: ResultRow[]) => {
    setTitle(t);
    setRows(r);
    setConfirm(null);
  };
  const clearPanel = () => { setTitle(""); setRows([]); setConfirm(null); };
  const dispatchForm = (text: string, interim = false) =>
    window.dispatchEvent(new CustomEvent("alt-voice-student-form", { detail: { type: "dictate", text, interim } }));

  function handleInterim(text: string) {
    setHeard(text);
    // Autonomia instantânea: assim que ele fala, já troca de tela, já
    // escreve, já salva — sem esperar terminar a frase.
    if (confirmRef.current && /^(pode|sim|confirma|confirmar|isso)$/i.test(text.trim())) {
      void handle(text);
      return;
    }
    if (modeRef.current === "cadastro") {
      const intent = parseVoiceIntent(text);
      const explicitOther = ["abrir", "inicio", "vencimentos", "contas-pagar", "liberar-catraca", "anuncio"].includes(intent.kind)
        && !/^(volta|voltar)/i.test(text.trim());
      if (explicitOther) {
        const key = `interim:${intent.kind}:${text.trim().toLowerCase()}`;
        if (interimDoneRef.current.key !== key) {
          interimDoneRef.current = { key, at: Date.now() };
          setMode("geral");
          void handle(text);
        }
        return;
      }
      // Campo, valor, apague, salva, cancela, botão: o formulário executa
      // na hora, já na fala parcial, mostrando na tela.
      dispatchForm(text, true);
      return;
    }
    if (modeRef.current === "treino") return;
    const intent = parseVoiceIntent(text);
    const instant = ["cadastro-aluno", "treino", "abrir", "inicio", "voltar", "clicar-botao", "liberar-catraca"].includes(intent.kind);
    if (instant) {
      const key = `interim:${intent.kind}:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      interimDoneRef.current = { key, at: Date.now() };
      void handle(text);
    }
  }

  async function handle(text: string) {
    setHeard(text);
    const formCommand = parseVoiceFormCommand(text);
    // Frase final igual ao comando que já executou na fala parcial: não repete.
    const intentEarly = parseVoiceIntent(text);
    const interimKey = `interim:${intentEarly.kind}:${text.trim().toLowerCase()}`;
    if (modeRef.current === "geral" && interimDoneRef.current.key === interimKey
        && Date.now() - interimDoneRef.current.at < 4000
        && ["cadastro-aluno", "treino", "abrir", "inicio", "voltar", "clicar-botao", "liberar-catraca"].includes(intentEarly.kind)) {
      return;
    }

    // Confirmação falada de ação pendente ("confirma", "pode salvar").
    if (confirmRef.current && (formCommand?.kind === "salvar" || /^(pode|sim|confirma|confirmar|isso)$/i.test(text.trim()))) {
      const pending = confirmRef.current;
      setConfirm(null);
      setBusy(true);
      try { await pending.run(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
      return;
    }
    if (confirmRef.current && formCommand?.kind === "cancelar") {
      setConfirm(null);
      setStatus("Cancelado. Pode falar outro comando.");
      return;
    }

    // Com o cadastro aberto, a fala escreve nos campos; salvar/cancelar/
    // corrigir obedecem na tela. Só um comando explícito de abrir outra
    // tela ou buscar sai do cadastro.
    if (modeRef.current === "cadastro") {
      const intent = parseVoiceIntent(text);
      const explicitOther = !formCommand && ["abrir", "vencimentos", "contas-pagar", "liberar-catraca", "anuncio"].includes(intent.kind);
      if (!explicitOther) {
        dispatchForm(text);
        if (!formCommand) {
          setStatus("Escrevendo no cadastro… fale o nome do campo (“CPF”, “telefone”), ou diga “apague”, “salva”, “cancela”.");
        }
        return;
      }
      setMode("geral");
    }

    // Com a prescrição aberta, a fala monta os exercícios na ficha.
    if (modeRef.current === "treino") {
      const intent = parseVoiceIntent(text);
      const explicitOther = !formCommand && ["abrir", "cadastro-aluno", "vencimentos", "contas-pagar", "liberar-catraca", "anuncio"].includes(intent.kind);
      if (!explicitOther) {
        if (formCommand?.kind === "cancelar" || formCommand?.kind === "fechar") {
          setMode("geral");
          setStatus("Parei de montar treino por voz. A ficha continua na tela para conferir.");
          return;
        }
        window.dispatchEvent(new CustomEvent("alt-voice-workout", {
          detail: { type: formCommand?.kind === "salvar" ? "salvar" : "dictate", text },
        }));
        setStatus(formCommand?.kind === "salvar"
          ? "Salvando a ficha… o aluno já visualiza no aplicativo."
          : "Montando na ficha… continue falando os exercícios, ou diga “pode salvar”.");
        return;
      }
      setMode("geral");
    }

    // Fora de formulário: "apague" limpa o resultado; "salva"/"cancela"
    // clicam no botão visível com esse nome, na hora.
    if (formCommand?.kind === "apagar-atual") {
      clearPanel();
      setStatus("Apaguei o resultado. Pode falar outro comando.");
      return;
    }
    if (formCommand?.kind === "salvar" || formCommand?.kind === "cancelar") {
      const clicked = clickVoiceButton(formCommand.kind === "salvar" ? "salvar" : "cancelar");
      setStatus(clicked ? `Cliquei em “${clicked}”.` : "Não achei esse botão nesta tela. Abra o cadastro ou fale outro comando.");
      return;
    }

    const intent = parseVoiceIntent(text);
    setBusy(true);
    try {
      switch (intent.kind) {
        case "ajuda":
          show("Exemplos do que você pode falar", EXAMPLES.map((e) => ({ title: e })));
          setStatus("Fale um comando.");
          break;
        case "cadastro-aluno": {
          // Abre a tela de cadastro NA HORA; a fala seguinte escreve nela.
          clearPanel();
          setMode("cadastro");
          setStatus("Cadastro aberto. Fale o campo e o valor: “nome do aluno…”, “CPF…”, “data de nascimento…”, “telefone…” — o foco muda na hora e escreve. “Apague” limpa, “salva” salva, “cancela” fecha.");
          if (pathname !== "/alunos") {
            try {
              sessionStorage.setItem("alt-voice-student-draft", JSON.stringify(parseVoiceStudentRegistration(intent.text)));
            } catch { /* sem storage */ }
            navigate({ to: "/alunos" });
          }
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("alt-voice-open-student-form", { detail: { text: intent.text } }));
          }, pathname === "/alunos" ? 0 : 450);
          break;
        }
        case "treino": {
          clearPanel();
          setMode("treino");
          setStatus("Prescrição aberta. Escolha o aluno e dite os exercícios — vão entrando na ficha. Termine com “pode salvar”.");
          navigate({ to: "/treinos" });
          break;
        }
        case "abrir":
          clearPanel();
          navigate({ to: intent.path as any });
          setStatus(`Abri ${intent.label}. Pode falar outro comando.`);
          break;
        case "inicio":
          clearPanel();
          navigate({ to: "/painel" });
          setStatus("Tela inicial. Pode falar outro comando.");
          break;
        case "voltar":
          clearPanel();
          window.history.back();
          setStatus("Voltei. Pode falar outro comando.");
          break;
        case "clicar-botao": {
          const clicked = clickVoiceButton(intent.label);
          setStatus(clicked ? `Cliquei em “${clicked}”.` : `Não achei o botão “${intent.label}” nesta tela.`);
          if (!clicked) show("Botão não achado", [{ title: `Procurei “${intent.label}” nesta tela e não achei.`, detail: "Fale o nome como está escrito no botão." }]);
          break;
        }
        case "vencimentos": {
          navigate({ to: "/receber" });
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
              onAction: r.student_id ? () => navigate({ to: "/alunos", search: { id: r.student_id } }) : undefined,
            })),
          );
          setStatus("Abri Contas a Receber com o resultado aqui embaixo.");
          break;
        }
        case "contas-pagar": {
          navigate({ to: "/pagar" });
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
            })),
          );
          setStatus("Abri Contas a Pagar com o resultado aqui embaixo.");
          break;
        }
        case "buscar-aluno": {
          const q = intent.query.trim();
          const digits = q.replace(/\D/g, "");
          let query = supabase.from("student_overview").select("id,name,matricula,status,valid_until").limit(30);
          query = digits && digits === q ? query.eq("matricula", Number(digits)) : query.ilike("name", `%${q}%`);
          const { data, error } = await query.order("name");
          if (error) throw error;
          if (data?.length === 1 && data[0].id) {
            clearPanel();
            navigate({ to: "/alunos", search: { id: data[0].id } });
            setStatus(`Abri o cadastro de ${data[0].matricula} — ${data[0].name}.`);
            break;
          }
          navigate({ to: "/alunos" });
          show(
            `Alunos encontrados para “${q}”: ${data?.length ?? 0}`,
            (data ?? []).map((s) => ({
              title: `${s.matricula ?? "—"} — ${s.name ?? ""}`,
              detail: `Situação: ${s.status ?? "—"}${s.valid_until ? ` · válido até ${fmtDate(s.valid_until)}` : ""}`,
              actionLabel: "Abrir cadastro",
              onAction: s.id ? () => navigate({ to: "/alunos", search: { id: s.id! } }) : undefined,
            })),
          );
          setStatus("Abri Alunos com o resultado aqui embaixo.");
          break;
        }
        case "liberar-catraca":
          show("Liberar a catraca?", []);
          setStatus("Diga “confirma” ou toque em Confirmar.");
          setConfirm({
            label: "Confirmar liberação",
            description: "Libera uma passagem agora, pela recepção quando você estiver no celular.",
            run: async () => {
              const result = await releaseTurnstileSmart(() => { openStudentScreen(); });
              toast.success(result.mode === "remote" && !result.confirmed
                ? "Pedido enviado; a recepção ainda não confirmou."
                : "Catraca liberada.");
              clearPanel();
              setStatus("Catraca liberada. Pode falar outro comando.");
            },
          });
          break;
        case "anuncio":
          show("Anunciar na academia?", [{ title: `“${intent.text}”` }]);
          setStatus("Diga “confirma” ou toque em Confirmar.");
          setConfirm({
            label: "Confirmar anúncio",
            description: "Toca no alto-falante da academia, na voz das mensagens.",
            run: () => {
              window.dispatchEvent(new CustomEvent("alt-voice-announce", { detail: { text: intent.text } }));
              toast.success("Anúncio enviado para a academia.");
              clearPanel();
              setStatus("Anúncio enviado. Pode falar outro comando.");
            },
          });
          break;
        case "aniversariantes": {
          navigate({ to: "/alunos" });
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
              onAction: () => navigate({ to: "/alunos", search: { id: s.id } }),
            })));
          setStatus("Abri Alunos com os aniversariantes aqui embaixo.");
          break;
        }
        case "caixa-hoje": {
          navigate({ to: "/caixa" });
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
          setStatus("Abri o Caixa com o resumo aqui embaixo.");
          break;
        }
        case "frequencia-hoje": {
          navigate({ to: "/frequencia" });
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
          setStatus("Abri a Frequência com quem treinou hoje aqui embaixo.");
          break;
        }
        case "sumidos": {
          navigate({ to: "/frequencia" });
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
              onAction: () => navigate({ to: "/alunos", search: { id: s.id } }),
            })));
          setStatus("Abri a Frequência com os sumidos aqui embaixo.");
          break;
        }
        default:
          show("Não entendi esse comando", [
            { title: `Ouvi: “${text}”`, detail: "Tente um dos exemplos." },
            ...EXAMPLES.slice(0, 5).map((e) => ({ title: e })),
          ]);
          setStatus("Não entendi. Fale de novo, por exemplo: “faça um cadastro”.");
      }
    } catch (e) {
      toast.error(errMsg(e));
      show("Não consegui buscar agora", [{ title: errMsg(e) }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed bottom-3 left-1/2 z-[70] w-[min(96vw,44rem)] -translate-x-1/2"
      role="dialog"
      aria-label="Agente de voz"
    >
      {(title || rows.length > 0 || confirm) && (
        <div className="mb-2 max-h-[38dvh] overflow-auto rounded-2xl border border-[#facc15]/50 bg-zinc-950/95 p-3 text-white shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-black">{busy ? "Buscando…" : title}</h3>
            <button type="button" onClick={clearPanel} className="rounded-md border border-white/20 p-1" aria-label="Fechar resultado">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 space-y-1.5">
            {rows.map((row, i) => (
              <div key={i} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{row.title}</p>
                  {row.detail && <p className="truncate text-xs text-zinc-400">{row.detail}</p>}
                </div>
                {row.actionLabel && row.onAction && (
                  <button type="button" onClick={row.onAction} className="shrink-0 rounded-md bg-[#facc15] px-2.5 py-1.5 text-xs font-black text-black">
                    {row.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
          {confirm && (
            <div className="mt-2 rounded-xl border border-[#facc15]/50 bg-[#facc15]/10 p-3">
              <p className="text-sm text-zinc-200">{confirm.description}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => { const pending = confirm; setConfirm(null); setBusy(true); try { await pending.run(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); } }}
                  className="flex-1 rounded-lg bg-[#facc15] p-2.5 font-black text-black disabled:opacity-60"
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
      )}
      <div className="flex items-center gap-2 rounded-2xl border border-[#facc15]/60 bg-zinc-950/95 p-2 text-white shadow-2xl">
        <Mic className="ml-1 h-5 w-5 shrink-0 text-[#facc15]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{heard ? `“${heard}”` : "Agente de voz"}</p>
          <p className="text-xs leading-tight text-zinc-300">{status}</p>
        </div>
        <VoiceAgentButton
          label="Falar"
          autoStart
          onError={(message) => setStatus(message)}
          onInterim={handleInterim}
          onFinal={(text) => void handle(text)}
          className="min-h-11 shrink-0 px-4 text-base"
          heardClassName="hidden"
        />
        <button
          type="button"
          onClick={() => { setMode("geral"); clearPanel(); onClose(); }}
          className="shrink-0 rounded-lg border border-white/20 p-2.5"
          aria-label="Fechar agente de voz"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

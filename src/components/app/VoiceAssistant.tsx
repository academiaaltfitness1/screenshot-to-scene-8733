import { useEffect, useRef, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Mic, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { parseVoiceFormCommand, parseVoiceIntent, parseVoiceStudentRegistration } from "@/lib/voice-agent";
import { todayISO } from "@/lib/access";
import { brl, errMsg, fmtDate } from "@/lib/format";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { clickVoiceButton, closeOpenVoiceScreens, handleVoiceOnScreen, type VoiceScreenResult } from "@/lib/voice-dom";
import { openStudentScreen } from "@/lib/tela-aluno";
import { applyGymVoiceVolumeCommand } from "@/components/app/GymMessages";
import { onSyncEvent, sendSyncEvent, sendSyncEventAsync, startAdminSync } from "@/lib/admin-sync";
import { useStaff } from "@/hooks/use-staff";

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
  "Em qualquer tela, fale o que está vendo: “modalidade musculação”, “plano mensal”, “valor setenta”",
  "Próximo / Volta (anda pelos campos) · Salva / Cancela / Excluir / nome do botão (“matrícula”, “lançar”)",
  "O que tem na tela? (lista os campos e botões que dá para falar)",
  "Apague (limpa o campo) / Volta na tela inicial",
  "Entra no botão mensagens (clica no botão pelo nome)",
  "Quem está vencendo daqui a três dias? / Quem vence amanhã?",
  "Quem está inadimplente?",
  "Procura o aluno José Antônio",
  "Fale o menu ou a tela pelo nome: “financeiro”, “aplicativos”, “controle”, “cadastro de aluno”, “cadastro de matrículas”, “contas a pagar”",
  "Aniversariantes de hoje",
  "Quanto entrou no caixa hoje?",
  "Quem treinou hoje? / Quem está sumido há 15 dias?",
  "Monta um treino (abre a prescrição e você dita os exercícios)",
  "Fala na academia: guardem os pesos",
  "Aumenta o volume da voz / Diminui o volume da voz / Volume da voz em duzentos",
  "Libera a catraca",
];

export function VoiceAssistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { staff } = useStaff();
  const isAdminRef = useRef(false);
  isAdminRef.current = !!staff?.isAdmin;
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [heard, setHeard] = useState("");
  const [status, setStatus] = useState("Ouvindo… fale um comando.");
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
  // Espelho celular <-> recepção: o comando de voz do administrador num
  // aparelho abre/preenche a mesma tela no outro ao mesmo tempo.
  const mirroringRef = useRef(false);
  const seenMirrorRef = useRef<Set<string>>(new Set());
  // Confirmação do espelho: comando final sem ack em 5s avisa na barrinha
  // que o outro aparelho não confirmou (recepção fechada/desligada), em
  // vez de fingir que espelhou.
  const pendingMirrorRef = useRef<Map<string, number>>(new Map());
  const handleRef = useRef<(text: string, fromInterim?: boolean, mirror?: boolean) => Promise<void>>(
    async () => undefined,
  );
  const handleInterimRef = useRef<(text: string, mirror?: boolean) => void>(() => undefined);

  function broadcastVoiceMirror(text: string, interim: boolean) {
    if (mirroringRef.current || !isAdminRef.current) return;
    try {
      if (sessionStorage.getItem("alt-monitor-aluno") === "1") return;
    } catch { /* segue */ }
    startAdminSync();
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const payload = { id, text, interim };
    // Canal ainda conectando/reconectando: não perde o comando no vazio,
    // espera o canal e reenvia (era um caminho do espelho não chegar).
    if (!sendSyncEvent("voice-screen", payload)) {
      void sendSyncEventAsync("voice-screen", payload);
    }
    if (!interim) {
      const timer = window.setTimeout(() => {
        pendingMirrorRef.current.delete(id);
        setStatus("O outro aparelho não confirmou o espelho. Confira se o ALT está aberto na recepção.");
      }, 5000);
      pendingMirrorRef.current.set(id, timer);
    }
  }

  useEffect(() => {
    startAdminSync();
    const off = onSyncEvent("voice-screen", (payload) => {
      if (!isAdminRef.current) return;
      try {
        if (sessionStorage.getItem("alt-monitor-aluno") === "1") return;
      } catch { /* segue */ }
      const id = String(payload["id"] ?? "");
      const text = String(payload["text"] ?? "");
      if (!id || !text || seenMirrorRef.current.has(id)) return;
      seenMirrorRef.current.add(id);
      if (seenMirrorRef.current.size > 200) {
        seenMirrorRef.current = new Set([...seenMirrorRef.current].slice(-100));
      }
      // Executa igual aqui, sem reenviar (sem eco) e sem ação em dobro:
      // salvar/catraca/anúncio/excluir são barrados dentro do handle.
      // A barrinha abre aqui também, igual à do aparelho que falou.
      window.dispatchEvent(new CustomEvent("alt-voice-mirror-open"));
      if (payload["interim"]) handleInterimRef.current(text, true);
      else void handleRef.current(text, false, true);
      sendSyncEvent("voice-screen-ack", { id });
    });
    const offAck = onSyncEvent("voice-screen-ack", (payload) => {
      const id = String(payload["id"] ?? "");
      const timer = pendingMirrorRef.current.get(id);
      if (timer == null) return;
      window.clearTimeout(timer);
      pendingMirrorRef.current.delete(id);
      setStatus("Espelhado no outro aparelho.");
    });
    return () => { off(); offAck(); };
  }, []);

  // Cadastro salvo/cancelado na tela: o agente volta ao modo geral.
  useEffect(() => {
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<{ status?: string; message?: string }>).detail;
      if (detail?.status === "saved") {
        setMode("geral");
        setStatus("Cadastro salvo.");
      } else if (detail?.status === "cancelled") {
        setMode("geral");
        setStatus("Cadastro cancelado.");
      } else if (detail?.status === "home") {
        setMode("geral");
        setStatus("Tela inicial.");
      } else if (detail?.status === "error") {
        setStatus(`Não salvou: ${detail.message ?? "confira a tela"}.`);
      }
    };
    const onStatus = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message;
      if (message) setStatus(message);
    };
    // Cadastro de aluno aberto (por voz, pelo botão ou espelhado): a fala
    // vai para o formulário, um caminho só escrevendo nos campos. Antes,
    // aberto pelo botão, a barrinha seguia em modo geral e escrevia por
    // cima pelo caminho genérico — trocar de campo apagava o anterior.
    const onFormOpen = () => setMode("cadastro");
    const onFormClosed = () => {
      if (modeRef.current === "cadastro") setMode("geral");
    };
    window.addEventListener("alt-voice-student-form-result", onResult);
    window.addEventListener("alt-voice-status", onStatus);
    window.addEventListener("alt-voice-student-form-open", onFormOpen);
    window.addEventListener("alt-voice-student-form-closed", onFormClosed);
    return () => {
      window.removeEventListener("alt-voice-student-form-result", onResult);
      window.removeEventListener("alt-voice-status", onStatus);
      window.removeEventListener("alt-voice-student-form-open", onFormOpen);
      window.removeEventListener("alt-voice-student-form-closed", onFormClosed);
    };
  }, []);

  // Ao abrir, a barrinha aparece na hora já ouvindo (o botão Falar tem
  // autoStart); se o microfone estiver bloqueado, o aviso fica aqui.
  useEffect(() => {
    if (open) {
      setHeard("");
      setStatus("Ouvindo… fale um comando.");
    }
  }, [open]);

  // SEM retorno antecipado aqui: com a barrinha fechada na recepção, o
  // espelho do celular caía nas funções vazias iniciais e nenhuma tela
  // abria lá. As funções abaixo precisam existir sempre; só a barrinha
  // visual espera o "open", lá no fim.
  const show = (t: string, r: ResultRow[]) => {
    setTitle(t);
    setRows(r);
    setConfirm(null);
  };
  const clearPanel = () => { setTitle(""); setRows([]); setConfirm(null); };
  const dispatchForm = (text: string, interim = false) =>
    window.dispatchEvent(new CustomEvent("alt-voice-student-form", { detail: { type: "dictate", text, interim } }));

  // Comando sobre a tela aberta: campo/botão pelo nome, próximo, volta,
  // salvar, cancelar, excluir (com confirmação). Mostra na barrinha.
  async function applyScreenVoice(text: string, interim = false): Promise<boolean> {
    const result: VoiceScreenResult = await handleVoiceOnScreen(text, { interim });
    if (!result.handled) return false;
    if (result.rows) show(result.title ?? "Nesta tela", result.rows);
    if (result.confirm) {
      show(result.title ?? "Confirmar?", []);
      setConfirm({
        label: result.confirm.label,
        description: result.confirm.description,
        run: () => {
          result.confirm?.run();
          clearPanel();
          setStatus("Feito. Confira na tela.");
        },
      });
    }
    if (result.status) setStatus(result.status);
    return true;
  }

  // Uma tela de cada vez: pediu outra, fecha a que estava na frente
  // (mensagens, música, cadastro) antes de abrir a outra.
  const closeScreensBeforeOpen = async (keep?: "mensagens" | "musica") => {
    clearPanel();
    await closeOpenVoiceScreens(keep);
  };

  function handleInterim(text: string, mirror = false) {
    mirroringRef.current = mirror;
    try {
      handleInterimInner(text, mirror);
    } finally {
      mirroringRef.current = false;
    }
  }
  handleInterimRef.current = handleInterim;

  function handleInterimInner(text: string, mirror = false) {
    if (!mirror) broadcastVoiceMirror(text, true);
    setHeard(text);
    // "Fecha a tela/mensagem/cadastro": fecha o que está aberto e volta,
    // sem fechar o cadastro atrás da mensagem nem empilhar tela.
    if (parseVoiceFormCommand(text)?.kind === "fechar") {
      const key = `interim:fechar:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      interimDoneRef.current = { key, at: Date.now() };
      void handle(text, true, mirror);
      return;
    }
    // Autonomia instantânea: assim que ele fala, já troca de tela, já
    // escreve, já salva — sem esperar terminar a frase.
    if (confirmRef.current && /^(pode|sim|confirma|confirmar|isso)$/i.test(text.trim())) {
      void handle(text, true, mirror);
      return;
    }
    // Volume da voz vale em qualquer modo, sem sair do cadastro/treino:
    // falou, já ajusta e confirma na barrinha.
    if (parseVoiceIntent(text).kind === "volume-voz") {
      const key = `interim:volume-voz:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      interimDoneRef.current = { key, at: Date.now() };
      void handle(text, true, mirror);
      return;
    }
    if (modeRef.current === "cadastro") {
      const intent = parseVoiceIntent(text);
      const explicitOther = ["abrir", "abrir-menu", "clicar-botao", "inicio", "vencimentos", "contas-pagar", "liberar-catraca", "anuncio"].includes(intent.kind)
        && !/^(volta|voltar)/i.test(text.trim());
      if (explicitOther) {
        const key = `interim:${intent.kind}:${text.trim().toLowerCase()}`;
        if (interimDoneRef.current.key !== key) {
          interimDoneRef.current = { key, at: Date.now() };
          setMode("geral");
          void handle(text, true, mirror);
        }
        return;
      }
      // Campo, valor, apague, salva, cancela, botão: o formulário executa
      // na hora, já na fala parcial, mostrando na tela.
      dispatchForm(text, true);
      return;
    }
    if (modeRef.current === "treino") return;
    // Tela aberta manda: "próximo", "volta", "salva", "cancela" e o nome
    // do campo executam já na fala parcial, uma vez só por fala.
    const plainInterim = text.trim().toLowerCase();
    if (/^(próximo|proximo|próxima|proxima|seguinte|volta|voltar|anterior|salva|salvar|cancela|cancelar|fecha|fechar)$/.test(plainInterim)) {
      const key = `interim:tela:${plainInterim}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      interimDoneRef.current = { key, at: Date.now() };
      void applyScreenVoice(text, true).then((handled) => {
        if (!handled && (plainInterim === "volta" || plainInterim === "voltar")) void handle(text, true, mirror);
      });
      return;
    }
    const intent = parseVoiceIntent(text);
    // Nome do campo falado já foca nele na fala parcial ("modalidade…",
    // "valor…"); o valor entra quando a frase fecha.
    if (intent.kind === "desconhecido") {
      const key = `interim:campo:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key !== key) {
        interimDoneRef.current = { key, at: Date.now() };
        void applyScreenVoice(text, true);
      }
      return;
    }
    const instant = ["cadastro-aluno", "treino", "abrir", "abrir-menu", "inicio", "voltar", "clicar-botao", "liberar-catraca"].includes(intent.kind);
    if (instant) {
      const key = `interim:${intent.kind}:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      interimDoneRef.current = { key, at: Date.now() };
      void handle(text, true, mirror);
    }
  }

  async function handle(text: string, fromInterim = false, mirror = false) {
    mirroringRef.current = mirror;
    try {
      await handleInner(text, fromInterim, mirror);
    } finally {
      mirroringRef.current = false;
    }
  }
  handleRef.current = handle;

  async function handleInner(text: string, fromInterim = false, mirror = false) {
    if (!mirror && !fromInterim) broadcastVoiceMirror(text, false);
    setHeard(text);
    const formCommand = parseVoiceFormCommand(text);
    // Frase final igual ao comando que já executou na fala parcial: não repete.
    const intentEarly = parseVoiceIntent(text);
    const interimKey = `interim:${intentEarly.kind}:${text.trim().toLowerCase()}`;
    // A trava é só para a frase FINAL repetir o que a parcial já fez.
    // Sem o fromInterim, a própria parcial caía na trava e nada abria:
    // ele falava, digitava embaixo e nenhuma tela entrava.
    if (!fromInterim && interimDoneRef.current.key === interimKey
        && Date.now() - interimDoneRef.current.at < 4000
        && (intentEarly.kind === "volume-voz"
          || (modeRef.current === "geral"
            && ["cadastro-aluno", "treino", "abrir", "abrir-menu", "inicio", "voltar", "clicar-botao", "liberar-catraca"].includes(intentEarly.kind)))) {
      // Consome a trava: repetir o mesmo comando em seguida (ex.: subir
      // o volume mais um passo) volta a funcionar.
      interimDoneRef.current = { key: "", at: 0 };
      return;
    }

    // "Fecha a tela", "fecha mensagem", "fecha cadastro": fecha a tela
    // aberta e volta. Uma de cada vez, nada empilhado travando.
    if (formCommand?.kind === "fechar") {
      const key = `interim:fechar:${text.trim().toLowerCase()}`;
      if (!fromInterim && interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) {
        interimDoneRef.current = { key: "", at: 0 };
        return;
      }
      setMode("geral");
      await closeScreensBeforeOpen();
      setStatus("Fechei a tela.");
      return;
    }

    // Volume das mensagens faladas: ajusta a configuração das Mensagens
    // (sincroniza celular/recepção), confirma o valor na tela e não sai
    // do cadastro/treino aberto.
    if (intentEarly.kind === "volume-voz") {
      if (mirror) return; // configuração já sincroniza entre aparelhos
      const { volume, previous } = applyGymVoiceVolumeCommand(intentEarly);
      const message = volume === previous
        ? `Volume da voz já está em ${volume}%${volume >= 600 ? " (máximo)" : volume <= 0 ? " (mínimo)" : ""}.`
        : `Volume da voz em ${volume}%.`;
      show(message, [{
        title: message,
        detail: "Vale para as mensagens faladas na academia. 400% é a altura aprovada.",
      }]);
      setStatus(message);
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
      setStatus("Cancelado.");
      return;
    }

    // Com o cadastro aberto, a fala escreve nos campos; salvar/cancelar/
    // corrigir obedecem na tela. Só um comando explícito de abrir outra
    // tela ou buscar sai do cadastro.
    if (modeRef.current === "cadastro") {
      const intent = parseVoiceIntent(text);
      const explicitOther = !formCommand && ["abrir", "abrir-menu", "clicar-botao", "inicio", "vencimentos", "contas-pagar", "liberar-catraca", "anuncio"].includes(intent.kind);
      if (!explicitOther) {
        if (mirror && formCommand?.kind === "salvar") {
          // Quem falou já salvou de verdade; aqui o espelho só fecha o
          // formulário, para não cadastrar o aluno duas vezes.
          dispatchForm("cancela");
          setMode("geral");
          setStatus("Cadastro salvo no outro aparelho.");
          return;
        }
        if (mirror && formCommand?.kind === "excluir") return;
        dispatchForm(text);
        if (!formCommand) {
          setStatus("Escrevendo no cadastro… fale o campo.");
        }
        return;
      }
      setMode("geral");
    }

    // Com a prescrição aberta, a fala monta os exercícios na ficha.
    if (modeRef.current === "treino") {
      const intent = parseVoiceIntent(text);
      const explicitOther = !formCommand && ["abrir", "abrir-menu", "clicar-botao", "cadastro-aluno", "inicio", "vencimentos", "contas-pagar", "liberar-catraca", "anuncio"].includes(intent.kind);
      if (!explicitOther) {
        if (formCommand?.kind === "cancelar" || formCommand?.kind === "fechar") {
          setMode("geral");
          setStatus("Treino por voz parado. Confira a ficha.");
          return;
        }
        if (mirror && formCommand?.kind === "salvar") {
          setStatus("Treino salvo no outro aparelho.");
          return;
        }
        window.dispatchEvent(new CustomEvent("alt-voice-workout", {
          detail: { type: formCommand?.kind === "salvar" ? "salvar" : "dictate", text },
        }));
        setStatus(formCommand?.kind === "salvar" ? "Salvando a ficha…" : "Montando na ficha…");
        return;
      }
      setMode("geral");
    }

    // Fora de formulário, a tela aberta manda: "próximo" e "volta" andam
    // pelos campos visíveis; "salva"/"cancela"/"fecha"/"excluir" clicam
    // no botão da tela pelo nome (excluir pede confirmação). "Apague"
    // limpa o campo em que ele está; sem campo, limpa o resultado.
    if (
      formCommand &&
      ["proximo-campo", "campo-anterior", "salvar", "cancelar", "fechar", "excluir", "apagar-atual"].includes(formCommand.kind)
    ) {
      const key = `interim:tela:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      if (mirror && formCommand.kind === "excluir") return;
      if (await applyScreenVoice(text)) return;
      if (formCommand.kind === "apagar-atual") {
        clearPanel();
        setStatus("Apaguei o resultado.");
      }
      return;
    }
    if (formCommand?.kind === "voltar") {
      // Com janela/campo aberto, "volta" é o campo anterior; senão, tela.
      const key = `interim:tela:${text.trim().toLowerCase()}`;
      if (interimDoneRef.current.key === key && Date.now() - interimDoneRef.current.at < 4000) return;
      if (await applyScreenVoice(text)) return;
    }

    const intent = parseVoiceIntent(text);
    if (mirror && ["liberar-catraca", "anuncio"].includes(intent.kind)) return;
    setBusy(true);
    try {
      switch (intent.kind) {
        case "ajuda":
          show("Exemplos do que você pode falar", EXAMPLES.map((e) => ({ title: e })));
          setStatus("Fale um comando.");
          break;
        case "cadastro-aluno": {
          // Abre a tela de cadastro NA HORA; a fala seguinte escreve nela.
          // Fecha mensagens/música que estavam na frente: uma por vez.
          await closeScreensBeforeOpen();
          setMode("cadastro");
          setStatus("Cadastro aberto. Fale o campo e o valor.");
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
          await closeScreensBeforeOpen();
          setMode("treino");
          setStatus("Prescrição aberta. Dite os exercícios.");
          navigate({ to: "/treinos" });
          break;
        }
        case "abrir-menu": {
          await closeScreensBeforeOpen();
          const clicked = clickVoiceButton(intent.label);
          setStatus(clicked
            ? `Menu ${intent.label} aberto. Fale o item.`
            : `Não achei o menu ${intent.label} nesta tela.`);
          if (!clicked) show("Menu não achado", [{ title: `Procurei o menu “${intent.label}” e não achei.`, detail: "Ele fica na barra de cima do sistema." }]);
          break;
        }
        case "abrir":
          await closeScreensBeforeOpen();
          navigate({ to: intent.path as any });
          setStatus(`Abri ${intent.label}.`);
          break;
        case "inicio":
          await closeScreensBeforeOpen();
          navigate({ to: "/painel" });
          setStatus("Tela inicial.");
          break;
        case "voltar":
          await closeScreensBeforeOpen();
          window.history.back();
          setStatus("Voltei.");
          break;
        case "clicar-botao": {
          // Botão que abre outra tela (mensagens, música): fecha a que
          // estava aberta antes, para não ficar uma em cima da outra.
          const labelPlain = intent.label.toLowerCase();
          if (/mensag/.test(labelPlain)) await closeScreensBeforeOpen("mensagens");
          else if (/m[uú]sica/.test(labelPlain)) await closeScreensBeforeOpen("musica");
          else if (/liberar catraca/.test(labelPlain)) await closeScreensBeforeOpen();
          const clicked = clickVoiceButton(intent.label);
          setStatus(clicked ? `Cliquei em “${clicked}”.` : `Não achei o botão “${intent.label}” nesta tela.`);
          if (!clicked) show("Botão não achado", [{ title: `Procurei “${intent.label}” nesta tela e não achei.`, detail: "Fale o nome como está escrito no botão." }]);
          break;
        }
        case "vencimentos": {
          await closeScreensBeforeOpen();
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
          setStatus("Contas a Receber aberta.");
          break;
        }
        case "contas-pagar": {
          await closeScreensBeforeOpen();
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
          setStatus("Contas a Pagar aberta.");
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
            await closeScreensBeforeOpen();
            navigate({ to: "/alunos", search: { id: data[0].id } });
            setStatus(`Abri o cadastro de ${data[0].matricula} — ${data[0].name}.`);
            break;
          }
          await closeScreensBeforeOpen();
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
          setStatus("Alunos aberto.");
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
              setStatus("Catraca liberada.");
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
              setStatus("Anúncio enviado.");
            },
          });
          break;
        case "aniversariantes": {
          await closeScreensBeforeOpen();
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
          setStatus("Aniversariantes na caixinha.");
          break;
        }
        case "caixa-hoje": {
          await closeScreensBeforeOpen();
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
          setStatus("Caixa aberto.");
          break;
        }
        case "frequencia-hoje": {
          await closeScreensBeforeOpen();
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
          setStatus("Frequência aberta.");
          break;
        }
        case "sumidos": {
          await closeScreensBeforeOpen();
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
          setStatus("Sumidos na caixinha.");
          break;
        }
        default: {
          // Antes do "não entendi": a fala pode ser o campo, o botão ou a
          // aba que ele está vendo ("modalidade musculação", "valor
          // setenta", "matrícula", "lançar", "o que tem na tela").
          if (await applyScreenVoice(text)) break;
          show("Não entendi", [{ title: `Ouvi: “${text}”`, detail: "Fale o nome do campo ou do botão que está na tela, ou “ajuda”." }]);
          setStatus("Não entendi. Fale o campo/botão da tela, ou “ajuda”.");
        }
      }
    } catch (e) {
      toast.error(errMsg(e));
      show("Não consegui buscar agora", [{ title: errMsg(e) }]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed bottom-2 left-1/2 z-[70] w-[min(96vw,44rem)] -translate-x-1/2"
      role="dialog"
      aria-label="Agente de voz"
    >
      {(title || rows.length > 0 || confirm) && (
        <div className="mb-1.5 max-h-[30dvh] overflow-auto rounded-xl border border-[#facc15] bg-white/95 p-2.5 text-zinc-900 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 truncate text-sm font-black">{busy ? "Buscando…" : title}</h3>
            <button type="button" onClick={clearPanel} className="shrink-0 rounded-md border border-zinc-300 p-1" aria-label="Fechar resultado">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-1.5 space-y-1">
            {rows.map((row, i) => (
              <div key={i} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{row.title}</p>
                  {row.detail && <p className="truncate text-xs text-zinc-500">{row.detail}</p>}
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
            <div className="mt-1.5 rounded-xl border border-[#facc15] bg-[#facc15]/15 p-2.5">
              <p className="text-sm text-zinc-700">{confirm.description}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => { const pending = confirm; setConfirm(null); setBusy(true); try { await pending.run(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); } }}
                  className="flex-1 rounded-lg bg-[#facc15] p-2.5 font-black text-black disabled:opacity-60"
                >
                  {confirm.label}
                </button>
                <button type="button" onClick={() => setConfirm(null)} className="rounded-lg border border-zinc-300 px-4 font-bold">
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 rounded-xl border border-[#facc15] bg-white/95 p-1.5 text-zinc-900 shadow-xl">
        <Mic className="ml-1 h-5 w-5 shrink-0 text-zinc-700" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold leading-tight" title={heard}>{heard ? `“${heard}”` : "Agente de voz"}</p>
          <p className="truncate text-xs leading-tight text-zinc-500" title={status}>{status}</p>
        </div>
        <VoiceAgentButton
          label="Falar"
          listeningLabel="Parar"
          autoStart
          onError={(message) => setStatus(message)}
          onInterim={handleInterim}
          onFinal={(text) => void handle(text)}
          className="min-h-10 shrink-0 px-3 text-sm"
          heardClassName="hidden"
        />
        <button
          type="button"
          onClick={() => { setMode("geral"); clearPanel(); onClose(); }}
          className="shrink-0 rounded-lg border border-zinc-300 p-2"
          aria-label="Fechar agente de voz"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

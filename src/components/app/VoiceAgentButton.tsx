import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { toast } from "sonner";

// Botão do agente de voz (Web Speech API, pt-BR) usado no app do professor,
// na prescrição de treinos e no cadastro de aluno do ALT do administrador.
// A fala vai aparecendo ao vivo (onInterim) e cada frase final vai para
// onFinal; nada é salvo aqui dentro. Enquanto estiver ouvindo, o
// reconhecimento religa sozinho depois de uma pausa, para ele poder ir
// falando campo a campo sem tocar no aparelho.
export function VoiceAgentButton({
  label,
  listeningLabel = "Parar de ouvir",
  hint,
  onFinal,
  onInterim,
  onStart,
  onError,
  autoStart = false,
  className = "",
  heardClassName = "text-xs text-muted-foreground",
}: {
  label: string;
  listeningLabel?: string;
  hint?: string;
  onFinal: (text: string) => void;
  onInterim?: (text: string) => void;
  onStart?: () => void;
  onError?: (message: string) => void;
  autoStart?: boolean;
  className?: string;
  heardClassName?: string;
}) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const recognitionRef = useRef<any>(null);
  const wantListeningRef = useRef(false);
  const restartAttemptsRef = useRef(0);
  const restartTimerRef = useRef<number | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;
  const onInterimRef = useRef(onInterim);
  onInterimRef.current = onInterim;
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => () => {
    wantListeningRef.current = false;
    try { recognitionRef.current?.stop(); } catch { /* já parado */ }
  }, []);

  function start() {
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Recognition) {
      const message = "Este navegador não reconhece voz. Use o Chrome e permita o microfone para este site.";
      onErrorRef.current?.(message);
      toast.error(message);
      return;
    }
    const rec = new Recognition();
    rec.lang = "pt-BR";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event: any) => {
      restartAttemptsRef.current = 0;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        setHeard(text);
        // Erro ao tratar uma frase não pode matar o ouvinte: a próxima
        // fala continua entrando normalmente.
        try {
          if (result.isFinal && text.trim()) onFinalRef.current(text.trim());
          else if (text.trim()) onInterimRef.current?.(text.trim());
        } catch { /* segue ouvindo */ }
      }
    };
    rec.onerror = (event: any) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        wantListeningRef.current = false;
        setListening(false);
        const message = "Microfone bloqueado: toque no cadeado ao lado do endereço, permita o microfone para este site e toque em Falar de novo.";
        onErrorRef.current?.(message);
        toast.error("Permita o microfone para usar o agente de voz.");
      } else if (event.error === "audio-capture") {
        wantListeningRef.current = false;
        setListening(false);
        const message = "Não achei microfone neste aparelho. Confira o microfone e toque em Falar de novo.";
        onErrorRef.current?.(message);
        toast.error(message);
      }
      // "no-speech"/"aborted"/"network" numa pausa: o onend religa sozinho.
    };
    rec.onstart = () => {
      restartAttemptsRef.current = 0;
      setListening(true);
    };
    rec.onend = () => {
      if (!wantListeningRef.current) {
        setListening(false);
        return;
      }
      // Pausa na fala não encerra o ditado: religa e continua ouvindo.
      // Se o Chrome recusar religar na primeira tentativa (reconhecimento
      // ainda fechando), tenta de novo algumas vezes em vez de morrer
      // calado com o botão ainda vermelho — era o "não ativou mais".
      const attempt = () => {
        if (!wantListeningRef.current) return;
        try {
          rec.start();
        } catch {
          restartAttemptsRef.current += 1;
          if (restartAttemptsRef.current <= 12) {
            restartTimerRef.current = window.setTimeout(attempt, 300);
          } else {
            wantListeningRef.current = false;
            setListening(false);
            const message = "A voz parou de ouvir. Toque em Falar de novo para continuar.";
            onErrorRef.current?.(message);
            toast.error(message);
          }
        }
      };
      restartTimerRef.current = window.setTimeout(attempt, 250);
    };
    recognitionRef.current = rec;
    wantListeningRef.current = true;
    try {
      rec.start();
    } catch {
      wantListeningRef.current = false;
      const message = "Não foi possível abrir o microfone agora. Toque em Falar de novo.";
      onErrorRef.current?.(message);
      toast.error(message);
      return;
    }
    setListening(true);
    onStartRef.current?.();
    if (hint) toast.success(hint);
  }

  function stop() {
    wantListeningRef.current = false;
    if (restartTimerRef.current != null) window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    try { recognitionRef.current?.stop(); } catch { /* já parado */ }
    setListening(false);
  }

  const startedRef = useRef(false);
  useEffect(() => {
    if (autoStart && !startedRef.current) {
      startedRef.current = true;
      start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  return (
    <span className="inline-flex flex-col items-stretch gap-1">
      <button
        type="button"
        onClick={() => (listening ? stop() : start())}
        className={
          (listening ? "bg-red-500 text-white " : "bg-[#facc15] text-black ") +
          "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-black " +
          className
        }
      >
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        {listening ? listeningLabel : label}
      </button>
      {heard && <span className={heardClassName}>Ouvi: “{heard}”</span>}
    </span>
  );
}

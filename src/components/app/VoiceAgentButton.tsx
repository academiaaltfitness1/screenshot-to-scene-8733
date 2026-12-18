import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { toast } from "sonner";

// Botão do agente de voz (Web Speech API, pt-BR) usado no app do professor,
// na prescrição de treinos e no cadastro de aluno do ALT do administrador.
// Cada frase final reconhecida vai para onFinal; nada é salvo aqui dentro.
export function VoiceAgentButton({
  label,
  hint,
  onFinal,
  className = "",
  heardClassName = "text-xs text-muted-foreground",
}: {
  label: string;
  hint?: string;
  onFinal: (text: string) => void;
  className?: string;
  heardClassName?: string;
}) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const recognitionRef = useRef<any>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  useEffect(() => () => {
    try { recognitionRef.current?.stop(); } catch { /* já parado */ }
  }, []);

  function toggle() {
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* já parado */ }
      setListening(false);
      return;
    }
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Recognition) {
      toast.error("Este navegador não reconhece voz. Use o Chrome no celular e permita o microfone.");
      return;
    }
    const rec = new Recognition();
    rec.lang = "pt-BR";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        setHeard(text);
        if (result.isFinal && text.trim()) onFinalRef.current(text.trim());
      }
    };
    rec.onerror = (event: any) => {
      setListening(false);
      if (event.error === "not-allowed") toast.error("Permita o microfone para usar o agente de voz.");
      else if (event.error === "no-speech") toast.error("Não ouvi nada. Toque no microfone e fale de novo.");
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      toast.error("Não foi possível abrir o microfone agora.");
      return;
    }
    setListening(true);
    if (hint) toast.success(hint);
  }

  return (
    <span className="inline-flex flex-col items-stretch gap-1">
      <button
        type="button"
        onClick={toggle}
        className={
          (listening ? "bg-red-500 text-white " : "bg-[#facc15] text-black ") +
          "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-black " +
          className
        }
      >
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        {listening ? "Parar de ouvir" : label}
      </button>
      {heard && <span className={heardClassName}>Ouvi: “{heard}”</span>}
    </span>
  );
}

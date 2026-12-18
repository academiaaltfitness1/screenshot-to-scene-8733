import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Save, Unlock, Wifi, WifiOff, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { FacialAccess, FacialRecognizer } from "@/components/app/FacialAccess";
import { DynamicQrControl } from "@/components/app/DynamicQrControl";
import { settingsQuery, useStaff } from "@/hooks/use-staff";
import { openStudentScreen, prefetchStudentScreen } from "@/lib/tela-aluno";
import { releaseTurnstileSmart } from "@/lib/turnstile-release";
import { AGENT_SYSTEM_URL, agentAllowedOrigins, buildAgentZip, isOutdatedAgent, outdatedAgentMessage } from "@/lib/agent-package";
import { fmtDateTime, errMsg } from "@/lib/format";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
const shark = sharkAsset.url;

export const Route = createFileRoute("/_authenticated/catraca")({
  head: () => ({
    meta: [
      { title: "Catraca Henry — ALT FITNESS" },
      { name: "description", content: "Integração local com a catraca Henry Primme Acesso SF." },
    ],
  }),
  component: CatracaPage,
});

type Settings = Tables<"settings">;

// Alguns teclados numéricos HID enviam teclas de navegação quando o Num Lock está desligado.
function getSko12Digit(event: { key: string; code: string }): string | null {
  if (/^[0-9]$/.test(event.key)) return event.key;
  const codeMatch = /^Numpad([0-9])$/.exec(event.code);
  if (codeMatch) return codeMatch[1] ?? null;
  const navigationDigits: Record<string, string> = {
    NumpadInsert: "0", NumpadEnd: "1", NumpadArrowDown: "2", NumpadDown: "2",
    NumpadPageDown: "3", NumpadNext: "3", NumpadArrowLeft: "4", NumpadLeft: "4",
    NumpadClear: "5", NumpadArrowRight: "6", NumpadRight: "6",
    NumpadHome: "7", NumpadArrowUp: "8", NumpadUp: "8", NumpadPageUp: "9", NumpadPrior: "9",
  };
  return navigationDigits[event.code] ?? null;
}

function CatracaPage() {
  const qc = useQueryClient();
  const { staff } = useStaff();
  const [monitorAluno, setMonitorAluno] = useState(() => { try { return sessionStorage.getItem("alt-monitor-aluno") === "1" || new URLSearchParams(window.location.search).get("tela") === "aluno"; } catch { return false; } });
  // Na janela do aluno as configuracoes mudam raramente: consultar a cada
  // 30s em vez de 10s alivia o computador da recepcao sem mudar o uso.
  const { data, isLoading } = useQuery({ ...settingsQuery, refetchInterval: monitorAluno ? 30_000 : 10_000 });
  const [f, setF] = useState<Partial<Settings>>({});
  const [cameraActive, setCameraActive] = useState(false);
  useEffect(() => {
    try { sessionStorage.setItem("alt-monitor-aluno", monitorAluno ? "1" : "0"); } catch { /* ignore */ }
    window.dispatchEvent(new Event("alt-monitor-aluno"));
  }, [monitorAluno]);

  // Trava de janela unica: se outra janela ja estiver mostrando a tela do
  // aluno (ex.: aberta arrastando a aba + popup do LIBERAR CATRACA), esta
  // duplicada se fecha sozinha em vez de acumular telas pesando no PC.
  const [duplicateAluno, setDuplicateAluno] = useState(false);
  useEffect(() => {
    if (!monitorAluno) return;
    // Id unico por janela aberta: sessionStorage e copiado para a janela
    // filha, entao reaproveitar o id fazia duas janelas parecerem a mesma.
    const myId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const isPopup = !!window.opener || new URLSearchParams(window.location.search).get("tela") === "aluno";
    const readLock = () => { try { return JSON.parse(localStorage.getItem("alt-tela-aluno-lock") ?? "null") as { id: string; at: number } | null; } catch { return null; } };
    const claim = () => { try { localStorage.setItem("alt-tela-aluno-lock", JSON.stringify({ id: myId, at: Date.now() })); } catch { /* ignore */ } };
    // A janela mais nova (a que o LIBERAR CATRACA acabou de abrir) assume a
    // tela do aluno; a antiga, escondida ou quebrada, se fecha sozinha. Antes
    // a nova se fechava e sobrava a janela velha sem camera no monitor 2.
    if (isPopup) claim();
    else {
      const existing = readLock();
      if (existing && existing.id !== myId && Date.now() - existing.at < 15000) setDuplicateAluno(true);
      else claim();
    }
    const heartbeat = window.setInterval(() => {
      const now = readLock();
      if (!now || now.id === myId || Date.now() - now.at >= 15000) {
        claim();
        setDuplicateAluno(false);
      } else {
        // Outra janela assumiu a tela do aluno: esta e a duplicada.
        setDuplicateAluno(true);
        try { window.close(); } catch { /* sem opener: mostra o aviso */ }
      }
    }, 2000);
    const onUnload = () => { const now = readLock(); if (now?.id === myId) { try { localStorage.removeItem("alt-tela-aluno-lock"); } catch { /* ignore */ } } };
    window.addEventListener("beforeunload", onUnload);
    return () => { window.clearInterval(heartbeat); window.removeEventListener("beforeunload", onUnload); onUnload(); };
  }, [monitorAluno]);

  // Tela do aluno em tela cheia de verdade (sem barra de endereco nem
  // ferramentas do Windows). O Chrome exige um clique: tentamos ao abrir
  // (a janela nasce do clique em LIBERAR CATRACA) e, se ele barrar, o
  // primeiro toque na tela do aluno entra em tela cheia.
  // Sem botoes na tela do aluno (aluno nao fecha, funcionario nao configura).
  useEffect(() => {
    if (!monitorAluno) return;
    const enter = () => {
      // Maximiza a janela no monitor onde ela esta (some a barra do Chrome
      // mesmo se a tela cheia for barrada) e tenta a tela cheia de verdade.
      try {
        window.moveTo(window.screen.availLeft, window.screen.availTop);
        window.resizeTo(window.screen.availWidth, window.screen.availHeight);
      } catch { /* janela em aba: segue para a tela cheia */ }
      if (!document.fullscreenElement) {
        const alvo = document.documentElement;
        void (alvo.requestFullscreen?.() ?? Promise.reject()).catch(() =>
          monitorRef.current?.requestFullscreen?.().catch(() => { /* aguarda o primeiro toque */ }),
        );
      }
    };
    const timers = [350, 1500, 4000].map((ms) => window.setTimeout(enter, ms));
    const onPointer = () => enter();
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onPointer);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onPointer);
    };
  }, [monitorAluno]);

  const [relogio, setRelogio] = useState(() => new Date());
  const [keyboardCode, setKeyboardCode] = useState("");
  const keyboardInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const monitorVideoRef = useRef<HTMLVideoElement>(null);
  const [monitorStatus, setMonitorStatus] = useState("Aproxime o QR Code ou olhe para a câmera.");
  const [monitorGuide, setMonitorGuide] = useState("");
  // Quadradinho de mira no centro da camera: aparece com movimento/rosto/QR
  // se aproximando e some quando nao ha ninguem na frente. Nao e fixo.
  const [monitorAim, setMonitorAim] = useState(false);
  const monitorAimUntil = useRef(0);
  const monitorRef = useRef<HTMLDivElement>(null);
  const keyboardBuffer = useRef("");
  const lastKeyAt = useRef(0);
  // Ultimo reconhecimento do teclado fisico informado pelo agente local.
  // A captura em segundo plano libera a catraca mesmo com o SCA Fit na frente;
  // este aviso mostra na tela do ALT que o aluno foi reconhecido aqui tambem.
  const [lastSko12Access, setLastSko12Access] = useState<{
    at: string; matricula: string; name: string | null; allowed: boolean; message: string;
    direction?: "entrada" | "saida" | null; access_number?: number | null;
  } | null>(null);
  const lastSko12SeenAt = useRef<string | null>(null);
  // Estado do leitor serial do SKO-12 informado pelo agente: se a porta nao
  // abrir (ocupada pelo SCA ou por outra copia do agente), a tela avisa o
  // que fazer em vez de o teclado simplesmente nao responder.
  const [sko12Serial, setSko12Serial] = useState<{
    modo?: string; aberto?: boolean; lendo?: boolean; procurando?: boolean; erro?: string | null; porta?: string;
    proxima_tentativa_seg?: number;
  } | null>(null);
  // Regra de acessos por dia (fica no agente local da recepcao):
  // aluno 2 acessos/dia (entrada + saida); professores ilimitados.
  useEffect(() => { prefetchStudentScreen(); }, []);
  const [dailyLimit, setDailyLimit] = useState("2");
  const [unlimitedMatriculas, setUnlimitedMatriculas] = useState("");
  const [savingAccessRule, setSavingAccessRule] = useState(false);
  useEffect(() => {
    fetch("http://127.0.0.1:3001/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((result) => {
        if (result?.acessos) {
          setDailyLimit(String(result.acessos.daily_limit ?? 2));
          setUnlimitedMatriculas((result.acessos.unlimited_matriculas ?? []).join(", "));
        }
      })
      .catch(() => { /* agente fechado: mantem o padrao 2 acessos/dia */ });
  }, []);
  async function saveAccessRule() {
    setSavingAccessRule(true);
    try {
      const response = await fetch("http://127.0.0.1:3001/config-acessos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          daily_limit: Number(dailyLimit),
          unlimited_matriculas: unlimitedMatriculas.split(/[^0-9]+/).filter(Boolean),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error("O agente local nao aceitou a regra. Confira se o Agente Local atualizado esta aberto.");
      toast.success("Regra de acessos salva no agente: aluno " + result.acessos.daily_limit + " acessos/dia; professores ilimitados.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Nao foi possivel salvar a regra de acessos.");
    } finally {
      setSavingAccessRule(false);
    }
  }


  useEffect(() => {
    if (data) setF(data);
  }, [data]);

  useEffect(() => {
    const timer = window.setInterval(() => setRelogio((prev) => { const now = new Date(); return now.getMinutes() === prev.getMinutes() && now.getDate() === prev.getDate() ? prev : now; }), 10000);
    return () => window.clearInterval(timer);
  }, []);

  // O SKO-12/teclado wedge entrega as teclas à janela em primeiro plano.
  // Ao voltar para a janela ALT, recuperamos o foco do campo de leitura;
  // quando o SCA Fit estiver em primeiro plano, o ALT não captura suas teclas.
  useEffect(() => {
    const focusAltReader = () => {
      if (document.visibilityState !== "visible" || f.allow_sko12 === false) return;
      keyboardInputRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("focus", focusAltReader);
    document.addEventListener("visibilitychange", focusAltReader);
    if (document.visibilityState === "visible") focusAltReader();
    return () => {
      window.removeEventListener("focus", focusAltReader);
      document.removeEventListener("visibilitychange", focusAltReader);
    };
  }, [f.allow_sko12]);

  useEffect(() => {
    let cancelled = false;
    async function checkLastSko12Access() {
      try {
        const response = await fetch("http://127.0.0.1:3001/status", { cache: "no-store" });
        const result = await response.json().catch(() => ({}));
        if (!cancelled && result?.sko12_serial) setSko12Serial(result.sko12_serial);
        const access = result?.ultimo_acesso_sko12;
        if (cancelled || !access?.at || access.at === lastSko12SeenAt.current) return;
        const firstCheck = lastSko12SeenAt.current === null;
        lastSko12SeenAt.current = access.at;
        setLastSko12Access(access);
        // Na abertura da tela so mostra o cartao, sem aviso repetido de acesso antigo.
        if (!firstCheck && Date.now() - new Date(access.at).getTime() < 60_000) {
          if (access.allowed && access.name) {
            toast.success("SKO-12 reconhecido no ALT FITNESS: " + access.name + ". Catraca liberada.", { duration: 10000 });
          } else if (access.name) {
            toast.error("SKO-12 reconhecido no ALT FITNESS: " + access.name + ". " + access.message, { duration: 10000 });
          } else {
            toast.error("SKO-12: código não encontrado no ALT FITNESS.", { duration: 10000 });
          }
        }
      } catch { /* agente fechado: o selo de conexao ja avisa */ }
    }
    void checkLastSko12Access();
    const timer = window.setInterval(checkLastSko12Access, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  // O agente já abre o scaTeclado.exe do SCA sozinho ao iniciar. Ao entrar na tela, só confere:
  // se o programa já estiver aberto, o agente o mantém como está (o LED não apaga).
  useEffect(() => {
    if (monitorAluno || !data || data.allow_sko12 === false) return;
    const startedAt = performance.now();
    fetch("http://127.0.0.1:3001/sko12/ativar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "scrolllock", trigger: "abertura_modulo_catraca" }),
      cache: "no-store",
    })
      .then(async (response) => {
        const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string; already_active?: boolean; build?: string };
        const elapsedMs = Math.round(performance.now() - startedAt);
        if (isOutdatedAgent(result)) {
          toast.error(outdatedAgentMessage(result), { duration: 20000 });
        } else if (!response.ok || !result.ok) {
          toast.error(result.message || "Não foi possível abrir o programa do teclado SKO-12 (scaTeclado.exe).");
          console.warn("ALT FITNESS: ativação do SKO-12 falhou após", elapsedMs, "ms.");
        } else if (result.already_active) {
          console.info("ALT FITNESS: scaTeclado.exe já estava aberto; mantido como está.");
        } else {
          console.info("ALT FITNESS: solicitação de ativação SKO-12 concluída em", elapsedMs, "ms.");
          toast.info("Programa do teclado SKO-12 (scaTeclado.exe) aberto pelo agente. Confira o LED verde.");
        }
      })
      .catch(() => {
        toast.error("Agente local indisponível para ativar o SKO-12. Confira se está aberto na recepção.");
      });
  }, [data?.allow_sko12]);

  async function identifyAtComputer(credential: string, source: "teclado" | "qrcode" | "facial") {
    const code = credential.trim();
    if (!code) return;
    try {
      const response = await fetch("http://127.0.0.1:3001/identificar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: code, source }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        toast.error(result.message || (result.error === "aluno_nao_encontrado" ? "Código não encontrado." : "Não foi possível comunicar com a catraca."));
        return;
      }
      // Mostra o resultado tambem na tela do aluno (monitor 2), seja pelo
      // teclado, QR Code ou facial: e la que a pessoa precisa ver o aviso.
      setLastSko12Access({ at: new Date().toISOString(), matricula: "", name: result.name ?? null, allowed: !!result.allowed, message: result.message ?? "", direction: result.direction ?? null, access_number: result.access_number ?? null });
      toast.success(result.allowed ? "Autorização validada e comando enviado para a catraca: " + result.name + ". Aguarde a confirmação do giro." : "Acesso bloqueado: " + result.message);
    } catch {
      toast.error("Agente local indisponível. Confira se está instalado e aberto no computador da recepção.");
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (f.allow_sko12 === false) return;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "Enter") {
        const value = keyboardBuffer.current;
        keyboardBuffer.current = "";
        if (value) { event.preventDefault(); void identifyAtComputer(value, "teclado"); }
        return;
      }
      const digit = getSko12Digit(event);
      if (digit !== null) {
        const now = Date.now();
        if (now - lastKeyAt.current > 1500) keyboardBuffer.current = "";
        lastKeyAt.current = now;
        keyboardBuffer.current = (keyboardBuffer.current + digit).slice(-30);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [f.allow_sko12]);

  // Tela do aluno (monitor 2): abre a webcam uma vez e le o QR Code do
  // aplicativo continuamente na mesma imagem usada pelo reconhecimento
  // facial. Antes o video era apenas exibido, sem nenhuma leitura.
  useEffect(() => {
    if (!monitorAluno || duplicateAluno) return;
    let stream: MediaStream | null = null;
    let timer = 0;
    let retryTimer = 0;
    let busy = false;
    let stopped = false;
    let lastValue = "";
    let lastAt = 0;
    function scheduleCameraRetry() {
      if (stopped || retryTimer) return;
      retryTimer = window.setTimeout(() => { retryTimer = 0; void startMonitorCamera(); }, 3000);
    }
    async function startMonitorCamera() {
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 960 }, height: { ideal: 540 } }, audio: false });
        } catch {
          // Resolucao pedida indisponivel ou camera ocupada num primeiro
          // instante: tenta do jeito simples antes de desistir.
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (stopped) { stream.getTracks().forEach((track) => track.stop()); return; }
        // O elemento de video pode montar um instante depois do efeito.
        for (let i = 0; i < 20 && !monitorVideoRef.current && !stopped; i++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (stopped || !monitorVideoRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
        monitorVideoRef.current.srcObject = stream;
        await monitorVideoRef.current.play();
        setMonitorStatus("Aproxime o QR Code ou olhe para a câmera.");
        // Se a camera cair (cabo, outro programa assumiu), tenta de novo
        // sozinha em vez de ficar preta ate alguem recarregar a tela.
        stream.getVideoTracks().forEach((track) => {
          track.onended = () => {
            if (timer) window.clearInterval(timer);
            timer = 0;
            setMonitorStatus("Webcam indisponível: tentando abrir de novo…");
            scheduleCameraRetry();
          };
        });

        // BarcodeDetector nao existe em todo Chrome/Windows; jsQR (CDN,
        // mesmo padrao da biblioteca facial) garante a leitura.
        let jsQR: any = (window as any).jsQR;
        if (!jsQR) {
          await new Promise<void>((resolve) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js";
            script.async = true;
            script.onload = () => resolve();
            script.onerror = () => resolve();
            document.head.appendChild(script);
          });
          jsQR = (window as any).jsQR;
        }
        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        const detector = BarcodeDetectorCtor ? new BarcodeDetectorCtor({ formats: ["qr_code"] }) : null;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const motionCanvas = document.createElement("canvas");
        motionCanvas.width = 64; motionCanvas.height = 36;
        const motionCtx = motionCanvas.getContext("2d", { willReadFrequently: true });
        let prevFrame: Uint8ClampedArray | null = null;

        timer = window.setInterval(async () => {
          const video = monitorVideoRef.current;
          if (busy || stopped || document.hidden || !video || video.readyState < 2 || !video.videoWidth) return;
          busy = true;
          try {
            // Deteccao de movimento: pessoa/celular se aproximando acende a
            // mira central; sem movimento ela some sozinha.
            if (motionCtx) {
              motionCtx.drawImage(video, 0, 0, 64, 36);
              const frame = motionCtx.getImageData(0, 0, 64, 36).data;
              if (prevFrame) {
                let diff = 0;
                for (let i = 0; i < frame.length; i += 16) diff += Math.abs(frame[i] - prevFrame[i]);
                if (diff / (frame.length / 16) > 6) monitorAimUntil.current = Date.now() + 2500;
              }
              prevFrame = frame;
            }
            const aimNow = Date.now() < monitorAimUntil.current;
            setMonitorAim((prev) => (prev === aimNow ? prev : aimNow));
            let value: string | undefined;
            if (detector) {
              const codes = await detector.detect(video).catch(() => []);
              value = codes?.[0]?.rawValue;
            }
            // jsQR e pesado: so roda quando o Chrome nao tem leitor nativo.
            if (!value && !detector && jsQR && ctx) {
              const scale = Math.min(1, 640 / video.videoWidth);
              canvas.width = Math.round(video.videoWidth * scale);
              canvas.height = Math.round(video.videoHeight * scale);
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
              value = jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" })?.data;
            }
            if (value) {
              monitorAimUntil.current = Date.now() + 2500;
              setMonitorAim(true);
              const now = Date.now();
              if (value !== lastValue || now - lastAt > 10000) {
                lastValue = value; lastAt = now;
                setMonitorStatus("QR Code lido. Validando acesso…");
                await identifyAtComputer(value, "qrcode");
                window.setTimeout(() => setMonitorStatus("Aproxime o QR Code ou olhe para a câmera."), 4000);
              }
            }
          } catch { /* aguarda o próximo quadro */ }
          finally { busy = false; }
        }, 450);
      } catch {
        // Camera ocupada pelo SCA ou permissao pendente: nao fica preta
        // para sempre. Tenta de novo a cada 3s; quando o outro programa
        // fechar a camera, ela abre sozinha aqui.
        setMonitorStatus("Webcam indisponível: confira a permissão e se outro programa está usando. Tentando de novo…");
        scheduleCameraRetry();
      }
    }
    void startMonitorCamera();
    return () => {
      stopped = true;
      if (timer) window.clearInterval(timer);
      if (retryTimer) window.clearTimeout(retryTimer);
      stream?.getTracks().forEach((track) => track.stop());
      if (monitorVideoRef.current) monitorVideoRef.current.srcObject = null;
      setMonitorAim(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monitorAluno, duplicateAluno]);

  useEffect(() => {
    if (!cameraActive) return;
    let stream: MediaStream | null = null;
    let timer = 0;
    let busy = false;
    let stopped = false;
    async function startScanner() {
      try {
        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        if (!BarcodeDetectorCtor) {
          toast.error("Leitura QR nativa não disponível neste navegador. Use Chrome ou Edge atualizado.");
          setCameraActive(false);
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (stopped || !videoRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const detector = new BarcodeDetectorCtor({ formats: ["qr_code"] });
        timer = window.setInterval(async () => {
          if (busy || !videoRef.current) return;
          busy = true;
          try {
            const codes = await detector.detect(videoRef.current);
            const value = codes?.[0]?.rawValue;
            if (value) {
              setCameraActive(false);
              await identifyAtComputer(value, "qrcode");
            }
          } catch { /* aguarda o próximo quadro */ }
          finally { busy = false; }
        }, 400);
      } catch {
        toast.error("Não foi possível abrir a webcam. Verifique a permissão de câmera do navegador.");
        setCameraActive(false);
      }
    }
    void startScanner();
    return () => {
      stopped = true;
      if (timer) window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [cameraActive]);

  const online = !!data?.agent_last_seen &&
    Date.now() - new Date(data.agent_last_seen).getTime() < 3 * 60_000;

  const save = useMutation({
    mutationFn: async () => {
      // Keep this payload aligned with the live public.settings schema.
      // Do not send legacy face_column_offset / face_column fields: they do not exist.
      const settingsUpdate = {
        turnstile_model: "Henry Primme Acesso SF",
        turnstile_firmware: "2.0.26",
        turnstile_ip: String(f.turnstile_ip || "192.168.0.229").trim(),
        turnstile_port: Number(f.turnstile_port || 3000),
        release_seconds: Number(f.release_seconds || 5),
        block_inactive: f.block_inactive !== false,
        allow_qrcode: f.allow_qrcode !== false,
        allow_sko12: f.allow_sko12 !== false,
        allow_face: f.allow_face === true,
        allow_password: f.allow_password !== false,
        allow_matricula: f.allow_matricula !== false,
        allow_card: f.allow_card !== false,
        fingerprint_rule: String(f.fingerprint_rule || "CONSULTAR NÚMERO DE MATRÍCULA"),
        keypad_rule: String(f.keypad_rule || "CONSULTAR NÚMERO DE MATRÍCULA"),
        welcome_message: String(f.welcome_message || "Bem-vindo"),
        updated_at: new Date().toISOString(),
      };
      const { data: saved, error } = await supabase
        .from("settings")
        .update(settingsUpdate)
        .eq("id", 1)
        .select("id")
        .single();
      if (error) throw error;
      if (!saved) throw new Error("Nenhuma configuração foi atualizada. Verifique a permissão de administrador.");
    },
    onSuccess: () => {
      toast.success("Configurações da catraca salvas");
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const release = useMutation({
    mutationFn: async () => {
      // Na recepção, envio direto ao agente local (sem bloquear pelo
      // heartbeat da nuvem). Em outro aparelho (celular do administrador),
      // pedido para a recepção liberar pela fila de comandos existente,
      // sem pedir agente local neste aparelho.
      return releaseTurnstileSmart();
    },
    onSuccess: (result) => {
      if (result.mode === "remote" && !result.confirmed) {
        toast.warning("Pedido enviado, mas a recepção ainda não confirmou. Confira o computador e o agente da recepção ligados.");
      } else {
        toast.success(
          result.mode === "remote"
            ? "Catraca liberada pela recepção."
            : `Comando recebido pelo agente local em ${result.elapsedMs} ms.`,
        );
      }
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  async function downloadAgent() {
    try {
      if (!staff?.isAdmin) throw new Error("Somente o administrador pode gerar o pacote seguro do Agente Local.");
      const { data: credential, error } = await supabase.from("agent_credentials")
        .select("token").eq("id", 1).single();
      if (error || !credential?.token) throw new Error("Não foi possível obter o código do Agente. Verifique sua permissão de administrador.");
      const blob = await buildAgentZip({
        system_url: AGENT_SYSTEM_URL,
        token: credential.token,
        porta_local: 3001,
        allowed_origins: agentAllowedOrigins(window.location.origin),
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "agente-henry-altfitness.zip";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Pacote do Agente Local gerado.");
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  const set = (key: keyof Settings, value: unknown) =>
    setF((old) => ({ ...old, [key]: value } as Partial<Settings>));

  return (
    <ModuleWindow
      module="catraca"
      actions={
        <Button size="sm" variant="hero" onClick={downloadAgent} disabled={!staff?.isAdmin}>
          <Download /> Baixar Agente Local
        </Button>
      }
    >
      <div className="mx-auto grid max-w-4xl gap-5 p-5">
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold">
              <ShieldCheck className="h-5 w-5 text-primary" /> Henry Primme Acesso SF
            </h3>
            <p className="text-sm text-muted-foreground">Firmware 2.0.26 · Comunicação TCP/IP · Agente Local no computador da recepção</p>
            <p className="mt-1 text-xs text-muted-foreground">Último sinal: {fmtDateTime(data?.agent_last_seen)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {online ? (
            <Badge variant="success"><Wifi className="mr-1 h-3.5 w-3.5" /> Agente conectado</Badge>
            ) : (
              <Badge variant="destructive"><WifiOff className="mr-1 h-3.5 w-3.5" /> Sem sinal do agente</Badge>
            )}
            <Button size="sm" onClick={() => release.mutate()} disabled={release.isPending}>
              <Unlock /> Liberar catraca remotamente
            </Button>
            <Button size="sm" variant="outline" onClick={() => { const w = openStudentScreen(); if (!w) setMonitorAluno(true); }}>
              Tela do aluno (2º monitor)
            </Button>
          </div>
        </section>

        {lastSko12Access && (
          <section className={"grid gap-1 rounded-lg border p-4 " + (lastSko12Access.allowed ? "border-green-500/50 bg-green-500/10" : "border-red-500/50 bg-red-500/10")}>
            <h3 className="text-base font-bold">
              {lastSko12Access.name
                ? "Teclado SKO-12 reconhecido no ALT FITNESS: " + lastSko12Access.name
                : "Teclado SKO-12: código não encontrado no ALT FITNESS"}
            </h3>
            <p className="text-sm text-muted-foreground">
              {fmtDateTime(lastSko12Access.at)} · {lastSko12Access.allowed ? "Catraca liberada pelo ALT FITNESS." : lastSko12Access.message}
            </p>
          </section>
        )}


        {monitorAluno && duplicateAluno && (
          <div className="fixed inset-0 z-[100] grid place-items-center bg-black p-6 text-center text-white">
            <div className="space-y-4">
              <p className="text-2xl font-bold">A tela do aluno já está aberta em outra janela.</p>
              <p className="text-white/70">Esta janela duplicada pode ser fechada.</p>
              <Button onClick={() => { try { window.close(); } catch { /* ignore */ } setMonitorAluno(false); }}>Fechar esta janela</Button>
            </div>
          </div>
        )}
        {monitorAluno && !duplicateAluno && (
          <div ref={monitorRef} className="fixed inset-0 z-[100] grid h-dvh grid-cols-[40%_60%] gap-4 overflow-hidden bg-black p-4 text-white">
            <style>{`@keyframes alt-attention{0%,100%{opacity:.78;transform:scale(1)}50%{opacity:1;transform:scale(1.025)}}@keyframes alt-aim{0%,100%{opacity:.75;transform:translate(-50%,-50%) scale(1)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.04)}}.alt-attention{animation:alt-attention 3.6s ease-in-out infinite}.alt-aim{animation:alt-aim 1.8s ease-in-out infinite}`}</style>
            <section className="flex min-h-0 flex-col items-center justify-center gap-3 overflow-hidden text-center">
              <img src={shark} alt="Mascote ALT FITNESS" className="max-h-[24dvh] w-auto shrink object-contain" />
              <div className="shrink-0">
                <p className="text-4xl font-black leading-none">Bem-vindo!</p>
                <p className="mt-1.5 text-xl font-black tracking-widest text-emerald-400">ALT FITNESS</p>
                <p className="mt-1 text-base text-white/70">
                  {relogio.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })} · {relogio.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                </p>
              </div>
              <div className="grid w-full max-w-md shrink-0 gap-2 text-left">
                <div className="alt-attention rounded-2xl border border-white/25 px-4 py-2" style={{ animationDelay: "0s" }}>
                  <p className="text-xl font-bold leading-tight">⌨️ 1. Teclado de senhas</p>
                  <p className="text-base leading-snug text-white/70">Digite sua matrícula no teclado de senhas</p>
                </div>
                <div className="alt-attention rounded-2xl border border-white/25 px-4 py-2" style={{ animationDelay: "1.2s" }}>
                  <p className="text-xl font-bold leading-tight">📱 2. QR Code</p>
                  <p className="text-base leading-snug text-white/70">Abra o aplicativo ALT Aluno e aproxime o QR Code da câmera</p>
                </div>
                <div className="alt-attention rounded-2xl border border-white/25 px-4 py-2" style={{ animationDelay: "2.4s" }}>
                  <p className="text-xl font-bold leading-tight">🙂 3. Facial</p>
                  <p className="text-base leading-snug text-white/70">Olhe para a câmera por um instante</p>
                </div>
              </div>
            </section>

            <section className="relative flex min-h-0 flex-col gap-2">
              {/* Sem botoes na tela do aluno: aluno nao fecha a tela e
                  funcionario nao mexe em configuracao. Os antigos botoes
                  Tela cheia/Fechar apareciam como retangulos brancos sem
                  texto no fundo preto. Tela cheia entra no primeiro toque. */}
              <div className="flex shrink-0 items-center">
                <p className="text-xl font-bold">🙂 Câmera</p>
              </div>
              <div className="relative min-h-0 flex-1 overflow-hidden rounded-3xl border-2 border-emerald-400/60 bg-white/5">
                <video autoPlay muted playsInline ref={monitorVideoRef} className="absolute inset-0 h-full w-full object-cover" />
                {monitorAim && !monitorGuide && !(lastSko12Access && Date.now() - new Date(lastSko12Access.at).getTime() < 15_000) && (
                  <div aria-hidden className="alt-aim pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[36%] max-w-[340px]">
                    <span className="absolute left-0 top-0 h-10 w-10 rounded-tl-2xl border-l-4 border-t-4 border-emerald-300" />
                    <span className="absolute right-0 top-0 h-10 w-10 rounded-tr-2xl border-r-4 border-t-4 border-emerald-300" />
                    <span className="absolute bottom-0 left-0 h-10 w-10 rounded-bl-2xl border-b-4 border-l-4 border-emerald-300" />
                    <span className="absolute bottom-0 right-0 h-10 w-10 rounded-br-2xl border-b-4 border-r-4 border-emerald-300" />
                  </div>
                )}
                <FacialRecognizer videoRef={monitorVideoRef} enabled={(f as any).allow_face === true} onIdentify={(matricula) => { void identifyAtComputer(matricula, "facial").then(() => window.setTimeout(() => setMonitorStatus("Aproxime o QR Code ou olhe para a câmera."), 4000)); }} onStatus={setMonitorStatus} onGuide={setMonitorGuide} />
                {lastSko12Access && Date.now() - new Date(lastSko12Access.at).getTime() < 15_000 && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-6 text-center">
                    <p className={"text-7xl font-black " + (lastSko12Access.allowed ? (lastSko12Access.direction === "saida" ? "text-sky-400" : "text-emerald-400") : "text-red-400")}>{lastSko12Access.allowed ? "LIBERADO" : "ATENÇÃO"}</p>
                    <p className="text-4xl font-bold">{lastSko12Access.name ?? "Não identificado"}</p>
                    {lastSko12Access.allowed ? (
                      <p className={"animate-pulse rounded-2xl px-6 py-3 text-4xl font-black text-black " + (lastSko12Access.direction === "saida" ? "bg-sky-400" : "bg-emerald-500")}>{lastSko12Access.direction === "saida" ? "➡️ GIRE A CATRACA — ATÉ LOGO!" : "➡️ GIRE A CATRACA — SEJA BEM-VINDO!"}</p>
                    ) : (
                      <p className="text-2xl text-white/80">{lastSko12Access.message}</p>
                    )}
                  </div>
                )}
              </div>
              {/* Uma informacao de cada vez: evento (QR lido/reconhecido) tem
                  prioridade; senao a orientacao do rosto; senao o convite. */}
              <p className="alt-attention flex h-8 shrink-0 items-center justify-center truncate text-center text-lg font-semibold text-white">
                {/lido|reconhecido|indisponível|Nenhum cadastro|não reconhecido/i.test(monitorStatus) ? monitorStatus : (monitorGuide || monitorStatus)}
              </p>
            </section>
          </div>
        )}

        <DynamicQrControl isAdmin={!!staff?.isAdmin} />

        <section className="grid gap-3 rounded-lg border border-primary/30 bg-card p-4">
          <h3 className="text-base font-bold">Identificação pelo computador da recepção</h3>
          <p className="text-sm text-muted-foreground">O SKO-12 é reconhecido pelos dois sistemas: o SCA Fit continua recebendo a digitação normalmente, sem nenhuma alteração, e o agente local captura a mesma matrícula em segundo plano para validar nos cadastros do ALT FITNESS, mesmo com o SCA Fit em primeiro plano ou fechado. Pressione Enter para confirmar. A webcam conectada à CPU lê o QR Code do aplicativo do aluno.</p>
          <div className="flex flex-wrap gap-2">
            <Badge variant="success">SKO 12 — teclado principal</Badge>
            <Badge variant="secondary">Webcam USB — QR Code</Badge>
          </div>
          <div className="flex gap-2">
            <Input
              ref={keyboardInputRef}
              autoFocus
              disabled={f.allow_sko12 === false}
              value={keyboardCode}
              onChange={(event) => setKeyboardCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 30))}
              onKeyDown={(event) => {
                // Mantém a digitação no campo e também aceita o mapa HID com Num Lock desligado.
                const digit = getSko12Digit(event);
                if (digit !== null && !/^[0-9]$/.test(event.key)) {
                  event.preventDefault();
                  setKeyboardCode((old) => (old + digit).slice(0, 30));
                  return;
                }
                if (event.key === "Enter" && keyboardCode.trim()) {
                  event.preventDefault();
                  void identifyAtComputer(keyboardCode, "teclado");
                  setKeyboardCode("");
                }
              }}
              placeholder="Clique aqui e digite a matrícula no SKO 12; confirme no Enter"
              inputMode="numeric"
              aria-label="Entrada pelo teclado SKO 12"
            />
            <Button disabled={f.allow_sko12 === false} onClick={() => { if (keyboardCode.trim()) { void identifyAtComputer(keyboardCode, "teclado"); setKeyboardCode(""); keyboardInputRef.current?.focus(); } }}>Confirmar</Button>
            <Button
              type="button"
              variant="outline"
              disabled={f.allow_sko12 === false}
              onClick={async () => {
                try {
                  const response = await fetch("http://127.0.0.1:3001/sko12/ativar", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "scrolllock", force: true }),
                  });
                  const result = await response.json().catch(() => ({}));
                  if (isOutdatedAgent(result)) throw new Error(outdatedAgentMessage(result));
                  if (!response.ok || !result.ok) {
                    const detail = result.message || result.error || "resposta sem diagnóstico";
                    throw new Error(`Agente local não conseguiu ativar o SKO-12 (HTTP ${response.status}): ${detail}`);
                  }
                  keyboardInputRef.current?.focus();
                  toast.info(result.already_active
                    ? "O programa do teclado (scaTeclado.exe) já está aberto e foi mantido. Confira o LED verde do SKO-12."
                    : "Programa do teclado (scaTeclado.exe) aberto pelo agente. Confira o LED verde do SKO-12.");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Não foi possível ativar o SKO-12. Confira se o Agente Local atualizado está aberto.");
                }
              }}
            >
              Ativar teclado SKO 12
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={f.allow_sko12 === false}
              onClick={async () => {
                try {
                  const response = await fetch("http://127.0.0.1:3001/sko12/modo", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ modo: "alt" }),
                  });
                  const result = await response.json().catch(() => ({}));
                  if (isOutdatedAgent(result)) throw new Error(outdatedAgentMessage(result));
                  if (!response.ok || !result.ok) throw new Error(result.message || "Não foi possível assumir o teclado.");
                  if (result.procurando) toast.info(result.message || "Procurando o teclado: digite a matrícula no teclado físico e aperte a tecla verde.", { duration: 12000 });
                  else toast.success("Teclado SKO-12 agora está no ALT FITNESS. Digite a matrícula no teclado de senhas.");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Não foi possível assumir o teclado.");
                }
              }}
            >
              Usar teclado no ALT
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={f.allow_sko12 === false}
              onClick={async () => {
                try {
                  const response = await fetch("http://127.0.0.1:3001/sko12/modo", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ modo: "sca" }),
                  });
                  const result = await response.json().catch(() => ({}));
                  if (isOutdatedAgent(result)) throw new Error(outdatedAgentMessage(result));
                  if (!response.ok || !result.ok) throw new Error(result.message || "Não foi possível devolver o teclado ao SCA.");
                  toast.success("Teclado SKO-12 devolvido ao SCA. Confira o LED verde.");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Não foi possível devolver o teclado ao SCA.");
                }
              }}
            >
              Devolver teclado ao SCA
            </Button>
          </div>
          {sko12Serial?.modo === "alt" && sko12Serial.procurando && !sko12Serial.aberto && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
              <p className="font-bold">Procurando o teclado SKO-12</p>
              <p className="mt-1">{sko12Serial.erro}</p>
            </div>
          )}
          {sko12Serial?.modo === "alt" && sko12Serial.erro && !sko12Serial.aberto && !sko12Serial.procurando && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900" role="alert">
              <p className="font-bold">Teclado SKO-12 ainda não está lendo no ALT</p>
              <p className="mt-1">{sko12Serial.erro}</p>
              <p className="mt-1">
                {sko12Serial.erro.includes("Nenhuma porta serial")
                  ? "Um passo por vez: confira se o cabo USB do SKO-12 está bem encaixado no teclado e no computador. Quando o cabo voltar, o agente detecta a porta nova sozinho; se precisar, clique em “Usar teclado no ALT”."
                  : "Um passo por vez: feche o SCA se ele estiver aberto, clique em “Devolver teclado ao SCA”, espere a luz verde e depois clique em “Usar teclado no ALT”. Não precisa fechar o ALT."}
              </p>
            </div>
          )}
          {sko12Serial?.modo === "alt" && sko12Serial.aberto && (
            <p className="text-sm font-semibold text-green-700">
              Teclado SKO-12 lendo no ALT FITNESS{sko12Serial.porta ? " (" + sko12Serial.porta + ")" : ""}. Digite a matrícula e aperte a tecla verde.
            </p>
          )}
          <Button variant="outline" disabled={f.allow_qrcode === false} onClick={() => setCameraActive((v) => !v)}>
            {cameraActive ? "Parar leitura da webcam" : "Abrir câmera para ler QR Code"}
          </Button>
          {cameraActive && <video ref={videoRef} className="max-h-72 w-full rounded-lg bg-black object-contain" muted playsInline />}
          <p className="text-xs text-muted-foreground">O teclado de senhas SKO-12 trabalha com um sistema por vez. Com o SCA aberto, ele reconhece no SCA. Para usar no ALT FITNESS, clique em “Usar teclado no ALT”: o agente fecha só o programa do teclado do SCA e assume o teclado. Para voltar, clique em “Devolver teclado ao SCA”. A leitura pela webcam usa a câmera conectada ao mesmo computador.</p>
        </section>

        <section className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-3">
          <h3 className="text-base font-bold sm:col-span-3">Comunicação com a catraca</h3>
          <Field label="Endereço IP">
            <Input value={String(f.turnstile_ip ?? "192.168.0.229")} onChange={(e) => set("turnstile_ip", e.target.value)} />
          </Field>
          <Field label="Porta TCP">
            <Input type="number" min="1" max="65535" value={String(f.turnstile_port ?? 3000)} onChange={(e) => set("turnstile_port", Number(e.target.value))} />
          </Field>
          <Field label="Tempo de liberação (segundos)">
            <Input type="number" min="1" max="30" value={String(f.release_seconds ?? 5)} onChange={(e) => set("release_seconds", Number(e.target.value))} />
          </Field>
          <Field label="Mensagem no visor" >
            <Input value={String(f.welcome_message ?? "Bem-vindo")} onChange={(e) => set("welcome_message", e.target.value)} />
          </Field>
          <Field label="Regra da biometria">
            <Input value={String(f.fingerprint_rule ?? "CONSULTAR NÚMERO DE MATRÍCULA")} onChange={(e) => set("fingerprint_rule", e.target.value)} />
          </Field>
          <Field label="Regra do teclado">
            <Input value={String(f.keypad_rule ?? "CONSULTAR NÚMERO DE MATRÍCULA")} onChange={(e) => set("keypad_rule", e.target.value)} />
          </Field>
        </section>

        <section className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <h3 className="text-base font-bold sm:col-span-2">Formas de identificação permitidas</h3>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.allow_matricula !== false} onCheckedChange={(v) => set("allow_matricula", v === true)} /> Matrícula / digital vinculada à matrícula</label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.allow_sko12 !== false} onCheckedChange={(v) => set("allow_sko12", v === true)} /> Teclado USB SKO 12 (conectado à CPU)</label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.allow_password !== false} onCheckedChange={(v) => set("allow_password", v === true)} /> Senha no teclado</label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.allow_card !== false} onCheckedChange={(v) => set("allow_card", v === true)} /> Cartão / proximidade</label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.allow_qrcode !== false} onCheckedChange={(v) => set("allow_qrcode", v === true)} /> QR Code</label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={(f as any).allow_face === true} onCheckedChange={(v) => set("allow_face" as keyof Settings, v === true)} /> Reconhecimento facial (cadastro opcional e autorizado)</label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={f.block_inactive !== false} onCheckedChange={(v) => set("block_inactive", v === true)} /> Bloquear alunos inativos</label>
        </section>

        <section className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <h3 className="text-base font-bold sm:col-span-2">Acessos por dia</h3>
          <p className="text-sm text-muted-foreground sm:col-span-2">Aluno tem 2 acessos por dia (um de entrada e um de saída), valendo para teclado, QR Code e facial. Professor e administrador cadastrados em Funcionários (uma senha só de 6 dígitos para o sistema e para a catraca) passam ilimitado, sem plano nem vencimento. A lista abaixo continua valendo para outras matrículas ilimitadas. Ao liberar, a tela do aluno mostra piscando “GIRE A CATRACA — SEJA BEM-VINDO!” na entrada e “GIRE A CATRACA — ATÉ LOGO!” na saída.</p>
          <Field label="Acessos por dia do aluno">
            <Input type="number" min="0" max="20" value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} />
          </Field>
          <Field label="Matrículas ilimitadas (professores)">
            <Input value={unlimitedMatriculas} onChange={(e) => setUnlimitedMatriculas(e.target.value)} placeholder="Ex.: 1001, 1002" />
          </Field>
          <div className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => void saveAccessRule()} disabled={savingAccessRule}>
              Salvar regra de acessos no agente
            </Button>
          </div>
        </section>

        <FacialAccess enabled={(f as any).allow_face === true} onIdentify={(matricula) => void identifyAtComputer(matricula, "facial")} />

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending || isLoading}>
            <Save /> Salvar configurações
          </Button>
        </div>

        <section className="rounded-lg border border-border bg-muted/30 p-4 text-sm">
          <h3 className="mb-2 font-bold">Instalação no computador da recepção</h3>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Salve as configurações da catraca.</li>
            <li>Se o agente antigo estiver aberto, feche somente a janela “Agente Catraca - ALT FITNESS”.</li>
            <li>Baixe o Agente Local e extraia o ZIP na mesma pasta, substituindo os arquivos do programa. Não apague os arquivos de cache e de eventos pendentes.</li>
            <li>Instale o Node.js LTS, se ainda não estiver instalado.</li>
            <li>Execute <strong>iniciar-agente.bat</strong> para atualizar; em uma instalação nova, use <strong>instalar-inicio-automatico.bat</strong>.</li>
            <li>Volte a esta tela. O indicador deve mudar para “Agente conectado”.</li>
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">O agente mantém cópia local dos alunos e fila de frequência para continuar validando acessos quando a internet cair.</p>
        </section>
      </div>
    </ModuleWindow>
  );
}

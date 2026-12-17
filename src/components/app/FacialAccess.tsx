import { useEffect, useRef, useState, type RefObject } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";

type FaceMode = "register" | "recognize";
type FaceApi = any;

declare global {
  interface Window { faceapi?: FaceApi; }
}

const FACE_API_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.js";
const FACE_MODEL_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/";
const CONSENT_VERSION = "altfitness-face-consent-2026-11-v1";
let faceApiLoading: Promise<FaceApi> | null = null;
let modelsLoading: Promise<FaceApi> | null = null;

function loadFaceApi(): Promise<FaceApi> {
  if (window.faceapi) return Promise.resolve(window.faceapi);
  if (!faceApiLoading) {
    faceApiLoading = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-alt-face-api="true"]');
      if (existing) {
        existing.addEventListener("load", () => window.faceapi ? resolve(window.faceapi) : reject(new Error("Biblioteca facial indisponível.")), { once: true });
        existing.addEventListener("error", () => reject(new Error("Não foi possível carregar o módulo facial.")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = FACE_API_URL;
      script.async = true;
      script.dataset["altFaceApi"] = "true";
      script.onload = () => window.faceapi ? resolve(window.faceapi) : reject(new Error("Biblioteca facial não inicializou."));
      script.onerror = () => reject(new Error("Falha ao baixar o módulo facial. Verifique a internet."));
      document.head.appendChild(script);
    });
  }
  return faceApiLoading;
}

async function loadModels(): Promise<FaceApi> {
  const api = await loadFaceApi();
  if (!modelsLoading) {
    modelsLoading = Promise.all([
      api.nets.ssdMobilenetv1.loadFromUri(FACE_MODEL_URL),
      api.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL),
      api.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL),
    ]).then(() => api).catch((error) => {
      modelsLoading = null;
      throw error;
    });
  }
  return modelsLoading;
}

export function faceGuide(box: any, videoWidth: number, videoHeight: number, perfect = "Perfeito! Mantenha o rosto assim, olhando para a câmera."): string {
  if (!box || !videoWidth || !videoHeight) return "Posicione o rosto em frente à câmera.";
  const w = box.width / videoWidth;
  const cx = (box.x + box.width / 2) / videoWidth;
  const cy = (box.y + box.height / 2) / videoHeight;
  if (w < 0.16) return "Aproxime mais o rosto da câmera.";
  if (w > 0.48) return "Afaste um pouco o rosto da câmera.";
  if (cx < 0.38) return "Mova o rosto um pouco para a direita.";
  if (cx > 0.62) return "Mova o rosto um pouco para a esquerda.";
  if (cy < 0.32) return "Abaixe um pouco o rosto.";
  if (cy > 0.68) return "Levante um pouco o rosto.";
  return perfect;
}

// Quadradinho de deteccao: aparece onde o rosto esta e some quando nao ha
// ninguem na frente da camera. Sem oval fixo na tela.
export type FaceBox = { x: number; y: number; width: number; height: number };
export function FaceBoxOverlay({ box, videoRef }: { box: FaceBox | null; videoRef: RefObject<HTMLVideoElement | null> }) {
  const video = videoRef.current;
  if (!box || !video || !video.videoWidth || !video.videoHeight || !video.clientWidth || !video.clientHeight) return null;
  // O video usa object-cover: converte a caixa do quadro para a area exibida.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const offsetX = (video.videoWidth * scale - video.clientWidth) / 2;
  const offsetY = (video.videoHeight * scale - video.clientHeight) / 2;
  const style = {
    left: ((box.x * scale - offsetX) / video.clientWidth * 100) + "%",
    top: ((box.y * scale - offsetY) / video.clientHeight * 100) + "%",
    width: (box.width * scale / video.clientWidth * 100) + "%",
    height: (box.height * scale / video.clientHeight * 100) + "%",
  };
  return <div aria-hidden className="pointer-events-none absolute rounded-xl border-[3px] border-emerald-400 shadow-[0_0_0_2px_rgba(0,0,0,0.45)] transition-all duration-150" style={style} />;
}

function cameraErrorMessage(error: any): string {
  const name = error?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Permissão de câmera negada. Clique no cadeado ao lado do endereço, deixe Câmera: Permitir e tente de novo.";
  if (name === "NotReadableError" || name === "AbortError") return "A webcam está ocupada por outro programa (SCA Fit ou a tela do aluno aberta). Feche/minimize a janelinha da webcam do SCA e tente de novo.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Nenhuma webcam encontrada neste computador. Confira o cabo USB da câmera.";
  return "Não foi possível abrir a webcam. Confira a conexão e a permissão de câmera do navegador.";
}

function eyeRatio(points: any[]): number {
  const distance = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y);
  if (!points || points.length < 6) return 1;
  return (distance(points[1], points[5]) + distance(points[2], points[4])) / (2 * distance(points[0], points[3]));
}

export function FacialAccess({ enabled, onIdentify, fixedMatricula, registerOnly }: { enabled: boolean; onIdentify: (matricula: string) => void; fixedMatricula?: string | number; registerOnly?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onIdentifyRef = useRef(onIdentify);
  useEffect(() => { onIdentifyRef.current = onIdentify; }, [onIdentify]);
  const streamRef = useRef<MediaStream | null>(null);
  const blinkRef = useRef(0);
  const candidateRef = useRef<{ label: string; count: number } | null>(null);
  const busyRef = useRef(false);
  const [mode, setMode] = useState<FaceMode>("register");
  const [cameraActive, setCameraActive] = useState(false);
  const [matricula, setMatricula] = useState(fixedMatricula != null ? String(fixedMatricula) : "");
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState("O cadastro facial é opcional e exige autorização expressa do aluno.");
  const [working, setWorking] = useState(false);
  const [guide, setGuide] = useState("Posicione o rosto em frente à câmera.");
  const [faceBox, setFaceBox] = useState<FaceBox | null>(null);

  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let interval = 0;
    async function openCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        streamRef.current = stream;
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (mode === "recognize") {
          setStatus("Olhe para a câmera e pisque uma vez para confirmar presença.");
          interval = window.setInterval(async () => {
            if (busyRef.current || !videoRef.current) return;
            busyRef.current = true;
            try {
              const api = await loadModels();
              const result = await api.detectSingleFace(videoRef.current).withFaceLandmarks().withFaceDescriptor();
              if (!result) { setFaceBox(null); return; }
              setFaceBox(result.detection.box);
              const landmarks = result.landmarks;
              const ratio = (eyeRatio(landmarks.getLeftEye()) + eyeRatio(landmarks.getRightEye())) / 2;
              if (ratio < 0.19) blinkRef.current = 1;
              else if (blinkRef.current === 1 && ratio > 0.23) blinkRef.current = 2;
              if (blinkRef.current !== 2) return;

              const { data, error } = await (supabase as any).from("student_face_templates")
                .select("student_id, descriptor, students(matricula,name)");
              if (error) throw error;
              const labeled = (data ?? []).filter((row: any) => Array.isArray(row.descriptor) && row.students?.matricula)
                .map((row: any) => new api.LabeledFaceDescriptors(String(row.students.matricula), [new Float32Array(row.descriptor)]));
              if (!labeled.length) { setStatus("Nenhum cadastro facial autorizado foi encontrado."); setCameraActive(false); return; }
              const matcher = new api.FaceMatcher(labeled, 0.48);
              const match = matcher.findBestMatch(result.descriptor);
              if (match.label !== "unknown") {
                const previousCandidate = candidateRef.current;
                const candidateCount = previousCandidate && previousCandidate.label === match.label ? previousCandidate.count + 1 : 1;
                candidateRef.current = { label: match.label, count: candidateCount };
                if (candidateCount < 2) {
                  setStatus("Rosto localizado. Mantenha o rosto de frente por um instante…");
                  return;
                }
                const found = (data ?? []).find((row: any) => String(row.students?.matricula) === match.label);
                if (found) {
                  setStatus("Rosto reconhecido: " + (found.students?.name ?? "aluno") + ". Validando acesso…");
                  setCameraActive(false);
                  onIdentifyRef.current(match.label);
                }
              } else {
                candidateRef.current = null;
                setStatus("Rosto não reconhecido. Tente novamente ou use matrícula/QR Code.");
                blinkRef.current = 0;
              }
            } catch (error) {
              setStatus(error instanceof Error ? error.message : "Erro durante o reconhecimento facial.");
              setCameraActive(false);
            } finally {
              busyRef.current = false;
            }
          }, 500);
        } else {
          setStatus("Câmera pronta. Siga a orientação sobre a imagem e capture o rosto.");
          interval = window.setInterval(async () => {
            if (busyRef.current || !videoRef.current || videoRef.current.readyState < 2) return;
            busyRef.current = true;
            try {
              const api = await loadModels();
              const detections = await api.detectAllFaces(videoRef.current);
              if (detections.length === 0) { setFaceBox(null); setGuide("Nenhum rosto encontrado. Posicione o rosto em frente à câmera."); }
              else if (detections.length > 1) { setFaceBox(null); setGuide("Deixe somente o aluno na frente da câmera."); }
              else { setFaceBox(detections[0].box); setGuide(faceGuide(detections[0].box, videoRef.current.videoWidth, videoRef.current.videoHeight)); }
            } catch { setGuide("Carregando o reconhecimento facial… mantenha o rosto em frente à câmera."); }
            finally { busyRef.current = false; }
          }, 600);
        }
      } catch (error) {
        setStatus(cameraErrorMessage(error));
        setCameraActive(false);
      }
    }
    void openCamera();
    return () => {
      cancelled = true;
      if (interval) window.clearInterval(interval);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [cameraActive, mode]);

  function start(nextMode: FaceMode) {
    blinkRef.current = 0;
    candidateRef.current = null;
    setMode(nextMode);
    setStatus("Abrindo a câmera…");
    setGuide("Posicione o rosto em frente à câmera.");
    setFaceBox(null);
    setCameraActive(true);
    void loadModels().catch((error) => {
      setStatus((error instanceof Error ? error.message : "Não foi possível carregar o módulo facial.") + " A câmera continua aberta; confira a internet e tente capturar novamente.");
    });
  }

  async function registerFace() {
    if (!consent) { setStatus("Confirme primeiro que o aluno recebeu as informações e autorizou o cadastro."); return; }
    if (!/^\d+$/.test(matricula.trim())) { setStatus("Informe a matrícula numérica do aluno."); return; }
    if (!videoRef.current || !cameraActive || mode !== "register") { setStatus("Abra a câmera no modo de cadastro antes de capturar."); return; }
    setWorking(true);
    try {
      const api = await loadModels();
      const detections = await api.detectAllFaces(videoRef.current).withFaceLandmarks().withFaceDescriptors();
      if (detections.length !== 1) throw new Error(detections.length === 0 ? "Nenhum rosto detectado. Ajuste a iluminação e tente novamente." : "Deixe apenas o aluno na frente da câmera.");
      const { data: student, error: studentError } = await supabase.from("students").select("id,name,matricula").eq("matricula", Number(matricula)).single();
      if (studentError || !student) throw new Error("Matrícula não encontrada.");
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await (supabase as any).from("student_face_templates").upsert({
        student_id: student.id,
        descriptor: Array.from(detections[0].descriptor as Float32Array),
        consent_at: new Date().toISOString(),
        consent_text_version: CONSENT_VERSION,
        recorded_by: auth.user?.id ?? null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "student_id" });
      if (error) throw error;
      setStatus("Cadastro facial registrado para " + student.name + ". A imagem é processada temporariamente no navegador; somente o vetor biométrico é gravado no banco com acesso restrito pela permissão de catraca.");
      setConsent(false);
      setCameraActive(false);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Não foi possível cadastrar este rosto.");
    } finally {
      setWorking(false);
    }
  }

  async function removeFace() {
    if (!/^\d+$/.test(matricula.trim())) { setStatus("Informe a matrícula para remover o cadastro."); return; }
    if (!window.confirm("Remover o cadastro facial deste aluno?")) return;
    setWorking(true);
    try {
      const { data: student, error: studentError } = await supabase.from("students").select("id").eq("matricula", Number(matricula)).single();
      if (studentError || !student) throw new Error("Matrícula não encontrada.");
      const { error } = await (supabase as any).from("student_face_templates").delete().eq("student_id", student.id);
      if (error) throw error;
      setStatus("Cadastro facial removido. O aluno continua podendo entrar por matrícula, senha ou QR Code.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Não foi possível remover o cadastro.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="grid gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold">Reconhecimento facial</h3>
          <p className="text-xs text-muted-foreground">Cadastro individual autorizado e identificação pela webcam da recepção.</p>
        </div>
        <Badge variant={enabled ? "success" : "secondary"}>{enabled ? "Experimental ativa" : "Desativada"}</Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <Input value={matricula} disabled={fixedMatricula != null} onChange={(event) => setMatricula(event.target.value.replace(/\D/g, "").slice(0, 12))} placeholder="Matrícula do aluno para cadastrar/remover o rosto" inputMode="numeric" />
        <Button variant="outline" disabled={working || !matricula.trim()} onClick={removeFace}>Remover cadastro facial</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={working} onClick={() => start("register")}>Abrir câmera para cadastro</Button>
        {!registerOnly && <Button disabled={!enabled || working} onClick={() => start("recognize")}>Iniciar reconhecimento facial</Button>}
        {cameraActive && <Button variant="destructive" onClick={() => { setCameraActive(false); setFaceBox(null); }}>Parar câmera</Button>}
      </div>
      {cameraActive && (
        <div className="relative mx-auto w-full max-w-xl overflow-hidden rounded-lg bg-black">
          <video ref={videoRef} className="aspect-[4/3] w-full object-cover" muted playsInline />
          <FaceBoxOverlay box={faceBox} videoRef={videoRef} />
          <p className="absolute bottom-2 left-1/2 w-max max-w-[94%] -translate-x-1/2 rounded-full bg-black/80 px-4 py-1.5 text-center text-sm font-bold text-white">{guide}</p>
        </div>
      )}
      {mode === "register" && cameraActive && (
        <div className="grid gap-2 rounded-md border p-3">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={consent} onCheckedChange={(value) => setConsent(value === true)} />
            <span>Confirmo que o aluno foi informado sobre a finalidade de controle de acesso, que o cadastro é opcional, que existem outras formas de entrada e que ele autorizou expressamente o uso do dado biométrico facial. A autorização pode ser retirada e o cadastro excluído.</span>
          </label>
          <p className="text-xs text-muted-foreground">Texto sugerido para apresentar ao aluno (a confirmação abaixo registra o atendente que recebeu a autorização, não substitui o registro/termo de autorização do aluno): “Autorizo a Academia ALT FITNESS a utilizar meu dado biométrico facial exclusivamente para identificação e controle de acesso. Sei que o cadastro é opcional, posso utilizar matrícula ou QR Code e posso solicitar a exclusão do cadastro.”</p>
          <Button disabled={!consent || working} onClick={registerFace}>Capturar rosto e registrar autorização</Button>
        </div>
      )}
      <p className="text-sm text-muted-foreground" role="status">{status}</p>
      <p className="text-xs text-muted-foreground">Privacidade e segurança: a câmera é processada no próprio navegador; a biblioteca e os modelos são baixados do CDN jsDelivr, mas o vídeo não é enviado ao CDN. O módulo grava um vetor biométrico, não a fotografia, e o banco limita o acesso à permissão de catraca. A confirmação registra o atendente que declarou ter recebido a autorização. ATENÇÃO: a biblioteca facial utilizada está arquivada e este módulo é experimental; não habilite como meio oficial de acesso antes de substituir/avaliar a dependência e realizar auditoria e testes. A piscada é uma verificação básica de presença, não uma certificação anti-fraude; mantenha matrícula/QR como alternativas.</p>
    </section>
  );
}

// Reconhecimento automatico na tela do aluno (monitor 2), usando o mesmo
// video ja aberto para leitura de QR Code. Nao abre uma segunda camera.
export function FacialRecognizer({ videoRef, enabled, onIdentify, onStatus, onGuide }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  enabled: boolean;
  onIdentify: (matricula: string) => void;
  onStatus?: (status: string) => void;
  onGuide?: (guide: string) => void;
}) {
  const onIdentifyRef = useRef(onIdentify);
  useEffect(() => { onIdentifyRef.current = onIdentify; }, [onIdentify]);
  const onStatusRef = useRef(onStatus);
  useEffect(() => { onStatusRef.current = onStatus; }, [onStatus]);
  const onGuideRef = useRef(onGuide);
  useEffect(() => { onGuideRef.current = onGuide; }, [onGuide]);
  const [faceBox, setFaceBox] = useState<FaceBox | null>(null);

  useEffect(() => {
    if (!enabled) { setFaceBox(null); onGuideRef.current?.(""); return; }
    let cancelled = false;
    let busy = false;
    let blink = 0;
    let candidate: { label: string; count: number } | null = null;
    let lastIdentified: { label: string; at: number } | null = null;
    let templates: any[] | null = null;
    const interval = window.setInterval(async () => {
      const video = videoRef.current;
      if (busy || cancelled || document.hidden || !video || video.readyState < 2 || !video.videoWidth) return;
      busy = true;
      try {
        const api = await loadModels();
        const result = await api.detectSingleFace(video).withFaceLandmarks().withFaceDescriptor();
        if (cancelled) return;
        if (!result) { setFaceBox(null); onGuideRef.current?.(""); return; }
        setFaceBox(result.detection.box);
        onGuideRef.current?.(faceGuide(result.detection.box, video.videoWidth, video.videoHeight, "Perfeito! Pisque uma vez para confirmar."));
        const ratio = (eyeRatio(result.landmarks.getLeftEye()) + eyeRatio(result.landmarks.getRightEye())) / 2;
        if (ratio < 0.19) blink = 1;
        else if (blink === 1 && ratio > 0.23) blink = 2;
        if (blink !== 2) return;
        if (!templates) {
          const { data, error } = await (supabase as any).from("student_face_templates")
            .select("student_id, descriptor, students(matricula,name)");
          if (error) throw error;
          templates = data ?? [];
        }
        const labeled = templates.filter((row: any) => Array.isArray(row.descriptor) && row.students?.matricula)
          .map((row: any) => new api.LabeledFaceDescriptors(String(row.students.matricula), [new Float32Array(row.descriptor)]));
        if (!labeled.length) { onStatusRef.current?.("Nenhum cadastro facial encontrado. Cadastre no cadastro do aluno, aba Facial."); blink = 0; return; }
        const match = new api.FaceMatcher(labeled, 0.48).findBestMatch(result.descriptor);
        if (match.label === "unknown") {
          candidate = null; blink = 0;
          onStatusRef.current?.("Rosto não reconhecido. Tente novamente ou use matrícula/QR Code.");
          return;
        }
        candidate = candidate && candidate.label === match.label ? { label: match.label, count: candidate.count + 1 } : { label: match.label, count: 1 };
        if (candidate.count < 2) return;
        if (lastIdentified && lastIdentified.label === match.label && Date.now() - lastIdentified.at < 15000) return;
        lastIdentified = { label: match.label, at: Date.now() };
        candidate = null; blink = 0;
        const found = templates.find((row: any) => String(row.students?.matricula) === match.label);
        onStatusRef.current?.("Rosto reconhecido: " + (found?.students?.name ?? "aluno") + ". Validando acesso…");
        onIdentifyRef.current(match.label);
      } catch {
        // Modelos/camera ainda carregando: tenta no proximo ciclo.
      } finally { busy = false; }
    }, 900);
    return () => { cancelled = true; window.clearInterval(interval); setFaceBox(null); onGuideRef.current?.(""); };
  }, [enabled, videoRef]);

  return <FaceBoxOverlay box={faceBox} videoRef={videoRef} />;
}

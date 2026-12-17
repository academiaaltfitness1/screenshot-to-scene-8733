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
      script.onerror = () => { faceApiLoading = null; script.remove(); reject(new Error("Falha ao baixar o módulo facial. Verifique a internet e tente novamente.")); };
      document.head.appendChild(script);
    });
  }
  return faceApiLoading;
}

// O face-api escolhe o backend "wasm" por padrao, mas os arquivos do wasm
// nao sao carregados nesta pagina: sem inicializar o TensorFlow antes, a
// captura quebra com "backend 'wasm' has not yet been initialized".
// Inicializa de verdade (webgl e, se falhar, cpu) e aguarda o tf.ready()
// antes de carregar os modelos ou detectar qualquer rosto.
async function initBackend(api: FaceApi): Promise<void> {
  const tf = api?.tf;
  if (!tf?.setBackend || !tf?.ready) return;
  const current = typeof tf.getBackend === "function" ? tf.getBackend() : null;
  if (current === "webgl" || current === "cpu") { await tf.ready(); return; }
  for (const backend of ["webgl", "cpu"]) {
    try {
      const ok = await tf.setBackend(backend);
      if (ok === false) continue;
      await tf.ready();
      if (tf.getBackend?.() === backend) return;
    } catch { /* tenta o proximo backend */ }
  }
  throw new Error("Não foi possível iniciar o reconhecimento facial neste computador. Feche e abra a câmera novamente.");
}

// Erros tecnicos (ingles/biblioteca) viram portugues simples na tela.
export function friendlyFaceError(error: unknown, fallback = "Não foi possível concluir o reconhecimento facial. Tente novamente."): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (/wasm|backend|tf\.ready|setBackend|tensorflow/i.test(raw)) return "O reconhecimento facial ainda estava carregando. Aguarde alguns segundos e clique em Capturar novamente.";
  if (/failed to fetch|network|load.*model|404/i.test(raw)) return "Não foi possível baixar o módulo facial. Confira a internet e tente novamente.";
  if (/[\u00C0-\u024F]|Não|não|câmera|rosto|aluno|autoriza|matrícula|banco|cadastro/i.test(raw) && !/^[A-Z][a-z]+ [a-z]+/.test(raw)) return raw;
  if (/^[\x00-\x7F]+$/.test(raw) && /[a-z]{3,} [a-z]{3,}/.test(raw)) return fallback;
  return raw || fallback;
}

function tinyOptions(api: FaceApi, scoreThreshold = 0.4, inputSize = 320) {
  return api.TinyFaceDetectorOptions ? new api.TinyFaceDetectorOptions({ inputSize, scoreThreshold }) : undefined;
}

async function loadModels(): Promise<FaceApi> {
  const api = await loadFaceApi();
  if (!modelsLoading) {
    modelsLoading = (async () => {
      await initBackend(api);
      // Detector LEVE (tiny): o SSD MobileNet anterior bloqueava a tela do
      // PC da recepcao por segundos a cada deteccao (orientacao, captura e
      // monitor 2), e o clique de capturar ficava na fila. O tiny detecta
      // em fracao de segundo e os modelos sao bem menores de baixar.
      await Promise.all([
        api.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
        api.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL),
        api.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL),
      ]);
      // Aquece o detector uma vez: a primeira deteccao compila shaders/JIT
      // e era parte do delay de quem clicava em capturar logo ao abrir.
      try {
        const warm = document.createElement("canvas");
        warm.width = 320; warm.height = 240;
        await api.detectAllFaces(warm, tinyOptions(api, 0.4));
      } catch { /* aquecimento e opcional */ }
      return api;
    })().catch((error) => {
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
  return <div aria-hidden className="pointer-events-none absolute rounded-xl border-[3px] border-emerald-400 shadow-[0_0_0_2px_rgba(0,0,0,0.45)] " style={style} />;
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
  const capturingRef = useRef(false);
  const [mode, setMode] = useState<FaceMode>("register");
  const [cameraActive, setCameraActive] = useState(false);
  const [matricula, setMatricula] = useState(fixedMatricula != null ? String(fixedMatricula) : "");
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState("O cadastro facial é opcional e exige autorização expressa do aluno.");
  const [working, setWorking] = useState(false);
  const [guide, setGuide] = useState("Posicione o rosto em frente à câmera.");
  const [faceBox, setFaceBox] = useState<FaceBox | null>(null);
  const [statusKind, setStatusKind] = useState<"info" | "success" | "error">("info");
  const [registered, setRegistered] = useState(false);
  const [modelsReady, setModelsReady] = useState(false);
  // Foto congelada da captura: retorno visual imediato de que pegou o rosto.
  // Fica so nesta tela (nao e gravada no banco; grava-se o vetor facial).
  const [capturedPhoto, setCapturedPhoto] = useState(false);
  const frozenCanvasRef = useRef<HTMLCanvasElement>(null);
  const capturedRef = useRef(false);
  const guideRef = useRef("");
  const [captureFailed, setCaptureFailed] = useState(false);

  function showStatus(message: string, kind: "info" | "success" | "error" = "info") {
    setStatus(message);
    setStatusKind(kind);
  }

  useEffect(() => {
    if (fixedMatricula != null) setMatricula(String(fixedMatricula));
  }, [fixedMatricula]);

  // Modelos prontos desde que a aba Facial abre: baixar/inicializar na hora
  // do clique de capturar era espera de varios segundos com a pessoa parada.
  useEffect(() => {
    if (!registerOnly) return;
    let cancelled = false;
    void loadModels().then(() => { if (!cancelled) setModelsReady(true); }).catch(() => { if (!cancelled) setModelsReady(false); });
    return () => { cancelled = true; };
  }, [registerOnly]);

  // Mostra se este aluno ja tem facial gravada, sem precisar capturar de novo
  // para descobrir. Falha de consulta nao bloqueia um novo cadastro.
  useEffect(() => {
    if (!registerOnly || fixedMatricula == null) return;
    let cancelled = false;
    void (async () => {
      const { data: student } = await supabase.from("students").select("id,name").eq("matricula", Number(fixedMatricula)).maybeSingle();
      if (cancelled || !student) return;
      const { data: template, error } = await (supabase as any).from("student_face_templates").select("student_id,updated_at").eq("student_id", student.id).maybeSingle();
      if (cancelled || error) return;
      if (template) {
        setRegistered(true);
        showStatus("Reconhecimento facial já cadastrado para " + student.name + ". Para trocar, abra a câmera, confirme a autorização e capture novamente.", "success");
      }
    })();
    return () => { cancelled = true; };
  }, [fixedMatricula, registerOnly]);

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
              const result = await api.detectSingleFace(videoRef.current, tinyOptions(api)).withFaceLandmarks(true).withFaceDescriptor();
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
              setStatus(friendlyFaceError(error, "Erro durante o reconhecimento facial. Tente novamente ou use matrícula/QR Code."));
              setCameraActive(false);
            } finally {
              busyRef.current = false;
            }
          }, 500);
        } else {
          setStatus("Câmera pronta. Siga a orientação sobre a imagem e capture o rosto.");
          const guideCanvas = document.createElement("canvas");
          interval = window.setInterval(async () => {
            if (busyRef.current || capturingRef.current || capturedRef.current || document.hidden || !videoRef.current || videoRef.current.readyState < 2) return;
            busyRef.current = true;
            try {
              const api = await loadModels();
              // Orientacao em quadro reduzido (320px): a deteccao completa no
              // video inteiro saturava o PC da recepcao e travava o clique
              // de capturar. A caixa e convertida de volta ao quadro real.
              const video = videoRef.current;
              const scale = Math.min(1, 320 / video.videoWidth);
              guideCanvas.width = Math.max(1, Math.round(video.videoWidth * scale));
              guideCanvas.height = Math.max(1, Math.round(video.videoHeight * scale));
              guideCanvas.getContext("2d")?.drawImage(video, 0, 0, guideCanvas.width, guideCanvas.height);
              const detections = await api.detectAllFaces(guideCanvas, tinyOptions(api, 0.4, 256));
              const showGuide = (text: string) => { if (guideRef.current !== text) { guideRef.current = text; setGuide(text); } };
              if (detections.length === 0) { setFaceBox(null); showGuide("Nenhum rosto encontrado. Posicione o rosto em frente à câmera."); }
              else if (detections.length > 1) { setFaceBox(null); showGuide("Deixe somente o aluno na frente da câmera."); }
              else {
                const b = detections[0].box;
                const box = { x: b.x / scale, y: b.y / scale, width: b.width / scale, height: b.height / scale };
                setFaceBox((prev) => prev && Math.abs(prev.x - box.x) < 6 && Math.abs(prev.y - box.y) < 6 && Math.abs(prev.width - box.width) < 6 ? prev : box);
                showGuide(faceGuide(box, video.videoWidth, video.videoHeight));
              }
            } catch (error) {
              const message = friendlyFaceError(error, "Não foi possível carregar o módulo facial.");
              setGuide(message);
              showStatus(message + " Confira a internet e clique em Abrir câmera novamente.", "error");
            }
            finally { busyRef.current = false; }
          }, 900);
        }
      } catch (error) {
        showStatus(cameraErrorMessage(error), "error");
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
    capturedRef.current = false;
    setCapturedPhoto(false);
    setCaptureFailed(false);
    showStatus("Abrindo a câmera…");
    setGuide("Posicione o rosto em frente à câmera.");
    setFaceBox(null);
    setCameraActive(true);
    void loadModels().then(() => {
      setModelsReady(true);
      if (nextMode === "register") showStatus("Câmera e reconhecimento prontos. Confirme a autorização e capture o rosto.");
    }).catch((error) => {
      setModelsReady(false);
      showStatus(friendlyFaceError(error, "Não foi possível carregar o módulo facial.") + " A câmera continua aberta; tente capturar novamente.", "error");
    });
  }

  async function registerFace() {
    if (working) return;
    if (!consent) { showStatus("Falta confirmar a autorização do aluno. Marque a caixinha de autorização para liberar a captura.", "error"); return; }
    if (!/^\d+$/.test(matricula.trim())) { showStatus("Informe a matrícula numérica do aluno.", "error"); return; }
    if (!videoRef.current || !cameraActive || mode !== "register") { showStatus("Abra a câmera para cadastro antes de capturar.", "error"); return; }
    const video = videoRef.current;
    if (video.readyState < 2 || !video.videoWidth) { showStatus("A imagem da webcam ainda não chegou. Aguarde aparecer na tela e capture novamente.", "error"); return; }
    // Congela NA HORA do clique, desenhando o quadro direto no canvas
    // visivel: sem codificar imagem e sem esperar deteccao nenhuma.
    const frozen = frozenCanvasRef.current;
    if (!frozen) { showStatus("A tela de captura ainda não está pronta. Aguarde um instante e capture novamente.", "error"); return; }
    frozen.width = video.videoWidth;
    frozen.height = video.videoHeight;
    frozen.getContext("2d")?.drawImage(video, 0, 0);
    capturedRef.current = true;
    setCapturedPhoto(true);
    setCaptureFailed(false);
    setWorking(true);
    capturingRef.current = true;
    showStatus("📸 Foto capturada! Registrando o rosto…");
    try {
      // Deixa a foto congelada pintar na tela antes da deteccao pesada,
      // para o retorno ser imediato mesmo se o PC estiver lento.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const api = await loadModels();
      setModelsReady(true);
      // Detecta na foto congelada (o que a pessoa esta vendo), no maximo
      // duas tentativas: sem esperar o ciclo de orientacao e sem repetir
      // a deteccao no video ao vivo, que era o delay gigante.
      // Detecta numa copia reduzida (480px) da foto congelada com o
      // detector leve: a imagem registrada e a do clique, e a deteccao
      // nao segura a tela. Segunda tentativa so se nao achou rosto.
      const detCanvas = document.createElement("canvas");
      const detScale = Math.min(1, 480 / frozen.width);
      detCanvas.width = Math.max(1, Math.round(frozen.width * detScale));
      detCanvas.height = Math.max(1, Math.round(frozen.height * detScale));
      detCanvas.getContext("2d")?.drawImage(frozen, 0, 0, detCanvas.width, detCanvas.height);
      let detection: any = null;
      let lastCount = 0;
      for (const scoreThreshold of [0.35, 0.2]) {
        const detections = await api.detectAllFaces(detCanvas, tinyOptions(api, scoreThreshold)).withFaceLandmarks(true).withFaceDescriptors();
        lastCount = detections.length;
        if (detections.length === 1 && detections[0].descriptor?.length === 128) { detection = detections[0]; break; }
        if (detections.length > 1) break;
      }
      if (!detection) {
        throw new Error(lastCount > 1
          ? "Foram encontrados vários rostos. Deixe somente o aluno na frente da câmera e capture novamente."
          : "Nenhum rosto foi detectado na captura. Melhore a luz, aproxime/afaste conforme a orientação sobre a imagem e tente novamente.");
      }

      // Uma ida ao banco em paralelo + gravacao que ja devolve a linha
      // gravada: antes eram 4 esperas em fila apos a captura.
      const [{ data: student, error: studentError }, { data: auth }] = await Promise.all([
        supabase.from("students").select("id,name,matricula").eq("matricula", Number(matricula)).maybeSingle(),
        supabase.auth.getUser(),
      ]);
      if (studentError) throw new Error("Não foi possível conferir o aluno no banco. Confira a internet e tente novamente.");
      if (!student) throw new Error("Matrícula não encontrada. Confira o cadastro do aluno.");
      const { data: saved, error } = await (supabase as any).from("student_face_templates").upsert({
        student_id: student.id,
        descriptor: Array.from(detection.descriptor as Float32Array),
        consent_at: new Date().toISOString(),
        consent_text_version: CONSENT_VERSION,
        recorded_by: auth.user?.id ?? null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "student_id" }).select("student_id").maybeSingle();
      if (error || !saved) {
        const detail = String(error?.message ?? error ?? "");
        throw new Error(/row-level security|permission|policy/i.test(detail)
          ? "O rosto foi capturado, mas o banco recusou a gravação por permissão. Entre com um usuário com permissão de catraca e tente novamente."
          : "O rosto foi capturado, mas não foi gravado no banco. Tente capturar novamente.");
      }
      setRegistered(true);
      setConsent(false);
      setCameraActive(false);
      setFaceBox(null);
      showStatus("✓ Cadastro facial registrado e confirmado para " + student.name + ". Ele já pode testar olhando para a câmera na tela do aluno por um instante.", "success");
    } catch (error) {
      setCaptureFailed(true);
      showStatus(friendlyFaceError(error, "Não foi possível cadastrar este rosto. Tente capturar novamente."), "error");
    } finally {
      capturingRef.current = false;
      setWorking(false);
    }
  }

  async function removeFace() {
    if (!/^\d+$/.test(matricula.trim())) { showStatus("Informe a matrícula para remover o cadastro.", "error"); return; }
    if (!window.confirm("Remover o cadastro facial deste aluno?")) return;
    setWorking(true);
    try {
      const { data: student, error: studentError } = await supabase.from("students").select("id").eq("matricula", Number(matricula)).maybeSingle();
      if (studentError) throw new Error("Não foi possível conferir o aluno no banco. Confira a internet e tente novamente.");
      if (!student) throw new Error("Matrícula não encontrada.");
      const { error } = await (supabase as any).from("student_face_templates").delete().eq("student_id", student.id);
      if (error) throw error;
      setRegistered(false);
      capturedRef.current = false;
      setCapturedPhoto(false);
      setCaptureFailed(false);
      setConsent(false);
      showStatus(cameraActive
        ? "Cadastro facial removido. A câmera continua aberta: confirme a autorização e capture novamente se quiser recadastrar."
        : "Cadastro facial removido. Para cadastrar de novo, clique em Abrir câmera para cadastro, confirme a autorização e capture o rosto.", "success");
    } catch (error) {
      showStatus(friendlyFaceError(error, "Não foi possível remover o cadastro."), "error");
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="grid gap-2 rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="font-bold leading-tight">Reconhecimento facial</h3>
          <p className="text-xs text-muted-foreground">Cadastro individual autorizado pela webcam da recepção.</p>
        </div>
        <div className="flex gap-1.5">
          {registered && <Badge variant="success">Facial cadastrada</Badge>}
          <Badge variant={enabled ? "success" : "secondary"}>{enabled ? "Ativa" : "Desativada"}</Badge>
        </div>
      </div>

      <p
        role="status"
        className={
          "rounded-md border px-3 py-2 text-sm font-semibold leading-snug " +
          (statusKind === "success"
            ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : statusKind === "error"
              ? "border-destructive/50 bg-destructive/10 text-destructive"
              : "border-border bg-muted/40 text-foreground")
        }
      >
        {status}
      </p>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="relative h-[min(44dvh,360px)] min-h-[230px] overflow-hidden rounded-lg bg-black">
          {cameraActive && <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" muted playsInline />}
          <canvas ref={frozenCanvasRef} aria-label="Foto capturada do aluno" className={"absolute inset-0 h-full w-full object-cover " + (capturedPhoto ? "" : "hidden")} />
          {capturedPhoto ? (
            <p className={"absolute left-1/2 top-2 w-max max-w-[94%] -translate-x-1/2 rounded-full px-4 py-1.5 text-center text-sm font-black text-white " + (captureFailed ? "bg-red-600/90" : registered && !cameraActive ? "bg-emerald-600/95" : "bg-black/80")}>
              {captureFailed ? "✕ Não registrou — capture novamente" : registered && !cameraActive ? "✓ Facial cadastrada" : "📸 Foto capturada — registrando…"}
            </p>
          ) : cameraActive ? (
            <>
              <FaceBoxOverlay box={faceBox} videoRef={videoRef} />
              <p className="absolute bottom-2 left-1/2 w-max max-w-[94%] -translate-x-1/2 rounded-full bg-black/80 px-4 py-1.5 text-center text-sm font-bold text-white">{guide}</p>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-white">
              <p className="text-base font-bold">{registered ? "Facial já registrada" : "Câmera fechada"}</p>
              <p className="max-w-sm text-sm text-white/75">
                {registered
                  ? "Para trocar o cadastro, abra a câmera, confirme a autorização e capture novamente."
                  : "Deixe a webcam livre (feche/minimize a janelinha do SCA e a tela do aluno, se estiverem usando a câmera) e clique em Abrir câmera para cadastro."}
              </p>
            </div>
          )}
        </div>

        <div className="grid gap-2">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Input className="h-9" value={matricula} disabled={fixedMatricula != null} onChange={(event) => setMatricula(event.target.value.replace(/\D/g, "").slice(0, 12))} placeholder="Matrícula do aluno" inputMode="numeric" />
            <Button className="h-9" size="sm" variant="outline" disabled={working || !matricula.trim()} onClick={removeFace}>Remover facial</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="h-9" size="sm" variant="outline" disabled={working} onClick={() => start("register")}>
              {registered ? "Abrir câmera para recadastrar" : "Abrir câmera para cadastro"}
            </Button>
            {!registerOnly && <Button className="h-9" size="sm" disabled={!enabled || working} onClick={() => start("recognize")}>Iniciar reconhecimento</Button>}
            {cameraActive && <Button className="h-9" size="sm" variant="destructive" onClick={() => { setCameraActive(false); setFaceBox(null); }}>Parar câmera</Button>}
          </div>

          {mode === "register" && (
            <div className="grid gap-2 rounded-md border p-2.5">
              <label className="flex items-start gap-2 text-[13px] leading-snug">
                <Checkbox className="mt-0.5" checked={consent} onCheckedChange={(value) => setConsent(value === true)} />
                <span><b>Autorização do aluno:</b> confirmo que ele foi informado, sabe que é opcional (pode usar matrícula/QR) e autorizou expressamente o uso do dado biométrico facial para controle de acesso. Pode pedir a exclusão depois.</span>
              </label>
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer font-semibold">Texto para apresentar ao aluno</summary>
                <p className="mt-1">“Autorizo a Academia ALT FITNESS a utilizar meu dado biométrico facial exclusivamente para identificação e controle de acesso. Sei que o cadastro é opcional, posso utilizar matrícula ou QR Code e posso solicitar a exclusão do cadastro.” A confirmação registra o atendente que recebeu a autorização e não substitui o termo/registro do aluno.</p>
              </details>
              <Button className="h-10 w-full text-sm font-bold" disabled={working || !cameraActive} onClick={registerFace}>
                {working ? "Capturando e gravando…" : captureFailed ? "Capturar novamente" : "Capturar rosto e registrar"}
              </Button>
              {!cameraActive && <p className="text-xs text-muted-foreground">{registered ? "Facial já cadastrada. Para trocar, abra a câmera para recadastrar." : "Primeiro clique em Abrir câmera para cadastro; a orientação aparece sobre a imagem."}</p>}
              {cameraActive && !consent && <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">Marque a autorização acima para capturar.</p>}
              {cameraActive && consent && !modelsReady && <p className="text-xs text-muted-foreground">Carregando o reconhecimento facial… a captura aguarda ficar pronto.</p>}
            </div>
          )}

          <details className="text-xs leading-snug text-muted-foreground">
            <summary className="cursor-pointer font-semibold">Privacidade e segurança</summary>
            <p className="mt-1">A câmera é processada no próprio navegador; biblioteca/modelos vêm do CDN jsDelivr, mas o vídeo não é enviado ao CDN. Grava-se um vetor biométrico, não a fotografia, com acesso limitado pela permissão de catraca. Módulo experimental: a piscada é verificação básica de presença, não certificação anti-fraude; mantenha matrícula/QR como alternativas.</p>
          </details>
        </div>
      </div>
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
    let timer = 0;
    let candidate: { label: string; count: number } | null = null;
    let lastIdentified: { label: string; at: number } | null = null;
    let templates: { matricula: string; name: string; descriptor: Float32Array }[] | null = null;
    let templatesAt = 0;
    let faceSince = 0;
    let unknownShownAt = 0;
    let lastGuide = "";
    let boxExpiry = 0;
    const smallCanvas = document.createElement("canvas");
    const showGuide = (text: string) => { if (lastGuide !== text) { lastGuide = text; onGuideRef.current?.(text); } };

    // Cadastros e modelos carregam ja na abertura da tela do aluno, em
    // paralelo: antes os cadastros so eram buscados depois da piscada,
    // somando espera na frente da camera.
    async function loadTemplates(force = false) {
      if (!force && templates && Date.now() - templatesAt < 5 * 60_000) return templates;
      const { data, error } = await (supabase as any).from("student_face_templates")
        .select("student_id, descriptor, students(matricula,name)");
      if (error) throw error;
      templates = (data ?? [])
        .filter((row: any) => Array.isArray(row.descriptor) && row.descriptor.length === 128 && row.students?.matricula)
        .map((row: any) => ({ matricula: String(row.students.matricula), name: row.students?.name ?? "aluno", descriptor: new Float32Array(row.descriptor) }));
      templatesAt = Date.now();
      return templates;
    }
    void loadModels().catch(() => { /* tenta de novo no ciclo */ });
    void loadTemplates().catch(() => { /* tenta de novo no ciclo */ });

    // Ciclo auto-agendado: o proximo comeca 250ms depois que o anterior
    // termina. Antes era intervalo fixo de 900ms com descarte se ocupado
    // (na pratica 1,8s+ entre leituras) e exigia detectar uma piscada,
    // que dura ~200ms: quase nunca era capturada, por isso o aluno ficava
    // parado sem saber se ia reconhecer. Agora a confirmacao e o mesmo
    // rosto casando 2 vezes seguidas, com margem sobre o segundo colocado
    // para nao liberar a pessoa errada.
    async function cycle() {
      const video = videoRef.current;
      try {
        if (cancelled || document.hidden || !video || video.readyState < 2 || !video.videoWidth) return;
        const api = await loadModels();
        const known = await loadTemplates();
        if (cancelled) return;
        // Quadro reduzido (480px) com detector leve: rapido sem travar.
        const scale = Math.min(1, 480 / video.videoWidth);
        smallCanvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        smallCanvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        smallCanvas.getContext("2d")?.drawImage(video, 0, 0, smallCanvas.width, smallCanvas.height);
        const result = await api.detectSingleFace(smallCanvas, tinyOptions(api, 0.3)).withFaceLandmarks(true).withFaceDescriptor();
        if (cancelled) return;
        if (!result) {
          candidate = null; faceSince = 0;
          setFaceBox(null); showGuide("");
          return;
        }
        const b = result.detection.box;
        const box = { x: b.x / scale, y: b.y / scale, width: b.width / scale, height: b.height / scale };
        setFaceBox((prev) => prev && Math.abs(prev.x - box.x) < 8 && Math.abs(prev.y - box.y) < 8 && Math.abs(prev.width - box.width) < 8 ? prev : box);
        window.clearTimeout(boxExpiry);
        boxExpiry = window.setTimeout(() => { setFaceBox(null); showGuide(""); }, 2000);
        if (!faceSince) faceSince = Date.now();
        const guide = faceGuide(box, video.videoWidth, video.videoHeight, "Perfeito! Reconhecendo…");
        if (!known.length) {
          showGuide(guide);
          if (Date.now() - unknownShownAt > 15000) {
            unknownShownAt = Date.now();
            onStatusRef.current?.("Nenhum cadastro facial encontrado. Cadastre no cadastro do aluno, aba Facial.");
          }
          return;
        }
        // Distancia para cada cadastro (menor = mais parecido).
        const distances = known.map((row) => {
          let sum = 0;
          for (let i = 0; i < 128; i++) { const d = result.descriptor[i] - row.descriptor[i]; sum += d * d; }
          return { row, distance: Math.sqrt(sum) };
        }).sort((a, b2) => a.distance - b2.distance);
        const best = distances[0];
        const second = distances[1];
        // Limiar 0,52 (antes 0,48, rigido demais para o detector leve) e
        // margem de 0,07 sobre o segundo colocado: rosto parecido com dois
        // cadastros nao libera ninguem.
        const confident = best.distance <= 0.52 && (!second || second.distance - best.distance >= 0.07 || best.distance <= 0.42);
        if (!confident) {
          candidate = null;
          showGuide(guide === "Perfeito! Reconhecendo…" ? "Perfeito! Mantenha o rosto assim…" : guide);
          // So avisa "nao reconhecido" depois de alguns segundos de rosto
          // bem posicionado sem casar, sem repetir a cada ciclo.
          if (guide.startsWith("Perfeito") && Date.now() - faceSince > 4000 && Date.now() - unknownShownAt > 10000) {
            unknownShownAt = Date.now();
            onStatusRef.current?.("Rosto não reconhecido. Tente novamente ou use matrícula/QR Code.");
          }
          return;
        }
        showGuide("Perfeito! Reconhecendo…");
        if (lastIdentified && lastIdentified.label === best.row.matricula && Date.now() - lastIdentified.at < 15000) return;
        candidate = candidate && candidate.label === best.row.matricula ? { label: best.row.matricula, count: candidate.count + 1 } : { label: best.row.matricula, count: 1 };
        if (candidate.count < 2) return;
        lastIdentified = { label: best.row.matricula, at: Date.now() };
        candidate = null; faceSince = 0;
        onStatusRef.current?.("Rosto reconhecido: " + best.row.name + ". Validando acesso…");
        onIdentifyRef.current(best.row.matricula);
      } catch {
        // Modelos/camera/banco ainda carregando: tenta no proximo ciclo.
      } finally {
        if (!cancelled) timer = window.setTimeout(() => { void cycle(); }, 250);
      }
    }
    void cycle();
    return () => { cancelled = true; window.clearTimeout(timer); window.clearTimeout(boxExpiry); setFaceBox(null); onGuideRef.current?.(""); };
  }, [enabled, videoRef]);

  return <FaceBoxOverlay box={faceBox} videoRef={videoRef} />;
}

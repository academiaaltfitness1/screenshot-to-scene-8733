import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cake, Clock3, Headphones, Megaphone, Minus, Moon, Play, Plus, Repeat2, Sun, Trash2, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { synthesizeSpeech } from "@/lib/tts.functions";
import { useStaff } from "@/hooks/use-staff";
import { onSyncEvent, sendSyncEvent, sendSyncEventAsync, startAdminSync, syncDeviceId } from "@/lib/admin-sync";
import { isPhoneLike } from "@/lib/device";
import { organizacaoAudio, toalhaAudio, fechamentoAudio, testeAudio, aniversarioAudio, trajesAudio, bomDiaSemanaAudio, bomDiaSabadoAudio, fechamentoSabadoAudio, criancasAudio, encerramentoSemanaAudio, encerramentoSabadoAudio, natalAudio } from "@/assets/vozes";
import { CHAVE_RELOGIO_AUTOMATICO, DIAS_SEMANA, anuncioAutomaticoDevido, enqueuePendingDaily, estaNaHora, horariosDoPreset, prunePendingDaily, repeticaoDevida, reconciliarRelogioNaAbertura, respiroRespeitado, rotuloDias, tocaNoDia, type PendingDaily } from "@/lib/gym-messages-schedule";
import { agruparMensagens, type GrupoMensagem } from "@/lib/gym-messages-layout";
import { canClaimSpeakerLock, isAutomaticSpeakerDevice, type SpeakerLock } from "@/lib/gym-speaker-lock";
import { SerialVoiceGenerationQueue, audioPauseIsNaturalEnd, autoCandidateOrder, partitionReadyFirst, presetVoicePlan, warmRetryDelayMs, type VoiceGenerationPriority } from "@/lib/gym-message-voice";
import { loadPersistedGeneratedVoice, savePersistedGeneratedVoice } from "@/lib/gym-generated-voice-cache";
import {
  GYM_MESSAGES_CONFIG_TITLE,
  canAnswerGymMessagesConfigRequest,
  canEditGymMessagesConfig,
  canRepublishKnownManualConfig,
  canRunGymAnnouncements,
  dedupePresetsById,
  gymMessagesConfigBody,
  latestGymMessagesConfig,
  nextGymMessagesConfigRevision,
  shouldApplySharedConfig,
  shouldPublishGymMessagesConfig,
  validPresets,
} from "@/lib/gym-messages-config-sync";

let currentAudio: HTMLAudioElement | null = null;
let currentGain: GainNode | null = null;
let currentContext: AudioContext | null = null;
// Compensação para todas as mensagens soarem no mesmo volume.
// Medido nos áudios: as prontas gravadas (organização, toalha, fechamento,
// teste) estão em ~-8,5 LUFS, que é a altura aprovada. A gravação de
// aniversário está em ~-21,3 LUFS (12,8 dB mais baixa) e a voz gerada no
// servidor (avulsa e textos editados) em ~-18,7 LUFS (10,2 dB mais baixa).
// O reforço abaixo iguala as três fontes antes do ajuste de volume dele.
const TRIM_ANIVERSARIO = Math.pow(10, 12.8 / 20);
const TRIM_VOZ_GERADA = Math.pow(10, 10.2 / 20);
let currentTrim = 1;
// Estado global da voz: permite minimizar/fechar o painel de Mensagens e
// continuar trabalhando enquanto a mensagem fala, com um controle pequeno
// flutuante (parar + volume) fora do painel.
let voiceSpeaking = false;
// Último tick do motor de anúncios (nesta página): abertura do
// programa ou acordar depois de escondido/suspenso por mais de
// 2 minutos reconcilia os relógios vencidos — no máximo uma devida
// fala logo, as outras voltam para os seus intervalos.
let ultimoTickAnunciosMs = 0;
let voiceGeneration = 0;
const voiceListeners = new Set<() => void>();
function setVoiceSpeaking(value: boolean) {
  if (voiceSpeaking === value) return;
  voiceSpeaking = value;
  voiceListeners.forEach((fn) => fn());
}
function useGymVoiceSpeaking() {
  const [speaking, setSpeaking] = useState(voiceSpeaking);
  useEffect(() => {
    const fn = () => setSpeaking(voiceSpeaking);
    voiceListeners.add(fn);
    fn();
    return () => { voiceListeners.delete(fn); };
  }, []);
  return speaking;
}
function volumeToGain(volumePercent: number) {
  const percent = Math.min(600, Math.max(0, Number.isFinite(volumePercent) ? volumePercent : 400));
  if (percent === 0) return 0;
  // Curva perceptível: 400% mantém a altura aprovada; ao baixar, cai de verdade.
  return Math.min(6, 4 * Math.pow(percent / 400, 1.5));
}
export function setGymVoiceVolume(volumePercent: number) {
  if (!currentGain || !currentContext) return;
  // Mantém a compensação da fonte que está tocando ao ajustar ao vivo.
  currentGain.gain.setTargetAtTime(volumeToGain(volumePercent) * currentTrim, currentContext.currentTime, 0.03);
}
function attachVolume(audio: HTMLAudioElement, volumePercent: number, trim = 1) {
  audio.volume = 1;
  currentTrim = trim;
  try {
    // Um contexto de áudio só, reaproveitado: o Chrome limita quantos
    // contextos uma página pode criar, e criar um novo a cada mensagem
    // fazia a fala parar de sair depois de alguns anúncios (a música
    // tocando, a mensagem não). Reaproveitar e retomar garante a fala.
    const ctx = currentContext && currentContext.state !== "closed"
      ? currentContext
      : new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    try { currentGain?.disconnect(); } catch { /* ignore */ }
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = volumeToGain(volumePercent) * trim;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    source.connect(gain).connect(limiter).connect(ctx.destination);
    currentContext = ctx;
    currentGain = gain;
    void ctx.resume();
  } catch {
    currentContext = null;
    currentGain = null;
    audio.volume = Math.min(1, Math.max(0, Math.pow(Math.max(0, volumePercent) / 400, 1.5) * trim));
  }
}
/**
 * Libera o áudio da voz no primeiro clique/tecla nesta janela. Sem um
 * gesto, o Chrome nasce com o contexto de áudio suspenso e a mensagem
 * automática "tocava" muda, consumindo o horário. Clicar em qualquer
 * lugar (ex.: play da música) já destrava para os anúncios seguintes.
 */
function unlockGymVoiceAudio() {
  try {
    const ctx = currentContext && currentContext.state !== "closed"
      ? currentContext
      : new AudioContext();
    currentContext = ctx;
    if (ctx.state === "suspended") void ctx.resume();
  } catch { /* navegador sem AudioContext: o play direto decide */ }
}
function gymVoiceAudioReady(): boolean {
  if (currentContext?.state === "running") return true;
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  // Sem registro de gesto nesta janela, o Chrome pode barrar o play:
  // melhor segurar o anúncio (sem consumir o horário) até um clique.
  return !activation || activation.hasBeenActive;
}
// A fala tem prioridade sobre a música: abaixa o som da música antes de
// anunciar e devolve o volume quando a mensagem termina (ou é parada).
function duckMusic(mode: "abaixar" | "voltar") {
  void fetch(`http://127.0.0.1:3001/musica/${mode}`, { method: "POST" }).catch(() => undefined);
  // A música que toca dentro do ALT também abaixa um pouquinho e volta.
  try { window.dispatchEvent(new CustomEvent("alt-duck-music", { detail: mode })); } catch { /* ignore */ }
}
/** Voz 1 escolhida por Ademar, gravada nas mensagens prontas. */
const VOZ1_GRAVADA: Record<string, string> = {
  organizacao: organizacaoAudio,
  toalha: toalhaAudio,
  fechamento: fechamentoAudio,
  teste: testeAudio,
  aniversario: aniversarioAudio,
  // Cartaz de trajes e calçados: gravação da voz 1, igual às outras
  // prontas — sem depender da geração na hora, que deixava ela muda.
  "trajes-calcados": trajesAudio,
  // Bom dia e fechamento por dia da semana: gravação da voz 1, igual às
  // outras prontas, para tocar no horário sem depender de geração.
  "bom-dia-semana": bomDiaSemanaAudio,
  "bom-dia-sabado": bomDiaSabadoAudio,
  "fechamento-sabado": fechamentoSabadoAudio,
  // Crianças na sala de musculação: gravação da voz 1, igual às outras.
  "criancas-musculacao": criancasAudio,
  // Encerramento do expediente: gravação da voz 1, igual às outras prontas.
  // Natal 2026: gravação da voz 1, igual às outras prontas.
  "natal-2026": natalAudio,
  encerramento: encerramentoSemanaAudio,
  "encerramento-sabado": encerramentoSabadoAudio,
};
export function stopGymVoice() {
  voiceGeneration++;
  setVoiceSpeaking(false);
  duckMusic("voltar");
  currentAudio?.pause();
  currentAudio = null;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  toast.success("Voz parada.");
}
export function speakRecordedVoice1(
  key: string,
  volumePercent = 400,
  opts?: { preview?: boolean },
): boolean {
  if (!VOZ1_GRAVADA[key]) return false;
  void playRecordedVoice1(key, volumePercent, opts);
  return true;
}

/** Toca a gravação e resolve true só se o áudio realmente começou. */
function playRecordedVoice1(
  key: string,
  volumePercent = 400,
  opts?: { preview?: boolean },
): Promise<boolean> {
  const url = VOZ1_GRAVADA[key];
  if (!url) return Promise.resolve(false);
  currentAudio?.pause();
  const generation = ++voiceGeneration;
  const audio = new Audio(url);
  currentAudio = audio;
  attachVolume(audio, volumePercent, key === "aniversario" ? TRIM_ANIVERSARIO : 1);
  // Prévia: toca só neste aparelho (celular), sem ir para o alto-falante
  // da academia e sem abaixar a música de lá.
  toast.success(
    opts?.preview
      ? "Ouvindo prévia neste aparelho — ainda não foi para a academia."
      : "Anunciando no alto-falante...",
  );
  if (!opts?.preview) duckMusic("abaixar");
  setVoiceSpeaking(true);
  return new Promise<boolean>((resolve) => {
    let started = false;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (generation === voiceGeneration) {
        setVoiceSpeaking(false);
        if (!opts?.preview) duckMusic("voltar");
      }
      resolve(started);
    };
    let ended = false;
    audio.onended = () => { ended = true; finish(); };
    audio.onerror = finish;
    // Pausar (Parar voz ou outra fala assumindo) NÃO dispara ended/error:
    // sem isto a promessa nunca resolvia, o motor ficava "em andamento"
    // para sempre e nenhuma automática falava mais até reabrir. Mas o
    // Chrome também dispara pause logo ANTES do ended no fim natural
    // (ended=true): isso é sucesso, não interrupção — tratar como
    // falha fazia a fala que tocou inteira não gravar o relógio e
    // repetir em 1 minuto.
    audio.onpause = () => {
      if (ended || audioPauseIsNaturalEnd(audio.ended, audio.currentTime, audio.duration)) {
        ended = true;
        started = true;
      } else {
        started = false;
      }
      finish();
    };
    // Rede de segurança: áudio travado sem terminar não segura o motor.
    window.setTimeout(finish, 90_000);
    void audio.play().then(() => { started = true; }).catch(finish);
  });
}
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Preset = {
  id: string;
  title: string;
  text: string;
  time: string;
  daily: boolean;
  auto?: boolean;
  /** Dias da semana do horário fixo: 0=domingo ... 6=sábado. Sem a lista, todo dia. */
  days?: number[];
  /** Repete a mesma mensagem estes minutos depois do horário (fechamento: [5, 10]). */
  repeatAfterMinutes?: number[];
  /** Repete sozinha a cada X minutos (Natal: 20). 0/ausente = desligado;
   *  Ademar desmarca ou muda os minutos na tela e fica guardado. */
  repeatEveryMinutes?: number;
};
type Config = {
  presets: Preset[];
  autoEnabled: boolean;
  intervalMinutes: number;
  randomMode: boolean;
  birthdayText: string;
  /** Mensagens padrão que Ademar apagou: não voltam sozinhas ao reabrir. */
  removedPresetIds?: string[];
  volume: number;
  customText?: string;
};

const DEFAULTS: Config = {
  presets: [
    {
      id: "organizacao",
      title: "Organização dos pesos",
      text: "Olá, pessoal da álti fitness! Que bom ver vocês treinando com tanta dedicação. Só um lembrete com carinho: ao terminar, guardem os pesos no lugar. Assim a academia fica organizada para todo mundo. Bom treino!",
      time: "",
      daily: false,
    },
    {
      id: "toalha",
      title: "Toalha e garrafa",
      text: "Pessoal da álti fitness, lembrete rapidinho: usem a toalha nos aparelhos e mantenham a garrafa de água por perto. Cuidar da academia é cuidar de vocês. Bom treino!",
      time: "",
      daily: false,
    },
    {
      id: "bom-dia-semana",
      title: "Bom dia (segunda a sexta)",
      text: "Bom dia, pessoal da álti fitness! A academia já está aberta para vocês treinarem com energia. Tenham um ótimo dia e um bom treino!",
      time: "06:30",
      daily: true,
      days: [1, 2, 3, 4, 5],
      // Só no horário fixo; não entra no anúncio automático.
      auto: false,
    },
    {
      id: "fechamento",
      title: "Aviso de fechamento (segunda a sexta)",
      text: "Atenção, alunos da álti fitness: faltam quinze minutos para fecharmos. Finalizem o treino com calma e guardem os equipamentos. Obrigada pela presença de hoje!",
      time: "22:45",
      daily: true,
      days: [1, 2, 3, 4, 5],
      // Repete o mesmo aviso às 22:50 e 22:55; às 23:00 toca o encerramento.
      repeatAfterMinutes: [5, 10],
      auto: false,
    },
    {
      id: "encerramento",
      title: "Encerramento do expediente (segunda a sexta)",
      text: "Atenção: encerramos nosso expediente por hoje. A Academia ALT FITNESS agradece a presença de todos e deseja uma ótima noite. Até amanhã!",
      time: "23:00",
      daily: true,
      days: [1, 2, 3, 4, 5],
      auto: false,
    },
    {
      id: "bom-dia-sabado",
      title: "Bom dia (sábado)",
      text: "Bom dia, pessoal da álti fitness! Sábado também é dia de treinar. A academia está aberta até as duas da tarde. Bom treino a todos!",
      time: "08:30",
      daily: true,
      days: [6],
      auto: false,
    },
    {
      id: "fechamento-sabado",
      title: "Aviso de fechamento (sábado)",
      text: "Atenção, alunos da álti fitness: faltam quinze minutos para fecharmos. Finalizem o treino com calma e guardem os equipamentos. Obrigada pela presença de hoje e um bom final de semana a todos!",
      time: "13:45",
      daily: true,
      days: [6],
      // Repete o mesmo aviso às 13:50 e 13:55; às 14:00 toca o encerramento.
      repeatAfterMinutes: [5, 10],
      auto: false,
    },
    {
      id: "encerramento-sabado",
      title: "Encerramento do expediente (sábado)",
      text: "Atenção: encerramos nosso expediente por hoje. A Academia ALT FITNESS agradece a presença de todos e deseja um ótimo final de semana. Até segunda!",
      time: "14:00",
      daily: true,
      days: [6],
      auto: false,
    },
    {
      id: "trajes-calcados",
      title: "Trajes e calçados adequados",
      text: "Atenção! Prezados alunos: a Academia ALT FITNESS não se responsabiliza por acidentes decorrentes do uso de trajes inadequados durante a prática de atividades físicas. Orientamos que utilizem calçados e vestimentas apropriadas para garantir a segurança e o bem-estar de todos.",
      time: "",
      daily: false,
      // Pronta para anunciar quando ele mandar; só entra no anúncio
      // automático se ele marcar a caixinha.
      auto: false,
    },
    {
      id: "criancas-musculacao",
      title: "Crianças na sala de musculação",
      text: "Atenção: é extremamente proibido crianças na sala de musculação. Cuide do seu bem maior, evite acidentes. A Academia ALT FITNESS agradece a sua compreensão.",
      time: "",
      daily: false,
      // Pronta para anunciar quando ele mandar; só entra no anúncio
      // automático se ele marcar a caixinha.
      auto: false,
    },
    {
      id: "natal-2026",
      title: "Natal — dias e horários",
      text: "Atenção alunos aos dias e horários da semana do Natal. A ALT FITNESS nos dias 21, 22 e 23 de dezembro aberto normalmente. Dias 24, 25 e 26 de dezembro fechado. A semana é curta, bora treinar!",
      time: "",
      daily: false,
      // Fora do anúncio automático das outras (15 em 15): repete sozinha
      // a cada 20 minutos, como Ademar pediu. Desmarcar "Repetir a cada"
      // desconfigura e Apagar tira de vez, sem voltar sozinha.
      auto: false,
      repeatEveryMinutes: 20,
    },
  ],
  autoEnabled: false,
  volume: 400,
  intervalMinutes: 60,
  randomMode: true,
  removedPresetIds: [],
  birthdayText:
    "Hoje é um dia especial aqui na álti fitness! Parabéns, {nome}! Que o seu novo ano venha com muita saúde, força e conquistas. A equipe álti fitness deseja um feliz aniversário!",
};

const STORAGE_KEY = "alt-gym-messages-v1";
function readLocal(key: string): string {
  try { return localStorage.getItem(key) || ""; } catch { return ""; }
}
const CONFIG_AT_KEY = "alt-gym-messages-config-at";

function readConfigAt(): number {
  try { return Number(localStorage.getItem(CONFIG_AT_KEY) || 0) || 0; } catch { return 0; }
}
function storeConfigAt(configAt: number) {
  try { localStorage.setItem(CONFIG_AT_KEY, String(configAt)); } catch { /* ignore */ }
}
function hasStoredConfig(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) != null; } catch { return false; }
}

/**
 * Junta a configuração guardada com as mensagens padrão: mantém tudo que
 * foi salvo (horários, marcações, volume, anúncio automático), garante as
 * mensagens padrão que faltarem (bom dia e fechamento por dia da semana
 * entram sozinhos na configuração que já existia) e ajusta o aviso de
 * fechamento antigo, que era "todo dia", para segunda a sexta às 22:45 —
 * no sábado quem toca é o fechamento de sábado, às 13:45.
 */
function mergeConfig(parsed: Partial<Config> | null | undefined): Config {
  if (!parsed || !Array.isArray(parsed.presets)) return DEFAULTS;
  const removedPresetIds = Array.isArray(parsed.removedPresetIds)
    ? parsed.removedPresetIds.filter((id) => typeof id === "string")
    : [];
  const presets = dedupePresetsById(
    validPresets<Preset>(parsed.presets).filter((preset) => !removedPresetIds.includes(preset.id)),
  ).map((preset) => {
    // Fechamento que já estava salvo ganha as repetições de 5 em 5
    // minutos sem perder texto, horário, dias nem marcações. Se Ademar
    // desmarcar a caixinha, fica [] guardado e não volta sozinho.
    const comRepeticao =
      (preset.id === "fechamento" || preset.id === "fechamento-sabado") &&
      !Array.isArray(preset.repeatAfterMinutes)
        ? { ...preset, repeatAfterMinutes: [5, 10] }
        : preset;
    if (comRepeticao.id !== "fechamento") return comRepeticao;
    return {
      ...comRepeticao,
      days: Array.isArray(comRepeticao.days) ? comRepeticao.days : [1, 2, 3, 4, 5],
      time: comRepeticao.time || "22:45",
      daily: comRepeticao.time ? comRepeticao.daily : true,
      auto: comRepeticao.auto ?? false,
    };
  });
  for (const d of DEFAULTS.presets) {
    if (!removedPresetIds.includes(d.id) && !presets.some((x) => x.id === d.id)) presets.push(d);
  }
  return {
    ...DEFAULTS,
    ...parsed,
    removedPresetIds,
    presets: presets.length ? presets : DEFAULTS.presets.filter((d) => !removedPresetIds.includes(d.id)),
  };
}

function loadConfig(): Config {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return mergeConfig(JSON.parse(raw));
  } catch {
    return DEFAULTS;
  }
}

/** Comando de voz "aumenta/diminui o volume da voz" / "volume da voz em X":
 *  ajusta a mesma configuração do controle deslizante das Mensagens (0–600%,
 *  400% é a altura aprovada), guarda neste aparelho, muda na hora se a voz
 *  estiver falando aqui e avisa o painel montado, que sincroniza a
 *  configuração com os outros aparelhos do administrador (celular manda,
 *  recepção aplica no alto-falante). Sem valor, sobe/desce 50 pontos. */
export function applyGymVoiceVolumeCommand(command: {
  action: "aumentar" | "diminuir" | "definir";
  value?: number;
}): { volume: number; previous: number } {
  const config = loadConfig();
  const previous = Math.min(600, Math.max(0, Number.isFinite(config.volume) ? config.volume : 400));
  const step = command.value != null && Number.isFinite(command.value) && command.value > 0
    ? command.value
    : 50;
  const next = command.action === "definir"
    ? (command.value ?? previous)
    : command.action === "aumentar"
      ? previous + step
      : previous - step;
  const volume = Math.round(Math.min(600, Math.max(0, next)));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...config, volume }));
  } catch { /* ignore */ }
  setGymVoiceVolume(volume);
  // Comando de voz do administrador é alteração manual: o painel publica
  // como revisão nova. Sem essa marca, nenhuma rotina publica sozinha.
  try {
    window.dispatchEvent(new CustomEvent("alt-gym-messages-config", { detail: { manual: true } }));
  } catch { /* ignore */ }
  return { volume, previous };
}

/** Voz 1 escolhida por Ademar: feminina, calma e acolhedora.
 * O áudio é gerado no servidor do ALT e toca no alto-falante do computador. */
const generatedVoiceCache = new Map<string, string[]>();
const generatedVoiceInFlight = new Map<string, Promise<string[]>>();
// UMA geração por vez neste aparelho: pré-gerar todas as frases
// editadas em paralelo fazia o serviço de voz recusar e o anúncio
// automático chegava sem áudio (o clique manual, sozinho, falava).
const generatedVoiceQueue = new SerialVoiceGenerationQueue();

function spokenGymText(text: string) {
  return text.replace(/ALT FITNESS/gi, "álti fitness").replace(/\bALT\b/g, "álti").trim();
}

async function generateAudiosOnce(spoken: string): Promise<string[]> {
  // O servidor limita a própria geração (2 tentativas curtas); o prazo
  // daqui é maior que o dele para nunca desistir com a geração ainda
  // rodando lá e disparar outra por cima — era assim que as tentativas
  // se sobrepunham e o serviço limitava.
  const audios = await Promise.race([
    synthesizeSpeech({ data: { text: spoken } }).then((r) => r.audios),
    new Promise<never>((_, reject) =>
      window.setTimeout(() => reject(new Error("tempo esgotado")), 40_000),
    ),
  ]);
  if (!audios.length) throw new Error("sem áudio");
  return audios;
}

/**
 * Gera (ou reaproveita) a voz de um texto, com cache pela frase exata
 * em memória E guardado neste aparelho: gerou uma vez, fechar/abrir o
 * programa não perde o áudio e o automático toca sem depender do
 * serviço. Alterar a frase muda a chave: a próxima fala já usa o texto
 * novo, sem publicar, sem F5 e sem reaproveitar áudio da frase antiga.
 * Chamadas simultâneas da mesma frase compartilham uma geração só, e
 * frases diferentes geram uma por vez, fala na frente da pré-geração.
 */
async function getGeneratedAudios(
  spoken: string,
  priority: VoiceGenerationPriority = "speak",
): Promise<string[]> {
  const cached = generatedVoiceCache.get(spoken);
  if (cached?.length) return cached;
  const inFlight = generatedVoiceInFlight.get(spoken);
  if (inFlight) return inFlight;
  const promise = generatedVoiceQueue.enqueue(priority, async () => {
    const ready = generatedVoiceCache.get(spoken);
    if (ready?.length) return ready;
    const persisted = await loadPersistedGeneratedVoice(spoken);
    if (persisted?.length) {
      generatedVoiceCache.set(spoken, persisted);
      return persisted;
    }
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const audios = await generateAudiosOnce(spoken);
        generatedVoiceCache.set(spoken, audios);
        // Espera guardar neste aparelho antes de considerar pronta:
        // fechar o programa logo depois de gerar não pode perder o
        // áudio e obrigar a gerar de novo na próxima abertura.
        await savePersistedGeneratedVoice(spoken, audios);
        return audios;
      } catch (error) {
        lastError = error;
        // Pausa antes de repetir: martelar o serviço só piora o limite.
        if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 3_000));
      }
    }
    throw lastError ?? new Error("sem áudio");
  });
  generatedVoiceInFlight.set(spoken, promise);
  try {
    return await promise;
  } finally {
    if (generatedVoiceInFlight.get(spoken) === promise) generatedVoiceInFlight.delete(spoken);
  }
}

/**
 * Pré-gera e guarda a voz do texto editado assim que ele é alterado (e
 * ao abrir o programa), para a próxima fala sair instantânea com a
 * frase nova — sem esperar gerar na hora do anúncio. Resolve true se o
 * áudio ficou pronto (gerado ou já guardado); quem chama repete com
 * espera crescente enquanto não ficar, em vez de desistir em silêncio.
 */
export async function warmGeneratedVoice(text: string): Promise<boolean> {
  const spoken = spokenGymText(text);
  if (!spoken) return true;
  if (generatedVoiceCache.has(spoken)) return true;
  try {
    await getGeneratedAudios(spoken, "warm");
    return true;
  } catch {
    return false;
  }
}

export async function speakGymMessage(
  text: string,
  volumePercent = 400,
  opts?: { preview?: boolean; notifyFailure?: boolean },
): Promise<boolean> {
  const spoken = spokenGymText(text);
  if (!spoken) return false;

  currentAudio?.pause();
  const generation = ++voiceGeneration;
  toast.success(
    opts?.preview
      ? "Gerando a prévia para ouvir neste aparelho — ainda não foi para a academia."
      : "Preparando a mensagem para anunciar...",
  );
  // A música só abaixa quando o áudio já está pronto para tocar: antes
  // ela abaixava, a geração falhava e ficava só o erro na tela.
  let ducked = false;
  const finishFailure = () => {
    if (generation === voiceGeneration) {
      setVoiceSpeaking(false);
      if (ducked) duckMusic("voltar");
    }
    if (opts?.notifyFailure !== false) {
      toast.error("Não consegui gerar a voz agora. Tente de novo em alguns segundos.");
    }
    return false;
  };
  try {
    const audios = await getGeneratedAudios(spoken);
    if (generation !== voiceGeneration) return false;
    if (!audios.length) return finishFailure();
    if (!opts?.preview) { duckMusic("abaixar"); ducked = true; }
    setVoiceSpeaking(true);
    for (const base64 of audios) {
      if (generation !== voiceGeneration) return false;
      const started = await new Promise<boolean>((resolve) => {
        const audio = new Audio(`data:audio/mpeg;base64,${base64}`);
        attachVolume(audio, volumePercent, TRIM_VOZ_GERADA);
        currentAudio = audio;
        let played = false;
        let settled = false;
        let ended = false;
        const done = () => { if (!settled) { settled = true; resolve(played); } };
        audio.onended = () => { ended = true; done(); };
        audio.onerror = done;
        // Interrompida (Parar voz/outra fala) não dispara ended: sem
        // resolver aqui, o anúncio automático travava "em andamento".
        // Fim natural também dispara pause, mas antes do ended e já
        // com ended=true: é sucesso. Era o Natal falando certinho e
        // voltando como falha — relógio da repetição não gravava,
        // repetia em 1 minuto sem respeitar os 15, mostrava o erro
        // vermelho de gerar voz e segurava as outras mensagens.
        audio.onpause = () => {
          if (ended || audioPauseIsNaturalEnd(audio.ended, audio.currentTime, audio.duration)) {
            ended = true;
            played = true;
          } else {
            played = false;
          }
          done();
        };
        window.setTimeout(done, 90_000);
        void audio.play().then(() => { played = true; }).catch(done);
      });
      if (!started) return finishFailure();
    }
    if (generation === voiceGeneration) {
      setVoiceSpeaking(false);
      if (!opts?.preview) duckMusic("voltar");
    }
    return true;
  } catch {
    // Se outra fala assumiu (parar voz / mensagem nova), não mexe no estado.
    if (generation !== voiceGeneration) return false;
    return finishFailure();
  }
}

/**
 * Fala uma pronta respeitando o texto editado: texto padrão usa a
 * gravação; texto editado fala SOMENTE a frase nova gerada (pré-gerada
 * e guardada ao editar/abrir, para sair instantânea). NUNCA toca a
 * gravação antiga — foi assim que o Natal sem o dia 21 disparou falando
 * "21". Se gerar falhar, avisa claro e resolve false: horário/contagem
 * não são consumidos e os timers tentam de novo em instantes.
 */
// Erro de geração no automático não pode virar aviso vermelho a cada
// nova tentativa: avisa uma vez por frase e as repetições seguintes
// tentam em segundo plano. Clique manual sempre avisa na hora.
const generationErrorWarnedAt = new Map<string, number>();

async function speakPresetVoice(
  presetId: string,
  text: string,
  volumePercent: number,
  opts?: { automatica?: boolean },
): Promise<boolean> {
  const padrao = DEFAULTS.presets.find((d) => d.id === presetId);
  const plan = presetVoicePlan(text, padrao?.text, Boolean(VOZ1_GRAVADA[presetId]));
  if (plan === "recorded") return playRecordedVoice1(presetId, volumePercent);
  // Separa gerar de tocar: só falha de GERAÇÃO mostra o erro vermelho.
  // Fala interrompida (Parar voz/outra mensagem) ou fim natural do
  // áudio nunca podem aparecer como "não consegui gerar" depois que a
  // mensagem já falou — era o Natal falando e o erro vindo junto.
  try {
    await getGeneratedAudios(spokenGymText(text));
  } catch {
    const key = `${presetId}\u0000${spokenGymText(text)}`;
    const warnedAt = generationErrorWarnedAt.get(key) ?? 0;
    if (!opts?.automatica || Date.now() - warnedAt >= 30 * 60_000) {
      generationErrorWarnedAt.set(key, Date.now());
      toast.error(
        "Não consegui gerar a voz do texto editado agora — NÃO toquei a gravação antiga. Vou tentar de novo em instantes.",
        { duration: 8000 },
      );
    }
    return false;
  }
  return speakGymMessage(text, volumePercent, { notifyFailure: false });
}


// Alto-falante da academia AUTOMÁTICO: abriu o programa num computador
// (recepção), já é o alto-falante e as mensagens disparam sozinhas —
// sem quadradinho manual para marcar (ele confundia e, desmarcado com
// o agente sem responder, as mensagens ficavam mudas). Celular nunca é
// o alto-falante: nele "Ouvir antes" toca só no aparelho e "Falar
// agora" manda para a academia. A tela do aluno (monitor 2) nunca
// fala, e entre abas do mesmo computador só uma assume a trava, para
// nunca sair a voz duplicada.
const SPEAKER_LOCK_KEY = "alt-speaker-lock";
function isStudentScreen() {
  try { return sessionStorage.getItem("alt-monitor-aluno") === "1"; } catch { return false; }
}
function claimSpeakerLock(): boolean {
  try {
    const now = Date.now();
    const raw = localStorage.getItem(SPEAKER_LOCK_KEY);
    const lock = raw ? (JSON.parse(raw) as SpeakerLock) : null;
    // Janela visível assume de janela escondida: era o programa aberto
    // com música tocando e outra janela segurando o alto-falante.
    if (!canClaimSpeakerLock(lock, syncDeviceId(), now, !document.hidden)) return false;
    localStorage.setItem(
      SPEAKER_LOCK_KEY,
      JSON.stringify({ id: syncDeviceId(), at: now, visible: !document.hidden }),
    );
    return true;
  } catch { return true; }
}
const ESTILO_GRUPO: Record<GrupoMensagem, { caixa: string; selo: string; icone: typeof Sun }> = {
  abertura: { caixa: "border-amber-400/50 bg-amber-400/5", selo: "bg-amber-400 text-black", icone: Sun },
  fechamento: { caixa: "border-indigo-400/50 bg-indigo-400/5", selo: "bg-indigo-500 text-white", icone: Moon },
  informativos: { caixa: "border-emerald-400/50 bg-emerald-400/5", selo: "bg-emerald-500 text-white", icone: Megaphone },
};
type VoiceCommand = {
  commandId: string;
  kind: "preset" | "text" | "recorded";
  presetId?: string;
  text?: string;
  recordedKey?: string;
  volume: number;
};

export function GymMessages({ defaultOpen = false, onClose }: { defaultOpen?: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const [config, setConfigState] = useState<Config>(DEFAULTS);
  const [configLoaded, setConfigLoaded] = useState(false);
  // Anúncio automático só depois de carregar a configuração guardada e
  // conferir a compartilhada: o primeiro tick com os padrões de fábrica
  // fazia o Natal padrão (dia 21) tocar a gravação antiga ao reabrir,
  // mesmo com o texto editado certo na tela.
  const [sharedConfigChecked, setSharedConfigChecked] = useState(false);
  const { staff, isLoading: staffLoading } = useStaff();
  const isAdmin = !!staff?.isAdmin;
  const isAdminRef = useRef(false);
  isAdminRef.current = isAdmin;
  const staffRef = useRef(staff);
  staffRef.current = staff;
  // Professor entra e o sistema já dispara com a programação pronta, mas
  // não altera horários, textos, volume nem liga/desliga: só administrador.
  const canEditConfig = canEditGymMessagesConfig(isAdmin);
  // Só gesto manual do administrador nos controles da programação marca
  // esta bandeira; é ela, e só ela, que autoriza publicar revisão nova.
  const manualEditPendingRef = useRef(false);
  const setConfig = (updater: (c: Config) => Config) => {
    if (!canEditGymMessagesConfig(isAdminRef.current)) return;
    manualEditPendingRef.current = true;
    setConfigState(updater);
  };
  // Este aparelho e o alto-falante da academia (recepcao)?
  const [speakerHere, setSpeakerHere] = useState(false);
  const speakerHereRef = useRef(false);
  // Ultimo sinal de vida do alto-falante (outro aparelho).
  const [speakerOnline, setSpeakerOnline] = useState(false);
  const lastSpeakerSeenRef = useRef(0);
  const configRef = useRef(config);
  configRef.current = config;
  const configAtRef = useRef(readConfigAt());
  // Maior revisão já vista (local, banco ou tempo real): a próxima
  // alteração manual nasce acima dela, mesmo com relógio atrasado.
  const highestSeenConfigAtRef = useRef(configAtRef.current);
  // Este aparelho já tinha configuração guardada ao abrir? Se tinha e
  // ainda não tem revisão registrada, ela é preservada: nenhum registro
  // compartilhado a sobrescreve.
  const hadStoredConfigRef = useRef(hasStoredConfig());
  const pendingAcksRef = useRef(new Map<string, () => void>());
  const seenCommandsRef = useRef<string[]>((() => {
    try {
      const parsed = JSON.parse(readLocal("alt-gym-voice-seen-commands") || "[]");
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string").slice(-20) : [];
    } catch { return []; }
  })());
  const customText = config.customText ?? "";
  const setCustomText = (text: string) => setConfigState((c) => ({ ...c, customText: text }));
  useEffect(() => {
    setConfigState(loadConfig());
    setConfigLoaded(true);
    // Outra aba deste navegador alterou: só acompanha, quem alterou é
    // quem publica. Nunca republica por aqui.
    const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) setConfigState(loadConfig()); };
    const onConfig = (e: Event) => {
      const manual = (e as CustomEvent<{ manual?: boolean }>).detail?.manual === true;
      if (manual && canEditGymMessagesConfig(isAdminRef.current)) {
        manualEditPendingRef.current = true;
      }
      setConfigState(loadConfig());
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("alt-gym-messages-config", onConfig);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("alt-gym-messages-config", onConfig);
    };
  }, []);
  const [birthdayName, setBirthdayName] = useState("");
  // Relógio do automático na chave nova: a antiga foi gravada pelas
  // falas do Natal/horário fixo e empurrava o automático para sempre.
  // Na abertura, a reconciliação decide a primeira fala (no máximo
  // uma devida logo, sem rajada e sem silêncio do intervalo inteiro).
  const lastAutoAt = useRef<number>(Number(readLocal(CHAVE_RELOGIO_AUTOMATICO) || 0));
  const lastDailyKey = useRef("");
  const autoIndex = useRef(0);
  const autoBag = useRef<string[]>([]);
  // Última mensagem falada (automática, horário fixo ou manual), guardada
  // no navegador: o anúncio automático nunca repete a mesma em seguida,
  // nem ao reembaralhar o sorteio, nem ao recarregar a página.
  const lastSpokenKey = useRef(readLocal("alt-gym-messages-last-spoken"));
  // Anúncio automático/horário fixo em andamento: timer não sobrepõe fala.
  const announcementInFlight = useRef(false);
  // Falha de geração não consome horário: tenta de novo depois desta
  // pausa curta, em vez de só no próximo intervalo inteiro.
  const voiceRetryAt = useRef(new Map<string, number>());
  const autoRetryAt = useRef(0);

  useEffect(() => {
    if (!configLoaded) return;
    // Aparelho realmente novo não grava o padrão de fábrica como se fosse
    // configuração dele: continua "novo" até receber a programada ou o
    // administrador alterar manualmente aqui.
    if (hadStoredConfigRef.current || manualEditPendingRef.current) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(config)); } catch { /* ignore */ }
    }
    // REGRA DURA (2026-12-22): só alteração manual do administrador nos
    // controles da programação cria revisão nova e publica. Abrir o
    // programa, aplicar configuração recebida, acompanhar outra aba,
    // digitar mensagem avulsa ou qualquer rotina automática NUNCA
    // publica — era qualquer mudança de estado carimbando hora nova e
    // um aparelho com configuração velha desfazia a programação dele
    // (automático desligado em 60, horário fixo desmarcado, Natal sem
    // repetir). Sem a bandeira manual, este efeito só guarda local.
    if (!shouldPublishGymMessagesConfig(isAdminRef.current, manualEditPendingRef.current)) return;
    const timer = window.setTimeout(() => {
      if (!shouldPublishGymMessagesConfig(isAdminRef.current, manualEditPendingRef.current)) return;
      manualEditPendingRef.current = false;
      configAtRef.current = nextGymMessagesConfigRevision(
        Date.now(),
        configAtRef.current,
        highestSeenConfigAtRef.current,
      );
      highestSeenConfigAtRef.current = configAtRef.current;
      hadStoredConfigRef.current = true;
      storeConfigAt(configAtRef.current);
      sendSyncEvent("config", { config: configRef.current, configAt: configAtRef.current, fromSpeaker: speakerHereRef.current });
      // Guarda também no banco: professor que entrar depois, com a conta
      // dele, já encontra esta programação valendo sem abrir o painel.
      const body = gymMessagesConfigBody(configRef.current, configAtRef.current);
      void (async () => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const { error } = await supabase.from("announcements").insert({
            title: GYM_MESSAGES_CONFIG_TITLE,
            body,
            created_by: staffRef.current?.userId ?? null,
          });
          if (!error) return;
          await new Promise((resolve) => window.setTimeout(resolve, 2_000 * (attempt + 1)));
        }
        toast.warning("Programação guardada neste aparelho, mas ainda não sincronizou para as outras contas. Confira a internet.", { duration: 8000 });
      })();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [config, configLoaded]);

  // Frase editada vale na próxima fala, instantânea, sem publicar/F5:
  // assim que o texto muda (editado aqui ou recebido de outro aparelho)
  // e ao abrir o programa, a voz nova já é gerada e guardada neste
  // alto-falante. Debounce curto só para não gerar a cada tecla.
  // Quem dispara sozinho primeiro: repetição própria (Natal), horário
  // fixo, anúncio automático; o resto depois. Pré-geração em paralelo
  // de todas as frases era o que derrubava a geração do automático.
  const editedPresetTexts = config.presets
    .filter((preset) => {
      const padrao = DEFAULTS.presets.find((d) => d.id === preset.id);
      return preset.text.trim() && preset.text !== padrao?.text;
    })
    .sort((a, b) => {
      const rank = (preset: Preset) =>
        (Number(preset.repeatEveryMinutes) || 0) > 0 ? 0
        : preset.daily && preset.time ? 1
        : (preset.auto ?? true) ? 2
        : 3;
      return rank(a) - rank(b);
    })
    .map((preset) => preset.text)
    .join("\u0000");
  useEffect(() => {
    if (!configLoaded || !speakerHere || !editedPresetTexts) return;
    let cancelled = false;
    let timer = 0;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => { timer = window.setTimeout(resolve, ms); });
    void (async () => {
      // Debounce curto só para não gerar a cada tecla.
      await wait(900);
      let pending = [...new Set(editedPresetTexts.split("\u0000"))];
      // Uma frase por vez, rodando a fila: a que falhar volta na
      // próxima rodada com espera crescente, sem travar as outras e
      // sem desistir — o automático precisa do áudio pronto antes da
      // hora, não de uma tentativa única ao abrir.
      for (let attempt = 0; pending.length && attempt < 8 && !cancelled; attempt += 1) {
        const failed: string[] = [];
        for (const text of pending) {
          if (cancelled) return;
          if (!(await warmGeneratedVoice(text))) failed.push(text);
        }
        pending = failed;
        if (pending.length && !cancelled) await wait(warmRetryDelayMs(attempt));
      }
    })();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [configLoaded, speakerHere, editedPresetTexts]);

  // Ao entrar no programa — administrador ou professor, sem abrir o
  // painel — busca a programação compartilhada no banco e aplica somente
  // se for revisão manual mais nova que a deste aparelho (ou aparelho
  // realmente novo, sem configuração guardada). Configuração local sem
  // revisão registrada é preservada, nunca sobrescrita. Sem registro no
  // banco, nada é semeado automaticamente: só republica, com a mesma
  // revisão, configuração que já nasceu de alteração manual conhecida.
  const sharedConfigCheckedForRef = useRef("");
  useEffect(() => {
    if (!configLoaded) return;
    if (!staff) {
      // Sem conta da equipe (já conferido): vale a guardada neste aparelho.
      if (!staffLoading) setSharedConfigChecked(true);
      return;
    }
    const key = staff.userId;
    if (sharedConfigCheckedForRef.current === key) return;
    sharedConfigCheckedForRef.current = key;
    // Entrou outra conta: segura os anúncios até conferir a
    // compartilhada dela, em vez de disparar com o que estava antes.
    setSharedConfigChecked(false);
    let cancelled = false;
    // Rede lenta não pode segurar os anúncios para sempre: depois deste
    // prazo vale a configuração guardada, e a compartilhada, se chegar
    // depois e for mais nova, ainda é aplicada pela revisão.
    const readyTimer = window.setTimeout(() => {
      if (!cancelled) setSharedConfigChecked(true);
    }, 6_000);
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("announcements")
          .select("body,created_at")
          .eq("title", GYM_MESSAGES_CONFIG_TITLE)
          .order("created_at", { ascending: false })
          .limit(20);
        if (cancelled || error) return;
        const shared = latestGymMessagesConfig<Config>((data ?? []).map((row) => row.body));
        if (shared) {
          highestSeenConfigAtRef.current = Math.max(highestSeenConfigAtRef.current, shared.configAt);
          if (
            !manualEditPendingRef.current &&
            shouldApplySharedConfig(shared.configAt, configAtRef.current, hadStoredConfigRef.current)
          ) {
            configAtRef.current = shared.configAt;
            hadStoredConfigRef.current = true;
            storeConfigAt(configAtRef.current);
            setConfigState(mergeConfig(shared.config));
            if (typeof shared.config.volume === "number") setGymVoiceVolume(shared.config.volume);
          }
          return;
        }
        if (!canRepublishKnownManualConfig(isAdminRef.current, configAtRef.current)) return;
        await supabase.from("announcements").insert({
          title: GYM_MESSAGES_CONFIG_TITLE,
          body: gymMessagesConfigBody(configRef.current, configAtRef.current),
          created_by: staff.userId,
        });
      } catch { /* sem internet: vale a guardada neste aparelho */ }
      finally {
        window.clearTimeout(readyTimer);
        if (!cancelled) setSharedConfigChecked(true);
      }
    })();
    return () => { cancelled = true; window.clearTimeout(readyTimer); };
  }, [configLoaded, staff, staffLoading]);

  const { data: birthdays = [] } = useQuery({
    queryKey: ["gym-birthdays-today"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("students")
        .select("id,name,matricula,birth_date,status")
        .eq("status", "ativo")
        .not("birth_date", "is", null);
      if (error) throw error;
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      return (data ?? []).filter((s) => String(s.birth_date).slice(5, 10) === `${mm}-${dd}`);
    },
    refetchInterval: 60_000,
  });

  const presetKey = (preset: Preset) =>
    `${preset.id}|${preset.text.trim().toLowerCase().replace(/\s+/g, " ")}`;
  const speakPreset = async (preset: Preset, automatica = false): Promise<boolean> => {
    const ok = await speakPresetVoice(preset.id, preset.text, configRef.current.volume, { automatica });
    if (!ok && automatica) {
      // Falha de gerar voz também entra no respiro: sem isto, pendente,
      // repetição e automático tentavam gerar um atrás do outro ao
      // reabrir e o erro vermelho vinha em sequência (22/12).
      try { localStorage.setItem("alt-gym-messages-last-announcement", String(Date.now())); } catch { /* ignore */ }
    }
    if (ok) {
      lastSpokenKey.current = presetKey(preset);
      try {
        localStorage.setItem("alt-gym-messages-last-spoken", lastSpokenKey.current);
        // Último anúncio qualquer (automático, repetição ou horário
        // fixo): serve só para o respiro de 1 minuto entre falas. NÃO
        // zera o relógio do automático — era o Natal de 15 em 15
        // empurrando o automático de 25 para sempre e nenhuma outra
        // mensagem saindo.
        localStorage.setItem("alt-gym-messages-last-announcement", String(Date.now()));
      } catch { /* ignore */ }
    }
    return ok;
  };

  // Executa um comando de voz NESTE aparelho (so o alto-falante designado
  // chama isto para comandos vindos de outro aparelho).
  const executeVoiceCommand = (cmd: VoiceCommand) => {
    if (cmd.kind === "recorded" && cmd.recordedKey) {
      speakRecordedVoice1(cmd.recordedKey, cmd.volume);
      return;
    }
    if (cmd.kind === "preset" && cmd.presetId) {
      const preset = configRef.current.presets.find((x) => x.id === cmd.presetId);
      const text = cmd.text ?? preset?.text ?? "";
      lastSpokenKey.current = `${cmd.presetId}|${text.trim().toLowerCase().replace(/\s+/g, " ")}`;
      try { localStorage.setItem("alt-gym-messages-last-spoken", lastSpokenKey.current); } catch { /* ignore */ }
      void speakPresetVoice(cmd.presetId, text, cmd.volume);
      return;
    }
    if (cmd.text) void speakGymMessage(cmd.text, cmd.volume);
  };
  const executeRef = useRef(executeVoiceCommand);
  executeRef.current = executeVoiceCommand;

  // "Falar agora" é sempre na academia: no computador da recepção fala
  // aqui mesmo; no celular (administrador ou professor) manda para a
  // recepção tocar no alto-falante. "Ouvir antes" é o único que toca
  // só neste aparelho. Se a recepção não confirmar, avisa e só então
  // toca neste aparelho para a mensagem não se perder.
  const speakRouted = (cmd: Omit<VoiceCommand, "commandId" | "volume">, volume = configRef.current.volume) => {
    if (speakerHereRef.current) {
      executeRef.current({ ...cmd, commandId: "local", volume });
      return;
    }
    const commandId = `${syncDeviceId()}-${Date.now()}`;
    toast.success("Enviando para o alto-falante da academia...");
    let acked = false;
    pendingAcksRef.current.set(commandId, () => {
      acked = true;
      toast.success("Tocando no alto-falante da academia.");
    });
    // Reenvia o mesmo comando (a recepção reconhece o commandId e não fala
    // duas vezes) até ela confirmar: clique logo ao abrir o aplicativo ou
    // oscilação de internet não perde mais a mensagem. Só depois de ~12s
    // sem confirmação é que toca neste aparelho, avisando o que conferir.
    void (async () => {
      for (let attempt = 0; attempt < 4 && !acked; attempt++) {
        await sendSyncEventAsync("voice", { ...cmd, commandId, volume });
        if (acked) return;
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
      }
      if (acked) return;
      pendingAcksRef.current.delete(commandId);
      executeRef.current({ ...cmd, commandId: "local", volume });
      toast.warning(
        "A recepção não confirmou: confira o ALT aberto e atualizado (Ctrl+F5) no computador da recepção. A mensagem tocou neste aparelho.",
        { duration: 6000 },
      );
    })();
  };
  // Anúncio ditado no agente de voz do administrador: mesmo caminho das
  // mensagens (celular manda tocar na academia; recepção fala aqui).
  useEffect(() => {
    const onAnnounce = (event: Event) => {
      const text = String((event as CustomEvent).detail?.text ?? "").trim();
      if (text) speakRouted({ kind: "text", text });
    };
    window.addEventListener("alt-voice-announce", onAnnounce);
    return () => window.removeEventListener("alt-voice-announce", onAnnounce);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speakerHere, isAdmin]);

  const speakPresetRouted = (preset: Preset) =>
    speakRouted({ kind: "preset", presetId: preset.id, text: preset.text });
  // Prévia no celular: ouvir como ficou com a voz NESTE aparelho antes de
  // soltar para todos ouvirem na academia. Não manda nada para a recepção;
  // depois de ouvir, o botão Falar agora envia para o alto-falante.
  const previewVolume = Math.min(config.volume, 300);
  const previewPreset = (preset: Preset) => {
    const padrao = DEFAULTS.presets.find((d) => d.id === preset.id);
    if (
      padrao &&
      padrao.text === preset.text &&
      speakRecordedVoice1(preset.id, previewVolume, { preview: true })
    ) return;
    void speakGymMessage(preset.text, previewVolume, { preview: true });
  };
  const previewText = (text: string) =>
    void speakGymMessage(text, previewVolume, { preview: true });
  const stopRouted = () => {
    if (!speakerHereRef.current) void sendSyncEventAsync("voice-stop", {});
    stopGymVoice();
  };

  // Ligacao entre aparelhos: deteccao do alto-falante, comandos de voz,
  // configuracao das Mensagens e sinal de vida da recepcao.
  useEffect(() => {
    startAdminSync();
    let cancelled = false;
    const evaluateSpeaker = async () => {
      // Automático: computador já abre como alto-falante da academia.
      // Celular nunca é, e a tela do aluno (monitor 2) também não:
      // mensagem clicada no celular sempre vai para a recepção tocar.
      if (!isAutomaticSpeakerDevice({ phoneLike: isPhoneLike(), studentScreen: isStudentScreen() })) {
        speakerHereRef.current = false;
        if (!cancelled) setSpeakerHere(false);
        return;
      }
      const mine = claimSpeakerLock();
      speakerHereRef.current = mine;
      if (!cancelled) setSpeakerHere(mine);
      if (mine) {
        sendSyncEvent("speaker-heartbeat", {});
        // Programa instalado costuma poder tocar sem clique: tenta
        // destravar já na abertura, sem esperar gesto nem abrir painel.
        unlockGymVoiceAudio();
      }
    };
    void evaluateSpeaker();
    const speakerTimer = window.setInterval(() => { void evaluateSpeaker(); }, 5_000);
    // Voltar para esta janela (ou clicar nela) reavalia na hora: se ela
    // está na frente, assume o alto-falante da janela escondida.
    const onVisible = () => { if (!document.hidden) void evaluateSpeaker(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    // Primeiro gesto destrava o áudio da voz para os anúncios automáticos.
    const onGesture = () => unlockGymVoiceAudio();
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("keydown", onGesture);
    // Sem alto-falante nesta janela (outra janela do computador com a
    // trava), avisar em vez de ficar mudo sem explicação.
    const noSpeakerTimer = window.setTimeout(() => {
      if (cancelled || speakerHereRef.current) return;
      if (isPhoneLike() || isStudentScreen()) return;
      if (Date.now() - lastSpeakerSeenRef.current < 25_000) return;
      const cfg = configRef.current;
      if (!cfg.autoEnabled && !cfg.presets.some((preset) => (Number(preset.repeatEveryMinutes) || 0) > 0)) return;
      toast.warning(
        "Outra janela do ALT neste computador está com o alto-falante da academia. Feche as outras janelas e deixe só esta aberta para as mensagens falarem aqui.",
        { duration: 10_000 },
      );
    }, 20_000);
    const onlineTimer = window.setInterval(() => {
      if (!cancelled) setSpeakerOnline(speakerHereRef.current || Date.now() - lastSpeakerSeenRef.current < 25_000);
    }, 5000);

    const offHeartbeat = onSyncEvent("speaker-heartbeat", () => {
      lastSpeakerSeenRef.current = Date.now();
      if (!cancelled) setSpeakerOnline(true);
    });
    const offVoice = onSyncEvent("voice", (payload) => {
      if (!speakerHereRef.current) return;
      const cmd = payload as unknown as VoiceCommand;
      if (!cmd.commandId) return;
      // Confirma antes de falar e também no reenvio do mesmo comando (sem
      // falar de novo): o celular para de reenviar assim que souber que a
      // recepção recebeu.
      void sendSyncEventAsync("voice-ack", { commandId: cmd.commandId });
      if (seenCommandsRef.current.includes(cmd.commandId)) return;
      seenCommandsRef.current = [...seenCommandsRef.current.slice(-19), cmd.commandId];
      try { localStorage.setItem("alt-gym-voice-seen-commands", JSON.stringify(seenCommandsRef.current)); } catch { /* ignore */ }
      try { executeRef.current(cmd); } catch { /* a confirmação já foi enviada */ }
    });
    const offAck = onSyncEvent("voice-ack", (payload) => {
      const id = String(payload["commandId"] ?? "");
      const done = pendingAcksRef.current.get(id);
      if (done) { pendingAcksRef.current.delete(id); done(); }
    });
    const offStop = onSyncEvent("voice-stop", () => {
      if (speakerHereRef.current) stopGymVoice();
    });
    const applyRemoteConfig = (payload: Record<string, unknown>) => {
      // Qualquer conta da equipe recebe a programação pronta; alterar é
      // que continua sendo só do administrador. Revisão velha, igual ou
      // sem revisão nunca sobrescreve a deste aparelho, e alteração
      // manual em andamento aqui não é desfeita por aviso que chegou no
      // meio dela.
      if (!staffRef.current) return;
      const incoming = payload["config"] as Config | undefined;
      if (!incoming || !Array.isArray(incoming.presets)) return;
      const incomingAt = Number(payload["configAt"] || 0);
      if (incomingAt > 0) {
        highestSeenConfigAtRef.current = Math.max(highestSeenConfigAtRef.current, incomingAt);
      }
      if (manualEditPendingRef.current) return;
      if (!shouldApplySharedConfig(incomingAt, configAtRef.current, hadStoredConfigRef.current)) return;
      configAtRef.current = incomingAt;
      hadStoredConfigRef.current = true;
      storeConfigAt(configAtRef.current);
      setConfigState(mergeConfig(incoming));
      if (typeof incoming.volume === "number") setGymVoiceVolume(incoming.volume);
    };
    const offConfig = onSyncEvent("config", applyRemoteConfig);
    const offConfigRequest = onSyncEvent("config-request", () => {
      if (speakerHereRef.current) sendSyncEvent("speaker-heartbeat", {});
      // Só administrador com revisão manual conhecida responde.
      // Professor ou aparelho sem revisão não oferece configuração
      // velha/padrão para os outros aplicarem.
      if (!canAnswerGymMessagesConfigRequest(isAdminRef.current, configAtRef.current)) return;
      sendSyncEvent("config", {
        config: configRef.current,
        configAt: configAtRef.current,
        fromSpeaker: speakerHereRef.current,
      });
    });
    // Ao abrir — administrador ou professor — pede a configuração atual
    // (a da recepção manda se este aparelho ainda não tiver a mais nova).
    const requestTimer = window.setTimeout(() => {
      if (staffRef.current) sendSyncEvent("config-request", {});
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(speakerTimer);
      window.clearInterval(onlineTimer);
      window.clearTimeout(requestTimer);
      window.clearTimeout(noSpeakerTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
      offHeartbeat(); offVoice(); offAck(); offStop(); offConfig(); offConfigRequest();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Anúncio automático por intervalo + horários fixos diários.
  // REGRA: horário/contagem só é consumido depois que a voz realmente
  // tocou. Texto editado (ex.: Natal sem o dia 21) fala só a frase nova
  // pré-gerada ao editar/abrir; se gerar falhar, NUNCA toca a gravação
  // antiga com a data removida: horário fixo fica pendente e tenta de
  // novo, repetição tenta em 1 minuto e o automático tenta a próxima.
  const audioLockedWarnedAt = useRef(0);
  useEffect(() => {
    const tick = async () => {
      // Nunca disparar com os padrões de fábrica nem antes de conferir
      // a configuração compartilhada: era o Natal com o dia 21 falando
      // ao reabrir, com o texto editado (22 e 23) certo na tela.
      if (!canRunGymAnnouncements(configLoaded, sharedConfigChecked)) return;
      if (!speakerHereRef.current) return;
      const tickAgoraMs = Date.now();
      const abertura = !ultimoTickAnunciosMs || tickAgoraMs - ultimoTickAnunciosMs > 120_000;
      ultimoTickAnunciosMs = tickAgoraMs;
      if (announcementInFlight.current) return;
      const audioPronto = () => {
        unlockGymVoiceAudio();
        if (gymVoiceAudioReady()) return true;
        if (Date.now() - audioLockedWarnedAt.current > 5 * 60_000) {
          audioLockedWarnedAt.current = Date.now();
          toast.warning("Clique uma vez nesta tela para liberar a voz das mensagens automáticas.", { duration: 8000 });
        }
        return false;
      };
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      const sharedLastAuto = Number(localStorage.getItem(CHAVE_RELOGIO_AUTOMATICO) || 0);
      if (sharedLastAuto > lastAutoAt.current) lastAutoAt.current = sharedLastAuto;
      const sharedDailyKey = localStorage.getItem("alt-gym-messages-last-daily") || "";
      if (sharedDailyKey) lastDailyKey.current = sharedDailyKey;
      lastSpokenKey.current =
        localStorage.getItem("alt-gym-messages-last-spoken") || lastSpokenKey.current;
      const cfg = configRef.current;

      // Horário fixo: ao chegar a hora, entra na fila de pendentes
      // (guardada) até a voz tocar de verdade, por até 15 minutos —
      // falha de geração no minuto certo não perde o aviso do dia, e
      // duas mensagens no mesmo minuto falam as duas, uma depois da
      // outra (antes a segunda sobrescrevia a primeira).
      const spokenDailyKeys = ((): string[] => {
        try {
          const parsed = JSON.parse(localStorage.getItem("alt-gym-messages-spoken-daily") || "[]");
          const list = Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string") : [];
          const legacy = localStorage.getItem("alt-gym-messages-last-daily") || "";
          return legacy && !list.includes(legacy) ? [...list, legacy] : list;
        } catch { return []; }
      })();
      let pendingQueue: PendingDaily[] = [];
      try {
        const raw = localStorage.getItem("alt-gym-messages-pending-daily");
        const parsed = raw ? JSON.parse(raw) : [];
        // Formato antigo era um pendente só; continua valendo.
        pendingQueue = prunePendingDaily(
          Array.isArray(parsed) ? parsed : [parsed],
          Date.now(),
          spokenDailyKeys,
        );
      } catch { pendingQueue = []; }
      for (const preset of cfg.presets) {
        if (!estaNaHora(preset, now)) continue;
        pendingQueue = enqueuePendingDaily(
          pendingQueue,
          {
            presetId: preset.id,
            dailyKey: `${preset.id}|${now.toDateString()} ${hhmm}`,
            expiresAt: Date.now() + 15 * 60_000,
          },
          spokenDailyKeys,
        );
      }
      const savePendingQueue = (queue: PendingDaily[]) => {
        try {
          if (queue.length) localStorage.setItem("alt-gym-messages-pending-daily", JSON.stringify(queue));
          else localStorage.removeItem("alt-gym-messages-pending-daily");
        } catch { /* ignore */ }
      };
      savePendingQueue(pendingQueue);

      // Reconciliação dos relógios na ABERTURA (ou ao acordar depois
      // de escondido/suspenso), antes de qualquer fala. Programa
      // fechado de ontem para hoje: relógios vencidos há muitas horas.
      // Todas falando era a rajada de 22/12; todas voltando para
      // "agora" era o silêncio de 23/12 (primeira fala só depois de
      // 15/25 minutos, contra o combinado "entrou, já funciona").
      // Agora no máximo UMA devida fala logo — horário fixo pendente
      // primeiro, depois repetição própria, depois automático — e as
      // outras voltam para os seus intervalos. Fora da abertura,
      // relógio vencido fala normalmente no tick seguinte.
      const agoraMs = Date.now();
      let podeFalarLogo = abertura && !pendingQueue.some((p) => cfg.presets.some((x) => x.id === p.presetId));
      const repeticoesDevidas: { preset: Preset; chave: string }[] = [];
      for (const preset of cfg.presets) {
        const minutos = Number(preset.repeatEveryMinutes) || 0;
        if (minutos <= 0 || !preset.text.trim()) continue;
        const chave = `alt-gym-messages-repeat-${preset.id}`;
        let ultima = Number(localStorage.getItem(chave) || 0);
        if (abertura) {
          const rec = reconciliarRelogioNaAbertura({
            ultimaVezMs: ultima,
            intervaloMinutos: minutos,
            agoraMs,
            podeFalarLogo,
          });
          if (rec.devidaLogo) podeFalarLogo = false;
          if (rec.ultimaVezMs !== ultima) {
            ultima = rec.ultimaVezMs;
            try { localStorage.setItem(chave, String(ultima)); } catch { /* ignore */ }
          }
        } else if (ultima > agoraMs) {
          // Relógio do computador acertado para trás no meio do dia:
          // registro no futuro não trava a repetição até lá.
          ultima = agoraMs;
          try { localStorage.setItem(chave, String(ultima)); } catch { /* ignore */ }
        }
        if (repeticaoDevida(preset, ultima, agoraMs)) repeticoesDevidas.push({ preset, chave });
      }
      if (cfg.autoEnabled && abertura) {
        const rec = reconciliarRelogioNaAbertura({
          ultimaVezMs: lastAutoAt.current,
          intervaloMinutos: Math.max(5, cfg.intervalMinutes),
          agoraMs,
          podeFalarLogo,
        });
        if (rec.ultimaVezMs !== lastAutoAt.current) {
          lastAutoAt.current = rec.ultimaVezMs;
          try { localStorage.setItem(CHAVE_RELOGIO_AUTOMATICO, String(lastAutoAt.current)); } catch { /* ignore */ }
        }
      } else if (cfg.autoEnabled && lastAutoAt.current > agoraMs) {
        lastAutoAt.current = agoraMs;
        try { localStorage.setItem(CHAVE_RELOGIO_AUTOMATICO, String(agoraMs)); } catch { /* ignore */ }
      }
      // Respiro guardado entre QUAISQUER anúncios automáticos: no
      // máximo uma fala automática por minuto, mesmo com pendente,
      // repetição e automático devidos ao mesmo tempo ao reabrir.
      // As devidas esperam o respiro sem perder a vez.
      const ultimoAnuncioMs = Number(localStorage.getItem("alt-gym-messages-last-announcement") || 0);
      if (!respiroRespeitado(ultimoAnuncioMs, agoraMs)) return;

      for (const pending of pendingQueue) {
        const preset = cfg.presets.find((x) => x.id === pending.presetId);
        if (!preset) {
          pendingQueue = pendingQueue.filter((x) => x.dailyKey !== pending.dailyKey);
          savePendingQueue(pendingQueue);
          continue;
        }
        // Pendente esperando nova tentativa não trava as outras
        // programações: repetição e automático seguem neste tick.
        if (Date.now() < (voiceRetryAt.current.get(pending.dailyKey) ?? 0)) continue;
        if (!audioPronto()) return;
        announcementInFlight.current = true;
        try {
          if (await speakPreset(preset, true)) {
            lastDailyKey.current = pending.dailyKey;
            try {
              localStorage.setItem("alt-gym-messages-last-daily", pending.dailyKey);
              localStorage.setItem(
                "alt-gym-messages-spoken-daily",
                JSON.stringify([...spokenDailyKeys, pending.dailyKey].slice(-20)),
              );
            } catch { /* ignore */ }
            pendingQueue = pendingQueue.filter((x) => x.dailyKey !== pending.dailyKey);
            savePendingQueue(pendingQueue);
            // Horário fixo NÃO zera o relógio do automático: cada
            // programação tem o seu, todas respeitadas.
          } else {
            voiceRetryAt.current.set(pending.dailyKey, Date.now() + 60_000);
          }
        } finally { announcementInFlight.current = false; }
        return;
      }

      // Repetição própria (Natal a cada 15 minutos na configuração
      // dele), separada do automático. Só marca a contagem depois que
      // tocou; se gerar falhar, tenta de novo em 5 minutos — em 1
      // minuto ela voltava sempre na frente, no fim do respiro, e o
      // automático das outras mensagens nunca tinha vez.
      for (const { preset, chave } of repeticoesDevidas) {
        // Esperando nova tentativa: não trava o automático nem outra
        // repetição — segue para as próximas programações.
        if (Date.now() < (voiceRetryAt.current.get(chave) ?? 0)) continue;
        if (!audioPronto()) return;
        announcementInFlight.current = true;
        const repeatStartedAt = Date.now();
        try {
          if (await speakPreset(preset, true)) {
            // Relógio conta do INÍCIO da fala, não do fim: contar do fim
            // somava a duração da mensagem a cada intervalo (15 virava
            // 15 + duração + tick, e parecia que demorava demais).
            try { localStorage.setItem(chave, String(repeatStartedAt)); } catch { /* ignore */ }
            // Repetição própria (Natal) NÃO zera o relógio do
            // automático: de 15 em 15 ela empurrava o automático de
            // 25 para sempre e nenhuma outra mensagem saía.
          } else {
            voiceRetryAt.current.set(chave, Date.now() + 5 * 60_000);
          }
        } finally { announcementInFlight.current = false; }
        return;
      }

      // Anúncio automático: sem duplicadas e nunca a mesma em seguida.
      const seen = new Set<string>();
      const autoPresets = cfg.presets.filter((preset) => {
        // Quem repete sozinha (Natal) é separada do automático geral:
        // marcada nos dois, falaria em dobro e fora da contagem dela.
        if ((Number(preset.repeatEveryMinutes) || 0) > 0) return false;
        if (!(preset.auto ?? preset.id !== "fechamento")) return false;
        const textKey = preset.text.trim().toLowerCase().replace(/\s+/g, " ");
        if (!textKey || seen.has(preset.id) || seen.has(textKey)) return false;
        seen.add(preset.id);
        seen.add(textKey);
        return true;
      });
      if (!autoPresets.length) return;
      // Relógio próprio: só o automático zera o automático. Natal e
      // horário fixo falando no meio não empurram o intervalo dele;
      // no máximo um respiro de 1 minuto depois de qualquer fala.
      if (!anuncioAutomaticoDevido({
        ligado: cfg.autoEnabled,
        intervaloMinutos: cfg.intervalMinutes,
        ultimoAutomaticoMs: lastAutoAt.current,
        ultimoAnuncioMs,
        agoraMs: Date.now(),
      })) return;
      if (Date.now() < autoRetryAt.current) return;
      if (!audioPronto()) return;
      const lastSpokenId = lastSpokenKey.current.split("|")[0] || undefined;
      let firstId: string | undefined;
      if (cfg.randomMode) {
        autoBag.current = [...new Set(autoBag.current)].filter((id) =>
          autoPresets.some((preset) => preset.id === id),
        );
        if (!autoBag.current.length) {
          autoBag.current = autoPresets.map((preset) => preset.id).sort(() => Math.random() - 0.5);
        }
        firstId = autoBag.current.pop();
      } else {
        firstId = autoPresets[autoIndex.current++ % autoPresets.length]?.id;
      }
      // Tenta a escolhida e, se a voz dela falhar, as próximas da fila:
      // uma geração quebrada não trava todas as mensagens.
      announcementInFlight.current = true;
      try {
        // Candidata com áudio pronto (gravação ou voz já gerada/guardada)
        // fala primeiro: candidata editada sem áudio pronto gerando na
        // hora segurava o motor por minutos (tentativas de até ~80s) e
        // nenhuma outra mensagem saía. A sem áudio é pré-gerada em
        // segundo plano para estar pronta na próxima vez.
        const ordered = autoCandidateOrder(autoPresets, firstId, lastSpokenId);
        const readyIds = new Set<string>();
        for (const preset of ordered) {
          const padrao = DEFAULTS.presets.find((d) => d.id === preset.id);
          if (presetVoicePlan(preset.text, padrao?.text, Boolean(VOZ1_GRAVADA[preset.id])) === "recorded") {
            readyIds.add(preset.id);
          } else if (generatedVoiceCache.has(spokenGymText(preset.text))) {
            readyIds.add(preset.id);
          } else if (await loadPersistedGeneratedVoice(spokenGymText(preset.text))) {
            readyIds.add(preset.id);
          } else {
            void warmGeneratedVoice(preset.text);
          }
        }
        let geracoesTentadas = 0;
        for (const preset of partitionReadyFirst(ordered, readyIds)) {
          // No máximo uma geração por ciclo do automático: tentar gerar
          // todas as candidatas editadas em sequência era erro atrás de
          // erro segurando o motor. As outras são pré-geradas em
          // segundo plano e entram prontas na próxima.
          if (!readyIds.has(preset.id)) {
            if (geracoesTentadas >= 1) continue;
            geracoesTentadas += 1;
          }
          const autoStartedAt = Date.now();
          if (await speakPreset(preset, true)) {
            // Intervalo conta do início da fala (ver repetição acima).
            lastAutoAt.current = autoStartedAt;
            try { localStorage.setItem(CHAVE_RELOGIO_AUTOMATICO, String(lastAutoAt.current)); } catch { /* ignore */ }
            return;
          }
        }
        // Nenhuma conseguiu falar: tenta de novo em 2 minutos, sem
        // consumir o intervalo inteiro em silêncio.
        autoRetryAt.current = Date.now() + 2 * 60_000;
      } finally { announcementInFlight.current = false; }
    };
    // Tick curto (5s) para disparar perto do horário; janela escondida
    // o Chrome limita os timers a ~1x/minuto, então ao voltar para a
    // janela (ou a internet voltar) confere na hora, sem esperar o
    // próximo tick — anúncio devido fala ao reabrir a janela.
    const timer = window.setInterval(() => { void tick(); }, 5_000);
    const onWake = () => { if (!document.hidden) void tick(); };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    void tick();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, configLoaded, sharedConfigChecked]);

  const birthdayMessage = useMemo(
    () => config.birthdayText.replaceAll("{nome}", birthdayName.trim() || "aluno"),
    [config.birthdayText, birthdayName],
  );

  const updatePreset = (id: string, patch: Partial<Preset>) =>
    setConfig((c) => ({ ...c, presets: c.presets.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));

  return (
    <section className="grid gap-3 rounded-lg border border-primary/30 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Megaphone className="h-5 w-5 text-primary" /> Mensagens para a academia
        </h3>
        <div className="flex flex-wrap gap-2">
          {birthdays.length > 0 && (
            <Button size="sm" variant="accent" onClick={() => { setOpen(true); setBirthdayName(birthdays[0]!.name.split(" ")[0] ?? ""); }}>
              <Cake /> Aniversariante hoje: {birthdays.map((b) => b.name.split(" ")[0]).join(", ")}
            </Button>
          )}
          <Button size="sm" onClick={() => { if (onClose) onClose(); else setOpen((v) => !v); }}>
            {onClose || open ? <><Minus /> Minimizar (a voz continua)</> : <><Volume2 /> Mensagens</>}
          </Button>
        </div>
      </div>

      {birthdays.length > 0 && (
        <p className="text-sm font-semibold text-primary">
          🎂 Aniversariante(s) de hoje na academia: {birthdays.map((b) => `${b.name} (matrícula ${b.matricula})`).join(" · ")}
        </p>
      )}

      {open && (
        <div className="grid gap-3">
          <div className="grid gap-2 lg:grid-cols-2">
            <div className="grid content-start gap-1 rounded-lg border border-primary/40 bg-primary/5 p-2.5 text-sm">
              {!speakerHere && (
                <p className="font-bold">
                  {isPhoneLike()
                    ? "📱 Neste celular as mensagens não tocam sozinhas: “Ouvir antes” toca só aqui e “Falar agora” toca no alto-falante da academia."
                    : speakerOnline
                      ? "🔊 Recepção conectada: mensagem clicada aqui toca no alto-falante da academia."
                      : "🔊 Outra janela deste computador está com o alto-falante. Feche as outras janelas do ALT e deixe só esta."}
                </p>
              )}
              {!canEditConfig && <p className="text-xs font-semibold text-muted-foreground">Programação já valendo neste aparelho. Horários, textos e volume são alterados só pelo administrador; você pode ouvir antes, falar agora e parar a voz.</p>}
              <p className="text-xs text-muted-foreground"><strong>Ouvir antes</strong> = toca só neste aparelho (no celular, só no celular), para conferir antes. <strong>Falar agora</strong> = toca no alto-falante da academia, para todos ouvirem. Clicar fora desta janela fecha, com tudo salvo.</p>
            </div>
            <div className="grid content-start gap-2 rounded-lg border border-yellow-400/50 bg-yellow-400/5 p-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">🔊 Volume da voz: {config.volume}%</span>
                <input type="range" disabled={!canEditConfig} min={0} max={600} step={10} value={config.volume} className="min-w-36 flex-1 accent-yellow-400"
                  onChange={(e) => { const volume = Number(e.target.value); setGymVoiceVolume(volume); setConfig((c) => ({ ...c, volume })); }} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => speakRecordedVoice1("teste", previewVolume, { preview: true })}>
                  <Headphones /> Ouvir teste neste aparelho
                </Button>
                <Button size="sm" variant="accent" onClick={() => speakRouted({ kind: "recorded", recordedKey: "teste" })}>
                  <Play /> Testar volume na academia
                </Button>
                <Button size="sm" variant="destructive" onClick={stopRouted}>
                  ⏹ Parar voz
                </Button>
              </div>
              <span className="text-xs text-muted-foreground">400% é a altura aprovada. Arraste para baixar ou aumentar; muda na hora, mesmo durante a fala.</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-violet-400/50 bg-violet-400/5 p-2.5 text-sm">
            <span className="flex items-center gap-1.5 font-bold"><Repeat2 className="h-4 w-4 text-violet-400" /> Anúncio automático geral</span>
            <label className="flex items-center gap-1 font-semibold">
              <input type="checkbox" disabled={!canEditConfig} checked={config.autoEnabled} onChange={(e) => { if (e.target.checked) { lastAutoAt.current = Date.now() - Math.max(5, config.intervalMinutes) * 60_000; try { localStorage.setItem(CHAVE_RELOGIO_AUTOMATICO, String(lastAutoAt.current)); } catch { /* ignore */ } } setConfig((c) => ({ ...c, autoEnabled: e.target.checked })); }} />
              Ligado, a cada
            </label>
            <Input type="number" disabled={!canEditConfig} min={5} step={5} className="h-8 w-20" value={config.intervalMinutes} onChange={(e) => { const minutos = Number(e.target.value); if (Number.isFinite(minutos) && minutos >= 1) setConfig((c) => ({ ...c, intervalMinutes: minutos })); }} />
            <span>minutos</span>
            <label className="flex items-center gap-1 font-semibold">
              <input type="checkbox" disabled={!canEditConfig} checked={config.randomMode} onChange={(e) => setConfig((c) => ({ ...c, randomMode: e.target.checked }))} />
              Mensagens aleatórias
            </label>
            <span className="w-full text-xs text-muted-foreground">De {config.intervalMinutes} em {config.intervalMinutes} minutos, fala as mensagens marcadas “No anúncio automático”. Aleatórias sorteia uma delas; desmarcado, fala na ordem. É separado do “Repetir esta sozinha” de cada mensagem (ex.: o Natal, marcado de 20 em 20). Deixe o ALT aberto no computador da recepção.</span>
          </div>

          {agruparMensagens(config.presets).map((grupo) => {
            const estilo = ESTILO_GRUPO[grupo.id];
            const IconeGrupo = estilo.icone;
            return (
            <section key={grupo.id} className={`grid gap-2 rounded-xl border p-2.5 ${estilo.caixa}`}>
              <header className="flex flex-wrap items-center gap-2">
                <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-black ${estilo.selo}`}><IconeGrupo className="h-4 w-4" /> {grupo.titulo}</span>
                <span className="text-xs font-semibold text-muted-foreground">{grupo.descricao} · {grupo.presets.length} {grupo.presets.length === 1 ? "mensagem" : "mensagens"}</span>
              </header>
              {grupo.presets.map((preset) => (
              <article key={preset.id} className="grid gap-2 rounded-lg border border-border bg-card/80 p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Input disabled={!canEditConfig} className="h-8 min-w-52 flex-1 font-bold" value={preset.title} onChange={(e) => updatePreset(preset.id, { title: e.target.value })} />
                  {preset.daily && preset.time && <span className="rounded-full bg-sky-500/15 px-2 py-1 text-xs font-bold text-sky-400"><Clock3 className="mr-1 inline h-3.5 w-3.5" />{rotuloDias(preset)} · {horariosDoPreset(preset).join(" · ")}</span>}
                  {(preset.auto ?? preset.id !== "fechamento") && <span className="rounded-full bg-violet-500/15 px-2 py-1 text-xs font-bold text-violet-400">Anúncio automático</span>}
                  {(Number(preset.repeatEveryMinutes) || 0) > 0 && <span className="rounded-full bg-emerald-500/15 px-2 py-1 text-xs font-bold text-emerald-400">Repete sozinha · {preset.repeatEveryMinutes} min</span>}
                  <Button size="sm" variant="outline" disabled={!preset.text.trim()} onClick={() => previewPreset(preset)}><Headphones /> Ouvir antes neste aparelho</Button>
                  <Button size="sm" variant="accent" onClick={() => speakPresetRouted(preset)}><Play /> Falar agora na academia</Button>
                  <Button size="sm" variant="ghost" disabled={!canEditConfig} className="text-destructive" onClick={() => setConfig((c) => ({
                      ...c,
                      presets: c.presets.filter((p) => p.id !== preset.id),
                      // Apagou uma pronta padrão: fica apagada, não volta sozinha.
                      removedPresetIds: DEFAULTS.presets.some((d) => d.id === preset.id)
                        ? [...new Set([...(c.removedPresetIds ?? []), preset.id])]
                        : c.removedPresetIds,
                    }))}>
                    <Trash2 /> Apagar
                  </Button>
                </div>
                <div className="grid gap-2 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)]">
                  <label className="grid content-start gap-1 text-xs font-bold text-muted-foreground">
                    Frase que a voz fala
                    <textarea disabled={!canEditConfig} className="min-h-20 rounded border border-border bg-background p-2 text-sm font-normal text-foreground" value={preset.text} onChange={(e) => updatePreset(preset.id, { text: e.target.value })} onBlur={(e) => warmGeneratedVoice(e.target.value)} />
                  </label>
                  <div className="grid content-start gap-2 rounded-lg border border-border/70 bg-background/50 p-2">
                    <p className="text-xs font-black uppercase tracking-wide text-muted-foreground">Programação</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1 text-xs font-semibold">
                        <input type="checkbox" disabled={!canEditConfig} checked={preset.daily} onChange={(e) => updatePreset(preset.id, { daily: e.target.checked })} />
                        Horário fixo às
                      </label>
                      <Input type="time" disabled={!canEditConfig} className="h-8 w-28" value={preset.time} onChange={(e) => updatePreset(preset.id, { time: e.target.value, daily: true })} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-xs font-semibold">
                      <span className="text-muted-foreground">Dias:</span>
                      {DIAS_SEMANA.map(({ dia, curto }) => {
                        const marcado = tocaNoDia(preset, dia);
                        return (
                          <button
                            key={dia}
                            type="button"
                            disabled={!canEditConfig}
                            aria-pressed={marcado}
                            className={marcado
                              ? "rounded-full bg-primary px-2 py-0.5 font-bold text-primary-foreground"
                              : "rounded-full border border-border px-2 py-0.5 text-muted-foreground"}
                            onClick={() => {
                              const atuais = Array.isArray(preset.days) ? preset.days : [0, 1, 2, 3, 4, 5, 6];
                              const days = marcado ? atuais.filter((d) => d !== dia) : [...atuais, dia].sort();
                              updatePreset(preset.id, { days });
                            }}
                          >
                            {curto}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs font-semibold text-muted-foreground">
                      {preset.daily && preset.time
                        ? horariosDoPreset(preset).length > 1
                          ? `Toca ${rotuloDias(preset)} às ${horariosDoPreset(preset)[0]} e repete às ${horariosDoPreset(preset).slice(1).join(" e ")}.`
                          : `Toca ${rotuloDias(preset)} às ${preset.time}.`
                        : `Sem horário fixo ligado. Dias marcados: ${rotuloDias(preset)}.`}
                    </p>
                    <label className="flex items-center gap-1 text-xs font-semibold">
                      <input type="checkbox" disabled={!canEditConfig} checked={preset.auto ?? preset.id !== "fechamento"} onChange={(e) => updatePreset(preset.id, { auto: e.target.checked })} />
                      No anúncio automático geral
                    </label>
                    <label className="flex items-center gap-1 text-xs font-semibold">
                      <input
                        type="checkbox"
                        disabled={!canEditConfig}
                        checked={(preset.repeatAfterMinutes ?? []).includes(5) && (preset.repeatAfterMinutes ?? []).includes(10)}
                        onChange={(e) => updatePreset(preset.id, { repeatAfterMinutes: e.target.checked ? [5, 10] : [] })}
                      />
                      Repetir de 5 em 5 minutos (2 vezes)
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="flex items-center gap-1 text-xs font-semibold">
                        <input
                          type="checkbox"
                          disabled={!canEditConfig}
                          checked={(Number(preset.repeatEveryMinutes) || 0) > 0}
                          onChange={(e) => {
                            // Ligar de novo recomeça a contagem daqui a X minutos.
                            try { localStorage.setItem(`alt-gym-messages-repeat-${preset.id}`, String(Date.now())); } catch { /* ignore */ }
                            updatePreset(preset.id, { repeatEveryMinutes: e.target.checked ? (Number(preset.repeatEveryMinutes) || 20) : 0 });
                          }}
                        />
                        Repetir esta sozinha a cada
                      </label>
                      <Input
                        type="number" min={1} step={1} className="h-8 w-16 disabled:opacity-40"
                        disabled={!canEditConfig || (Number(preset.repeatEveryMinutes) || 0) <= 0}
                        value={Number(preset.repeatEveryMinutes) || 20}
                        onChange={(e) => updatePreset(preset.id, { repeatEveryMinutes: Math.max(0, Number(e.target.value) || 0) })}
                      />
                      <span className={(Number(preset.repeatEveryMinutes) || 0) > 0 ? "text-xs font-semibold" : "text-xs font-semibold text-muted-foreground opacity-60"}>
                        minutos{(Number(preset.repeatEveryMinutes) || 0) > 0 ? " (só esta)" : " (desmarcado: não repete)"}
                      </span>
                    </div>
                  </div>
                </div>
              </article>
              ))}
            </section>
            );
          })}
          <Button size="sm" variant="outline" disabled={!canEditConfig} className="w-fit" onClick={() => setConfig((c) => ({ ...c, presets: [...c.presets, { id: String(Date.now()), title: "Nova mensagem", text: "", time: "", daily: false }] }))}>
            <Plus /> Nova mensagem pronta
          </Button>

          <div className="grid gap-2 lg:grid-cols-2">
          <div className="grid content-start gap-1 rounded-lg border border-sky-400/50 bg-sky-400/5 p-2.5">
            <p className="text-sm font-bold">Mensagem avulsa agora</p>
            <textarea className="min-h-14 rounded border border-border bg-background p-2 text-sm" value={customText} onChange={(e) => setCustomText(e.target.value)} placeholder="Escreva o aviso que a voz vai falar para todos..." />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!customText.trim()} onClick={() => previewText(customText)}>
                <Headphones /> Ouvir antes neste aparelho
              </Button>
              <Button size="sm" variant="accent" disabled={!customText.trim()} onClick={() => speakRouted({ kind: "text", text: customText })}>
                <Play /> Falar mensagem avulsa na academia
              </Button>
            </div>
          </div>

          <div className="grid content-start gap-1 rounded-lg border border-pink-400/50 bg-pink-400/5 p-2.5">
            <p className="flex items-center gap-2 text-sm font-bold"><Cake className="h-4 w-4 text-primary" /> Feliz aniversário</p>
            {birthdays.length ? (
              <div className="flex flex-wrap gap-2">
                {birthdays.map((b) => (
                  <Button key={b.id} size="sm" variant="outline" onClick={() => setBirthdayName(b.name.split(" ")[0] ?? "")}>
                    {b.name} · {b.matricula}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Nenhum aniversariante hoje no cadastro. Você pode digitar o nome abaixo mesmo assim.</p>
            )}
            <Input className="h-8 max-w-64" value={birthdayName} onChange={(e) => setBirthdayName(e.target.value)} placeholder="Nome do aniversariante" />
            <textarea disabled={!canEditConfig} className="min-h-16 rounded border border-border bg-background p-2 text-sm" value={config.birthdayText} onChange={(e) => setConfig((c) => ({ ...c, birthdayText: e.target.value }))} />
            <p className="text-xs text-muted-foreground">Use {"{nome}"} onde a voz deve falar o nome. Prévia: {birthdayMessage}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { if (config.birthdayText === DEFAULTS.birthdayText) { speakRecordedVoice1("aniversario", previewVolume, { preview: true }); return; } previewText(birthdayMessage); }}>
                <Headphones /> Ouvir antes neste aparelho
              </Button>
              <Button size="sm" variant="accent" onClick={() => { if (config.birthdayText === DEFAULTS.birthdayText) { speakRouted({ kind: "recorded", recordedKey: "aniversario" }); return; } speakRouted({ kind: "text", text: birthdayMessage }); }}>
                <Play /> Falar feliz aniversário na academia
              </Button>
            </div>
          </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Controle pequeno que fica no canto da tela enquanto a voz fala, mesmo com
// o painel de Mensagens minimizado/fechado: parar e volume sem atrapalhar o
// trabalho. Nao aparece na tela do aluno (monitor 2).
export function GymVoiceMiniControl({ hidden = false }: { hidden?: boolean }) {
  const { staff, isLoading: staffLoading } = useStaff();
  const speaking = useGymVoiceSpeaking();
  const [volume, setVolume] = useState(400);
  const [studentScreen, setStudentScreen] = useState(false);
  useEffect(() => {
    const update = () => { try { setStudentScreen(sessionStorage.getItem("alt-monitor-aluno") === "1"); } catch { setStudentScreen(false); } };
    update();
    window.addEventListener("alt-monitor-aluno", update);
    return () => window.removeEventListener("alt-monitor-aluno", update);
  }, []);
  useEffect(() => { if (speaking) setVolume(loadConfig().volume); }, [speaking]);
  // Volume ajustado por comando de voz com a mensagem falando: o controle
  // pequeno acompanha o valor novo na hora.
  useEffect(() => {
    const onConfig = () => setVolume(loadConfig().volume);
    window.addEventListener("alt-gym-messages-config", onConfig);
    return () => window.removeEventListener("alt-gym-messages-config", onConfig);
  }, []);
  if (!speaking || hidden || studentScreen) return null;
  const changeVolume = (next: number) => {
    setVolume(next);
    setGymVoiceVolume(next);
    try {
      const config = loadConfig();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...config, volume: next }));
      // Ajuste manual do administrador: painel publica como revisão nova.
      window.dispatchEvent(new CustomEvent("alt-gym-messages-config", { detail: { manual: true } }));
    } catch { /* ignore */ }
  };
  return (
    <div className="fixed bottom-4 left-4 z-[90] flex items-center gap-2 rounded-lg border border-primary/50 bg-card px-3 py-2 shadow-tile">
      <span className="text-xs font-bold">🔊 Mensagem falando</span>
      <input
        type="range" disabled={!canEditGymMessagesConfig(!!staff?.isAdmin)} min={0} max={600} step={10} value={volume}
        className="w-24 accent-yellow-400" aria-label="Volume da voz"
        onChange={(e) => changeVolume(Number(e.target.value))}
      />
      <span className="text-xs font-semibold">{volume}%</span>
      <Button size="sm" variant="destructive" onClick={stopGymVoice}>⏹ Parar voz</Button>
    </div>
  );
}

// Fila fixa de aniversariantes que entraram: cada um fica na lista até o
// professor confirmar "Sim, falar agora" ou dispensar em "Agora não".
// Se chegar outro aniversariante, ele entra na mesma lista.
export function BirthdayEntryPrompt() {
  const [queue, setQueue] = useState<{ id: string; name: string; matricula: string }[]>([]);
  const [studentScreen, setStudentScreen] = useState(false);
  useEffect(() => {
    const update = () => { try { setStudentScreen(sessionStorage.getItem("alt-monitor-aluno") === "1"); } catch { setStudentScreen(false); } };
    update();
    window.addEventListener("alt-monitor-aluno", update);
    return () => window.removeEventListener("alt-monitor-aluno", update);
  }, []);
  const lastAccessAt = useRef<string | null>(null);
  const { data: birthdays = [] } = useQuery({
    queryKey: ["gym-birthdays-today"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("students")
        .select("id,name,matricula,birth_date,status")
        .eq("status", "ativo")
        .not("birth_date", "is", null);
      if (error) throw error;
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      return (data ?? []).filter((st) => String(st.birth_date).slice(5, 10) === `${mm}-${dd}`);
    },
    refetchInterval: 60_000,
  });

  useEffect(() => {
    if (!birthdays.length || studentScreen) return;
    let cancelled = false;
    async function check() {
      try {
        const response = await fetch("http://127.0.0.1:3001/status", { cache: "no-store" });
        const result = await response.json().catch(() => ({}));
        const access = result?.ultimo_acesso_sko12;
        if (cancelled || !access?.at || access.at === lastAccessAt.current) return;
        const firstCheck = lastAccessAt.current === null;
        lastAccessAt.current = access.at;
        if (firstCheck || !access.allowed) return;
        if (Date.now() - new Date(access.at).getTime() > 60_000) return;
        const student = birthdays.find((b) => String(b.matricula) === String(access.matricula));
        if (!student) return;
        try {
          const sent = JSON.parse(localStorage.getItem(`alt-aniversario-enviado-${new Date().toISOString().slice(0, 10)}`) ?? "[]");
          if (Array.isArray(sent) && sent.includes(student.id)) return;
        } catch { /* ignore */ }
        setQueue((q) =>
          q.some((item) => item.id === student.id)
            ? q
            : [...q, { id: student.id, name: student.name, matricula: String(student.matricula) }],
        );
      } catch { /* agente fechado */ }
    }
    void check();
    const timer = window.setInterval(() => { if (!document.hidden) void check(); }, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [birthdays, studentScreen]);

  if (!queue.length || studentScreen) return null;
  const speakBirthday = (item: { id: string; name: string }) => {
    const config = loadConfig();
    const firstName = item.name.split(" ")[0] ?? item.name;
    if (!(config.birthdayText === DEFAULTS.birthdayText && speakRecordedVoice1("aniversario", config.volume))) {
      void speakGymMessage(config.birthdayText.replaceAll("{nome}", firstName), config.volume);
    }
    try {
      const key = `alt-aniversario-enviado-${new Date().toISOString().slice(0, 10)}`;
      const sent = JSON.parse(localStorage.getItem(key) ?? "[]");
      localStorage.setItem(key, JSON.stringify(Array.isArray(sent) && !sent.includes(item.id) ? [...sent, item.id] : sent));
    } catch { /* ignore */ }
    setQueue((q) => q.filter((x) => x.id !== item.id));
  };
  return (
    <div className="fixed bottom-4 right-4 z-[90] grid w-80 max-w-[calc(100vw-2rem)] gap-2">
      {queue.map((item) => (
        <div key={item.id} className="rounded-lg border border-primary/50 bg-card p-3 shadow-tile">
          <p className="text-sm font-bold">🎂 Aniversariante na academia: {item.name}</p>
          <p className="text-xs text-muted-foreground">Acabou de entrar (matrícula {item.matricula}). Enviar mensagem de aniversário?</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="accent" onClick={() => speakBirthday(item)}>Sim, falar agora</Button>
            <Button size="sm" variant="outline" onClick={() => setQueue((q) => q.filter((x) => x.id !== item.id))}>Agora não</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

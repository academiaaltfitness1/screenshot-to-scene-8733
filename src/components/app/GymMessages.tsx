import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cake, Megaphone, Minus, Play, Plus, Trash2, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { synthesizeSpeech } from "@/lib/tts.functions";
import { organizacaoAudio, toalhaAudio, fechamentoAudio, testeAudio, aniversarioAudio } from "@/assets/vozes";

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
    const ctx = new AudioContext();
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
function duckMusic(mode: "abaixar" | "voltar") {
  void fetch(`http://127.0.0.1:3001/musica/${mode}`, { method: "POST" }).catch(() => undefined);
}
/** Voz 1 escolhida por Ademar, gravada nas mensagens prontas. */
const VOZ1_GRAVADA: Record<string, string> = {
  organizacao: organizacaoAudio,
  toalha: toalhaAudio,
  fechamento: fechamentoAudio,
  teste: testeAudio,
  aniversario: aniversarioAudio,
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
export function speakRecordedVoice1(key: string, volumePercent = 400) {
  const url = VOZ1_GRAVADA[key];
  if (!url) return false;
  currentAudio?.pause();
  const generation = ++voiceGeneration;
  const audio = new Audio(url);
  currentAudio = audio;
  attachVolume(audio, volumePercent, key === "aniversario" ? TRIM_ANIVERSARIO : 1);
  toast.success("Anunciando no alto-falante...");
  duckMusic("abaixar");
  setVoiceSpeaking(true);
  const finish = () => {
    if (generation !== voiceGeneration) return;
    setVoiceSpeaking(false);
    duckMusic("voltar");
  };
  audio.onended = finish;
  audio.onerror = finish;
  void audio.play().catch(finish);
  return true;
}
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Preset = { id: string; title: string; text: string; time: string; daily: boolean; auto?: boolean };
type Config = {
  presets: Preset[];
  autoEnabled: boolean;
  intervalMinutes: number;
  randomMode: boolean;
  birthdayText: string;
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
      id: "fechamento",
      title: "Aviso de fechamento",
      text: "Atenção, alunos da álti fitness: faltam quinze minutos para fecharmos. Finalizem o treino com calma e guardem os equipamentos. Obrigada pela presença de hoje!",
      time: "",
      daily: false,
    },
  ],
  autoEnabled: false,
  volume: 400,
  intervalMinutes: 60,
  randomMode: true,
  birthdayText:
    "Hoje é um dia especial aqui na álti fitness! Parabéns, {nome}! Que o seu novo ano venha com muita saúde, força e conquistas. A equipe álti fitness deseja um feliz aniversário!",
};

const STORAGE_KEY = "alt-gym-messages-v1";

function loadConfig(): Config {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw);
    const saved: Preset[] = Array.isArray(parsed.presets) ? parsed.presets : [];
    // Mantem tudo que foi salvo (horario de fechamento, marcacoes, volume,
    // anuncio automatico) e garante as mensagens padrao que faltarem.
    const presets = [...saved];
    for (const d of DEFAULTS.presets) if (!presets.some((x) => x.id === d.id)) presets.push(d);
    return { ...DEFAULTS, ...parsed, presets: presets.length ? presets : DEFAULTS.presets };
  } catch {
    return DEFAULTS;
  }
}

/** Voz 1 escolhida por Ademar: feminina, calma e acolhedora.
 * O áudio é gerado no servidor do ALT e toca no alto-falante do computador. */
export async function speakGymMessage(text: string, volumePercent = 400) {
  const spoken = text.replace(/ALT FITNESS/gi, "álti fitness").replace(/\bALT\b/g, "álti").trim();
  if (!spoken) return;
  
  currentAudio?.pause();
  const generation = ++voiceGeneration;
  toast.success("Anunciando no alto-falante...");
  duckMusic("abaixar");
  setVoiceSpeaking(true);
  try {
    const { audios } = await synthesizeSpeech({ data: { text: spoken } });
    if (generation !== voiceGeneration) return;
    let index = 0;
    const playNext = () => {
      if (generation !== voiceGeneration) return;
      if (index >= audios.length) { setVoiceSpeaking(false); duckMusic("voltar"); return; }
      const audio = new Audio(`data:audio/mpeg;base64,${audios[index++]}`);
      // Avulsa, texto editado e mensagem nova criada: mesma compensação,
      // para sair no mesmo volume alto das prontas.
      attachVolume(audio, volumePercent, TRIM_VOZ_GERADA);
      currentAudio = audio;
      audio.onended = playNext;
      audio.onerror = playNext;
      void audio.play().catch(playNext);
    };
    playNext();
  } catch {
    if (generation === voiceGeneration) {
      setVoiceSpeaking(false);
      duckMusic("voltar");
    }
    toast.error("Não consegui gerar a voz agora. Tente de novo em alguns segundos.");
  }
}

export function GymMessages({ defaultOpen = false, onClose }: { defaultOpen?: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const [config, setConfig] = useState<Config>(DEFAULTS);
  const [configLoaded, setConfigLoaded] = useState(false);
  const customText = config.customText ?? "";
  const setCustomText = (text: string) => setConfig((c) => ({ ...c, customText: text }));
  useEffect(() => {
    setConfig(loadConfig());
    setConfigLoaded(true);
    const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) setConfig(loadConfig()); };
    const onConfig = () => setConfig(loadConfig());
    window.addEventListener("storage", onStorage);
    window.addEventListener("alt-gym-messages-config", onConfig);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("alt-gym-messages-config", onConfig);
    };
  }, []);
  const [birthdayName, setBirthdayName] = useState("");
  const lastAutoAt = useRef<number>(
    Number(localStorage.getItem("alt-gym-messages-last-auto") || Date.now()),
  );
  const lastDailyKey = useRef("");
  const autoIndex = useRef(0);
  const autoBag = useRef<string[]>([]);
  // Última mensagem falada (automática, horário fixo ou manual), guardada
  // no navegador: o anúncio automático nunca repete a mesma em seguida,
  // nem ao reembaralhar o sorteio, nem ao recarregar a página.
  const lastSpokenKey = useRef(localStorage.getItem("alt-gym-messages-last-spoken") || "");

  useEffect(() => {
    if (!configLoaded) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(config)); } catch { /* ignore */ }
  }, [config, configLoaded]);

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
  const speakPreset = (preset: Preset) => {
    lastSpokenKey.current = presetKey(preset);
    try { localStorage.setItem("alt-gym-messages-last-spoken", lastSpokenKey.current); } catch { /* ignore */ }
    const padrao = DEFAULTS.presets.find((d) => d.id === preset.id);
    if (padrao && padrao.text === preset.text && speakRecordedVoice1(preset.id, config.volume)) return;
    void speakGymMessage(preset.text, config.volume);
  };

  // Anúncio automático por intervalo + horários fixos diários.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      const dailyKey = `${now.toDateString()} ${hhmm}`;
      // Relê os registros compartilhados a cada verificação: se outra aba
      // ou janela do ALT já anunciou, esta não anuncia de novo.
      const sharedLastAuto = Number(localStorage.getItem("alt-gym-messages-last-auto") || 0);
      if (sharedLastAuto > lastAutoAt.current) lastAutoAt.current = sharedLastAuto;
      const sharedDailyKey = localStorage.getItem("alt-gym-messages-last-daily") || "";
      if (sharedDailyKey) lastDailyKey.current = sharedDailyKey;
      lastSpokenKey.current =
        localStorage.getItem("alt-gym-messages-last-spoken") || lastSpokenKey.current;
      const due = config.presets.find((p) => p.daily && p.time === hhmm);
      if (due && lastDailyKey.current !== dailyKey) {
        lastDailyKey.current = dailyKey;
        try { localStorage.setItem("alt-gym-messages-last-daily", dailyKey); } catch { /* ignore */ }
        // O horário fixo conta como anúncio: o automático só volta depois
        // do intervalo inteiro, sem falar outra frase logo em seguida.
        lastAutoAt.current = Date.now();
        try { localStorage.setItem("alt-gym-messages-last-auto", String(lastAutoAt.current)); } catch { /* ignore */ }
        speakPreset(due);
        return;
      }
      // Sem duplicadas: mesma mensagem cadastrada duas vezes (mesmo id ou
      // mesmo texto) entra uma vez só no sorteio/ordem.
      const seen = new Set<string>();
      const autoPresets = config.presets.filter((p) => {
        if (!(p.auto ?? p.id !== "fechamento")) return false;
        const textKey = p.text.trim().toLowerCase().replace(/\s+/g, " ");
        if (!textKey || seen.has(p.id) || seen.has(textKey)) return false;
        seen.add(p.id);
        seen.add(textKey);
        return true;
      });
      if (!config.autoEnabled || !autoPresets.length) return;
      const intervalMs = Math.max(5, config.intervalMinutes) * 60_000;
      if (Date.now() - lastAutoAt.current < intervalMs) return;
      lastAutoAt.current = Date.now();
      localStorage.setItem("alt-gym-messages-last-auto", String(lastAutoAt.current));
      const isLastSpoken = (p: Preset) =>
        presetKey(p) === lastSpokenKey.current ||
        p.id === lastSpokenKey.current.split("|")[0];
      let preset: Preset;
      if (config.randomMode) {
        // Aleatório sem repetir em seguida: sorteia todas as marcadas uma
        // vez antes de recomeçar e, ao reembaralhar, a primeira da nova
        // rodada nunca é a mesma que acabou de falar.
        autoBag.current = [...new Set(autoBag.current)].filter((id) =>
          autoPresets.some((p) => p.id === id),
        );
        if (!autoBag.current.length) {
          autoBag.current = autoPresets.map((p) => p.id).sort(() => Math.random() - 0.5);
        }
        let nextId = autoBag.current.pop();
        preset = autoPresets.find((p) => p.id === nextId) ?? autoPresets[0]!;
        if (autoPresets.length > 1 && isLastSpoken(preset)) {
          if (autoBag.current.length) {
            const altId = autoBag.current.pop();
            autoBag.current.push(preset.id);
            preset = autoPresets.find((p) => p.id === altId) ?? preset;
          } else {
            // Sobrou só a que acabou de falar: guarda ela para a próxima
            // rodada e sorteia outra agora.
            const deferredId = preset.id;
            autoBag.current = autoPresets
              .filter((p) => !isLastSpoken(p))
              .map((p) => p.id)
              .sort(() => Math.random() - 0.5);
            nextId = autoBag.current.pop();
            preset = autoPresets.find((p) => p.id === nextId) ?? preset;
            autoBag.current.push(deferredId);
          }
        }
      } else {
        preset = autoPresets[autoIndex.current++ % autoPresets.length]!;
        // Na ordem também nunca repete a mesma em seguida (ex.: ao
        // recarregar a página bem na vez da última falada).
        for (let tries = 0; autoPresets.length > 1 && isLastSpoken(preset) && tries < autoPresets.length; tries++) {
          preset = autoPresets[autoIndex.current++ % autoPresets.length]!;
        }
      }
      speakPreset(preset);
    }, 20_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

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
        <div className="grid gap-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Pode clicar numa mensagem e minimizar esta tela: a voz continua falando e você segue trabalhando. Para parar ou baixar o volume, use o controle pequeno que fica no canto da tela.
          </p>
          <div className="flex flex-wrap items-center gap-3 rounded border border-primary/40 p-2 text-sm">
            <span className="font-bold">🔊 Volume da voz: {config.volume}%</span>
            <input type="range" min={0} max={600} step={10} value={config.volume} className="w-56 accent-yellow-400"
              onChange={(e) => { const volume = Number(e.target.value); setGymVoiceVolume(volume); setConfig((c) => ({ ...c, volume })); }} />
            <Button size="sm" variant="accent" onClick={() => speakRecordedVoice1("teste", config.volume)}>
              <Play /> Testar volume
            </Button>
            <Button size="sm" variant="destructive" onClick={stopGymVoice}>
              ⏹ Parar voz
            </Button>
            <span className="text-xs text-muted-foreground">400% é a altura aprovada. Arraste para baixar ou aumentar; muda na hora, mesmo durante a fala.</span>
          </div>

          <div className="grid gap-2">
            {config.presets.map((preset) => (
              <div key={preset.id} className="grid gap-1 rounded border border-border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input className="h-8 max-w-56 font-bold" value={preset.title} onChange={(e) => updatePreset(preset.id, { title: e.target.value })} />
                  <Button size="sm" variant="accent" onClick={() => speakPreset(preset)}><Play /> Falar agora</Button>
                  <label className="flex items-center gap-1 text-xs font-semibold">
                    <input type="checkbox" checked={preset.daily} onChange={(e) => updatePreset(preset.id, { daily: e.target.checked })} />
                    Todo dia às
                  </label>
                  <label className="flex items-center gap-1 text-xs font-semibold">
                    <input type="checkbox" checked={preset.auto ?? preset.id !== "fechamento"} onChange={(e) => updatePreset(preset.id, { auto: e.target.checked })} />
                    No anúncio automático
                  </label>
                  <Input type="time" className="h-8 w-28" value={preset.time} onChange={(e) => updatePreset(preset.id, { time: e.target.value, daily: true })} />
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfig((c) => ({ ...c, presets: c.presets.filter((p) => p.id !== preset.id) }))}>
                    <Trash2 /> Apagar
                  </Button>
                </div>
                <textarea className="min-h-16 rounded border border-border bg-background p-2 text-sm" value={preset.text} onChange={(e) => updatePreset(preset.id, { text: e.target.value })} />
              </div>
            ))}
            <Button size="sm" variant="outline" className="w-fit" onClick={() => setConfig((c) => ({ ...c, presets: [...c.presets, { id: String(Date.now()), title: "Nova mensagem", text: "", time: "", daily: false }] }))}>
              <Plus /> Nova mensagem pronta
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded border border-border p-2 text-sm">
            <label className="flex items-center gap-1 font-semibold">
              <input type="checkbox" checked={config.autoEnabled} onChange={(e) => { lastAutoAt.current = Date.now(); localStorage.setItem("alt-gym-messages-last-auto", String(lastAutoAt.current)); setConfig((c) => ({ ...c, autoEnabled: e.target.checked })); }} />
              Anúncio automático a cada
            </label>
            <Input type="number" min={5} step={5} className="h-8 w-20" value={config.intervalMinutes} onChange={(e) => setConfig((c) => ({ ...c, intervalMinutes: Number(e.target.value) || 60 }))} />
            <span>minutos</span>
            <label className="flex items-center gap-1 font-semibold">
              <input type="checkbox" checked={config.randomMode} onChange={(e) => setConfig((c) => ({ ...c, randomMode: e.target.checked }))} />
              Mensagens aleatórias
            </label>
            <span className="text-xs text-muted-foreground">Usa as mensagens marcadas “No anúncio automático” aqui em cima. Aleatórias sorteia uma delas; desmarcado, fala na ordem. Deixe o ALT aberto no computador da recepção.</span>
          </div>

          <div className="grid gap-1 rounded border border-border p-2">
            <p className="text-sm font-bold">Mensagem avulsa agora</p>
            <textarea className="min-h-14 rounded border border-border bg-background p-2 text-sm" value={customText} onChange={(e) => setCustomText(e.target.value)} placeholder="Escreva o aviso que a voz vai falar para todos..." />
            <Button size="sm" variant="accent" className="w-fit" disabled={!customText.trim()} onClick={() => speakGymMessage(customText, config.volume)}>
              <Play /> Falar mensagem avulsa
            </Button>
          </div>

          <div className="grid gap-1 rounded border border-primary/40 p-2">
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
            <textarea className="min-h-16 rounded border border-border bg-background p-2 text-sm" value={config.birthdayText} onChange={(e) => setConfig((c) => ({ ...c, birthdayText: e.target.value }))} />
            <p className="text-xs text-muted-foreground">Use {"{nome}"} onde a voz deve falar o nome. Prévia: {birthdayMessage}</p>
            <Button size="sm" variant="accent" className="w-fit" onClick={() => { if (config.birthdayText === DEFAULTS.birthdayText && speakRecordedVoice1("aniversario", config.volume)) return; void speakGymMessage(birthdayMessage, config.volume); }}>
              <Play /> Falar feliz aniversário
            </Button>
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
  if (!speaking || hidden || studentScreen) return null;
  const changeVolume = (next: number) => {
    setVolume(next);
    setGymVoiceVolume(next);
    try {
      const config = loadConfig();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...config, volume: next }));
      window.dispatchEvent(new Event("alt-gym-messages-config"));
    } catch { /* ignore */ }
  };
  return (
    <div className="fixed bottom-4 left-4 z-[90] flex items-center gap-2 rounded-lg border border-primary/50 bg-card px-3 py-2 shadow-tile">
      <span className="text-xs font-bold">🔊 Mensagem falando</span>
      <input
        type="range" min={0} max={600} step={10} value={volume}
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

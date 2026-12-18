import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronDown, ChevronUp, ListMusic, ListPlus, Loader2, Minus, Music, Pause, Play, Plus,
  Search, SkipBack, SkipForward, Trash2, Volume2,
} from "lucide-react";
import { toast } from "sonner";
import {
  onSyncEvent, sendSyncEvent, sendSyncEventAsync, startAdminSync, syncDeviceId,
} from "@/lib/admin-sync";
import { isPhoneLike } from "@/lib/device";
import { searchYoutubeVideos } from "@/lib/youtube.functions";
import {
  DEFAULT_PLAYLISTS, addTrackToPlaylist, createPlaylist, ensurePlaylists, removeFromQueue,
  removeTrackFromPlaylist, upcomingQueue,
  type GymPlaylist, type MusicState, type MusicTrack,
} from "@/lib/gym-music";

export type { MusicTrack };

// Música da academia compartilhada.
//
// A música toca no computador da recepção, dentro do próprio ALT (player do
// YouTube embutido). Qualquer professor logado e o administrador controlam
// pelo celular: quem clicar muda, na hora, para todo mundo. Ao abrir, cada
// aparelho já mostra a música que está tocando na academia.
//
// Por que não controlar a aba do YouTube Music direto? O navegador não deixa
// um site ler nem comandar a aba de outro site, e o YouTube Music não tem
// controle remoto oficial. Tocando dentro do ALT, o controle é de verdade.
// A aba do YouTube Music continua disponível como alternativa.
//
// As playlists são uma só, compartilhadas: ficam guardadas no computador da
// recepção e qualquer professor e o administrador incluem e excluem músicas
// pelo celular ou na recepção — quem mexer vale para todo mundo.
//
// Uma vez só, na recepção, alguém toca em "Ligar a música neste computador"
// (o Chrome só deixa tocar som depois de um clique naquele computador).
// Depois disso, tudo é pelo celular. Durante a mensagem falada, a música
// abaixa um pouquinho e volta, igual ao combinado.


type MusicCommand =
  | { action: "play" | "pause" | "next" | "prev"; by: string }
  | { action: "volume"; volume: number; by: string }
  | { action: "play-track"; track: MusicTrack; by: string }
  | { action: "queue-track"; track: MusicTrack; by: string }
  | { action: "play-list"; tracks: MusicTrack[]; by: string }
  | { action: "play-playlist"; playlistId: string; tracks?: MusicTrack[]; by: string }
  | { action: "add-to-playlist"; playlistId: string; playlistName: string; track: MusicTrack; by: string }
  | { action: "remove-from-playlist"; playlistId: string; trackId: string; by: string }
  | { action: "create-playlist"; playlistId: string; name: string; by: string }
  | { action: "remove-from-queue"; queueIndex: number; by: string };

const STATE_KEY = "alt-gym-music-v1";
const MUSIC_LOCK_KEY = "alt-music-lock";
const SPEAKER_MANUAL_KEY = "alt-speaker-manual";

const EMPTY_STATE: MusicState = ensurePlaylists({
  enabled: false, queue: [], index: 0, playing: false, volume: 70, updatedBy: "", at: 0,
  playlists: [], activePlaylistId: "",
});

function loadHostState(): MusicState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as MusicState;
    return ensurePlaylists({ ...EMPTY_STATE, ...parsed, playing: false });
  } catch {
    return EMPTY_STATE;
  }
}

function isStudentScreen() {
  try { return sessionStorage.getItem("alt-monitor-aluno") === "1"; } catch { return false; }
}

/** Este aparelho é o computador da recepção (onde a música toca)? */
async function isReceptionHere(): Promise<boolean> {
  if (typeof window === "undefined" || isPhoneLike() || isStudentScreen()) return false;
  try {
    if (localStorage.getItem(SPEAKER_MANUAL_KEY) === "1") return true;
  } catch { /* segue para a sonda do agente */ }
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 1500);
    const response = await fetch("http://127.0.0.1:3001/status", {
      cache: "no-store", signal: controller.signal,
    });
    window.clearTimeout(timeout);
    return response.ok;
  } catch {
    return false;
  }
}

function claimMusicLock(): boolean {
  try {
    const now = Date.now();
    const raw = localStorage.getItem(MUSIC_LOCK_KEY);
    const lock = raw ? (JSON.parse(raw) as { id?: string; at?: number }) : null;
    if (lock?.id && lock.id !== syncDeviceId() && now - (lock.at ?? 0) < 15_000) return false;
    localStorage.setItem(MUSIC_LOCK_KEY, JSON.stringify({ id: syncDeviceId(), at: now }));
    return true;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Recepção: o player que toca de verdade. Montado uma vez no sistema
// completo; fica quietinho no canto e obedece aos comandos de qualquer
// aparelho da equipe.
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<any> | null = null;
function loadYtApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        previous?.();
        resolve(window.YT);
      };
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(script);
    });
  }
  return ytApiPromise;
}

export function GymMusicHost() {
  const [isHost, setIsHost] = useState(false);
  const [state, setState] = useState<MusicState>(EMPTY_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const playerRef = useRef<any>(null);
  const playerReadyRef = useRef(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const duckedRef = useRef(false);

  const broadcastState = useCallback((next: MusicState) => {
    sendSyncEvent("music-state", { state: next });
    // Na própria recepção o controle fica no mesmo navegador do player:
    // avisa direto, sem depender do canal (que ignora o próprio aparelho).
    window.dispatchEvent(new CustomEvent("alt-music-state", { detail: next }));
  }, []);

  const applyState = useCallback(
    (next: MusicState, broadcast = true) => {
      const stamped = { ...next, at: Date.now() };
      setState(stamped);
      stateRef.current = stamped;
      try { localStorage.setItem(STATE_KEY, JSON.stringify(stamped)); } catch { /* ignore */ }
      if (broadcast) broadcastState(stamped);
      const player = playerRef.current;
      if (player && playerReadyRef.current) {
        try { player.setVolume(duckedRef.current ? Math.round(stamped.volume * 0.25) : stamped.volume); } catch { /* ignore */ }
      }
    },
    [broadcastState],
  );

  const playAt = useCallback(
    (queue: MusicTrack[], index: number, by: string, extra?: Partial<MusicState>) => {
      const track = queue[index];
      if (!track) return;
      applyState({
        ...stateRef.current, ...extra, enabled: true, queue, index, playing: true, updatedBy: by,
      });
      const player = playerRef.current;
      if (player && playerReadyRef.current) {
        try { player.loadVideoById(track.id); } catch { /* ignore */ }
      }
    },
    [applyState],
  );

  const handleCommand = useCallback(
    (cmd: MusicCommand) => {
      const current = stateRef.current;
      const player = playerRef.current;
      const ready = player && playerReadyRef.current;
      switch (cmd.action) {
        case "play": {
          const track = current.queue[current.index];
          if (!track) return;
          applyState({ ...current, enabled: true, playing: true, updatedBy: cmd.by });
          if (ready) {
            try {
              const loaded = player.getVideoData?.()?.video_id;
              if (loaded === track.id) player.playVideo();
              else player.loadVideoById(track.id);
            } catch { /* ignore */ }
          }
          break;
        }
        case "pause":
          applyState({ ...current, playing: false, updatedBy: cmd.by });
          if (ready) { try { player.pauseVideo(); } catch { /* ignore */ } }
          break;
        case "next": {
          const next = current.index + 1;
          if (next < current.queue.length) playAt(current.queue, next, cmd.by);
          break;
        }
        case "prev": {
          const prev = current.index - 1;
          if (prev >= 0) playAt(current.queue, prev, cmd.by);
          break;
        }
        case "volume":
          applyState({ ...current, volume: Math.min(100, Math.max(0, cmd.volume)), updatedBy: cmd.by });
          break;
        case "play-track": {
          const queue = [
            ...current.queue.slice(0, current.index + 1),
            cmd.track,
            ...current.queue.slice(current.index + 1),
          ];
          playAt(queue, current.index + 1, cmd.by);
          break;
        }
        case "queue-track": {
          const queue = [...current.queue, cmd.track];
          if (!current.queue.length) playAt(queue, 0, cmd.by);
          else applyState({ ...current, queue, updatedBy: cmd.by });
          break;
        }
        case "play-list":
          if (cmd.tracks.length) playAt(cmd.tracks, 0, cmd.by, { activePlaylistId: "" });
          break;
        case "play-playlist": {
          const playlist = current.playlists.find((p) => p.id === cmd.playlistId);
          if (!playlist) return;
          // Primeira vez: a busca enche a playlist e ela fica guardada.
          const tracks = playlist.tracks.length ? playlist.tracks : (cmd.tracks ?? []);
          if (!tracks.length) return;
          const playlists = playlist.tracks.length
            ? current.playlists
            : current.playlists.map((p) =>
                p.id === playlist.id ? { ...p, tracks, updatedBy: cmd.by } : p,
              );
          playAt(tracks, 0, cmd.by, { playlists, activePlaylistId: playlist.id });
          break;
        }
        case "add-to-playlist":
          // Qualquer professor e o administrador incluem; vale para todos.
          applyState({
            ...current,
            playlists: addTrackToPlaylist(
              current.playlists, cmd.playlistId, cmd.track, cmd.by, cmd.playlistName,
            ),
            updatedBy: cmd.by,
          });
          break;
        case "remove-from-playlist": {
          // Exclui da playlist e, se ela está tocando, das próximas da fila.
          // A música que está tocando agora não é cortada.
          let next = {
            ...current,
            playlists: removeTrackFromPlaylist(
              current.playlists, cmd.playlistId, cmd.trackId, cmd.by,
            ),
            updatedBy: cmd.by,
          };
          if (current.activePlaylistId === cmd.playlistId) {
            const upcoming = upcomingQueue(next)
              .filter(({ track }) => track.id === cmd.trackId)
              .map(({ queueIndex }) => queueIndex)
              .sort((a, b) => b - a);
            for (const queueIndex of upcoming) next = removeFromQueue(next, queueIndex);
          }
          applyState(next);
          break;
        }
        case "create-playlist":
          applyState({
            ...current,
            playlists: createPlaylist(
              current.playlists, { id: cmd.playlistId, name: cmd.name }, cmd.by,
            ),
            updatedBy: cmd.by,
          });
          break;
        case "remove-from-queue": {
          const next = removeFromQueue(current, cmd.queueIndex);
          if (cmd.queueIndex === current.index && next.queue.length) {
            playAt(next.queue, next.index, cmd.by, { queue: next.queue });
          } else {
            applyState({ ...next, updatedBy: cmd.by });
          }
          break;
        }
      }
    },
    [applyState, playAt],
  );
  const handleCommandRef = useRef(handleCommand);
  handleCommandRef.current = handleCommand;

  // Descobre se este aparelho é a recepção e assume como player único.
  useEffect(() => {
    let cancelled = false;
    const evaluate = async () => {
      const reception = await isReceptionHere();
      if (cancelled) return;
      const mine = reception && claimMusicLock();
      setIsHost((was) => {
        if (mine && !was) {
          const saved = loadHostState();
          setState(saved);
          stateRef.current = saved;
        }
        return mine;
      });
    };
    void evaluate();
    const timer = window.setInterval(() => void evaluate(), 10_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  // Canal entre aparelhos: comandos de qualquer professor/administrador e
  // pedido de "o que está tocando?" de quem acabou de abrir.
  useEffect(() => {
    if (!isHost) return;
    startAdminSync();
    const offCommand = onSyncEvent("music-command", (payload) => {
      const cmd = payload["command"] as MusicCommand | undefined;
      if (cmd) handleCommandRef.current(cmd);
    });
    const offRequest = onSyncEvent("music-state-request", () => {
      broadcastState(stateRef.current);
    });
    const heartbeat = window.setInterval(() => broadcastState(stateRef.current), 8_000);
    broadcastState(stateRef.current);
    return () => { offCommand(); offRequest(); window.clearInterval(heartbeat); };
  }, [isHost, broadcastState]);

  // Comando vindo da própria recepção (controle na tela de Check-ins).
  useEffect(() => {
    if (!isHost) return;
    const onLocal = (event: Event) => {
      const cmd = (event as CustomEvent<MusicCommand>).detail;
      if (cmd) handleCommandRef.current(cmd);
    };
    window.addEventListener("alt-music-command", onLocal);
    return () => window.removeEventListener("alt-music-command", onLocal);
  }, [isHost]);

  // Música abaixa um pouquinho durante a mensagem falada e volta depois.
  useEffect(() => {
    if (!isHost) return;
    const onDuck = (event: Event) => {
      const mode = (event as CustomEvent<string>).detail;
      duckedRef.current = mode === "abaixar";
      const player = playerRef.current;
      if (player && playerReadyRef.current) {
        try {
          player.setVolume(
            duckedRef.current ? Math.round(stateRef.current.volume * 0.25) : stateRef.current.volume,
          );
        } catch { /* ignore */ }
      }
    };
    window.addEventListener("alt-duck-music", onDuck);
    return () => window.removeEventListener("alt-duck-music", onDuck);
  }, [isHost]);

  // Player do YouTube embutido (só na recepção, só depois de ligado).
  useEffect(() => {
    if (!isHost || !state.enabled || playerRef.current || !hostRef.current) return;
    let cancelled = false;
    void loadYtApi().then((YT) => {
      if (cancelled || !hostRef.current || playerRef.current) return;
      const current = stateRef.current;
      const track = current.queue[current.index];
      playerRef.current = new YT.Player(hostRef.current, {
        width: "160",
        height: "90",
        videoId: track?.id ?? "",
        playerVars: { autoplay: 0, controls: 0, rel: 0, playsinline: 1 },
        events: {
          onReady: (event: any) => {
            playerReadyRef.current = true;
            try { event.target.setVolume(stateRef.current.volume); } catch { /* ignore */ }
            if (stateRef.current.playing && stateRef.current.queue[stateRef.current.index]) {
              try { event.target.loadVideoById(stateRef.current.queue[stateRef.current.index].id); } catch { /* ignore */ }
            }
          },
          onStateChange: (event: any) => {
            const s = stateRef.current;
            if (event.data === 0) {
              // Terminou: avança sozinho para a próxima da fila.
              if (s.index + 1 < s.queue.length) playAt(s.queue, s.index + 1, s.updatedBy);
              else applyState({ ...s, playing: false });
            } else if (event.data === 1 && !s.playing) {
              applyState({ ...s, playing: true });
            } else if (event.data === 2 && s.playing) {
              applyState({ ...s, playing: false });
            }
          },
        },
      });
    });
    return () => { cancelled = true; };
  }, [isHost, state.enabled, applyState, playAt]);

  if (!isHost || !state.enabled) return null;
  const track = state.queue[state.index];

  return (
    <div className="fixed bottom-3 right-3 z-40 flex items-center gap-2 rounded-xl border border-white/15 bg-black/90 p-2 text-white shadow-xl">
      <div ref={hostRef} className="h-[54px] w-24 overflow-hidden rounded-md [&_iframe]:h-full [&_iframe]:w-full" />
      <div className="min-w-0 max-w-[180px]">
        <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-[#facc15]">
          <Music size={12} /> Música da academia
        </p>
        <p className="truncate text-xs font-bold">{track?.title ?? "Nada tocando"}</p>
        <p className="truncate text-[11px] text-zinc-400">
          {state.playing ? "Tocando" : "Pausada"}
          {state.updatedBy ? ` · ${state.updatedBy}` : ""}
        </p>
      </div>
      <button
        aria-label={state.playing ? "Pausar música" : "Tocar música"}
        onClick={() => handleCommand({ action: state.playing ? "pause" : "play", by: "Recepção" })}
        className="rounded-lg bg-[#facc15] p-2 text-black"
      >
        {state.playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <button
        aria-label="Próxima música"
        onClick={() => handleCommand({ action: "next", by: "Recepção" })}
        className="rounded-lg border border-white/20 p-2"
      >
        <SkipForward size={16} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controle remoto: app do professor, celular do administrador e tela de
// Check-ins. Quem clicar muda a música da academia, na hora.
// ---------------------------------------------------------------------------

// As playlists que já existiam como atalhos viraram playlists de verdade
// (ver DEFAULT_PLAYLISTS em @/lib/gym-music).

export function GymMusicRemote({ byName }: { byName: string }) {
  const search = useServerFn(searchYoutubeVideos);
  const [state, setState] = useState<MusicState | null>(null);
  const [lastSeenAt, setLastSeenAt] = useState(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MusicTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [isReception, setIsReception] = useState(false);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(DEFAULT_PLAYLISTS[0].id);
  const [expandedPlaylistId, setExpandedPlaylistId] = useState("");
  const [newPlaylistName, setNewPlaylistName] = useState("");

  useEffect(() => {
    startAdminSync();
    const off = onSyncEvent("music-state", (payload) => {
      const next = payload["state"] as MusicState | undefined;
      if (next) {
        setState(ensurePlaylists(next));
        setLastSeenAt(Date.now());
      }
    });
    // Na recepção, o player avisa direto neste navegador.
    const onLocalState = (event: Event) => {
      const next = (event as CustomEvent<MusicState>).detail;
      if (next) {
        setState(ensurePlaylists(next));
        setLastSeenAt(Date.now());
      }
    };
    window.addEventListener("alt-music-state", onLocalState);
    void sendSyncEventAsync("music-state-request", {});
    void isReceptionHere().then(setIsReception);
    const timer = window.setInterval(() => {
      void sendSyncEventAsync("music-state-request", {});
    }, 20_000);
    return () => {
      off();
      window.removeEventListener("alt-music-state", onLocalState);
      window.clearInterval(timer);
    };
  }, []);

  const receptionOnline = Date.now() - lastSeenAt < 30_000;
  const track = state?.queue[state.index];
  const playlists: GymPlaylist[] = state?.playlists?.length ? state.playlists : DEFAULT_PLAYLISTS;
  const selectedPlaylist =
    playlists.find((pl) => pl.id === selectedPlaylistId) ?? playlists[0];
  const upcoming = state ? upcomingQueue(state) : [];

  // Mostra a mudança na hora neste aparelho; o computador da academia
  // confirma em seguida e vale para todo mundo.
  const patchLocal = (fn: (current: MusicState) => MusicState) => {
    setState((current) => (current ? fn(ensurePlaylists(current)) : current));
  };

  const send = async (command: MusicCommand) => {
    // Na própria recepção o comando vale aqui mesmo; nos outros aparelhos
    // vai pelo canal e a recepção executa, confirmando no estado.
    window.dispatchEvent(new CustomEvent("alt-music-command", { detail: command }));
    const sent = await sendSyncEventAsync("music-command", { command });
    if (!sent && !isReception) {
      toast.error("Sem conexão com a recepção agora. Confira a internet e tente de novo.");
    }
  };

  const runSearch = async (term: string, playAll = false) => {
    const q = term.trim();
    if (q.length < 2 || searching) return;
    setSearching(true);
    try {
      const found = (await search({ data: { query: q, raw: true } })) as MusicTrack[];
      if (playAll) {
        if (found.length) {
          await send({ action: "play-list", tracks: found, by: byName });
          toast.success("Tocando na academia. Quem quiser, troca pelo celular.");
        } else toast.error("Não achei músicas para tocar agora.");
      } else {
        setResults(found);
        if (!found.length) toast.error("Não achei essa música. Tente outro nome.");
      }
    } catch {
      toast.error("Não foi possível buscar música agora.");
    } finally {
      setSearching(false);
    }
  };

  const enableHere = async () => {
    // Clique na recepção: libera o som neste computador (exigência do
    // Chrome) e já começa a tocar a fila salva ou uma playlist de treino.
    await send({ action: "play", by: byName });
    if (!state?.queue.length) {
      const first = playlists[0];
      if (first?.tracks.length) {
        await send({ action: "play-playlist", playlistId: first.id, by: byName });
      } else if (first?.searchTerm) {
        await runSearch(first.searchTerm, true);
      }
    }
    toast.success("Música ligada neste computador. Agora qualquer professor troca pelo celular.");
  };

  const playPlaylist = async (playlist: GymPlaylist) => {
    setSelectedPlaylistId(playlist.id);
    if (playlist.tracks.length) {
      await send({ action: "play-playlist", playlistId: playlist.id, by: byName });
      toast.success(`Tocando a playlist ${playlist.name} na academia.`);
      return;
    }
    if (!playlist.searchTerm) {
      toast.error("Essa playlist ainda está sem músicas. Busque abaixo e toque em Adicionar.");
      return;
    }
    // Primeira vez: busca, toca e já guarda as músicas na playlist.
    setSearching(true);
    try {
      const found = (await search({
        data: { query: playlist.searchTerm, raw: true },
      })) as MusicTrack[];
      if (!found.length) {
        toast.error("Não achei músicas para essa playlist agora.");
        return;
      }
      patchLocal((current) => ({
        ...current,
        queue: found,
        index: 0,
        playing: true,
        activePlaylistId: playlist.id,
        playlists: current.playlists.map((pl) =>
          pl.id === playlist.id ? { ...pl, tracks: found, updatedBy: byName } : pl,
        ),
      }));
      await send({
        action: "play-playlist", playlistId: playlist.id, tracks: found, by: byName,
      });
      toast.success(`Tocando a playlist ${playlist.name}. As músicas ficaram guardadas nela.`);
    } catch {
      toast.error("Não foi possível buscar música agora.");
    } finally {
      setSearching(false);
    }
  };

  const addToPlaylist = async (playlist: GymPlaylist, music: MusicTrack) => {
    if (playlist.tracks.some((t) => t.id === music.id)) {
      toast.error(`Essa música já está na playlist ${playlist.name}.`);
      return;
    }
    patchLocal((current) => ({
      ...current,
      playlists: addTrackToPlaylist(current.playlists, playlist.id, music, byName, playlist.name),
    }));
    await send({
      action: "add-to-playlist",
      playlistId: playlist.id,
      playlistName: playlist.name,
      track: music,
      by: byName,
    });
    toast.success(`Adicionada na playlist ${playlist.name}. Vale para todo mundo.`);
  };

  const removeFromPlaylist = async (playlist: GymPlaylist, music: MusicTrack) => {
    patchLocal((current) => ({
      ...current,
      playlists: removeTrackFromPlaylist(current.playlists, playlist.id, music.id, byName),
    }));
    await send({
      action: "remove-from-playlist", playlistId: playlist.id, trackId: music.id, by: byName,
    });
    toast.success(`Excluída da playlist ${playlist.name}. Vale para todo mundo.`);
  };

  const createNewPlaylist = async () => {
    const name = newPlaylistName.trim();
    if (name.length < 2) return;
    if (playlists.some((pl) => pl.name.toLowerCase() === name.toLowerCase())) {
      toast.error("Já existe uma playlist com esse nome.");
      return;
    }
    const playlistId = `pl-${Date.now()}`;
    patchLocal((current) => ({
      ...current,
      playlists: createPlaylist(current.playlists, { id: playlistId, name }, byName),
    }));
    setNewPlaylistName("");
    setSelectedPlaylistId(playlistId);
    setExpandedPlaylistId(playlistId);
    await send({ action: "create-playlist", playlistId, name, by: byName });
    toast.success(`Playlist ${name} criada. Busque uma música e toque em Adicionar.`);
  };

  return (
    <div className="space-y-3 rounded-xl border border-white/15 bg-black p-3 text-white">
      <div className="flex items-start gap-3">
        {track?.thumb ? (
          <img src={track.thumb} alt="" className="h-14 w-20 rounded-md object-cover" />
        ) : (
          <span className="flex h-14 w-20 items-center justify-center rounded-md bg-white/10">
            <Music className="text-[#facc15]" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#facc15]">
            Música da academia
          </p>
          <p className="font-extrabold leading-snug">{track?.title ?? "Nada tocando ainda"}</p>
          <p className="truncate text-xs text-zinc-400">
            {track
              ? `${state?.playing ? "Tocando" : "Pausada"}${track.channel ? ` · ${track.channel}` : ""}${state?.updatedBy ? ` · última troca: ${state.updatedBy}` : ""}`
              : receptionOnline
                ? "Recepção conectada. Busque uma música abaixo para tocar."
                : "A recepção ainda não ligou a música no ALT."}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={() => void send({ action: "prev", by: byName })}
          className="flex items-center justify-center gap-1 rounded-lg border border-white/20 p-3 font-bold"
        >
          <SkipBack size={18} /> Anterior
        </button>
        <button
          onClick={() => void send({ action: state?.playing ? "pause" : "play", by: byName })}
          className="flex items-center justify-center gap-1 rounded-lg bg-[#facc15] p-3 font-black text-black"
        >
          {state?.playing ? <Pause size={20} /> : <Play size={20} />}
          {state?.playing ? "Pausar" : "Tocar"}
        </button>
        <button
          onClick={() => void send({ action: "next", by: byName })}
          className="flex items-center justify-center gap-1 rounded-lg border border-white/20 p-3 font-bold"
        >
          Próxima <SkipForward size={18} />
        </button>
      </div>

      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1 text-sm font-bold text-zinc-200">
          <Volume2 size={18} className="text-[#facc15]" /> Volume
        </span>
        <button
          aria-label="Diminuir volume"
          onClick={() => void send({ action: "volume", volume: Math.max(0, (state?.volume ?? 70) - 10), by: byName })}
          className="rounded-lg border border-white/20 p-2.5"
        >
          <Minus size={18} />
        </button>
        <input
          aria-label="Volume da música"
          type="range"
          min={0}
          max={100}
          value={state?.volume ?? 70}
          onChange={(e) => void send({ action: "volume", volume: Number(e.target.value), by: byName })}
          className="min-w-0 flex-1 accent-[#facc15]"
        />
        <button
          aria-label="Aumentar volume"
          onClick={() => void send({ action: "volume", volume: Math.min(100, (state?.volume ?? 70) + 10), by: byName })}
          className="rounded-lg border border-white/20 p-2.5"
        >
          <Plus size={18} />
        </button>
        <span className="w-11 text-right text-sm font-black text-[#facc15]">{state?.volume ?? 70}%</span>
      </div>

      {isReception && !state?.enabled && (
        <button
          onClick={() => void enableHere()}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-3 font-black text-black"
        >
          <Play size={18} /> Ligar a música neste computador
        </button>
      )}
      {!isReception && !receptionOnline && (
        <p className="text-xs text-amber-300">
          Para o controle pelo celular funcionar, na recepção é só abrir Check-ins e tocar uma vez em
          "Ligar a música neste computador". Depois, qualquer professor e o administrador trocam a
          música daqui — quem clicar muda.
        </p>
      )}

      <div className="space-y-2 rounded-lg border border-white/15 p-2">
        <p className="flex items-center gap-1 text-sm font-black text-[#facc15]">
          <ListMusic size={16} /> Playlists da academia
        </p>
        <p className="text-xs leading-relaxed text-zinc-300">
          É a mesma playlist para todo mundo: qualquer professor e o administrador incluem e
          excluem músicas, pelo celular ou na recepção — quem mexer vale para todos. A música
          toca no computador da academia.
        </p>
        <ul className="space-y-1">
          {playlists.map((playlist) => {
            const expanded = expandedPlaylistId === playlist.id;
            const selected = selectedPlaylist?.id === playlist.id;
            const active = state?.activePlaylistId === playlist.id;
            return (
              <li
                key={playlist.id}
                className={`rounded-lg p-2 ${selected ? "bg-white/10 ring-1 ring-[#facc15]/60" : "bg-white/5"}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-black">{playlist.name}</span>
                    <span className="block text-xs text-zinc-400">
                      {playlist.tracks.length
                        ? `${playlist.tracks.length} música(s) guardada(s)`
                        : "Ainda sem músicas guardadas — toque em Tocar ou adicione abaixo"}
                      {active ? " · tocando esta playlist" : ""}
                      {playlist.updatedBy ? ` · última mexida: ${playlist.updatedBy}` : ""}
                    </span>
                  </span>
                  <button
                    onClick={() => void playPlaylist(playlist)}
                    disabled={searching}
                    className="flex items-center gap-1 rounded-lg bg-[#facc15] px-3 py-2 text-sm font-black text-black disabled:opacity-50"
                  >
                    <Play size={16} /> Tocar
                  </button>
                  <button
                    onClick={() => {
                      setSelectedPlaylistId(playlist.id);
                      setExpandedPlaylistId(expanded ? "" : playlist.id);
                    }}
                    className="flex items-center gap-1 rounded-lg border border-white/20 px-3 py-2 text-sm font-bold"
                  >
                    {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    {expanded ? "Fechar" : "Ver músicas"}
                  </button>
                </div>
                {expanded && (
                  <div className="mt-2 space-y-1">
                    {playlist.tracks.length === 0 && (
                      <p className="text-xs text-zinc-400">
                        Nenhuma música aqui ainda. Busque uma música abaixo e toque em
                        "Adicionar nesta playlist".
                      </p>
                    )}
                    {playlist.tracks.map((music, i) => (
                      <div key={music.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-black/40 p-2">
                        <span className="text-xs font-black text-[#facc15]">{i + 1}</span>
                        <img src={music.thumb} alt="" className="h-8 w-12 rounded object-cover" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold">{music.title}</span>
                          <span className="block truncate text-xs text-zinc-400">{music.channel}</span>
                        </span>
                        <button
                          aria-label={`Tocar agora: ${music.title}`}
                          onClick={() => void send({ action: "play-track", track: music, by: byName })}
                          className="flex items-center gap-1 rounded-lg bg-[#facc15] px-2 py-1.5 text-xs font-black text-black"
                        >
                          <Play size={14} /> Tocar agora
                        </button>
                        <button
                          aria-label={`Excluir da playlist ${playlist.name}: ${music.title}`}
                          onClick={() => void removeFromPlaylist(playlist, music)}
                          className="flex items-center gap-1 rounded-lg border border-red-400/50 px-2 py-1.5 text-xs font-bold text-red-300"
                        >
                          <Trash2 size={14} /> Excluir
                        </button>
                      </div>
                    ))}
                    {track && !playlist.tracks.some((t) => t.id === track.id) && (
                      <button
                        onClick={() => void addToPlaylist(playlist, track)}
                        className="flex w-full items-center justify-center gap-1 rounded-lg border border-white/20 p-2 text-xs font-bold"
                      >
                        <ListPlus size={14} className="text-[#facc15]" />
                        Adicionar a música que está tocando nesta playlist
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex gap-2">
          <input
            value={newPlaylistName}
            onChange={(e) => setNewPlaylistName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void createNewPlaylist(); }}
            placeholder="Nome da playlist nova (ex.: Muay Thai)"
            className="min-w-0 flex-1 rounded-lg border border-white/15 bg-transparent p-2.5 text-sm outline-none"
          />
          <button
            onClick={() => void createNewPlaylist()}
            className="flex items-center gap-1 rounded-lg border border-white/20 px-3 text-sm font-bold"
          >
            <Plus size={16} /> Criar playlist
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-black text-[#facc15]">Buscar música</p>
        <p className="text-xs text-zinc-400">
          Achou a música? Toque em "Adicionar nesta playlist" para guardar na playlist{" "}
          <strong className="text-zinc-200">{selectedPlaylist?.name}</strong> (a marcada em
          amarelo acima), ou em "Tocar agora" / "Colocar na fila".
        </p>
        <div className="flex gap-2">
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-white/15 px-3">
            <Search size={16} className="text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void runSearch(query); }}
              placeholder="Digite o nome da música e busque"
              className="w-full bg-transparent p-3 text-sm outline-none"
            />
          </label>
          <button
            onClick={() => void runSearch(query)}
            disabled={searching}
            className="rounded-lg border border-white/20 px-3 font-bold disabled:opacity-50"
          >
            {searching ? <Loader2 className="animate-spin" size={16} /> : "Buscar"}
          </button>
        </div>
      </div>

      {results.length > 0 && (
        <ul className="space-y-1">
          {results.map((result) => (
            <li key={result.id} className="rounded-lg bg-white/5 p-2">
              <div className="flex items-center gap-2">
                <img src={result.thumb} alt="" className="h-9 w-14 rounded object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{result.title}</span>
                  <span className="block truncate text-xs text-zinc-400">{result.channel}</span>
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  aria-label={`Tocar agora: ${result.title}`}
                  onClick={() => void send({ action: "play-track", track: result, by: byName })}
                  className="flex items-center gap-1 rounded-lg bg-[#facc15] px-2 py-1.5 text-xs font-black text-black"
                >
                  <Play size={14} /> Tocar agora
                </button>
                <button
                  aria-label={`Colocar na fila: ${result.title}`}
                  onClick={() => {
                    void send({ action: "queue-track", track: result, by: byName });
                    toast.success("Colocada na fila da academia.");
                  }}
                  className="flex items-center gap-1 rounded-lg border border-white/20 px-2 py-1.5 text-xs font-bold"
                >
                  <Plus size={14} /> Colocar na fila
                </button>
                {selectedPlaylist && (
                  <button
                    aria-label={`Adicionar na playlist ${selectedPlaylist.name}: ${result.title}`}
                    onClick={() => void addToPlaylist(selectedPlaylist, result)}
                    className="flex items-center gap-1 rounded-lg border border-[#facc15]/60 px-2 py-1.5 text-xs font-bold text-[#facc15]"
                  >
                    <ListPlus size={14} /> Adicionar nesta playlist
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-1 rounded-lg border border-white/15 p-2">
        <p className="text-sm font-black text-[#facc15]">Fila — o que vai tocar em seguida</p>
        {track ? (
          <p className="truncate text-xs text-zinc-300">
            Agora: <strong>{track.title}</strong>
            {state ? ` · ${state.index + 1} de ${state.queue.length}` : ""}
          </p>
        ) : (
          <p className="text-xs text-zinc-400">Nada tocando ainda. Toque numa playlist acima.</p>
        )}
        {upcoming.length === 0 && track && (
          <p className="text-xs text-zinc-400">
            Nenhuma música depois desta. Coloque uma na fila ou toque numa playlist.
          </p>
        )}
        <ul className="space-y-1">
          {upcoming.slice(0, 12).map(({ track: next, queueIndex }, i) => (
            <li key={`${next.id}-${queueIndex}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/5 p-2">
              <span className="text-xs font-black text-[#facc15]">{i + 1}ª</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{next.title}</span>
                <span className="block truncate text-xs text-zinc-400">{next.channel}</span>
              </span>
              <button
                aria-label={`Excluir da fila: ${next.title}`}
                onClick={() => {
                  patchLocal((current) => removeFromQueue(current, queueIndex));
                  void send({ action: "remove-from-queue", queueIndex, by: byName });
                  toast.success("Excluída da fila.");
                }}
                className="flex items-center gap-1 rounded-lg border border-red-400/50 px-2 py-1.5 text-xs font-bold text-red-300"
              >
                <Trash2 size={14} /> Excluir da fila
              </button>
            </li>
          ))}
        </ul>
        {upcoming.length > 12 && (
          <p className="text-xs text-zinc-400">E mais {upcoming.length - 12} música(s) depois dessas.</p>
        )}
      </div>

      <button
        onClick={() => window.open("https://music.youtube.com", "alt-youtube-music")}
        className="text-xs font-bold text-zinc-400 underline"
      >
        Abrir o YouTube Music na aba de sempre
      </button>
    </div>
  );
}

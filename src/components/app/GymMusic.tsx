import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft, ChevronRight, ListPlus, Loader2, Maximize2, Minus, Music, Pause,
  Pencil, Play, Plus, Search, Shuffle, SkipBack, SkipForward, Smartphone, Trash2, Volume2, X,
} from "lucide-react";
import { toast } from "sonner";
import {
  onSyncEvent, sendSyncEvent, sendSyncEventAsync, startAdminSync, syncDeviceId,
} from "@/lib/admin-sync";
import { isPhoneLike } from "@/lib/device";
import { canClaimSpeakerLock, isAutomaticSpeakerDevice, type SpeakerLock } from "@/lib/gym-speaker-lock";
import { supabase } from "@/lib/supabase-app";
import { searchYoutubeVideos } from "@/lib/youtube.functions";
import {
  DEFAULT_PLAYLISTS, PLAYLIST_LOG_TITLE, SEED_EXTRA_BATCH, SEED_EXTRA_TRACKS,
  SEED_EXTRA2_BATCH, SEED_EXTRA2_TRACKS, seedPlaylistsToRecord,
  addTrackToPlaylist, applyPlaylistOp, clampSeekTime,
  createPlaylist, deletePlaylist, ensurePlaylists, formatTrackTime,
  newPlaylistOpId, parsePlaylistOp, playerVolumeFor,
  playlistOpBody, playlistOpReflected, reconstructPlaylists, rememberMusicCommand, removeFromQueue,
  removeTrackFromPlaylist, renamePlaylist, setQueueShuffle, shuffleTracks, upcomingQueue,
  type GymPlaylist, type MusicState, type MusicTrack, type PlaylistOp,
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
// As playlists são uma só, compartilhadas: qualquer professor e o
// administrador incluem e excluem músicas pelo celular ou na recepção —
// quem mexer vale para todo mundo. Montar playlist não depende da recepção
// conectada: a alteração fica guardada no banco do ALT na hora (registro
// interno da equipe) e a recepção aplica quando abrir. Tocar NA ACADEMIA
// precisa da recepção ligada; tocar NO CELULAR de quem está controlando
// funciona daqui mesmo, sem recepção e sem sair no alto-falante de lá.
//
// Uma vez só, na recepção, alguém toca em "Ligar a música neste computador"
// (o Chrome só deixa tocar som depois de um clique naquele computador).
// Depois disso, tudo é pelo celular. Durante a mensagem falada, a música
// abaixa um pouquinho e volta, igual ao combinado.


type MusicCommandBody =
  | { action: "play" | "pause" | "next" | "prev" | "stop"; by: string }
  | { action: "volume"; volume: number; by: string }
  | { action: "set-shuffle"; shuffle: boolean; by: string }
  | { action: "play-track"; track: MusicTrack; by: string }
  | { action: "queue-track"; track: MusicTrack; by: string }
  | { action: "play-list"; tracks: MusicTrack[]; shuffle?: boolean; by: string }
  | { action: "play-playlist"; playlistId: string; tracks?: MusicTrack[]; queueTracks?: MusicTrack[]; shuffle?: boolean; by: string; opId?: string }
  | { action: "add-to-playlist"; playlistId: string; playlistName: string; track: MusicTrack; by: string; opId?: string }
  | { action: "remove-from-playlist"; playlistId: string; trackId: string; by: string; opId?: string }
  | { action: "create-playlist"; playlistId: string; name: string; by: string; opId?: string }
  | { action: "delete-playlist"; playlistId: string; by: string; opId?: string }
  | { action: "rename-playlist"; playlistId: string; name: string; by: string; opId?: string }
  | { action: "remove-from-queue"; queueIndex: number; by: string };

/** cmdId: o celular reenvia o mesmo comando se a confirmação demorar;
 *  a recepção executa uma vez só (sem pular duas músicas). */
type MusicCommand = MusicCommandBody & { cmdId?: string };

const STATE_KEY = "alt-gym-music-v1";
const MUSIC_LOCK_KEY = "alt-music-lock";
const PLAYLIST_OPS_APPLIED_KEY = "alt-playlist-ops-applied";

const EMPTY_STATE: MusicState = ensurePlaylists({
  enabled: false, queue: [], index: 0, playing: false, shuffle: false, baseQueue: [],
  volume: 40, updatedBy: "", at: 0,
  playlists: [], activePlaylistId: "", playlistsInitialized: false,
});

/** Aplica o volume no player desmutando: setVolume sozinho não desmuta,
 *  e player mutado fazia o 100% da tela sair baixo/mudo na academia. */
function applyPlayerVolume(player: any, displayVolume: number, ducked = false) {
  const real = playerVolumeFor(displayVolume, ducked);
  try { if (real > 0) player.unMute?.(); } catch { /* ignore */ }
  try { player.setVolume(real); } catch { /* ignore */ }
}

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

// ---------------------------------------------------------------------------
// Diário da playlist no banco do ALT (registro interno da equipe).
// ---------------------------------------------------------------------------

/** Lê as alterações guardadas, da mais antiga para a mais nova. */
async function fetchPlaylistOps(): Promise<PlaylistOp[] | null> {
  try {
    const { data, error } = await supabase
      .from("announcements")
      .select("body,created_at")
      .eq("title", PLAYLIST_LOG_TITLE)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) return null;
    return (data ?? [])
      .reverse()
      .map((row) => parsePlaylistOp(row.body))
      .filter((op): op is PlaylistOp => Boolean(op));
  } catch {
    return null;
  }
}

/** Guarda uma alteração no banco. Só diz que deu certo se guardou mesmo. */
async function insertPlaylistOp(op: PlaylistOp): Promise<boolean> {
  try {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from("announcements").insert({
      title: PLAYLIST_LOG_TITLE,
      body: playlistOpBody(op),
      created_by: auth.user?.id ?? null,
    });
    return !error;
  } catch {
    return false;
  }
}

function isStudentScreen() {
  try { return sessionStorage.getItem("alt-monitor-aluno") === "1"; } catch { return false; }
}

/** Este aparelho é o computador da recepção (onde a música toca)?
 *  Igual ao alto-falante das mensagens: abriu o programa num computador,
 *  já é a recepção — sem quadradinho manual e sem depender do agente
 *  local responder. Era isso que fazia o professor não ver a música
 *  tocando nem o volume: sem a marcação antiga, a recepção nunca se
 *  anunciava. Celular nunca é a recepção; tela do aluno também não. */
async function isReceptionHere(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  return isAutomaticSpeakerDevice({
    phoneLike: isPhoneLike(),
    studentScreen: isStudentScreen(),
  });
}

/**
 * Um player só na academia: com várias abas do ALT abertas na recepção,
 * só UMA aba é dona do player. Sem isto, duas abas tocavam ao mesmo
 * tempo e as músicas misturavam. A dona renova a trava a cada poucos
 * segundos; outra aba só assume se a dona fechar (trava vencida) e a
 * antiga para o player dela na hora ao perceber que perdeu a trava.
 */
function claimMusicLock(): boolean {
  try {
    const now = Date.now();
    const raw = localStorage.getItem(MUSIC_LOCK_KEY);
    const lock = raw ? (JSON.parse(raw) as SpeakerLock) : null;
    const visible = document.visibilityState === "visible";
    // Janela visível assume de janela escondida (igual ao alto-falante):
    // a aba atrás segurando o player deixava o professor sem estado.
    if (!canClaimSpeakerLock(lock, syncDeviceId(), now, visible)) return false;
    localStorage.setItem(MUSIC_LOCK_KEY, JSON.stringify({ id: syncDeviceId(), at: now, visible }));
    return true;
  } catch {
    return true;
  }
}

/** Esta aba continua sendo a dona do player da academia? */
function ownsMusicLock(): boolean {
  try {
    const raw = localStorage.getItem(MUSIC_LOCK_KEY);
    const lock = raw ? (JSON.parse(raw) as { id?: string; at?: number }) : null;
    return !lock?.id || lock.id === syncDeviceId();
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
  // Player sempre pequenininho aqui. Maximizar abre a tela inteira de
  // Música (playlists e tudo); fechar ela volta para este pequenininho.
  const openFullMusic = () => {
    try { window.dispatchEvent(new Event("alt-open-music")); } catch { /* ignore */ }
  };
  // Posição real da música para a barra arrastável do player minimizado.
  const [progress, setProgress] = useState({ current: 0, duration: 0 });
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  // Volume enquanto arrasta no minimizado: muda o som na hora e só
  // confirma para todo mundo ao soltar, sem inundar o canal.
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null);
  const scrubTimeRef = useRef<number | null>(null);
  // Alterações do diário da playlist já aplicadas neste computador.
  const appliedOpsRef = useRef<Set<string> | null>(null);
  const syncingPlaylistsRef = useRef(false);
  const seenCommandsRef = useRef<string[]>([]);

  const loadAppliedOps = useCallback((): Set<string> => {
    if (appliedOpsRef.current) return appliedOpsRef.current;
    let ids: string[] = [];
    try {
      const raw = localStorage.getItem(PLAYLIST_OPS_APPLIED_KEY);
      if (raw) ids = JSON.parse(raw) as string[];
    } catch { /* começa vazio: aplicar de novo não duplica */ }
    appliedOpsRef.current = new Set(ids);
    return appliedOpsRef.current;
  }, []);

  const markOpsApplied = useCallback((ids: string[]) => {
    const applied = loadAppliedOps();
    for (const id of ids) applied.add(id);
    try {
      localStorage.setItem(
        PLAYLIST_OPS_APPLIED_KEY,
        JSON.stringify([...applied].slice(-500)),
      );
    } catch { /* ignore */ }
  }, [loadAppliedOps]);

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
        applyPlayerVolume(player, stamped.volume, duckedRef.current);
      }
    },
    [broadcastState],
  );

  const playAt = useCallback(
    (queue: MusicTrack[], index: number, by: string, extra?: Partial<MusicState>) => {
      const track = queue[index];
      if (!track) return;
      applyState({
        ...stateRef.current, ...extra, enabled: true, queue, index, playing: true, blocked: false, updatedBy: by,
      });
      const player = playerRef.current;
      if (player && playerReadyRef.current) {
        // Trocar de música para a anterior na hora, no mesmo player:
        // nada de uma tocar por cima da outra.
        try { player.stopVideo(); } catch { /* ignore */ }
        try { player.loadVideoById(track.id); } catch { /* ignore */ }
      }
    },
    [applyState],
  );

  /** Para e destrói o player desta aba (fechar ou perder a trava). */
  const destroyPlayer = useCallback(() => {
    const player = playerRef.current;
    playerRef.current = null;
    playerReadyRef.current = false;
    if (player) {
      try { player.stopVideo(); } catch { /* ignore */ }
      try { player.destroy(); } catch { /* ignore */ }
    }
  }, []);

  const handleCommand = useCallback(
    (cmd: MusicCommand) => {
      if (rememberMusicCommand(seenCommandsRef.current, cmd.cmdId)) return;
      // Outra aba assumiu o player: esta para o dela e não obedece mais,
      // para nunca tocarem duas músicas ao mesmo tempo na academia.
      if (!ownsMusicLock()) {
        destroyPlayer();
        setIsHost(false);
        return;
      }
      const current = stateRef.current;
      const player = playerRef.current;
      const ready = player && playerReadyRef.current;
      switch (cmd.action) {
        case "play": {
          const track = current.queue[current.index];
          if (!track) {
            // Ligar neste computador mesmo sem fila: confirma para todos
            // que a recepção está conectada e pronta.
            applyState({ ...current, enabled: true, playing: false, updatedBy: cmd.by });
            return;
          }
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
        case "stop":
          // Fechar o player: para a música e some da tela. Ligar de novo
          // em Música ("Ligar a música neste computador") ou tocar uma
          // playlist reabre o mesmo player.
          if (ready) { try { player.stopVideo(); } catch { /* ignore */ } }
          applyState({ ...current, enabled: false, playing: false, updatedBy: cmd.by });
          break;
        case "set-shuffle":
          // Aleatório/sequência dali para frente, sem parar a atual:
          // só as próximas mudam de ordem.
          applyState({ ...setQueueShuffle(current, cmd.shuffle), updatedBy: cmd.by });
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
          // Escolheu outra música em Músicas: a nova vem para o player
          // minimizado e toca uma só (playAt para a anterior na hora,
          // no mesmo player, sem interferir uma na outra).
          const queue = [
            ...current.queue.slice(0, current.index + 1),
            cmd.track,
            ...current.queue.slice(current.index + 1),
          ];
          const base = current.baseQueue?.length ? current.baseQueue : current.queue;
          const baseQueue = [
            ...base.slice(0, current.index + 1),
            cmd.track,
            ...base.slice(current.index + 1),
          ];
          playAt(queue, current.index + 1, cmd.by, { baseQueue });
          break;
        }
        case "queue-track": {
          const queue = [...current.queue, cmd.track];
          const baseQueue = [...(current.baseQueue?.length ? current.baseQueue : current.queue), cmd.track];
          if (!current.queue.length) {
              playAt(queue, 0, cmd.by, { baseQueue, shuffle: false });
          }
          else applyState({ ...current, queue, baseQueue, updatedBy: cmd.by });
          break;
        }
        case "play-list":
          if (cmd.tracks.length) {
            playAt(cmd.tracks, 0, cmd.by, {
              activePlaylistId: "", baseQueue: cmd.tracks, shuffle: Boolean(cmd.shuffle),
            });
          }
          break;
        case "play-playlist": {
          const found = current.playlists.find((p) => p.id === cmd.playlistId);
          // Playlist montada pelo celular que a recepção ainda não tem na
          // lista dela: toca a fila que veio no comando mesmo assim, em
          // vez de ignorar em silêncio e não tocar nada na academia.
          const playlist = found ?? {
            id: cmd.playlistId,
            name: "Playlist",
            tracks: cmd.tracks ?? cmd.queueTracks ?? [],
            updatedBy: cmd.by,
          };
          const basePlaylists = found ? current.playlists : [...current.playlists, playlist];
          if (cmd.opId) markOpsApplied([cmd.opId]);
          // Primeira vez: a busca enche a playlist e ela fica guardada.
          const tracks = playlist.tracks.length ? playlist.tracks : (cmd.tracks ?? []);
          if (!tracks.length) return;
          const playlists = playlist.tracks.length
            ? basePlaylists
            : basePlaylists.map((p) =>
                p.id === playlist.id ? { ...p, tracks, updatedBy: cmd.by } : p,
              );
          // queueTracks é a ordem escolhida (na sequência ou aleatório);
          // a playlist guardada continua na ordem dela.
          const queue = cmd.queueTracks?.length ? cmd.queueTracks : tracks;
          playAt(queue, 0, cmd.by, {
            playlists, activePlaylistId: playlist.id,
            baseQueue: tracks, shuffle: Boolean(cmd.shuffle),
          });
          break;
        }
        case "add-to-playlist":
          if (cmd.opId) markOpsApplied([cmd.opId]);
          // Qualquer professor e o administrador incluem; vale para todos.
          applyState({
            ...current,
            playlists: addTrackToPlaylist(
              current.playlists, cmd.playlistId, cmd.track, cmd.by,
            ),
            updatedBy: cmd.by,
          });
          break;
        case "remove-from-playlist": {
          if (cmd.opId) markOpsApplied([cmd.opId]);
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
          if (cmd.opId) markOpsApplied([cmd.opId]);
          applyState({
            ...current,
            playlists: createPlaylist(
              current.playlists, { id: cmd.playlistId, name: cmd.name }, cmd.by,
            ),
            updatedBy: cmd.by,
          });
          break;
        case "delete-playlist":
          if (cmd.opId) markOpsApplied([cmd.opId]);
          // Exclui a playlist inteira para todo mundo; a música que está
          // tocando não é cortada, só deixa de ser "esta playlist".
          applyState({
            ...current,
            playlists: deletePlaylist(current.playlists, cmd.playlistId),
            playlistsInitialized: true,
            activePlaylistId:
              current.activePlaylistId === cmd.playlistId ? "" : current.activePlaylistId,
            updatedBy: cmd.by,
          });
          break;
        case "rename-playlist":
          if (cmd.opId) markOpsApplied([cmd.opId]);
          applyState({
            ...current,
            playlists: renamePlaylist(current.playlists, cmd.playlistId, cmd.name, cmd.by),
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
    [applyState, playAt, markOpsApplied, destroyPlayer],
  );
  const handleCommandRef = useRef(handleCommand);
  handleCommandRef.current = handleCommand;

  /**
   * Aplica as alterações de playlist guardadas no banco enquanto a recepção
   * estava desligada (ou que não chegaram pelo canal ao vivo), sem perder
   * nem duplicar, e guarda a foto completa confirmando como ficou. Na
   * primeira vez, a foto também publica o que já existia só neste
   * computador. Playlist excluída não volta: a foto sai da lista aplicada.
   */
  const syncPlaylistLog = useCallback(async () => {
    if (syncingPlaylistsRef.current) return;
    syncingPlaylistsRef.current = true;
    try {
      const ops = await fetchPlaylistOps();
      if (!ops) return;
      const applied = loadAppliedOps();
      const unseen = ops.filter((op) => !applied.has(op.id));
      const hasSnapshot = ops.some((op) => op.kind === "snapshot");
      const current = stateRef.current;
      let nextPlaylists = current.playlists;
      let nextInitialized = current.playlistsInitialized ?? true;
      let confirmLocal = false;

      if (hasSnapshot && unseen.length > 0) {
        // Já existe foto guardada e chegou alteração nova: o diário
        // reconstruído é a verdade completa. Sem alteração nova, o que
        // está aqui pode ser mais novo que a leitura (comando ao vivo
        // aplicado agora), então não volta atrás — a foto abaixo confirma.
        const rebuilt = reconstructPlaylists(ops);
        nextPlaylists = rebuilt.playlists;
        nextInitialized = true;
      } else if (hasSnapshot) {
        const rebuilt = reconstructPlaylists(ops);
        confirmLocal =
          JSON.stringify(rebuilt.playlists) !== JSON.stringify(current.playlists);
      } else {
        // Ainda sem foto: aplica as alterações sobre o que já existe aqui.
        let snapshot = { playlists: nextPlaylists, playlistsInitialized: nextInitialized };
        for (const op of unseen) snapshot = applyPlaylistOp(snapshot, op);
        nextPlaylists = snapshot.playlists;
        nextInitialized = true;
      }

      // Playlists prontas dos estilos da academia (rock pesado/metal, rock
      // clássico, hip hop/rap maromba, eletrônico e rave eletrônica, já
      // cheias) entram uma vez só, para todo mundo — inclusive uma pronta
      // nova para quem já tinha as outras. Excluída antes não volta: a
      // exclusão do diário é respeitada e o registro "seed" marca as que
      // já entraram.
      let seedOp: PlaylistOp | null = null;
      const seedToRecord = seedPlaylistsToRecord(ops, nextPlaylists);
      if (seedToRecord.unrecordedIds.length) {
        seedOp = {
          v: 1, id: newPlaylistOpId(), at: Date.now(), by: "Recepção",
          kind: "seed", playlists: seedToRecord.added,
          seedIds: seedToRecord.unrecordedIds,
        };
        nextPlaylists = [...nextPlaylists, ...seedToRecord.added];
        nextInitialized = true;
      }

      // Músicas novas das playlists prontas (repertório bem maior de rap
      // maromba, rock pesado e eletrônico) entram uma vez só, sem
      // duplicar e sem ressuscitar playlist excluída. O registro fica
      // no diário mesmo se já estavam lá, para música excluída depois
      // não voltar sozinha na próxima sincronização.
      const extraOps: PlaylistOp[] = [
        { batch: SEED_EXTRA_BATCH, tracksByPlaylist: SEED_EXTRA_TRACKS },
        { batch: SEED_EXTRA2_BATCH, tracksByPlaylist: SEED_EXTRA2_TRACKS },
      ].flatMap(({ batch, tracksByPlaylist }) =>
        Object.entries(tracksByPlaylist)
          .filter(([playlistId]) =>
            !ops.some(
              (op) => op.kind === "seed-extra" && op.batch === batch && op.playlistId === playlistId,
            ),
          )
          .map(([playlistId, tracks]) => ({
            v: 1 as const, id: newPlaylistOpId(), at: Date.now(), by: "Recepção",
            kind: "seed-extra" as const, batch, playlistId, tracks,
          })),
      );
      for (const extraOp of extraOps) {
        nextPlaylists = applyPlaylistOp(
          { playlists: nextPlaylists, playlistsInitialized: true }, extraOp,
        ).playlists;
      }
      if (extraOps.length) nextInitialized = true;

      const changed =
        JSON.stringify(nextPlaylists) !== JSON.stringify(current.playlists) ||
        nextInitialized !== (current.playlistsInitialized ?? true);
      if (changed) {
        applyState({
          ...current,
          playlists: nextPlaylists,
          playlistsInitialized: nextInitialized,
          activePlaylistId: nextPlaylists.some((pl) => pl.id === current.activePlaylistId)
            ? current.activePlaylistId
            : "",
        });
      }
      markOpsApplied(ops.map((op) => op.id));

      // Confirma com a foto completa quando aplicou algo novo ou quando
      // ainda não existe foto nenhuma no banco.
      if (seedOp) {
        if (await insertPlaylistOp(seedOp)) markOpsApplied([seedOp.id]);
      }
      for (const extraOp of extraOps) {
        if (await insertPlaylistOp(extraOp)) markOpsApplied([extraOp.id]);
      }
      if (seedOp || extraOps.length || !hasSnapshot || unseen.some((op) => op.kind !== "snapshot") || confirmLocal) {
        const snapshotOp: PlaylistOp = {
          v: 1,
          id: newPlaylistOpId(),
          at: Date.now(),
          by: "Recepção",
          kind: "snapshot",
          playlists: nextPlaylists,
          playlistsInitialized: nextInitialized,
        };
        if (await insertPlaylistOp(snapshotOp)) markOpsApplied([snapshotOp.id]);
      }
    } finally {
      syncingPlaylistsRef.current = false;
    }
  }, [applyState, loadAppliedOps, markOpsApplied]);

  // Ao abrir na recepção (e de tempos em tempos), aplica o que foi montado
  // pelo celular com ela desligada. Não precisa a música estar ligada.
  useEffect(() => {
    if (!isHost) return;
    void syncPlaylistLog();
    const timer = window.setInterval(() => void syncPlaylistLog(), 20_000);
    return () => window.clearInterval(timer);
  }, [isHost, syncPlaylistLog]);

  // Descobre se este aparelho é a recepção e assume como player único.
  // A trava é renovada a cada 3s; se outra aba assumir, esta para o
  // player dela na hora (nunca duas músicas ao mesmo tempo).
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
        if (!mine && was) destroyPlayer();
        return mine;
      });
    };
    void evaluate();
    const timer = window.setInterval(() => void evaluate(), 3_000);
    const onStorage = (event: StorageEvent) => {
      if (event.key === MUSIC_LOCK_KEY && !ownsMusicLock()) {
        destroyPlayer();
        setIsHost(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
    };
  }, [destroyPlayer]);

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
          applyPlayerVolume(player, stateRef.current.volume, duckedRef.current);
        } catch { /* ignore */ }
      }
    };
    window.addEventListener("alt-duck-music", onDuck);
    return () => window.removeEventListener("alt-duck-music", onDuck);
  }, [isHost]);

  // Fechou o player ou perdeu a trava: destrói o player de verdade,
  // para não ficar som tocando escondido nem player velho ao reabrir.
  useEffect(() => {
    if (!isHost || !state.enabled) destroyPlayer();
  }, [isHost, state.enabled, destroyPlayer]);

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
            applyPlayerVolume(event.target, stateRef.current.volume, duckedRef.current);
            if (stateRef.current.playing && stateRef.current.queue[stateRef.current.index]) {
              try {
                event.target.loadVideoById(stateRef.current.queue[stateRef.current.index].id);
                event.target.playVideo();
              } catch { /* ignore */ }
            } else {
              // Nasce pausado ao entrar/recarregar: espera o play manual,
              // para nao sair musica por cima de outro metodo em uso.
              try { event.target.pauseVideo(); } catch { /* ignore */ }
            }
          },
          onError: () => {
            // Música bloqueada para tocar embutida (dono do vídeo não
            // autoriza): pula para a próxima da fila em vez de parar tudo
            // e o professor ouvir "a recepção não confirmou". Sem próxima,
            // avisa que barrou, sem fingir que está tocando.
            const s = stateRef.current;
            if (!s.playing) return;
            if (s.index + 1 < s.queue.length) playAt(s.queue, s.index + 1, s.updatedBy);
            else applyState({ ...s, playing: false, blocked: true });
          },
          onStateChange: (event: any) => {
            const s = stateRef.current;
            if (event.data === 0) {
              // Terminou: avança sozinho para a próxima da fila.
              if (s.index + 1 < s.queue.length) playAt(s.queue, s.index + 1, s.updatedBy);
              else applyState({ ...s, playing: false });
            } else if (event.data === 1) {
              // Tocando algo diferente do que a tela mostra (troca que
              // não pegou): para a antiga e carrega a escolhida, no
              // mesmo player. Nunca uma por cima da outra.
              const loaded = playerRef.current?.getVideoData?.()?.video_id;
              const wanted = s.queue[s.index]?.id;
              if (s.playing && wanted && loaded && loaded !== wanted) {
                try { playerRef.current.stopVideo(); } catch { /* ignore */ }
                try { playerRef.current.loadVideoById(wanted); } catch { /* ignore */ }
              } else if (!s.playing) {
                // Tocou sem comando (autoplay ao abrir): pausa na hora,
                // sem marcar como tocando. Play manual ja marca playing
                // antes, entao nao e barrado aqui.
                try { playerRef.current.pauseVideo(); } catch { /* ignore */ }
              }
            } else if (event.data === 2 && s.playing) {
              // Ao trocar de música o player emite "pausado" da anterior:
              // só vale como pausa se for a música atual mesmo.
              const loaded = playerRef.current?.getVideoData?.()?.video_id;
              if (!loaded || loaded === s.queue[s.index]?.id) {
                applyState({ ...s, playing: false });
              }
            }
          },
        },
      });
    });
    return () => { cancelled = true; };
  }, [isHost, state.enabled, applyState, playAt]);

  // Barra do minimizado: lê a posição real do player. Enquanto ele arrasta
  // com o mouse, a barra acompanha a mão e só pula ao soltar.
  const currentTrackId = state.queue[state.index]?.id ?? "";
  useEffect(() => {
    scrubTimeRef.current = null;
    setScrubTime(null);
    setProgress({ current: 0, duration: 0 });
  }, [currentTrackId]);

  useEffect(() => {
    if (!isHost || !state.enabled) return;
    const readProgress = () => {
      const player = playerRef.current;
      if (!player || !playerReadyRef.current) return;
      try {
        const duration = Number(player.getDuration?.() ?? 0);
        const current = Number(player.getCurrentTime?.() ?? 0);
        setProgress({
          current: clampSeekTime(current, duration),
          duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
        });
      } catch { /* player ainda carregando */ }
    };
    readProgress();
    const timer = window.setInterval(readProgress, 500);
    return () => window.clearInterval(timer);
  }, [isHost, state.enabled, currentTrackId]);

  const seekToScrub = () => {
    const target = scrubTimeRef.current;
    scrubTimeRef.current = null;
    setScrubTime(null);
    if (target == null) return;
    const player = playerRef.current;
    if (!player || !playerReadyRef.current) return;
    const seconds = clampSeekTime(target, progress.duration);
    try {
      player.seekTo(seconds, true);
      // Arrastar a barra não muda o estado: pausada continua pausada.
      if (!stateRef.current.playing) player.pauseVideo();
      setProgress((p) => ({ ...p, current: seconds }));
    } catch { /* ignore */ }
  };

  if (!isHost || !state.enabled) return null;
  const track = state.queue[state.index];

  const shownTime = scrubTime ?? progress.current;
  const shuffleOn = Boolean(state.shuffle);
  return (
    <div
      onDoubleClick={(event) => {
        // Dois cliques no player abre a tela inteira de Música; nos
        // botões e nas barras, o duplo clique continua sendo deles.
        if ((event.target as HTMLElement).closest("button, input")) return;
        openFullMusic();
      }}
      title="Dois cliques para abrir a tela inteira de Música"
      className="fixed bottom-2 right-2 z-40 w-[248px] max-w-[calc(100vw-16px)] rounded-lg border border-white/15 bg-black/90 p-1.5 text-white shadow-xl"
    >
      <div className="flex items-start gap-2">
        <div
          ref={hostRef}
          className="h-[30px] w-[54px] shrink-0 overflow-hidden rounded [&_iframe]:h-full [&_iframe]:w-full"
        />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#facc15]">
            <Music size={11} /> Música da academia
          </p>
          <p className="truncate text-[11px] font-bold leading-tight">{track?.title ?? "Nada tocando"}</p>
          <p className="truncate text-[10px] leading-tight text-zinc-400">
            {state.playing ? "Tocando" : "Pausada"}
            {shuffleOn ? " · aleatório" : " · na sequência"}
            {state.updatedBy ? ` · ${state.updatedBy}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <button
            aria-label="Maximizar: abrir a tela inteira de Música"
            title="Maximizar: abrir a tela inteira de Música, com playlists (ou dois cliques no player)"
            onClick={openFullMusic}
            className="rounded-md border border-white/20 p-1"
          >
            <Maximize2 size={13} />
          </button>
          <button
            aria-label="Fechar o player e parar a música"
            title="Fechar o player e parar a música"
            onClick={() => handleCommand({ action: "stop", by: "Recepção" })}
            className="rounded-md border border-white/20 p-1"
          >
            <X size={13} />
          </button>
        </div>
      </div>
      <div className="mt-1 flex items-center justify-center gap-1.5">
        <button
          aria-label="Música anterior"
          title={state.index > 0 ? "Música anterior" : "Voltar ao começo da música"}
          disabled={!track}
          onClick={() => {
            if (state.index > 0) {
              handleCommand({ action: "prev", by: "Recepção" });
              return;
            }
            const player = playerRef.current;
            if (player && playerReadyRef.current) {
              try {
                player.seekTo(0, true);
                if (!stateRef.current.playing) player.pauseVideo();
                setProgress((p) => ({ ...p, current: 0 }));
              } catch { /* ignore */ }
            }
          }}
          className="rounded-lg border border-white/20 p-1.5 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <SkipBack size={16} />
        </button>
        <button
          aria-label={state.playing ? "Pausar música" : "Tocar música"}
          onClick={() => handleCommand({ action: state.playing ? "pause" : "play", by: "Recepção" })}
          className="rounded-lg bg-[#facc15] p-1.5 text-black"
        >
          {state.playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          aria-label="Próxima música"
          title="Próxima música"
          disabled={state.index >= state.queue.length - 1}
          onClick={() => handleCommand({ action: "next", by: "Recepção" })}
          className="rounded-lg border border-white/20 p-1.5 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <SkipForward size={16} />
        </button>
        <button
          aria-label={shuffleOn ? "Voltar para a sequência da playlist" : "Tocar as próximas em ordem aleatória"}
          aria-pressed={shuffleOn}
          title={shuffleOn
            ? "Aleatório ligado: as próximas tocam embaralhadas. Toque para voltar à sequência."
            : "Sequência ligada. Toque para ligar o aleatório nas próximas."}
          onClick={() => handleCommand({ action: "set-shuffle", shuffle: !shuffleOn, by: "Recepção" })}
          className={`flex items-center gap-1 rounded-lg border px-1.5 py-1.5 text-[10px] font-black ${
            shuffleOn
              ? "border-[#facc15] bg-[#facc15] text-black"
              : "border-white/20 text-zinc-200"
          }`}
        >
          <Shuffle size={14} /> Aleatório
        </button>
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 px-0.5">
        <span className="w-8 text-right text-[10px] tabular-nums text-zinc-300">
          {formatTrackTime(shownTime)}
        </span>
        <input
          type="range"
          aria-label="Barra de progresso da música"
          title="Arraste para avançar ou voltar um pouco na música"
          min={0}
          max={Math.max(progress.duration, 0)}
          step={0.1}
          value={Math.min(shownTime, Math.max(progress.duration, 0))}
          disabled={!track || progress.duration <= 0}
          onChange={(event) => {
            const seconds = clampSeekTime(Number(event.target.value), progress.duration);
            scrubTimeRef.current = seconds;
            setScrubTime(seconds);
          }}
          onPointerUp={seekToScrub}
          onKeyUp={seekToScrub}
          onBlur={seekToScrub}
          className="h-4 min-w-0 flex-1 cursor-pointer accent-[#facc15] disabled:cursor-not-allowed disabled:opacity-40"
        />
        <span className="w-8 text-[10px] tabular-nums text-zinc-300">
          {formatTrackTime(progress.duration)}
        </span>
      </div>
      <div className="flex items-center gap-1.5 px-0.5">
        <Volume2 size={14} className="shrink-0 text-[#facc15]" />
        <input
          type="range"
          aria-label="Volume da música na academia"
          title="Volume da música na academia"
          min={0}
          max={100}
          step={1}
          value={volumeDraft ?? state.volume}
          onChange={(event) => {
            const volume = Math.min(100, Math.max(0, Number(event.target.value)));
            setVolumeDraft(volume);
            const player = playerRef.current;
            if (player && playerReadyRef.current) {
              try {
                applyPlayerVolume(player, volume, duckedRef.current);
              } catch { /* ignore */ }
            }
          }}
          onPointerUp={() => {
            if (volumeDraft != null) {
              handleCommand({ action: "volume", volume: volumeDraft, by: "Recepção" });
              setVolumeDraft(null);
            }
          }}
          onKeyUp={() => {
            if (volumeDraft != null) {
              handleCommand({ action: "volume", volume: volumeDraft, by: "Recepção" });
              setVolumeDraft(null);
            }
          }}
          onBlur={() => {
            if (volumeDraft != null) {
              handleCommand({ action: "volume", volume: volumeDraft, by: "Recepção" });
              setVolumeDraft(null);
            }
          }}
          className="h-4 min-w-0 flex-1 cursor-pointer accent-[#facc15]"
        />
        <span className="w-8 text-[10px] tabular-nums text-zinc-300">
          {volumeDraft ?? state.volume}%
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controle remoto compacto: app do professor, celular do administrador e
// tela de Check-ins. Abas curtas (Tocando · Playlists · Buscar · Fila) para
// nada empurrar o check-in lá para baixo nem obrigar a rolar a tela toda.
//
// Regra de ouro da playlist: sucesso só depois que a alteração fica
// guardada no banco do ALT. Com a recepção ligada, o comando ao vivo faz
// valer na hora para todo mundo; sem recepção, a alteração já aparece na
// lista do celular e a recepção aplica quando abrir, sem perder nem
// duplicar. Só tocar a música precisa da recepção ligada.
// ---------------------------------------------------------------------------

type MusicTab = "tocando" | "playlists" | "buscar" | "fila";

export function GymMusicRemote({ byName }: { byName: string }) {
  const search = useServerFn(searchYoutubeVideos);
  const [state, setState] = useState<MusicState | null>(null);
  const [lastSeenAt, setLastSeenAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<MusicTab>("tocando");
  // Controle único: o destino escolhido manda nos botões (celular ou academia).
  const [destino, setDestino] = useState<"academia" | "celular">("academia");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MusicTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState("");
  const [isReception, setIsReception] = useState(false);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(DEFAULT_PLAYLISTS[0].id);
  const [openPlaylistId, setOpenPlaylistId] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [lastAddedTrackId, setLastAddedTrackId] = useState("");
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [renameName, setRenameName] = useState("");
  // Player deste aparelho: tocar a playlist/música no próprio celular,
  // sem mandar para a academia. Fila própria, separada da recepção.
  const [localQueue, setLocalQueue] = useState<MusicTrack[]>([]);
  const [localIndex, setLocalIndex] = useState(0);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localName, setLocalName] = useState("");
  const [localShuffle, setLocalShuffle] = useState(false);
  const [localVolume, setLocalVolume] = useState(40);
  const localPlayerRef = useRef<any>(null);
  const localReadyRef = useRef(false);
  const localHostRef = useRef<HTMLDivElement | null>(null);
  const localRef = useRef<{
    queue: MusicTrack[]; index: number; playing: boolean; name: string; volume: number;
    shuffle: boolean; baseQueue: MusicTrack[];
  }>({ queue: [], index: 0, playing: false, name: "", volume: 40, shuffle: false, baseQueue: [] });
  // Alterações de playlist guardadas no banco do ALT (diário) e as desta
  // tela ainda não refletidas na lista base.
  const [dbOps, setDbOps] = useState<PlaylistOp[] | null>(null);
  const [pendingOps, setPendingOps] = useState<PlaylistOp[]>([]);
  // Estado confirmado pela recepção (não o otimista desta tela).
  const confirmedRef = useRef<MusicState | null>(null);
  const lastSeenRef = useRef(0);
  // Quem está esperando a recepção confirmar: confere a cada estado que
  // chega dela, sem perder uma confirmação rápida entre duas leituras.
  const waitersRef = useRef<Set<(confirmed: MusicState) => boolean>>(new Set());

  useEffect(() => {
    startAdminSync();
    const accept = (next: MusicState | undefined) => {
      if (!next) return;
      const ensured = ensurePlaylists(next);
      confirmedRef.current = ensured;
      for (const waiter of [...waitersRef.current]) {
        if (waiter(ensured)) waitersRef.current.delete(waiter);
      }
      lastSeenRef.current = Date.now();
      setState(ensured);
      setLastSeenAt(lastSeenRef.current);
    };
    const off = onSyncEvent("music-state", (payload) => {
      accept(payload["state"] as MusicState | undefined);
    });
    // Na recepção, o player avisa direto neste navegador.
    const onLocalState = (event: Event) => {
      accept((event as CustomEvent<MusicState>).detail);
    };
    window.addEventListener("alt-music-state", onLocalState);
    void sendSyncEventAsync("music-state-request", {});
    void isReceptionHere().then(setIsReception);
    const timer = window.setInterval(() => {
      setNow(Date.now());
      void sendSyncEventAsync("music-state-request", {});
    }, 10_000);
    const tick = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => {
      off();
      window.removeEventListener("alt-music-state", onLocalState);
      window.clearInterval(timer);
      window.clearInterval(tick);
    };
  }, []);

  const refreshPlaylistLog = useCallback(async () => {
    const ops = await fetchPlaylistOps();
    if (ops) setDbOps(ops);
  }, []);

  // Diário da playlist no banco: é o que permite montar playlist pelo
  // celular mesmo com a recepção desligada.
  useEffect(() => {
    void refreshPlaylistLog();
    const timer = window.setInterval(() => void refreshPlaylistLog(), 20_000);
    return () => window.clearInterval(timer);
  }, [refreshPlaylistLog]);

  const receptionOnline = lastSeenAt > 0 && now - lastSeenAt < 30_000;
  const hasReception = state !== null && receptionOnline;
  const track = state?.queue[state.index];
  // Com a recepção ligada, a lista dela manda. Sem recepção, a lista vem
  // do diário guardado no banco (ou das playlists padrão, antes da
  // primeira foto da recepção) — montar playlist funciona dos dois jeitos.
  const basePlaylists: GymPlaylist[] = hasReception
    ? (state?.playlists ?? [])
    : dbOps
      ? reconstructPlaylists(dbOps).playlists
      : DEFAULT_PLAYLISTS.map((pl) => ({ ...pl, tracks: [...pl.tracks] }));
  const playlists: GymPlaylist[] = pendingOps.reduce(
    (list, op) => applyPlaylistOp({ playlists: list, playlistsInitialized: true }, op).playlists,
    basePlaylists,
  );

  // Alteração já refletida na lista base sai da fila desta tela.
  useEffect(() => {
    setPendingOps((current) => {
      const next = current.filter((op) => !playlistOpReflected(basePlaylists, op));
      return next.length === current.length ? current : next;
    });
    // basePlaylists muda a cada estado/diário novo; é isso que importa aqui.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, dbOps, hasReception]);
  const selectedPlaylist =
    playlists.find((pl) => pl.id === selectedPlaylistId) ?? playlists[0];
  const upcoming = state ? upcomingQueue(state) : [];

  const patchLocal = (fn: (current: MusicState) => MusicState) => {
    setState((current) => (current ? fn(ensurePlaylists(current)) : current));
  };

  const send = async (command: MusicCommand): Promise<boolean> => {
    window.dispatchEvent(new CustomEvent("alt-music-command", { detail: command }));
    const sent = await sendSyncEventAsync("music-command", { command });
    return sent || isReception;
  };

  /** Espera a recepção confirmar a mudança no estado que volta dela. */
  const waitConfirmed = (
    predicate: (confirmed: MusicState) => boolean,
    ms = 6_000,
  ): Promise<boolean> => {
    const confirmed = confirmedRef.current;
    if (confirmed && predicate(confirmed)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const waiter = (next: MusicState) => {
        if (!predicate(next)) return false;
        window.clearTimeout(timer);
        resolve(true);
        return true;
      };
      const timer = window.setTimeout(() => {
        waitersRef.current.delete(waiter);
        resolve(false);
      }, ms);
      waitersRef.current.add(waiter);
    });
  };

  /** Comando para tocar NA ACADEMIA: sem recepção conectada, avisa na
   *  hora em vez de mandar para o vazio e fingir que tocou. */
  const sendAcademia = (command: MusicCommand) => {
    if (!hasReception && !isReception) {
      warnPlayOffline();
      return;
    }
    void send(command);
  };

  /**
   * Comando que manda de verdade no que toca na academia (professor,
   * celular do administrador e recepção iguais): só considera feito
   * quando a recepção confirma no estado que volta dela. Se não
   * confirmar, avisa — nada de trocar só o nome na tela.
   */
  const sendAcademiaConfirmed = async (
    command: MusicCommand,
    predicate: (confirmed: MusicState) => boolean,
    errorMessage: string,
  ) => {
    if (!hasReception && !isReception) {
      warnPlayOffline();
      return;
    }
    // Professor e recepção iguais: se a confirmação demorar (canal
    // oscilou no celular), reenvia o MESMO comando uma vez — a recepção
    // reconhece o cmdId e não executa duas vezes.
    const cmd = { ...command, cmdId: newPlaylistOpId() };
    await send(cmd);
    let ok = await waitConfirmed(predicate, 3_000);
    if (!ok) {
      await send(cmd);
      ok = await waitConfirmed(predicate, 5_000);
    }
    if (!ok) toast.error(errorMessage, { duration: 6000 });
  };

  const toggleAcademia = () => {
    const target = !state?.playing;
    if (target && !track) {
      toast.error("Nenhuma música na fila da academia. Abra uma playlist e toque em Na sequência ou Aleatório.", { duration: 6000 });
      return;
    }
    void sendAcademiaConfirmed(
      { action: target ? "play" : "pause", by: byName },
      (c) => c.playing === target,
      target
        ? "A recepção não confirmou tocar. Confira o ALT aberto lá, com a música ligada naquele computador."
        : "A recepção não confirmou pausar. Confira o ALT aberto lá.",
    );
  };

  const stepAcademia = (direction: "next" | "prev") => {
    const before = confirmedRef.current;
    if (!before?.queue.length) {
      toast.error("Nenhuma música na fila da academia. Abra uma playlist e toque em Na sequência ou Aleatório.", { duration: 6000 });
      return;
    }
    const targetIndex = before.index + (direction === "next" ? 1 : -1);
    if (targetIndex < 0 || targetIndex >= before.queue.length) {
      toast.error(direction === "next" ? "É a última música da fila." : "É a primeira música da fila.");
      return;
    }
    void sendAcademiaConfirmed(
      { action: direction, by: byName },
      (c) => c.index === targetIndex && c.playing,
      "A recepção não confirmou trocar de música. Confira o ALT aberto lá.",
    );
  };

  const volumeAcademia = (volume: number) => {
    const target = Math.min(100, Math.max(0, volume));
    void sendAcademiaConfirmed(
      { action: "volume", volume: target, by: byName },
      (c) => c.volume === target,
      "A recepção não confirmou o volume. Confira o ALT aberto lá.",
    );
  };

  const warnPlayOffline = () => {
    toast.error(
      "Para tocar na academia, a recepção precisa estar ligada: deixe o ALT aberto lá e a música ligada naquele computador. Para ouvir aqui, escolha No celular no destino, no topo.",
      { duration: 6000 },
    );
  };

  const syncLocal = (queue: MusicTrack[], index: number, playing: boolean, name: string) => {
    localRef.current = { ...localRef.current, queue, index, playing, name };
    setLocalQueue(queue);
    setLocalIndex(index);
    setLocalPlaying(playing);
    setLocalName(name);
  };

  /** Toca neste aparelho (celular), sem enviar nada para a academia. */
  const playLocalAt = (queue: MusicTrack[], index: number, name: string) => {
    const music = queue[index];
    if (!music) return;
    syncLocal(queue, index, true, name);
    const player = localPlayerRef.current;
    if (player && localReadyRef.current) {
      try {
        applyPlayerVolume(player, localRef.current.volume);
        // Trocar para a anterior na hora, no mesmo player deste aparelho.
        player.stopVideo();
        player.loadVideoById(music.id);
      } catch { /* segue para criar abaixo */ }
      return;
    }
    void loadYtApi().then((YT) => {
      if (!localHostRef.current) return;
      const existing = localPlayerRef.current;
      if (existing && localReadyRef.current) {
        const current = localRef.current.queue[localRef.current.index];
        if (current) { try { existing.loadVideoById(current.id); } catch { /* ignore */ } }
        return;
      }
      if (existing) return; // já criando; o onReady carrega a música atual
      localPlayerRef.current = new YT.Player(localHostRef.current, {
        width: "320",
        height: "180",
        videoId: localRef.current.queue[localRef.current.index]?.id ?? music.id,
        playerVars: { autoplay: 0, controls: 1, rel: 0, playsinline: 1 },
        events: {
          onReady: (event: any) => {
            localReadyRef.current = true;
            applyPlayerVolume(event.target, localRef.current.volume);
            const current = localRef.current.queue[localRef.current.index];
            if (current && localRef.current.playing) {
              try { event.target.loadVideoById(current.id); } catch { /* ignore */ }
            }
          },
          onStateChange: (event: any) => {
            const current = localRef.current;
            if (event.data === 0) {
              // Terminou: próxima da fila deste celular, sozinho.
              if (current.index + 1 < current.queue.length) {
                playLocalAt(current.queue, current.index + 1, current.name);
              } else {
                syncLocal(current.queue, current.index, false, current.name);
              }
            } else if (event.data === 1) {
              const loaded = localPlayerRef.current?.getVideoData?.()?.video_id;
              const wanted = current.queue[current.index]?.id;
              if (current.playing && wanted && loaded && loaded !== wanted) {
                try { localPlayerRef.current.stopVideo(); } catch { /* ignore */ }
                try { localPlayerRef.current.loadVideoById(wanted); } catch { /* ignore */ }
              } else {
                syncLocal(current.queue, current.index, true, current.name);
              }
            } else if (event.data === 2) {
              syncLocal(current.queue, current.index, false, current.name);
            }
          },
        },
      });
    });
  };

  const playLocalTracks = (
    tracks: MusicTrack[], name: string, startIndex = 0,
    shuffle = false, baseQueue: MusicTrack[] = tracks,
  ) => {
    if (!tracks.length) return;
    // No computador da recepção, um som só: ouvir "no celular" aqui
    // pausa a academia, para não tocarem duas músicas misturadas.
    // No celular do professor, a academia continua tocando normal.
    if (isReception && state?.playing) {
      void send({ action: "pause", by: byName });
    }
    localRef.current = { ...localRef.current, shuffle, baseQueue };
    setLocalShuffle(shuffle);
    playLocalAt(tracks, startIndex, name);
    setDestino("celular");
    setTab("tocando");
    toast.success(`Tocando ${name} neste celular — não sai na academia.`);
  };

  /** Aleatório/sequência dali para frente, sem parar a música atual. */
  const toggleShuffleDestino = () => {
    if (destino === "celular") {
      const current = localRef.current;
      if (!current.queue.length) {
        toast.error("Nenhuma música tocando neste celular ainda. Toque uma playlist primeiro.");
        return;
      }
      const next = setQueueShuffle(
        {
          ...EMPTY_STATE, queue: current.queue, index: current.index,
          shuffle: current.shuffle, baseQueue: current.baseQueue,
        },
        !current.shuffle,
      );
      localRef.current = {
        ...current, queue: next.queue, shuffle: Boolean(next.shuffle),
        baseQueue: next.baseQueue ?? current.baseQueue,
      };
      setLocalQueue(next.queue);
      setLocalShuffle(Boolean(next.shuffle));
      toast.success(next.shuffle
        ? "Aleatório ligado neste celular: as próximas tocam embaralhadas."
        : "Na sequência neste celular: as próximas voltam à ordem da playlist.");
      return;
    }
    const target = !state?.shuffle;
    void sendAcademiaConfirmed(
      { action: "set-shuffle", shuffle: target, by: byName },
      (c) => Boolean(c.shuffle) === target,
      "A recepção não confirmou o aleatório/sequência. Confira o ALT aberto lá.",
    ).then(() => {
      if (confirmedRef.current && Boolean(confirmedRef.current.shuffle) === target) {
        toast.success(target
          ? "Aleatório ligado na academia: as próximas tocam embaralhadas."
          : "Na sequência na academia: as próximas voltam à ordem da playlist.");
      }
    });
  };

  const toggleLocal = () => {
    const player = localPlayerRef.current;
    const current = localRef.current;
    if (!current.queue.length) return;
    if (current.playing) {
      syncLocal(current.queue, current.index, false, current.name);
      try { player?.pauseVideo(); } catch { /* ignore */ }
    } else if (player && localReadyRef.current) {
      syncLocal(current.queue, current.index, true, current.name);
      try { player.playVideo(); } catch { /* ignore */ }
    } else {
      playLocalAt(current.queue, current.index, current.name);
    }
  };

  const stopLocal = () => {
    try { localPlayerRef.current?.stopVideo(); } catch { /* ignore */ }
    localRef.current = { ...localRef.current, shuffle: false, baseQueue: [] };
    setLocalShuffle(false);
    syncLocal([], 0, false, "");
  };

  const changeLocalVolume = (volume: number) => {
    localRef.current = { ...localRef.current, volume };
    setLocalVolume(volume);
    if (localPlayerRef.current) applyPlayerVolume(localPlayerRef.current, volume);
  };

  /**
   * Mexida em playlist guardada de verdade: a alteração entra no diário do
   * banco do ALT na hora e já aparece na lista desta tela. Com a recepção
   * ligada, o comando ao vivo faz valer na hora para todo mundo; sem
   * recepção, fica guardada e a recepção aplica quando abrir, sem perder
   * nem duplicar. Se não guardar no banco, desfaz nesta tela e avisa —
   * sem sucesso de faz de conta.
   */
  const commitPlaylistOp = async (opts: {
    busyKey: string;
    op: PlaylistOp;
    command?: MusicCommand;
    successOnline: string;
    successOffline: string;
  }): Promise<boolean> => {
    setBusy(opts.busyKey);
    setPendingOps((current) => [...current, opts.op]);
    try {
      const saved = await insertPlaylistOp(opts.op);
      if (!saved) {
        setPendingOps((current) => current.filter((op) => op.id !== opts.op.id));
        toast.error(
          "Não consegui guardar a alteração no ALT. Confira a internet e tente de novo — nada foi alterado.",
          { duration: 6000 },
        );
        return false;
      }
      void refreshPlaylistLog();
      if (hasReception || isReception) {
        if (opts.command) void send(opts.command);
        toast.success(opts.successOnline);
      } else {
        toast.success(opts.successOffline, { duration: 6000 });
      }
      return true;
    } finally {
      setBusy("");
    }
  };

  const runSearch = async (term: string) => {
    const q = term.trim();
    if (q.length < 2 || searching) return;
    setSearching(true);
    try {
      const found = (await search({ data: { query: q, raw: true } })) as MusicTrack[];
      setResults(found);
      if (!found.length) toast.error("Não achei essa música. Tente outro nome.");
    } catch {
      toast.error("Não foi possível buscar música agora.");
    } finally {
      setSearching(false);
    }
  };

  const enableHere = async () => {
    await send({ action: "play", by: byName });
    const ok = await waitConfirmed((c) => c.enabled, 4_000);
    if (!ok) {
      toast.error(
        "Não consegui ligar a música neste computador. Confira se esta é a tela da recepção e tente de novo.",
        { duration: 6000 },
      );
      return;
    }
    toast.success("Música ligada neste computador. Agora qualquer professor troca pelo celular.");
    if (!confirmedRef.current?.queue.length) {
      const first = confirmedRef.current?.playlists[0] ?? playlists[0];
      if (first) await playPlaylist(first, "sequencia", "academia");
    }
  };

  // Um destino só, escolhido no topo: todos os botões de tocar valem
  // para ele. Academia e celular são players separados — pode tocar uma
  // música na academia e outra neste celular ao mesmo tempo.
  const playPlaylist = async (
    playlist: GymPlaylist,
    order: "sequencia" | "aleatorio" = "sequencia",
    destination: "academia" | "celular" = destino,
  ) => {
    const ordered = (tracks: MusicTrack[]) =>
      order === "aleatorio" ? shuffleTracks(tracks) : tracks;
    const orderLabel = order === "aleatorio" ? " em ordem aleatória" : "";
    // Tocar na academia só com a recepção ligada; no celular, daqui mesmo.
    if (destination === "academia" && !hasReception && !isReception) {
      warnPlayOffline();
      return;
    }
    setSelectedPlaylistId(playlist.id);
    if (playlist.tracks.length) {
      const queue = ordered(playlist.tracks);
      if (destination === "celular") {
        playLocalTracks(queue, playlist.name, 0, order === "aleatorio", playlist.tracks.length ? playlist.tracks : queue);
        return;
      }
      if (isReception) stopLocal();
      setBusy(`play-${playlist.id}`);
      patchLocal((current) => ({
        ...current,
        queue,
        index: 0,
        playing: true,
        shuffle: order === "aleatorio",
        baseQueue: playlist.tracks,
        activePlaylistId: playlist.id,
      }));
      try {
        const cmd: MusicCommand = {
          action: "play-playlist", playlistId: playlist.id, queueTracks: queue, shuffle: order === "aleatorio",
          by: byName, cmdId: newPlaylistOpId(),
        };
        await send(cmd);
        let ok = await waitConfirmed(
          (c) => c.activePlaylistId === playlist.id && c.playing && c.queue[c.index]?.id === queue[0]?.id, 3_000,
        );
        if (!ok) {
          await send(cmd);
          ok = await waitConfirmed(
            (c) => c.activePlaylistId === playlist.id && c.playing && c.queue[c.index]?.id === queue[0]?.id, 5_000,
          );
        }
        if (ok) {
          toast.success(`Tocando a playlist ${playlist.name}${orderLabel} na academia.`);
          setTab("tocando");
        } else {
          toast.error("A recepção não confirmou a música. Confira o ALT aberto lá e tente de novo.");
        }
      } finally {
        setBusy("");
      }
      return;
    }
    if (!playlist.searchTerm) {
      toast.error("Essa playlist ainda está sem músicas. Vá em Buscar e toque em Adicionar.");
      setTab("buscar");
      return;
    }
    // Primeira vez: busca, guarda as músicas na playlist e toca.
    setSearching(true);
    try {
      const found = (await search({
        data: { query: playlist.searchTerm, raw: true },
      })) as MusicTrack[];
      if (!found.length) {
        toast.error("Não achei músicas para essa playlist agora.");
        return;
      }
      const op: PlaylistOp = {
        v: 1, id: newPlaylistOpId(), at: Date.now(), by: byName,
        kind: "fill", playlistId: playlist.id, tracks: found,
      };
      setPendingOps((current) => [...current, op]);
      const saved = await insertPlaylistOp(op);
      if (!saved) {
        setPendingOps((current) => current.filter((o) => o.id !== op.id));
        toast.error("Não consegui guardar as músicas no ALT. Confira a internet e tente de novo.");
        return;
      }
      void refreshPlaylistLog();
      const queue = ordered(found);
      if (destination === "celular") {
        playLocalTracks(queue, playlist.name, 0, order === "aleatorio", found);
        toast.success(`Músicas guardadas na playlist ${playlist.name} para todo mundo.`);
        return;
      }
      if (isReception) stopLocal();
      patchLocal((current) => ({
        ...current,
        queue,
        index: 0,
        playing: true,
        shuffle: order === "aleatorio",
        baseQueue: found,
        activePlaylistId: playlist.id,
      }));
      const cmd: MusicCommand = {
        action: "play-playlist", playlistId: playlist.id, tracks: found, queueTracks: queue, shuffle: order === "aleatorio",
        by: byName, opId: op.id, cmdId: newPlaylistOpId(),
      };
      await send(cmd);
      const filled = (c: MusicState) =>
        c.activePlaylistId === playlist.id &&
        (c.playlists.find((pl) => pl.id === playlist.id)?.tracks.length ?? 0) > 0;
      let ok = await waitConfirmed(filled, 3_000);
      if (!ok) {
        await send(cmd);
        ok = await waitConfirmed(filled, 5_000);
      }
      if (ok) {
        toast.success(`Tocando a playlist ${playlist.name}${orderLabel}. As músicas ficaram guardadas nela.`);
        setTab("tocando");
      } else {
        toast.success(
          `Músicas guardadas na playlist ${playlist.name}. A recepção não confirmou tocar agora.`,
          { duration: 6000 },
        );
      }
    } catch {
      toast.error("Não foi possível buscar música agora.");
    } finally {
      setSearching(false);
    }
  };

  /** Toca uma música no destino escolhido no topo (academia ou celular). */
  const playTrackDestino = (music: MusicTrack, playlistTracks?: MusicTrack[], index = 0) => {
    if (destino === "celular") {
      playLocalTracks(
        playlistTracks?.length ? playlistTracks : [music], music.title, index,
        false, playlistTracks?.length ? playlistTracks : [music],
      );
      return;
    }
    if (isReception) stopLocal();
    void sendAcademiaConfirmed(
      { action: "play-track", track: music, by: byName },
      // Confirmado quando a recepção está com esta música na fila atual
      // (tocando, ou pulando para a próxima se ela for bloqueada).
      (c) => c.queue[c.index]?.id === music.id || (c.playing && c.updatedBy === byName),
      "A recepção não confirmou tocar essa música na academia. Confira o ALT aberto lá.",
    );
  };

  /** Coloca na fila do destino escolhido (academia ou este celular). */
  const queueTrackDestino = (music: MusicTrack) => {
    if (destino === "celular") {
      const current = localRef.current;
      if (!current.queue.length) {
        playLocalTracks([music], music.title);
        return;
      }
      syncLocal([...current.queue, music], current.index, current.playing, current.name);
      toast.success("Colocada na fila deste celular.");
      return;
    }
    sendAcademia({ action: "queue-track", track: music, by: byName });
    toast.success("Colocada na fila da academia.");
  };

  const addToPlaylist = async (playlist: GymPlaylist, music: MusicTrack) => {
    if (playlist.tracks.some((t) => t.id === music.id)) {
      toast.error(`Essa música já está na playlist ${playlist.name}.`);
      setSelectedPlaylistId(playlist.id);
      setOpenPlaylistId(playlist.id);
      setTab("playlists");
      return;
    }
    // Abre a playlist já, para ele ver a música entrando na lista.
    setSelectedPlaylistId(playlist.id);
    setOpenPlaylistId(playlist.id);
    setLastAddedTrackId(music.id);
    setTab("playlists");
    const op: PlaylistOp = {
      v: 1, id: newPlaylistOpId(), at: Date.now(), by: byName,
      kind: "add", playlistId: playlist.id, track: music,
    };
    await commitPlaylistOp({
      busyKey: `add-${music.id}`,
      op,
      command: {
        action: "add-to-playlist",
        playlistId: playlist.id,
        playlistName: playlist.name,
        track: music,
        by: byName,
        opId: op.id,
      },
      successOnline: `Adicionada na playlist ${playlist.name} — já está na lista, vale para todo mundo.`,
      successOffline: `Adicionada na playlist ${playlist.name} e guardada no ALT — já aparece aqui na lista. A recepção aplica quando abrir.`,
    });
  };

  const removeFromPlaylist = async (playlist: GymPlaylist, music: MusicTrack) => {
    const op: PlaylistOp = {
      v: 1, id: newPlaylistOpId(), at: Date.now(), by: byName,
      kind: "remove", playlistId: playlist.id, trackId: music.id,
    };
    await commitPlaylistOp({
      busyKey: `remove-${music.id}`,
      op,
      command: {
        action: "remove-from-playlist", playlistId: playlist.id, trackId: music.id,
        by: byName, opId: op.id,
      },
      successOnline: `Excluída da playlist ${playlist.name}. Vale para todo mundo.`,
      successOffline: `Excluída da playlist ${playlist.name} e guardado no ALT. A recepção aplica quando abrir.`,
    });
  };

  const deleteWholePlaylist = async (playlist: GymPlaylist) => {
    setConfirmDeleteId("");
    const op: PlaylistOp = {
      v: 1, id: newPlaylistOpId(), at: Date.now(), by: byName,
      kind: "delete", playlistId: playlist.id,
    };
    const ok = await commitPlaylistOp({
      busyKey: `delete-${playlist.id}`,
      op,
      command: { action: "delete-playlist", playlistId: playlist.id, by: byName, opId: op.id },
      successOnline: `Playlist ${playlist.name} excluída para todo mundo.`,
      successOffline: `Playlist ${playlist.name} excluída e guardado no ALT — não volta. A recepção aplica quando abrir.`,
    });
    if (ok) {
      if (openPlaylistId === playlist.id) setOpenPlaylistId("");
      const remaining = playlists.filter((pl) => pl.id !== playlist.id);
      if (selectedPlaylistId === playlist.id && remaining[0]) {
        setSelectedPlaylistId(remaining[0].id);
      }
    }
  };

  const createNewPlaylist = async () => {
    const name = newPlaylistName.trim();
    if (name.length < 2) return;
    if (playlists.some((pl) => pl.name.toLowerCase() === name.toLowerCase())) {
      toast.error("Já existe uma playlist com esse nome.");
      return;
    }
    const playlistId = `pl-${Date.now()}`;
    const op: PlaylistOp = {
      v: 1, id: newPlaylistOpId(), at: Date.now(), by: byName,
      kind: "create", playlistId, name,
    };
    const ok = await commitPlaylistOp({
      busyKey: "create-playlist",
      op,
      command: { action: "create-playlist", playlistId, name, by: byName, opId: op.id },
      successOnline: `Playlist ${name} criada. Vá em Buscar e toque em Adicionar.`,
      successOffline: `Playlist ${name} criada e guardada no ALT — já aparece aqui. Vá em Buscar e toque em Adicionar. A recepção aplica quando abrir.`,
    });
    if (ok) {
      setNewPlaylistName("");
      setSelectedPlaylistId(playlistId);
      setOpenPlaylistId(playlistId);
      setRenameName(name);
    }
  };

  const renameWholePlaylist = async (playlist: GymPlaylist) => {
    const name = renameName.trim();
    if (name.length < 2 || name === playlist.name) return;
    if (playlists.some((pl) => pl.id !== playlist.id && pl.name.toLowerCase() === name.toLowerCase())) {
      toast.error("Já existe uma playlist com esse nome.");
      return;
    }
    const op: PlaylistOp = {
      v: 1, id: newPlaylistOpId(), at: Date.now(), by: byName,
      kind: "rename", playlistId: playlist.id, name,
    };
    await commitPlaylistOp({
      busyKey: `rename-${playlist.id}`,
      op,
      command: { action: "rename-playlist", playlistId: playlist.id, name, by: byName, opId: op.id },
      successOnline: `Playlist renomeada para ${name}. Vale para todo mundo.`,
      successOffline: `Playlist renomeada para ${name} e guardado no ALT. A recepção aplica quando abrir.`,
    });
  };

  const openPlaylist = playlists.find((pl) => pl.id === openPlaylistId);
  const tabs: { id: MusicTab; label: string }[] = [
    { id: "tocando", label: "Tocando" },
    { id: "playlists", label: "Playlists" },
    { id: "buscar", label: "Buscar" },
    { id: "fila", label: `Fila${upcoming.length ? ` (${upcoming.length})` : ""}` },
  ];

  return (
    <div className="space-y-2 rounded-xl border border-white/15 bg-black p-2.5 text-white">
      {/* Linha do que está tocando, sempre visível e curta. */}
      <div className="flex items-center gap-2">
        {track?.thumb ? (
          <img src={track.thumb} alt="" className="h-11 w-16 shrink-0 rounded-md object-cover" />
        ) : (
          <span className="flex h-11 w-16 shrink-0 items-center justify-center rounded-md bg-white/10">
            <Music className="text-[#facc15]" size={18} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold leading-tight">
            {track?.title ?? "Nada tocando ainda"}
          </p>
          <p className="truncate text-xs text-zinc-400">
            {track
              ? `${state?.playing ? "Tocando" : "Pausada"}${state?.updatedBy ? ` · última troca: ${state.updatedBy}` : ""}`
              : hasReception
                ? "Recepção conectada. Toque numa playlist ou busque uma música."
                : "Sem recepção para tocar — montar playlist pode daqui."}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black ${
            hasReception ? "bg-emerald-400/20 text-emerald-300" : "bg-red-400/20 text-red-300"
          }`}
        >
          {hasReception ? "Recepção ligada" : "Sem recepção"}
        </span>
      </div>

      {/* Destino único: o professor decide onde vai tocar aqui, uma vez.
          Todos os botões de tocar (playlist, música, busca e controles)
          valem para este destino — sem botão repetido em cada música.
          Pode tocar uma na academia e outra neste celular ao mesmo tempo. */}
      <div>
        <p className="mb-1 text-xs font-black uppercase tracking-wide text-zinc-400">
          Onde vai tocar
        </p>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1" role="tablist" aria-label="Onde a música vai tocar">
          <button role="tab" aria-selected={destino === "academia"} onClick={() => setDestino("academia")}
            className={`rounded-md px-2 py-2.5 text-sm font-black ${destino === "academia" ? "bg-[#facc15] text-black" : "text-zinc-300"}`}>
            Na academia
          </button>
          <button role="tab" aria-selected={destino === "celular"} onClick={() => setDestino("celular")}
            className={`flex items-center justify-center gap-1 rounded-md px-2 py-2.5 text-sm font-black ${destino === "celular" ? "bg-[#facc15] text-black" : "text-zinc-300"}`}>
            <Smartphone size={15} /> No celular
          </button>
        </div>
      </div>

      {/* Player deste celular: só aparece quando toca aqui, separado da
          academia. O contêiner fica sempre na tela para o player não cair
          ao trocar de aba. */}
      <div className={localQueue.length ? "space-y-2 rounded-lg bg-white/5 p-2" : "h-0 overflow-hidden"}>
        <div
          ref={localHostRef}
          className="mx-auto aspect-video w-full max-w-[240px] overflow-hidden rounded-md [&_iframe]:h-full [&_iframe]:w-full"
        />
        {localQueue.length > 0 && (
          <>
            <p className="truncate text-xs text-zinc-300">
              <Smartphone size={13} className="mr-1 inline text-[#facc15]" />
              <strong className="text-white">Tocando neste celular</strong>
              {localName ? ` · ${localName}` : ""} · {localIndex + 1} de {localQueue.length}
              <span className="block truncate font-bold text-white">
                {localQueue[localIndex]?.title}
              </span>
              Não sai na academia.
            </p>
            <div className="flex gap-1.5">
              <button onClick={() => { setDestino("celular"); setTab("tocando"); }}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#facc15] p-2 text-xs font-black text-black">
                <Smartphone size={14} /> Controlar neste celular
              </button>
              <button aria-label="Parar e fechar o player deste celular" onClick={stopLocal}
                className="flex items-center justify-center gap-1 rounded-lg border border-white/20 px-3 py-2 text-xs font-bold">
                <X size={13} /> Fechar
              </button>
            </div>
          </>
        )}
      </div>

      {/* Abas compactas: uma seção por vez, sem rolar a tela toda. */}
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-white/5 p-1" role="tablist" aria-label="Música da academia">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-md px-1 py-2 text-sm font-black ${
              tab === t.id ? "bg-[#facc15] text-black" : "text-zinc-300"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "tocando" && (
        <div className="space-y-2">
          {destino === "celular" && !localQueue.length && (
            <button onClick={() => setTab("playlists")}
              className="w-full rounded-lg border border-[#facc15]/50 p-3 text-sm font-black text-[#facc15]">
              Escolher uma playlist para tocar neste celular
            </button>
          )}

          <div className="grid grid-cols-3 gap-2">
            <button aria-label="Música anterior"
              onClick={() => destino === "celular"
                ? playLocalAt(localQueue, Math.max(0, localIndex - 1), localName)
                : stepAcademia("prev")}
              disabled={destino === "celular" && !localQueue.length}
              className="flex items-center justify-center gap-1 rounded-lg border border-white/20 p-3 text-sm font-bold disabled:opacity-40">
              <SkipBack size={18} /> Anterior
            </button>
            <button aria-label={(destino === "celular" ? localPlaying : state?.playing) ? "Pausar" : "Tocar"}
              onClick={() => destino === "celular"
                ? toggleLocal()
                : toggleAcademia()}
              disabled={destino === "celular" && !localQueue.length}
              className="flex items-center justify-center gap-1 rounded-lg bg-[#facc15] p-3 text-sm font-black text-black disabled:opacity-40">
              {(destino === "celular" ? localPlaying : state?.playing) ? <Pause size={20} /> : <Play size={20} />}
              {(destino === "celular" ? localPlaying : state?.playing) ? "Pausar" : "Tocar"}
            </button>
            <button aria-label="Próxima música"
              onClick={() => destino === "celular"
                ? (localIndex + 1 < localQueue.length && playLocalAt(localQueue, localIndex + 1, localName))
                : stepAcademia("next")}
              disabled={destino === "celular" && !localQueue.length}
              className="flex items-center justify-center gap-1 rounded-lg border border-white/20 p-3 text-sm font-bold disabled:opacity-40">
              Próxima <SkipForward size={18} />
            </button>
          </div>

          {/* Aleatório/sequência no player que está tocando: decide
              dali para frente, sem voltar para a playlist. */}
          <button
            onClick={toggleShuffleDestino}
            aria-pressed={destino === "celular" ? localShuffle : Boolean(state?.shuffle)}
            aria-label={(destino === "celular" ? localShuffle : state?.shuffle)
              ? "Aleatório ligado: tocar para voltar à sequência"
              : "Na sequência: tocar para as próximas em ordem aleatória"}
            className={`flex w-full items-center justify-center gap-2 rounded-lg border p-2.5 text-sm font-black ${
              (destino === "celular" ? localShuffle : state?.shuffle)
                ? "border-[#facc15] bg-[#facc15] text-black"
                : "border-white/20 text-zinc-100"
            }`}
          >
            <Shuffle size={16} />
            {(destino === "celular" ? localShuffle : state?.shuffle)
              ? "Aleatório ligado — toque para voltar à sequência"
              : "Na sequência — toque para aleatório"}
          </button>

          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-sm font-bold text-zinc-200">
              <Volume2 size={16} className="text-[#facc15]" /> Volume
            </span>
            <button aria-label="Diminuir volume"
              onClick={() => destino === "celular"
                ? changeLocalVolume(Math.max(0, localVolume - 10))
                : volumeAcademia((state?.volume ?? 40) - 10)}
              className="rounded-lg border border-white/20 p-2.5">
              <Minus size={16} />
            </button>
            <input aria-label={destino === "celular" ? "Volume da música neste celular" : "Volume da música na academia"}
              type="range" min={0} max={100}
              value={destino === "celular" ? localVolume : (state?.volume ?? 40)}
              onChange={(e) => destino === "celular"
                ? changeLocalVolume(Number(e.target.value))
                : volumeAcademia(Number(e.target.value))}
              className="min-w-0 flex-1 accent-[#facc15]" />
            <button aria-label="Aumentar volume"
              onClick={() => destino === "celular"
                ? changeLocalVolume(Math.min(100, localVolume + 10))
                : volumeAcademia((state?.volume ?? 40) + 10)}
              className="rounded-lg border border-white/20 p-2.5">
              <Plus size={16} />
            </button>
            <span className="w-10 text-right text-sm font-black text-[#facc15]">
              {destino === "celular" ? localVolume : (state?.volume ?? 40)}%
            </span>
          </div>

          <p className="text-[11px] font-semibold leading-snug text-zinc-400">
            Volume calibrado com as mensagens: 34% já toca alto e a mensagem
            continua um pouco acima, abaixando a música ao falar. 100% é o
            máximo do player; mais alto que isso, só no volume do
            computador/amplificador da academia.
          </p>

          {destino === "academia" && isReception && !state?.enabled && (
            <button onClick={() => void enableHere()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-2.5 text-sm font-black text-black">
              <Play size={16} /> Ligar a música neste computador
            </button>
          )}
          {destino === "academia" && state?.blocked && (
            <p className="rounded-lg bg-amber-400/10 p-2 text-xs font-bold text-amber-300">
              A recepção está ligada, mas o navegador de lá barrou o som. Na recepção, toque
              em MÚSICA e em “Ligar a música neste computador” uma vez; depois tudo pelo celular.
            </p>
          )}
          {destino === "academia" && !hasReception && !isReception && (
            <p className="text-xs text-amber-300">
              Recepção desligada: para tocar na academia, deixe o ALT aberto lá com a música
              ligada. No celular toca daqui mesmo.
            </p>
          )}
          {destino === "academia" && upcoming[0] && (
            <p className="truncate text-xs text-zinc-400">
              Em seguida na academia: <strong className="text-zinc-200">{upcoming[0].track.title}</strong>
            </p>
          )}
          {destino === "celular" && localQueue.length > 0 && (
            <p className="truncate text-xs text-zinc-400">
              Neste celular: <strong className="text-zinc-200">{localQueue[localIndex]?.title}</strong>
              {" "}({localIndex + 1} de {localQueue.length}) — não sai na academia.
            </p>
          )}
        </div>
      )}

      {tab === "playlists" && !openPlaylist && (
        <div className="space-y-2">
          <p className="text-xs text-zinc-400">
            Playlists da academia, as mesmas para todo mundo. Toque numa playlist para abrir
            e ver as músicas dela.
          </p>
          {!hasReception && (
            <p className="rounded-lg bg-amber-400/10 p-2 text-xs font-bold text-amber-300">
              Sem recepção agora: pode criar, renomear e excluir playlist e música daqui, e
              tocar no celular. Fica guardado no ALT e a recepção aplica quando abrir. Só
              tocar na academia precisa da recepção ligada.
            </p>
          )}
          {playlists.length === 0 && (
            <p className="rounded-lg bg-white/5 p-2 text-xs text-zinc-300">
              Nenhuma playlist agora. Crie uma abaixo e adicione músicas nela.
            </p>
          )}
          <ul className="max-h-80 space-y-1 overflow-y-auto pr-0.5">
            {playlists.map((playlist) => (
              <li key={playlist.id}>
                <button
                  onClick={() => {
                    setSelectedPlaylistId(playlist.id);
                    setOpenPlaylistId(playlist.id);
                    setRenameName(playlist.name);
                    setConfirmDeleteId("");
                  }}
                  aria-label={`Abrir playlist ${playlist.name}`}
                  className="flex w-full items-center gap-2 rounded-lg bg-white/5 p-3 text-left"
                >
                  <Music size={18} className="shrink-0 text-[#facc15]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-black">{playlist.name}</span>
                    <span className="block text-xs text-zinc-400">
                      {playlist.tracks.length
                        ? `${playlist.tracks.length} música(s)`
                        : "Sem músicas guardadas"}
                      {state?.activePlaylistId === playlist.id ? " · tocando esta na academia" : ""}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs font-black text-[#facc15]">
                    Abrir <ChevronRight size={16} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <input
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void createNewPlaylist(); }}
              placeholder="Nome da playlist nova (ex.: Muay Thai)"
              aria-label="Nome da playlist nova"
              className="min-w-0 flex-1 rounded-lg border border-white/15 bg-transparent p-2.5 text-sm outline-none"
            />
            <button
              onClick={() => void createNewPlaylist()}
              disabled={busy !== ""}
              className="flex items-center gap-1 rounded-lg bg-[#facc15] px-3 text-sm font-black text-black disabled:opacity-50"
            >
              <Plus size={16} /> Nova playlist
            </button>
          </div>
        </div>
      )}

      {tab === "playlists" && openPlaylist && (
        <div className="space-y-2">
          <button
            onClick={() => { setOpenPlaylistId(""); setConfirmDeleteId(""); }}
            className="flex items-center gap-1 rounded-lg border border-white/20 px-2.5 py-2 text-xs font-black"
          >
            <ArrowLeft size={15} /> Voltar para todas as playlists
          </button>
          <div>
            <p className="truncate text-base font-black">{openPlaylist.name}</p>
            <p className="text-xs text-zinc-400">
              {openPlaylist.tracks.length
                ? `${openPlaylist.tracks.length} música(s) nesta playlist`
                : "Sem músicas guardadas ainda"}
              {state?.activePlaylistId === openPlaylist.id ? " · tocando esta na academia" : ""}
            </p>
          </div>

          <div className="space-y-1.5 rounded-lg bg-white/5 p-2">
            <p className="text-xs font-black uppercase tracking-wide text-zinc-400">
              Tocar esta playlist
            </p>
            <p className="text-xs text-zinc-400">
              Toca {destino === "academia" ? "na academia" : "neste celular"}, conforme o
              destino escolhido no topo.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { order: "sequencia" as const, label: "Na sequência" },
                  { order: "aleatorio" as const, label: "Aleatório" },
                ]
              ).map(({ order, label }) => (
                <button
                  key={order}
                  onClick={() => void playPlaylist(openPlaylist, order)}
                  disabled={searching || busy !== ""}
                  aria-label={`Tocar playlist ${openPlaylist.name} ${label.toLowerCase()} ${destino === "academia" ? "na academia" : "neste celular"}`}
                  className="flex items-center justify-center gap-1 rounded-lg bg-[#facc15] px-2 py-2.5 text-sm font-black text-black disabled:opacity-50"
                >
                  {busy === `play-${openPlaylist.id}` ? (
                    <Loader2 className="animate-spin" size={15} />
                  ) : order === "aleatorio" ? (
                    <Shuffle size={15} />
                  ) : (
                    <Play size={15} />
                  )}
                  {label}
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={() => {
              setSelectedPlaylistId(openPlaylist.id);
              setTab("buscar");
            }}
            className="flex w-full items-center justify-center gap-1 rounded-lg border border-[#facc15]/60 p-2.5 text-sm font-black text-[#facc15]"
          >
            <ListPlus size={16} /> Adicionar música nesta playlist
          </button>
          {track && !openPlaylist.tracks.some((t) => t.id === track.id) && (
            <button
              onClick={() => void addToPlaylist(openPlaylist, track)}
              disabled={busy !== ""}
              className="flex w-full items-center justify-center gap-1 rounded-lg border border-white/20 p-2 text-xs font-bold disabled:opacity-50"
            >
              <ListPlus size={14} className="text-[#facc15]" />
              Adicionar a música que está tocando na academia
            </button>
          )}

          {openPlaylist.tracks.length === 0 ? (
            <p className="rounded-lg bg-white/5 p-2 text-xs text-zinc-300">
              Nenhuma música aqui ainda. Toque em "Adicionar música nesta playlist", ache a
              música e toque em "Adicionar nesta playlist".
            </p>
          ) : (
            <div className="max-h-72 space-y-1 overflow-y-auto pr-0.5">
              {openPlaylist.tracks.map((music, i) => (
                <div
                  key={music.id}
                  className={`flex items-center gap-2 rounded-lg bg-white/5 p-1.5 ${
                    music.id === lastAddedTrackId ? "ring-1 ring-emerald-400/70" : ""
                  }`}
                >
                  <span className="text-xs font-black text-[#facc15]">{i + 1}</span>
                  <img src={music.thumb} alt="" className="h-8 w-12 shrink-0 rounded object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{music.title}</span>
                    <span className="block truncate text-xs text-zinc-400">
                      {music.id === lastAddedTrackId
                        ? "Acabou de entrar nesta playlist"
                        : music.channel}
                    </span>
                  </span>
                  <button
                    aria-label={`Tocar ${destino === "academia" ? "na academia" : "neste celular"}: ${music.title}`}
                    onClick={() => playTrackDestino(music, openPlaylist.tracks, i)}
                    className="flex items-center gap-1 rounded-lg bg-[#facc15] px-2.5 py-1.5 text-xs font-black text-black"
                  >
                    <Play size={14} /> Tocar
                  </button>
                  <button
                    aria-label={`Excluir da playlist ${openPlaylist.name}: ${music.title}`}
                    onClick={() => void removeFromPlaylist(openPlaylist, music)}
                    disabled={busy !== ""}
                    className="flex items-center gap-1 rounded-lg border border-red-400/50 px-2 py-1.5 text-xs font-bold text-red-300 disabled:opacity-50"
                  >
                    <Trash2 size={14} /> Excluir
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5 rounded-lg bg-white/5 p-2">
            <p className="text-xs font-black uppercase tracking-wide text-zinc-400">
              Nome da playlist
            </p>
            <div className="flex gap-2">
              <input
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void renameWholePlaylist(openPlaylist); }}
                aria-label="Novo nome da playlist"
                className="min-w-0 flex-1 rounded-lg border border-white/15 bg-transparent p-2.5 text-sm outline-none"
              />
              <button
                onClick={() => void renameWholePlaylist(openPlaylist)}
                disabled={busy !== "" || renameName.trim().length < 2 || renameName.trim() === openPlaylist.name}
                className="flex items-center gap-1 rounded-lg border border-white/20 px-3 text-sm font-bold disabled:opacity-50"
              >
                <Pencil size={15} /> Renomear
              </button>
            </div>
            {confirmDeleteId === openPlaylist.id ? (
              <div className="rounded-lg bg-red-400/10 p-2">
                <p className="text-xs font-bold text-red-200">
                  Excluir a playlist {openPlaylist.name}
                  {openPlaylist.tracks.length
                    ? ` e as ${openPlaylist.tracks.length} música(s) guardadas nela`
                    : ""}
                  ? Vale para todo mundo e não volta sozinha.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    onClick={() => void deleteWholePlaylist(openPlaylist)}
                    disabled={busy !== ""}
                    className="rounded-lg bg-red-500 p-2 text-xs font-black text-white disabled:opacity-50"
                  >
                    {busy === `delete-${openPlaylist.id}` ? "Excluindo…" : "Sim, excluir playlist"}
                  </button>
                  <button
                    onClick={() => setConfirmDeleteId("")}
                    className="rounded-lg border border-white/20 p-2 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setConfirmDeleteId(openPlaylist.id)}
                aria-label={`Excluir playlist ${openPlaylist.name}`}
                className="flex w-full items-center justify-center gap-1 rounded-lg border border-red-400/50 p-2 text-xs font-bold text-red-300"
              >
                <Trash2 size={14} /> Excluir esta playlist
              </button>
            )}
          </div>
        </div>
      )}

      {tab === "buscar" && (
        <div className="space-y-2">
          <p className="text-sm font-black">Buscar música nova</p>
          <p className="-mt-1 text-xs text-zinc-400">
            Ache a música e toque em "Adicionar nesta playlist", ou toque direto no destino
            escolhido no topo (academia ou celular).
          </p>
          {openPlaylist && (
            <button
              onClick={() => setTab("playlists")}
              className="flex items-center gap-1 rounded-lg border border-white/20 px-2.5 py-2 text-xs font-black"
            >
              <ArrowLeft size={15} /> Voltar para a playlist {openPlaylist.name}
            </button>
          )}
          {playlists.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs font-bold text-zinc-400">Adicionar em:</span>
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  onClick={() => setSelectedPlaylistId(pl.id)}
                  aria-pressed={selectedPlaylist?.id === pl.id}
                  className={`rounded-full px-2.5 py-1 text-xs font-black ${
                    selectedPlaylist?.id === pl.id
                      ? "bg-[#facc15] text-black"
                      : "border border-white/20 text-zinc-200"
                  }`}
                >
                  {pl.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-zinc-400">
              Nenhuma playlist ainda: crie uma em Playlists para poder adicionar músicas — pode
              criar daqui mesmo, sem a recepção ligada.
            </p>
          )}
          <div className="flex gap-2">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/15 px-3">
              <Search size={16} className="shrink-0 text-zinc-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void runSearch(query); }}
                placeholder="Nome da música"
                aria-label="Buscar música"
                className="w-full bg-transparent p-2.5 text-sm outline-none"
              />
            </label>
            <button
              onClick={() => void runSearch(query)}
              disabled={searching}
              className="rounded-lg border border-white/20 px-3 text-sm font-bold disabled:opacity-50"
            >
              {searching ? <Loader2 className="animate-spin" size={16} /> : "Buscar"}
            </button>
          </div>
          {results.length > 0 && (
            <ul className="max-h-72 space-y-1 overflow-y-auto pr-0.5">
              {results.map((result) => (
                <li key={result.id} className="rounded-lg bg-white/5 p-2">
                  <div className="flex items-center gap-2">
                    <img src={result.thumb} alt="" className="h-9 w-14 shrink-0 rounded object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold">{result.title}</span>
                      <span className="block truncate text-xs text-zinc-400">{result.channel}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      aria-label={`Tocar ${destino === "academia" ? "na academia" : "neste celular"}: ${result.title}`}
                      onClick={() => {
                        playTrackDestino(result);
                        if (destino === "academia") setTab("tocando");
                      }}
                      className="flex items-center gap-1 rounded-lg bg-[#facc15] px-2.5 py-1.5 text-xs font-black text-black"
                    >
                      <Play size={14} /> Tocar
                    </button>
                    <button
                      aria-label={`Colocar na fila ${destino === "academia" ? "da academia" : "deste celular"}: ${result.title}`}
                      onClick={() => queueTrackDestino(result)}
                      className="flex items-center gap-1 rounded-lg border border-white/20 px-2 py-1.5 text-xs font-bold"
                    >
                      <Plus size={14} /> Colocar na fila
                    </button>
                    {selectedPlaylist && (
                      <button
                        aria-label={`Adicionar na playlist ${selectedPlaylist.name}: ${result.title}`}
                        onClick={() => void addToPlaylist(selectedPlaylist, result)}
                        disabled={busy !== ""}
                        className="flex items-center gap-1 rounded-lg border border-[#facc15]/60 px-2 py-1.5 text-xs font-bold text-[#facc15] disabled:opacity-50"
                      >
                        {busy === `add-${result.id}` ? (
                          <Loader2 className="animate-spin" size={14} />
                        ) : (
                          <ListPlus size={14} />
                        )}
                        Adicionar nesta playlist
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "fila" && (
        <div className="space-y-1">
          <p className="text-sm font-black">Fila da academia</p>
          <p className="text-xs text-zinc-400">
            O que vai tocar em seguida no alto-falante da academia, na ordem.
          </p>
          <p className="text-xs text-zinc-400">
            {track
              ? `Agora: ${track.title}${state ? ` · ${state.index + 1} de ${state.queue.length}` : ""}`
              : "Nada tocando ainda. Toque numa playlist."}
          </p>
          {upcoming.length === 0 && track && (
            <p className="text-xs text-zinc-400">
              Nenhuma música depois desta. Coloque uma na fila em Buscar.
            </p>
          )}
          <ul className="max-h-64 space-y-1 overflow-y-auto pr-0.5">
            {upcoming.map(({ track: next, queueIndex }, i) => (
              <li
                key={`${next.id}-${queueIndex}`}
                className="flex items-center gap-2 rounded-lg bg-white/5 p-2"
              >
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
        </div>
      )}
    </div>
  );
}

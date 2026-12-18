// Playlists da academia: uma só, compartilhada.
//
// As playlists são as mesmas para todo mundo: qualquer professor logado e o
// administrador incluem e excluem músicas pelo celular ou na recepção, e
// quem mexer vale para todos os aparelhos.
//
// Montar playlist NÃO depende da recepção conectada: cada alteração
// (criar playlist, adicionar/excluir música, excluir playlist) fica
// guardada na hora no banco do ALT, no registro interno da equipe
// (comunicados com marcador admin, que o aluno nunca vê — mesmo caminho
// do registro de check-in de parceiro, sem migração). O celular já mostra
// a alteração na lista; quando a recepção abrir, ela lê as alterações
// guardadas, aplica nas playlists dela sem perder nem duplicar e guarda
// uma foto completa (snapshot) confirmando o resultado. Só TOCAR a
// música precisa da recepção ligada, porque é lá que o som sai.

export interface MusicTrack {
  id: string;
  title: string;
  channel: string;
  thumb: string;
}

export interface GymPlaylist {
  id: string;
  name: string;
  /** Busca usada para encher a playlist na primeira vez que ela toca. */
  searchTerm?: string;
  tracks: MusicTrack[];
  updatedBy: string;
}

export interface MusicState {
  enabled: boolean;
  queue: MusicTrack[];
  index: number;
  playing: boolean;
  volume: number;
  updatedBy: string;
  at: number;
  playlists: GymPlaylist[];
  activePlaylistId: string;
  /**
   * true depois que as playlists padrão já foram criadas uma vez. Sem isso,
   * excluir todas (sertanejo, funk etc.) faria as padrão voltarem sozinhas
   * na próxima abertura — lista vazia de propósito tem que ser respeitada.
   */
  playlistsInitialized?: boolean;
}

/** As playlists que já existiam como atalhos, agora de verdade. */
export const DEFAULT_PLAYLISTS: GymPlaylist[] = [
  { id: "treino-academia", name: "Treino academia", searchTerm: "playlist treino academia", tracks: [], updatedBy: "" },
  { id: "sertanejo", name: "Sertanejo universitário", searchTerm: "sertanejo universitário", tracks: [], updatedBy: "" },
  { id: "funk-treino", name: "Funk treino", searchTerm: "funk treino", tracks: [], updatedBy: "" },
  { id: "rock-treino", name: "Rock treino", searchTerm: "rock treino", tracks: [], updatedBy: "" },
];

export function ensurePlaylists(state: MusicState): MusicState {
  if (Array.isArray(state.playlists) && state.playlists.length > 0) {
    return {
      ...state,
      activePlaylistId: state.activePlaylistId ?? "",
      playlistsInitialized: true,
    };
  }
  // Lista vazia já inicializada = ele excluiu todas de propósito.
  // Não recria as padrão.
  if (state.playlistsInitialized) {
    return { ...state, playlists: [], activePlaylistId: state.activePlaylistId ?? "" };
  }
  return {
    ...state,
    playlists: DEFAULT_PLAYLISTS.map((p) => ({ ...p, tracks: [...p.tracks] })),
    activePlaylistId: state.activePlaylistId ?? "",
    playlistsInitialized: true,
  };
}

export function createPlaylist(
  playlists: GymPlaylist[],
  playlist: { id: string; name: string },
  by: string,
): GymPlaylist[] {
  const name = playlist.name.trim();
  if (!name || playlists.some((p) => p.id === playlist.id)) return playlists;
  if (playlists.some((p) => p.name.toLowerCase() === name.toLowerCase())) return playlists;
  return [...playlists, { id: playlist.id, name, tracks: [], updatedBy: by }];
}

/**
 * Inclui a música na playlist (sem duplicar). Vale para todo mundo.
 * Playlist que não existe (excluída) NÃO é recriada: um aparelho atrasado
 * adicionando nela não pode ressuscitar a playlist que ele excluiu.
 */
export function addTrackToPlaylist(
  playlists: GymPlaylist[],
  playlistId: string,
  track: MusicTrack,
  by: string,
): GymPlaylist[] {
  if (!playlists.some((p) => p.id === playlistId)) return playlists;
  return playlists.map((p) => {
    if (p.id !== playlistId) return p;
    if (p.tracks.some((t) => t.id === track.id)) return p;
    return { ...p, tracks: [...p.tracks, track], updatedBy: by };
  });
}

/** Exclui a música da playlist. Vale para todo mundo. */
export function removeTrackFromPlaylist(
  playlists: GymPlaylist[],
  playlistId: string,
  trackId: string,
  by: string,
): GymPlaylist[] {
  return playlists.map((p) =>
    p.id === playlistId
      ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId), updatedBy: by }
      : p,
  );
}

/** Exclui a playlist inteira. Vale para todo mundo e não volta sozinha. */
export function deletePlaylist(playlists: GymPlaylist[], playlistId: string): GymPlaylist[] {
  return playlists.filter((p) => p.id !== playlistId);
}

/**
 * Exclui uma música da fila (o que vai tocar em seguida). Se a excluída é
 * a que está tocando, a fila anda para a próxima; a tela só oferece excluir
 * as próximas, então a música atual nunca é cortada sem querer.
 */
export function removeFromQueue(state: MusicState, queueIndex: number): MusicState {
  if (queueIndex < 0 || queueIndex >= state.queue.length) return state;
  const queue = state.queue.filter((_, i) => i !== queueIndex);
  let index = state.index;
  if (queueIndex < state.index) index = state.index - 1;
  if (index >= queue.length) index = Math.max(0, queue.length - 1);
  return {
    ...state,
    queue,
    index,
    playing: queue.length > 0 ? state.playing : false,
  };
}

/** Músicas que ainda vão tocar, na ordem. */
export function upcomingQueue(state: MusicState): { track: MusicTrack; queueIndex: number }[] {
  return state.queue
    .map((track, queueIndex) => ({ track, queueIndex }))
    .filter(({ queueIndex }) => queueIndex > state.index);
}

// ---------------------------------------------------------------------------
// Diário de alterações da playlist (guardado no banco do ALT).
//
// Cada mexida é uma operação com identificação própria. Aplicar a mesma
// operação duas vezes não duplica nada: criar confere id/nome, adicionar
// confere a música, excluir o que já saiu não faz nada. A recepção anota
// quais operações já aplicou e, depois de aplicar as que chegaram com ela
// desligada, guarda um "snapshot" com as playlists completas — é a foto
// que confirma para todo mundo como ficou, inclusive o que já existia só
// no computador dela antes deste diário.
// ---------------------------------------------------------------------------

export type PlaylistOp =
  | {
      v: 1; id: string; at: number; by: string; kind: "snapshot";
      playlists: GymPlaylist[]; playlistsInitialized: boolean;
    }
  | { v: 1; id: string; at: number; by: string; kind: "create"; playlistId: string; name: string }
  | { v: 1; id: string; at: number; by: string; kind: "add"; playlistId: string; track: MusicTrack }
  | { v: 1; id: string; at: number; by: string; kind: "remove"; playlistId: string; trackId: string }
  | { v: 1; id: string; at: number; by: string; kind: "delete"; playlistId: string }
  | { v: 1; id: string; at: number; by: string; kind: "fill"; playlistId: string; tracks: MusicTrack[] };

export interface PlaylistsSnapshot {
  playlists: GymPlaylist[];
  playlistsInitialized: boolean;
}

/** Título do registro interno no banco (comunicados). */
export const PLAYLIST_LOG_TITLE = "Playlist da academia";

export function newPlaylistOpId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch { /* segue para o reserva abaixo */ }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Corpo do registro interno: marcador admin (aluno nunca vê) + a operação.
 * Ex.: [[ALT_MSG:admin]] [[ALT_PLAYLIST]] {"v":1,"kind":"create",...}
 */
export function playlistOpBody(op: PlaylistOp): string {
  return `[[ALT_MSG:admin]] [[ALT_PLAYLIST]] ${JSON.stringify(op)}`;
}

const PLAYLIST_OP_RE = /\[\[ALT_PLAYLIST\]\]\s*(\{.*\})\s*$/s;

export function parsePlaylistOp(body: string | null | undefined): PlaylistOp | null {
  const m = (body ?? "").match(PLAYLIST_OP_RE);
  if (!m) return null;
  try {
    const op = JSON.parse(m[1]) as PlaylistOp;
    if (!op || op.v !== 1 || typeof op.id !== "string" || typeof op.kind !== "string") return null;
    return op;
  } catch {
    return null;
  }
}

/** Aplica uma operação. Idempotente: aplicar de novo não duplica. */
export function applyPlaylistOp(current: PlaylistsSnapshot, op: PlaylistOp): PlaylistsSnapshot {
  switch (op.kind) {
    case "snapshot":
      return {
        playlists: Array.isArray(op.playlists) ? op.playlists : [],
        playlistsInitialized: Boolean(op.playlistsInitialized),
      };
    case "create":
      return {
        playlists: createPlaylist(current.playlists, { id: op.playlistId, name: op.name }, op.by),
        playlistsInitialized: true,
      };
    case "add":
      return {
        playlists: addTrackToPlaylist(current.playlists, op.playlistId, op.track, op.by),
        playlistsInitialized: true,
      };
    case "remove":
      return {
        playlists: removeTrackFromPlaylist(current.playlists, op.playlistId, op.trackId, op.by),
        playlistsInitialized: true,
      };
    case "delete":
      return {
        playlists: deletePlaylist(current.playlists, op.playlistId),
        playlistsInitialized: true,
      };
    case "fill": {
      // Primeira vez que a playlist toca: a busca enche e fica guardada.
      // Se já tem música, só completa com as que faltam, sem duplicar.
      if (!current.playlists.some((p) => p.id === op.playlistId)) {
        return { ...current, playlistsInitialized: true };
      }
      return {
        playlists: current.playlists.map((p) => {
          if (p.id !== op.playlistId) return p;
          const missing = op.tracks.filter((t) => !p.tracks.some((x) => x.id === t.id));
          return missing.length
            ? { ...p, tracks: [...p.tracks, ...missing], updatedBy: op.by }
            : p;
        }),
        playlistsInitialized: true,
      };
    }
  }
}

/**
 * Reconstrói as playlists a partir do diário guardado no banco, na ordem
 * em que as alterações foram feitas. Sem nenhuma foto da recepção ainda,
 * parte das playlists padrão (as mesmas que a recepção cria ao abrir) e
 * aplica as alterações — assim o celular monta playlist mesmo antes de a
 * recepção abrir pela primeira vez depois desta atualização.
 */
export function reconstructPlaylists(ops: PlaylistOp[]): PlaylistsSnapshot & { hasSnapshot: boolean } {
  let current: PlaylistsSnapshot = {
    playlists: DEFAULT_PLAYLISTS.map((p) => ({ ...p, tracks: [...p.tracks] })),
    playlistsInitialized: true,
  };
  let hasSnapshot = false;
  for (const op of ops) {
    if (op.kind === "snapshot") hasSnapshot = true;
    current = applyPlaylistOp(current, op);
    // Foto vazia sem inicializar = ainda não existia nada: valem as padrão.
    if (op.kind === "snapshot" && current.playlists.length === 0 && !current.playlistsInitialized) {
      current = {
        playlists: DEFAULT_PLAYLISTS.map((p) => ({ ...p, tracks: [...p.tracks] })),
        playlistsInitialized: true,
      };
    }
  }
  return { ...current, hasSnapshot };
}

/** A alteração já aparece nesta lista de playlists? */
export function playlistOpReflected(playlists: GymPlaylist[], op: PlaylistOp): boolean {
  switch (op.kind) {
    case "snapshot":
      return true;
    case "create":
      return playlists.some((p) => p.id === op.playlistId);
    case "add": {
      const playlist = playlists.find((p) => p.id === op.playlistId);
      return !playlist || playlist.tracks.some((t) => t.id === op.track.id);
    }
    case "remove": {
      const playlist = playlists.find((p) => p.id === op.playlistId);
      return !playlist || !playlist.tracks.some((t) => t.id === op.trackId);
    }
    case "delete":
      return !playlists.some((p) => p.id === op.playlistId);
    case "fill": {
      const playlist = playlists.find((p) => p.id === op.playlistId);
      return !playlist || op.tracks.every((t) => playlist.tracks.some((x) => x.id === t.id));
    }
  }
}

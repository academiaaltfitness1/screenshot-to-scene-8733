// Playlists da academia: uma só, compartilhada.
//
// As playlists ficam guardadas no computador da recepção (onde a música
// toca) e são as mesmas para todo mundo: qualquer professor logado e o
// administrador incluem e excluem músicas pelo celular ou na recepção, e
// quem mexer vale para todos os aparelhos na hora.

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

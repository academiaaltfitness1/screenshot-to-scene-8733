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
  /** true = próximas em ordem aleatória; false = na sequência da playlist. */
  shuffle?: boolean;
  /** Ordem original (na sequência) da fila, para voltar do aleatório
   *  sem parar a música que está tocando. */
  baseQueue?: MusicTrack[];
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
  /** true quando o navegador da recepção bloqueou o som (autoplay):
   *  a tela avisa para tocar em "Ligar a música neste computador" lá,
   *  em vez de fingir que está tocando na academia. */
  blocked?: boolean;
}

/**
 * Volume real do player do YouTube a partir do volume mostrado na tela.
 * O YouTube embutido aceita no máximo 100 e o áudio de outro site não
 * passa pelo amplificador do navegador: acima de 100 não existe ganho
 * de verdade dentro do ALT (para mais alto que o máximo, só o volume do
 * Windows/amplificador da recepção). O que dá para fazer de verdade é
 * a curva: nas posições reduzidas o som sai bem mais alto que antes
 * (50 na tela = 68 no player, 70 = 82), então dá para trabalhar com o
 * controle reduzido e ainda ter folga para aumentar até o máximo real.
 * Durante a mensagem falada, abaixa para um quarto e volta ao mesmo ponto.
 */
export function playerVolumeFor(displayVolume: number, ducked = false): number {
  const display = Math.min(100, Math.max(0, Number.isFinite(displayVolume) ? displayVolume : 0));
  if (display <= 0) return 0;
  const real = Math.round(100 * Math.pow(display / 100, 0.55));
  return ducked ? Math.round(real * 0.25) : real;
}

/** Tempo da música para a barra do player minimizado (ex.: 1:05). */
export function formatTrackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Ponto escolhido ao arrastar a barra, sempre dentro da música. */
export function clampSeekTime(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds)) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return Math.max(0, seconds);
  return Math.min(duration, Math.max(0, seconds));
}

/** As playlists que já existiam como atalhos, agora de verdade. */
export const DEFAULT_PLAYLISTS: GymPlaylist[] = [
  { id: "treino-academia", name: "Treino academia", searchTerm: "playlist treino academia", tracks: [], updatedBy: "" },
  { id: "sertanejo", name: "Sertanejo universitário", searchTerm: "sertanejo universitário", tracks: [], updatedBy: "" },
  { id: "funk-treino", name: "Funk treino", searchTerm: "funk treino", tracks: [], updatedBy: "" },
  { id: "rock-treino", name: "Rock treino", searchTerm: "rock treino", tracks: [], updatedBy: "" },
];

const seedTrack = (id: string, title: string, channel: string): MusicTrack => ({
  id, title, channel, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
});

/**
 * Playlists prontas dos estilos que tocam muito na academia, já cheias de
 * músicas de verdade. Entram uma vez só, para todo mundo (professor e
 * administrador): depois ele inclui, exclui música, renomeia ou exclui a
 * playlist inteira — excluída não volta sozinha (o diário guarda a
 * exclusão e a recepção registra a entrada das prontas uma única vez).
 */

/**
 * Mais músicas dos estilos que tocam na academia (pedido de 2026-12-19:
 * mais rap maromba, rock pesado e eletrônico). Entram nas playlists
 * prontas de todo mundo uma vez só, pelo registro "seed-extra" do diário;
 * quem já tinha a playlist recebe as novas sem duplicar, e playlist
 * excluída não volta por causa delas.
 */
export const SEED_EXTRA_BATCH = "2026-12-19-mais-musicas";
export const SEED_EXTRA_TRACKS: Record<string, MusicTrack[]> = {
  "rock-pesado-metal": [
    seedTrack("l482T0yNkeo", "AC/DC - Highway To Hell", "AC/DC"),
    seedTrack("o1tj2zJ2Wvg", "Guns N' Roses - Welcome To The Jungle", "Guns N' Roses"),
    seedTrack("tAGnKpE4NCI", "Metallica - Nothing Else Matters", "Metallica"),
    seedTrack("Gd9OhYroLN0", "Linkin Park - Crawling", "Linkin Park"),
    seedTrack("6fVE8kSM43I", "Slipknot - Duality", "Slipknot"),
    seedTrack("StZcUAPRRac", "Rammstein - Sonne", "Rammstein"),
    seedTrack("iywaBOMvYLI", "System Of A Down - Toxicity", "System Of A Down"),
    seedTrack("3moLkjvhEu0", "Disturbed - Stricken", "Disturbed"),
  ],
  "hip-hop-rap-maromba": [
    seedTrack("XbGs_qK2PQA", "Eminem - Rap God", "Eminem"),
    seedTrack("YVkUvmDQ3HY", "Eminem - Without Me", "Eminem"),
    seedTrack("SRcnnId15BA", "50 Cent - Candy Shop", "50 Cent"),
    seedTrack("NLZRYQMLDW4", "Kendrick Lamar - DNA.", "Kendrick Lamar"),
    seedTrack("0UjsXo9l6I8", "Jay-Z - Empire State Of Mind", "Jay-Z"),
    seedTrack("QK8mJJJvaes", "Macklemore & Ryan Lewis - Thrift Shop", "Macklemore"),
    seedTrack("UePtoxDhJSw", "Wiz Khalifa - Black And Yellow", "Wiz Khalifa"),
    seedTrack("3OnnDqH6Wj8", "Flo Rida - Good Feeling", "Flo Rida"),
    seedTrack("hHUbLv4ThOo", "Pitbull - Timber ft. Kesha", "Pitbull"),
  ],
  "eletronico-treino": [
    seedTrack("6Cp6mKbRTQY", "Avicii - Hey Brother", "Avicii"),
    seedTrack("dGghkjpNCQg", "Calvin Harris - Feel So Close", "Calvin Harris"),
    seedTrack("1-xGerv5FOk", "Alan Walker - Alone", "Alan Walker"),
    seedTrack("m7Bc3pLyij0", "Marshmello - Happier", "Marshmello"),
    seedTrack("FGBhQbmPwH8", "Daft Punk - One More Time", "Daft Punk"),
    seedTrack("yWEK4v9AVKQ", "Zedd - Stay", "Zedd"),
    seedTrack("Pgmx7z49OEk", "Kygo - Stole The Show", "Kygo"),
    seedTrack("RbVMiu4ubT0", "Martin Garrix - In The Name Of Love", "Martin Garrix"),
  ],
};

export const SEED_PLAYLISTS: GymPlaylist[] = [
  {
    id: "rock-pesado-metal",
    name: "Rock pesado / Metal",
    searchTerm: "metal treino pesado playlist",
    updatedBy: "",
    tracks: [
      seedTrack("CD-E-LDc384", "Metallica - Enter Sandman", "Metallica"),
      seedTrack("v2AC41dglnM", "AC/DC - Thunderstruck", "AC/DC"),
      seedTrack("pAgnJDJN4VA", "AC/DC - Back In Black", "AC/DC"),
      seedTrack("1w7OgIMMRc4", "Guns N' Roses - Sweet Child O' Mine", "Guns N' Roses"),
      seedTrack("eVTXPUF4Oz4", "Linkin Park - In The End", "Linkin Park"),
      seedTrack("kXYiU_JCYtU", "Linkin Park - Numb", "Linkin Park"),
      seedTrack("5abamRO41fE", "Slipknot - Psychosocial", "Slipknot"),
      seedTrack("W3q8Od5qJio", "Rammstein - Du Hast", "Rammstein"),
      seedTrack("AkFqg5wAuFk", "Pantera - Walk", "Pantera"),
      seedTrack("09LTT0xwdfw", "Disturbed - Down With The Sickness", "Disturbed"),
      seedTrack("CSvFpBOe8eY", "System Of A Down - Chop Suey!", "System Of A Down"),
      seedTrack("jRGrNDV2mKc", "Korn - Freak On A Leash", "Korn"),
      seedTrack("bWXazVeyZTM", "Rage Against The Machine - Killing In The Name", "Rage Against The Machine"),
      seedTrack("0qanF-91aJo", "Black Sabbath - Paranoid", "Black Sabbath"),
      seedTrack("2G5rfPISIwo", "Iron Maiden - The Trooper", "Iron Maiden"),
      seedTrack("F_6IjeprfEs", "Sepultura - Roots Bloody Roots", "Sepultura"),
      ...SEED_EXTRA_TRACKS["rock-pesado-metal"],
    ],
  },
  {
    id: "rock-classico",
    name: "Rock clássico",
    searchTerm: "rock clássico playlist",
    updatedBy: "",
    tracks: [
      seedTrack("fJ9rUzIMcZQ", "Queen - Bohemian Rhapsody", "Queen"),
      seedTrack("QkF3oxziUI4", "Led Zeppelin - Stairway To Heaven", "Led Zeppelin"),
      seedTrack("YR5ApYxkU-U", "Pink Floyd - Another Brick In The Wall", "Pink Floyd"),
      seedTrack("EqPtz5qN7HM", "Eagles - Hotel California", "Eagles"),
      seedTrack("zUwEIt9ez7M", "Deep Purple - Smoke On The Water", "Deep Purple"),
      seedTrack("nrIPxlFzDi0", "The Rolling Stones - (I Can't Get No) Satisfaction", "The Rolling Stones"),
      seedTrack("45cYwDMibGo", "The Beatles - Come Together", "The Beatles"),
      seedTrack("h0ffIJ7ZO4U", "Dire Straits - Sultans Of Swing", "Dire Straits"),
      seedTrack("ZWijx_AgPiA", "Creedence Clearwater Revival - Fortunate Son", "Creedence Clearwater Revival"),
      seedTrack("lDK9QqIzhwk", "Bon Jovi - Livin' On A Prayer", "Bon Jovi"),
      seedTrack("89dGC8de0CA", "Aerosmith - Dream On", "Aerosmith"),
      seedTrack("n4RjJKxsamQ", "Scorpions - Wind Of Change", "Scorpions"),
      seedTrack("ujNeHIo7oTE", "U2 - With Or Without You", "U2"),
      seedTrack("eFjjO_lhf9c", "Bryan Adams - Summer Of '69", "Bryan Adams"),
    ],
  },
  {
    id: "hip-hop-rap-maromba",
    name: "Hip hop / Rap maromba",
    searchTerm: "rap maromba treino playlist",
    updatedBy: "",
    tracks: [
      seedTrack("_Yhyp-_hX2s", "Eminem - Lose Yourself", "Eminem"),
      seedTrack("ytQ5CYE1VZw", "Eminem - Till I Collapse", "Eminem"),
      seedTrack("VDvr08sCPOc", "Fort Minor - Remember The Name", "Fort Minor"),
      seedTrack("fGx6K90TmCI", "DMX - X Gon' Give It To Ya", "DMX"),
      seedTrack("5qm8PH4xAss", "50 Cent - In Da Club", "50 Cent"),
      seedTrack("PsO6ZnUZI0g", "Kanye West - Stronger", "Kanye West"),
      seedTrack("tvTRZJ-4EyI", "Kendrick Lamar - HUMBLE.", "Kendrick Lamar"),
      seedTrack("xpVfcZ0ZcFM", "Drake - God's Plan", "Drake"),
      seedTrack("6ONRf7h3Mdk", "Travis Scott - SICKO MODE", "Travis Scott"),
      seedTrack("2zNSgSzhBfM", "Macklemore & Ryan Lewis - Can't Hold Us", "Macklemore"),
      seedTrack("gG_dA32oH44", "Jay-Z & Kanye West - Ni**as In Paris", "Jay-Z"),
      seedTrack("5wBTdfAkqGU", "2Pac - California Love", "2Pac"),
      seedTrack("_JZom_gVfuw", "The Notorious B.I.G. - Juicy", "The Notorious B.I.G."),
      seedTrack("GtUVQei3nX4", "Snoop Dogg - Drop It Like It's Hot", "Snoop Dogg"),
      ...SEED_EXTRA_TRACKS["hip-hop-rap-maromba"],
    ],
  },
  {
    id: "eletronico-treino",
    name: "Eletrônico",
    searchTerm: "eletrônico treino academia playlist",
    updatedBy: "",
    tracks: [
      seedTrack("JRfuAukYTKg", "David Guetta - Titanium ft. Sia", "David Guetta"),
      seedTrack("ebXbLfLACGM", "Calvin Harris - Summer", "Calvin Harris"),
      seedTrack("IcrbM1l_BoI", "Avicii - Wake Me Up", "Avicii"),
      seedTrack("_ovdm2yX4bM", "Avicii - Levels", "Avicii"),
      seedTrack("gCYcHz2k5x0", "Martin Garrix - Animals", "Martin Garrix"),
      seedTrack("60ItHLz5WEA", "Alan Walker - Faded", "Alan Walker"),
      seedTrack("ALZHF5UqnU4", "Marshmello - Alone", "Marshmello"),
      seedTrack("YJVmu6yttiw", "Skrillex - Bangarang", "Skrillex"),
      seedTrack("5NV6Rdv1a3I", "Daft Punk - Get Lucky", "Daft Punk"),
      seedTrack("1y6smkh6c-0", "Swedish House Mafia - Don't You Worry Child", "Swedish House Mafia"),
      seedTrack("r7qovpFAGrQ", "Alok, Bruno Martini - Hear Me Now", "Alok"),
      seedTrack("IxxstCcJlsc", "Zedd - Clarity ft. Foxes", "Zedd"),
      seedTrack("9Sc-ir2UwGU", "Kygo - Firestone", "Kygo"),
      ...SEED_EXTRA_TRACKS["eletronico-treino"],
    ],
  },
];

export const SEED_PLAYLIST_IDS = new Set(SEED_PLAYLISTS.map((p) => p.id));

const clonePlaylist = (p: GymPlaylist): GymPlaylist => ({ ...p, tracks: [...p.tracks] });

/**
 * Completa a lista com as playlists prontas que ainda faltam, sem
 * duplicar e sem ressuscitar playlist pronta que ele excluiu.
 */
export function mergeSeedPlaylists(
  playlists: GymPlaylist[],
  deletedIds: ReadonlySet<string> = new Set(),
): GymPlaylist[] {
  const missing = SEED_PLAYLISTS.filter(
    (seed) => !deletedIds.has(seed.id) && !playlists.some((p) => p.id === seed.id),
  );
  return missing.length ? [...playlists, ...missing.map(clonePlaylist)] : playlists;
}

/** Se a playlist é uma das prontas e ainda não está na lista, ela entra. */
function materializeSeed(playlists: GymPlaylist[], playlistId: string): GymPlaylist[] {
  if (playlists.some((p) => p.id === playlistId)) return playlists;
  const seed = SEED_PLAYLISTS.find((p) => p.id === playlistId);
  return seed ? [...playlists, clonePlaylist(seed)] : playlists;
}

/** Renomeia a playlist. Vale para todo mundo; nome repetido não entra. */
export function renamePlaylist(
  playlists: GymPlaylist[],
  playlistId: string,
  name: string,
  by: string,
): GymPlaylist[] {
  const clean = name.trim();
  if (clean.length < 2) return playlists;
  if (
    playlists.some(
      (p) => p.id !== playlistId && p.name.toLowerCase() === clean.toLowerCase(),
    )
  ) {
    return playlists;
  }
  return playlists.map((p) =>
    p.id === playlistId ? { ...p, name: clean, updatedBy: by } : p,
  );
}

/** Ordem aleatória das músicas (cópia embaralhada, sem repetir). */
export function shuffleTracks(
  tracks: MusicTrack[],
  random: () => number = Math.random,
): MusicTrack[] {
  const shuffled = [...tracks];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  // Com mais de uma música, aleatório não pode sair igualzinho à sequência.
  if (
    shuffled.length > 1 &&
    shuffled.every((track, i) => track.id === tracks[i].id)
  ) {
    [shuffled[0], shuffled[1]] = [shuffled[1], shuffled[0]];
  }
  return shuffled;
}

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

/**
 * Alterna aleatório/sequência dali para frente, sem parar a música atual:
 * só as próximas mudam de ordem. Ligar embaralha as próximas; desligar
 * volta as próximas para a ordem original da playlist (baseQueue).
 * Músicas já tocadas e a atual ficam onde estão.
 */
export function setQueueShuffle(
  state: MusicState,
  shuffle: boolean,
  random: () => number = Math.random,
): MusicState {
  const baseQueue = state.baseQueue?.length ? state.baseQueue : state.queue;
  const pastAndCurrent = state.queue.slice(0, state.index + 1);
  const upcoming = state.queue.slice(state.index + 1);
  let nextUpcoming: MusicTrack[];
  if (shuffle) {
    nextUpcoming = shuffleTracks(upcoming, random);
  } else {
    // Volta para a sequência original. Cada ocorrência na base é usada
    // uma vez só (a mesma música pode estar duas vezes na fila); o que
    // não está na base (colocado na fila depois) fica no fim, na ordem.
    const used = new Set<number>();
    const inBase: MusicTrack[] = [];
    const notInBase: MusicTrack[] = [];
    for (const track of upcoming) {
      const at = baseQueue.findIndex((t, i) => t.id === track.id && !used.has(i));
      if (at >= 0) {
        used.add(at);
        inBase.push(track);
      } else {
        notInBase.push(track);
      }
    }
    inBase.sort((a, b) => {
      const pos = (t: MusicTrack) => baseQueue.findIndex((x) => x.id === t.id);
      return pos(a) - pos(b);
    });
    nextUpcoming = [...inBase, ...notInBase];
  }
  return {
    ...state,
    shuffle,
    baseQueue,
    queue: [...pastAndCurrent, ...nextUpcoming],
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
  | { v: 1; id: string; at: number; by: string; kind: "fill"; playlistId: string; tracks: MusicTrack[] }
  | { v: 1; id: string; at: number; by: string; kind: "rename"; playlistId: string; name: string }
  | { v: 1; id: string; at: number; by: string; kind: "seed"; playlists: GymPlaylist[] }
  | { v: 1; id: string; at: number; by: string; kind: "seed-extra"; batch: string; playlistId: string; tracks: MusicTrack[] };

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
        playlists: addTrackToPlaylist(
          materializeSeed(current.playlists, op.playlistId), op.playlistId, op.track, op.by,
        ),
        playlistsInitialized: true,
      };
    case "remove":
      return {
        playlists: removeTrackFromPlaylist(
          materializeSeed(current.playlists, op.playlistId), op.playlistId, op.trackId, op.by,
        ),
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
      const withSeed = materializeSeed(current.playlists, op.playlistId);
      if (!withSeed.some((p) => p.id === op.playlistId)) {
        return { ...current, playlistsInitialized: true };
      }
      return {
        playlists: withSeed.map((p) => {
          if (p.id !== op.playlistId) return p;
          const missing = op.tracks.filter((t) => !p.tracks.some((x) => x.id === t.id));
          return missing.length
            ? { ...p, tracks: [...p.tracks, ...missing], updatedBy: op.by }
            : p;
        }),
        playlistsInitialized: true,
      };
    }
    case "rename":
      return {
        playlists: renamePlaylist(
          materializeSeed(current.playlists, op.playlistId), op.playlistId, op.name, op.by,
        ),
        playlistsInitialized: true,
      };
    case "seed": {
      // Entrada das playlists prontas, uma vez só: só completa as que
      // faltam, sem duplicar e sem mexer nas que já existem.
      const missing = (Array.isArray(op.playlists) ? op.playlists : []).filter(
        (seed) => !current.playlists.some((p) => p.id === seed.id),
      );
      return {
        playlists: missing.length
          ? [...current.playlists, ...missing.map(clonePlaylist)]
          : current.playlists,
        playlistsInitialized: true,
      };
    }
    case "seed-extra": {
      // Músicas novas das playlists prontas: só completa a playlist que
      // já existe, sem duplicar. Playlist excluída NÃO volta por isto.
      if (!current.playlists.some((p) => p.id === op.playlistId)) {
        return { ...current, playlistsInitialized: true };
      }
      return {
        playlists: current.playlists.map((p) => {
          if (p.id !== op.playlistId) return p;
          const missing = (Array.isArray(op.tracks) ? op.tracks : []).filter(
            (t) => !p.tracks.some((x) => x.id === t.id),
          );
          return missing.length ? { ...p, tracks: [...p.tracks, ...missing] } : p;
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
  let hasSeedOp = false;
  const deletedIds = new Set<string>();
  for (const op of ops) {
    if (op.kind === "snapshot") hasSnapshot = true;
    if (op.kind === "seed") hasSeedOp = true;
    if (op.kind === "delete") deletedIds.add(op.playlistId);
    current = applyPlaylistOp(current, op);
    // Foto vazia sem inicializar = ainda não existia nada: valem as padrão.
    if (op.kind === "snapshot" && current.playlists.length === 0 && !current.playlistsInitialized) {
      current = {
        playlists: DEFAULT_PLAYLISTS.map((p) => ({ ...p, tracks: [...p.tracks] })),
        playlistsInitialized: true,
      };
    }
  }
  // Playlists prontas dos estilos da academia aparecem para todo mundo,
  // mesmo antes de a recepção registrar a entrada delas. Depois que a
  // recepção registra (op "seed"), o diário manda: excluída não volta.
  if (!hasSeedOp) {
    current = {
      ...current,
      playlists: mergeSeedPlaylists(current.playlists, deletedIds),
      playlistsInitialized: true,
    };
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
    case "rename": {
      const playlist = playlists.find((p) => p.id === op.playlistId);
      return !playlist || playlist.name === op.name.trim();
    }
    case "seed":
      return op.playlists.every((seed) => playlists.some((p) => p.id === seed.id));
    case "seed-extra": {
      const playlist = playlists.find((p) => p.id === op.playlistId);
      return !playlist || op.tracks.every((t) => playlist.tracks.some((x) => x.id === t.id));
    }
  }
}

/**
 * Comando de música repetido (o celular reenvia quando a confirmação
 * demora): a recepção executa uma vez só. Sem isto, reenviar "próxima"
 * pularia duas músicas e "tocar esta" duplicaria na fila.
 */
export function rememberMusicCommand(seen: string[], cmdId: string | undefined): boolean {
  if (!cmdId) return false;
  if (seen.includes(cmdId)) return true;
  seen.push(cmdId);
  if (seen.length > 100) seen.splice(0, seen.length - 100);
  return false;
}

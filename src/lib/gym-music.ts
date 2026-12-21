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
 * Windows/amplificador da recepção).
 *
 * Calibragem com as mensagens faladas (2026-12-21): a voz dele fica em
 * 370% e está boa — não mexer nela. A música em 34% na tela saía a 55
 * no player e ficava muito baixa perto da voz; subir o controle para
 * compensar estourava a mensagem. A curva abaixo sincroniza os dois:
 * 34 na tela = 85 no player, 50 = 92, 70 = 97, 100 = 100 (máximo
 * real). A mensagem continua um pouco acima da música e, ao falar,
 * a música abaixa para um quarto (ducking) e volta ao mesmo ponto.
 */
const VOLUME_CURVE: Array<[number, number]> = [
  [0, 0],
  [5, 25],
  [10, 45],
  [20, 65],
  [34, 85],
  [50, 92],
  [70, 97],
  [85, 99],
  [100, 100],
];
export function playerVolumeFor(displayVolume: number, ducked = false): number {
  const display = Math.min(100, Math.max(0, Number.isFinite(displayVolume) ? displayVolume : 0));
  if (display <= 0) return 0;
  let real = 100;
  for (let i = 1; i < VOLUME_CURVE.length; i++) {
    const [x1, y1] = VOLUME_CURVE[i];
    if (display <= x1) {
      const [x0, y0] = VOLUME_CURVE[i - 1];
      real = Math.round(y0 + ((y1 - y0) * (display - x0)) / (x1 - x0));
      break;
    }
  }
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


/**
 * Repertório bem maior (pedido de 2026-12-21): playlist nova de rave
 * eletrônica e muito mais rock pesado/metal, hip hop/rap maromba e
 * eletrônico. Só rock, eletrônico/rave e hip hop/rap — nada de funk,
 * sertanejo ou samba. Entram uma vez só pelo registro "seed-extra"
 * deste lote, sem duplicar e sem ressuscitar playlist excluída.
 * Vídeo bloqueado para tocar embutido pula para a próxima no player.
 */
export const SEED_EXTRA2_BATCH = "2026-12-21-rave-e-repertorio-maior";
export const SEED_EXTRA2_TRACKS: Record<string, MusicTrack[]> = {
  "rock-pesado-metal": [
      seedTrack("hTWKbfoikeg", "Nirvana - Smells Like Teen Spirit", "Nirvana"),
      seedTrack("eBG7P-K-r1Y", "Foo Fighters - Everlong", "Foo Fighters"),
      seedTrack("YlUKcNNmywk", "Red Hot Chili Peppers - Californication", "Red Hot Chili Peppers"),
      seedTrack("v2H4l9RpkwM", "Linkin Park - Breaking The Habit", "Linkin Park"),
      seedTrack("zUzd9KyIDrM", "System Of A Down - B.Y.O.B.", "System Of A Down"),
      seedTrack("DelhLppPSxY", "Avenged Sevenfold - Hail To The King", "Avenged Sevenfold"),
      seedTrack("o_l4Ab5FRwM", "Five Finger Death Punch - Wrong Side Of Heaven", "Five Finger Death Punch"),
      seedTrack("DWaB4PXCwFU", "Breaking Benjamin - The Diary Of Jane", "Breaking Benjamin"),
      seedTrack("u9Dg-g7t2l4", "Disturbed - The Sound Of Silence", "Disturbed"),
      seedTrack("A8MO7fkZc5o", "Metallica - Sad But True", "Metallica"),
      seedTrack("-Tdu4uKSZ3M", "Iron Maiden - Fear Of The Dark", "Iron Maiden"),
      seedTrack("nM__lPTWThU", "Judas Priest - Painkiller", "Judas Priest"),
      seedTrack("3mbvWn1EY6g", "Motorhead - Ace Of Spades", "Motorhead"),
      seedTrack("tMDFv5m18Pw", "Ozzy Osbourne - Crazy Train", "Ozzy Osbourne"),
      seedTrack("5s7_WbiR79E", "Black Sabbath - Iron Man", "Black Sabbath"),
      seedTrack("i97OkCXwotE", "Pantera - Cowboys From Hell", "Pantera"),
      seedTrack("vfpgpf6QVnI", "Megadeth - Symphony Of Destruction", "Megadeth"),
      seedTrack("z8ZqFlw6hYg", "Slayer - Raining Blood", "Slayer"),
      seedTrack("Rbm6GXllBiw", "Guns N' Roses - Paradise City", "Guns N' Roses"),
      seedTrack("etAIpkdhU9Q", "AC/DC - Hells Bells", "AC/DC"),
      seedTrack("CSJXle3LP_Q", "Korn - Coming Undone", "Korn"),
      seedTrack("WPpDyIJdasg", "Deftones - Change (In The House Of Flies)", "Deftones"),
      seedTrack("ZpUYjpKg9KY", "Limp Bizkit - Break Stuff", "Limp Bizkit"),
      seedTrack("3L4YrGaR8E4", "Rage Against The Machine - Bulls On Parade", "Rage Against The Machine"),
      seedTrack("QJJYpsA5tv8", "Bring Me The Horizon - Can You Feel My Heart", "Bring Me The Horizon"),
      seedTrack("VqoyKzgkqR4", "Ghost - Square Hammer", "Ghost"),
  ],
  "hip-hop-rap-maromba": [
      seedTrack("S9bCLPwzSC0", "Eminem - Mockingbird", "Eminem"),
      seedTrack("j5-yKhDd64s", "Eminem - Not Afraid", "Eminem"),
      seedTrack("9XvXF1LrWgA", "Eminem - Godzilla ft. Juice WRLD", "Eminem"),
      seedTrack("_CL6n0FJZpk", "Dr. Dre - Still D.R.E. ft. Snoop Dogg", "Dr. Dre"),
      seedTrack("Wa5B22KAkEk", "Snoop Dogg & Wiz Khalifa - Young, Wild & Free", "Snoop Dogg"),
      seedTrack("Z-48u_uWMHY", "Kendrick Lamar - Alright", "Kendrick Lamar"),
      seedTrack("uxpDa-c-4Mc", "Drake - Hotline Bling", "Drake"),
      seedTrack("DRsWd7P9IAE", "Drake - In My Feelings", "Drake"),
      seedTrack("Dst9gZkq1a8", "Travis Scott - Goosebumps", "Travis Scott"),
      seedTrack("UceaB4D0jpo", "Post Malone - Rockstar ft. 21 Savage", "Post Malone"),
      seedTrack("wXhTHyIgQ_U", "Post Malone - Circles", "Post Malone"),
      seedTrack("PEGccV-NOm8", "Cardi B - Bodak Yellow", "Cardi B"),
      seedTrack("S-sJp1FfG7Q", "Migos - Bad And Boujee ft. Lil Uzi Vert", "Migos"),
      seedTrack("7ysFgElQtjI", "Lil Nas X - Old Town Road ft. Billy Ray Cyrus", "Lil Nas X"),
      seedTrack("WwoM5fLITfk", "Jay-Z - 99 Problems", "Jay-Z"),
      seedTrack("6vwNcNOTVzY", "Kanye West - Gold Digger ft. Jamie Foxx", "Kanye West"),
      seedTrack("L53gjP-TtGE", "Kanye West - Power", "Kanye West"),
      seedTrack("UKjj4hk0pV4", "Nas - N.Y. State Of Mind", "Nas"),
      seedTrack("41qC3w3UUkU", "2Pac - Hit 'Em Up", "2Pac"),
      seedTrack("glEiPXAYE-U", "The Notorious B.I.G. - Hypnotize", "The Notorious B.I.G."),
      seedTrack("PBwAxmrE194", "Wu-Tang Clan - C.R.E.A.M.", "Wu-Tang Clan"),
      seedTrack("PWgvGjAhvIw", "Outkast - Hey Ya!", "Outkast"),
      seedTrack("VYOjWnS4cMY", "Childish Gambino - This Is America", "Childish Gambino"),
      seedTrack("uUjIA3Rt7gk", "Flo Rida - My House", "Flo Rida"),
      seedTrack("EPo5wWmKEaI", "Pitbull - Give Me Everything ft. Ne-Yo", "Pitbull"),
      seedTrack("GGXzlRoNtHU", "DJ Khaled - All I Do Is Win", "DJ Khaled"),
      seedTrack("fnlJw9H0xAM", "NF - The Search", "NF"),
      seedTrack("z5rRZdiu1UE", "Beastie Boys - Sabotage", "Beastie Boys"),
      seedTrack("ThlhSnRk21E", "DMX - Ruff Ryders Anthem", "DMX"),
      seedTrack("vimZj8HW0Kg", "LL Cool J - Mama Said Knock You Out", "LL Cool J"),
      seedTrack("h4UqMyldS7Q", "Ice Cube - It Was A Good Day", "Ice Cube"),
      seedTrack("Kbj2Zss-5GY", "A$AP Rocky - Praise The Lord", "A$AP Rocky"),
      seedTrack("xvZqHgFz51I", "Future - Mask Off", "Future"),
      seedTrack("_YzD9KW82sk", "Lil Baby & Gunna - Drip Too Hard", "Lil Baby"),
  ],
  "eletronico-treino": [
      seedTrack("jUe8uoKdHao", "David Guetta - Without You ft. Usher", "David Guetta"),
      seedTrack("5dbEhBKGOtY", "David Guetta - Play Hard ft. Ne-Yo, Akon", "David Guetta"),
      seedTrack("6ACl8s_tBzE", "Calvin Harris - Blame ft. John Newman", "Calvin Harris"),
      seedTrack("kOkQ4T5WO9E", "Calvin Harris - This Is What You Came For ft. Rihanna", "Calvin Harris"),
      seedTrack("cHHLHGNpQUk", "Avicii - Waiting For Love", "Avicii"),
      seedTrack("UtF6Jej8yb4", "Avicii - The Nights", "Avicii"),
      seedTrack("jzD_yyEcp0M", "Marshmello & Anne-Marie - Friends", "Marshmello"),
      seedTrack("2i2khp_npdE", "Alan Walker - Sing Me To Sleep", "Alan Walker"),
      seedTrack("M-P4QBt-FWw", "Alan Walker - Darkside ft. Au/Ra, Tomine Harket", "Alan Walker"),
      seedTrack("gAjR4_CbPpQ", "Daft Punk - Harder, Better, Faster, Stronger", "Daft Punk"),
      seedTrack("WSeNSzJ2-Jw", "Skrillex - Scary Monsters And Nice Sprites", "Skrillex"),
      seedTrack("2cXDgFwE13g", "Skrillex - First Of The Year (Equinox)", "Skrillex"),
      seedTrack("iw4oRym4HSM", "Zedd - Spectrum ft. Matthew Koma", "Zedd"),
      seedTrack("D5drYkLiLI8", "Kygo & Selena Gomez - It Ain't Me", "Kygo"),
      seedTrack("e2vBLd5Egnk", "Martin Garrix & Dua Lipa - Scared To Be Lonely", "Martin Garrix"),
      seedTrack("Lpjcm1F8tY8", "Martin Garrix - High On Life ft. Bonn", "Martin Garrix"),
      seedTrack("CFF0mV24WCY", "Tiesto - Red Lights", "Tiesto"),
      seedTrack("nCgQDjiotG0", "Tiesto - The Business", "Tiesto"),
      seedTrack("mfJhMfOPWdE", "Armin van Buuren - Blah Blah Blah", "Armin van Buuren"),
      seedTrack("PT2_F-1esPk", "The Chainsmokers - Closer ft. Halsey", "The Chainsmokers"),
      seedTrack("Io0fBr1XBUA", "The Chainsmokers - Don't Let Me Down ft. Daya", "The Chainsmokers"),
      seedTrack("YqeW9_5kURI", "Major Lazer - Lean On ft. MO, DJ Snake", "Major Lazer"),
      seedTrack("HMUDVMiITOU", "DJ Snake & Lil Jon - Turn Down For What", "DJ Snake"),
      seedTrack("m-M1AtrxztU", "Clean Bandit - Rather Be ft. Jess Glynne", "Clean Bandit"),
      seedTrack("VjHMDlAPMUw", "Lost Frequencies - Are You With Me", "Lost Frequencies"),
      seedTrack("RhghZPu0UtY", "Meduza - Piece Of Your Heart ft. Goodboys", "Meduza"),
      seedTrack("nYh-n7EOtMA", "Regard - Ride It", "Regard"),
  ],
};

export const RAVE_PLAYLIST: GymPlaylist = {
  id: "rave-eletronica",
  name: "Rave eletrônica",
  searchTerm: "rave eletrônica psytrance treino playlist",
  updatedBy: "",
  tracks: [
      seedTrack("y6120QOlsfU", "Darude - Sandstorm", "Darude"),
      seedTrack("CC5ca6Hsb2Q", "Robert Miles - Children", "Robert Miles"),
      seedTrack("P8JEm4d6Wu4", "Faithless - Insomnia", "Faithless"),
      seedTrack("iTFrCbQGyvM", "Underworld - Born Slippy .NUXX", "Underworld"),
      seedTrack("wmin5WkOuPw", "The Prodigy - Firestarter", "The Prodigy"),
      seedTrack("16y1AkoZkmQ", "The Prodigy - Smack My Bitch Up", "The Prodigy"),
      seedTrack("6_PAHbqq-o4", "The Prodigy - Breathe", "The Prodigy"),
      seedTrack("iTxOKsyZ0Lw", "The Chemical Brothers - Block Rockin' Beats", "The Chemical Brothers"),
      seedTrack("tpKCqp9CALQ", "The Chemical Brothers - Hey Boy Hey Girl", "The Chemical Brothers"),
      seedTrack("Xu3FTEmN-eg", "The Chemical Brothers - Galvanize", "The Chemical Brothers"),
      seedTrack("F7jSp2xmmEE", "Fatboy Slim - Right Here, Right Now", "Fatboy Slim"),
      seedTrack("ruAi4VBoBSM", "Fatboy Slim - Praise You", "Fatboy Slim"),
      seedTrack("wCDIYvFmgW8", "Fatboy Slim - Weapon Of Choice", "Fatboy Slim"),
      seedTrack("_kE0pxRkMtQ", "Groove Armada - Superstylin'", "Groove Armada"),
      seedTrack("5rAOyh7YmEc", "Basement Jaxx - Where's Your Head At", "Basement Jaxx"),
      seedTrack("sFZjqVnWBhc", "Daft Punk - Da Funk", "Daft Punk"),
      seedTrack("6yP1tcy9a10", "ATB - 9PM (Till I Come)", "ATB"),
      seedTrack("Lgs9QUtWc3M", "Alice Deejay - Better Off Alone", "Alice Deejay"),
      seedTrack("68ugkg9RePc", "Eiffel 65 - Blue (Da Ba Dee)", "Eiffel 65"),
      seedTrack("iRA82xLsb_w", "Eric Prydz - Opus", "Eric Prydz"),
      seedTrack("qetW6R9Jxs4", "Eric Prydz - Call On Me", "Eric Prydz"),
      seedTrack("tKi9Z-f6qX4", "Deadmau5 - Strobe", "Deadmau5"),
      seedTrack("h7ArUgxtlJs", "Deadmau5 - Ghosts 'n' Stuff ft. Rob Swire", "Deadmau5"),
      seedTrack("gcejLp72iCE", "Knife Party - Internet Friends", "Knife Party"),
      seedTrack("e-IWRmpefzE", "Knife Party - Bonfire", "Knife Party"),
      seedTrack("04QpInkz9so", "Pendulum - Blood Sugar", "Pendulum"),
      seedTrack("hbe3CQamF8k", "Pendulum - Propane Nightmares", "Pendulum"),
      seedTrack("oABEGc8Dus0", "Rudimental - Feel The Love ft. John Newman", "Rudimental"),
      seedTrack("V5bYDhZBFLA", "Benny Benassi - Satisfaction", "Benny Benassi"),
      seedTrack("v0NSeysrDYw", "Bob Sinclar - Love Generation", "Bob Sinclar"),
      seedTrack("4G6QDNC4jPs", "Cascada - Everytime We Touch", "Cascada"),
      seedTrack("qXKd7uuehlw", "Basshunter - DotA", "Basshunter"),
      seedTrack("6Zbi0XmGtMw", "Vengaboys - We Like To Party", "Vengaboys"),
      seedTrack("9EcjWd-O4jI", "Technotronic - Pump Up The Jam", "Technotronic"),
      seedTrack("JYIaWeVL1JM", "Snap! - Rhythm Is A Dancer", "Snap!"),
      seedTrack("cvgUdrzGNys", "Culture Beat - Mr. Vain", "Culture Beat"),
      seedTrack("d73tiBBzvFM", "Ace Of Base - All That She Wants", "Ace Of Base"),
      seedTrack("mOYZaiDZ7BM", "Rednex - Cotton Eye Joe", "Rednex"),
      seedTrack("13EsiCjsssY", "Moby - Porcelain", "Moby"),
      seedTrack("z3YMxM1_S48", "Moby - Natural Blues", "Moby"),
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
      ...SEED_EXTRA2_TRACKS["rock-pesado-metal"],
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
      ...SEED_EXTRA2_TRACKS["hip-hop-rap-maromba"],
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
      ...SEED_EXTRA2_TRACKS["eletronico-treino"],
    ],
  },
  RAVE_PLAYLIST,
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


/**
 * Playlists prontas que ainda não entraram no diário: nem registradas
 * num registro "seed" anterior, nem excluídas, nem já presentes.
 * É assim que uma playlist pronta nova (ex.: Rave eletrônica) chega a
 * quem já tinha as outras, sem ressuscitar a que ele excluiu.
 */
export function seedPlaylistsToRecord(
  ops: PlaylistOp[],
  playlists: GymPlaylist[],
): { added: GymPlaylist[]; unrecordedIds: string[] } {
  const recorded = new Set<string>();
  const deleted = new Set<string>();
  for (const op of ops) {
    if (op.kind === "seed") {
      for (const seed of op.playlists ?? []) recorded.add(seed.id);
      for (const id of op.seedIds ?? []) recorded.add(id);
    }
    if (op.kind === "delete") deleted.add(op.playlistId);
  }
  const unrecorded = SEED_PLAYLISTS.filter((seed) => !recorded.has(seed.id));
  return {
    added: unrecorded
      .filter((seed) => !deleted.has(seed.id) && !playlists.some((p) => p.id === seed.id))
      .map(clonePlaylist),
    unrecordedIds: unrecorded.map((seed) => seed.id),
  };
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
  | { v: 1; id: string; at: number; by: string; kind: "seed"; playlists: GymPlaylist[]; seedIds?: string[] }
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
  // mesmo antes de a recepção registrar a entrada delas — inclusive uma
  // pronta nova (Rave eletrônica) para quem já tinha as outras. Depois
  // que a recepção registra (op "seed"), o diário manda: excluída não
  // volta, porque registrada ou com exclusão no diário ela não entra.
  void hasSeedOp;
  const { added } = seedPlaylistsToRecord(ops, current.playlists);
  if (added.length) {
    current = {
      ...current,
      playlists: [...current.playlists, ...added],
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

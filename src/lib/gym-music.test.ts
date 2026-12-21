import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAYLISTS,
  SEED_EXTRA_BATCH,
  SEED_EXTRA_TRACKS,
  SEED_EXTRA2_BATCH,
  SEED_EXTRA2_TRACKS,
  seedPlaylistsToRecord,
  SEED_PLAYLISTS,
  addTrackToPlaylist,
  applyPlaylistOp,
  clampSeekTime,
  createPlaylist,
  deletePlaylist,
  ensurePlaylists,
  formatTrackTime,
  parsePlaylistOp,
  playerVolumeFor,
  playlistOpBody,
  playlistOpReflected,
  reconstructPlaylists,
  rememberMusicCommand,
  removeFromQueue,
  removeTrackFromPlaylist,
  renamePlaylist,
  setQueueShuffle,
  shuffleTracks,
  upcomingQueue,
  type MusicState,
  type MusicTrack,
  type PlaylistOp,
} from "./gym-music";

const track = (id: string): MusicTrack => ({ id, title: `Música ${id}`, channel: "Canal", thumb: "" });

const baseState = (over: Partial<MusicState> = {}): MusicState => ({
  enabled: true,
  queue: [track("a"), track("b"), track("c")],
  index: 0,
  playing: true,
  volume: 70,
  updatedBy: "",
  at: 0,
  playlists: [],
  activePlaylistId: "",
  ...over,
});

describe("barra de progresso do player minimizado", () => {
  it("mostra o tempo atual e a duração em minutos e segundos", () => {
    expect(formatTrackTime(0)).toBe("0:00");
    expect(formatTrackTime(65.9)).toBe("1:05");
    expect(formatTrackTime(600)).toBe("10:00");
    expect(formatTrackTime(Number.NaN)).toBe("0:00");
  });

  it("arrastar para frente ou para trás fica dentro da música", () => {
    expect(clampSeekTime(30, 180)).toBe(30);
    expect(clampSeekTime(-5, 180)).toBe(0);
    expect(clampSeekTime(999, 180)).toBe(180);
  });
});

describe("volume da música sincronizado com as mensagens", () => {
  it("34% na tela (onde ele usa) já toca alto, perto da voz a 370%", () => {
    expect(playerVolumeFor(34)).toBe(85);
    expect(playerVolumeFor(50)).toBe(92);
    expect(playerVolumeFor(70)).toBe(97);
    expect(playerVolumeFor(85)).toBe(99);
  });
  it("posições baixas continuam ajustáveis, sem pular de mudo para alto", () => {
    expect(playerVolumeFor(5)).toBe(25);
    expect(playerVolumeFor(10)).toBe(45);
    expect(playerVolumeFor(20)).toBe(65);
    let previous = 0;
    for (let display = 0; display <= 100; display += 2) {
      const real = playerVolumeFor(display);
      expect(real).toBeGreaterThanOrEqual(previous);
      previous = real;
    }
  });
  it("100 é o máximo real do player do YouTube, sem passar disso", () => {
    expect(playerVolumeFor(100)).toBe(100);
    expect(playerVolumeFor(150)).toBe(100);
    expect(playerVolumeFor(0)).toBe(0);
  });
  it("durante a mensagem falada abaixa para um quarto e volta ao mesmo ponto", () => {
    expect(playerVolumeFor(100, true)).toBe(25);
    expect(playerVolumeFor(34, true)).toBe(21);
    expect(playerVolumeFor(70, true)).toBe(24);
  });
});

describe("playlists da academia", () => {
  it("começa com as playlists que já existiam como atalhos", () => {
    const state = ensurePlaylists(baseState());
    expect(state.playlists.map((p) => p.name)).toEqual([
      "Treino academia",
      "Sertanejo universitário",
      "Funk treino",
      "Rock treino",
    ]);
    expect(DEFAULT_PLAYLISTS).toHaveLength(4);
  });

  it("professor e administrador incluem na mesma playlist, sem duplicar", () => {
    let playlists = ensurePlaylists(baseState()).playlists;
    playlists = addTrackToPlaylist(playlists, "funk-treino", track("x"), "Professor");
    playlists = addTrackToPlaylist(playlists, "funk-treino", track("x"), "Administrador");
    playlists = addTrackToPlaylist(playlists, "funk-treino", track("y"), "Administrador");
    const funk = playlists.find((p) => p.id === "funk-treino")!;
    expect(funk.tracks.map((t) => t.id)).toEqual(["x", "y"]);
    expect(funk.updatedBy).toBe("Administrador");
  });

  it("excluir música da playlist tira só ela", () => {
    let playlists = ensurePlaylists(baseState()).playlists;
    playlists = addTrackToPlaylist(playlists, "rock-treino", track("x"), "Professor");
    playlists = addTrackToPlaylist(playlists, "rock-treino", track("y"), "Professor");
    playlists = removeTrackFromPlaylist(playlists, "rock-treino", "x", "Administrador");
    expect(playlists.find((p) => p.id === "rock-treino")!.tracks.map((t) => t.id)).toEqual(["y"]);
  });

  it("cria playlist nova e não duplica nome", () => {
    let playlists = ensurePlaylists(baseState()).playlists;
    playlists = createPlaylist(playlists, { id: "pl-1", name: "Muay Thai" }, "Professor");
    playlists = createPlaylist(playlists, { id: "pl-2", name: "muay thai" }, "Administrador");
    expect(playlists.filter((p) => p.name.toLowerCase() === "muay thai")).toHaveLength(1);
  });

  it("excluir playlist inteira tira ela e não volta sozinha", () => {
    let playlists = ensurePlaylists(baseState()).playlists;
    playlists = deletePlaylist(playlists, "sertanejo");
    playlists = deletePlaylist(playlists, "funk-treino");
    expect(playlists.map((p) => p.id)).toEqual(["treino-academia", "rock-treino"]);
    // Excluiu todas: lista vazia inicializada é respeitada, sem padrão voltar.
    const empty = ensurePlaylists(
      baseState({ playlists: [], playlistsInitialized: true }),
    );
    expect(empty.playlists).toEqual([]);
    // Aparelho atrasado adicionando numa playlist excluída não a ressuscita.
    const after = addTrackToPlaylist(playlists, "sertanejo", track("x"), "Professor");
    expect(after.map((p) => p.id)).toEqual(["treino-academia", "rock-treino"]);
  });

  it("fila mostra o que vai tocar em seguida e excluir não corta a atual", () => {
    const state = baseState();
    expect(upcomingQueue(state).map(({ track: t }) => t.id)).toEqual(["b", "c"]);
    const next = removeFromQueue(state, 1);
    expect(next.queue.map((t) => t.id)).toEqual(["a", "c"]);
    expect(next.index).toBe(0);
    expect(next.playing).toBe(true);
  });
});

describe("playlist sem recepção conectada (diário no banco)", () => {
  const op = (partial: Partial<PlaylistOp> & { kind: PlaylistOp["kind"] }): PlaylistOp =>
    ({ v: 1, id: `op-${Math.random()}`, at: 1, by: "Professor", ...partial }) as PlaylistOp;

  it("criar playlist e adicionar música pelo celular aparece na lista reconstruída", () => {
    const ops: PlaylistOp[] = [
      op({ kind: "create", playlistId: "pl-muay", name: "Muay Thai" }),
      op({ kind: "add", playlistId: "pl-muay", track: track("x") }),
      op({ kind: "add", playlistId: "treino-academia", track: track("y") }),
    ];
    const rebuilt = reconstructPlaylists(ops);
    expect(rebuilt.hasSnapshot).toBe(false);
    expect(rebuilt.playlists.find((p) => p.id === "pl-muay")!.tracks.map((t) => t.id)).toEqual(["x"]);
    expect(rebuilt.playlists.find((p) => p.id === "treino-academia")!.tracks.map((t) => t.id)).toEqual(["y"]);
  });

  it("excluir playlist sem recepção não volta, nem com foto da recepção depois", () => {
    const ops: PlaylistOp[] = [
      op({ kind: "delete", playlistId: "sertanejo" }),
      op({ kind: "delete", playlistId: "funk-treino" }),
    ];
    const rebuilt = reconstructPlaylists(ops);
    expect(rebuilt.playlists.map((p) => p.id)).toEqual([
      "treino-academia", "rock-treino", ...SEED_PLAYLISTS.map((p) => p.id),
    ]);
    // Recepção abre, aplica e guarda a foto: continua sem sertanejo/funk.
    const withSnapshot = reconstructPlaylists([
      ...ops,
      op({
        kind: "snapshot",
        playlists: rebuilt.playlists,
        playlistsInitialized: true,
      }),
    ]);
    expect(withSnapshot.hasSnapshot).toBe(true);
    expect(withSnapshot.playlists.map((p) => p.id)).toEqual([
      "treino-academia", "rock-treino", ...SEED_PLAYLISTS.map((p) => p.id),
    ]);
  });

  it("aplicar a mesma alteração duas vezes não duplica", () => {
    const create = op({ kind: "create", playlistId: "pl-1", name: "Muay Thai" });
    const add = op({ kind: "add", playlistId: "pl-1", track: track("x") });
    let current = reconstructPlaylists([]);
    for (const o of [create, add, create, add]) current = applyPlaylistOp(current, o);
    expect(current.playlists.filter((p) => p.id === "pl-1")).toHaveLength(1);
    expect(current.playlists.find((p) => p.id === "pl-1")!.tracks).toHaveLength(1);
    expect(playlistOpReflected(current.playlists, add)).toBe(true);
  });

  it("foto da recepção traz o que já existia lá e alteração nova entra depois", () => {
    const existing = ensurePlaylists(baseState()).playlists.map((p) =>
      p.id === "rock-treino" ? { ...p, tracks: [track("old")] } : p,
    );
    const rebuilt = reconstructPlaylists([
      op({ kind: "snapshot", playlists: existing, playlistsInitialized: true }),
      op({ kind: "remove", playlistId: "rock-treino", trackId: "old" }),
      op({ kind: "add", playlistId: "rock-treino", track: track("new") }),
    ]);
    expect(rebuilt.playlists.find((p) => p.id === "rock-treino")!.tracks.map((t) => t.id)).toEqual(["new"]);
  });

  it("registro interno vai e volta com marcador admin (aluno não vê)", () => {
    const original = op({ kind: "create", playlistId: "pl-9", name: "Muay Thai" });
    const body = playlistOpBody(original);
    expect(body.startsWith("[[ALT_MSG:admin]]")).toBe(true);
    expect(parsePlaylistOp(body)).toEqual(original);
    expect(parsePlaylistOp("comunicado comum")).toBeNull();
  });

  it("playlists prontas dos estilos da academia vêm cheias de músicas", () => {
    expect(SEED_PLAYLISTS.map((p) => p.name)).toEqual([
      "Rock pesado / Metal",
      "Rock clássico",
      "Hip hop / Rap maromba",
      "Eletrônico",
      "Rave eletrônica",
    ]);
    // Repertório bem maior (2026-12-21), só rock/eletrônico/hip hop.
    const counts = Object.fromEntries(SEED_PLAYLISTS.map((p) => [p.id, p.tracks.length]));
    expect(counts["rock-pesado-metal"]).toBe(50);
    expect(counts["hip-hop-rap-maromba"]).toBe(57);
    expect(counts["eletronico-treino"]).toBe(48);
    expect(counts["rave-eletronica"]).toBe(40);
    for (const playlist of SEED_PLAYLISTS) {
      for (const music of playlist.tracks) {
        expect(music.title.toLowerCase()).not.toMatch(/funk (treino|carioca|mandel)|sertanejo|samba/);
      }
    }
    for (const playlist of SEED_PLAYLISTS) {
      expect(playlist.tracks.length).toBeGreaterThanOrEqual(12);
      expect(new Set(playlist.tracks.map((t) => t.id)).size).toBe(playlist.tracks.length);
      for (const music of playlist.tracks) {
        expect(music.id).toMatch(/^[\w-]{11}$/);
        expect(music.thumb).toContain(music.id);
      }
    }
    // Aparecem para todo mundo mesmo sem a recepção ter registrado ainda.
    const rebuilt = reconstructPlaylists([]);
    for (const seed of SEED_PLAYLISTS) {
      expect(rebuilt.playlists.find((p) => p.id === seed.id)!.tracks.length)
        .toBe(seed.tracks.length);
    }
  });

  it("playlist pronta excluída não volta, nem depois do registro da recepção", () => {
    const deleted = reconstructPlaylists([
      op({ kind: "delete", playlistId: "rock-pesado-metal" }),
    ]);
    expect(deleted.playlists.some((p) => p.id === "rock-pesado-metal")).toBe(false);
    // Recepção registra a entrada das prontas (sem a excluída) e a foto:
    // continua excluída, as outras prontas ficam.
    const seeded = reconstructPlaylists([
      op({ kind: "delete", playlistId: "rock-pesado-metal" }),
      op({
        kind: "seed",
        playlists: SEED_PLAYLISTS.filter((p) => p.id !== "rock-pesado-metal"),
      }),
      op({ kind: "snapshot", playlists: deleted.playlists, playlistsInitialized: true }),
      op({ kind: "delete", playlistId: "eletronico-treino" }),
    ]);
    expect(seeded.playlists.some((p) => p.id === "rock-pesado-metal")).toBe(false);
    expect(seeded.playlists.some((p) => p.id === "eletronico-treino")).toBe(false);
    expect(seeded.playlists.some((p) => p.id === "rock-classico")).toBe(true);
  });

  it("adicionar e renomear playlist pronta pelo celular entra no diário", () => {
    const rebuilt = reconstructPlaylists([
      op({ kind: "add", playlistId: "rock-classico", track: track("nova") }),
      op({ kind: "rename", playlistId: "rock-classico", name: "Rock da manhã" }),
      op({ kind: "remove", playlistId: "rock-classico", trackId: "fJ9rUzIMcZQ" }),
    ]);
    const playlist = rebuilt.playlists.find((p) => p.id === "rock-classico")!;
    expect(playlist.name).toBe("Rock da manhã");
    expect(playlist.tracks.some((t) => t.id === "nova")).toBe(true);
    expect(playlist.tracks.some((t) => t.id === "fJ9rUzIMcZQ")).toBe(false);
    // Renomear para nome já usado não entra.
    const renamed = renamePlaylist(rebuilt.playlists, "rock-classico", "Eletrônico", "Professor");
    expect(renamed.find((p) => p.id === "rock-classico")!.name).toBe("Rock da manhã");
  });

  it("aleatório embaralha sem perder nem repetir música", () => {
    const tracks = [track("a"), track("b"), track("c"), track("d"), track("e")];
    const shuffled = shuffleTracks(tracks, () => 0);
    expect(shuffled.map((t) => t.id).sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(shuffled.map((t) => t.id)).not.toEqual(["a", "b", "c", "d", "e"]);
    expect(tracks.map((t) => t.id)).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("mais músicas e comando do professor igual ao da recepção", () => {
  it("playlists prontas ganharam mais rap maromba, rock pesado e eletrônico", () => {
    for (const [playlistId, extras] of Object.entries(SEED_EXTRA_TRACKS)) {
      const seed = SEED_PLAYLISTS.find((pl) => pl.id === playlistId)!;
      for (const extra of extras) {
        expect(seed.tracks.some((t) => t.id === extra.id)).toBe(true);
      }
      expect(extras.length).toBeGreaterThanOrEqual(8);
    }
  });

  it("músicas novas entram em quem já tinha a playlist, sem duplicar", () => {
    const op: PlaylistOp = {
      v: 1, id: "extra-1", at: 1, by: "Recepção", kind: "seed-extra",
      batch: SEED_EXTRA_BATCH, playlistId: "hip-hop-rap-maromba",
      tracks: SEED_EXTRA_TRACKS["hip-hop-rap-maromba"],
    };
    const current = {
      playlists: [{ id: "hip-hop-rap-maromba", name: "Hip hop / Rap maromba", tracks: [track("a")], updatedBy: "" }],
      playlistsInitialized: true,
    };
    const once = applyPlaylistOp(current, op);
    const twice = applyPlaylistOp(once, op);
    const ids = twice.playlists[0].tracks.map((t) => t.id);
    expect(ids[0]).toBe("a");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(1 + SEED_EXTRA_TRACKS["hip-hop-rap-maromba"].length);
  });

  it("playlist excluída não volta por causa das músicas novas", () => {
    const op: PlaylistOp = {
      v: 1, id: "extra-2", at: 1, by: "Recepção", kind: "seed-extra",
      batch: SEED_EXTRA_BATCH, playlistId: "rock-pesado-metal",
      tracks: SEED_EXTRA_TRACKS["rock-pesado-metal"],
    };
    const after = applyPlaylistOp({ playlists: [], playlistsInitialized: true }, op);
    expect(after.playlists).toEqual([]);
  });


  it("repertório maior entra em quem já tinha as playlists, sem duplicar", () => {
    for (const [playlistId, extras] of Object.entries(SEED_EXTRA2_TRACKS)) {
      const seed = SEED_PLAYLISTS.find((pl) => pl.id === playlistId)!;
      for (const extra of extras) {
        expect(seed.tracks.some((t) => t.id === extra.id)).toBe(true);
      }
      expect(extras.length).toBeGreaterThanOrEqual(26);
      const op: PlaylistOp = {
        v: 1, id: `extra2-${playlistId}`, at: 1, by: "Recepção", kind: "seed-extra",
        batch: SEED_EXTRA2_BATCH, playlistId, tracks: extras,
      };
      const current = {
        playlists: [{ id: playlistId, name: seed.name, tracks: [track("a")], updatedBy: "" }],
        playlistsInitialized: true,
      };
      const twice = applyPlaylistOp(applyPlaylistOp(current, op), op);
      const ids = twice.playlists[0].tracks.map((t) => t.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBe(1 + extras.length);
    }
  });

  it("rave eletrônica chega a quem já tinha as outras prontas e excluída não volta", () => {
    const op = (partial: Record<string, unknown>): PlaylistOp =>
      ({ v: 1, id: `op-${Math.random()}`, at: 1, by: "Recepção", ...partial }) as PlaylistOp;
    const oldSeed = SEED_PLAYLISTS.filter((p) => p.id !== "rave-eletronica");
    const ops: PlaylistOp[] = [
      op({ kind: "seed", playlists: oldSeed }),
      op({ kind: "snapshot", playlists: oldSeed, playlistsInitialized: true }),
    ];
    const rebuilt = reconstructPlaylists(ops);
    const rave = rebuilt.playlists.find((p) => p.id === "rave-eletronica")!;
    expect(rave.name).toBe("Rave eletrônica");
    expect(rave.tracks.length).toBe(40);
    // Recepção registra a rave; depois excluir não ressuscita.
    const recorded = seedPlaylistsToRecord(ops, rebuilt.playlists);
    expect(recorded.unrecordedIds).toEqual(["rave-eletronica"]);
    const afterDelete = reconstructPlaylists([
      ...ops,
      op({ kind: "seed", playlists: [rave], seedIds: recorded.unrecordedIds }),
      op({ kind: "snapshot", playlists: rebuilt.playlists, playlistsInitialized: true }),
      op({ kind: "delete", playlistId: "rave-eletronica" }),
    ]);
    expect(afterDelete.playlists.some((p) => p.id === "rave-eletronica")).toBe(false);
    // Excluída antes de a recepção registrar também não entra.
    const deletedFirst = reconstructPlaylists([
      ...ops,
      op({ kind: "delete", playlistId: "rave-eletronica" }),
    ]);
    expect(deletedFirst.playlists.some((p) => p.id === "rave-eletronica")).toBe(false);
  });

  it("comando reenviado pelo celular executa uma vez só na recepção", () => {
    const seen: string[] = [];
    expect(rememberMusicCommand(seen, "cmd-1")).toBe(false);
    expect(rememberMusicCommand(seen, "cmd-1")).toBe(true);
    expect(rememberMusicCommand(seen, "cmd-2")).toBe(false);
    expect(rememberMusicCommand(seen, undefined)).toBe(false);
  });
});

describe("aleatório/sequência no player que está tocando", () => {
  const fila = () => baseState({
    queue: [track("a"), track("b"), track("c"), track("d"), track("e")],
    baseQueue: [track("a"), track("b"), track("c"), track("d"), track("e")],
    index: 1,
    shuffle: false,
  });

  it("ligar o aleatório embaralha só as próximas, sem parar a atual", () => {
    const next = setQueueShuffle(fila(), true, () => 0);
    expect(next.shuffle).toBe(true);
    expect(next.index).toBe(1);
    expect(next.queue.slice(0, 2).map((t) => t.id)).toEqual(["a", "b"]);
    expect(next.queue.slice(2).map((t) => t.id).sort()).toEqual(["c", "d", "e"]);
    expect(next.queue.slice(2).map((t) => t.id)).not.toEqual(["c", "d", "e"]);
  });

  it("desligar volta as próximas para a sequência da playlist", () => {
    const shuffled = setQueueShuffle(fila(), true, () => 0);
    const back = setQueueShuffle(shuffled, false);
    expect(back.shuffle).toBe(false);
    expect(back.queue.map((t) => t.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(back.index).toBe(1);
  });

  it("música colocada na fila depois fica no fim ao voltar à sequência", () => {
    const state = fila();
    state.queue = [track("a"), track("b"), track("e"), track("x"), track("c"), track("d")];
    state.shuffle = true;
    const back = setQueueShuffle(state, false);
    expect(back.queue.map((t) => t.id)).toEqual(["a", "b", "c", "d", "e", "x"]);
  });
});

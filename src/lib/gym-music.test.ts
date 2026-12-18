import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAYLISTS,
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  ensurePlaylists,
  removeFromQueue,
  removeTrackFromPlaylist,
  upcomingQueue,
  type MusicState,
  type MusicTrack,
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

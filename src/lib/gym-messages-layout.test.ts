import { describe, expect, test } from "bun:test";
import { agruparMensagens, grupoDaMensagem } from "./gym-messages-layout";

const presets = [
  { id: "organizacao", title: "Organização dos pesos", daily: false, auto: true, volume: 370 },
  { id: "bom-dia-semana", title: "Bom dia (segunda a sexta)", daily: true, time: "06:30" },
  { id: "fechamento", title: "Aviso de fechamento", daily: true, time: "22:45", repeatAfterMinutes: [5, 10] },
  { id: "natal-2026", title: "Natal — dias e horários", repeatEveryMinutes: 20 },
  { id: "encerramento-sabado", title: "Encerramento do expediente (sábado)", daily: true, time: "14:00" },
  { id: "nova", title: "Nova mensagem" },
];

describe("layout das mensagens", () => {
  test("separa abertura, fechamento e informativos", () => {
    expect(grupoDaMensagem(presets[1]!)).toBe("abertura");
    expect(grupoDaMensagem(presets[2]!)).toBe("fechamento");
    expect(grupoDaMensagem(presets[4]!)).toBe("fechamento");
    expect(grupoDaMensagem(presets[3]!)).toBe("informativos");
  });

  test("agrupar só para mostrar não perde, duplica nem altera configuração", () => {
    const antes = JSON.stringify(presets);
    const grupos = agruparMensagens(presets);
    expect(grupos.map((g) => g.id)).toEqual(["abertura", "fechamento", "informativos"]);
    expect(grupos.flatMap((g) => g.presets)).toHaveLength(presets.length);
    expect(new Set(grupos.flatMap((g) => g.presets.map((p) => p.id))).size).toBe(presets.length);
    expect(JSON.stringify(presets)).toBe(antes);
  });
});

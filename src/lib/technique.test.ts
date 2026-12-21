import { describe, expect, it } from "vitest";
import { TECHNIQUE_COUNT, groupByTechnique } from "./technique";
import { parseVoiceWorkoutBatch } from "./professor";

describe("método da prescrição", () => {
  it("contagem: único 1, bi 2, tri 3, super 4", () => {
    expect(TECHNIQUE_COUNT).toMatchObject({ none: 1, "bi-set": 2, "tri-set": 3, "super-set": 4 });
  });
  it("super-set agrupa os 4 num bloco só", () => {
    const ex = (exercise: string, notes = "") => ({ exercise, notes });
    const blocks = groupByTechnique([
      ex("A", "[[ALT_TECHNIQUE:super-set:g1]]"), ex("B", "[[ALT_TECHNIQUE:super-set:g1]]"),
      ex("C", "[[ALT_TECHNIQUE:super-set:g1]]"), ex("D", "[[ALT_TECHNIQUE:super-set:g1]]"), ex("E"),
    ]);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].items.map((i) => i.exercise)).toEqual(["A", "B", "C", "D"]);
  });
  it("voz entende drop-set e cluster-set num exercício só", () => {
    const drop = parseVoiceWorkoutBatch("rosca direta drop-set quatro séries de dez");
    expect(drop[0]).toMatchObject({ type: "exercise", exercise: { technique: "drop-set" } });
    const cluster = parseVoiceWorkoutBatch("leg press cluster-set cinco séries de cinco");
    expect(cluster[0]).toMatchObject({ type: "exercise", exercise: { technique: "cluster-set" } });
  });
});

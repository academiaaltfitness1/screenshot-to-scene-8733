import { describe, expect, it } from "vitest";
import { attendanceDays, gymDay } from "./attendance-days";

const row = (direction: string, occurred_at: string, allowed = true) => ({
  direction,
  allowed,
  occurred_at,
});

describe("frequência do aluno: um por dia", () => {
  it("entrada e saída no mesmo dia contam UMA frequência", () => {
    const days = attendanceDays([
      row("entrada", "2026-12-19T12:00:00.000Z"),
      row("saida", "2026-12-19T13:30:00.000Z"),
    ]);
    expect(days).toHaveLength(1);
    expect(days[0].day).toBe("2026-12-19");
    expect(days[0].passages).toBe(2);
  });

  it("ir ao carro e voltar / liberação extra no mesmo dia não aumenta", () => {
    const days = attendanceDays([
      row("entrada", "2026-12-19T12:00:00.000Z"),
      row("saida", "2026-12-19T12:20:00.000Z"),
      row("entrada", "2026-12-19T12:25:00.000Z"),
      row("saida", "2026-12-19T13:30:00.000Z"),
      row("entrada", "2026-12-19T13:35:00.000Z"),
    ]);
    expect(days).toHaveLength(1);
    expect(days[0].firstEntry).toBe("2026-12-19T12:00:00.000Z");
    expect(days[0].lastExit).toBe("2026-12-19T13:30:00.000Z");
  });

  it("dia seguinte é outra frequência, do mais recente para o antigo", () => {
    const days = attendanceDays([
      row("entrada", "2026-12-18T12:00:00.000Z"),
      row("saida", "2026-12-18T13:00:00.000Z"),
      row("entrada", "2026-12-19T12:00:00.000Z"),
      row("saida", "2026-12-19T13:00:00.000Z"),
    ]);
    expect(days.map((d) => d.day)).toEqual(["2026-12-19", "2026-12-18"]);
  });

  it("passagem não autorizada não conta frequência", () => {
    const days = attendanceDays([row("entrada", "2026-12-19T12:00:00.000Z", false)]);
    expect(days).toHaveLength(0);
  });

  it("o dia é o da academia, não o UTC: 01:30Z ainda é o dia anterior", () => {
    expect(gymDay("2026-12-20T01:30:00.000Z")).toBe("2026-12-19");
    expect(gymDay("2026-12-20T03:30:00.000Z")).toBe("2026-12-20");
  });
});

import { describe, expect, it } from "vitest";
import { MODULE_WINDOW_BACKDROP_CLASS, MODULE_WINDOW_OVERLAY_CLASS } from "./window-layout";

describe("janela de modulo grande sem ser tela toda", () => {
  it("no computador tem margem em volta e fundo visivel atras", () => {
    expect(MODULE_WINDOW_BACKDROP_CLASS).toContain("fixed inset-0");
    expect(MODULE_WINDOW_BACKDROP_CLASS).toContain("bg-black/45");
    expect(MODULE_WINDOW_BACKDROP_CLASS).toContain("sm:p-[4vh_3.5vw]");
    expect(MODULE_WINDOW_OVERLAY_CLASS).toContain("mx-auto");
    expect(MODULE_WINDOW_OVERLAY_CLASS).toContain("max-w-[1600px]");
  });

  it("no celular continua tela cheia, sem margem", () => {
    expect(MODULE_WINDOW_BACKDROP_CLASS).toContain("p-0");
    expect(MODULE_WINDOW_OVERLAY_CLASS).toContain("h-full w-full");
    expect(MODULE_WINDOW_OVERLAY_CLASS).toContain("rounded-none");
  });
});

import { describe, expect, it } from "vitest";
import { MAX_AUTO_RECOVER, shouldAutoRecover } from "./service-worker";
import { appServiceWorker } from "./app-identity";
import { readFileSync } from "node:fs";

describe("recuperação do aplicativo instalado", () => {
  it("tenta recuperar sozinho, mas não fica em loop infinito", () => {
    expect(shouldAutoRecover(0)).toBe(true);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER - 1)).toBe(true);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER)).toBe(false);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER + 5)).toBe(false);
  });

  it("cache v89 separado por aplicativo", () => {
    expect(appServiceWorker("aluno").cache).toBe("alt-aluno-v89");
    expect(appServiceWorker("professor").cache).toBe("alt-professor-v89");
    expect(appServiceWorker("principal").cache).toBe("alt-principal-v89");
  });
});


describe("atualização silenciosa, sem aviso na tela", () => {
  it("nenhum aplicativo mostra caixa de atualização pronta", () => {
    const source = readFileSync("src/lib/service-worker.ts", "utf8");
    expect(source).not.toContain("Atualização pronta");
    expect(source).not.toContain("showUpdateNotice");
    expect(source).not.toContain("alt-update-notice");
  });
});

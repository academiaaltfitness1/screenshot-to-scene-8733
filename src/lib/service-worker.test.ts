import { describe, expect, it } from "vitest";
import { MAX_AUTO_RECOVER, shouldAutoRecover, shouldShowUpdateNotice } from "./service-worker";
import { appServiceWorker } from "./app-identity";

describe("recuperação do aplicativo instalado", () => {
  it("tenta recuperar sozinho, mas não fica em loop infinito", () => {
    expect(shouldAutoRecover(0)).toBe(true);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER - 1)).toBe(true);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER)).toBe(false);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER + 5)).toBe(false);
  });

  it("cache v77 separado por aplicativo", () => {
    expect(appServiceWorker("aluno").cache).toBe("alt-aluno-v77");
    expect(appServiceWorker("professor").cache).toBe("alt-professor-v77");
    expect(appServiceWorker("principal").cache).toBe("alt-principal-v77");
  });
});

describe("atualização sem interromper o uso", () => {
  it("versão nova instalada só avisa, sem recarregar música/programa", () => {
    expect(shouldShowUpdateNotice(true, "installed")).toBe(true);
    expect(shouldShowUpdateNotice(true, "installing")).toBe(false);
    expect(shouldShowUpdateNotice(true, "activated")).toBe(false);
    expect(shouldShowUpdateNotice(false, "installed")).toBe(false);
  });
});

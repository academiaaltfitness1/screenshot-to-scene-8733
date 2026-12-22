import { describe, expect, it } from "vitest";
import { MAX_AUTO_RECOVER, shouldAutoRecover, shouldShowUpdateNotice, shouldShowUpdateNoticeForVersion, updateNoticeVersion } from "./service-worker";
import { appServiceWorker } from "./app-identity";

describe("recuperação do aplicativo instalado", () => {
  it("tenta recuperar sozinho, mas não fica em loop infinito", () => {
    expect(shouldAutoRecover(0)).toBe(true);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER - 1)).toBe(true);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER)).toBe(false);
    expect(shouldAutoRecover(MAX_AUTO_RECOVER + 5)).toBe(false);
  });

  it("cache v86 separado por aplicativo", () => {
    expect(appServiceWorker("aluno").cache).toBe("alt-aluno-v86");
    expect(appServiceWorker("professor").cache).toBe("alt-professor-v86");
    expect(appServiceWorker("principal").cache).toBe("alt-principal-v86");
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

describe("aviso de atualização não repete após o X", () => {
  it("versão vem da cópia guardada mais nova deste aplicativo", () => {
    expect(updateNoticeVersion(["alt-principal-v85", "alt-principal-v86", "alt-aluno-v99"], "principal")).toBe("alt-principal-v86");
    expect(updateNoticeVersion([], "principal")).toBeNull();
  });

  it("fechou a mesma versão, não avisa de novo; versão seguinte avisa", () => {
    expect(shouldShowUpdateNoticeForVersion("alt-principal-v86", "alt-principal-v86")).toBe(false);
    expect(shouldShowUpdateNoticeForVersion("alt-principal-v86", "alt-principal-v87")).toBe(true);
    expect(shouldShowUpdateNoticeForVersion(null, "alt-principal-v86")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_PIX_KEY, resolvePixKey } from "./pix-key";

describe("chave Pix padrão editável", () => {
  it("usa a chave salva no Sistema quando existe", () => {
    expect(resolvePixKey(" outra-chave ")).toBe("outra-chave");
  });

  it("cai para a chave padrão da academia quando o campo está vazio", () => {
    expect(resolvePixKey("")).toBe(DEFAULT_PIX_KEY);
    expect(resolvePixKey(null)).toBe(DEFAULT_PIX_KEY);
    expect(resolvePixKey(undefined)).toBe(DEFAULT_PIX_KEY);
    expect(DEFAULT_PIX_KEY.length).toBeGreaterThan(0);
  });
});

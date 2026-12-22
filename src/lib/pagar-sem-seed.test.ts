import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pagar = readFileSync(join(import.meta.dir, "../routes/_authenticated/pagar.tsx"), "utf8");

describe("Contas a Pagar sem lançamento automático", () => {
  test("abrir a tela não recria contas excluídas nem duplica pagas", () => {
    expect(pagar).not.toContain("alt-pagar-seed");
    expect(pagar).not.toContain("const SEED");
    expect(pagar).not.toContain("ÁGUA/ ITENS DE NATAL");
    // Inserir continua existindo só no Lançar manual do administrador.
    expect(pagar).toContain('.from("payables")');
  });
});

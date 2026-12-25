import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { queryWithTimeout } from "./query-timeout";

// Regressão 25/12/2026: a abertura do ALT principal ficou em
// "Carregando equipe…" para sempre no celular. As consultas do login
// não tinham prazo e o erro era ignorado, virando lista vazia eterna.
describe("consultas de abertura com prazo", () => {
  it("devolve os dados quando a consulta responde", async () => {
    await expect(
      queryWithTimeout(async () => ({ data: [{ id: "1" }], error: null })),
    ).resolves.toEqual([{ id: "1" }]);
  });

  it("erro da consulta vira erro visível, nunca lista vazia silenciosa", async () => {
    await expect(
      queryWithTimeout(async () => ({ data: null, error: { message: "rede caiu" } })),
    ).rejects.toThrow("rede caiu");
  });

  it("consulta que demora é cancelada pelo prazo", async () => {
    const never = (signal: AbortSignal) =>
      new Promise<{ data: null; error: null }>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    await expect(queryWithTimeout(never, 20)).rejects.toThrow();
  });

  it("login do principal e do professor usam prazo e Tentar novamente", () => {
    const auth = readFileSync("src/routes/auth.tsx", "utf8");
    const professor = readFileSync("src/routes/professor.tsx", "utf8");
    for (const source of [auth, professor]) {
      expect(source).toContain("queryWithTimeout");
      expect(source).toContain("Tentar novamente");
      // Erro ignorado virando lista vazia foi a causa do carregando eterno.
      expect(source).not.toMatch(/const \{ data \} = await supabase\.rpc\("login_staff_list"\)/);
    }
    expect(auth).not.toMatch(/const \{ data \} = await supabase\.rpc\("setup_needed"\)/);
    // Entrar com e-mail continua sempre disponível no principal.
    expect(auth).toContain("Entrar com e-mail");
    // Backend fora do ar não é culpa da internet de quem está entrando.
    for (const source of [auth, professor]) {
      expect(source).toContain("O servidor da academia não respondeu");
      expect(source).not.toContain("Confira a internet");
    }
  });

  it("abertura do aluno mantém prazo e saídas (auditoria, sem mexer)", () => {
    const aluno = readFileSync("src/routes/aluno.tsx", "utf8");
    expect(aluno).toContain('supabase.rpc("aluno_me").abortSignal(AbortSignal.timeout(12000))');
    expect(aluno).toContain("Tentar novamente");
    expect(aluno).toContain("Entrar com matrícula e senha");
    expect(aluno).toContain("O servidor da academia não respondeu");
    expect(aluno).not.toContain("Confira a internet");
  });
});

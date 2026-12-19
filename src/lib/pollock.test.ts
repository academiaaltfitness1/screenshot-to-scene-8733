import { describe, expect, it } from "vitest";
import { ageFromBirthDate, pollock7 } from "./pollock";
import { sessionMatchesApp } from "./app-session";

const dobras = { peitoral: 10, axilar: 10, triceps: 10, subescapular: 10, abdominal: 10, suprailiaca: 10, coxa: 10 };

describe("Pollock 7 dobras", () => {
  it("calcula homem: soma 70, 30 anos", () => {
    const r = pollock7(dobras, "masculino", 30, 80)!;
    expect(r.soma).toBe(70);
    // BD = 1.112 - 0.00043499*70 + 0.00000055*4900 - 0.00028826*30
    expect(r.densidade).toBeCloseTo(1.0756, 4);
    expect(r.percentualGordura).toBeCloseTo(10.2, 1);
    expect(r.massaGorda).toBeCloseTo(8.2, 1);
    expect(r.massaMagra).toBeCloseTo(71.8, 1);
  });
  it("calcula mulher: soma 70, 30 anos", () => {
    const r = pollock7(dobras, "feminino", 30)!;
    expect(r.densidade).toBeCloseTo(1.063, 4);
    expect(r.percentualGordura).toBeCloseTo(15.7, 1);
    expect(r.massaGorda).toBeNull();
  });
  it("sem todas as dobras ou idade, não calcula", () => {
    expect(pollock7({ peitoral: 10 }, "masculino", 30)).toBeNull();
    expect(pollock7(dobras, "masculino", 0)).toBeNull();
  });
  it("idade pela data de nascimento", () => {
    expect(ageFromBirthDate("1996-12-19", new Date("2026-12-18T12:00:00"))).toBe(29);
    expect(ageFromBirthDate("1996-12-18", new Date("2026-12-18T12:00:00"))).toBe(30);
    expect(ageFromBirthDate(null)).toBeNull();
  });
});

describe("sessão separada por aplicativo", () => {
  it("aluno só entra no ALT Aluno; equipe no professor e no principal", () => {
    expect(sessionMatchesApp("aluno", "student")).toBe(true);
    expect(sessionMatchesApp("professor", "student")).toBe(false);
    expect(sessionMatchesApp("principal", "student")).toBe(false);
    expect(sessionMatchesApp("professor", "staff")).toBe(true);
    expect(sessionMatchesApp("aluno", "staff")).toBe(false);
  });
});

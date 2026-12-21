import { describe, expect, it } from "vitest";
import { ageFromBirthDate, bodyFatParameter, cleanAssessmentNotes, idealWeightRange, parsePollockNote, pollock7, waistHipLabel, waistHipRatio } from "./pollock";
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
  it("parâmetro atlético: onde está e quanto falta", () => {
    const homem = bodyFatParameter(18.5, "masculino");
    expect(homem.atual.label).toBe("Aceitável");
    expect(homem.atletico).toEqual({ label: "Atlético", min: 6, max: 13 });
    expect(homem.faltam).toBeCloseTo(5.5, 1);
    expect(homem.dentroDoAtletico).toBe(false);
    const mulher = bodyFatParameter(17, "feminino");
    expect(mulher.atual.label).toBe("Atlético");
    expect(mulher.dentroDoAtletico).toBe(true);
    expect(mulher.faltam).toBe(0);
  });
  it("lê o marcador Pollock da observação e limpa o texto", () => {
    const notes = 'Boa evolução. Pollock 7 dobras (masculino, 30 anos): Peitoral 10mm. [[ALT_POLLOCK7:{"sexo":"masculino","idade":30,"dobras":{"peitoral":"10"},"soma":70,"densidade":1.0756,"percentualGordura":10.2}]]';
    const parsed = parsePollockNote(notes)!;
    expect(parsed.sexo).toBe("masculino");
    expect(parsed.soma).toBe(70);
    expect(parsed.dobras.peitoral).toBe("10");
    expect(cleanAssessmentNotes(notes)).toBe("Boa evolução.");
    expect(parsePollockNote("sem marcador")).toBeNull();
  });
  it("demonstrativo Body Move: RCQ e peso ideal", () => {
    expect(waistHipRatio(90, 100)).toBe(0.9);
    expect(waistHipLabel(0.9, "masculino")).toBe("Dentro do ideal");
    expect(waistHipLabel(0.9, "feminino")).toBe("Acima do ideal");
    expect(waistHipRatio(90, null)).toBeNull();
    expect(idealWeightRange(175)).toEqual({ min: 56.7, max: 76.3 });
    expect(idealWeightRange(1.75)).toEqual({ min: 56.7, max: 76.3 });
    expect(idealWeightRange(null)).toBeNull();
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

import { describe, expect, it } from "vitest";
import {
  ageFromBirthDate,
  composeStudentAddress,
  composeStudentNotes,
  parseStudentFicha,
} from "./student-ficha";

describe("ficha física de matrícula", () => {
  it("separa endereço guardado nos campos da ficha", () => {
    const parts = parseStudentFicha(
      "Avenida Senador Roberto Simonsen, 1171 - Jardim das Ipês, Suzano - SP - 08673-270",
      "RG: 123456789 · Ponto de referência: Perto do mercado · aluno antigo",
    );
    expect(parts.street).toBe("Avenida Senador Roberto Simonsen");
    expect(parts.number).toBe("1171");
    expect(parts.district).toBe("Jardim das Ipês");
    expect(parts.city).toBe("Suzano");
    expect(parts.state).toBe("SP");
    expect(parts.zip).toBe("08673-270");
    expect(parts.rg).toBe("123456789");
    expect(parts.reference).toBe("Perto do mercado");
  });

  it("junta de volta sem perder campo nenhum", () => {
    const parts = parseStudentFicha(
      "Rua das Flores, 123 - Centro, Suzano - SP - 08600-000",
      "RG: 987654321",
    );
    expect(composeStudentAddress(parts)).toBe(
      "Rua das Flores, 123 - Centro, Suzano - SP - 08600-000",
    );
    expect(composeStudentNotes("aluno antigo", parts.rg, "")).toBe(
      "aluno antigo · RG: 987654321",
    );
  });

  it("endereço livre antigo cai no campo Endereço, sem sumir", () => {
    const parts = parseStudentFicha("Estrada velha sem número", null);
    expect(parts.street).toBe("Estrada velha sem número");
    expect(composeStudentAddress(parts)).toBe("Estrada velha sem número");
  });

  it("idade calculada da data de nascimento", () => {
    const today = new Date(2026, 11, 19);
    expect(ageFromBirthDate("2000-12-19", today)).toBe(26);
    expect(ageFromBirthDate("2000-12-20", today)).toBe(25);
    expect(ageFromBirthDate(null, today)).toBeNull();
  });
});

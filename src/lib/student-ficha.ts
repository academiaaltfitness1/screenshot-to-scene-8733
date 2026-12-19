// Ficha física de matrícula do Ademar: data, vencimento, nº matrícula,
// plano, nome, nascimento, idade, RG, CPF, WhatsApp, endereço, número,
// bairro, cidade, CEP, e-mail, foto e controle de pagamento.
// A tabela students não tem coluna de RG nem de endereço separado, e
// migração via Git não é implantada na sincronização do Lovable. Por isso
// RG/ponto de referência continuam nas observações e o endereço continua
// numa coluna só — mas a TELA mostra cada campo separado, como na ficha,
// e este módulo separa/junta sem perder o que já estava guardado.

export interface StudentFichaParts {
  rg: string;
  reference: string;
  street: string;
  number: string;
  district: string;
  city: string;
  state: string;
  zip: string;
}

export const EMPTY_FICHA: StudentFichaParts = {
  rg: "", reference: "", street: "", number: "",
  district: "", city: "", state: "", zip: "",
};

function notesPart(notes: string | null | undefined, label: string): string {
  const m = (notes ?? "").match(new RegExp(`${label}:\\s*([^·]+)`, "i"));
  return m ? m[1].trim() : "";
}

/** Separa o endereço guardado ("Rua X, 123 - Bairro, Cidade - UF - 08600-000")
 *  nos campos da ficha. Formato livre antigo cai inteiro no campo Endereço. */
export function parseStudentFicha(
  address: string | null | undefined,
  notes: string | null | undefined,
): StudentFichaParts {
  const parts: StudentFichaParts = {
    ...EMPTY_FICHA,
    rg: notesPart(notes, "RG"),
    reference: notesPart(notes, "Ponto de referência"),
  };
  let rest = (address ?? "").trim();
  if (!rest) return parts;

  const zip = rest.match(/\b(\d{5})-?(\d{3})\b/);
  if (zip) {
    parts.zip = `${zip[1]}-${zip[2]}`;
    rest = rest.replace(zip[0], " ").replace(/\s*[-,]\s*$/, "").replace(/\s+/g, " ").trim();
  }
  // "Cidade - UF" no fim (UF de 2 letras depois do último traço).
  const uf = rest.match(/^(.*?)[\s,-]+([A-Z]{2})$/);
  if (uf && uf[1].includes(",")) {
    parts.state = uf[2];
    rest = uf[1].replace(/[\s,-]+$/, "").trim();
  }
  const dash = rest.split(/\s[-–—]\s/).map((x) => x.trim()).filter(Boolean);
  let head = rest;
  if (dash.length > 1) {
    head = dash[0];
    const tail = dash.slice(1).join(" - ");
    const tailParts = tail.split(",").map((x) => x.trim()).filter(Boolean);
    if (tailParts.length >= 2) {
      parts.district = tailParts[0];
      parts.city = tailParts.slice(1).join(", ");
    } else {
      parts.district = tailParts[0] ?? "";
    }
  } else {
    const comma = rest.split(",").map((x) => x.trim()).filter(Boolean);
    if (comma.length >= 4) {
      head = comma.slice(0, -2).join(", ");
      parts.district = comma[comma.length - 2];
      parts.city = comma[comma.length - 1];
    } else if (comma.length === 3 && !/^\d+[a-z]?$/i.test(comma[1])) {
      head = comma[0];
      parts.district = comma[1];
      parts.city = comma[2];
    }
  }
  const numbered = head.match(/^(.*?)[,\s]+(n[ºo.]?\s*)?(\d+[a-z]?)$/i);
  if (numbered && numbered[1].trim()) {
    parts.street = numbered[1].replace(/,\s*$/, "").trim();
    parts.number = numbered[3];
  } else {
    parts.street = head;
  }
  return parts;
}

/** Junta os campos da ficha no formato guardado de sempre. */
export function composeStudentAddress(parts: StudentFichaParts): string {
  let address = parts.street.trim();
  if (parts.number.trim()) address += `${address ? ", " : ""}${parts.number.trim()}`;
  if (parts.district.trim()) address += `${address ? " - " : ""}${parts.district.trim()}`;
  if (parts.city.trim()) {
    address += `${address ? ", " : ""}${parts.city.trim()}${parts.state.trim() ? ` - ${parts.state.trim().toUpperCase().slice(0, 2)}` : ""}`;
  } else if (parts.state.trim()) {
    address += `${address ? " - " : ""}${parts.state.trim().toUpperCase().slice(0, 2)}`;
  }
  const zipDigits = parts.zip.replace(/\D/g, "").slice(0, 8);
  if (zipDigits) {
    address += `${address ? " - " : ""}${zipDigits.length === 8 ? `${zipDigits.slice(0, 5)}-${zipDigits.slice(5)}` : zipDigits}`;
  }
  return address;
}

/** RG e ponto de referência nas observações, sem apagar o resto delas. */
export function composeStudentNotes(
  notes: string | null | undefined,
  rg: string,
  reference: string,
): string | null {
  const base = (notes ?? "")
    .replace(/RG:\s*[^·]+/gi, "")
    .replace(/Ponto de referência:\s*[^·]+/gi, "")
    .replace(/\s*·\s*/g, " · ")
    .replace(/^\s*·\s*|\s*·\s*$/g, "")
    .trim();
  const extra = [
    rg.trim() ? `RG: ${rg.trim()}` : "",
    reference.trim() ? `Ponto de referência: ${reference.trim()}` : "",
  ].filter(Boolean).join(" · ");
  return [base, extra].filter(Boolean).join(" · ") || null;
}

/** Idade da ficha, calculada da data de nascimento. */
export function ageFromBirthDate(birthDate: string | null | undefined, today = new Date()): number | null {
  if (!birthDate) return null;
  const m = birthDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const birth = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(birth.getTime()) || birth > today) return null;
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) age--;
  return age >= 0 && age < 130 ? age : null;
}

import { describe, expect, it } from "vitest";
import { parseVoiceIntent, parseVoiceStudentRegistration, spokenDigits } from "./voice-agent";

describe("cadastro de aluno por voz", () => {
  it("preenche nome, endereço, referência, WhatsApp, CPF e RG ditados", () => {
    const draft = parseVoiceStudentRegistration(
      "faz um cadastro de aluno, o nome dele é José Antônio Marques, rua das Flores número 123, " +
        "bairro Jardim das Ipês, cidade Suzano, ponto de referência perto do mercado, " +
        "WhatsApp onze nove oito dois quatro sete dois cinco oito sete, " +
        "CPF um dois três quatro cinco seis sete oito nove zero um, RG um dois três quatro cinco seis sete",
    );
    expect(draft.name).toBe("José Antônio Marques");
    expect(draft.address).toBe("Rua das Flores, 123 - Jardim das Ipês, Suzano");
    expect(draft.reference).toBe("Perto do Mercado");
    expect(draft.whatsapp).toBe("(11) 98247-2587");
    expect(draft.cpf).toBe("123.456.789-01");
    expect(draft.rg).toBe("1234567");
  });

  it("nunca aceita senha por voz", () => {
    const draft = parseVoiceStudentRegistration(
      "cadastro de aluno, nome Maria Silva, senha um dois três quatro, WhatsApp onze nove um dois três quatro cinco seis sete oito",
    );
    expect(draft).not.toHaveProperty("access_password");
    expect(draft.name).toBe("Maria Silva");
    expect(draft.whatsapp).toBe("(11) 91234-5678");
  });

  it("entende nascimento falado e dígitos", () => {
    const draft = parseVoiceStudentRegistration("nome Ana Souza, nasceu em 12 de março de 1990, sexo feminino");
    expect(draft.birth_date).toBe("1990-03-12");
    expect(draft.gender).toBe("F");
    expect(spokenDigits("nove oito dois")).toBe("982");
  });
});

describe("comando de voz inteligente", () => {
  it("vencimentos por período relativo", () => {
    expect(parseVoiceIntent("procura para mim quem está vencendo daqui a três dias")).toEqual({
      kind: "vencimentos", fromDays: 3, toDays: 3, label: "daqui a 3 dias",
    });
    expect(parseVoiceIntent("quem está vencendo daqui a dois dias")).toMatchObject({ kind: "vencimentos", fromDays: 2, toDays: 2 });
    expect(parseVoiceIntent("quem está vencendo hoje")).toMatchObject({ kind: "vencimentos", fromDays: 0, toDays: 0 });
    expect(parseVoiceIntent("quem vence amanhã")).toMatchObject({ kind: "vencimentos", fromDays: 1, toDays: 1 });
    expect(parseVoiceIntent("quem venceu ontem")).toMatchObject({ kind: "vencimentos", fromDays: -1, toDays: -1 });
    expect(parseVoiceIntent("quem está inadimplente")).toMatchObject({ kind: "vencimentos", toDays: -1 });
    expect(parseVoiceIntent("quem vence nos próximos sete dias")).toMatchObject({ kind: "vencimentos", fromDays: 0, toDays: 7 });
  });

  it("buscas e ações principais", () => {
    expect(parseVoiceIntent("abre contas a pagar")).toEqual({ kind: "abrir", path: "/pagar", label: "Contas a Pagar" });
    expect(parseVoiceIntent("procura o aluno José Antônio")).toEqual({ kind: "buscar-aluno", query: "José Antônio" });
    expect(parseVoiceIntent("libera a catraca")).toEqual({ kind: "liberar-catraca" });
    expect(parseVoiceIntent("fala na academia: guardem os pesos")).toEqual({ kind: "anuncio", text: "guardem os pesos" });
    expect(parseVoiceIntent("aniversariantes de hoje")).toEqual({ kind: "aniversariantes", scope: "hoje" });
    expect(parseVoiceIntent("quanto entrou no caixa hoje")).toEqual({ kind: "caixa-hoje" });
    expect(parseVoiceIntent("quem treinou hoje")).toEqual({ kind: "frequencia-hoje" });
  });
});

describe("tela aberta por voz: salvar, cancelar e corrigir", () => {
  it("entende pode salvar / pode cancelar / fechar", async () => {
    const { parseVoiceFormCommand, isStudentRegistrationCommand } = await import("./voice-agent");
    expect(parseVoiceFormCommand("pode salvar")).toEqual({ kind: "salvar" });
    expect(parseVoiceFormCommand("pode cancelar")).toEqual({ kind: "cancelar" });
    expect(parseVoiceFormCommand("pode fechar")).toEqual({ kind: "fechar" });
    expect(isStudentRegistrationCommand("faça um cadastro")).toBe(true);
    expect(isStudentRegistrationCommand("faz um cadastro de aluno")).toBe(true);
  });

  it("corrige a escrita do nome e de outros campos", async () => {
    const { parseVoiceFormCommand } = await import("./voice-agent");
    expect(parseVoiceFormCommand("não é assim que escreve, escreve Jefferson com J")).toEqual({
      kind: "corrigir", draft: { name: "Jefferson" },
    });
    expect(parseVoiceFormCommand("corrige o nome para Jefferson Gomes")).toEqual({
      kind: "corrigir", draft: { name: "Jefferson Gomes" },
    });
    expect(parseVoiceFormCommand("escreve o bairro Jardim das Ipês")).toMatchObject({
      kind: "corrigir", draft: { district: "Jardim das Ipês" },
    });
    expect(parseVoiceFormCommand("apaga o WhatsApp")).toEqual({ kind: "apagar-campo", field: "whatsapp" });
  });

  it("endereço em frases separadas compõe rua, número, bairro e cidade", async () => {
    const { parseVoiceStudentRegistration, composeVoiceAddress } = await import("./voice-agent");
    const parts = {
      ...parseVoiceStudentRegistration("rua das Flores"),
      ...parseVoiceStudentRegistration("número 123"),
      ...parseVoiceStudentRegistration("bairro Jardim das Ipês"),
      ...parseVoiceStudentRegistration("cidade Suzano"),
    };
    expect(composeVoiceAddress(parts)).toBe("Rua das Flores, 123 - Jardim das Ipês, Suzano");
  });
});

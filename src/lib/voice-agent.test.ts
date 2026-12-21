import { describe, expect, it } from "vitest";
import { joinVoiceChunk, nextVoiceStudentField, parseVoiceFieldFocus, parseVoiceFieldSegments, parseVoiceIntent, parseVoiceStudentRegistration, spokenDigits, spokenEmail, spokenState, voiceValueForField } from "./voice-agent";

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

  it("grupo por extenso é um número: RG soletrado grupo a grupo", () => {
    // Exemplo do Ademar, com pausa entre os grupos: 41 + 149 + 727.
    expect(spokenDigits("quarenta e um")).toBe("41");
    expect(spokenDigits("cento e quarenta e nove")).toBe("149");
    expect(spokenDigits("setecentos e vinte e sete")).toBe("727");
    expect(spokenDigits("quarenta e um cento e quarenta e nove setecentos e vinte e sete")).toBe("41149727");
    expect(voiceValueForField("rg", "quarenta e um cento e quarenta e nove setecentos e vinte e sete")).toEqual({ rg: "41149727" });
    // CPF, WhatsApp e CEP no mesmo jeito de falar.
    expect(spokenDigits("cento e vinte e três quatrocentos e cinquenta e seis")).toBe("123456");
    expect(spokenDigits("onze noventa e oito")).toBe("1198");
    expect(spokenDigits("zero oitenta e um")).toBe("081");
    expect(spokenDigits("cento e cinco")).toBe("105");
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
    // Uma tela de cada vez: fecha a aberta pelo nome dela.
    expect(parseVoiceFormCommand("fecha a tela")).toEqual({ kind: "fechar" });
    expect(parseVoiceFormCommand("fecha mensagem")).toEqual({ kind: "fechar" });
    expect(parseVoiceFormCommand("fecha as mensagens")).toEqual({ kind: "fechar" });
    expect(parseVoiceFormCommand("fecha cadastro")).toEqual({ kind: "fechar" });
    expect(parseVoiceFormCommand("fecha a música")).toEqual({ kind: "fechar" });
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

describe("campo a campo lendo os rótulos da tela", () => {
  it("falar o campo muda o foco e o resto entra nele", async () => {
    const { parseVoiceFieldFocus, voiceValueForField } = await import("./voice-agent");
    expect(parseVoiceFieldFocus("nome do aluno Theo Gomes Almeida")).toMatchObject({ field: "name", value: "Theo Gomes Almeida" });
    expect(parseVoiceFieldFocus("CPF")).toMatchObject({ field: "cpf", value: "" });
    expect(parseVoiceFieldFocus("agora o telefone")).toMatchObject({ field: "whatsapp", value: "" });
    expect(parseVoiceFieldFocus("data de nascimento")).toMatchObject({ field: "birth_date", value: "" });
    expect(voiceValueForField("cpf", "um dois três quatro cinco seis sete oito nove zero um")).toEqual({ cpf: "123.456.789-01" });
    expect(voiceValueForField("whatsapp", "onze nove oito dois quatro sete dois cinco oito sete")).toEqual({ whatsapp: "(11) 98247-2587" });
    expect(voiceValueForField("name", "Theo Gomes Almeida")).toEqual({ name: "Theo Gomes Almeida" });
  });

  it("data de nascimento falada por extenso", async () => {
    const { parseBirth, voiceValueForField } = await import("./voice-agent");
    expect(parseBirth("dezoito de dezembro de dois mil e seis")).toBe("2006-12-18");
    expect(parseBirth("5 de maio de 2010")).toBe("2010-05-05");
    expect(parseBirth("18 do 12 de 2006")).toBe("2006-12-18");
    expect(parseBirth("mil novecentos e noventa e cinco".replace(/^/, "tres de marco de "))).toBe("1995-03-03");
    expect(voiceValueForField("birth_date", "dezoito de dezembro de dois mil e seis")).toEqual({ birth_date: "2006-12-18" });
  });

  it("comandos apague, salva, volta e botão pelo nome", async () => {
    const { parseVoiceFormCommand, parseVoiceIntent } = await import("./voice-agent");
    expect(parseVoiceFormCommand("apague")).toEqual({ kind: "apagar-atual" });
    expect(parseVoiceFormCommand("salva")).toEqual({ kind: "salvar" });
    expect(parseVoiceFormCommand("cancela")).toEqual({ kind: "cancelar" });
    expect(parseVoiceFormCommand("volta na tela inicial")).toEqual({ kind: "voltar-inicio" });
    expect(parseVoiceFormCommand("entra no botão mensagens")).toEqual({ kind: "clicar-botao", label: "mensagens" });
    expect(parseVoiceFormCommand("próximo campo")).toEqual({ kind: "proximo-campo" });
    // "próximo" sozinho, lendo os campos, também avança.
    expect(parseVoiceFormCommand("próximo")).toEqual({ kind: "proximo-campo" });
    expect(parseVoiceFormCommand("próxima")).toEqual({ kind: "proximo-campo" });
    expect(parseVoiceFormCommand("excluir")).toEqual({ kind: "excluir" });
    expect(parseVoiceFormCommand("apagar a mensalidade")).toEqual({ kind: "excluir" });
    expect(parseVoiceIntent("volta na tela inicial")).toEqual({ kind: "inicio" });
    expect(parseVoiceIntent("entra em contas a pagar")).toMatchObject({ kind: "abrir", path: "/pagar" });
    // Mensagens/Música são botões do cabeçalho: abre clicando pelo nome.
    expect(parseVoiceIntent("abre mensagens")).toEqual({ kind: "clicar-botao", label: "mensagens" });
    expect(parseVoiceIntent("abre música")).toEqual({ kind: "clicar-botao", label: "musica" });
    expect(parseVoiceIntent("libera a catraca")).toEqual({ kind: "liberar-catraca" });
  });
});

describe("valor e data falados (planos e matrículas)", () => {
  it("valor por extenso e com centavos", async () => {
    const { spokenMoney } = await import("./voice-agent");
    expect(spokenMoney("setenta")).toBe("70,00");
    expect(spokenMoney("setenta reais")).toBe("70,00");
    expect(spokenMoney("cinquenta e nove e noventa")).toBe("59,90");
    expect(spokenMoney("cinquenta e quatro noventa")).toBe("54,90");
    expect(spokenMoney("cento e vinte")).toBe("120,00");
    expect(spokenMoney("54,90")).toBe("54,90");
    expect(spokenMoney("dez")).toBe("10,00");
  });

  it("data de início/vencimento falada", async () => {
    const { parseVoiceDateValue } = await import("./voice-agent");
    const today = new Date(2026, 11, 18);
    expect(parseVoiceDateValue("hoje", today)).toBe("2026-12-18");
    expect(parseVoiceDateValue("amanhã", today)).toBe("2026-12-19");
    expect(parseVoiceDateValue("dezoito de dezembro de dois mil e vinte e sete", today)).toBe("2027-12-18");
    expect(parseVoiceDateValue("18/01/2028", today)).toBe("2028-01-18");
  });
});

describe("volume da voz por comando de voz", () => {
  it("aumenta e diminui o volume da voz", () => {
    expect(parseVoiceIntent("aumenta o volume da voz")).toEqual({ kind: "volume-voz", action: "aumentar" });
    expect(parseVoiceIntent("aumentar o volume da voz")).toEqual({ kind: "volume-voz", action: "aumentar" });
    expect(parseVoiceIntent("diminui o volume da voz")).toEqual({ kind: "volume-voz", action: "diminuir" });
    expect(parseVoiceIntent("baixa o volume da voz")).toEqual({ kind: "volume-voz", action: "diminuir" });
    expect(parseVoiceIntent("deixa a voz mais baixa")).toEqual({ kind: "volume-voz", action: "diminuir" });
    expect(parseVoiceIntent("aumenta o volume da voz em cinquenta")).toEqual({
      kind: "volume-voz", action: "aumentar", value: 50,
    });
  });

  it("volume da voz em X, falado ou digitado", () => {
    expect(parseVoiceIntent("volume da voz em duzentos")).toEqual({
      kind: "volume-voz", action: "definir", value: 200,
    });
    expect(parseVoiceIntent("coloca o volume da voz em 200%")).toEqual({
      kind: "volume-voz", action: "definir", value: 200,
    });
    expect(parseVoiceIntent("volume da voz para quatrocentos por cento")).toEqual({
      kind: "volume-voz", action: "definir", value: 400,
    });
    expect(parseVoiceIntent("volume da voz no máximo")).toEqual({
      kind: "volume-voz", action: "definir", value: 600,
    });
  });

  it("volume sozinho pode ser a música e não vira volume da voz", () => {
    expect(parseVoiceIntent("aumenta o volume").kind).toBe("desconhecido");
    expect(parseVoiceIntent("volume da voz").kind).toBe("desconhecido");
  });
});

describe("menu e tela pelo nome falado, com ou sem abre", () => {
  it("menus da barra de cima abrem pelo nome sozinho", () => {
    expect(parseVoiceIntent("financeiro")).toEqual({ kind: "abrir-menu", label: "Financeiro" });
    expect(parseVoiceIntent("aplicativos")).toEqual({ kind: "abrir-menu", label: "Aplicativos" });
    expect(parseVoiceIntent("controle")).toEqual({ kind: "abrir-menu", label: "Controle" });
    expect(parseVoiceIntent("pesquisa")).toEqual({ kind: "abrir-menu", label: "Pesquisa" });
    expect(parseVoiceIntent("utilitários")).toEqual({ kind: "abrir-menu", label: "Utilitários" });
    expect(parseVoiceIntent("relatórios")).toEqual({ kind: "abrir-menu", label: "Relatórios" });
    expect(parseVoiceIntent("abre o menu financeiro")).toEqual({ kind: "abrir-menu", label: "Financeiro" });
  });

  it("cadastro de aluno e de matrículas entram na hora", () => {
    expect(parseVoiceIntent("cadastro de aluno")).toMatchObject({ kind: "cadastro-aluno" });
    expect(parseVoiceIntent("cadastro de alunos")).toMatchObject({ kind: "abrir", path: "/alunos" });
    expect(parseVoiceIntent("cadastro de matrícula")).toMatchObject({ kind: "abrir", path: "/matriculas" });
    expect(parseVoiceIntent("cadastro de matrículas")).toMatchObject({ kind: "abrir", path: "/matriculas" });
    expect(parseVoiceIntent("controle de matrículas")).toMatchObject({ kind: "abrir", path: "/matriculas" });
  });

  it("telas pelo nome sozinho e com abre", () => {
    expect(parseVoiceIntent("contas a pagar")).toMatchObject({ kind: "abrir", path: "/pagar" });
    expect(parseVoiceIntent("contas a receber")).toMatchObject({ kind: "abrir", path: "/receber" });
    expect(parseVoiceIntent("alunos")).toMatchObject({ kind: "abrir", path: "/alunos" });
    expect(parseVoiceIntent("funcionários")).toMatchObject({ kind: "abrir", path: "/funcionarios" });
    expect(parseVoiceIntent("check-ins")).toMatchObject({ kind: "abrir", path: "/parceiros" });
    expect(parseVoiceIntent("abre relatórios")).toMatchObject({ kind: "abrir", path: "/relatorios" });
    expect(parseVoiceIntent("mensagens")).toEqual({ kind: "clicar-botao", label: "mensagens" });
    expect(parseVoiceIntent("alt professor")).toMatchObject({ kind: "abrir", path: "/professor" });
  });

  it("valor de campo não vira navegação", () => {
    expect(parseVoiceIntent("valor setenta").kind).toBe("desconhecido");
    expect(parseVoiceIntent("nome do aluno Theo Gomes").kind).toBe("desconhecido");
    expect(parseVoiceIntent("modalidade musculação").kind).toBe("desconhecido");
  });

  it("troca de campo no meio da fala sem misturar WhatsApp, e-mail e nascimento", () => {
    const segments = parseVoiceFieldSegments(
      "WhatsApp onze nove oito dois quatro sete dois cinco oito sete, " +
        "e-mail theo arroba gmail ponto com, data de nascimento dezoito de dezembro de dois mil e seis",
    );
    expect(segments.map((x) => x.field)).toEqual(["whatsapp", "email", "birth_date"]);
    expect(voiceValueForField("whatsapp", segments[0].value).whatsapp).toBe("(11) 98247-2587");
    expect(voiceValueForField("email", segments[1].value).email).toBe("theo@gmail.com");
    expect(voiceValueForField("birth_date", segments[2].value).birth_date).toBe("2006-12-18");
  });

  it("ficha completa campo a campo: RG, rua, número, bairro, cidade e CEP", () => {
    const segments = parseVoiceFieldSegments(
      "RG um dois três quatro cinco, rua das Flores, número cento e vinte e três, " +
        "bairro Centro, cidade Suzano, CEP zero oito seis zero zero zero zero zero",
    );
    expect(segments.map((x) => x.part ?? x.field)).toEqual(
      ["rg", "street", "number", "district", "city", "zip"],
    );
    expect(voiceValueForField("rg", segments[0].value).rg).toBe("12345");
    expect(voiceValueForField("address", segments[2].value, "number").number).toBe("123");
    expect(voiceValueForField("address", segments[5].value, "zip").zip).toBe("08600000");
  });

  it("e-mail com símbolos e número falados: underline, arroba, ponto", () => {
    // Exemplo do Ademar: símbolo falado é símbolo, não a palavra escrita.
    expect(spokenEmail("guitar underline vinte e dois arroba hotmail ponto com"))
      .toBe("guitar_22@hotmail.com");
    expect(voiceValueForField("email", "guitar underline vinte e dois arroba hotmail ponto com").email)
      .toBe("guitar_22@hotmail.com");
    expect(spokenEmail("theo ponto gomes hífen dois dois arroba gmail ponto com ponto br"))
      .toBe("theo.gomes-22@gmail.com.br");
    // Pedaço ditado depois da pausa começa com o símbolo e ele fica.
    expect(spokenEmail("underline vinte e dois")).toBe("_22");
    expect(spokenEmail("ponto com")).toBe(".com");
  });

  it("e-mail falado sozinho foca o campo e-mail", () => {
    expect(parseVoiceFieldFocus("e-mail")?.field).toBe("email");
    expect(parseVoiceFieldFocus("e mail theo arroba gmail ponto com")?.field).toBe("email");
    expect(parseVoiceFieldFocus("email")?.field).toBe("email");
  });
});

describe("e-mail soletrado em pedaços e endereço campo a campo", () => {
  it("soletrar, pausar e falar underline continua sem apagar o prefixo", () => {
    let value = "";
    let preview = "";
    let lastFinal = "";
    const feed = (text: string, interim = false, restart = false) => {
      const joined = joinVoiceChunk(value, spokenEmail(text), preview, restart, interim, lastFinal);
      value = joined.value;
      preview = joined.preview;
      if (!interim) lastFinal = spokenEmail(text);
    };
    feed("a b c d e f", true);
    feed("a b c d e f");
    feed("underline", true);
    feed("underline vinte e dois");
    feed("arroba exemplo ponto com");
    expect(value).toBe("abcdef_22@exemplo.com");
    // Mesmo pedaço final repetido não duplica nem apaga.
    feed("arroba exemplo ponto com");
    expect(value).toBe("abcdef_22@exemplo.com");
    // Só depois de apagar o campo o pedaço novo começa do zero.
    value = ""; preview = ""; lastFinal = "";
    feed("x y z", false, true);
    expect(value).toBe("xyz");
  });

  it("letras pelo nome e símbolos falados", () => {
    expect(spokenEmail("ge u i aga underline vinte e dois")).toBe("guih_22");
    expect(spokenEmail("anderline dois dois a roba exemplo ponto com")).toBe("_22@exemplo.com");
  });

  it("apaga só o campo falado, inclusive parte do endereço", async () => {
    const { parseVoiceFormCommand } = await import("./voice-agent");
    expect(parseVoiceFormCommand("apaga o e-mail")).toEqual({ kind: "apagar-campo", field: "email" });
    expect(parseVoiceFormCommand("apague o número")).toEqual({
      kind: "apagar-campo", field: "address", part: "number",
    });
    expect(parseVoiceFormCommand("apaga o bairro")).toEqual({
      kind: "apagar-campo", field: "address", part: "district",
    });
  });

  it("próximo anda rua, número, bairro, cidade, UF, CEP e referência sem Status", () => {
    let current: { field: any; part?: any } = { field: "address", part: "street" };
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      current = nextVoiceStudentField(current, 1);
      seen.push(current.part ?? current.field);
    }
    expect(seen).toEqual(["number", "district", "city", "state", "zip", "reference"]);
    expect(nextVoiceStudentField({ field: "reference" }, 1).field).toBe("medical_notes");
  });

  it("nome do campo de endereço foca direto e UF São Paulo vira SP", () => {
    expect(parseVoiceFieldFocus("número")).toMatchObject({ field: "address", part: "number" });
    expect(parseVoiceFieldFocus("bairro")).toMatchObject({ field: "address", part: "district" });
    expect(parseVoiceFieldFocus("cidade")).toMatchObject({ field: "address", part: "city" });
    expect(parseVoiceFieldFocus("UF São Paulo")).toMatchObject({ field: "address", part: "state" });
    expect(voiceValueForField("address", "São Paulo", "state").state).toBe("SP");
    expect(spokenState("esse pê")).toBe("SP");
    expect(parseVoiceFieldFocus("CEP")).toMatchObject({ field: "address", part: "zip" });
    expect(parseVoiceFieldFocus("ponto de referência")).toMatchObject({ field: "reference" });
  });

  it("número falado junto no fim da rua separa para o campo Número", () => {
    // Ele lê a ficha e fala rua e número de uma vez, sem dizer "número".
    const digitado = parseVoiceStudentRegistration("endereço rua das Flores dois três meia");
    expect(digitado.street).toBe("Rua das Flores");
    expect(digitado.number).toBe("236");
    const extenso = parseVoiceStudentRegistration("rua das Flores duzentos e trinta e seis");
    expect(extenso.street).toBe("Rua das Flores");
    expect(extenso.number).toBe("236");
    const algarismo = parseVoiceStudentRegistration("avenida Paulista 1000");
    expect(algarismo.street).toBe("Avenida Paulista");
    expect(algarismo.number).toBe("1000");
    // Nome de rua com número no meio não é tocado.
    const nomeComNumero = parseVoiceStudentRegistration("rua Quinze de Novembro");
    expect(nomeComNumero.street).toBe("Rua Quinze de Novembro");
    expect(nomeComNumero.number).toBeUndefined();
    // Dizer "número" em seguida continua mandando.
    const rotulado = parseVoiceStudentRegistration("rua das Flores, número cento e vinte e três");
    expect(rotulado.street).toBe("Rua das Flores");
    expect(rotulado.number).toBe("123");
  });

  it("sequência do endereço: bairro, cidade, UF, CEP e referência", () => {
    expect(parseVoiceStudentRegistration("bairro Centro").district).toBe("Centro");
    expect(parseVoiceStudentRegistration("cidade Mogi das Cruzes").city).toBe("Mogi das Cruzes");
    expect(voiceValueForField("address", "Mogi das Cruzes", "city").city).toBe("Mogi das Cruzes");
    expect(voiceValueForField("address", "São Paulo", "state").state).toBe("SP");
    expect(voiceValueForField("address", "zero oito meia sete", "zip").zip).toBe("0867");
    expect(parseVoiceStudentRegistration("ponto de referência perto do mercado").reference)
      .toBe("Perto do Mercado");
    // Depois do bairro fechado, o próximo da sequência é a cidade.
    expect(nextVoiceStudentField({ field: "address", part: "district" }, 1))
      .toEqual({ field: "address", part: "city" });
    expect(nextVoiceStudentField({ field: "address", part: "city" }, 1))
      .toEqual({ field: "address", part: "state" });
    expect(nextVoiceStudentField({ field: "address", part: "state" }, 1))
      .toEqual({ field: "address", part: "zip" });
    expect(nextVoiceStudentField({ field: "address", part: "zip" }, 1).field).toBe("reference");
  });

  it("CEP pausado com meia junta os pedaços", () => {
    expect(spokenDigits("zero oitocentos")).toBe("0800");
    expect(spokenDigits("zero oito meia sete")).toBe("0867");
    const first = joinVoiceChunk("", spokenDigits("zero oitocentos"), "", false, false, "");
    const second = joinVoiceChunk(first.value, spokenDigits("zero oito meia sete"), "", false, false, "0800");
    expect(second.value).toBe("08000867");
  });
});

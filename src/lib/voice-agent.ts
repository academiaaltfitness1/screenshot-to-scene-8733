// Agente de voz do ALT FITNESS — cadastro de aluno ditado.
//
// Ademar fala, por exemplo:
//   "faz um cadastro de aluno, o nome dele é José Antônio Marques,
//    rua das Flores número 123, bairro Jardim das Ipês, cidade Suzano,
//    ponto de referência perto do mercado, WhatsApp onze nove oito dois
//    quatro sete dois cinco oito sete, CPF ..., RG ..."
// O agente só PREENCHE o formulário: nunca salva sozinho e nunca aceita
// senha por voz. Quem confere e clica em Salvar é o administrador.

export interface VoiceStudentDraft {
  name?: string;
  // Partes do endereço, para ir escrevendo campo a campo conforme ele fala
  // ("rua..." numa frase, "número..." na seguinte) sem perder o que já entrou.
  street?: string;
  number?: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
  cpf?: string;
  rg?: string;
  whatsapp?: string;
  email?: string;
  birth_date?: string;
  gender?: string;
  address?: string;
  reference?: string;
  status?: string;
  notes?: string;
  medical_notes?: string;
}

const DIGIT_WORDS: Record<string, string> = {
  zero: "0", um: "1", uma: "1", dois: "2", duas: "2", tres: "3", quatro: "4",
  cinco: "5", seis: "6", meia: "6", sete: "7", oito: "8", nove: "9",
  // DDD e grupos falados como número inteiro: "onze" -> 11, "noventa" -> 90.
  dez: "10", onze: "11", doze: "12", treze: "13", quatorze: "14", catorze: "14",
  quinze: "15", dezesseis: "16", dezessete: "17", dezoito: "18", dezenove: "19",
  vinte: "20", trinta: "30", quarenta: "40", cinquenta: "50", sessenta: "60",
  setenta: "70", oitenta: "80", noventa: "90",
};

const MONTHS: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

const HUNDRED_WORDS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, trezentos: 300, quatrocentos: 400,
  quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800,
  novecentos: 900,
};

/** Extrai só os dígitos falados/digitados: "onze nove oito..." vira sequência.
 *  Grupo falado por extenso é UM número, não dígitos soltos: "quarenta e um"
 *  é 41 (não 401), "cento e quarenta e nove" é 149 e "setecentos e vinte e
 *  sete" é 727 — é assim que ele soletra RG/CPF/CEP, grupo a grupo. */
export function spokenDigits(text: string): string {
  const tokens = stripAccents(text.toLowerCase()).split(/[^a-z0-9]+/).filter(Boolean);
  let out = "";
  let i = 0;
  const unitAt = (j: number) => {
    const w = DIGIT_WORDS[tokens[j] ?? ""];
    return w != null && w.length === 1 ? Number(w) : null;
  };
  while (i < tokens.length) {
    const token = tokens[i];
    if (/^\d+$/.test(token)) {
      // "onze" transcrito como 11 no DDD é comum; mantém como veio.
      out += token;
      i += 1;
    } else if (HUNDRED_WORDS[token] != null) {
      // Centena + resto com "e": "cento e quarenta e nove", "cento e cinco".
      let value = HUNDRED_WORDS[token];
      let j = i + 1;
      if (tokens[j] === "e") {
        const rest = DIGIT_WORDS[tokens[j + 1] ?? ""];
        if (rest != null) {
          value += Number(rest);
          j += 2;
          // Dezena + unidade: "...e quarenta e nove".
          if (rest.length === 2 && Number(rest) >= 20 && tokens[j] === "e" && unitAt(j + 1) != null) {
            value += unitAt(j + 1)!;
            j += 2;
          }
        }
      }
      out += String(value).padStart(3, "0");
      i = j;
    } else if (DIGIT_WORDS[token] != null && DIGIT_WORDS[token].length === 2) {
      // Dezena/teen: "quarenta e um" é 41; sem "e" fica o grupo ("quarenta").
      let value = Number(DIGIT_WORDS[token]);
      let j = i + 1;
      if (value >= 20 && tokens[j] === "e" && unitAt(j + 1) != null) {
        value += unitAt(j + 1)!;
        j += 2;
      }
      out += String(value).padStart(2, "0");
      i = j;
    } else if (DIGIT_WORDS[token] != null) {
      out += DIGIT_WORDS[token];
      i += 1;
    } else if (token === "x") {
      out += "X";
      i += 1;
    } else {
      i += 1;
    }
  }
  return out;
}

const EMAIL_SYMBOLS: Record<string, string> = {
  underline: "_", underscore: "_", anderline: "_", under: "_",
  sublinhado: "_", arroba: "@", arrouba: "@", ponto: ".", hifen: "-",
  traco: "-", barra: "/", mais: "+", cerquilha: "#",
};

// Nome das letras quando ele soletra: "gê u i agá..." pode vir transcrito
// assim, não só "g u i h". Só vira letra em sequência soletrada (3+),
// para palavra normal do e-mail não ser trocada.
const LETTER_NAMES: Record<string, string> = {
  a: "a", be: "b", ce: "c", de: "d", e: "e", efe: "f", ge: "g",
  aga: "h", agah: "h", i: "i", jota: "j", ka: "k", capa: "k", ele: "l",
  eme: "m", ene: "n", o: "o", pe: "p", que: "q", erre: "r", esse: "s",
  te: "t", u: "u", ve: "v", xis: "x", ipsilon: "y", ze: "z",
};

/** E-mail ditado: "guitar underline vinte e dois arroba hotmail ponto com"
 *  vira guitar_22@hotmail.com. Símbolo falado é símbolo, não a palavra:
 *  underline/underscore = _, arroba = @, ponto = ., hífen/traço = -,
 *  barra = /. Número por extenso entra como número ("vinte e dois" = 22,
 *  "dois dois" = 22), e o resto junta sem espaço, como e-mail é. */
export function spokenEmail(raw: string): string {
  const rawTokens = stripAccents(raw.toLowerCase())
    .replace(/@/g, " arroba ")
    .replace(/\bunder\s+line\b/g, "underline")
    .replace(/\btraco\s+baixo\b/g, "underline")
    .replace(/\ba\s+roba\b/g, "arroba")
    .split(/[^a-z0-9._\-+/]+/)
    .filter(Boolean);
  const tokens = rawTokens.map((token, index) => {
    if (token.length === 1 || LETTER_NAMES[token] == null) return token;
    const around = rawTokens.slice(Math.max(0, index - 2), index + 3);
    const spelled = around.filter((t) => t.length === 1 || LETTER_NAMES[t] != null).length;
    return spelled >= 3 ? LETTER_NAMES[token] : token;
  });
  let out = "";
  let i = 0;
  const isNumberWord = (t: string | undefined) =>
    t != null && (DIGIT_WORDS[t] != null || HUNDRED_WORDS[t] != null);
  while (i < tokens.length) {
    const token = tokens[i];
    if (EMAIL_SYMBOLS[token] != null) {
      out += EMAIL_SYMBOLS[token];
      i += 1;
    } else if (isNumberWord(token)) {
      // Grupo de números falado junto: "vinte e dois", "dois dois",
      // "cento e vinte e tres" — um número só, pela mesma leitura do RG.
      const group: string[] = [];
      while (i < tokens.length && (isNumberWord(tokens[i]) || (tokens[i] === "e" && isNumberWord(tokens[i + 1])))) {
        group.push(tokens[i]);
        i += 1;
      }
      out += spokenDigits(group.join(" "));
    } else {
      out += token;
      i += 1;
    }
  }
  // Sem cortar símbolo das pontas: pedaço ditado em pausa pode começar
  // com "underline..." ou "ponto com" e o símbolo é parte do e-mail.
  return out.replace(/\.{2,}/g, ".");
}

function formatCpf(digits: string): string {
  const d = digits.replace(/\D/g, "").slice(0, 11);
  if (d.length !== 11) return d;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatWhatsapp(digits: string): string {
  let d = digits.replace(/\D/g, "");
  if (d.startsWith("55") && d.length > 11) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

function titleCase(text: string): string {
  const small = new Set(["de", "da", "do", "das", "dos", "e"]);
  return text
    .trim()
    .split(/\s+/)
    .map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

type FieldKey = "name" | "street" | "number" | "district" | "city" | "state" | "zip" | "reference" | "whatsapp" | "cpf" | "rg" | "email" | "birth" | "gender" | "status" | "notes" | "medical" | "password";

// Rótulos falados que abrem cada campo. "senha" entra só para ser descartada:
// senha nunca é aceita por voz nem exibida.
const LABELS: { key: FieldKey; re: RegExp }[] = [
  { key: "password", re: /\bsenha\b/gi },
  { key: "reference", re: /\bponto de refer[êe]ncia\b|\brefer[êe]ncia\b/gi },
  { key: "whatsapp", re: /\bwhats\s?app\b|\btelefone\b|\bcelular\b/gi },
  { key: "cpf", re: /\bcpf\b/gi },
  { key: "rg", re: /\brg\b/gi },
  { key: "email", re: /\be-?mail\b|\bimeio\b|\bcorreio eletr[ôo]nico\b/gi },
  { key: "birth", re: /\bdata de nascimento\b|\bnascimento\b|\bnasceu(?:\s+em)?\b/gi },
  { key: "gender", re: /\bsexo\b/gi },
  { key: "status", re: /\bstatus\b|\bsitua[çc][ãa]o\b/gi },
  { key: "medical", re: /\bobserva[çc][õo]es m[ée]dicas\b/gi },
  { key: "notes", re: /\bobserva[çc][õo]es(?: gerais)?\b/gi },
  { key: "district", re: /\bbairro\b/gi },
  { key: "city", re: /\bcidade\b/gi },
  { key: "state", re: /\bestado\b|\buf\b/gi },
  { key: "zip", re: /\bcep\b/gi },
  { key: "number", re: /\bn[úu]mero\b/gi },
  { key: "street", re: /\bendere[çc]o\b|\brua\b|\bavenida\b|\bav\.?\b|\btravessa\b|\balameda\b|\bestrada\b/gi },
  { key: "name", re: /\bnome(?:\s+(?:dele|dela|do aluno|da aluna))?(?:\s+[ée])?\b/gi },
];

function cleanValue(value: string): string {
  return value
    .replace(/^[\s,;:.\-]+/, "")
    .replace(/^(?:é|eh|dele|dela|do aluno|da aluna)\s+/i, "")
    .replace(/[\s,;:.]+$/, "")
    .trim();
}

const CARDINALS: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16,
  dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30,
  quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80,
  noventa: 90, cem: 100, cento: 100, duzentos: 200, trezentos: 300,
  quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700,
  oitocentos: 800, novecentos: 900,
};

/** Número falado por extenso: "dezoito" -> 18, "dois mil e seis" -> 2006,
 *  "mil novecentos e noventa e cinco" -> 1995. */
export function spokenNumber(text: string): number | null {
  const plain = stripAccents(text.toLowerCase()).trim();
  if (/^\d+$/.test(plain)) return Number(plain);
  const tokens = plain.split(/[^a-z]+/).filter((t) => t && t !== "e");
  if (!tokens.length) return null;
  let total = 0;
  let current = 0;
  let seen = false;
  for (const token of tokens) {
    if (token === "mil") {
      current = (current || 1) * 1000;
      total += current;
      current = 0;
      seen = true;
    } else if (CARDINALS[token] != null) {
      current += CARDINALS[token];
      seen = true;
    } else {
      return null;
    }
  }
  return seen ? total + current : null;
}

function birthISO(day: number | null, month: number | null, year: number | null): string | undefined {
  if (!day || !month || !year) return undefined;
  if (day < 1 || day > 31 || month < 1 || month > 12) return undefined;
  const y = year < 100 ? (year > 30 ? 1900 + year : 2000 + year) : year;
  if (y < 1900 || y > new Date().getFullYear()) return undefined;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseBirth(value: string): string | undefined {
  const numeric = value.match(/(\d{1,2})[/\s-](\d{1,2})[/\s-](\d{2,4})/);
  if (numeric) return birthISO(Number(numeric[1]), Number(numeric[2]), Number(numeric[3]));
  // "dezoito de dezembro de dois mil e seis", "5 de maio de 2010",
  // "18 do 12 de 2006": três partes separadas por de/do.
  const plain = stripAccents(value.toLowerCase()).replace(/[.,;:]/g, " ").trim();
  const parts = plain.split(/\s+d[eo]\s+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 3) {
    const month = MONTHS[parts[1]] ?? spokenNumber(parts[1]);
    return birthISO(spokenNumber(parts[0]), month, spokenNumber(parts[2]));
  }
  return undefined;
}

/** true quando a fala é o comando de abrir um cadastro de aluno. */
export function isStudentRegistrationCommand(text: string): boolean {
  const plain = stripAccents(text.toLowerCase());
  // "faça um cadastro", "faz um cadastro de aluno", "abre um cadastro",
  // "novo aluno"...: abre a tela de cadastro na hora, sem tela preta.
  return (
    /\b(cadastro|cadastrar|matricular)\b.*\baluno\b/.test(plain) ||
    /\bnovo aluno\b/.test(plain) ||
    /\b(faz|faca|abre|abrir|cria|criar|comeca|comecar|inicia|iniciar|novo|nova)\b[^.]*\bcadastro\b/.test(plain)
  );
}

// Comandos falados com a tela aberta (cadastro, treino): salvar, cancelar e
// corrigir a escrita sem tocar no aparelho. Ex.: "pode salvar",
// "pode cancelar", "não é assim que escreve, escreve Jefferson com J",
// "corrige o nome para Jefferson Gomes", "apaga o WhatsApp".
export type VoiceFormCommand =
  | { kind: "salvar" }
  | { kind: "cancelar" }
  | { kind: "fechar" }
  | { kind: "apagar-atual" }
  | { kind: "voltar-inicio" }
  | { kind: "voltar" }
  | { kind: "proximo-campo" }
  | { kind: "campo-anterior" }
  | { kind: "excluir" }
  | { kind: "clicar-botao"; label: string }
  | { kind: "corrigir"; draft: VoiceStudentDraft }
  | { kind: "apagar-campo"; field: "name" | "whatsapp" | "cpf" | "rg" | "email" | "address" | "reference" | "birth_date"; part?: "street" | "number" | "district" | "city" | "state" | "zip" };

export function parseVoiceFormCommand(raw: string): VoiceFormCommand | null {
  const text = raw.trim();
  const plain = stripAccents(text.toLowerCase()).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return null;
  if (/^(pode )?(salvar|salva|gravar|grava|confirmar|confirma)( o cadastro| o treino| ai| agora| por favor)?$/.test(plain)) return { kind: "salvar" };
  if (/^(pode )?(cancelar|cancela|descartar|descarta)( o cadastro| o treino| ai| agora| por favor)?$/.test(plain)) return { kind: "cancelar" };
  // "fecha a tela", "fecha mensagem", "fecha cadastro", "fecha a música":
  // fecha a tela aberta e volta, sem empilhar uma em cima da outra.
  if (/^(pode )?(fechar|fecha)( a| o| as| os)?( tela| janela| mensagem| mensagens| cadastro| musica| treino| isso| ai| agora)?( de| do| da)?( mensagens| mensagem| cadastro| musica)?$/.test(plain)) return { kind: "fechar" };
  // "excluir" sozinho (ou apagar o registro/conta) é o botão Excluir da
  // tela; quem chama pede confirmação antes de apagar de verdade.
  if (/^(pode )?(excluir|exclui|exclua)( isso| esse| essa| o registro| a conta| a mensalidade| o aluno| ai| agora)?$/.test(plain)) return { kind: "excluir" };
  if (/^(apagar|apague|remover|remove) (o registro|a conta|a mensalidade|o aluno|essa conta|essa mensalidade)$/.test(plain)) return { kind: "excluir" };
  // "apague" sozinho apaga o campo em que ele está.
  if (/^(apague|apaga|apagar|limpa|limpar|borra)( ai| isso| esse campo| o campo)?$/.test(plain)) return { kind: "apagar-atual" };
  if (/^(volta|voltar|retorna|retornar|vai|ir)( para| pra| na| no)? (a |o )?(tela inicial|inicio|home|painel|tela principal)$/.test(plain)) return { kind: "voltar-inicio" };
  if (/^(volta|voltar|retorna|retornar)$/.test(plain)) return { kind: "voltar" };
  // "próximo" sozinho também avança: é como ele fala lendo os campos.
  if (/^(proximo|proxima|proximo campo|proxima tela|campo seguinte|avanca( o)? campo|avanca|seguinte|passa( o)? campo|vai para o proximo|vai pro proximo)$/.test(plain)) return { kind: "proximo-campo" };
  if (/^(campo anterior|volta( um| o)? campo|anterior|volta para o anterior)$/.test(plain)) return { kind: "campo-anterior" };
  // "entra no botão mensagens", "clica em salvar", "aperta o botão liberar catraca"
  const button = text.match(/^(?:entra|clica|clicar|aperta|apertar|pressiona|pressionar|toca|tocar|abre|abrir)\s+(?:no|na|em|o|a)?\s*bot[ãa]o\s+(.+)$/i)
    ?? text.match(/^(?:clica|clicar|aperta|apertar|pressiona|pressionar|toca|tocar)\s+(?:no|na|em|o|a)\s+(.+)$/i);
  if (button) {
    const label = cleanValue(button[1]).replace(/^(o|a)\s+/i, "");
    if (label) return { kind: "clicar-botao", label };
  }

  const clear = plain.match(/^(?:apague|apaga|apagar|limpa|limpar|remove|remover) (?:o |a )?(nome|whatsapp|telefone|celular|cpf|rg|e-?mail|endereco|rua|numero|bairro|cidade|uf|estado|cep|referencia|ponto de referencia|nascimento|data de nascimento)$/);
  if (clear) {
    const map: Record<string, { field: "name" | "whatsapp" | "cpf" | "rg" | "email" | "address" | "reference" | "birth_date"; part?: "street" | "number" | "district" | "city" | "state" | "zip" }> = {
      nome: { field: "name" }, whatsapp: { field: "whatsapp" }, telefone: { field: "whatsapp" },
      celular: { field: "whatsapp" }, nascimento: { field: "birth_date" },
      "data de nascimento": { field: "birth_date" }, cpf: { field: "cpf" }, rg: { field: "rg" },
      email: { field: "email" }, "e-mail": { field: "email" }, endereco: { field: "address" },
      rua: { field: "address", part: "street" }, numero: { field: "address", part: "number" },
      bairro: { field: "address", part: "district" }, cidade: { field: "address", part: "city" },
      uf: { field: "address", part: "state" }, estado: { field: "address", part: "state" },
      cep: { field: "address", part: "zip" }, referencia: { field: "reference" },
      "ponto de referencia": { field: "reference" },
    };
    return { kind: "apagar-campo", ...map[clear[1]] };
  }

  const correction = text.match(
    /(?:não é assim que escreve|nao e assim que escreve|corrige|corrigir|escreve|escrever|troca|muda|o nome é|nome correto é)\s*[:,]?\s*(.+)$/i,
  );
  if (correction) {
    let segment = cleanValue(correction[1]);
    // "Jefferson com J": a letra confirma a inicial e sai do valor.
    const letter = segment.match(/^(.*?)\s+com\s+([a-zA-Z])$/);
    if (letter) segment = letter[1].trim();
    segment = segment.replace(/^(?:escreve|escrever|corrige|corrigir)\s*[:,]?\s*/i, "").replace(/^(?:para|o|a)\s+/i, "").replace(/^(nome|bairro|cidade|endere[çc]o)\s+para\s+/i, "$1 ");
    if (!segment) return null;
    // Com rótulo ("o bairro Jardim...", "whatsapp onze...") usa o parser;
    // sem rótulo, a correção é do nome ("escreve Jefferson").
    const labelled = /^(nome|rua|avenida|bairro|cidade|whats\s?app|telefone|celular|cpf|rg|e-?mail|endere[çc]o|refer[êe]ncia|n[úu]mero)\b/i.test(segment);
    const draft = parseVoiceStudentRegistration(labelled ? segment : `nome ${segment}`);
    if (Object.keys(draft).length) return { kind: "corrigir", draft };
  }
  return null;
}

const STATE_UF: Record<string, string> = {
  acre: "AC", alagoas: "AL", amapa: "AP", amazonas: "AM", bahia: "BA",
  ceara: "CE", "distrito federal": "DF", "espirito santo": "ES", goias: "GO",
  maranhao: "MA", "mato grosso": "MT", "mato grosso do sul": "MS",
  "minas gerais": "MG", para: "PA", paraiba: "PB", parana: "PR",
  pernambuco: "PE", piaui: "PI", "rio de janeiro": "RJ",
  "rio grande do norte": "RN", "rio grande do sul": "RS", rondonia: "RO",
  roraima: "RR", "santa catarina": "SC", "sao paulo": "SP", sergipe: "SE",
  tocantins: "TO",
};

/** UF falada: "São Paulo" -> SP, "esse pê"/"s p" -> SP, "SP" -> SP. */
export function spokenState(raw: string): string | undefined {
  const plain = stripAccents(raw.toLowerCase()).replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return undefined;
  if (STATE_UF[plain]) return STATE_UF[plain];
  const letters = plain.split(" ").map((t) => LETTER_NAMES[t] ?? (t.length === 1 ? t : "")).join("").toUpperCase();
  if (/^[A-Z]{2}$/.test(letters) && Object.values(STATE_UF).includes(letters)) return letters;
  const compact = plain.replace(/ /g, "").toUpperCase();
  if (/^[A-Z]{2}$/.test(compact) && Object.values(STATE_UF).includes(compact)) return compact;
  return undefined;
}

/** Monta o endereço no formato da tela: "Rua X, 123 - Bairro, Cidade - UF". */
export function composeVoiceAddress(parts: Pick<VoiceStudentDraft, "street" | "number" | "district" | "city" | "state" | "zip">): string {
  let address = "";
  if (parts.street) {
    let streetText = titleCase(parts.street);
    // Número falado no fim da rua, sem rótulo: "rua das flores 123".
    const trailing = !parts.number ? streetText.match(/^(.*?)\s+(\d+[a-z]?)$/i) : null;
    if (trailing) streetText = `${trailing[1]}, ${trailing[2]}`;
    else if (parts.number) streetText = `${streetText}, ${parts.number}`;
    address = streetText;
  } else if (parts.number) {
    address = parts.number;
  }
  if (parts.district) address += `${address ? " - " : ""}${titleCase(parts.district)}`;
  if (parts.city) address += `${address ? ", " : ""}${titleCase(parts.city)}${parts.state ? ` - ${parts.state.toUpperCase().slice(0, 2)}` : ""}`;
  else if (parts.state) address += `${address ? " - " : ""}${parts.state.toUpperCase().slice(0, 2)}`;
  if (parts.zip) {
    const d = parts.zip.replace(/\D/g, "").slice(0, 8);
    if (d) address += `${address ? " - " : ""}${d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d}`;
  }
  return address;
}

/** Número falado junto no fim da rua, sem dizer "número": ele lê a ficha
 *  e fala "rua ... dois três meia" de uma vez. O número sai da rua e vai
 *  para o campo Número ("dois três meia" = 236, "duzentos e trinta e
 *  seis" = 236, "123" = 123). Nome de rua com número no meio ("rua Quinze
 *  de Novembro", "rua 7 de Setembro") não é tocado: só o fim separa, e
 *  uma palavra só no fim ("rua Projetada Um") continua nome da rua. */
export function splitStreetNumber(street: string): { street: string; number?: string } {
  const words = street.trim().split(/\s+/).filter(Boolean);
  if (words.length < 3) return { street };
  const plain = words.map((w) => stripAccents(w.toLowerCase()).replace(/[^a-z0-9]/g, ""));
  const numeric = plain[plain.length - 1].match(/^(\d+[a-z]?)$/);
  if (numeric && /[a-z]/.test(plain.slice(0, -1).join(""))) {
    return { street: words.slice(0, -1).join(" "), number: numeric[1] };
  }
  // Dígito a dígito no fim: "dois três meia", "um dois três".
  let start = plain.length;
  while (start > 0) {
    const digit = DIGIT_WORDS[plain[start - 1]];
    if (digit == null || digit.length !== 1) break;
    start -= 1;
  }
  if (plain.length - start >= 2 && start >= 2) {
    return {
      street: words.slice(0, start).join(" "),
      number: spokenDigits(plain.slice(start).join(" ")),
    };
  }
  // Por extenso no fim: "duzentos e trinta e seis", "vinte e três", "mil e cem".
  start = plain.length;
  let numberWords = 0;
  while (start > 0) {
    const token = plain[start - 1];
    if (CARDINALS[token] != null || token === "mil") {
      numberWords += 1;
      start -= 1;
    } else if (token === "e" && numberWords > 0 && start >= 2 &&
      (CARDINALS[plain[start - 2]] != null || plain[start - 2] === "mil")) {
      start -= 1;
    } else break;
  }
  if (numberWords >= 2 && start >= 2) {
    const value = spokenNumber(plain.slice(start).join(" "));
    if (value != null && value > 0) {
      return { street: words.slice(0, start).join(" "), number: String(value) };
    }
  }
  return { street };
}

export function parseVoiceStudentRegistration(raw: string): VoiceStudentDraft {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return {};

  type Hit = { key: FieldKey; start: number; end: number; label: string };
  const hits: Hit[] = [];
  for (const { key, re } of LABELS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      hits.push({ key, start: m.index, end: m.index + m[0].length, label: m[0] });
    }
  }
  hits.sort((a, b) => a.start - b.start);
  // Remove rótulos sobrepostos (ex.: "rua" dentro de "endereço rua").
  const kept: Hit[] = [];
  for (const hit of hits) {
    if (kept.length && hit.start < kept[kept.length - 1].end) continue;
    kept.push(hit);
  }

  const values = new Map<FieldKey, string>();
  kept.forEach((hit, i) => {
    const until = i + 1 < kept.length ? kept[i + 1].start : text.length;
    let value = cleanValue(text.slice(hit.end, until));
    if (hit.key === "street" && /^(rua|avenida|av|travessa|alameda|estrada)/i.test(hit.label)) {
      value = `${titleCase(hit.label.replace(/\.$/, ""))} ${value}`.trim();
    }
    if (value && !values.has(hit.key)) values.set(hit.key, value);
  });

  // Sem rótulo de nome, tenta o começo depois do comando:
  // "faz um cadastro de aluno José Antônio Marques, rua ..."
  if (!values.has("name")) {
    const afterCommand = text.match(/cadastro de aluno\s+(?:para\s+)?(.+?)(?=,|\brua\b|\bavenida\b|\bwhats|\bcpf\b|$)/i);
    const candidate = afterCommand ? cleanValue(afterCommand[1]) : "";
    if (candidate && candidate.split(/\s+/).length >= 2 && !/^(faz|fazer|quero|cria|criar)$/i.test(candidate)) {
      values.set("name", candidate);
    }
  }

  const draft: VoiceStudentDraft = {};
  const name = values.get("name");
  if (name) draft.name = titleCase(name.replace(/\b(faz|fazer|um|uma|cadastro|de aluno)\b/gi, " ").replace(/\s+/g, " ").trim());

  const cpf = values.get("cpf");
  if (cpf) draft.cpf = formatCpf(spokenDigits(cpf));
  const rg = values.get("rg");
  if (rg) draft.rg = spokenDigits(rg);
  const whatsapp = values.get("whatsapp");
  if (whatsapp) draft.whatsapp = formatWhatsapp(spokenDigits(whatsapp));
  const email = values.get("email");
  if (email) draft.email = spokenEmail(email);
  const birth = values.get("birth");
  if (birth) draft.birth_date = parseBirth(birth);
  const gender = values.get("gender");
  if (gender) {
    if (/feminin|mulher/i.test(gender)) draft.gender = "F";
    else if (/masculin|homem/i.test(gender)) draft.gender = "M";
    else if (/outro/i.test(gender)) draft.gender = "O";
  }
  const status = values.get("status");
  if (status) {
    if (/inativ/i.test(status)) draft.status = "inativo";
    else if (/bloquead/i.test(status)) draft.status = "bloqueado";
    else if (/ativ/i.test(status)) draft.status = "ativo";
  }
  const notes = values.get("notes");
  if (notes) draft.notes = notes;
  const medical = values.get("medical");
  if (medical) draft.medical_notes = medical;

  const street = values.get("street");
  const number = values.get("number");
  const district = values.get("district");
  const city = values.get("city");
  const state = values.get("state");
  const zip = values.get("zip");
  const reference = values.get("reference");
  if (reference) draft.reference = titleCase(reference);

  if (street) {
    // "rua ... dois três meia" sem dizer "número": separa para o campo
    // Número em vez de deixar os dígitos escritos dentro da rua. Se ele
    // disser "número ..." em seguida, o rótulo manda e sobrescreve igual.
    const split = number ? { street } : splitStreetNumber(street);
    draft.street = titleCase(split.street);
    if (split.number) draft.number = split.number;
  }
  if (number) {
    // "número cento e vinte e três" é 123, "mil cento e setenta e um" é
    // 1171; dígito a dígito ("um dois três") continua 123 pelo outro caminho.
    const byExtenso = /\b(cem|cento|mil|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos)\b/i.test(number)
      ? spokenNumber(number)
      : null;
    draft.number = byExtenso != null ? String(byExtenso) : spokenDigits(number) || number;
  }
  if (district) draft.district = titleCase(district.replace(/^(?:de|do|da)\s+/i, ""));
  if (city) draft.city = titleCase(city.replace(/^(?:de|do|da)\s+/i, ""));
  if (state) draft.state = spokenState(state);
  if (zip) draft.zip = spokenDigits(zip).replace(/\D/g, "").slice(0, 8);
  const address = composeVoiceAddress(draft);
  if (address) draft.address = address;

  return draft;
}

/** Campos que o agente conseguiu preencher, para avisar o administrador. */
export function voiceDraftFields(draft: VoiceStudentDraft): string[] {
  const labels: [keyof VoiceStudentDraft, string][] = [
    ["name", "nome"], ["cpf", "CPF"], ["rg", "RG"], ["whatsapp", "WhatsApp"],
    ["email", "e-mail"], ["birth_date", "nascimento"], ["gender", "sexo"],
    ["address", "endereço"], ["reference", "ponto de referência"],
  ];
  return labels.filter(([key]) => draft[key]).map(([, label]) => label);
}

// ---------------------------------------------------------------------------
// Comando de voz inteligente do administrador (ALT no celular = recepção).
// Exemplos: "procura para mim quem está vencendo daqui a três dias",
// "quem vence amanhã", "quem venceu ontem", "quem está inadimplente",
// "abre contas a pagar", "procura o aluno José", "libera a catraca",
// "fala na academia: guardem os pesos", "aniversariantes de hoje",
// "quanto entrou no caixa hoje", "quem treinou hoje".
// Busca só mostra resultado na tela; ação que altera dado pede confirmação.
// ---------------------------------------------------------------------------

export type VoiceIntent =
  | { kind: "vencimentos"; fromDays: number; toDays: number; label: string }
  | { kind: "contas-pagar"; fromDays: number; toDays: number; label: string }
  | { kind: "buscar-aluno"; query: string }
  | { kind: "abrir"; path: string; label: string }
  | { kind: "abrir-menu"; label: string }
  | { kind: "cadastro-aluno"; text: string }
  | { kind: "treino"; text: string }
  | { kind: "liberar-catraca" }
  | { kind: "volume-voz"; action: "aumentar" | "diminuir" | "definir"; value?: number }
  | { kind: "anuncio"; text: string }
  | { kind: "aniversariantes"; scope: "hoje" | "mes" }
  | { kind: "caixa-hoje" }
  | { kind: "frequencia-hoje" }
  | { kind: "sumidos"; days: number }
  | { kind: "ajuda" }
  | { kind: "inicio" }
  | { kind: "voltar" }
  | { kind: "clicar-botao"; label: string }
  | { kind: "desconhecido"; text: string };

const SMALL_NUMBERS: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6,
  sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30,
};

function spokenCount(text: string): number | null {
  const m = text.match(/\b(\d+)\b/);
  if (m) return Number(m[1]);
  for (const [word, value] of Object.entries(SMALL_NUMBERS)) {
    if (new RegExp(`\\b${word}\\b`).test(text)) return value;
  }
  return null;
}

/** Período relativo falado: hoje, amanhã, daqui a N dias, ontem, vencidos... */
export function parseRelativePeriod(plain: string): { fromDays: number; toDays: number; label: string } | null {
  const n = spokenCount(plain);
  if (/\b(depois de amanha)\b/.test(plain)) return { fromDays: 2, toDays: 2, label: "depois de amanhã" };
  if (/\bamanha\b/.test(plain)) return { fromDays: 1, toDays: 1, label: "amanhã" };
  if (/\bhoje\b/.test(plain)) return { fromDays: 0, toDays: 0, label: "hoje" };
  if (/\bontem\b/.test(plain)) return { fromDays: -1, toDays: -1, label: "ontem" };
  if (/\b(daqui a|em|dentro de|faltam|falta)\b/.test(plain) && n != null && /\bdias?\b/.test(plain)) {
    return { fromDays: n, toDays: n, label: `daqui a ${n} dia${n > 1 ? "s" : ""}` };
  }
  if (/\bproximos?\b/.test(plain) && n != null && /\bdias?\b/.test(plain)) {
    return { fromDays: 0, toDays: n, label: `nos próximos ${n} dias` };
  }
  if (/\b(essa|esta|proxima) semana\b/.test(plain)) return { fromDays: 0, toDays: 7, label: "esta semana" };
  if (/\b(vencidos?|vencidas?|atrasados?|atrasadas?|inadimplentes?|em atraso)\b/.test(plain)) {
    return { fromDays: -3650, toDays: -1, label: "vencidos (em aberto)" };
  }
  if (/\bvenceu\b|\bvenceram\b/.test(plain)) return { fromDays: -3650, toDays: -1, label: "que já venceram (em aberto)" };
  return null;
}

// Tudo que ele vê na barra de menus e nos atalhos, falado pelo nome — com
// ou sem "abre": "financeiro" abre o menu Financeiro, "contas a pagar"
// abre a tela, "cadastro de matrículas" entra nas Matrículas. Nome solto
// só casa quando é a frase inteira (ou logo depois de abre/entra/vai),
// para não roubar valor de campo ("valor setenta", "nome do aluno...").
interface VoiceOpenTarget {
  aliases: string[];
  path?: string;
  button?: string;
  menu?: string;
  label: string;
}

const OPEN_TARGETS: VoiceOpenTarget[] = [
  // Menus da barra de cima: falar o nome abre o menu e ele fala o item.
  { aliases: ["controle", "menu controle"], menu: "Controle", label: "Controle" },
  { aliases: ["financeiro", "menu financeiro"], menu: "Financeiro", label: "Financeiro" },
  { aliases: ["pesquisa", "menu pesquisa"], menu: "Pesquisa", label: "Pesquisa" },
  { aliases: ["utilitarios", "menu utilitarios"], menu: "Utilitários", label: "Utilitários" },
  { aliases: ["aplicativos", "menu aplicativos", "apps"], menu: "Aplicativos", label: "Aplicativos" },
  { aliases: ["informacoes", "menu informacoes"], menu: "Informações", label: "Informações" },
  // Mensagens e Música são botões no cabeçalho, não telas.
  { aliases: ["mensagens", "mensagem", "mensagens faladas"], button: "mensagens", label: "Mensagens" },
  { aliases: ["musica", "youtube music", "musica da academia"], button: "musica", label: "Música" },
  // Telas, pelo nome do item de menu, do atalho ou do título da tela.
  { aliases: ["contas a pagar", "a pagar", "conta a pagar"], path: "/pagar", label: "Contas a Pagar" },
  { aliases: ["contas a receber", "a receber", "conta a receber"], path: "/receber", label: "Contas a Receber" },
  { aliases: ["caixa", "controle do caixa"], path: "/caixa", label: "Caixa" },
  { aliases: ["catraca", "terminal catraca", "terminal", "catraca henry"], path: "/catraca", label: "Catraca" },
  { aliases: ["check ins", "check in", "checkins", "parceiros", "gympass", "wellhub", "totalpass", "total pass", "gurupass", "guru pass"], path: "/parceiros", label: "Check-ins" },
  { aliases: ["treinos", "prescricao de treinos", "prescricao"], path: "/treinos", label: "Treinos" },
  { aliases: ["relatorios", "auditoria relatorios", "auditoria", "regua", "regua de cobranca"], path: "/relatorios", label: "Relatórios" },
  { aliases: ["frequencia", "controle de frequencia"], path: "/frequencia", label: "Frequência" },
  { aliases: ["matriculas", "cadastro de matriculas", "cadastro de matricula", "controle de matriculas"], path: "/matriculas", label: "Matrículas" },
  { aliases: ["funcionarios", "cadastro de funcionarios", "professores", "cadastro de professores"], path: "/funcionarios", label: "Funcionários" },
  { aliases: ["turmas", "controle de turmas", "agenda de turmas", "aulas"], path: "/turmas", label: "Turmas" },
  { aliases: ["avaliacao", "avaliacao fisica"], path: "/avaliacao", label: "Avaliação Física" },
  { aliases: ["produtos", "cadastro de produtos"], path: "/produtos", label: "Produtos" },
  { aliases: ["venda", "vendas", "venda de produtos"], path: "/venda", label: "Venda" },
  { aliases: ["backup", "backup dos dados"], path: "/backup", label: "Backup" },
  { aliases: ["promocoes", "promocao", "publicar promocao", "comunicados", "email sms comunicados", "comunicados e promocoes"], path: "/comunicados", label: "Promoções" },
  { aliases: ["alunos", "cadastro de alunos", "telefones", "telefones cadastro de alunos"], path: "/alunos", label: "Alunos" },
  { aliases: ["alt professor", "alt professor celular", "app professor", "aplicativo professor"], path: "/professor", label: "ALT Professor" },
  { aliases: ["alt aluno", "alt aluno celular", "app aluno", "aplicativo aluno"], path: "/aluno", label: "ALT Aluno" },
  { aliases: ["painel", "inicio", "home", "tela inicial"], path: "/painel", label: "Tela inicial" },
  { aliases: ["sistema", "configuracoes", "configuracoes do sistema"], path: "/sistema", label: "Sistema" },
  // Itens que só existem dentro de um menu aberto: clica pelo nome.
  { aliases: ["troca de funcionario"], button: "troca de funcionario", label: "Troca de funcionário" },
  { aliases: ["pesquisar aluno"], button: "pesquisar aluno", label: "Pesquisar aluno" },
  { aliases: ["sobre o sistema"], button: "sobre o sistema", label: "Sobre o sistema" },
  { aliases: ["atalhos do teclado", "atalhos"], button: "atalhos do teclado", label: "Atalhos do teclado" },
];

const OPEN_VERB = /^(abre|abrir|vai para|vai pra|ir para|mostra|mostrar|entra|entrar|muda para|muda pra|acessa|acessar|clica|clicar|quero|me leva para|leva para)( em| na| no| para| pra| a| o| as| os)?\s+/;

/** Nome de menu/tela falado, com ou sem "abre": "financeiro",
 *  "abre aplicativos", "cadastro de matrículas", "contas a pagar".
 *  "relatórios" sozinho abre o menu Relatórios (ele fala o item);
 *  "abre relatórios" entra direto na tela. */
export function parseVoiceOpenTarget(plain: string): VoiceIntent | null {
  const hasVerb = OPEN_VERB.test(plain);
  let rest = plain.replace(/-/g, " ").replace(OPEN_VERB, "").trim();
  rest = rest.replace(/^(a tela de|a tela do|a tela da|tela de|tela do|tela da|o menu|menu)\s+/, "").trim();
  if (!rest) return null;
  if (rest === "relatorios" && !hasVerb) return { kind: "abrir-menu", label: "Relatórios" };
  const exact = OPEN_TARGETS.find((t) => t.aliases.includes(rest));
  const contained = hasVerb
    ? OPEN_TARGETS
        .flatMap((t) => t.aliases.map((alias) => ({ t, alias })))
        .filter(({ alias }) => rest === alias || rest.startsWith(`${alias} `) || rest.endsWith(` ${alias}`))
        .sort((a, b) => b.alias.length - a.alias.length)[0]?.t
    : undefined;
  const target = exact ?? contained;
  if (!target) return null;
  if (target.menu) return { kind: "abrir-menu", label: target.menu };
  if (target.button) return { kind: "clicar-botao", label: target.button };
  if (target.path) return { kind: "abrir", path: target.path, label: target.label };
  return null;
}

/** Volume das mensagens faladas: "aumenta o volume da voz",
 *  "diminui o volume da voz", "volume da voz em duzentos",
 *  "coloca o volume da voz em 200%", "deixa a voz mais baixa".
 *  Sem valor, sobe/desce um passo; com "em N" depois de aumenta/diminui,
 *  N é o tamanho do passo. "Aumenta o volume" sozinho não entra aqui:
 *  pode ser a música da tela aberta. */
export function parseVoiceVolumeCommand(
  plain: string,
): { kind: "volume-voz"; action: "aumentar" | "diminuir" | "definir"; value?: number } | null {
  const mentionsVoiceVolume =
    /\bvolume\b[^.]*\b(voz|mensagens?|anuncios?)\b/.test(plain) ||
    /\b(voz|mensagens?|anuncios?)\b[^.]*\bvolume\b/.test(plain) ||
    /\b(aumenta|aumentar|sobe|subir|eleva|elevar|diminui|diminuir|baixa|baixar|abaixa|abaixar|desce|descer|reduz|reduzir)\b[^.]*\bvoz\b/.test(plain) ||
    /\bvoz\b[^.]*\b(mais alta|mais baixa|mais alto|mais baixo)\b/.test(plain);
  if (!mentionsVoiceVolume) return null;

  const numberAfter = (marker: RegExp): number | null => {
    const m = plain.match(marker);
    if (!m) return null;
    const tail = plain
      .slice((m.index ?? 0) + m[0].length)
      .replace(/\b(por cento|porcento|percento)\b/g, " ")
      .replace(/%/g, " ")
      .replace(/\b(por favor|ai|agora)\b/g, " ")
      .trim();
    if (!tail) return null;
    const digit = tail.match(/^(\d{1,3})\b/);
    if (digit) return Number(digit[1]);
    return spokenNumber(tail);
  };

  if (/\b(maximo|maxima|no maximo|volume maximo)\b/.test(plain)) {
    return { kind: "volume-voz", action: "definir", value: 600 };
  }
  if (/\b(minimo|minima|no minimo|volume minimo|sem volume|mudo|muda)\b/.test(plain)) {
    return { kind: "volume-voz", action: "definir", value: 0 };
  }

  const increase = /\b(aumenta|aumentar|sobe|subir|eleva|elevar|mais alto|mais alta)\b/.test(plain);
  const decrease = /\b(diminui|diminuir|baixa|baixar|abaixa|abaixar|desce|descer|reduz|reduzir|mais baixo|mais baixa)\b/.test(plain);
  if (increase || decrease) {
    const step =
      numberAfter(/\b(?:em|de|mais|menos)\s+/) ??
      numberAfter(/\b(?:voz|mensagens?|anuncios?)\s+(?:em\s+)?/) ??
      (/\b(bem|muito)\b/.test(plain) ? 100 : undefined);
    return {
      kind: "volume-voz",
      action: increase ? "aumentar" : "diminuir",
      ...(step != null && step > 0 ? { value: step } : {}),
    };
  }

  const defined =
    numberAfter(/\b(?:em|para|pra|no|na)\s+/) ??
    numberAfter(/\b(?:voz|mensagens?|anuncios?)\s+(?:em\s+|para\s+|pra\s+)?/) ??
    numberAfter(/\bvolume\s+(?:em\s+|para\s+|pra\s+)?/);
  if (defined != null) return { kind: "volume-voz", action: "definir", value: defined };
  return null;
}

export function parseVoiceIntent(raw: string): VoiceIntent {
  const text = raw.trim();
  const plain = stripAccents(text.toLowerCase()).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return { kind: "desconhecido", text };

  const formCommand = parseVoiceFormCommand(text);
  if (formCommand?.kind === "voltar-inicio") return { kind: "inicio" };
  if (formCommand?.kind === "voltar") return { kind: "voltar" };
  if (formCommand?.kind === "clicar-botao") return { kind: "clicar-botao", label: formCommand.label };
  if (isStudentRegistrationCommand(text)) return { kind: "cadastro-aluno", text };
  if (/\b(ajuda|o que voce faz|comandos)\b/.test(plain)) return { kind: "ajuda" };
  if (/\blibera(r)?\b.*\bcatraca\b/.test(plain)) return { kind: "liberar-catraca" };
  const volumeCommand = parseVoiceVolumeCommand(plain);
  if (volumeCommand) return volumeCommand;

  const announce = text.match(/^(?:fala|anuncia|avisa|mensagem)(?:\s+na academia|\s+para a academia|\s+no alto-?falante)?\s*[:,-]?\s+(.+)$/i);
  if (announce && /\b(fala|anuncia|avisa)\b/.test(plain)) return { kind: "anuncio", text: announce[1].trim() };

  if (/\baniversariantes?\b/.test(plain)) {
    return { kind: "aniversariantes", scope: /\bmes\b/.test(plain) ? "mes" : "hoje" };
  }
  if (/\bcaixa\b/.test(plain) && /\b(quanto|entrou|saiu|saldo|hoje)\b/.test(plain)) return { kind: "caixa-hoje" };
  if (/\b(quem treinou|frequencia|entraram|presenca)\b/.test(plain) && /\bhoje\b/.test(plain)) {
    return { kind: "frequencia-hoje" };
  }
  if (/\bsumidos?\b|\bsem treinar\b|\bnao (vem|veio|treina)\b/.test(plain)) {
    return { kind: "sumidos", days: spokenCount(plain) ?? 15 };
  }

  const period = parseRelativePeriod(plain);
  const aboutDue = /\b(vencendo|vence|vencem|vencimento|vencidos?|vencidas?|venceu|venceram|inadimplentes?|atrasados?|atrasadas?)\b/.test(plain);
  if (aboutDue) {
    const range = period ?? { fromDays: 0, toDays: 0, label: "hoje" };
    if (/\bcontas?\b/.test(plain) && /\bpagar\b/.test(plain)) {
      return { kind: "contas-pagar", ...range };
    }
    return { kind: "vencimentos", ...range };
  }
  if (/\bcontas?\b/.test(plain) && /\bpagar\b/.test(plain) && period) {
    return { kind: "contas-pagar", ...period };
  }

  if (/\b(monta|montar|prescreve|prescrever|treino)\b/.test(plain) && /\btreino\b/.test(plain) && /\b(aluno|aluna|para|do|da)\b/.test(plain)) {
    return { kind: "treino", text };
  }

  const searchStudent = text.match(/\b(?:procura|busca|acha|abre|abrir|mostra|ver)\b.*?\b(?:aluno|aluna|cadastro d[oa])\s+(.+)$/i);
  if (searchStudent) return { kind: "buscar-aluno", query: cleanValue(searchStudent[1]) };
  const whoIs = text.match(/\bquem [ée]\s+(.+)$/i);
  if (whoIs) return { kind: "buscar-aluno", query: cleanValue(whoIs[1]) };

  const openTarget = parseVoiceOpenTarget(plain);
  if (openTarget) return openTarget;

  return { kind: "desconhecido", text };
}

// ---------------------------------------------------------------------------
// Campo a campo, lendo os rótulos da tela: ele fala "nome do aluno" e o
// nome, depois "CPF" (o foco muda na hora), fala o CPF, "data de
// nascimento", fala a data, "telefone", fala o WhatsApp. Falar o nome do
// campo leva o foco para ele; o que falar em seguida entra nele.
// ---------------------------------------------------------------------------

export type VoiceStudentField =
  | "name" | "cpf" | "birth_date" | "whatsapp" | "email" | "gender"
  | "status" | "address" | "rg" | "reference" | "notes" | "medical_notes"
  | "card_number" | "password";

export type VoiceAddressPart = "street" | "number" | "district" | "city" | "state" | "zip";

export const VOICE_FIELD_LABELS: Record<VoiceStudentField, string> = {
  name: "Nome completo",
  cpf: "CPF",
  birth_date: "Data de nascimento",
  whatsapp: "WhatsApp",
  email: "E-mail",
  gender: "Sexo",
  status: "Status",
  address: "Endereço",
  rg: "RG",
  reference: "Ponto de referência",
  notes: "Observações gerais",
  medical_notes: "Observações médicas",
  card_number: "Cartão / biometria",
  password: "Senha",
};

const FIELD_FOCUS_LABELS: { field: VoiceStudentField; part?: VoiceAddressPart; phrases: string[] }[] = [
  { field: "birth_date", phrases: ["data de nascimento", "nascimento", "data nascimento"] },
  { field: "reference", phrases: ["ponto de referencia", "referencia"] },
  { field: "medical_notes", phrases: ["observacoes medicas", "observacao medica"] },
  { field: "notes", phrases: ["observacoes gerais", "observacoes", "observacao"] },
  { field: "card_number", phrases: ["cartao biometria", "cartao", "biometria"] },
  { field: "name", phrases: ["nome completo", "nome do aluno", "nome da aluna", "nome dele", "nome dela", "nome"] },
  { field: "whatsapp", phrases: ["whatsapp", "whats app", "telefone", "celular"] },
  { field: "address", phrases: ["endereco completo", "endereco"] },
  { field: "address", part: "street", phrases: ["rua", "avenida", "travessa", "alameda", "estrada"] },
  { field: "address", part: "number", phrases: ["numero do endereco", "numero da casa", "numero"] },
  { field: "address", part: "district", phrases: ["bairro"] },
  { field: "address", part: "city", phrases: ["cidade"] },
  { field: "address", part: "state", phrases: ["uf", "estado"] },
  { field: "address", part: "zip", phrases: ["cep"] },
  { field: "email", phrases: ["e-mail", "e mail", "email", "imeio", "correio eletronico"] },
  { field: "gender", phrases: ["sexo"] },
  { field: "status", phrases: ["status", "situacao"] },
  { field: "cpf", phrases: ["cpf"] },
  { field: "rg", phrases: ["rg"] },
  { field: "password", phrases: ["senha da catraca", "senha"] },
];

export interface VoiceFieldFocus {
  field: VoiceStudentField;
  part?: VoiceAddressPart;
  label: string;
  /** O que ele falou depois do nome do campo (pode vir vazio: só o foco). */
  value: string;
}

/** "CPF", "agora o telefone", "data de nascimento 18 de dezembro de 2006",
 *  "nome do aluno Theo Gomes": campo + valor falado depois do rótulo. */
export function parseVoiceFieldFocus(raw: string): VoiceFieldFocus | null {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const plain = stripAccents(text.toLowerCase()).replace(/[.,;:!?-]/g, " ").replace(/\s+/g, " ").trim();
  let stripped = plain;
  for (let i = 0; i < 3; i++) {
    const next = stripped.replace(
      /^(agora|entao|vai para|vai pra|muda para|muda pra|passa para|passa pra|preenche|preencher|escreve|escrever|campo|o campo|a campo|o|a)\s+/,
      "",
    );
    if (next === stripped) break;
    stripped = next;
  }
  const offset = plain.length - stripped.length;
  for (const entry of FIELD_FOCUS_LABELS) {
    for (const rawPhrase of entry.phrases) {
      const phrase = rawPhrase.replace(/-/g, " ");
      if (stripped === phrase || stripped.startsWith(`${phrase} `)) {
        // Valor no texto original, depois do rótulo (mesma posição aprox.).
        const valueStart = offset + phrase.length;
        const value = cleanValue(text.slice(valueStart).replace(/^[.,;:!?]+/, ""));
        return { field: entry.field, part: entry.part, label: VOICE_FIELD_LABELS[entry.field], value };
      }
    }
  }
  return null;
}


export interface VoiceFieldSegment {
  field: VoiceStudentField;
  part?: VoiceAddressPart;
  label: string;
  value: string;
  /** Texto falado antes do primeiro rótulo (valor do campo anterior). */
  prefix?: string;
}

// Rótulos fortes que trocam de campo mesmo no meio da frase: ele vai
// falando "nome..., endereço..., WhatsApp..., e-mail..., data de
// nascimento..." numa fala só (ou o reconhecimento junta duas falas) e
// cada pedaço entra no campo dele, sem misturar com o anterior. Era a
// confusão WhatsApp -> e-mail: o rótulo no meio era ignorado e o valor
// novo caía no campo antigo.
const SEGMENT_LABELS: { field: VoiceStudentField; part?: VoiceAddressPart; re: RegExp }[] = [
  { field: "birth_date", re: /\bdata de nascimento\b|\bnascimento\b/gi },
  { field: "reference", re: /\bponto de refer[êe]ncia\b|\brefer[êe]ncia\b/gi },
  { field: "medical_notes", re: /\bobserva[çc][õo]es m[ée]dicas\b/gi },
  { field: "notes", re: /\bobserva[çc][õo]es(?: gerais)?\b/gi },
  { field: "whatsapp", re: /\bwhats\s?app\b|\btelefone\b|\bcelular\b/gi },
  { field: "email", re: /\be[-\s]?mail\b|\bimeio\b|\bcorreio eletr[ôo]nico\b/gi },
  { field: "cpf", re: /\bcpf\b/gi },
  { field: "rg", re: /\brg\b/gi },
  { field: "address", part: "district", re: /\bbairro\b/gi },
  { field: "address", part: "city", re: /\bcidade\b/gi },
  { field: "address", part: "state", re: /\bestado\b|\buf\b/gi },
  { field: "address", part: "zip", re: /\bcep\b/gi },
  { field: "address", part: "number", re: /\bn[úu]mero\b/gi },
  { field: "address", part: "street", re: /\brua\b|\bavenida\b|\btravessa\b|\balameda\b|\bestrada\b/gi },
  { field: "address", re: /\bendere[çc]o\b/gi },
  { field: "gender", re: /\bsexo\b/gi },
];

/** Quebra a fala nos rótulos de campo, na ordem falada. Só devolve
 *  segmentos quando há troca de campo de verdade (rótulo no meio da
 *  frase ou mais de um rótulo); um rótulo só no começo é o
 *  parseVoiceFieldFocus de sempre. */
export function parseVoiceFieldSegments(raw: string): VoiceFieldSegment[] {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return [];
  type Hit = { field: VoiceStudentField; part?: VoiceAddressPart; start: number; end: number };
  const hits: Hit[] = [];
  for (const entry of SEGMENT_LABELS) {
    entry.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = entry.re.exec(text)) !== null) {
      hits.push({ field: entry.field, part: entry.part, start: m.index, end: m.index + m[0].length });
    }
  }
  hits.sort((a, b) => a.start - b.start);
  const kept: Hit[] = [];
  for (const hit of hits) {
    if (kept.length && hit.start < kept[kept.length - 1].end) continue;
    // Mesmo campo repetido em seguida ("whatsapp ... whatsapp ...") é a
    // fala parcial crescendo, não troca: fica o primeiro.
    if (kept.length && kept[kept.length - 1].field === hit.field && kept[kept.length - 1].part === hit.part) continue;
    kept.push(hit);
  }
  if (!kept.length) return [];
  if (kept.length === 1 && kept[0].start <= 2) return [];
  const prefix = cleanValue(text.slice(0, kept[0].start));
  return kept.map((hit, i) => ({
    field: hit.field,
    part: hit.part,
    label: VOICE_FIELD_LABELS[hit.field],
    value: cleanValue(text.slice(hit.end, i + 1 < kept.length ? kept[i + 1].start : text.length)),
    ...(i === 0 && prefix ? { prefix } : {}),
  }));
}

/** Junta pedaço ditado depois de pausa sem apagar o prefixo. A prévia da
 *  fala parcial é substituída pelo pedaço fechado; fala cumulativa do
 *  reconhecimento (que já traz o começo) não duplica; o mesmo pedaço
 *  final repetido por dois ouvintes não entra duas vezes. Só `restart`
 *  (depois de "apaga o campo") começa do zero. */
export function joinVoiceChunk(
  current: string,
  chunk: string,
  preview: string,
  restart: boolean,
  interim: boolean,
  lastFinal: string,
): { value: string; preview: string; duplicate: boolean } {
  if (!chunk) return { value: current, preview, duplicate: true };
  if (!interim && !restart && chunk === lastFinal && current.endsWith(chunk)) {
    return { value: current, preview: "", duplicate: true };
  }
  let base = current;
  if (preview && base.endsWith(preview)) base = base.slice(0, base.length - preview.length);
  if (restart) base = "";
  if (base && chunk.startsWith(base)) {
    return { value: chunk, preview: interim ? chunk.slice(base.length) : "", duplicate: false };
  }
  const value = base + chunk;
  return { value, preview: interim ? chunk : "", duplicate: false };
}

/** Sequência do "próximo" na ficha, sem Status: status é só
 *  ativo/inativo/bloqueado, já nasce ativo e não precisa entrar no
 *  ditado campo a campo (continua na tela e falando "status" foca). */
export const VOICE_STUDENT_FIELD_ORDER: { field: VoiceStudentField; part?: VoiceAddressPart }[] = [
  { field: "name" }, { field: "rg" }, { field: "cpf" }, { field: "birth_date" },
  { field: "gender" }, { field: "whatsapp" }, { field: "email" },
  { field: "address", part: "street" }, { field: "address", part: "number" },
  { field: "address", part: "district" }, { field: "address", part: "city" },
  { field: "address", part: "state" }, { field: "address", part: "zip" },
  { field: "reference" }, { field: "medical_notes" }, { field: "notes" },
];

export function nextVoiceStudentField(
  current: { field: VoiceStudentField; part?: VoiceAddressPart },
  direction: 1 | -1,
): { field: VoiceStudentField; part?: VoiceAddressPart } {
  let idx = VOICE_STUDENT_FIELD_ORDER.findIndex(
    (e) => e.field === current.field && e.part === current.part,
  );
  if (idx < 0) idx = VOICE_STUDENT_FIELD_ORDER.findIndex((e) => e.field === current.field);
  if (idx < 0) idx = direction === 1 ? -1 : 0;
  const len = VOICE_STUDENT_FIELD_ORDER.length;
  return VOICE_STUDENT_FIELD_ORDER[(idx + direction + len) % len];
}

/** Valor falado para o campo atual, já formatado como a tela espera. */
export function voiceValueForField(
  field: VoiceStudentField,
  text: string,
  part?: VoiceAddressPart,
): VoiceStudentDraft {
  const value = cleanValue(text);
  if (!value || field === "password") return {};
  switch (field) {
    case "name": return parseVoiceStudentRegistration(`nome ${value}`);
    case "cpf": return parseVoiceStudentRegistration(`cpf ${value}`);
    case "rg": return parseVoiceStudentRegistration(`rg ${value}`);
    case "whatsapp": return parseVoiceStudentRegistration(`whatsapp ${value}`);
    case "email": return parseVoiceStudentRegistration(`email ${value}`);
    case "birth_date": {
      const birth = parseBirth(value);
      return birth ? { birth_date: birth } : {};
    }
    case "gender": return parseVoiceStudentRegistration(`sexo ${value}`);
    case "status": return parseVoiceStudentRegistration(`status ${value}`);
    case "reference": return parseVoiceStudentRegistration(`ponto de referencia ${value}`);
    case "notes": return { notes: value };
    case "medical_notes": return { medical_notes: value };
    case "card_number": return {};
    case "address": {
      if (part === "street") return parseVoiceStudentRegistration(/^(rua|avenida|travessa|alameda|estrada)\b/i.test(value) ? value : `rua ${value}`);
      if (part === "number") return parseVoiceStudentRegistration(`numero ${value}`);
      if (part === "district") return parseVoiceStudentRegistration(`bairro ${value}`);
      if (part === "city") return parseVoiceStudentRegistration(`cidade ${value}`);
      if (part === "state") return parseVoiceStudentRegistration(`estado ${value}`);
      if (part === "zip") return parseVoiceStudentRegistration(`cep ${value}`);
      const draft = parseVoiceStudentRegistration(value);
      return draft.address ? draft : { address: titleCase(value) };
    }
  }
}

// ---------------------------------------------------------------------------
// Valor e data falados para qualquer campo da tela (planos/matrículas:
// "valor setenta", "valor cinquenta e nove e noventa", "início hoje",
// "vencimento dezoito de janeiro de dois mil e vinte e sete").
// ---------------------------------------------------------------------------

/** "setenta" -> "70,00"; "cinquenta e nove e noventa" -> "59,90";
 *  "54,90" -> "54,90"; "cento e vinte" -> "120,00". */
export function spokenMoney(raw: string): string | null {
  const plain = stripAccents(raw.toLowerCase())
    .replace(/r\$/g, " ")
    .replace(/\b(reais|real)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  const numeric = plain.match(/^(\d+)(?:[.,](\d{1,2}))?$/);
  if (numeric) {
    const cents = (numeric[2] ?? "0").padEnd(2, "0");
    return `${Number(numeric[1])},${cents}`;
  }
  const hasCentavos = /\bcentavos?\b/.test(plain);
  const clean = plain.replace(/\bcentavos?\b/g, " ").replace(/\s+/g, " ").trim();
  // Centavos falados: "cinquenta e nove e noventa", "setenta e cinco
  // e cinquenta centavos", "cinquenta e nove noventa".
  const tens = "(vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa)";
  const centavosMatch =
    clean.match(new RegExp(`^(.+?) e (${tens}(?: e (?:um|dois|tres|quatro|cinco|seis|sete|oito|nove))?)$`)) ??
    clean.match(new RegExp(`^(.+?) (${tens})$`));
  if (centavosMatch && (hasCentavos || new RegExp(`\\b${tens}\\b`).test(centavosMatch[1]))) {
    const reais = spokenNumber(centavosMatch[1]);
    const cents = spokenNumber(centavosMatch[2]);
    if (reais != null && cents != null && cents < 100) {
      return `${reais},${String(cents).padStart(2, "0")}`;
    }
  }
  const whole = spokenNumber(clean);
  if (whole != null) return `${whole},00`;
  return null;
}

/** Data falada para campo de data qualquer (início, vencimento):
 *  "hoje", "amanhã", "ontem", "18/12/2026",
 *  "dezoito de dezembro de dois mil e vinte e seis". */
export function parseVoiceDateValue(raw: string, today = new Date()): string | null {
  const plain = stripAccents(raw.toLowerCase()).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (plain === "hoje") return iso(today);
  if (plain === "amanha") { const d = new Date(today); d.setDate(d.getDate() + 1); return iso(d); }
  if (plain === "ontem") { const d = new Date(today); d.setDate(d.getDate() - 1); return iso(d); }
  const numeric = plain.match(/(\d{1,2})[/\s-](\d{1,2})[/\s-](\d{2,4})/);
  const build = (day: number | null, month: number | null, year: number | null) => {
    if (!day || !month || !year || day < 1 || day > 31 || month < 1 || month > 12) return null;
    const y = year < 100 ? 2000 + year : year;
    if (y < 1900 || y > 2100) return null;
    return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };
  if (numeric) return build(Number(numeric[1]), Number(numeric[2]), Number(numeric[3]));
  const parts = plain.split(/\s+d[eo]\s+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 3) {
    const month = MONTHS[parts[1]] ?? spokenNumber(parts[1]);
    return build(spokenNumber(parts[0]), month, spokenNumber(parts[2]));
  }
  return null;
}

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
}

const DIGIT_WORDS: Record<string, string> = {
  zero: "0", um: "1", uma: "1", dois: "2", duas: "2", tres: "3", quatro: "4",
  cinco: "5", seis: "6", sete: "7", oito: "8", nove: "9",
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

/** Extrai só os dígitos falados/digitados: "onze nove oito..." vira sequência. */
export function spokenDigits(text: string): string {
  const tokens = stripAccents(text.toLowerCase()).split(/[^a-z0-9]+/).filter(Boolean);
  let out = "";
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      // "onze" transcrito como 11 no DDD é comum; mantém como veio.
      out += token;
    } else if (DIGIT_WORDS[token] != null) {
      out += DIGIT_WORDS[token];
    } else if (token === "x") {
      out += "X";
    }
  }
  return out;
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

type FieldKey = "name" | "street" | "number" | "district" | "city" | "state" | "zip" | "reference" | "whatsapp" | "cpf" | "rg" | "email" | "birth" | "gender" | "password";

// Rótulos falados que abrem cada campo. "senha" entra só para ser descartada:
// senha nunca é aceita por voz nem exibida.
const LABELS: { key: FieldKey; re: RegExp }[] = [
  { key: "password", re: /\bsenha\b/gi },
  { key: "reference", re: /\bponto de refer[êe]ncia\b|\brefer[êe]ncia\b/gi },
  { key: "whatsapp", re: /\bwhats\s?app\b|\btelefone\b|\bcelular\b/gi },
  { key: "cpf", re: /\bcpf\b/gi },
  { key: "rg", re: /\brg\b/gi },
  { key: "email", re: /\be-?mail\b/gi },
  { key: "birth", re: /\bdata de nascimento\b|\bnascimento\b|\bnasceu(?:\s+em)?\b/gi },
  { key: "gender", re: /\bsexo\b/gi },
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

function parseBirth(value: string): string | undefined {
  const numeric = value.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (numeric) {
    const [, d, m, yRaw] = numeric;
    const y = yRaw.length === 2 ? (Number(yRaw) > 30 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const plain = stripAccents(value.toLowerCase());
  const spoken = plain.match(/(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/);
  if (spoken && MONTHS[spoken[2]]) {
    return `${spoken[3]}-${String(MONTHS[spoken[2]]).padStart(2, "0")}-${spoken[1].padStart(2, "0")}`;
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
  | { kind: "corrigir"; draft: VoiceStudentDraft }
  | { kind: "apagar-campo"; field: "name" | "whatsapp" | "cpf" | "rg" | "email" | "address" | "reference" };

export function parseVoiceFormCommand(raw: string): VoiceFormCommand | null {
  const text = raw.trim();
  const plain = stripAccents(text.toLowerCase()).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return null;
  if (/^(pode )?(salvar|salva|gravar|grava|confirmar|confirma)( o cadastro| o treino| ai| agora)?$/.test(plain)) return { kind: "salvar" };
  if (/^(pode )?(cancelar|cancela|descartar|descarta)( o cadastro| o treino| ai| agora)?$/.test(plain)) return { kind: "cancelar" };
  if (/^(pode )?(fechar|fecha)( o cadastro| a tela| ai| agora)?$/.test(plain)) return { kind: "fechar" };

  const clear = plain.match(/^(?:apaga|apagar|limpa|limpar|remove|remover) (?:o |a )?(nome|whatsapp|telefone|celular|cpf|rg|e-?mail|endereco|rua|referencia)$/);
  if (clear) {
    const map: Record<string, "name" | "whatsapp" | "cpf" | "rg" | "email" | "address" | "reference"> = {
      nome: "name", whatsapp: "whatsapp", telefone: "whatsapp", celular: "whatsapp",
      cpf: "cpf", rg: "rg", email: "email", "e-mail": "email", endereco: "address", rua: "address", referencia: "reference",
    };
    return { kind: "apagar-campo", field: map[clear[1]] };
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
  if (email) {
    draft.email = stripAccents(email.toLowerCase())
      .replace(/\s+arroba\s+/g, "@")
      .replace(/\s+ponto\s+/g, ".")
      .replace(/\s+/g, "");
  }
  const birth = values.get("birth");
  if (birth) draft.birth_date = parseBirth(birth);
  const gender = values.get("gender");
  if (gender) {
    if (/feminin|mulher/i.test(gender)) draft.gender = "F";
    else if (/masculin|homem/i.test(gender)) draft.gender = "M";
  }

  const street = values.get("street");
  const number = values.get("number");
  const district = values.get("district");
  const city = values.get("city");
  const state = values.get("state");
  const zip = values.get("zip");
  const reference = values.get("reference");
  if (reference) draft.reference = titleCase(reference);

  if (street) draft.street = titleCase(street);
  if (number) draft.number = spokenDigits(number) || number;
  if (district) draft.district = titleCase(district);
  if (city) draft.city = titleCase(city);
  if (state) draft.state = state.trim().toUpperCase().slice(0, 2);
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
  | { kind: "cadastro-aluno"; text: string }
  | { kind: "treino"; text: string }
  | { kind: "liberar-catraca" }
  | { kind: "anuncio"; text: string }
  | { kind: "aniversariantes"; scope: "hoje" | "mes" }
  | { kind: "caixa-hoje" }
  | { kind: "frequencia-hoje" }
  | { kind: "sumidos"; days: number }
  | { kind: "ajuda" }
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

const OPEN_TARGETS: { re: RegExp; path: string; label: string }[] = [
  { re: /\bcontas a pagar\b|\ba pagar\b/, path: "/pagar", label: "Contas a Pagar" },
  { re: /\bcontas a receber\b|\ba receber\b/, path: "/receber", label: "Contas a Receber" },
  { re: /\bcaixa\b/, path: "/caixa", label: "Caixa" },
  { re: /\bcatraca\b/, path: "/catraca", label: "Catraca" },
  { re: /\bcheck-?ins?\b|\bparceiros\b|\bgympass\b|\bwellhub\b|\btotalpass\b|\bgurupass\b/, path: "/parceiros", label: "Check-ins" },
  { re: /\btreinos?\b|\bprescricao\b/, path: "/treinos", label: "Treinos" },
  { re: /\brelatorios?\b|\bregua\b/, path: "/relatorios", label: "Relatórios" },
  { re: /\bfrequencia\b/, path: "/frequencia", label: "Frequência" },
  { re: /\bmatriculas\b/, path: "/matriculas", label: "Matrículas" },
  { re: /\bfuncionarios\b|\bprofessores\b/, path: "/funcionarios", label: "Funcionários" },
  { re: /\bturmas?\b|\baulas\b/, path: "/turmas", label: "Turmas" },
  { re: /\bavaliacao\b/, path: "/avaliacao", label: "Avaliação Física" },
  { re: /\bprodutos?\b/, path: "/produtos", label: "Produtos" },
  { re: /\bvendas?\b/, path: "/venda", label: "Venda" },
  { re: /\bbackup\b/, path: "/backup", label: "Backup" },
  { re: /\bcomunicados?\b/, path: "/comunicados", label: "Comunicados" },
  { re: /\balunos?\b/, path: "/alunos", label: "Alunos" },
  { re: /\bpainel\b|\binicio\b|\bhome\b/, path: "/painel", label: "Painel" },
];

export function parseVoiceIntent(raw: string): VoiceIntent {
  const text = raw.trim();
  const plain = stripAccents(text.toLowerCase()).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return { kind: "desconhecido", text };

  if (isStudentRegistrationCommand(text)) return { kind: "cadastro-aluno", text };
  if (/\b(ajuda|o que voce faz|comandos)\b/.test(plain)) return { kind: "ajuda" };
  if (/\blibera(r)?\b.*\bcatraca\b/.test(plain)) return { kind: "liberar-catraca" };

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

  if (/\b(abre|abrir|vai para|ir para|mostra|entra em)\b/.test(plain)) {
    const target = OPEN_TARGETS.find((t) => t.re.test(plain));
    if (target) return { kind: "abrir", path: target.path, label: target.label };
  }

  return { kind: "desconhecido", text };
}

// Comando de voz sobre a TELA QUE ESTÁ ABERTA, qualquer que seja ela.
//
// Ademar lê os campos e botões que está vendo e fala o nome: "modalidade
// musculação", "plano mensal", "valor setenta", "próximo", "volta",
// "salvar", "cancelar", "excluir", "matrícula", "lançar". O agente lê os
// rótulos visíveis da tela (campo, aba, botão, opção aberta), foca no
// campo falado com destaque, escreve o valor nele e clica no botão pelo
// nome — mostrando tudo acontecendo, sem tela preta. Excluir pede
// confirmação antes, salvo quando a própria tela já está pedindo.

import { parseVoiceDateValue, spokenDigits, spokenEmail, spokenMoney, spokenNumber } from "@/lib/voice-agent";

export function normalizeVoiceLabel(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const style = window.getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none") return false;
  if (el.closest('[aria-hidden="true"]')) return false;
  return true;
}

function inVoiceBar(el: HTMLElement): boolean {
  return !!el.closest('[aria-label="Agente de voz"]');
}

/** Tela de cima: se há uma janela aberta (cadastro, matrícula, lançar),
 *  os campos dela mandam; o fundo atrás dela não entra na conversa. */
function voiceScope(): HTMLElement {
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]'),
  ).filter((el) => isVisible(el) && !inVoiceBar(el));
  return dialogs[dialogs.length - 1] ?? document.body;
}

/** Uma tela de cada vez, sem empilhar: pediu outra tela, fecha a que
 *  estava aberta (mensagens, música, cadastro, janela) e só depois abre
 *  a outra. `keep` é a tela que vai abrir agora ("mensagens"/"musica"),
 *  para ela não ser fechada pelo próprio comando. A barrinha do agente
 *  de voz nunca fecha aqui. */
export async function closeOpenVoiceScreens(keep?: "mensagens" | "musica"): Promise<void> {
  window.dispatchEvent(new CustomEvent("alt-close-overlays", { detail: { keep } }));
  const escape = () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  };
  // Janela aberta (cadastro, matrícula, lançar conta) fecha no Esc;
  // menu/select aberto também. Duas passadas com uma pausa curta fecham
  // a pilha inteira antes de a próxima tela abrir.
  const hasDialog = () =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]'))
      .some((el) => isVisible(el) && !inVoiceBar(el));
  if (hasDialog()) {
    escape();
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    if (hasDialog()) {
      escape();
      await new Promise((resolve) => window.setTimeout(resolve, 80));
    }
  }
}

function cleanLabel(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[*:]+\s*$/, "").trim();
}

function labelFor(el: HTMLElement): string {
  const direct = el.getAttribute("data-voice-label") || el.getAttribute("aria-label");
  if (direct) return cleanLabel(direct);
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .trim();
    if (text) return cleanLabel(text);
  }
  if (el.id) {
    const byFor = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (byFor?.textContent) return cleanLabel(byFor.textContent);
  }
  const wrapping = el.closest("label");
  if (wrapping?.textContent) return cleanLabel(wrapping.textContent);
  // Padrão do ALT (Field): <div><Label>Modalidade</Label><Select/></div>.
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 4; depth++) {
    const label = node.querySelector<HTMLElement>(":scope > label");
    if (label?.textContent && !label.contains(el)) return cleanLabel(label.textContent);
    const prev = node.previousElementSibling as HTMLElement | null;
    if (prev && /^(LABEL|SPAN|P|DIV)$/.test(prev.tagName) && prev.textContent && prev.textContent.trim().length <= 60 && !prev.querySelector("input,button,select,textarea")) {
      // Só aceita irmão anterior curto e sem controle dentro (rótulo solto).
      if (depth === 0 && prev.tagName === "LABEL") return cleanLabel(prev.textContent);
    }
    node = node.parentElement;
  }
  const placeholder = el.getAttribute("placeholder");
  if (placeholder) return cleanLabel(placeholder.replace(/[…\.]+$/, ""));
  const name = el.getAttribute("name") || el.id;
  if (name) return cleanLabel(name.replace(/[_-]+/g, " "));
  return cleanLabel(el.getAttribute("title") ?? "");
}

export interface VoiceScreenField {
  el: HTMLElement;
  label: string;
  focusable: boolean;
}

const FIELD_SELECTOR =
  'input, textarea, select, [role="combobox"], [role="checkbox"], [role="switch"], [role="radio"], [contenteditable="true"]';

export function collectVoiceFields(scope: HTMLElement = voiceScope()): VoiceScreenField[] {
  const seen = new Set<HTMLElement>();
  return Array.from(scope.querySelectorAll<HTMLElement>(FIELD_SELECTOR))
    .filter((el) => {
      if (seen.has(el) || inVoiceBar(el) || !isVisible(el)) return false;
      seen.add(el);
      const input = el as HTMLInputElement;
      const type = (input.type ?? "").toLowerCase();
      // Senha nunca por voz; arquivo e botão disfarçado de input também não.
      if (["hidden", "password", "file", "submit", "button", "image", "reset"].includes(type)) return false;
      return true;
    })
    .map((el) => ({
      el,
      label: labelFor(el),
      focusable: !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true",
    }))
    .filter((f) => f.label.length > 0);
}

interface VoiceScreenButton {
  el: HTMLElement;
  label: string;
}

function buttonLabel(el: HTMLElement): string {
  const text = cleanLabel(el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "");
  // O X das janelas vem "Close" escondido; para ele é "fechar".
  return normalizeVoiceLabel(text) === "close" ? "Fechar" : text;
}

export function collectVoiceButtons(scope: HTMLElement = voiceScope()): VoiceScreenButton[] {
  return Array.from(
    scope.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"], [role="menuitem"]'),
  )
    .filter((el) => {
      if (inVoiceBar(el) || !isVisible(el)) return false;
      if ((el as HTMLButtonElement).disabled) return false;
      if (el.getAttribute("role") === "combobox") return false; // é campo
      const text = normalizeVoiceLabel(buttonLabel(el));
      if (!text) return false;
      if (["falar", "parar", "parar de ouvir", "fechar agente de voz", "voz", "preencher por voz", "montar treino por voz"].includes(text)) return false;
      return true;
    })
    .map((el) => ({ el, label: buttonLabel(el) }));
}

// ---------------------------------------------------------------------------
// Casar a fala com o rótulo visível.
// ---------------------------------------------------------------------------

const DISTINCTIVE_FIRST_WORDS = new Set([
  "valor", "taxa", "forma", "modalidade", "plano", "aluno", "nome", "cpf",
  "rg", "whatsapp", "telefone", "celular", "email", "endereco", "bairro",
  "cidade", "vencimento", "inicio", "quantidade", "desconto", "mensalidade",
  "procurar", "buscar", "pesquisar", "historico", "descricao", "observacoes",
  "numero", "cidade", "uf", "cep", "referencia", "status",
]);

function labelVariants(label: string): string[] {
  const norm = normalizeVoiceLabel(label);
  const words = norm.split(" ").filter((w) => w !== "r" && w !== "rs");
  const variants = new Set<string>([words.join(" ")]);
  // Primeira palavra sozinha só quando ela identifica o campo ("valor",
  // "taxa", "forma"); "data" sozinho casaria nascimento com vencimento.
  if (words.length > 1 && DISTINCTIVE_FIRST_WORDS.has(words[0])) variants.add(words[0]);
  const joined = words.join(" ");
  if (joined.includes("valor")) { variants.add("valor"); variants.add("preco"); variants.add("mensalidade"); }
  if (joined.includes("taxa")) variants.add("taxa");
  if (joined.includes("inicio")) { variants.add("inicio"); variants.add("data de inicio"); }
  if (joined.includes("vencimento")) { variants.add("vencimento"); variants.add("validade"); }
  if (joined.includes("pagamento")) variants.add("pagamento");
  if (joined.includes("forma de pagamento")) variants.add("forma");
  if (joined.includes("modalidade")) variants.add("modalidade");
  if (joined === "e mail" || joined.includes("mail")) { variants.add("email"); variants.add("e mail"); variants.add("imeio"); }
  if (joined.startsWith("numero")) variants.add("numero");
  if (joined === "uf") { variants.add("uf"); variants.add("estado"); }
  if (joined.includes("referencia")) { variants.add("referencia"); variants.add("ponto de referencia"); }
  if (joined.includes("plano")) variants.add("plano");
  if (joined.startsWith("procurar") || joined.startsWith("buscar")) {
    variants.add("procurar"); variants.add("buscar"); variants.add("pesquisar");
  }
  return [...variants].filter(Boolean);
}

export interface VoiceLabelMatch {
  /** Quantas palavras da fala eram o nome do campo. */
  consumed: number;
  score: number;
}

/** "modalidade musculacao" casa com o campo Modalidade (consumed=1);
 *  "valor setenta" casa com "Valor mensal (R$)" (consumed=1);
 *  "valor mensal setenta" consumed=2. */
export function matchSpokenFieldLabel(spoken: string, label: string): VoiceLabelMatch | null {
  const spokenWords = normalizeVoiceLabel(spoken).split(" ").filter(Boolean);
  if (!spokenWords.length) return null;
  let best: VoiceLabelMatch | null = null;
  const consider = (consumed: number, score: number) => {
    if (!best || score > best.score || (score === best.score && consumed > best.consumed)) {
      best = { consumed, score };
    }
  };
  for (const variant of labelVariants(label)) {
    const vWords = variant.split(" ").filter(Boolean);
    if (!vWords.length) continue;
    // Fala começa com o rótulo inteiro: o resto é o valor.
    if (vWords.every((w, i) => spokenWords[i] === w)) {
      consider(vWords.length, 100 + vWords.length);
      continue;
    }
    // Fala é o começo do rótulo ("valor mensal" para "Valor mensal (R$)").
    if (spokenWords.length < vWords.length && spokenWords.every((w, i) => vWords[i] === w)) {
      consider(spokenWords.length, 90 + spokenWords.length);
      continue;
    }
    // Fala é um pedaço do rótulo ("já pagas" em "Todas as 12 parcelas já pagas").
    // Número no rótulo ("Todas as 12 parcelas") ele não precisa falar.
    const labelWords = normalizeVoiceLabel(label).split(" ").filter((w) => w && !/^\d+$/.test(w));
    for (let i = 0; i + spokenWords.length <= labelWords.length; i++) {
      if (spokenWords.every((w, j) => labelWords[i + j] === w)) {
        consider(spokenWords.length, 85);
        break;
      }
    }
    // Primeira palavra distintiva + valor: "valor setenta", "taxa dez".
    if (spokenWords.length > 1 && spokenWords[0] === vWords[0] && DISTINCTIVE_FIRST_WORDS.has(vWords[0])) {
      consider(1, 70);
    }
  }
  return best;
}

/** Nota de um botão/aba/opção para a fala: exato > começa com > pedaço. */
export function scoreVoiceButtonLabel(spoken: string, label: string): number {
  const s = normalizeVoiceLabel(spoken);
  const l = normalizeVoiceLabel(label);
  if (!s || !l) return 0;
  if (s === l) return 100;
  if (l.startsWith(`${s} `)) return 88;
  if (s.startsWith(`${l} `)) return 82;
  const sWords = s.split(" ");
  const lWords = l.split(" ");
  for (let i = 0; i + sWords.length <= lWords.length; i++) {
    if (sWords.every((w, j) => lWords[i + j] === w)) return 78;
  }
  if (sWords.every((w) => lWords.includes(w))) return 62;
  return 0;
}

function findButton(spoken: string, scope?: HTMLElement): VoiceScreenButton | null {
  const search = (root: HTMLElement) =>
    collectVoiceButtons(root)
      .map((b) => ({ ...b, score: scoreVoiceButtonLabel(spoken, b.label) }))
      .filter((b) => b.score >= 62)
      .sort((a, b) => b.score - a.score || a.label.length - b.label.length)[0] ?? null;
  const inScope = search(scope ?? voiceScope());
  if (inScope && inScope.score >= 78) return inScope;
  // Cabeçalho (Mensagens, Música) fica fora da janela aberta.
  const everywhere = search(document.body);
  return everywhere && (!inScope || everywhere.score > inScope.score) ? everywhere : inScope;
}


/** Aperta o elemento como o mouse faz. Menu, item de menu e opção de
 *  select do ALT (Radix) abrem/escolhem no apertar do ponteiro, não no
 *  clique simples: só el.click() digitava o comando e o menu não abria. */
export function pressVoiceElement(el: HTMLElement) {
  el.focus?.({ preventScroll: true });
  const rect = el.getBoundingClientRect();
  const init: PointerEventInit = {
    bubbles: true, cancelable: true, composed: true,
    pointerId: 1, pointerType: "mouse", isPrimary: true,
    button: 0, buttons: 1,
    clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
  };
  el.dispatchEvent(new PointerEvent("pointerdown", init));
  el.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
  el.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("mouseup", { ...init, buttons: 0 }));
  el.click();
}

/** Clica no botão/link/aba visível cujo texto combina com o nome falado. */
export function clickVoiceButton(spokenLabel: string): string | null {
  const wanted = normalizeVoiceLabel(spokenLabel);
  if (!wanted) return null;
  const best = findButton(wanted);
  if (!best) return null;
  highlight(best.el);
  pressVoiceElement(best.el);
  return best.label;
}

// ---------------------------------------------------------------------------
// Foco, destaque e escrita nos campos.
// ---------------------------------------------------------------------------

let lastVoiceField: HTMLElement | null = null;
let highlighted: { el: HTMLElement; outline: string; outlineOffset: string } | null = null;

function highlight(el: HTMLElement) {
  if (highlighted && highlighted.el !== el) {
    highlighted.el.style.outline = highlighted.outline;
    highlighted.el.style.outlineOffset = highlighted.outlineOffset;
  }
  if (!highlighted || highlighted.el !== el) {
    highlighted = { el, outline: el.style.outline, outlineOffset: el.style.outlineOffset };
  }
  el.style.outline = "3px solid #facc15";
  el.style.outlineOffset = "2px";
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus?.({ preventScroll: true });
}

function focusField(field: VoiceScreenField) {
  lastVoiceField = field.el;
  highlight(field.el);
}

function currentField(fields: VoiceScreenField[]): VoiceScreenField | null {
  const active = document.activeElement as HTMLElement | null;
  return (
    fields.find((f) => f.el === active) ??
    fields.find((f) => f.el === lastVoiceField) ??
    null
  );
}

/** "próximo" / "volta": anda pelos campos visíveis na ordem da tela. */
export function focusNextVoiceField(direction: 1 | -1): string | null {
  const fields = collectVoiceFields().filter(
    (f) => f.focusable && normalizeVoiceLabel(f.label) !== "status ativo inativo ou bloqueado",
  );
  if (!fields.length) return null;
  const current = currentField(fields);
  const idx = current ? fields.indexOf(current) : direction === 1 ? -1 : 0;
  const next = fields[(idx + direction + fields.length) % fields.length];
  focusField(next);
  return next.label;
}

function setNativeValue(el: HTMLElement, value: string) {
  const input = el as HTMLInputElement;
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function visibleOptions(): VoiceScreenButton[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="option"], [cmdk-item], [role="menuitemradio"]'),
  )
    .filter((el) => isVisible(el) && !inVoiceBar(el))
    .map((el) => ({ el, label: buttonLabel(el) }))
    .filter((o) => o.label.length > 0);
}

async function chooseOption(field: VoiceScreenField, valueText: string): Promise<{ ok: boolean; status: string }> {
  const el = field.el;
  if (el instanceof HTMLSelectElement) {
    const options = Array.from(el.options).map((o) => ({ value: o.value, label: o.textContent ?? "" }));
    const best = options
      .map((o) => ({ ...o, score: scoreVoiceButtonLabel(valueText, o.label) }))
      .sort((a, b) => b.score - a.score)[0];
    if (!best || best.score < 62) {
      return { ok: false, status: `Não achei “${valueText}” em ${field.label}. Opções: ${options.map((o) => o.label).join(", ")}.` };
    }
    setNativeValue(el, best.value);
    return { ok: true, status: `${field.label}: ${best.label}. Fale o próximo campo, ou diga “salvar”.` };
  }

  // Select do ALT (Radix) e seletor de aluno: abre e clica na opção falada.
  if (el.getAttribute("aria-expanded") !== "true") pressVoiceElement(el);
  let typedSearch = false;
  for (let attempt = 0; attempt < 24; attempt++) {
    await sleep(90);
    const searchInput = Array.from(
      document.querySelectorAll<HTMLInputElement>('[cmdk-input], input[placeholder*="Nome ou matrícula" i]'),
    ).find((input) => isVisible(input) && !inVoiceBar(input));
    if (valueText && searchInput && !typedSearch) {
      typedSearch = true;
      setNativeValue(searchInput, valueText);
      continue;
    }
    const options = visibleOptions();
    if (!valueText) {
      if (options.length) {
        return { ok: true, status: `${field.label} aberto. Fale a opção: ${options.slice(0, 6).map((o) => o.label).join(", ")}.` };
      }
      continue;
    }
    const best = options
      .map((o) => ({ ...o, score: scoreVoiceButtonLabel(valueText, o.label) }))
      .filter((o) => o.score >= 62)
      .sort((a, b) => b.score - a.score || a.label.length - b.label.length)[0];
    if (best) {
      pressVoiceElement(best.el);
      lastVoiceField = el;
      return { ok: true, status: `${field.label}: ${best.label}. Fale o próximo campo, ou diga “salvar”.` };
    }
    if (attempt > 8 && options.length && !searchInput) break;
  }
  const options = visibleOptions();
  return {
    ok: false,
    status: options.length
      ? `Não achei “${valueText}” em ${field.label}. Fale uma destas: ${options.slice(0, 6).map((o) => o.label).join(", ")}.`
      : `${field.label} aberto. Fale a opção.`,
  };
}

function formatCpfDigits(digits: string): string {
  const d = digits.slice(0, 11);
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d;
}

async function setFieldValue(field: VoiceScreenField, valueText: string): Promise<{ ok: boolean; status: string }> {
  const el = field.el;
  const labelNorm = normalizeVoiceLabel(field.label);
  const role = el.getAttribute("role");
  const input = el as HTMLInputElement;
  const type = (input.type ?? "").toLowerCase();

  if (!field.focusable) {
    const current = (input.value ?? el.innerText ?? "").trim();
    return { ok: false, status: `${field.label} é calculado pela tela${current ? `: ${current}` : ""}. Fale o próximo campo.` };
  }
  if (role === "combobox" || el instanceof HTMLSelectElement) {
    return chooseOption(field, valueText);
  }
  if (type === "checkbox" || type === "radio" || role === "checkbox" || role === "switch" || role === "radio") {
    const plain = normalizeVoiceLabel(valueText);
    const checked = type === "checkbox" || type === "radio" ? input.checked : el.getAttribute("aria-checked") === "true";
    const wantsOff = /\b(nao|desmarca|desmarcar|tira|tirar|desativa)\b/.test(plain);
    const wantsOn = /\b(sim|marca|marcar|ativa|ativar|coloca|colocar)\b/.test(plain) || plain === "";
    if ((wantsOn && !checked) || (wantsOff && checked) || (!wantsOn && !wantsOff)) pressVoiceElement(el);
    return { ok: true, status: `${field.label} ${wantsOff ? "desmarcado" : "marcado"}. Fale o próximo campo, ou diga “salvar”.` };
  }

  let value: string | null = null;
  if (type === "date" || /\b(data|inicio|vencimento|nascimento)\b/.test(labelNorm)) {
    value = parseVoiceDateValue(valueText);
    if (!value) return { ok: false, status: `Não entendi a data “${valueText}”. Fale dia, mês e ano, ou “hoje”.` };
  } else if (/\b(valor|taxa|preco|mensalidade|desconto)\b/.test(labelNorm)) {
    const money = spokenMoney(valueText);
    if (!money) return { ok: false, status: `Não entendi o valor “${valueText}”. Fale, por exemplo, “valor setenta”.` };
    value = type === "number" ? money.replace(",", ".") : money;
  } else if (type === "number" || /\b(quantidade|meses|parcelas|idade|peso|altura|series|repeticoes)\b/.test(labelNorm)) {
    const numeric = valueText.replace(",", ".").match(/-?\d+(?:\.\d+)?/);
    const spoken = spokenNumber(normalizeVoiceLabel(valueText));
    value = numeric ? numeric[0] : spoken != null ? String(spoken) : null;
    if (!value) return { ok: false, status: `Não entendi o número “${valueText}” para ${field.label}.` };
  } else if (type === "tel" || /\b(whatsapp|telefone|celular)\b/.test(labelNorm)) {
    const chunk = spokenDigits(valueText);
    const current = (input.value ?? "").replace(/\D/g, "");
    value = current && !chunk.startsWith(current) && current.length < 11 ? current + chunk : chunk;
  } else if (labelNorm === "cpf") {
    const chunk = spokenDigits(valueText);
    const current = (input.value ?? "").replace(/\D/g, "");
    value = formatCpfDigits(current && !chunk.startsWith(current) && current.length < 11 ? current + chunk : chunk);
  } else if (labelNorm === "cep") {
    const chunk = spokenDigits(valueText);
    const current = (input.value ?? "").replace(/\D/g, "");
    value = (current && !chunk.startsWith(current) && current.length < 8 ? current + chunk : chunk).slice(0, 8);
  } else if (type === "email" || labelNorm.includes("mail")) {
    const chunk = spokenEmail(valueText);
    const current = (input.value ?? "").trim();
    // Pedaço depois da pausa ("underline...") continua o e-mail escrito,
    // sem apagar o prefixo soletrado. E-mail completo novo substitui.
    value = current && !chunk.startsWith(current) && !current.endsWith(chunk) &&
      (!current.includes("@") || /^[._@\-+\d]/.test(chunk))
      ? current + chunk
      : chunk;
  } else {
    value = valueText.trim();
  }
  if (value == null || value === "") {
    return { ok: false, status: `Não entendi “${valueText}” para ${field.label}. Fale de novo.` };
  }
  if (el.isContentEditable) {
    el.textContent = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    setNativeValue(el, value);
  }
  lastVoiceField = el;
  return { ok: true, status: `${field.label}: ${value}. Fale o próximo campo, ou diga “salvar”.` };
}

// ---------------------------------------------------------------------------
// O comando sobre a tela aberta.
// ---------------------------------------------------------------------------

export interface VoiceScreenResult {
  handled: boolean;
  status?: string;
  title?: string;
  rows?: { title: string; detail?: string }[];
  confirm?: { label: string; description: string; run: () => void };
}

const FILLER_PREFIX = /^(agora|entao|vai para|vai pra|muda para|muda pra|passa para|passa pra|preenche|preencher|escreve|escrever|coloca|colocar|o campo|a campo|campo|o|a|no|na|em)\s+/;

function stripFillers(text: string): string {
  let out = text.trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(FILLER_PREFIX, "");
    if (next === out) break;
    out = next;
  }
  return out;
}

const DESTRUCTIVE = /\b(excluir|apagar|remover|deletar|cancelar matricula|cancelar plano)\b|^sair$/;

function clickWithSafety(button: VoiceScreenButton): VoiceScreenResult {
  const inAlert = !!button.el.closest('[role="alertdialog"]');
  const dialogText = normalizeVoiceLabel(button.el.closest('[role="dialog"], [role="alertdialog"]')?.textContent ?? "");
  const alreadyConfirming = inAlert || /\b(confirma|confirmar|excluir|tem certeza)\b/.test(dialogText) && DESTRUCTIVE.test(normalizeVoiceLabel(button.label));
  if (DESTRUCTIVE.test(normalizeVoiceLabel(button.label)) && !alreadyConfirming) {
    const label = button.label;
    return {
      handled: true,
      status: `Diga “confirma” para ${label.toLowerCase()}, ou “cancela”.`,
      title: `${label}?`,
      confirm: {
        label: `Confirmar: ${label}`,
        description: "Confira na tela o que está selecionado. Diga “confirma” ou toque no botão.",
        run: () => {
          const again = findButton(normalizeVoiceLabel(label));
          if (again) { highlight(again.el); pressVoiceElement(again.el); }
        },
      },
    };
  }
  highlight(button.el);
  pressVoiceElement(button.el);
  return { handled: true, status: `Cliquei em “${button.label}”.` };
}

const ACTION_BUTTONS: { re: RegExp; labels: string[] }[] = [
  { re: /^(pode )?(salvar|salva|gravar|grava)$/, labels: ["salvar", "confirmar", "gravar", "registrar", "lancar", "ok"] },
  { re: /^(pode )?(confirmar|confirma)$/, labels: ["confirmar", "sim", "excluir", "salvar", "ok"] },
  { re: /^(pode )?(cancelar|cancela)$/, labels: ["cancelar", "fechar", "voltar"] },
  { re: /^(pode )?(fechar|fecha)( a| o| as| os)?( tela| janela| mensagem| mensagens| cadastro| musica| treino| isso)?$/, labels: ["fechar", "cancelar", "minimizar"] },
  { re: /^(pode )?(excluir|exclui|exclua)( isso| esse| essa| o registro| a conta| a mensalidade)?$/, labels: ["excluir", "apagar", "remover"] },
];

export async function handleVoiceOnScreen(
  rawText: string,
  opts: { interim?: boolean; skipStudentFields?: boolean; allowFocusedValue?: boolean } = {},
): Promise<VoiceScreenResult> {
  const text = rawText.trim();
  const plain = normalizeVoiceLabel(text);
  if (!plain) return { handled: false };
  const scope = voiceScope();
  const fields = collectVoiceFields(scope).filter(
    (f) => !opts.skipStudentFields || !f.el.hasAttribute("data-voice-field"),
  );

  // "O que tem na tela?" — lista campos e botões que ele está vendo.
  if (/\b(o que tem|quais|mostra|lista)\b.*\b(tela|campos|botoes|opcoes)\b/.test(plain) || plain === "ajuda nesta tela") {
    const buttons = collectVoiceButtons(scope);
    return {
      handled: true,
      status: "Fale o nome do campo ou do botão.",
      title: "Nesta tela você pode falar",
      rows: [
        ...fields.map((f) => ({ title: `Campo: ${f.label}`, detail: "Fale o nome do campo e o valor" })),
        ...buttons.slice(0, 20).map((b) => ({ title: `Botão: ${b.label}` })),
      ],
    };
  }

  // Próximo / volta entre os campos visíveis.
  if (/^(proximo|proxima|seguinte|avanca|passa)( campo)?$/.test(plain) || plain === "vai para o proximo") {
    const label = focusNextVoiceField(1);
    return label
      ? { handled: true, status: `Campo ${label} — pode falar o valor.` }
      : { handled: false };
  }
  if (/^(anterior|campo anterior|volta( um| o)? campo)$/.test(plain)) {
    const label = focusNextVoiceField(-1);
    return label
      ? { handled: true, status: `Campo ${label} — pode falar o valor.` }
      : { handled: false };
  }
  if (plain === "volta" || plain === "voltar") {
    // Com janela aberta ou campo focado, "volta" é o campo anterior;
    // sem isso, quem chama volta de tela.
    const hasDialog = scope !== document.body;
    if (hasDialog || currentField(fields)) {
      const label = focusNextVoiceField(-1);
      if (label) return { handled: true, status: `Campo ${label} — pode falar o valor.` };
    }
    return { handled: false };
  }

  // Salvar / cancelar / fechar / excluir / confirmar: botão da tela.
  for (const action of ACTION_BUTTONS) {
    if (!action.re.test(plain)) continue;
    if (opts.interim && action.labels.includes("excluir")) return { handled: false };
    for (const label of action.labels) {
      const button = findButton(label, scope);
      if (button && scoreVoiceButtonLabel(label, button.label) >= 78) {
        return clickWithSafety(button);
      }
    }
    return { handled: true, status: `Não achei esse botão nesta tela. Fale “o que tem na tela”.` };
  }

  // Opção já aberta na tela (select/popover): falar a opção clica nela.
  const options = visibleOptions();
  if (options.length && !opts.interim) {
    const best = options
      .map((o) => ({ ...o, score: scoreVoiceButtonLabel(plain, o.label) }))
      .filter((o) => o.score >= 78)
      .sort((a, b) => b.score - a.score || a.label.length - b.label.length)[0];
    if (best) {
      pressVoiceElement(best.el);
      return { handled: true, status: `Escolhi “${best.label}”. Fale o próximo campo, ou diga “salvar”.` };
    }
  }

  // Nome do campo visível (+ valor falado depois dele).
  const stripped = stripFillers(text);
  const strippedWords = stripped.split(/\s+/).filter(Boolean);
  const fieldMatches = fields
    .map((field) => ({ field, match: matchSpokenFieldLabel(stripped, field.label) }))
    .filter((m): m is { field: VoiceScreenField; match: VoiceLabelMatch } => !!m.match)
    .sort((a, b) => b.match.score - a.match.score || b.match.consumed - a.match.consumed);
  const bestField = fieldMatches[0];
  // Botão/aba com nome exato ganha de campo parcial ("matrícula" é aba,
  // "pagamentos" é aba), mas não de campo falado com valor.
  const button = findButton(plain, scope);
  const buttonScore = button ? scoreVoiceButtonLabel(plain, button.label) : 0;
  const fieldRest = bestField ? strippedWords.slice(bestField.match.consumed).join(" ").trim() : "";

  if (bestField && (fieldRest || buttonScore < 88)) {
    focusField(bestField.field);
    if (!fieldRest) {
      if (opts.interim) return { handled: true, status: `Campo ${bestField.field.label} — pode falar o valor.` };
      const role = bestField.field.el.getAttribute("role");
      const fieldType = ((bestField.field.el as HTMLInputElement).type ?? "").toLowerCase();
      if (["checkbox", "radio"].includes(fieldType) || ["checkbox", "switch", "radio"].includes(role ?? "")) {
        // Falar o nome da caixinha já marca ela ("já foi pago").
        const result = await setFieldValue(bestField.field, "sim");
        return { handled: true, status: result.status };
      }
      if (role === "combobox" || bestField.field.el instanceof HTMLSelectElement) {
        const result = await chooseOption(bestField.field, "");
        return { handled: true, status: result.status };
      }
      return { handled: true, status: `Campo ${bestField.field.label} — pode falar o valor.` };
    }
    if (opts.interim) return { handled: true, status: `Campo ${bestField.field.label} — ouvindo o valor…` };
    const result = await setFieldValue(bestField.field, fieldRest);
    return { handled: true, status: result.status };
  }

  // Nome do botão/aba visível, falado sozinho: "matrícula", "lançar",
  // "renovar", "mais opções", "alterar", "baixar", "recibo".
  if (button && buttonScore >= 78 && plain.split(" ").length <= normalizeVoiceLabel(button.label).split(" ").length + 1) {
    if (opts.interim) return { handled: false };
    return clickWithSafety(button);
  }

  // Valor falado para o campo em que ele já está.
  if (!opts.interim && opts.allowFocusedValue !== false) {
    const current = currentField(fields);
    if (current && current.focusable) {
      const result = await setFieldValue(current, text);
      if (result.ok) return { handled: true, status: result.status };
    }
  }

  return { handled: false };
}

/** A fala casa com algum campo/botão/aba visível? (sem executar nada) */
export function voiceScreenMatches(
  rawText: string,
  opts: { skipStudentFields?: boolean } = {},
): boolean {
  const plain = normalizeVoiceLabel(rawText);
  if (!plain) return false;
  if (/^(proximo|proxima|seguinte|avanca|passa|anterior|volta|voltar)( campo)?$/.test(plain)) return true;
  if (ACTION_BUTTONS.some((a) => a.re.test(plain))) return true;
  const scope = voiceScope();
  const fields = collectVoiceFields(scope).filter(
    (f) => !opts.skipStudentFields || !f.el.hasAttribute("data-voice-field"),
  );
  const stripped = stripFillers(rawText.trim());
  if (fields.some((f) => matchSpokenFieldLabel(stripped, f.label))) return true;
  const button = findButton(plain, scope);
  if (button && scoreVoiceButtonLabel(plain, button.label) >= 78) return true;
  return visibleOptions().some((o) => scoreVoiceButtonLabel(plain, o.label) >= 78);
}

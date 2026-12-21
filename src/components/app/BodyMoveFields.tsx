import { useRef, useState, type KeyboardEvent } from "react";
import {
  BODYMOVE_SKINFOLDS, bodyComposition, bodyFatParameter, skinfoldMedians,
  type PollockSex, type SkinfoldMeasures,
} from "@/lib/pollock";
import { VoiceAgentButton } from "@/components/app/VoiceAgentButton";
import { parseVoiceDateValue, spokenNumber } from "@/lib/voice-agent";

const fmt = (v: number | null | undefined, casas = 2) =>
  v == null || !Number.isFinite(Number(v)) ? "—"
    : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

type Variant = "light" | "dark";
const cls = (v: Variant) => v === "dark"
  ? { box: "rounded-xl border border-[#facc15]/30 bg-black p-2.5", title: "font-extrabold", sub: "text-xs text-zinc-400",
      label: "text-xs text-zinc-400", input: "mt-0.5 w-full rounded-lg border border-white/15 bg-[#151515] px-2 py-1.5 text-white",
      cell: "rounded-lg bg-[#151515] p-2.5", strong: "text-[#facc15]" }
  : { box: "rounded-md border border-border bg-card/60 p-2.5", title: "text-sm font-semibold", sub: "text-xs text-muted-foreground",
      label: "text-xs text-muted-foreground", input: "mt-0.5 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm",
      cell: "rounded-md bg-secondary p-2.5", strong: "" };


// ---------------------------------------------------------------------------
// Enter campo a campo + voz na avaliação BodyMove (recepção e professor).
// Enter nunca salva/submete: só avança na ordem da tela; no último campo
// apenas sai do campo. Observações (textarea) mantém Enter como quebra de
// linha. A voz preenche campo a campo, entende "próximo"/"volta" e só
// salva depois de "salvar" + "confirma".
// ---------------------------------------------------------------------------

type AssessmentField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLElement;

function assessmentFields(root: HTMLElement): AssessmentField[] {
  return Array.from(root.querySelectorAll<HTMLElement>(
    'input, select, textarea, [role="combobox"]',
  )).filter((el) => {
    const input = el as HTMLInputElement;
    const type = (input.type ?? "").toLowerCase();
    if (["hidden", "file", "password", "submit", "button", "image", "reset"].includes(type)) return false;
    if ((el as HTMLButtonElement).disabled) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function assessmentLabel(el: HTMLElement): string {
  const direct = el.getAttribute("data-voice-label") || el.getAttribute("aria-label");
  if (direct) return direct.trim();
  const wrapping = el.closest("label");
  if (wrapping?.textContent) return wrapping.textContent.replace(/\s+/g, " ").trim();
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 3; depth++) {
    const label = node.querySelector<HTMLElement>(":scope > label");
    if (label?.textContent && !label.contains(el)) return label.textContent.replace(/\s+/g, " ").trim();
    node = node.parentElement;
  }
  return (el.getAttribute("placeholder") ?? "").trim();
}

function focusAssessmentField(el: AssessmentField | undefined) {
  if (!el) return;
  el.focus();
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  const input = el as HTMLInputElement;
  if (typeof input.select === "function" && input.type !== "date") {
    try { input.select(); } catch { /* campo sem seleção */ }
  }
}

export function handleAssessmentEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter") return;
  const target = event.target as HTMLElement;
  if (target.tagName === "TEXTAREA") return; // observação: Enter quebra linha
  if (!target.matches('input, select, [role="combobox"]')) return;
  event.preventDefault();
  event.stopPropagation();
  const root = target.closest<HTMLElement>("[data-assessment-form]");
  if (!root) return;
  const fields = assessmentFields(root);
  const index = fields.indexOf(target as AssessmentField);
  const next = fields[index + 1];
  if (next) focusAssessmentField(next);
  else target.blur(); // último campo: não salva sozinho
}

const normalizeSpoken = (text: string) => text
  .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, " ").trim();

function spokenDecimal(raw: string): string | null {
  const plain = normalizeSpoken(raw).replace(/\b(kg|quilos?|cm|centimetros?|mm|milimetros?|anos?|por cento)\b/g, " ").trim();
  const numeric = plain.match(/\d+(?:[.,]\d+)?/);
  if (numeric && plain.replace(numeric[0], "").trim() === "") return numeric[0].replace(".", ",");
  const [intPart, fracPart] = plain.split(/\s+(?:virgula|ponto)\s+/);
  const inteiro = spokenNumber(intPart);
  if (inteiro == null) return null;
  if (!fracPart) return String(inteiro);
  const fracao = spokenNumber(fracPart);
  if (fracao == null) return null;
  return `${inteiro},${String(fracao).padStart(2, "0")}`;
}

function setAssessmentValue(el: AssessmentField, value: string) {
  if (el.getAttribute("role") === "combobox" && el.tagName !== "SELECT") {
    // Select da recepção (Radix): abre e clica na opção falada.
    el.click();
    window.setTimeout(() => {
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
        .find((o) => normalizeSpoken(o.textContent ?? "") === normalizeSpoken(value));
      option?.click();
    }, 120);
    return;
  }
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype
    : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

export function AssessmentVoiceButton({ variant }: { variant: Variant }) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [status, setStatus] = useState("Toque e fale campo a campo: “peso sessenta e cinco”, “próximo”, “volta”. Salvar só confirmando.");
  const [pendingSave, setPendingSave] = useState(false);

  function root() {
    return anchorRef.current?.closest<HTMLElement>("[data-assessment-form]") ?? null;
  }

  function move(direction: 1 | -1) {
    const container = root(); if (!container) return;
    const fields = assessmentFields(container);
    const current = fields.indexOf(document.activeElement as AssessmentField);
    const target = fields[current < 0 ? 0 : current + direction];
    if (!target) {
      setStatus(direction > 0 ? "Último campo. Confira e diga “salvar”." : "Primeiro campo da avaliação.");
      return;
    }
    focusAssessmentField(target);
    setStatus(`Campo ${assessmentLabel(target)} — pode falar o valor.`);
  }

  function fill(el: AssessmentField, rawValue: string) {
    const label = assessmentLabel(el);
    const input = el as HTMLInputElement;
    let value = rawValue.trim();
    if (el.tagName === "SELECT" || el.getAttribute("role") === "combobox") {
      const options = el.tagName === "SELECT"
        ? Array.from((el as HTMLSelectElement).options).map((o) => o.value)
        : ["masculino", "feminino", "Pollock", "McArdle", "Lohman", "Outro"];
      const match = options.find((o) => normalizeSpoken(o) === normalizeSpoken(value));
      if (!match) { setStatus(`${label}: fale uma das opções (${options.join(", ")}).`); return; }
      value = match;
    } else if (input.type === "date") {
      const date = parseVoiceDateValue(value);
      if (!date) { setStatus("Não entendi a data. Fale dia, mês e ano."); return; }
      value = date;
    } else if (el.tagName !== "TEXTAREA" && !/padrao|outro/i.test(normalizeSpoken(label))) {
      const decimal = spokenDecimal(value);
      if (decimal == null) { setStatus(`${label}: não entendi o número. Fale de novo, ou diga “próximo”.`); return; }
      value = decimal;
    }
    setAssessmentValue(el, value);
    const container = root();
    const fields = container ? assessmentFields(container) : [];
    const next = fields[fields.indexOf(el) + 1];
    if (next) {
      window.setTimeout(() => focusAssessmentField(next), 180);
      setStatus(`${label}: ${value}. Próximo campo: ${assessmentLabel(next)} — pode falar.`);
    } else {
      setStatus(`${label}: ${value}. Último campo — confira e diga “salvar”.`);
    }
  }

  function onFinal(raw: string) {
    const plain = normalizeSpoken(raw);
    if (pendingSave) {
      if (/^(confirma|confirmar|confirma salvar|pode salvar|sim)$/.test(plain)) {
        setPendingSave(false);
        const saveButton = root()?.querySelector<HTMLButtonElement>("[data-assessment-save]");
        if (saveButton && !saveButton.disabled) {
          saveButton.click();
          setStatus("Confirmado — salvando a avaliação.");
        } else setStatus("Não achei o botão Salvar avaliação nesta tela.");
      } else if (/^(cancela|cancelar|nao|volta)$/.test(plain)) {
        setPendingSave(false);
        setStatus("Salvamento cancelado. Continue falando campo a campo.");
      } else {
        setStatus("Para salvar, diga “confirma”. Para continuar preenchendo, diga “cancela”.");
      }
      return;
    }
    if (/^(pode )?(salvar|salva|gravar)$/.test(plain)) {
      setPendingSave(true);
      setStatus("Confira a avaliação na tela. Diga “confirma” para salvar, ou “cancela” para continuar.");
      return;
    }
    if (/^(proximo|proxima|seguinte|avanca|passa)( campo)?$/.test(plain)) { move(1); return; }
    if (/^(volta|voltar|anterior|campo anterior)$/.test(plain)) { move(-1); return; }
    const container = root(); if (!container) return;
    const fields = assessmentFields(container);
    if (/^(apague|apaga|limpa|limpar)( esse| este)?( campo)?$/.test(plain)) {
      const current = fields.find((f) => f === document.activeElement);
      if (current && current.tagName !== "SELECT") {
        setAssessmentValue(current, "");
        setStatus(`${assessmentLabel(current)} apagado — pode falar o valor.`);
      }
      return;
    }
    // Nome do campo + valor: "tricipital primeira medida cinco",
    // "peso sessenta e cinco virgula quarenta", "cintura oitenta".
    const spoken = plain.replace(/^(agora|preenche|preencher|coloca|colocar|campo)\s+/, "");
    const matches = fields
      .map((field) => {
        const label = normalizeSpoken(assessmentLabel(field))
          .replace(/\b(kg|cm|mm|anos)\b/g, " ").replace(/\s+/g, " ").trim();
        const variants = [label, label.replace(/ (dir|esq)$/, (m) => m === " dir" ? " direita" : " esquerda")];
        const variant = variants.find((v) => v && (spoken === v || spoken.startsWith(`${v} `)));
        return variant ? { field, consumed: variant.length } : null;
      })
      .filter((m): m is { field: AssessmentField; consumed: number } => !!m)
      .sort((a, b) => b.consumed - a.consumed);
    if (matches[0]) {
      const rest = spoken.slice(matches[0].consumed).trim();
      focusAssessmentField(matches[0].field);
      if (rest) fill(matches[0].field, rest);
      else setStatus(`Campo ${assessmentLabel(matches[0].field)} — pode falar o valor.`);
      return;
    }
    const current = fields.find((f) => f === document.activeElement);
    if (current) { fill(current, raw); return; }
    move(1);
  }

  return (
    <span ref={anchorRef} className="flex flex-wrap items-center gap-2">
      <VoiceAgentButton label="Preencher avaliação por voz" onFinal={onFinal}
        hint="Fale campo a campo. “Próximo” avança, “volta” retorna, “salvar” pede confirmação."
        heardClassName={variant === "dark" ? "text-xs text-zinc-400" : "text-xs text-muted-foreground"} />
      <span className={variant === "dark" ? "text-xs text-zinc-400" : "text-xs text-muted-foreground"}>{status}</span>
    </span>
  );
}

/** Antropometria extra + padrão anatômico + dobras cutâneas 1ª/2ª/3ª
 * medida com mediana, igual às telas do BodyMove. Usado no cadastro do
 * aluno (recepção) e no ALT Professor; quem salva é a tela de cada um. */
export function BodyMoveFields({ variant, extra, onExtra, measures, onMeasures }: {
  variant: Variant;
  extra: Record<string, string>;
  onExtra: (key: string, value: string) => void;
  measures: SkinfoldMeasures;
  onMeasures: (m: SkinfoldMeasures) => void;
}) {
  const c = cls(variant);
  const medianas = skinfoldMedians(measures);
  const setMeasure = (key: string, idx: number, value: string) => {
    const row = [...(measures[key] ?? ["", "", ""])];
    row[idx] = value;
    onMeasures({ ...measures, [key]: row });
  };
  const antropometria: [string, string][] = [
    ["ombro", "Ombro (cm)"],
    ["forearm_right", "Antebraço dir. (cm)"], ["forearm_left", "Antebraço esq. (cm)"],
    ["calf_right", "Panturrilha dir. (cm)"], ["calf_left", "Panturrilha esq. (cm)"],
  ];
  return (
    <div className="grid items-start gap-2 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.35fr)]">
      <div className={c.box}>
        <p className={c.title}>Antropometria — perimetria direita e esquerda</p>
        <p className={c.sub}>Ombro, antebraço e panturrilha dos dois lados (o resto fica nos campos acima).</p>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          {antropometria.map(([key, label]) => (
            <label key={key} className={c.label}>{label}
              <input inputMode="decimal" value={extra[key] ?? ""} onChange={(e) => onExtra(key, e.target.value)} className={c.input} />
            </label>
          ))}
          <label className={c.label}>Padrão de pontos anatômicos
            <select value={extra.padrao ?? "Pollock"} onChange={(e) => onExtra("padrao", e.target.value)} className={c.input}>
              {["Pollock", "McArdle", "Lohman", "Outro"].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          {(extra.padrao ?? "Pollock") === "Outro" && (
            <label className={c.label}>Outro padrão (qual?)
              <input value={extra.padrao_outro ?? ""} onChange={(e) => onExtra("padrao_outro", e.target.value)} className={c.input} />
            </label>
          )}
        </div>
      </div>

      <div className={c.box}>
        <p className={c.title}>Dobras cutâneas (mm) — 1ª, 2ª e 3ª medida</p>
        <p className={c.sub}>Preencha pelo menos duas medidas de cada dobra: vale a mediana, e o Pollock 7 usa as medianas.</p>
        <div className="mt-1.5 space-y-1">
          <div className="grid grid-cols-[1fr_repeat(4,minmax(0,0.72fr))] items-center gap-1.5 text-[11px] font-bold">
            <span>Dobra</span><span>1ª medida</span><span>2ª medida</span><span>3ª medida</span><span>Mediana</span>
          </div>
          {BODYMOVE_SKINFOLDS.map(([key, label]) => (
            <div key={key} className="grid grid-cols-[1fr_repeat(4,minmax(0,0.72fr))] items-center gap-1.5">
              <span className="text-sm">{label}</span>
              {[0, 1, 2].map((idx) => (
                <input key={idx} inputMode="decimal" aria-label={`${label} ${idx + 1}ª medida`}
                  value={String(measures[key]?.[idx] ?? "")}
                  onChange={(e) => setMeasure(key, idx, e.target.value)} className={c.input + " mt-0 px-2 py-1 text-right"} />
              ))}
              <strong className={`text-right ${c.strong}`}>{fmt(medianas[key])}</strong>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Composição corporal igual à tela do BodyMove: resultados + gráfico de
 * barras Atual / P. Mín / P. Máx / Gordo / Magro. */
export function BodyCompositionPanel({ variant, peso, percentual, sexo }: {
  variant: Variant; peso: number | null | undefined; percentual: number | null | undefined; sexo: PollockSex;
}) {
  const comp = bodyComposition(peso, percentual, sexo);
  if (!comp) return null;
  const c = cls(variant);
  const par = bodyFatParameter(comp.gorduraAtual, sexo);
  const barras: [string, number, string][] = [
    ["Peso atual", comp.pesoAtual, "bg-sky-500"], ["Peso ideal mín.", comp.pesoIdealMin, "bg-red-500"],
    ["Peso ideal máx.", comp.pesoIdealMax, "bg-slate-400"], ["Peso gordo", comp.pesoGordo, "bg-amber-500"],
    ["Peso magro", comp.pesoMagro, "bg-emerald-500"],
  ];
  const max = Math.max(...barras.map(([, v]) => v), 1);
  const destaques: [string, string, string][] = [
    [`${fmt(comp.gorduraAtual)}%`, "Gordura corporal", "parte do peso que é gordura"],
    [`${fmt(comp.pesoGordo)} kg`, "Peso gordo", "só a gordura do corpo"],
    [`${fmt(comp.pesoMagro)} kg`, "Peso magro (massa magra)", "músculos + ossos + vísceras — tudo que não é gordura"],
  ];
  const linhas: [string, string][] = [
    ["Gordura ideal", `${fmt(comp.idealMin)}% a ${fmt(comp.idealMax)}%`],
    ["Peso atual", `${fmt(comp.pesoAtual)} kg`],
    ["Peso ideal", `${fmt(comp.pesoIdealMin)} a ${fmt(comp.pesoIdealMax)} kg`],
    ["Corpo atlético", `${par.atletico.min}% a ${par.atletico.max}% de gordura`],
  ];
  return (
    <div className={c.box}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={c.title}>Composição corporal — Pollock 7 dobras</p>
        <span className="rounded-full bg-emerald-600 px-3 py-1 text-sm font-black text-white">Resultado: {comp.resultado}</span>
      </div>
      <p className="mt-1 text-sm">
        Onde está: <strong className={c.strong}>{par.atual.label} ({fmt(comp.gorduraAtual)}% de gordura)</strong>.
        Onde deveria estar (corpo atlético): <strong>{par.atletico.min}% a {par.atletico.max}%</strong>
        {par.dentroDoAtletico ? " — já está nessa faixa." : par.faltam > 0 ? ` — faltam ${fmt(par.faltam)} pontos.` : "."}
      </p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        {destaques.map(([value, label, hint]) => (
          <div key={label} className={c.cell}>
            <p className={`text-2xl font-black sm:text-3xl ${c.strong}`}>{value}</p>
            <p className="text-xs font-bold sm:text-sm">{label}</p>
            <p className={c.sub}>{hint}</p>
          </div>
        ))}
      </div>
      <div className="mt-2 grid items-end gap-3 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm lg:grid-cols-1">
          {linhas.map(([label, value]) => (
            <li key={label} className="flex justify-between gap-2"><span>{label}:</span><strong className={c.strong}>{value}</strong></li>
          ))}
        </ul>
        <div>
          <p className="text-center text-sm font-bold">Gráfico do peso (kg)</p>
          <div className="mt-1 flex h-32 items-end gap-2">
            {barras.map(([label, value, color]) => (
              <div key={label} className="flex flex-1 flex-col items-center justify-end gap-1">
                <span className="text-base font-black sm:text-lg">{fmt(value)}</span>
                <div className={`w-full rounded-t ${color}`} style={{ height: `${Math.max(6, (value / max) * 82)}px` }} />
                <span className="text-center text-[11px] font-bold leading-tight sm:text-xs">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

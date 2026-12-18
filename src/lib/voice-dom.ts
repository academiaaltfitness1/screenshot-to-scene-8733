// "Entra no botão mensagens": acha o botão visível pelo nome falado e
// clica nele na hora, mostrando na tela o que aconteceu.

function normalize(text: string): string {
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
  return style.visibility !== "hidden" && style.display !== "none";
}

/** Clica no botão/link/aba visível cujo texto combina com o nome falado.
 *  Devolve o texto do botão clicado, ou null se não achou. */
export function clickVoiceButton(spokenLabel: string): string | null {
  const wanted = normalize(spokenLabel);
  if (!wanted) return null;
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"], [role="menuitem"]'),
  ).filter((el) => {
    if (!isVisible(el)) return false;
    if ((el as HTMLButtonElement).disabled) return false;
    const text = normalize(el.innerText || el.getAttribute("aria-label") || "");
    // Nunca clica nos próprios controles do agente de voz.
    if (["falar", "parar", "parar de ouvir", "fechar agente de voz", "voz"].includes(text)) return false;
    return text.length > 0;
  });

  const scored = candidates
    .map((el) => {
      const text = normalize(el.innerText || el.getAttribute("aria-label") || "");
      let score = 0;
      if (text === wanted) score = 100;
      else if (text.startsWith(wanted)) score = 80;
      else if (wanted.startsWith(text) && text.length >= 3) score = 70;
      else if (text.includes(wanted)) score = 60;
      else if (wanted.split(" ").every((word) => text.includes(word))) score = 40;
      return { el, text, score };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.text.length - b.text.length);

  const best = scored[0];
  if (!best) return null;
  best.el.scrollIntoView({ block: "center", behavior: "smooth" });
  best.el.focus?.();
  best.el.click();
  return (best.el.innerText || best.el.getAttribute("aria-label") || spokenLabel).trim();
}

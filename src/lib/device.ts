// Tipo de aparelho: celular nunca é a recepção.
//
// A detecção antiga dependia só de o Agente Local responder em
// 127.0.0.1:3001. No celular isso nunca responde, mas qualquer caminho
// que escapasse dessa checagem (versão antiga em cache, botão novo,
// marcação manual salva) fazia o celular abrir a tela do aluno com a
// webcam e pedir o agente local. Agora o tipo de aparelho manda:
// celular/tablet pequeno é sempre aparelho remoto do administrador —
// liberar catraca e mensagem vão para a recepção, sem tela de câmera,
// sem agente local e sem ser o alto-falante da academia.
export function isPhoneLike(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPod|Windows Phone/i.test(ua)) return true;
  const coarse =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const touch = (navigator.maxTouchPoints ?? 0) > 0;
  const smallScreen = Math.min(window.screen?.width ?? 9999, window.screen?.height ?? 9999) < 820;
  return coarse && touch && smallScreen;
}

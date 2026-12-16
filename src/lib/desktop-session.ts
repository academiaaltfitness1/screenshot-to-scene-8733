// Liberação guardada na aba: sobrevive a recarregar/expandir a tela,
// mas some ao fechar a aba ou sair do sistema.
const KEY = "alt-desktop-unlocked";

export function unlockDesktopSession() {
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
    /* sem storage, segue só em memória */
  }
  desktopUnlocked = true;
}

export function lockDesktopSession() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  desktopUnlocked = false;
}

let desktopUnlocked = false;

export function isDesktopSessionUnlocked() {
  if (desktopUnlocked) return true;
  try {
    desktopUnlocked = sessionStorage.getItem(KEY) === "1";
  } catch {
    desktopUnlocked = false;
  }
  return desktopUnlocked;
}

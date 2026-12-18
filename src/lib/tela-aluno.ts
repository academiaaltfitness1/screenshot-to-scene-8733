import { isPhoneLike } from "@/lib/device";

// Janela unica da tela do aluno (monitor 2).
// Antes, cada clique em LIBERAR CATRACA chamava window.open com a mesma URL:
// o Chrome recarregava a janela do aluno a cada clique (camera, modelos
// faciais e leitura de QR recomecavam) e, com cliques repetidos ou a janela
// aberta por outro caminho, acumulavam janelas duplicadas pesando no PC.
// Agora: guarda a referencia, reaproveita a janela existente sem recarregar
// e so abre uma nova se nao houver nenhuma viva.
let cachedFeatures: string | null = null;
let screenDetailsPromise: Promise<string> | null = null;

function fetchFeatures(): Promise<string> {
  if (cachedFeatures) return Promise.resolve(cachedFeatures);
  if (!screenDetailsPromise) {
    screenDetailsPromise = (async () => {
      try {
        const d = await (window as any).getScreenDetails?.();
        const ext = d?.screens?.find((x: any) => !x.isPrimary) || d?.screens?.[1];
        cachedFeatures = ext
          ? `popup=yes,left=${ext.availLeft},top=${ext.availTop},width=${ext.availWidth},height=${ext.availHeight}`
          : "popup=yes";
      } catch {
        cachedFeatures = "popup=yes";
      }
      return cachedFeatures;
    })();
  }
  return screenDetailsPromise;
}

// Chamar ao montar a tela administrativa: deixa as coordenadas do monitor 2
// prontas para o clique abrir a janela de forma sincrona (sem perder o
// clique do usuario esperando o getScreenDetails).
export function prefetchStudentScreen() {
  if (isPhoneLike()) return;
  void fetchFeatures();
}

function storedWindow(): Window | null {
  const w = (window as any).__altTelaAluno as Window | undefined;
  return w && !w.closed ? w : null;
}

function studentUrl(): string {
  return window.location.origin + "/catraca?tela=aluno";
}

function lockFresh(): boolean {
  try {
    const lock = JSON.parse(localStorage.getItem("alt-tela-aluno-lock") ?? "null") as { at?: number } | null;
    return !!lock?.at && Date.now() - lock.at < 15000;
  } catch { return false; }
}

// Se a janela aberta nao virar a tela do aluno em alguns segundos (presa em
// branco ou em pagina de erro do Chrome, que e inacessivel), navega ela de
// novo para o endereco certo. Navegar uma janela ja aberta nao precisa de
// novo clique e nao abre duplicada.
function scheduleRecovery(w: Window) {
  window.setTimeout(() => {
    try {
      if (w.closed) return;
      let href = "";
      try { href = w.location.href; } catch { href = ""; }
      if (href.includes("tela=aluno") && lockFresh()) return;
      if (!href.includes("tela=aluno")) {
        try { w.location.replace(studentUrl()); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }, 4000);
}

export function openStudentScreen(): Window | null {
  // No celular a tela do aluno (webcam/facial) nunca abre: liberar pelo
  // celular é pedido para a recepção, sem câmera apontada para o dono.
  if (isPhoneLike()) return null;
  const existing = storedWindow();
  if (existing) {
    // Ja esta aberta: confere se ela esta mesmo na tela do aluno. Janela
    // quebrada (branco/erro) era so focada e nunca carregava: agora ela e
    // navegada de volta para o endereco certo, sem abrir outra.
    let href = "";
    try { href = existing.location.href; } catch { href = ""; }
    if (href.includes("tela=aluno")) {
      // Ja esta aberta e certa: nao focar. Focar a cada clique trocava de
      // janela, repintava as duas telas e travava a recepcao por instantes.
      return existing;
    }
    try {
      existing.location.replace(studentUrl());
      existing.focus();
      scheduleRecovery(existing);
      return existing;
    } catch {
      try { existing.close(); } catch { /* ignore */ }
      (window as any).__altTelaAluno = undefined;
    }
  }
  // Sem referencia (ex.: tela administrativa recarregada): se a tela do aluno
  // esta viva (sinal de vida recente), pega a janela pelo nome sem navegar,
  // para nao recarregar camera/QR. Se ela estiver em branco, navega.
  let w: Window | null = null;
  if (lockFresh()) {
    try { w = window.open("", "alt-tela-aluno", cachedFeatures ?? "popup=yes"); } catch { w = null; }
    if (w) {
      let href = "";
      try { href = w.location.href; } catch { href = ""; }
      if (!href.includes("tela=aluno")) {
        try { w.location.replace(studentUrl()); } catch { /* ignore */ }
      }
    }
  }
  if (!w) {
    // Nenhuma tela viva: limpa resto de trava antiga e abre direto na URL,
    // com nome fixo (reaproveita e navega uma janela presa com esse nome).
    try { localStorage.removeItem("alt-tela-aluno-lock"); } catch { /* ignore */ }
    try { w = window.open(studentUrl(), "alt-tela-aluno", cachedFeatures ?? "popup=yes"); } catch { w = null; }
  }
  if (!w) return null;
  (window as any).__altTelaAluno = w;
  try { w.sessionStorage.setItem("alt-monitor-aluno", "1"); } catch { /* ignore */ }
  scheduleRecovery(w);
  // Posiciona no monitor 2 assim que as coordenadas estiverem prontas.
  void fetchFeatures().then((feat) => {
    const left = feat.match(/left=(-?\d+)/)?.[1];
    const top = feat.match(/top=(-?\d+)/)?.[1];
    const width = feat.match(/width=(\d+)/)?.[1];
    const height = feat.match(/height=(\d+)/)?.[1];
    try {
      if (left && top) w?.moveTo(parseInt(left), parseInt(top));
      if (width && height) w?.resizeTo(parseInt(width), parseInt(height));
    } catch { /* ignore */ }
  });
  try { w.focus(); } catch { /* ignore */ }
  return w;
}

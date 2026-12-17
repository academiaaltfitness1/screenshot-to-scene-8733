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
  void fetchFeatures();
}

function storedWindow(): Window | null {
  const w = (window as any).__altTelaAluno as Window | undefined;
  return w && !w.closed ? w : null;
}

export function openStudentScreen(): Window | null {
  const existing = storedWindow();
  if (existing) {
    // Ja esta aberta: so traz para frente, sem recarregar nada.
    try { existing.focus(); } catch { /* ignore */ }
    return existing;
  }
  // Procura uma janela com o mesmo nome aberta por outro clique/caminho,
  // sem navegar/recarregar se ela ja estiver na tela do aluno.
  let w: Window | null = null;
  try { w = window.open("", "alt-tela-aluno", cachedFeatures ?? "popup=yes"); } catch { w = null; }
  if (!w) return null;
  (window as any).__altTelaAluno = w;
  let alreadyStudent = false;
  try {
    alreadyStudent = w.location.pathname === "/catraca" && w.location.search.includes("tela=aluno");
  } catch { /* janela ainda carregando: trata como nova */ }
  if (!alreadyStudent) {
    try { w.sessionStorage.setItem("alt-monitor-aluno", "1"); } catch { /* ignore */ }
    try { w.location.href = "/catraca?tela=aluno"; } catch { /* ignore */ }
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
    window.setTimeout(() => {
      try { void w?.document?.documentElement?.requestFullscreen?.().catch(() => {}); } catch { /* a propria tela tenta ao abrir/no primeiro toque */ }
    }, 900);
  }
  try { w.focus(); } catch { /* ignore */ }
  return w;
}

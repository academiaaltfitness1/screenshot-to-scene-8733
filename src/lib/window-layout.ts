// Janela de modulo grande, mas nao tela toda (pedido do Ademar em
// 2026-12-21, referencia do layout que ele ja conhece): no computador ela
// abre centralizada com margem em volta e o fundo do sistema visivel
// atras, para identificar onde esta; no celular continua tela cheia,
// sem margem, para nao perder espaco.
export const MODULE_WINDOW_BACKDROP_CLASS =
  "fixed inset-0 z-40 flex bg-black/45 p-0 backdrop-blur-[1px] print:static print:bg-transparent print:p-0 sm:p-[4vh_3.5vw]";

export const MODULE_WINDOW_OVERLAY_CLASS =
  "mx-auto h-full w-full max-w-[1600px] rounded-none sm:rounded-xl";

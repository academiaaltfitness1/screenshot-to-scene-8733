// Chave Pix da academia já salva como padrão (pedido do Ademar em
// 2026-12-19): as mensagens de mensalidade, a aba Pagamentos e o QR Pix
// saem com ela sem ele precisar colar. Continua editável em
// Utilitários → Sistema → Financeiro: o que estiver salvo lá manda;
// este padrão só vale enquanto o campo estiver vazio no banco.
export const DEFAULT_PIX_KEY = "11982472587";

export function resolvePixKey(saved?: string | null): string {
  const trimmed = (saved ?? "").trim();
  return trimmed || DEFAULT_PIX_KEY;
}

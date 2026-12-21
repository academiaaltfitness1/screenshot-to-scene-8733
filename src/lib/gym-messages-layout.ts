export type GrupoMensagem = "abertura" | "fechamento" | "informativos";

export const GRUPOS_MENSAGENS: { id: GrupoMensagem; titulo: string; descricao: string }[] = [
  { id: "abertura", titulo: "Abertura", descricao: "Bom dia e início do expediente" },
  { id: "fechamento", titulo: "Fechamento", descricao: "Aviso de fechar, repetições e encerramento" },
  { id: "informativos", titulo: "Informativos", descricao: "Avisos para a academia e anúncio automático" },
];

/** Só organiza a exibição: não altera ordem, textos nem configurações salvas. */
export function grupoDaMensagem(preset: { id: string; title?: string }): GrupoMensagem {
  const id = preset.id.toLowerCase();
  const titulo = (preset.title ?? "").toLowerCase();
  if (id.startsWith("bom-dia") || titulo.startsWith("bom dia")) return "abertura";
  if (
    id.startsWith("fechamento") ||
    id.startsWith("encerramento") ||
    titulo.includes("fechamento") ||
    titulo.includes("encerramento")
  ) return "fechamento";
  return "informativos";
}

export function agruparMensagens<T extends { id: string; title?: string }>(presets: T[]) {
  return GRUPOS_MENSAGENS.map((grupo) => ({
    ...grupo,
    presets: presets.filter((preset) => grupoDaMensagem(preset) === grupo.id),
  })).filter((grupo) => grupo.presets.length > 0);
}

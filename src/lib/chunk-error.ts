// Depois de publicar, um aplicativo instalado pode tentar abrir um pedaço
// (chunk) da versão anterior que não existe mais. Isso não é erro do aluno
// nem conflito de sessão: recarrega uma vez e pega a versão nova.
export function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /chunkloaderror|loading chunk|failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|mime type.*text\/html|unexpected token '<'/i.test(message);
}

// Consultas que seguram a abertura de um aplicativo (lista da equipe no
// login, perfil do professor) precisam de prazo e de erro visível.
// Sem isso, numa rede lenta a consulta nunca volta, o erro é ignorado e
// a tela fica em "Carregando…" para sempre — foi o que aconteceu na
// abertura do ALT principal no celular em 25/12/2026. Com prazo, a tela
// mostra o erro em linguagem simples e o botão Tentar novamente.
export const OPENING_QUERY_TIMEOUT_MS = 12000;

type QueryResult<T> = { data: T; error: { message?: string } | null };

export async function queryWithTimeout<T>(
  run: (signal: AbortSignal) => PromiseLike<QueryResult<T>>,
  timeoutMs: number = OPENING_QUERY_TIMEOUT_MS,
): Promise<T> {
  const { data, error } = await run(AbortSignal.timeout(timeoutMs));
  if (error) throw new Error(error.message || "A consulta não respondeu.");
  return data;
}

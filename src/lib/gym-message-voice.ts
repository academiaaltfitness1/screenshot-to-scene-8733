/**
 * Como uma mensagem pronta deve falar.
 *
 * Texto igual ao padrão usa a gravação da voz 1, sem depender de rede.
 * Texto editado fala SOMENTE o texto editado, gerado na voz 1 e guardado
 * em cache. NUNCA cai para a gravação antiga: foi o Natal editado tirando
 * o dia 21 que disparou falando "21" porque a geração falhou e a reserva
 * tocou a gravação padrão. Se gerar falhar, quem chama avisa na tela e
 * tenta de novo depois — anúncio com data removida, nunca.
 */
export type PresetVoicePlan = "recorded" | "generated";

export function presetVoicePlan(
  text: string,
  defaultText: string | undefined,
  hasRecorded: boolean,
): PresetVoicePlan {
  if (hasRecorded && defaultText !== undefined && text === defaultText) return "recorded";
  return "generated";
}

/**
 * Ordem de tentativa do anúncio automático: a escolhida primeiro e as
 * outras depois, para uma falha de geração não travar a fila inteira.
 * A última falada vai para o fim, mantendo o "nunca a mesma em seguida"
 * enquanto houver outra que consiga falar.
 */
export function autoCandidateOrder<T extends { id: string }>(
  presets: T[],
  firstId: string | undefined,
  lastSpokenId: string | undefined,
): T[] {
  const first = presets.filter((p) => p.id === firstId);
  const rest = presets.filter((p) => p.id !== firstId);
  const ordered = [...first, ...rest];
  if (ordered.length > 1 && ordered[0]?.id === lastSpokenId) {
    ordered.push(ordered.shift()!);
  }
  return ordered;
}

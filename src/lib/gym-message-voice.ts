/**
 * Como uma mensagem pronta deve falar.
 *
 * Texto igual ao padrão usa a gravação da voz 1, sem depender de rede.
 * Texto editado tenta gerar a frase nova; se a geração falhar, cai para
 * a gravação daquela pronta em vez de ficar mudo e consumir o horário
 * (foi o Natal editado tirando o dia 21: a geração falhou, o aviso de
 * erro apareceu e nenhuma mensagem disparou). Mensagem nova, sem
 * gravação, só tem a geração — quem chama tenta a próxima da fila.
 */
export type PresetVoicePlan = "recorded" | "generated-then-recorded" | "generated";

export function presetVoicePlan(
  text: string,
  defaultText: string | undefined,
  hasRecorded: boolean,
): PresetVoicePlan {
  if (hasRecorded && defaultText !== undefined && text === defaultText) return "recorded";
  if (hasRecorded) return "generated-then-recorded";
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

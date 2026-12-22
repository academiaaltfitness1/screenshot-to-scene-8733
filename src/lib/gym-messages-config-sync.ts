// Configuração das Mensagens compartilhada entre todas as contas da
// equipe (administrador e professores), sem migração: registro interno
// em announcements, escondido da tela Promoções pelo marcador [[ALT_...]].
// Assim, quem entrar no programa da recepção — com a senha que for —
// já encontra a programação pronta valendo, sem abrir o painel e sem
// depender do que ficou guardado naquele navegador.
export const GYM_MESSAGES_CONFIG_TITLE = "ALT · configuração interna das mensagens";
const MARKER = "[[ALT_GYM_MESSAGES_CONFIG]]";

export interface SharedGymMessagesConfig<TConfig> {
  configAt: number;
  config: TConfig;
}

export function gymMessagesConfigBody<TConfig>(config: TConfig, configAt: number): string {
  return `[[ALT_MSG:admin]] ${MARKER} ${JSON.stringify({ configAt, config })}`;
}

export function parseGymMessagesConfig<TConfig>(
  body: string | null | undefined,
): SharedGymMessagesConfig<TConfig> | null {
  if (!body) return null;
  const at = body.indexOf(MARKER);
  if (at < 0) return null;
  try {
    const parsed = JSON.parse(body.slice(at + MARKER.length).trim()) as {
      configAt?: unknown;
      config?: { presets?: unknown };
    };
    if (!parsed.config || !Array.isArray(parsed.config.presets)) return null;
    const configAt = Number(parsed.configAt) || 0;
    return { configAt, config: parsed.config as TConfig };
  } catch {
    return null;
  }
}

/** Registro mais novo entre os compartilhados (o banco devolve do mais
 *  recente para o mais antigo, mas a data da configuração é quem manda). */
export function latestGymMessagesConfig<TConfig>(
  bodies: Array<string | null | undefined>,
): SharedGymMessagesConfig<TConfig> | null {
  let latest: SharedGymMessagesConfig<TConfig> | null = null;
  for (const body of bodies) {
    const parsed = parseGymMessagesConfig<TConfig>(body);
    if (parsed && (!latest || parsed.configAt > latest.configAt)) latest = parsed;
  }
  return latest;
}

/** Aplica a compartilhada somente quando ela é uma revisão manual mais
 *  nova que a deste aparelho. Aparelho que já tinha configuração guardada
 *  mas ainda não tinha revisão registrada (configAt 0, de antes desta
 *  trava) NUNCA é sobrescrito por registro compartilhado: aquela
 *  configuração local pode ser justamente a que Ademar acabou de ajustar
 *  manualmente, e um registro velho/semeado de outro aparelho não pode
 *  desfazer o ajuste dele. Só aparelho realmente novo, sem nenhuma
 *  configuração guardada, entra com a compartilhada já valendo. */
export function shouldApplySharedConfig(
  sharedAt: number,
  localAt: number,
  hasLocalConfig = true,
): boolean {
  if (!(sharedAt > 0)) return false;
  if (localAt === 0) return !hasLocalConfig;
  return sharedAt > localAt;
}

/** Revisão de uma alteração manual: sempre maior que a revisão local e
 *  que qualquer revisão já vista (banco ou tempo real), mesmo se o
 *  relógio deste aparelho estiver atrasado. Aparelho velho, com revisão
 *  menor, nunca sobrescreve a mais nova. */
export function nextGymMessagesConfigRevision(
  now: number,
  localAt: number,
  highestSeenAt: number,
): number {
  return Math.max(now, localAt + 1, highestSeenAt + 1);
}

/** Só alteração manual do administrador cria revisão nova e publica.
 *  Abrir o programa, aplicar configuração recebida, digitar mensagem
 *  avulsa ou qualquer rotina automática nunca publica nada. */
export function shouldPublishGymMessagesConfig(isAdmin: boolean, manualEdit: boolean): boolean {
  return isAdmin && manualEdit;
}

/** Sem registro no banco, só republica — com a MESMA revisão, sem
 *  carimbar hora nova — configuração que já nasceu de alteração manual
 *  conhecida (configAt > 0). Configuração sem revisão conhecida, padrão
 *  de fábrica ou de aparelho recém-aberto nunca é semeada: era assim que
 *  um aparelho com configuração velha virava "a mais nova" e desfazia a
 *  programação da recepção. */
export function canRepublishKnownManualConfig(isAdmin: boolean, configAt: number): boolean {
  return isAdmin && configAt > 0;
}

/** Quem responde pedido de configuração: só administrador com revisão
 *  manual conhecida. Professor e aparelho sem revisão não respondem com
 *  configuração velha/padrão para os outros aplicarem. */
export function canAnswerGymMessagesConfigRequest(isAdmin: boolean, configAt: number): boolean {
  return isAdmin && configAt > 0;
}

/** Só o administrador altera a programação; professor usa o sistema já
 *  programado (dispara, ouve antes, fala agora, para a voz), sem mudar
 *  horários, textos, volume nem liga/desliga. */
export function canEditGymMessagesConfig(isAdmin: boolean): boolean {
  return isAdmin;
}

/** O motor de anúncios só pode disparar depois que a configuração
 *  guardada neste aparelho carregou E a compartilhada foi conferida.
 *  Antes, o primeiro tick ao abrir rodava com os padrões de fábrica
 *  (estado inicial da tela): o Natal padrão, com o dia 21, repetia
 *  sozinho e tocava a gravação antiga mesmo com o texto editado para
 *  22 e 23 já guardado e aparecendo certo na tela. */
export function canRunGymAnnouncements(
  configLoaded: boolean,
  sharedConfigChecked: boolean,
): boolean {
  return configLoaded && sharedConfigChecked;
}

/** Uma pronta por id: se a configuração guardada/compartilhada trouxer
 *  o mesmo id duas vezes (ex.: Natal editado e Natal padrão), vale a
 *  primeira e a duplicada nunca fala por cima. */
export function dedupePresetsById<T extends { id: string }>(presets: T[]): T[] {
  const seen = new Set<string>();
  return presets.filter((preset) => {
    if (seen.has(preset.id)) return false;
    seen.add(preset.id);
    return true;
  });
}

/** Só prontas bem-formadas entram: registro guardado/compartilhado com
 *  item quebrado (nulo, sem id/texto) derrubava a abertura das
 *  Mensagens ao montar a configuração. Item quebrado é ignorado e o
 *  resto da programação continua valendo. */
export function validPresets<T extends { id: string; text: string }>(presets: unknown): T[] {
  if (!Array.isArray(presets)) return [];
  return presets.filter((preset): preset is T => {
    if (!preset || typeof preset !== "object") return false;
    const item = preset as Partial<T>;
    return typeof item.id === "string" && item.id.length > 0 && typeof item.text === "string";
  });
}

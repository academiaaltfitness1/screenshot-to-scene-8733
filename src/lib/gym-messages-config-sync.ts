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

/** Aplica a compartilhada quando ela é mais nova que a deste aparelho, ou
 *  quando este aparelho nunca guardou configuração própria (configAt 0):
 *  conta de professor recém-criada entra já com a programação valendo. */
export function shouldApplySharedConfig(sharedAt: number, localAt: number): boolean {
  return sharedAt > localAt || (localAt === 0 && sharedAt > 0);
}

/** Só o administrador altera a programação; professor usa o sistema já
 *  programado (dispara, ouve antes, fala agora, para a voz), sem mudar
 *  horários, textos, volume nem liga/desliga. */
export function canEditGymMessagesConfig(isAdmin: boolean): boolean {
  return isAdmin;
}

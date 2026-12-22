/**
 * Trava do alto-falante da academia entre janelas do mesmo computador.
 *
 * O programa baixado e uma aba do site publicado podem ficar abertos ao
 * mesmo tempo na recepção. Antes, a primeira janela pegava a trava e
 * renovava a cada 5 segundos mesmo escondida atrás da outra: a janela
 * que Ademar estava usando (música tocando) nunca virava alto-falante e
 * nenhuma mensagem automática falava, sem aviso nenhum.
 *
 * Agora a trava guarda se a dona está visível. Janela visível assume de
 * janela escondida (ou de trava antiga, sem essa marca); entre duas
 * visíveis, a primeira continua dona para nunca falar duplicado.
 */
export type SpeakerLock = {
  id?: string;
  at?: number;
  visible?: boolean;
};

export const SPEAKER_LOCK_TTL_MS = 15_000;

export function canClaimSpeakerLock(
  lock: SpeakerLock | null,
  myId: string,
  now: number,
  myVisible: boolean,
): boolean {
  if (!lock?.id || lock.id === myId) return true;
  if (now - (lock.at ?? 0) >= SPEAKER_LOCK_TTL_MS) return true;
  // Dona escondida atrás (ou trava de versão antiga, sem a marca):
  // a janela que está na frente assume o alto-falante.
  if (myVisible && lock.visible !== true) return true;
  return false;
}

// Promoções e comunicados do ALT Aluno x registros internos da equipe.
//
// A tabela "announcements" também guarda, sem migração de banco, registros
// internos com marcador técnico no corpo:
// - playlist da academia: [[ALT_MSG:admin]] [[ALT_PLAYLIST]] {...}
// - check-in validado: [[ALT_MSG:admin]] [[ALT_CHECKIN:...]] ...
// - link de validação: [[ALT_MSG:admin]] [[ALT_CHECKIN_LINK:...]] https://...
// - mensagens direcionadas: [[ALT_MSG:aluno:...]], [[ALT_MSG:turma:...]],
//   [[ALT_MSG:professor:...]] (ausência de 7 dias, novo treino, resposta
//   do professor etc.)
// Nada disso é promoção/comunicado geral do aluno e nada disso pode
// aparecer cru na tela Promoções. Filtrar aqui só esconde da tela:
// nenhum registro é apagado, playlist/check-in/mensagem continuam
// funcionando nos lugares deles.
//
// Promoção/comunicado de verdade, publicado pelo administrador na tela
// Promoções, não tem marcador nenhum no corpo.

const INTERNAL_MARKER_RE = /\[\[ALT_[A-Z_]+/;

// Títulos dos registros internos antigos, para o caso de algum ter sido
// gravado sem o marcador no corpo.
const INTERNAL_TITLES = ["Playlist da academia", "Modelos de treino da academia"];
const INTERNAL_TITLE_PREFIXES = ["Check-in ", "Link de validação "];

/** É promoção/comunicado geral do aluno (o que a tela Promoções mostra)? */
export function isStudentAnnouncement(
  title: string | null | undefined,
  body: string | null | undefined,
): boolean {
  if (INTERNAL_MARKER_RE.test(body ?? "")) return false;
  const cleanTitle = (title ?? "").trim();
  if (INTERNAL_TITLES.includes(cleanTitle)) return false;
  if (INTERNAL_TITLE_PREFIXES.some((prefix) => cleanTitle.startsWith(prefix))) return false;
  return true;
}

/** Corpo sem nenhum marcador técnico, para nunca exibir marcador na tela. */
export function cleanAnnouncementBody(body: string | null | undefined): string {
  return (body ?? "").replace(/\[\[ALT_[^\]]+\]\]\s*/g, "").trim();
}

import { checkAccess } from "./access";
import { altMessageBody, parseAltMessage } from "./professor";

// Ausência automática ALT FITNESS -> ALT Aluno.
//
// O próprio sistema identifica aluno regular sem frequência há 7 dias e
// grava uma mensagem direcionada nos avisos do aplicativo dele. O marcador
// ALT_AUSENCIA identifica o disparo automático (e some da exibição), para
// não repetir todo dia: só dispara de novo depois que o aluno voltar a
// treinar e ficar outra semana sem vir.

export interface AbsenceStudent {
  id: string;
  name: string;
  status: string | null;
  valid_until: string | null;
  overdue_since: string | null;
  created_at: string | null;
}

export interface AbsenceAttendance {
  student_id: string | null;
  occurred_at: string;
}

export interface AbsenceAnnouncement {
  body: string | null;
  created_at: string;
}

export interface AbsenceRecipient {
  student: AbsenceStudent;
  lastSeenAt: string | null;
  daysAbsent: number;
}

const DAY_MS = 86400000;

export function selectAbsenceRecipients(
  students: AbsenceStudent[],
  attendance: AbsenceAttendance[],
  existing: AbsenceAnnouncement[],
  now: Date,
  today: string,
  toleranceDays = 0,
): AbsenceRecipient[] {
  const lastSeen = new Map<string, string>();
  for (const row of attendance) {
    if (!row.student_id) continue;
    const current = lastSeen.get(row.student_id);
    if (!current || row.occurred_at > current) lastSeen.set(row.student_id, row.occurred_at);
  }

  const lastAbsenceMessage = new Map<string, string>();
  for (const row of existing) {
    if (!row.body?.includes("[[ALT_AUSENCIA:")) continue;
    const { target } = parseAltMessage(row.body);
    if (target.kind !== "aluno") continue;
    const current = lastAbsenceMessage.get(target.studentId);
    if (!current || row.created_at > current) lastAbsenceMessage.set(target.studentId, row.created_at);
  }

  const recipients: AbsenceRecipient[] = [];
  for (const student of students) {
    // Só aluno regular: irregular já cai na tela de pagamento do aplicativo.
    const access = checkAccess(
      { status: student.status ?? "", valid_until: student.valid_until, overdue_since: student.overdue_since },
      today,
      toleranceDays,
    );
    if (!access.allowed) continue;

    const seenAt = lastSeen.get(student.id) ?? null;
    const reference = seenAt ?? student.created_at;
    if (!reference) continue;
    const daysAbsent = Math.floor((now.getTime() - new Date(reference).getTime()) / DAY_MS);
    if (daysAbsent < 7) continue;

    const alreadySentAt = lastAbsenceMessage.get(student.id);
    // Uma mensagem por período de ausência. Se ele voltou depois do disparo
    // anterior e sumiu de novo, a última frequência é mais nova que a
    // mensagem e um novo disparo é devido.
    if (alreadySentAt && (!seenAt || alreadySentAt > seenAt)) continue;

    recipients.push({ student, lastSeenAt: seenAt, daysAbsent });
  }
  return recipients;
}

export function absenceAnnouncement(recipient: AbsenceRecipient, createdBy: string) {
  const firstName = recipient.student.name.trim().split(/\s+/)[0] || "aluno";
  const episode = recipient.lastSeenAt?.slice(0, 10) ?? "sem-frequencia";
  return {
    title: "Sentimos sua falta 💪",
    body: altMessageBody(
      { kind: "aluno", studentId: recipient.student.id },
      `[[ALT_AUSENCIA:${episode}]] Olá, ${firstName}! Você está sumido: faz uma semana que você não vem treinar. ` +
        "Sentimos sua falta aqui na ALT FITNESS. Que tal voltar hoje? Seu treino está te esperando aqui no aplicativo.",
    ),
    created_by: createdBy,
  };
}

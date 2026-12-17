import { createFileRoute } from "@tanstack/react-router";
import { verifyAgent } from "@/lib/agent-auth.server";

export const Route = createFileRoute("/api/public/agent/sync")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const db = await verifyAgent(request);
        if (!db) return Response.json({ error: "unauthorized" }, { status: 401 });
        const onlyCommands = new URL(request.url).searchParams.get("only") === "commands";

        let cmds: { id: string }[] = [];
        if (onlyCommands) {
          const { data } = await db.from("turnstile_commands").select("id")
            .eq("command", "liberar")
            .is("executed_at", null)
            .gte("created_at", new Date(Date.now() - 60_000).toISOString())
            .order("created_at", { ascending: true })
            .limit(100);
          cmds = data ?? [];
        }

        // Heartbeat must depend only on agent_last_seen, which exists in the base schema.
        // agent_version was added by a later migration and must not prevent the online signal
        // from updating when that optional column is absent or its schema cache is stale.
        const { data: heartbeat, error: heartbeatError } = await (db as any)
          .from("settings")
          .update({ agent_last_seen: new Date().toISOString() })
          .eq("id", 1)
          .select("id")
          .maybeSingle();
        if (heartbeatError) {
          console.error("[agent/sync] heartbeat update failed:", heartbeatError.message);
          return Response.json({ error: "heartbeat_update_failed" }, { status: 500 });
        }
        if (!heartbeat) {
          console.error("[agent/sync] settings row id=1 was not found for heartbeat");
          return Response.json({ error: "settings_not_found" }, { status: 500 });
        }
        if (onlyCommands) return Response.json({ commands: cmds });

        // Regra de acessos: aluno tem 2 acessos por dia (entrada + saida);
        // professor de Funcionarios ilimitado (senha unica sistema/catraca),
        // idem matriculas configuradas no agente pela tela Catraca. A contagem de hoje vem da frequencia
        // ja registrada, para o agente nao zerar se reiniciar/reinstalar.
        const startOfDaySaoPaulo = (() => {
          const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
          }).format(new Date());
          return new Date(parts + "T00:00:00-03:00").toISOString();
        })();

        const [{ data: settings }, { data: students }, { data: qrSecrets }, { data: todayAccess }, { data: profiles }] = await Promise.all([
          (db as any).from("settings").select("tolerance_days, turnstile_ip, turnstile_port, release_seconds, block_inactive, welcome_message, allow_card, allow_matricula, allow_password, allow_qrcode, allow_sko12, allow_face, dynamic_qr_enabled").eq("id", 1).single(),
          db.from("student_overview").select("id, matricula, name, status, access_password, card_number, qr_code, valid_until, overdue_since, notes").limit(5000),
          db.from("student_qr_secrets").select("student_id, secret"),
          db.from("attendance").select("student_id, credential")
            .eq("allowed", true)
            .gte("occurred_at", startOfDaySaoPaulo)
            .not("student_id", "is", null)
            .limit(10000),
          db.from("profiles").select("id, full_name, cargo, active").ilike("cargo", "%professor%"),
        ]);

        // This private, agent-token-protected endpoint is the only client allowed to receive QR secrets.
        const secretByStudent = new Map((qrSecrets ?? []).map((row) => [row.student_id, row.secret]));
        const accessTodayByStudent = new Map<string, number>();
        const accessTodayByCredential = new Map<string, number>();
        for (const row of todayAccess ?? []) {
          if (row.student_id) accessTodayByStudent.set(row.student_id, (accessTodayByStudent.get(row.student_id) ?? 0) + 1);
          const cred = (row as any).credential as string | null;
          if (cred) accessTodayByCredential.set(cred, (accessTodayByCredential.get(cred) ?? 0) + 1);
        }
        const agentStudents = (students ?? []).map((student) => ({
          ...student,
          qr_secret: student.id ? secretByStudent.get(student.id) ?? null : null,
          access_today: student.id ? accessTodayByStudent.get(student.id) ?? 0 : 0,
          // Professor cadastrado como professor (marcador no cadastro,
          // sem coluna nova no banco) passa ilimitado, sem plano nem
          // vencimento; idem funcionario/acesso ilimitado nas observacoes
          // e matriculas da lista da tela Catraca (no agente).
          kind: /professor/i.test(String((student as any).notes ?? "")) ? "professor" : "aluno",
          unlimited_access: /professor|funcion[aá]rio|acesso ilimitado/i.test(String((student as any).notes ?? "")),
        }));

        // Professor cadastrado em Funcionarios: uma senha so (6 digitos)
        // vale para o sistema e para a catraca. Ele vai ao agente como
        // cadastro ilimitado (sem plano/vencimento/limite diario); quem ja
        // foi cadastrado por Alunos continua na lista acima, igual.
        const staffProfessors: any[] = [];
        if ((profiles ?? []).length) {
          const catracaByUser = new Map<string, string>();
          for (let page = 1; page <= 10; page++) {
            const { data: listed, error: listError } = await (db as any).auth.admin.listUsers({ page, perPage: 1000 });
            if (listError || !listed?.users?.length) break;
            for (const u of listed.users) {
              const pw = (u.app_metadata as any)?.catraca_password;
              if (typeof pw === "string" && /^\d{6}$/.test(pw)) catracaByUser.set(u.id, pw);
            }
            if (listed.users.length < 1000) break;
          }
          for (const prof of profiles ?? []) {
            const pw = catracaByUser.get(prof.id);
            if (!pw) continue; // professor antigo sem senha de catraca: salvar em Funcionarios preenchendo a senha
            staffProfessors.push({
              id: prof.id,
              staff: true,
              matricula: "FUNC-" + String(prof.id).slice(0, 8),
              name: prof.full_name,
              status: prof.active ? "ativo" : "inativo",
              access_password: pw,
              card_number: null,
              qr_code: null,
              qr_secret: null,
              valid_until: null,
              overdue_since: null,
              notes: "[PROFESSOR — Funcionários]",
              access_today: accessTodayByCredential.get("funcionario:" + prof.id) ?? 0,
              kind: "professor",
              unlimited_access: true,
            });
          }
        }

        return Response.json({
          settings: { ...(settings ?? {}), daily_access_limit: 2 },
          students: [...agentStudents, ...staffProfessors],
          commands: [],
        });
      },
    },
  },
});

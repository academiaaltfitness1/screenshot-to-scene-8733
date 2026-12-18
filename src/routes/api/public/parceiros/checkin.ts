import { createFileRoute } from "@tanstack/react-router";
import { checkinLogBody, checkinLogTitle, partnerById, type PartnerId } from "@/lib/parceiros";

// Endereço oficial que recebe o aviso de check-in dos parceiros e valida
// de volta, para a validação acontecer dentro do ALT FITNESS (recepção,
// celular do administrador e app do professor veem o registro na hora),
// sem abrir o site do parceiro.
//
// Só funciona depois da integração oficial aprovada por cada parceiro:
// - TotalPass: termo de adesão + chaves (partner_api_key/place_api_key) +
//   cadastro deste endereço como webhook. O aviso traz o link exclusivo de
//   validação no campo "endpoint"; validar é fazer POST nesse link em até
//   90 minutos (documentação oficial da TotalPass).
// - Wellhub: integração de sistema de gestão (CMS) solicitada no Portal do
//   Parceiro > Integrações, com credenciais e homologação da Wellhub.
// - Gurupass: sem API pública encontrada; depende de integração liberada
//   pelo Gurupass.
//
// Segurança: sem o segredo configurado no servidor
// (ALT_PARCEIROS_WEBHOOK_SECRET) e sem a integração marcada como ativa
// (ex.: TOTALPASS_INTEGRACAO_ATIVA=1), este endereço responde "não
// configurado" e nada é validado — nunca valida de faz de conta.

const PARTNER_ENV: Record<PartnerId, string> = {
  wellhub: "WELLHUB_INTEGRACAO_ATIVA",
  totalpass: "TOTALPASS_INTEGRACAO_ATIVA",
  gurupass: "GURUPASS_INTEGRACAO_ATIVA",
};

function isTotalPassValidationUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "totalpass.com" ||
        url.hostname.endsWith(".totalpass.com") ||
        url.hostname === "totalpass.com.br" ||
        url.hostname.endsWith(".totalpass.com.br"))
    );
  } catch {
    return false;
  }
}

async function logValidated(partnerId: PartnerId, validator: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("announcements").insert({
    title: checkinLogTitle(partnerId),
    body: checkinLogBody(partnerId, validator),
  });
}

export const Route = createFileRoute("/api/public/parceiros/checkin")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const url = new URL(request.url);
        const partnerId = url.searchParams.get("parceiro") as PartnerId | null;
        const partner = partnerId ? partnerById(partnerId) : undefined;
        if (!partner || !partnerId) {
          return Response.json({ error: "parceiro_invalido" }, { status: 400 });
        }

        const secret = process.env["ALT_PARCEIROS_WEBHOOK_SECRET"];
        const active = process.env[PARTNER_ENV[partnerId]] === "1";
        if (!secret || !active) {
          return Response.json(
            { error: "integracao_nao_configurada", parceiro: partnerId },
            { status: 503 },
          );
        }
        const provided =
          request.headers.get("x-alt-webhook-secret") ?? url.searchParams.get("segredo");
        if (provided !== secret) {
          return Response.json({ error: "nao_autorizado" }, { status: 401 });
        }

        const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!payload) return Response.json({ error: "payload_invalido" }, { status: 400 });

        if (partnerId === "totalpass") {
          // Fluxo oficial: POST no link exclusivo "endpoint" do aviso.
          const endpoint = payload["endpoint"];
          if (!isTotalPassValidationUrl(endpoint)) {
            return Response.json({ error: "endpoint_invalido" }, { status: 400 });
          }
          const validation = await fetch(endpoint, { method: "POST" }).catch(() => null);
          if (!validation || (!validation.ok && validation.status !== 422)) {
            return Response.json({ error: "validacao_recusada" }, { status: 502 });
          }
          // 422 = já validado manualmente no portal; continua válido.
          await logValidated("totalpass", "ALT FITNESS (integração TotalPass)");
          return Response.json({ ok: true, parceiro: "totalpass", validado: true });
        }

        // Wellhub/Gurupass: o formato de validação vem com as credenciais e
        // a homologação de cada parceiro. Até lá, não confirma nada.
        return Response.json(
          { error: "integracao_aguardando_homologacao", parceiro: partnerId },
          { status: 503 },
        );
      },
    },
  },
});

// Check-ins de parceiros (Wellhub/Gympass, TotalPass e Gurupass).
//
// Verdade técnica, sem inventar validação: hoje a confirmação do check-in
// só vale quando é feita na conta da academia no site de cada parceiro.
// Nenhum sistema de gestão consegue validar "por fora" sem a integração
// oficial do parceiro (credenciamento + credenciais + homologação).
//
// O que existe oficialmente (pesquisado em 2026-12-18):
// - Wellhub: integração de sistema de gestão (CMS) via API, solicitada no
//   Portal do Parceiro > Integrações, escolhendo a unidade e o CMS. Sem
//   integração, a validação é manual no Portal (em até 20 minutos).
// - TotalPass: API de Validação de Check-in para sistemas de gestão, com
//   termo de adesão, cadastro no portal de desenvolvedores, chaves
//   (partner_api_key / place_api_key), webhook que avisa o check-in e
//   POST no link de validação em até 90 minutos.
// - Gurupass: nenhuma API pública de integração encontrada; a validação é
//   no sistema/portal do parceiro.
//
// Enquanto a integração oficial não é aprovada, o ALT deixa o fluxo o mais
// perto possível do pedido: um toque abre a tela de validação do parceiro
// já na conta da academia (mesma aba fixa logada) e, ao voltar, um toque em
// "Já validei" registra no ALT quem validou, de qual parceiro e a hora —
// registro visível para a equipe em todos os aparelhos. O registro NÃO
// substitui a validação no parceiro; ele é o controle interno da academia.
//
// Endereço direto: TotalPass sempre abre em /br/check-ins e Gurupass na
// agenda da raiz do portal, igual ao Wellhub abre na validação da academia.
// Link antigo/genérico ou de login guardado no ALT é convertido para essa
// rota direta, sem query nem fragmento de uma sessão antiga.
//
// Limite do parceiro, sem contorno inventado: a sessão logada mora no
// navegador de cada aparelho. O login concluído na recepção não se transfere
// para o celular do professor, e o ALT não pode ler nem copiar essa sessão.
// Num celular que nunca concluiu o acesso daquele parceiro, TotalPass e
// Gurupass podem pedir o primeiro acesso naquele próprio celular; depois
// disso, a mesma aba fixa reaproveita a sessão salva ali. Só a integração
// oficial aprovada elimina esse primeiro acesso e valida dentro do ALT.

export type PartnerId = "wellhub" | "totalpass" | "gurupass";

export interface Partner {
  id: PartnerId;
  label: string;
  /** Tela de validação na conta da academia (aba fixa reutilizada). */
  validationUrl: string;
  /** Prazo para validar depois que o aluno faz check-in no aplicativo. */
  deadline: string;
  /** Caminho oficial para validar dentro do ALT, sem abrir o site. */
  integration: {
    status: "api-oficial" | "sem-api-publica";
    steps: string[];
    sourceUrl: string;
  };
}

export const PARTNERS: Partner[] = [
  {
    id: "wellhub",
    label: "Wellhub (Gympass)",
    validationUrl: "https://partners.gympass.com/validation/academia-alt-fitness",
    deadline: "Validar em até 20 minutos depois do check-in do aluno",
    integration: {
      status: "api-oficial",
      steps: [
        "No Portal do Parceiro da Wellhub, abrir o menu Integrações",
        "Selecionar a unidade da academia e solicitar a integração do sistema de gestão (CMS)",
        "Aguardar o contato da equipe Wellhub com as credenciais e a homologação do ALT FITNESS",
        "Com a integração aprovada, o check-in passa a ser validado dentro do ALT, sem abrir o site",
      ],
      sourceUrl: "https://digital.gympass.com/partnerbase/br/tipos-de-integracao/",
    },
  },
  {
    id: "totalpass",
    label: "TotalPass",
    validationUrl: "https://booking.totalpass.com/br/check-ins",
    deadline: "Validar em até 90 minutos depois do check-in do aluno",
    integration: {
      status: "api-oficial",
      steps: [
        "Pedir o termo de adesão pelo e-mail tp.integracoes@totalpass.com.br (nome do sistema, CNPJ e responsável)",
        "Cadastrar o ALT FITNESS no portal de desenvolvedores da TotalPass e receber as chaves de acesso",
        "Ligar o aviso automático (webhook): o check-in do aluno aparece dentro do ALT",
        "Com a integração aprovada, tocar em Validar no ALT confirma lá na TotalPass, sem abrir o site",
      ],
      sourceUrl:
        "https://ajuda.totalpass.com.br/hc/pt-br/articles/48941417163931-Quais-s%C3%A3o-as-etapas-para-se-integrar-%C3%A0-TotalPass",
    },
  },
  {
    id: "gurupass",
    label: "Gurupass",
    validationUrl: "https://parceiros.gurupass.com.br/",
    deadline: "Validar logo que o aluno apresentar o check-in",
    integration: {
      status: "sem-api-publica",
      steps: [
        "Não foi encontrada API pública de integração do Gurupass para sistemas de gestão",
        "Pedir ao Gurupass, pelo suporte ao parceiro, a integração de validação de check-in para o ALT FITNESS",
        "Enquanto não houver integração, a validação continua no portal do Gurupass, na conta da academia",
      ],
      sourceUrl: "https://parceiros.gurupass.com.br",
    },
  },
];

export function partnerById(id: string): Partner | undefined {
  return PARTNERS.find((p) => p.id === id);
}

// Registro interno da validação, guardado nos comunicados com marcador
// interno e destino "admin": o aluno nunca vê, a equipe vê no ALT.
// Ex.: [[ALT_MSG:admin]] [[ALT_CHECKIN:wellhub]] Maria validou...
const CHECKIN_RE = /\[\[ALT_CHECKIN:(wellhub|totalpass|gurupass)\]\]\s*/;

export function checkinLogBody(partnerId: PartnerId, validatorName: string): string {
  const who = validatorName.trim() || "Equipe";
  return `[[ALT_MSG:admin]] [[ALT_CHECKIN:${partnerId}]] ${who} validou um check-in ${partnerById(partnerId)?.label ?? partnerId}.`;
}

export function checkinLogTitle(partnerId: PartnerId): string {
  return `Check-in ${partnerById(partnerId)?.label ?? partnerId} validado`;
}

export function parseCheckinLog(
  title: string | null | undefined,
  body: string | null | undefined,
): { partnerId: PartnerId; text: string } | null {
  const m = (body ?? "").match(CHECKIN_RE);
  if (m) {
    return {
      partnerId: m[1] as PartnerId,
      text: (body ?? "")
        .replace(/\[\[ALT_MSG:admin\]\]\s*/, "")
        .replace(CHECKIN_RE, "")
        .trim(),
    };
  }
  if ((title ?? "").startsWith("Check-in ")) {
    const partner = PARTNERS.find((p) => (title ?? "").includes(p.label.split(" ")[0]));
    if (partner) return { partnerId: partner.id, text: title ?? "" };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Endereço de validação de cada parceiro, compartilhado com a equipe e
// sempre convertido para a rota direta de check-in ao ser lido.
// Guardado nos comunicados com marcador interno e destino "admin".
// Ex.: [[ALT_MSG:admin]] [[ALT_CHECKIN_LINK:totalpass]] https://...
const CHECKIN_LINK_RE = /\[\[ALT_CHECKIN_LINK:(wellhub|totalpass|gurupass)\]\]\s*(\S+)/;

// Só endereço do próprio parceiro pode ser guardado: nada de link estranho
// abrindo no lugar da validação, e nada de usuário/senha embutidos no link.
const PARTNER_HOSTS: Record<PartnerId, string[]> = {
  wellhub: ["gympass.com", "wellhub.com"],
  totalpass: ["totalpass.com", "totalpass.com.br"],
  gurupass: ["gurupass.com.br", "gurupass.com"],
};

export function normalizePartnerValidationUrl(
  partnerId: PartnerId,
  raw: string | null | undefined,
): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const allowed = PARTNER_HOSTS[partnerId].some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
  if (!allowed) return null;

  // Nunca deixar link salvo antigo mandar para login, raiz genérica ou uma
  // rota de sessão vencida. O botão sempre mira a tela de check-in conhecida
  // de cada parceiro; query/fragmento de link copiado não são reaproveitados.
  if (partnerId === "totalpass") return "https://booking.totalpass.com/br/check-ins";
  if (partnerId === "gurupass") return "https://parceiros.gurupass.com.br/";
  if (url.pathname.startsWith("/validation/")) return `${url.origin}${url.pathname}`;
  return partnerById(partnerId)?.validationUrl ?? null;
}

export function partnerLinkTitle(partnerId: PartnerId): string {
  return `Link de validação ${partnerById(partnerId)?.label ?? partnerId}`;
}

export function partnerLinkBody(partnerId: PartnerId, url: string): string {
  return `[[ALT_MSG:admin]] [[ALT_CHECKIN_LINK:${partnerId}]] ${url}`;
}

export function parsePartnerLink(
  body: string | null | undefined,
): { partnerId: PartnerId; url: string } | null {
  const m = (body ?? "").match(CHECKIN_LINK_RE);
  if (!m) return null;
  const partnerId = m[1] as PartnerId;
  const url = normalizePartnerValidationUrl(partnerId, m[2]);
  return url ? { partnerId, url } : null;
}

/** Endereço direto mais recente de cada parceiro (linhas já da mais nova). */
export function latestPartnerLinks(
  rows: Array<{ body: string | null }>,
): Partial<Record<PartnerId, string>> {
  const links: Partial<Record<PartnerId, string>> = {};
  for (const row of rows) {
    const parsed = parsePartnerLink(row.body);
    if (parsed && !links[parsed.partnerId]) links[parsed.partnerId] = parsed.url;
  }
  return links;
}

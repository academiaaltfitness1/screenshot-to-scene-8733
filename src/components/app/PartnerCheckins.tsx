import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Check, ChevronDown, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { onSyncEvent, sendSyncEventAsync, startAdminSync } from "@/lib/admin-sync";
import {
  PARTNERS,
  checkinLogBody,
  checkinLogTitle,
  latestPartnerLinks,
  normalizePartnerValidationUrl,
  parseCheckinLog,
  partnerLinkBody,
  partnerLinkTitle,
  type Partner,
  type PartnerId,
} from "@/lib/parceiros";

// Check-ins Wellhub (Gympass), TotalPass e Gurupass dentro do ALT.
//
// Um botão só por parceiro, sem fingir validação: "Validar" é um link
// direto para a tela de check-in do parceiro, sempre na mesma aba fixa
// daquele aparelho; ao voltar, o MESMO botão vira "Registrar" e um toque
// registra no ALT quem validou e a hora, visível para toda a equipe.
//
// TotalPass mira /br/check-ins e Gurupass a agenda, igual ao Wellhub mira a
// validação da academia. Link antigo/genérico guardado é convertido para
// essa rota direta em parceiros.ts. A sessão, porém, é de cada navegador:
// login feito na recepção não aparece no celular do professor. Se aquele
// celular nunca concluiu o acesso do parceiro, ele pode pedir o primeiro
// acesso ali; depois, a aba fixa reaproveita a sessão salva naquele celular.
// Validar sem abrir o parceiro só com integração oficial aprovada.

export function PartnerCheckins({
  validatorName,
  compact = false,
}: {
  validatorName: string;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [registering, setRegistering] = useState<string | null>(null);
  // Parceiro cuja confirmação foi aberta e ainda falta registrar aqui.
  // Guardado no aparelho para o mesmo botão continuar certo ao voltar da
  // tela do parceiro, mesmo se a página recarregar no caminho.
  const [pending, setPending] = useState<string | null>(() => {
    try {
      const raw = localStorage.getItem("alt-checkin-pendente");
      if (!raw) return null;
      const saved = JSON.parse(raw) as { id?: string; at?: number };
      return saved.id && Date.now() - (saved.at ?? 0) < 30 * 60_000 ? saved.id : null;
    } catch {
      return null;
    }
  });
  const [showLinks, setShowLinks] = useState(false);
  const [linkDraft, setLinkDraft] = useState<Partial<Record<PartnerId, string>>>({});
  const [savingLink, setSavingLink] = useState<string | null>(null);

  // Endereço exato de validação guardado no ALT, valendo para toda a equipe.
  const { data: savedLinks = {} } = useQuery({
    queryKey: ["partner-validation-links"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("announcements")
        .select("body,created_at")
        .like("title", "Link de validação %")
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return latestPartnerLinks(data ?? []);
    },
    refetchInterval: 60_000,
  });
  const partners: Partner[] = PARTNERS.map((partner) =>
    savedLinks[partner.id]
      ? { ...partner, validationUrl: savedLinks[partner.id] as string }
      : partner,
  );

  const { data: log = [] } = useQuery({
    queryKey: ["partner-checkin-log"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("announcements")
        .select("id,title,body,created_at")
        .like("title", "Check-in %")
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data ?? [])
        .map((row) => ({ ...row, parsed: parseCheckinLog(row.title, row.body) }))
        .filter((row) => row.parsed);
    },
    refetchInterval: 60_000,
  });

  useEffect(() => {
    const remind = () => {
      if (document.visibilityState !== "visible") return;
      try {
        const raw = localStorage.getItem("alt-checkin-pendente");
        if (!raw) return;
        const saved = JSON.parse(raw) as { id?: string; at?: number };
        if (saved.id && Date.now() - (saved.at ?? 0) < 30 * 60_000) setPending(saved.id);
      } catch {
        /* segue */
      }
    };
    document.addEventListener("visibilitychange", remind);
    window.addEventListener("focus", remind);
    return () => {
      document.removeEventListener("visibilitychange", remind);
      window.removeEventListener("focus", remind);
    };
  }, []);

  useEffect(() => {
    startAdminSync();
    const off = onSyncEvent("checkin-validated", () => {
      void qc.invalidateQueries({ queryKey: ["partner-checkin-log"] });
      void qc.invalidateQueries({ queryKey: ["partner-validation-links"] });
    });
    return off;
  }, [qc]);

  const markValidationOpened = (partner: Partner) => {
    // O próprio link faz a navegação direta para a mesma aba fixa. Não usar
    // window.open aqui: no celular, link comum reaproveita melhor a aba e a
    // sessão que o parceiro já salvou naquele navegador.
    setPending(partner.id);
    try {
      localStorage.setItem(
        "alt-checkin-pendente",
        JSON.stringify({ id: partner.id, at: Date.now() }),
      );
    } catch {
      /* aparelho sem armazenamento */
    }
  };

  const registerValidated = async (partner: Partner) => {
    if (registering) return;
    setRegistering(partner.id);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await supabase.from("announcements").insert({
        title: checkinLogTitle(partner.id),
        body: checkinLogBody(partner.id, validatorName),
        created_by: auth.user?.id ?? null,
      });
      if (error) throw error;
      setPending(null);
      try {
        localStorage.removeItem("alt-checkin-pendente");
      } catch {
        /* ignore */
      }
      void sendSyncEventAsync("checkin-validated", { partnerId: partner.id });
      await qc.invalidateQueries({ queryKey: ["partner-checkin-log"] });
      toast.success(`Check-in ${partner.label} registrado no ALT.`);
    } catch {
      toast.error("Não foi possível registrar. Confira a internet e tente de novo.");
    } finally {
      setRegistering(null);
    }
  };

  const saveLink = async (partner: Partner) => {
    const url = normalizePartnerValidationUrl(
      partner.id,
      linkDraft[partner.id] ?? partner.validationUrl,
    );
    if (!url) {
      toast.error(
        `Cole um endereço do ${partner.label}; o ALT converte para a tela direta de check-in.`,
      );
      return;
    }
    setSavingLink(partner.id);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await supabase.from("announcements").insert({
        title: partnerLinkTitle(partner.id),
        body: partnerLinkBody(partner.id, url),
        created_by: auth.user?.id ?? null,
      });
      if (error) throw error;
      void sendSyncEventAsync("checkin-validated", { partnerId: partner.id });
      await qc.invalidateQueries({ queryKey: ["partner-validation-links"] });
      toast.success(`Endereço direto do ${partner.label} guardado. Vale para toda a equipe.`);
    } catch {
      toast.error("Não foi possível guardar o endereço. Confira a internet e tente de novo.");
    } finally {
      setSavingLink(null);
    }
  };

  const today = new Date().toDateString();
  const todayLog = log.filter((row) => new Date(row.created_at).toDateString() === today);

  // Versão compacta (tela Hoje do professor): os três parceiros lado a
  // lado, um toque cada, sem empurrar o LIBERAR CATRACA para baixo.
  if (compact) {
    return (
      <div className="space-y-1.5">
        <div className="grid grid-cols-3 gap-1.5">
          {partners.map((partner) => (
            <div
              key={partner.id}
              className="rounded-lg border border-white/15 bg-black p-1.5 text-white"
            >
              <p className="flex items-center justify-center gap-1 truncate text-[13px] font-black">
                <BadgeCheck className="shrink-0 text-[#facc15]" size={14} />
                <span className="truncate">{partner.label.replace(" (Gympass)", "")}</span>
              </p>
              {pending === partner.id ? (
                <button
                  onClick={() => void registerValidated(partner)}
                  disabled={registering !== null}
                  className="mt-1 flex w-full items-center justify-center gap-1 rounded-md bg-emerald-400 px-1 py-2 text-[13px] font-black text-black disabled:opacity-50"
                >
                  {registering === partner.id ? (
                    <Loader2 className="animate-spin" size={14} />
                  ) : (
                    <Check size={14} />
                  )}
                  Registrar
                </button>
              ) : (
                <a
                  href={partner.validationUrl}
                  target={`alt-${partner.id}`}
                  rel="opener"
                  onClick={() => markValidationOpened(partner)}
                  className="mt-1 flex w-full items-center justify-center gap-1 rounded-md bg-[#facc15] px-1 py-2 text-[13px] font-black text-black"
                >
                  <ExternalLink size={14} />
                  Validar
                </a>
              )}
            </div>
          ))}
        </div>
        <p className="text-[11px] text-zinc-500">
          Validados hoje: <strong className="text-zinc-300">{todayLog.length}</strong>
          {todayLog[0]
            ? ` · último ${new Date(todayLog[0].created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
            : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-400">
        Um botão só por parceiro: <strong className="text-zinc-200">Validar check-in</strong>,
        confirme o aluno lá, volte com o botão Voltar ou trocando de aba/aplicativo para o ALT e o
        mesmo botão verde registra aqui. Depois, liberar a catraca.
      </p>

      <div className="grid gap-2 sm:grid-cols-3">
        {partners.map((partner) => (
          <div
            key={partner.id}
            className="rounded-xl border border-white/15 bg-black p-2.5 text-white"
          >
            <p className="flex items-center gap-2 font-extrabold">
              <BadgeCheck className="text-[#facc15]" size={18} />
              {partner.label}
            </p>
            <p className="mt-1 text-xs text-zinc-400">{partner.deadline}</p>
            {pending === partner.id ? (
              <button
                onClick={() => void registerValidated(partner)}
                disabled={registering !== null}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 p-2.5 font-black text-black disabled:opacity-50"
              >
                {registering === partner.id ? (
                  <Loader2 className="animate-spin" size={16} />
                ) : (
                  <Check size={16} />
                )}
                Já confirmei — registrar
              </button>
            ) : (
              <a
                href={partner.validationUrl}
                target={`alt-${partner.id}`}
                rel="opener"
                onClick={() => markValidationOpened(partner)}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-[#facc15] p-2.5 font-black text-black"
              >
                <ExternalLink size={16} />
                Validar check-in
              </a>
            )}
            {pending === partner.id && (
              <p className="mt-2 text-center text-xs font-bold text-emerald-300">
                Confirmou lá no {partner.label}? Toque no mesmo botão para registrar aqui.
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-white/10 bg-black/60 p-2.5 text-white">
        <p className="text-sm font-bold">Validados hoje no ALT: {todayLog.length}</p>
        {todayLog.length > 0 ? (
          <ul className="mt-1 max-h-28 space-y-1 overflow-y-auto text-sm text-zinc-300">
            {todayLog.slice(0, 8).map((row) => (
              <li key={row.id} className="flex flex-wrap gap-x-2">
                <span className="font-bold text-[#facc15]">
                  {new Date(row.created_at).toLocaleTimeString("pt-BR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <span>{row.parsed?.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-zinc-500">Nenhum registro ainda hoje.</p>
        )}
      </div>

      <div className="rounded-xl border border-white/10 bg-black/60 p-2.5 text-white">
        <button
          onClick={() => setShowLinks((v) => !v)}
          className="flex items-center gap-1 text-sm font-bold text-zinc-200 underline"
        >
          Endereço direto de validação de cada parceiro
          <ChevronDown size={16} className={showLinks ? "rotate-180 transition" : "transition"} />
        </button>
        {showLinks && (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-zinc-400">
              O botão já abre direto na tela de check-in: TotalPass em /br/check-ins, Gurupass na
              agenda e Wellhub na validação da academia. Se colar outro endereço do parceiro, o ALT
              converte para essa rota direta. A sessão logada continua sendo de cada aparelho: login
              feito na recepção não passa sozinho para o celular do professor.
            </p>
            {partners.map((partner) => (
              <div key={partner.id} className="space-y-1">
                <label
                  className="text-xs font-extrabold text-zinc-200"
                  htmlFor={`link-${partner.id}`}
                >
                  {partner.label}
                  {savedLinks[partner.id]
                    ? " · endereço direto guardado"
                    : " · endereço direto padrão"}
                </label>
                <div className="flex gap-1.5">
                  <input
                    id={`link-${partner.id}`}
                    value={linkDraft[partner.id] ?? partner.validationUrl}
                    onChange={(e) => setLinkDraft((d) => ({ ...d, [partner.id]: e.target.value }))}
                    inputMode="url"
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black px-2 py-2 text-xs text-white"
                  />
                  <button
                    onClick={() => void saveLink(partner)}
                    disabled={savingLink !== null}
                    className="shrink-0 rounded-lg bg-[#facc15] px-3 py-2 text-sm font-black text-black disabled:opacity-50"
                  >
                    {savingLink === partner.id ? "Guardando…" : "Guardar"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

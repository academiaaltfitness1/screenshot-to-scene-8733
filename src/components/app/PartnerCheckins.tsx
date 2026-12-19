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
// Um botão só por parceiro, sem fingir validação: tocar em "Validar
// check-in" abre direto a confirmação do parceiro, sempre na mesma aba fixa
// já logada na conta da academia; ao voltar, o MESMO botão vira "Já
// confirmei — registrar" e um toque registra no ALT quem validou e a hora,
// visível para toda a equipe em qualquer aparelho. Validar sem ver a tela
// do parceiro só é possível com a integração oficial aprovada de cada um —
// o caminho está no "Como validar sem sair do ALT".
//
// O botão abre o endereço exato da página de check-in guardado no ALT
// (colado uma vez da aba aberta e logada na recepção), não o endereço
// genérico do portal, que cai no login em aparelho que ainda não entrou.
// O Gympass já entra direto porque o endereço dele é o da validação da
// academia. A aba é sempre a mesma de cada parceiro, então o acesso que o
// parceiro mantém salvo naquele aparelho é reaproveitado.

export function PartnerCheckins({ validatorName, compact = false }: { validatorName: string; compact?: boolean }) {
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
    } catch { return null; }
  });
  const [showIntegration, setShowIntegration] = useState(false);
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
      } catch { /* segue */ }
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

  const openValidation = (partner: Partner) => {
    // Mesma aba fixa reutilizada, já logada na conta da academia, direto no
    // endereço exato da página de check-in guardado no ALT.
    const tab = window.open(partner.validationUrl, `alt-${partner.id}`);
    tab?.focus();
    if (!tab) {
      toast.error("O navegador bloqueou a aba do parceiro. Permita janelas deste site e toque de novo.");
      return;
    }
    setPending(partner.id);
    try {
      localStorage.setItem("alt-checkin-pendente", JSON.stringify({ id: partner.id, at: Date.now() }));
    } catch { /* aparelho sem armazenamento */ }
    toast.info(
      `Confirme na tela do ${partner.label}. Para voltar, use o botão Voltar ou troque para o ALT: o mesmo botão verde registra a validação.`,
      { duration: 8000 },
    );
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
      try { localStorage.removeItem("alt-checkin-pendente"); } catch { /* ignore */ }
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
    const url = normalizePartnerValidationUrl(partner.id, linkDraft[partner.id] ?? partner.validationUrl);
    if (!url) {
      toast.error(`Cole o endereço exato da página de check-in do ${partner.label}, copiado da aba aberta na recepção.`);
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
      toast.success(`Endereço exato do ${partner.label} guardado. Vale para toda a equipe.`);
    } catch {
      toast.error("Não foi possível guardar o endereço. Confira a internet e tente de novo.");
    } finally {
      setSavingLink(null);
    }
  };

  const today = new Date().toDateString();
  const todayLog = log.filter((row) => new Date(row.created_at).toDateString() === today);

  const integration = (
    <>
      <button
        onClick={() => setShowIntegration((v) => !v)}
        className="flex items-center gap-1 text-sm font-bold text-zinc-300 underline"
      >
        Como validar sem sair do ALT
        <ChevronDown size={16} className={showIntegration ? "rotate-180 transition" : "transition"} />
      </button>
      {showIntegration && (
        <div className="space-y-3 rounded-xl border border-white/10 bg-black/60 p-3 text-sm text-zinc-300">
          <p>
            Validar tocando só aqui dentro, sem abrir o site do parceiro, só funciona com a{" "}
            <strong className="text-zinc-100">integração oficial</strong> de cada parceiro — é ela que
            confirma de verdade e garante o repasse. Sem ela, qualquer botão aqui seria faz de conta.
          </p>
          {PARTNERS.map((partner) => (
            <div key={partner.id}>
              <p className="font-extrabold text-white">
                {partner.label}{" "}
                <span className="text-xs font-bold text-[#facc15]">
                  {partner.integration.status === "api-oficial"
                    ? "— tem integração oficial"
                    : "— sem API pública encontrada"}
                </span>
              </p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                {partner.integration.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
          <p className="text-zinc-400">
            Aprovada a integração de um parceiro, o ALT passa a receber o check-in e validar aqui
            dentro, com um toque — na recepção, no celular do administrador e no app do professor,
            sempre na conta da academia. Até lá, o caminho acima é o mais curto e continua valendo
            de verdade.
          </p>
          <p className="rounded-lg bg-white/5 p-2 text-xs text-zinc-300">
            Endereço do ALT já preparado para receber os check-ins da integração:
            <span className="mt-1 block break-all font-mono text-[11px] text-[#facc15]">
              https://screenshot-to-scene-8733.lovable.app/api/public/parceiros/checkin
            </span>
            Ele só liga depois que o parceiro aprovar a integração e entregar as credenciais.
          </p>
        </div>
      )}
    </>
  );

  // Versão compacta (tela Hoje do professor): os três parceiros lado a
  // lado, um toque cada, sem empurrar o LIBERAR CATRACA para baixo.
  if (compact) {
    return (
      <div className="space-y-1.5">
        <div className="grid grid-cols-3 gap-1.5">
          {partners.map((partner) => (
            <div key={partner.id} className="rounded-lg border border-white/15 bg-black p-1.5 text-white">
              <p className="flex items-center justify-center gap-1 truncate text-[13px] font-black">
                <BadgeCheck className="shrink-0 text-[#facc15]" size={14} />
                <span className="truncate">{partner.label.replace(" (Gympass)", "")}</span>
              </p>
              <button
                onClick={() => pending === partner.id ? void registerValidated(partner) : openValidation(partner)}
                disabled={registering !== null}
                className={
                  "mt-1 flex w-full items-center justify-center gap-1 rounded-md px-1 py-2 text-[13px] font-black disabled:opacity-50 " +
                  (pending === partner.id ? "bg-emerald-400 text-black" : "bg-[#facc15] text-black")
                }
              >
                {registering === partner.id
                  ? <Loader2 className="animate-spin" size={14} />
                  : pending === partner.id ? <Check size={14} /> : <ExternalLink size={14} />}
                {pending === partner.id ? "Registrar" : "Validar"}
              </button>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-zinc-500">
          Validar abre o check-in do parceiro; confirme lá, volte com Voltar ou trocando para o ALT e toque Registrar.
          Validados hoje: <strong className="text-zinc-300">{todayLog.length}</strong>
          {todayLog[0] ? ` · último ${new Date(todayLog[0].created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}
        </p>
        {integration}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-400">
        Um botão só por parceiro: <strong className="text-zinc-200">Validar check-in</strong>,
        confirme o aluno lá, volte com o botão Voltar ou trocando de aba/aplicativo para o ALT e o mesmo botão verde registra aqui. Depois, liberar a catraca.
      </p>

      <div className="grid gap-2 sm:grid-cols-3">
        {partners.map((partner) => (
          <div key={partner.id} className="rounded-xl border border-white/15 bg-black p-2.5 text-white">
            <p className="flex items-center gap-2 font-extrabold">
              <BadgeCheck className="text-[#facc15]" size={18} />
              {partner.label}
            </p>
            <p className="mt-1 text-xs text-zinc-400">{partner.deadline}</p>
            <button
              onClick={() => pending === partner.id ? void registerValidated(partner) : openValidation(partner)}
              disabled={registering !== null}
              className={
                "mt-2 flex w-full items-center justify-center gap-2 rounded-lg p-2.5 font-black disabled:opacity-50 " +
                (pending === partner.id ? "bg-emerald-400 text-black" : "bg-[#facc15] text-black")
              }
            >
              {registering === partner.id
                ? <Loader2 className="animate-spin" size={16} />
                : pending === partner.id ? <Check size={16} /> : <ExternalLink size={16} />}
              {pending === partner.id ? "Já confirmei — registrar" : "Validar check-in"}
            </button>
            {pending === partner.id && (
              <p className="mt-2 text-center text-xs font-bold text-emerald-300">
                Confirmou lá no {partner.label}? Toque no mesmo botão para registrar aqui.
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-white/10 bg-black/60 p-2.5 text-white">
        <p className="text-sm font-bold">
          Validados hoje no ALT: {todayLog.length}
        </p>
        {todayLog.length > 0 ? (
          <ul className="mt-1 max-h-28 space-y-1 overflow-y-auto text-sm text-zinc-300">
            {todayLog.slice(0, 8).map((row) => (
              <li key={row.id} className="flex flex-wrap gap-x-2">
                <span className="font-bold text-[#facc15]">
                  {new Date(row.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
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
          Endereço exato de validação de cada parceiro
          <ChevronDown size={16} className={showLinks ? "rotate-180 transition" : "transition"} />
        </button>
        {showLinks && (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-zinc-400">
              Na recepção, com a página de check-in do parceiro aberta e logada, copie o endereço
              da barra do navegador e cole aqui uma vez. Ele fica guardado no ALT e o botão passa
              a abrir direto nessa página na recepção, no celular do administrador e no app do
              professor, sempre na mesma aba de cada parceiro — sem cair no endereço genérico que
              pede e-mail e senha.
            </p>
            {partners.map((partner) => (
              <div key={partner.id} className="space-y-1">
                <label className="text-xs font-extrabold text-zinc-200" htmlFor={`link-${partner.id}`}>
                  {partner.label}
                  {savedLinks[partner.id] ? " · endereço exato guardado" : " · ainda no endereço padrão"}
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

      {integration}

    </div>
  );
}

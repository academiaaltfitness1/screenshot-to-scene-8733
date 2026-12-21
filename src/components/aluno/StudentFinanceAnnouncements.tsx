import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Copy, Megaphone, MessageCircle, Upload, Wallet } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase-app";
import { buildPixPayload } from "@/lib/pix";
import { announcementVisibleToStudent, parseAltMessage } from "@/lib/professor";
import { absenceMessageStillValid, billingAlert } from "@/lib/student-alerts";
import { resolvePixKey } from "@/lib/pix-key";
import { billingAlertReadKey, parseReadKeys, studentReadsStorageKey, unreadMessages } from "@/lib/student-message-reads";

type Bill = { id: string; description: string; amount: number; due_date: string; paid_at: string | null };

function dueDays(date: string) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const due = new Date(date + "T00:00:00");
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}
function dueReminder(date: string) {
  const days = dueDays(date);
  const when = new Date(date + "T12:00:00").toLocaleDateString("pt-BR");
  if (days === -3 || days === -2 || days === -1)
    return `Sua mensalidade venceu em ${when}. Regularize para continuar treinando sem interrupção.`;
  if (days < -3) return "Atrasada há " + Math.abs(days) + " dia(s)";
  if (days === 0) return "Hoje é o vencimento da sua mensalidade. Evite taxas e mantenha seu acesso liberado.";
  if (days >= 1 && days <= 3) return `Sua mensalidade vence em ${when}. Se quiser, antecipe o pagamento pelo Pix abaixo.`;
  return "Vence em " + days + " dias";
}

export function StudentFinanceAnnouncements({ studentId, bills, mode = "all" }: {
  studentId: string;
  bills: Bill[];
  /** "promocao" é só o player/bloco da promoção; "mensagens" é só a caixa
   * fechada de recados; "avisos" junta os dois; "pagamentos" é Pix/comprovante. */
  mode?: "all" | "avisos" | "pagamentos" | "promocao" | "mensagens";
}) {
  const showPayments = mode === "all" || mode === "pagamentos";
  const showAnnouncements = mode !== "pagamentos";
  const showPromotions = mode === "all" || mode === "avisos" || mode === "promocao";
  const showMessages = mode === "all" || mode === "avisos" || mode === "mensagens";
  const qc = useQueryClient();
  const [uploading, setUploading] = useState<string | null>(null);
  // Descrição da promoção/aviso fica fechadinha para não ocupar a Home;
  // tocando, abre o texto completo no mesmo bloco.
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  // Caixa de mensagens fechada para não ocupar a Home: só a faixa com o
  // alerta e a quantidade; tocando, abre os recados.
  const [messagesOpen, setMessagesOpen] = useState(false);
  // "Li, fechar": lidas guardadas neste aparelho por aluno (e no banco
  // quando der), para a caixa zerar sem acumular recado já visto.
  const [localReadKeys, setLocalReadKeys] = useState<string[]>([]);
  useEffect(() => {
    try { setLocalReadKeys(parseReadKeys(window.localStorage.getItem(studentReadsStorageKey(studentId)))); }
    catch { setLocalReadKeys([]); }
  }, [studentId]);
  function rememberRead(keys: string[]) {
    setLocalReadKeys((current) => {
      const next = [...new Set([...current, ...keys])];
      try { window.localStorage.setItem(studentReadsStorageKey(studentId), JSON.stringify(next)); } catch {}
      return next;
    });
  }
  async function markMessagesRead(ids: string[]) {
    if (!ids.length) return;
    rememberRead(ids);
    try {
      await supabase.from("announcement_reads").upsert(
        ids.map((announcement_id) => ({ announcement_id, student_id: studentId })),
        { onConflict: "announcement_id,student_id" },
      );
      await qc.invalidateQueries({ queryKey: ["student-announcement-reads"] });
    } catch { /* guardado neste aparelho já zera a caixa dele */ }
    toast.success(ids.length === 1 ? "Mensagem marcada como lida." : "Mensagens marcadas como lidas.");
  }
  function toggleExpanded(announcementId: string) {
    setExpandedIds((current) => current.includes(announcementId)
      ? current.filter((id) => id !== announcementId)
      : [...current, announcementId]);
  }
  // Promoção/player é fixo na Home (pedido do Ademar): aluno não apaga.
  // Recado ele abre, toca "Li, fechar" e some da caixa dele, zerando o
  // contador; mensagem nova volta a aparecer.
  const { data: pix } = useQuery({
    queryKey: ["student-pix-details"],
    enabled: showPayments || showMessages,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("aluno_pix");
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] ?? null : data;
      // Sem chave salva no banco, vale a padrão da academia.
      return { ...(row ?? {}), pix_key: resolvePixKey(row?.pix_key) };
    },
  });
  const { data: announcements = [] } = useQuery({
    queryKey: ["student-announcements"],
    enabled: showAnnouncements,
    queryFn: async () => {
      let { data, error } = await supabase.from("announcements")
        .select("id,title,body,pinned,starts_at,ends_at,media_path,media_type,created_at")
        .lte("starts_at", new Date().toISOString())
        .order("pinned", { ascending: false }).order("starts_at", { ascending: false });
      if (error) {
        const fallback = await supabase.from("announcements")
          .select("id,title,body,pinned,starts_at,ends_at,created_at")
          .lte("starts_at", new Date().toISOString())
          .order("pinned", { ascending: false }).order("starts_at", { ascending: false });
        if (fallback.error) throw fallback.error;
        data = (fallback.data ?? []).map((item) => ({ ...item, media_path: null, media_type: null }));
      }
      return Promise.all((data ?? []).map(async (item) => {
        if (!item.media_path) return { ...item, media_url: null };
        const { data: signed, error: signedError } = await supabase.storage.from("comunicados").createSignedUrl(item.media_path, 3600);
        if (signedError) { console.error("Falha ao abrir mídia do comunicado", signedError); return { ...item, media_url: null }; }
        return { ...item, media_url: signed.signedUrl };
      }));
    },
    refetchInterval: 60000,
  });
  const { data: reads = [] } = useQuery({
    queryKey: ["student-announcement-reads"],
    enabled: showAnnouncements,
    queryFn: async () => {
      const { data, error } = await supabase.from("announcement_reads")
        .select("announcement_id,read_at").eq("student_id", studentId);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 30000,
  });
  const { data: proofs = [] } = useQuery({
    queryKey: ["student-payment-proofs"],
    enabled: showPayments,
    queryFn: async () => {
      const { data, error } = await supabase.from("payment_proofs")
        .select("id,receivable_id,status,note,created_at")
        .eq("student_id", studentId).order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 30000,
  });

  async function uploadProof(bill: Bill, file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type)) {
      toast.error("Envie uma imagem JPG/PNG ou um PDF."); return;
    }
    if (file.size > 5 * 1024 * 1024) { toast.error("O arquivo deve ter até 5 MB."); return; }
    setUploading(bill.id);
    const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
    const path = studentId + "/" + crypto.randomUUID() + "." + ext;
    try {
      const { error: storageError } = await supabase.storage.from("comprovantes").upload(path, file, { contentType: file.type, upsert: false });
      if (storageError) throw storageError;
      const { error } = await supabase.from("payment_proofs").insert({
        receivable_id: bill.id, student_id: studentId, file_path: path, status: "pendente",
      });
      if (error) {
        await supabase.storage.from("comprovantes").remove([path]);
        throw error;
      }
      toast.success("Comprovante enviado. A recepção fará a conferência.");
      await qc.invalidateQueries({ queryKey: ["student-payment-proofs"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível enviar o comprovante.");
    } finally { setUploading(null); }
  }

  const { data: myClassIds = [] } = useQuery({
    queryKey: ["student-class-ids", studentId],
    enabled: showAnnouncements,
    queryFn: async () => {
      const { data } = await supabase.from("class_students").select("class_id").eq("student_id", studentId);
      return (data ?? []).map((r) => r.class_id);
    },
  });
  // Última passagem na catraca: a mensagem de ausência de 7 dias some
  // sozinha quando ele volta a treinar.
  const { data: lastAttendanceAt = null } = useQuery({
    queryKey: ["student-last-attendance", studentId],
    enabled: showMessages,
    queryFn: async () => {
      const { data } = await supabase.from("attendance")
        .select("occurred_at").eq("allowed", true)
        .order("occurred_at", { ascending: false }).limit(1);
      return data?.[0]?.occurred_at ?? null;
    },
    refetchInterval: 60000,
  });
  // Mensagem do professor direcionada: só aparece para o aluno/turma dela,
  // sem expor contato pessoal de ninguém.
  const readIds = new Set([...reads.map((r) => r.announcement_id), ...localReadKeys]);
  const visibleAnnouncements = announcements
    .filter((a) => (!a.ends_at || new Date(a.ends_at) > new Date()) && announcementVisibleToStudent(a.body, studentId, myClassIds)
      // Ausência de 7 dias: voltou e passou na catraca, some sozinha.
      && (!a.body?.includes("[[ALT_AUSENCIA:") || absenceMessageStillValid((a as any).created_at, lastAttendanceAt)))
    // Mensagem nova primeiro: o aluno abre o aplicativo e já vê que tem aviso.
    .sort((a, b) => Number(readIds.has(a.id)) - Number(readIds.has(b.id)))
    // A mesma promoção publicada duas vezes aparece uma vez só, num bloco
    // só — nada de título em cima, avisos no meio e o resto embaixo.
    .filter((a, index, all) => {
      const key = [a.title?.trim().toLowerCase(), parseAltMessage(a.body).text.trim(), a.media_path ?? ""].join("|");
      return all.findIndex((other) =>
        [other.title?.trim().toLowerCase(), parseAltMessage(other.body).text.trim(), other.media_path ?? ""].join("|") === key) === index;
    });
  const gymWhatsapp = (() => {
    const digits = String(pix?.phone ?? "").replace(/\D/g, "");
    if (!digits) return null;
    return digits.length <= 11 ? `55${digits}` : digits;
  })();
  const openBills = bills.filter(b => !b.paid_at);
  return <div className="space-y-3">
    {showPayments && <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold"><Wallet className="text-[#facc15]"/> Pix e comprovantes</h2>
      {pix?.pix_key ? <div className="rounded-lg bg-black p-4">
        <p className="font-semibold">{pix.gym_name || "ALT FITNESS"}</p>
        <p className="mt-1 break-all text-sm text-zinc-300">Chave Pix: {pix.pix_key}</p>
        <button onClick={()=>{void navigator.clipboard.writeText(String(pix.pix_key));toast.success("Chave Pix copiada.");}} className="mt-2 inline-flex items-center gap-2 rounded bg-[#facc15] px-3 py-2 text-sm font-bold text-black"><Copy size={15}/> Copiar chave Pix</button>
        <p className="mt-2 text-xs text-zinc-500">Use o QR de cada mensalidade abaixo: ele já contém o valor exato daquele lançamento. Confira o nome do recebedor no aplicativo do banco antes de confirmar.</p>
      </div> : <p className="text-sm text-zinc-400">A chave Pix ainda não foi configurada pela academia.</p>}
      <div className="mt-4 space-y-3">
        {openBills.map(b=><div key={b.id} className="flex flex-col gap-3 rounded-lg border border-white/10 bg-black p-3 sm:flex-row sm:items-center">
          <div className="flex-1">
            <p className="font-semibold">{b.description}</p>
            <p className="text-xs text-zinc-400">Vencimento {new Date(b.due_date+"T12:00:00").toLocaleDateString("pt-BR")} · R$ {Number(b.amount).toFixed(2).replace(".",",")}</p>
            <p className={dueReminder(b.due_date).startsWith("Atrasada")?"mt-1 text-xs font-bold text-red-400":"mt-1 text-xs font-bold text-amber-300"}>{dueReminder(b.due_date)}</p>
            <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded bg-[#facc15] px-3 py-2 text-sm font-bold text-black">
              <Upload size={15}/>{uploading===b.id?"Enviando...":"Enviar comprovante"}
              <input type="file" accept="image/jpeg,image/png,application/pdf" className="hidden" disabled={!!uploading} onChange={e=>{void uploadProof(b,e.target.files?.[0]);e.currentTarget.value="";}}/>
            </label>
            {gymWhatsapp && <a href={`https://wa.me/${gymWhatsapp}?text=${encodeURIComponent(`Olá! Sou aluno da ALT FITNESS e vou enviar o comprovante da mensalidade com vencimento em ${new Date(b.due_date+"T12:00:00").toLocaleDateString("pt-BR")} (R$ ${Number(b.amount).toFixed(2).replace(".",",")}).`)}`} target="_blank" rel="noopener noreferrer" className="ml-2 mt-3 inline-flex items-center gap-2 rounded bg-emerald-500 px-3 py-2 text-sm font-bold text-black"><MessageCircle size={15}/> Comprovante pelo WhatsApp</a>}
          </div>
          {pix?.pix_key ? <div className="flex shrink-0 flex-col items-center gap-1 rounded-lg bg-white p-2">
            <QRCodeSVG value={buildPixPayload({key:String(pix.pix_key),merchantName:String(pix.gym_name||"ALT FITNESS"),merchantCity:"SUZANO",amount:Number(b.amount)})} size={116} level="M"/>
            <span className="text-[10px] font-bold text-black">PIX · VALOR EXATO</span>
          </div> : null}
        </div>)}
        {openBills.length===0 && <p className="text-sm text-zinc-400">Não há mensalidades em aberto.</p>}
      </div>
      {proofs.length>0 && <div className="mt-4"><p className="mb-2 text-sm font-bold">Comprovantes enviados</p>{proofs.map(p=><div key={p.id} className="flex justify-between gap-3 border-t border-white/10 py-2 text-sm"><span>{new Date(p.created_at).toLocaleDateString("pt-BR")}</span><span className={p.status==="aprovado"?"text-emerald-400":p.status==="recusado"?"text-red-400":"text-amber-300"}>{p.status==="aprovado"?"Aprovado":p.status==="recusado"?"Recusado":"Aguardando análise"}</span></div>)}</div>}
    </section>}
    {showAnnouncements && (() => {
      // Promoção com vídeo/foto é um bloco só: player, título inteiro e
      // descrição fechadinha que abre ao tocar. Ela não se repete na lista
      // de avisos embaixo; aviso sem mídia fica na lista compacta.
      const withMedia = visibleAnnouncements.filter((a) => a.media_url);
      // A promoção mora num bloco só: cópia dela sem mídia (mesmo título)
      // não se repete no meio dos recados.
      const promotionTitles = new Set(withMedia.map((a) => a.title?.trim().toLowerCase()));
      const messages = unreadMessages(
        visibleAnnouncements.filter((a) => !a.media_url && !promotionTitles.has(a.title?.trim().toLowerCase())),
        readIds,
      );
      // Alerta automático de mensalidade (3, 2, 1 dia, hoje, atraso),
      // calculado das mensalidades em aberto: pagou, some sozinho.
      const rawDueAlert = showMessages ? billingAlert(bills) : null;
      // Cobrança ativa marcada como lida some só nesta etapa; amanhã,
      // se não pagou, volta. Pagou, some de vez.
      const dueAlert = rawDueAlert && !readIds.has(billingAlertReadKey(rawDueAlert.bill.id, rawDueAlert.days))
        ? rawDueAlert : null;
      const totalMessages = messages.length + (dueAlert ? 1 : 0);
      const newMessages = totalMessages;
      const titleRow = (a: (typeof visibleAnnouncements)[number], big = false) => (
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={"min-w-0 flex-1 break-words font-black leading-snug " + (big ? "text-lg" : "text-sm font-bold")}>{a.title}</h3>
          {a.pinned && <span className="shrink-0 rounded bg-[#facc15] px-2 py-0.5 text-[10px] font-black text-black">IMPORTANTE</span>}
          {!readIds.has(a.id) && <span className="shrink-0 rounded bg-red-500 px-2 py-0.5 text-[10px] font-black text-white">NOVO</span>}
        </div>
      );
      const bodyBlock = (a: (typeof visibleAnnouncements)[number], openLabel: string) => {
        const text = parseAltMessage(a.body).text.trim();
        if (!text) return null;
        const long = text.length > 160 || text.split("\n").length > 3;
        const expanded = expandedIds.includes(a.id);
        if (!long) return <p className="mt-1 whitespace-pre-wrap break-words text-sm text-zinc-300">{text}</p>;
        return <>
          <p className={"mt-1 whitespace-pre-wrap break-words text-sm text-zinc-300 " + (expanded ? "" : "line-clamp-2")}>{text}</p>
          <button type="button" onClick={() => toggleExpanded(a.id)} aria-expanded={expanded}
            className="mt-1 text-sm font-bold text-[#facc15]">
            {expanded ? "Fechar descrição ▴" : openLabel + " ▾"}
          </button>
        </>;
      };
      const messageArticle = (a: (typeof visibleAnnouncements)[number]) => (
        <article key={a.id} className="rounded-lg bg-[#facc15]/5 px-2 py-2.5 ring-1 ring-[#facc15]/40">
          {titleRow(a)}
          {bodyBlock(a, "Ler o aviso completo")}
          <button type="button" onClick={() => void markMessagesRead([a.id])}
            className="mt-2 inline-flex items-center gap-1.5 rounded bg-emerald-500 px-3 py-2 text-sm font-black text-black">
            <Check size={16} /> Li, fechar
          </button>
        </article>
      );
      return <>
        {showPromotions && withMedia.map((a, mediaIndex) => {
          const isVideo = a.media_type === "video" || /\.(mp4|webm|mov)(\?|$)/i.test(a.media_url ?? "");
          return <section key={a.id} className={"overflow-hidden rounded-xl border bg-[#151515] " + (readIds.has(a.id) ? "border-white/10" : "border-[#facc15]/50")}>
            {isVideo
              ? <video src={a.media_url!} autoPlay={mediaIndex === 0} muted loop controls playsInline preload="metadata" className="aspect-video w-full bg-black object-cover" />
              : <img src={a.media_url!} alt={a.title} loading="lazy" className="max-h-80 w-full object-cover" />}
            <div className="p-3">
              {titleRow(a, true)}
              {bodyBlock(a, "Ver descrição da promoção")}
            </div>
          </section>;
        })}
        {showMessages && totalMessages > 0 && <section className="overflow-hidden rounded-lg border border-red-500 bg-[#151515]">
          {/* Caixa acima do player, botão inteiro vermelho piscando com a
              quantidade não lida; leu e fechou, zera e a caixa some. */}
          <button type="button" onClick={() => setMessagesOpen((v) => !v)} aria-expanded={messagesOpen}
            className={"flex w-full items-center gap-2 bg-red-600 px-3 py-2.5 text-left text-[15px] font-black leading-tight text-white " + (messagesOpen ? "" : "animate-[alt-alert_0.9s_ease-in-out_infinite]")}>
            <Megaphone size={19} className="shrink-0" />
            <span className="truncate">Mensagens para você</span>
            <span className="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-[12px] font-black text-red-700">
              {totalMessages} {totalMessages === 1 ? "mensagem" : "mensagens"}
              {newMessages > 0 ? " · " + newMessages + (newMessages === 1 ? " nova" : " novas") : ""}
            </span>
            <ChevronDown size={19} className={"ml-auto shrink-0 transition-transform " + (messagesOpen ? "rotate-180" : "")} />
          </button>
          {messagesOpen && (
            <div className="divide-y divide-white/5 px-3 pb-2">
              {dueAlert && <article className="py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="min-w-0 flex-1 break-words text-sm font-bold">{dueAlert.title}</h3>
                  <span className="shrink-0 rounded bg-red-500 px-2 py-0.5 text-[10px] font-black text-white">NOVO</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-zinc-300">{dueAlert.text}</p>
                {pix?.pix_key ? <div className="mt-2 rounded-lg bg-black p-2.5">
                  <p className="break-all text-sm text-zinc-200">Chave Pix: <strong>{pix.pix_key}</strong></p>
                  <button type="button" onClick={() => { void navigator.clipboard.writeText(String(pix.pix_key)); toast.success("Chave Pix copiada."); }}
                    className="mt-1.5 inline-flex items-center gap-1.5 rounded bg-[#facc15] px-2.5 py-1.5 text-xs font-bold text-black">
                    <Copy size={13} /> Copiar chave Pix
                  </button>
                  <p className="mt-1.5 text-[11px] text-zinc-500">Confira o nome do recebedor no aplicativo do banco. Na aba Pagamentos tem o QR com o valor exato e o envio do comprovante.</p>
                </div> : <p className="mt-1 text-xs text-zinc-400">A chave Pix ainda não foi configurada pela academia; fale na recepção.</p>}
                <button type="button" onClick={() => { rememberRead([billingAlertReadKey(dueAlert.bill.id, dueAlert.days)]); toast.success("Aviso lido. Se não pagar, ele volta amanhã."); }}
                  className="mt-2 inline-flex items-center gap-1.5 rounded bg-emerald-500 px-3 py-2 text-sm font-black text-black">
                  <Check size={16} /> Li, fechar
                </button>
              </article>}
              {messages.map(messageArticle)}
              {totalMessages > 1 && <button type="button"
                onClick={() => {
                  if (dueAlert) rememberRead([billingAlertReadKey(dueAlert.bill.id, dueAlert.days)]);
                  void markMessagesRead(messages.map((a) => a.id));
                  if (!messages.length) toast.success("Avisos marcados como lidos.");
                }}
                className="my-2 inline-flex w-full items-center justify-center gap-1.5 rounded bg-emerald-500 px-3 py-2.5 text-sm font-black text-black">
                <Check size={16} /> Li todas as mensagens
              </button>}
            </div>
          )}
        </section>}
      </>;
    })()}
  </div>;
}

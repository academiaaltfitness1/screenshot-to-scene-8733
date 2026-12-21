import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BadgePercent, LogOut, Megaphone, Mic, Music, Unlock, X } from "lucide-react";
import { toast } from "sonner";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
const shark = sharkAsset.url;
import { useStaff, settingsQuery } from "@/hooks/use-staff";
import { MODULES, SHORTCUTS, TOOLBAR, isFinancialModule } from "@/lib/modules";
import { AppMenuBar } from "./AppMenuBar";
import { cn } from "@/lib/utils";
import { lockDesktopSession } from "@/lib/desktop-session";
import { signOutApp } from "@/lib/app-session";
import { BirthdayEntryPrompt, GymMessages, GymVoiceMiniControl } from "@/components/app/GymMessages";
import { OfflineMode } from "@/components/app/OfflineMode";
import { GymMusicHost, GymMusicRemote } from "@/components/app/GymMusic";
import { VoiceAssistant } from "@/components/app/VoiceAssistant";
import { AbsenceAutomation } from "@/components/app/AbsenceAutomation";
import { broadcastRefresh, markRemoteRefresh, onSyncEvent, startAdminSync } from "@/lib/admin-sync";
import { openStudentScreen, prefetchStudentScreen } from "@/lib/tela-aluno";
import { releaseTurnstileSmart, warmAgentProbe } from "@/lib/turnstile-release";

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    lockDesktopSession();
    await signOutApp("principal");
    navigate({ to: "/auth", replace: true });
  };
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="tabular-nums">
      {now.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })} ·{" "}
      {now.toLocaleTimeString("pt-BR")}
    </span>
  );
}

export function AppShell() {
  useEffect(() => {
    if (window.location.hostname.startsWith("preview--")) {
      window.location.replace("https://screenshot-to-scene-8733.lovable.app" + window.location.pathname);
    }
  }, []);
  const { staff, can } = useStaff();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Aparelhos linkados: alteracao feita num aparelho (ex.: celular do
  // administrador) atualiza as telas dos outros (recepcao) sem recarregar,
  // e vice-versa. Os dados continuam no banco; aqui so vai o aviso.
  useEffect(() => {
    startAdminSync();
    let lastRemoteAt = 0;
    const offRefresh = onSyncEvent("refresh", () => {
      const now = Date.now();
      if (now - lastRemoteAt < 1000) return;
      lastRemoteAt = now;
      markRemoteRefresh();
      void queryClient.invalidateQueries();
    });
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "invalidate") broadcastRefresh();
    });
    return () => { offRefresh(); unsubscribe(); };
  }, [queryClient]);
  const signOut = useSignOut();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { data: settings } = useQuery(settingsQuery);
  const [releasingTurnstile, setReleasingTurnstile] = useState(false);
  const [showMessages, setShowMessages] = useState(false);
  const [showVoice, setShowVoice] = useState(false);
  // Espelho da voz: comando falado no celular do administrador abre a
  // barrinha aqui na recepção também, com a mesma tela ao mesmo tempo.
  useEffect(() => {
    const onMirror = () => setShowVoice(true);
    window.addEventListener("alt-voice-mirror-open", onMirror);
    return () => window.removeEventListener("alt-voice-mirror-open", onMirror);
  }, []);
  const [showMusic, setShowMusic] = useState(false);

  useEffect(() => { prefetchStudentScreen(); warmAgentProbe(); }, []);

  // Uma tela de cada vez, sem empilhar: o agente de voz pediu outra tela,
  // fecha mensagens/música que estavam na frente (menos a que vai abrir).
  useEffect(() => {
    const onCloseOverlays = (event: Event) => {
      const keep = (event as CustomEvent<{ keep?: string }>).detail?.keep;
      if (keep !== "mensagens") setShowMessages(false);
      if (keep !== "musica") setShowMusic(false);
    };
    window.addEventListener("alt-close-overlays", onCloseOverlays);
    return () => window.removeEventListener("alt-close-overlays", onCloseOverlays);
  }, []);
  const openMessages = () => { setShowMusic(false); setShowMessages(true); };
  const openMusic = () => { setShowMessages(false); setShowMusic(true); };
  // Maximizar no player pequenininho abre a tela inteira de Música
  // (playlists e tudo); fechar ela volta ao player pequenininho.
  useEffect(() => {
    const onOpenMusic = () => { setShowMessages(false); setShowMusic(true); };
    window.addEventListener("alt-open-music", onOpenMusic);
    return () => window.removeEventListener("alt-open-music", onOpenMusic);
  }, []);

  const releaseTurnstile = async () => {
    if (releasingTurnstile) return;
    setReleasingTurnstile(true);
    try {
      // Na recepção: caminho de sempre, comando direto ao agente e janela
      // única da tela do aluno no monitor 2. Em outro aparelho (celular do
      // administrador): pedido para a recepção liberar, sem abrir tela de
      // câmera aqui e sem pedir agente local neste aparelho.
      const result = await releaseTurnstileSmart(() => {
        if (!openStudentScreen()) toast.warning("O Chrome bloqueou a janela da tela do aluno. Permita janelas pop-up para este site e clique em LIBERAR CATRACA de novo.", { duration: 3000 });
      });
      if (result.mode === "remote" && !result.confirmed) {
        toast.warning("Pedido enviado, mas a recepção ainda não confirmou. Confira o computador e o agente da recepção ligados.", { duration: 5000 });
      } else {
        toast.success(result.mode === "remote" ? "Catraca liberada pela recepção." : "Catraca liberada.", { duration: 2000 });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível liberar a catraca.", { duration: 4000 });
    } finally {
      setReleasingTurnstile(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const m = /^F(\d{1,2})$/.exec(e.key);
      if (m) {
        const idx = Number(m[1]) - 1;
        const key = SHORTCUTS[idx];
        if (!key) return;
        e.preventDefault();
        if (!can(key)) {
          toast.error(isFinancialModule(key) ? "Sem permissão para esta função." : `Sem permissão para ${MODULES[key].title}`);
          return;
        }
        navigate({ to: MODULES[key].path });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [can, navigate]);

  if (pathname === "/admin-mobile") return (
    <div className="min-h-screen bg-[#080808]">
      {staff && <AbsenceAutomation userId={staff.userId} toleranceDays={Number(settings?.tolerance_days ?? 0)} />}
      <Outlet />
    </div>
  );

  const agentOnline =
    settings?.agent_last_seen && Date.now() - new Date(settings.agent_last_seen).getTime() < 3 * 60_000;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      {/* Cabeçalho */}
      <header className="bg-chrome-gradient text-chrome-foreground">
        <div className="flex items-center gap-2 px-3 py-1">
          <img src={shark} alt="Mascote ALT FITNESS" className="h-8 w-8 object-contain drop-shadow" />
          <div className="leading-tight">
            <h1 className="text-lg font-extrabold leading-none tracking-wide">
              ACADEMIA <span className="text-accent">ALT FITNESS</span>
            </h1>
            <p className="text-[9px] uppercase tracking-[0.2em] opacity-70">Sistema de Gestão</p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-xs opacity-80 md:block">
              <Clock />
            </div>
            <div className="flex flex-wrap justify-end gap-1.5">
            <button
              type="button"
              onClick={releaseTurnstile}
              disabled={!can("catraca") || releasingTurnstile}
              title={!can("catraca") ? "Sem permissão para liberar a catraca" : !agentOnline ? "Agente sem sinal — clique para tentar comunicação direta" : "Liberar a catraca remotamente"}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border-2 border-yellow-200 bg-yellow-400 px-3 py-1 text-sm font-black text-black shadow-lg transition hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Unlock className="h-4 w-4" />
              {releasingTurnstile ? "ENVIANDO..." : "LIBERAR CATRACA"}
            </button>
            {staff?.isAdmin && (
              <button
                type="button"
                onClick={() => setShowVoice(true)}
                title="Agente de voz: fale o comando (vencimentos, buscas, cadastro, treino)"
                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border-2 border-yellow-200 bg-black/40 px-3 py-1 text-sm font-black text-yellow-300 shadow transition hover:bg-black/60"
              >
                <Mic className="h-4 w-4" /> VOZ
              </button>
            )}
            <button
              type="button"
              onClick={openMusic}
              title="Música tocando na academia: ver, trocar e volume"
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border-2 border-white/40 bg-black/40 px-3 py-1 text-sm font-black text-white shadow transition hover:bg-black/60"
            >
              <Music className="h-4 w-4" /> MÚSICA
            </button>
            {can("comunicados") && (
              <button
                type="button"
                onClick={() => navigate({ to: "/comunicados" })}
                title="Publicar promoção, vídeo, foto ou texto no ALT Aluno"
                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border-2 border-yellow-200/70 bg-black/40 px-3 py-1 text-sm font-black text-yellow-300 shadow transition hover:bg-black/60"
              >
                <BadgePercent className="h-4 w-4" /> PROMOÇÕES
              </button>
            )}
            <button
              type="button"
              onClick={openMessages}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border-2 border-white/40 bg-black/40 px-3 py-1 text-sm font-black text-white shadow transition hover:bg-black/60"
            >
              <Megaphone className="h-4 w-4" /> MENSAGENS
            </button>
            </div>
          </div>
        </div>
        <div className="h-0.5 bg-accent" />
      </header>

      {/* Sempre montado (oculto quando fechado) para os horários fixos e o
          anúncio automático continuarem funcionando com o painel fechado. */}
      <div className={showMessages ? "fixed inset-0 z-50 overflow-auto bg-black/60 p-4" : "hidden"} onClick={(e) => { if (e.target === e.currentTarget) setShowMessages(false); }}>
        <div className="mx-auto max-w-4xl">
          <GymMessages defaultOpen onClose={() => setShowMessages(false)} />
        </div>
      </div>

      {showMusic && (
        <div className="fixed inset-0 z-50 overflow-auto bg-black/60 p-4">
          <div className="mx-auto max-w-xl rounded-2xl border border-white/10 bg-[#111] p-4 text-white">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-extrabold">Música tocando na academia</h2>
              <button type="button" onClick={() => setShowMusic(false)} aria-label="Minimizar: voltar ao player pequenininho" title="Minimizar: voltar ao player pequenininho"
                className="rounded-lg border border-white/20 p-2"><X className="h-4 w-4" /></button>
            </div>
            <p className="mb-3 text-sm text-zinc-400">
              Aqui você vê a música que está tocando lá, troca, coloca outra e aumenta o volume —
              igual no celular e na recepção. Quem clicar muda, na hora.
            </p>
            <GymMusicRemote byName={staff?.name ?? "Recepção"} />
          </div>
        </div>
      )}

      <VoiceAssistant open={showVoice} onClose={() => setShowVoice(false)} />
      {/* Ausência de 7 dias: o próprio ALT identifica e avisa o aluno no
          aplicativo dele, sem campo para o professor. */}
      {staff && <AbsenceAutomation userId={staff.userId} toleranceDays={Number(settings?.tolerance_days ?? 0)} />}
      <OfflineMode />
      {/* Música da academia: toca neste computador (recepção) e obedece ao celular de qualquer professor/administrador. */}
      <GymMusicHost />
      <BirthdayEntryPrompt />
      {/* Controle pequeno enquanto a voz fala com o painel minimizado. */}
      <GymVoiceMiniControl hidden={showMessages} />

      <AppMenuBar onOpenMessages={openMessages} />

      {/* Barra de atalhos com ícones */}
      <nav className="bg-toolbar-gradient border-b border-border">
        <div className="flex gap-0.5 overflow-x-auto px-1.5 py-1">
          {TOOLBAR.filter((key) => !isFinancialModule(key) || can(key)).map((key) => {
            const mod = MODULES[key];
            const Icon = mod.icon;
            const allowed = can(key);
            const active = pathname.startsWith(mod.path);
            return (
              <button
                key={key}
                type="button"
                disabled={!allowed}
                title={allowed ? mod.title : `${mod.title} (sem permissão)`}
                onClick={() => navigate({ to: mod.path })}
                className={cn(
                  "group flex shrink-0 items-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-[12px] font-semibold text-secondary-foreground transition",
                  "hover:border-border hover:bg-card hover:shadow-tile disabled:cursor-not-allowed disabled:opacity-35",
                  active && "border-primary/40 bg-card shadow-tile",
                )}
              >
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded bg-shark-gradient text-primary-foreground shadow-tile transition group-hover:scale-105",
                    key === "catraca" && "bg-accent text-accent-foreground",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
                {mod.label}
                {mod.fkey && <span className="text-[9px] font-bold tabular-nums opacity-60">{mod.fkey}</span>}
              </button>
            );
          })}
          <button
            type="button"
            onClick={signOut}
            className="group flex shrink-0 items-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-[12px] font-semibold text-secondary-foreground transition hover:border-border hover:bg-card hover:shadow-tile"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded bg-destructive text-destructive-foreground shadow-tile">
              <LogOut className="h-4 w-4" />
            </span>
            Sair
          </button>
        </div>
      </nav>

      <main className="relative min-h-0 flex-1 overflow-hidden">
        <Outlet />
      </main>

      {/* Rodapé */}
      <footer className="flex flex-wrap items-center gap-x-5 gap-y-0 border-t border-border bg-toolbar-gradient px-3 py-0.5 text-[11px] text-muted-foreground">
        <span>
          Funcionário: <strong className="text-foreground">{staff?.name ?? "…"}</strong>
          {staff?.cargo ? ` · ${staff.cargo}` : ""}
          {staff?.isAdmin ? " · Administrador" : ""}
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn("h-2 w-2 rounded-full", agentOnline ? "bg-success" : "bg-muted-foreground/50")} />
          Agente da catraca: {agentOnline ? "conectado" : "sem sinal"}
        </span>
        <span className="ml-auto">Pressione F1 a F12 para abrir os módulos · Esc fecha a janela</span>
      </footer>
    </div>
  );
}

import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LogOut, Megaphone, Unlock, X } from "lucide-react";
import { toast } from "sonner";
import sharkAsset from "@/assets/alt-mascote.webp.asset.json";
const shark = sharkAsset.url;
import { supabase } from "@/integrations/supabase/client";
import { useStaff, settingsQuery } from "@/hooks/use-staff";
import { MODULES, SHORTCUTS, TOOLBAR } from "@/lib/modules";
import { AppMenuBar } from "./AppMenuBar";
import { cn } from "@/lib/utils";
import { lockDesktopSession } from "@/lib/desktop-session";
import { BirthdayEntryPrompt, GymMessages } from "@/components/app/GymMessages";
import { OfflineMode } from "@/components/app/OfflineMode";

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    lockDesktopSession();
    await supabase.auth.signOut();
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
  const navigate = useNavigate();
  const signOut = useSignOut();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { data: settings } = useQuery(settingsQuery);
  const [releasingTurnstile, setReleasingTurnstile] = useState(false);
  const [showMessages, setShowMessages] = useState(false);

  const releaseTurnstile = async () => {
    if (releasingTurnstile) return;
    try { const d = await (window as any).getScreenDetails?.(); const ext = d?.screens?.find((x: any) => !x.isPrimary) || d?.screens?.[1]; const feat = ext ? `popup=yes,left=${ext.availLeft},top=${ext.availTop},width=${ext.availWidth},height=${ext.availHeight}` : "popup=yes"; const w = window.open("/catraca?tela=aluno", "alt-tela-aluno", feat); w?.focus(); window.setTimeout(() => { try { void w?.document?.documentElement?.requestFullscreen?.().catch(() => {}); } catch { /* a propria tela do aluno tenta ao abrir/no primeiro toque */ } }, 900); } catch { try { window.open("/catraca?tela=aluno", "alt-tela-aluno", "popup=yes"); } catch {} }
    setReleasingTurnstile(true);
    try {
      const response = await fetch("http://127.0.0.1:3001/liberar", {
        method: "POST",
        cache: "no-store",
      });
      const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) {
        throw new Error(result.message || "O agente local não conseguiu enviar o comando à catraca.");
      }
      toast.success("Comando de liberação enviado.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível comunicar com o agente local.");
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
          toast.error(`Sem permissão para ${MODULES[key].title}`);
          return;
        }
        navigate({ to: MODULES[key].path });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [can, navigate]);

  if (pathname === "/admin-mobile") return <div className="min-h-screen bg-[#080808]"><Outlet /></div>;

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
            <div className="flex gap-1.5">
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
            <button
              type="button"
              onClick={() => setShowMessages(true)}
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
      <div className={showMessages ? "fixed inset-0 z-50 overflow-auto bg-black/60 p-4" : "hidden"}>
        <div className="mx-auto max-w-4xl">
          <GymMessages defaultOpen onClose={() => setShowMessages(false)} />
        </div>
      </div>

      <OfflineMode />
      <BirthdayEntryPrompt />

      <AppMenuBar />

      {/* Barra de atalhos com ícones */}
      <nav className="bg-toolbar-gradient border-b border-border">
        <div className="flex gap-0.5 overflow-x-auto px-1.5 py-1">
          {TOOLBAR.map((key) => {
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

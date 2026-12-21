import { useNavigate } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { X, Lock } from "lucide-react";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { MODULE_WINDOW_BACKDROP_CLASS, MODULE_WINDOW_OVERLAY_CLASS } from "@/lib/window-layout";
import { useStaff } from "@/hooks/use-staff";
import { cn } from "@/lib/utils";

interface Props {
  module: ModuleKey;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  adminOnly?: boolean;
  /** Janela grande centralizada sobre o fundo visivel (nao tela toda),
   *  para telas de trabalho que precisam de espaco, como Alunos.
   *  No celular continua tela cheia. */
  overlay?: boolean;
}

export function ModuleWindow({ module, children, actions, className, adminOnly, overlay }: Props) {
  const mod = MODULES[module];
  const Icon = mod.icon;
  const navigate = useNavigate();
  const { can, staff, isLoading } = useStaff();
  const allowed = adminOnly ? !!staff?.isAdmin : can(module);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector("[role='dialog']")) return;
      navigate({ to: "/painel" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  const close = () => navigate({ to: "/painel" });

  return (
    <div
      className={overlay ? MODULE_WINDOW_BACKDROP_CLASS : "h-full p-1.5"}
      // Clicar no fundo visivel em volta fecha a janela e volta ao painel,
      // igual ao X e ao Esc. Clique dentro da janela nao fecha.
      onMouseDown={overlay ? (e) => { if (e.target === e.currentTarget) close(); } : undefined}
    >
      <section
        className={cn(
          "flex h-full w-full flex-col overflow-hidden rounded-lg border border-primary-deep/30 bg-card shadow-window",
          overlay && cn(MODULE_WINDOW_OVERLAY_CLASS, "shadow-2xl ring-1 ring-black/30"),
          className,
        )}
      >
        <header className={cn("bg-window-title flex items-center gap-2 px-2.5 py-1 text-primary-foreground", overlay && "px-4 py-2")}>
          <Icon className={overlay ? "h-5 w-5" : "h-4 w-4"} />
          <h2 className={cn("text-sm font-bold tracking-wide", overlay && "text-base")}>
            {mod.title}
            {mod.fkey && <span className="ml-2 text-xs font-semibold opacity-75">[{mod.fkey}]</span>}
          </h2>
          <div className="ml-auto flex items-center gap-2">{allowed && actions}</div>
          <button
            type="button"
            aria-label="Fechar janela"
            title="Fechar janela (Esc)"
            onClick={close}
            className="ml-2 flex h-8 w-8 shrink-0 items-center justify-center rounded bg-destructive/90 text-destructive-foreground hover:bg-destructive"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">
          {isLoading ? (
            <div className="p-8 text-sm text-muted-foreground">Carregando…</div>
          ) : allowed ? (
            children
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center">
              <Lock className="h-10 w-10 text-muted-foreground" />
              <p className="text-lg font-semibold">Acesso não liberado</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Peça ao administrador para liberar o módulo “{mod.title}” no Cadastro de Funcionários.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ExternalLink, Music, RefreshCw } from "lucide-react";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/parceiros")({
  head: () => ({
    meta: [
      { title: "Check-ins Parceiros — ALT FITNESS" },
      { name: "description", content: "Wellhub, TotalPass, Gurupass e YouTube Music dentro do ALT FITNESS." },
    ],
  }),
  component: ParceirosPage,
});

const APPS = [
  { id: "wellhub", label: "Wellhub (Gympass)", url: "https://partners.gympass.com/validation/academia-alt-fitness" },
  { id: "totalpass", label: "TotalPass", url: "https://booking.totalpass.com.br" },
  { id: "gurupass", label: "Gurupass", url: "https://parceiros.gurupass.com.br" },
  { id: "youtube-music", label: "YouTube Music", url: "https://music.youtube.com" },
] as const;

function ParceirosPage() {
  const [active, setActive] = useState<(typeof APPS)[number]["id"]>("wellhub");
  const [reloadKey, setReloadKey] = useState(0);
  const current = APPS.find((a) => a.id === active)!;

  const openFixedTab = () => {
    // Aba fixa reutilizada: clicar de novo volta para a mesma aba, sem abrir várias.
    window.open(current.url, `alt-${current.id}`);
  };

  return (
    <ModuleWindow module="parceiros">
      <div className="flex h-full flex-col">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-toolbar-gradient px-2 py-1.5">
          {APPS.map((app) => (
            <Button
              key={app.id}
              size="sm"
              variant={active === app.id ? "accent" : "outline"}
              onClick={() => setActive(app.id)}
            >
              {app.id === "youtube-music" && <Music className="h-4 w-4" />}
              {app.label}
            </Button>
          ))}
          <div className="ml-auto flex gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setReloadKey((k) => k + 1)}>
              <RefreshCw className="h-4 w-4" /> Recarregar
            </Button>
            <Button size="sm" variant="accent" onClick={openFixedTab}>
              <ExternalLink className="h-4 w-4" /> Abrir {current.label}
            </Button>
          </div>
        </div>
        <p className="border-b border-border px-2.5 py-1 text-xs text-muted-foreground">
          Valide os check-ins aqui dentro. Se algum aplicativo ficar em branco, é bloqueio do próprio site para abrir
          dentro de outro sistema: clique em <strong>Abrir {current.label}</strong> e ele abre sempre na mesma aba fixa.
        </p>
        <div className="relative min-h-0 flex-1 bg-white">
          {APPS.map((app) => (
            <iframe
              key={`${app.id}-${app.id === active ? reloadKey : 0}`}
              title={app.label}
              src={app.url}
              className={cn("absolute inset-0 h-full w-full border-0", active !== app.id && "hidden")}
              allow="autoplay; encrypted-media; clipboard-read; clipboard-write"
            />
          ))}
        </div>
      </div>
    </ModuleWindow>
  );
}

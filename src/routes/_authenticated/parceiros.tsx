import { createFileRoute } from "@tanstack/react-router";
import { BadgeCheck, ExternalLink, Music } from "lucide-react";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/parceiros")({
  head: () => ({
    meta: [
      { title: "Check-ins Parceiros — ALT FITNESS" },
      { name: "description", content: "Abrir Wellhub, TotalPass, Gurupass e YouTube Music a partir do ALT FITNESS." },
    ],
  }),
  component: ParceirosPage,
});

const APPS = [
  {
    id: "wellhub",
    label: "Wellhub (Gympass)",
    hint: "Validar check-in",
    url: "https://partners.gympass.com/validation/academia-alt-fitness",
  },
  {
    id: "totalpass",
    label: "TotalPass",
    hint: "Validar check-in",
    url: "https://booking.totalpass.com/br",
  },
  {
    id: "gurupass",
    label: "Gurupass",
    hint: "Validar check-in",
    url: "https://parceiros.gurupass.com.br",
  },
  {
    id: "youtube-music",
    label: "YouTube Music",
    hint: "Música da academia",
    url: "https://music.youtube.com",
  },
] as const;

function ParceirosPage() {
  const openFixedTab = (app: (typeof APPS)[number]) => {
    // Aba fixa reutilizada: clicar de novo volta para a mesma aba já aberta
    // e logada, sem abrir várias abas do mesmo aplicativo.
    window.open(app.url, `alt-${app.id}`);
  };

  return (
    <ModuleWindow module="parceiros" overlay>
      <div className="mx-auto grid max-w-4xl gap-2 p-3">
        <p className="text-sm text-muted-foreground">
          A validação é feita no site de cada parceiro. Clique no aplicativo: ele abre na aba de cima do navegador,
          sempre na <strong>mesma aba fixa</strong> e já logado. Depois é só voltar para a aba do ALT FITNESS.
        </p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {APPS.map((app) => (
            <Button
              key={app.id}
              variant="outline"
              className="h-20 flex-col items-start justify-center gap-0.5 px-4 text-left"
              onClick={() => openFixedTab(app)}
            >
              <span className="flex items-center gap-2 text-lg font-extrabold">
                {app.id === "youtube-music" ? <Music className="h-5 w-5 text-primary" /> : <BadgeCheck className="h-5 w-5 text-primary" />}
                {app.label}
                <ExternalLink className="h-4 w-4 opacity-60" />
              </span>
              <span className="text-xs font-normal text-muted-foreground">{app.hint} — abre na aba de cima</span>
            </Button>
          ))}
        </div>
      </div>
    </ModuleWindow>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { PartnerCheckins } from "@/components/app/PartnerCheckins";
import { GymMusicRemote } from "@/components/app/GymMusic";
import { useStaff } from "@/hooks/use-staff";

export const Route = createFileRoute("/_authenticated/parceiros")({
  head: () => ({
    meta: [
      { title: "Check-ins Parceiros — ALT FITNESS" },
      {
        name: "description",
        content: "Validar check-ins Wellhub, TotalPass e Gurupass e controlar a música da academia pelo ALT FITNESS.",
      },
    ],
  }),
  component: ParceirosPage,
});

function ParceirosPage() {
  const { staff } = useStaff();
  const name = staff?.name ?? "Recepção";
  return (
    <ModuleWindow module="parceiros" overlay>
      <div className="mx-auto grid max-w-4xl gap-4 p-3">
        <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <h2 className="mb-3 text-lg font-extrabold text-white">Check-ins dos parceiros</h2>
          <PartnerCheckins validatorName={name} />
        </section>
        <section>
          <h2 className="mb-2 text-lg font-extrabold">Música da academia</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            A música toca neste computador da recepção e qualquer professor ou o administrador troca
            pelo celular — quem clicar muda, e ao abrir já vê o que está tocando. Na primeira vez,
            toque em "Ligar a música neste computador".
          </p>
          <GymMusicRemote byName={name} />
        </section>
      </div>
    </ModuleWindow>
  );
}

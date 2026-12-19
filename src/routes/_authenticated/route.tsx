import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/shell/AppShell";
import { isDesktopSessionUnlocked, lockDesktopSession } from "@/lib/desktop-session";
import { activateAppSession } from "@/lib/app-session";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // Sessão válida já entra direto: expandir/recarregar a tela não pede
    // a senha de novo. Sair pelo botão Sair encerra a sessão.
    // Vindo do ALT Aluno/Professor, restaura a sessão do ALT principal
    // guardada neste aparelho em vez de cair no aplicativo errado.
    await activateAppSession("principal");
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      lockDesktopSession();
      throw redirect({ to: "/auth" });
    }
    if (data.user.app_metadata?.["kind"] === "student") throw redirect({ to: "/aluno" });
    const [{ data: roles }, { data: profile }] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", data.user.id),
      supabase.from("profiles").select("active").eq("id", data.user.id).maybeSingle(),
    ]);
    // Fail closed: an absent, inactive, or unreadable profile must never enter the staff area.
    if (!roles?.length || !profile || profile.active !== true) throw redirect({ to: "/auth" });
  },
  component: AppShell,
});

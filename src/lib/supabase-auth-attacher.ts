import { createMiddleware } from "@tanstack/react-start";
import { supabase } from "@/lib/supabase-app";

// Anexa o token do aplicativo aberto (principal, professor ou aluno),
// nunca o token guardado de outro aplicativo.
export const attachSupabaseAuth = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return next({ headers: token ? { Authorization: `Bearer ${token}` } : {} });
  },
);

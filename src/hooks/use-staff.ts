import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase-app";
import type { ModuleKey } from "@/lib/modules";
import { resolvePixKey } from "@/lib/pix-key";

export interface StaffInfo {
  userId: string;
  email: string;
  name: string;
  cargo: string;
  isAdmin: boolean;
  isStaff: boolean;
  permissions: string[];
}

export const staffQuery = queryOptions({
  queryKey: ["staff-me"],
  queryFn: async (): Promise<StaffInfo | null> => {
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user) return null;
    const [profile, roles, perms] = await Promise.all([
      supabase.from("profiles").select("full_name, cargo, active").eq("id", user.id).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", user.id),
      supabase.from("employee_permissions").select("module").eq("user_id", user.id),
    ]);
    // Fail closed: any query error or missing/inactive profile denies staff access.
    if (profile.error) throw profile.error;
    if (roles.error) throw roles.error;
    if (perms.error) throw perms.error;
    if (!profile.data || profile.data.active !== true) return null;
    const roleList = (roles.data ?? []).map((r) => r.role);
    const isAdmin = roleList.includes("admin");
    const isStaff = roleList.includes("staff");
    if (!isAdmin && !isStaff) return null;
    return {
      userId: user.id,
      email: user.email ?? "",
      name: profile.data.full_name || user.email || "Usuário",
      cargo: profile.data.cargo ?? "",
      isAdmin,
      isStaff,
      permissions: (perms.data ?? []).map((p) => p.module),
    };
  },
  staleTime: 60_000,
});

export function useStaff() {
  const q = useQuery(staffQuery);
  const staff = q.data ?? null;
  const can = (key: ModuleKey) => !!staff && (staff.isAdmin || (staff.isStaff && staff.permissions.includes(key)));
  return { staff, can, isLoading: q.isLoading };
}

export const settingsQuery = queryOptions({
  queryKey: ["settings"],
  queryFn: async () => {
    const { data, error } = await supabase.from("settings").select("*").eq("id", 1).maybeSingle();
    if (error) throw error;
    // Chave Pix já salva como padrão: campo vazio no banco mostra a
    // chave da academia (editável em Utilitários → Sistema → Financeiro).
    return data ? { ...data, pix_key: resolvePixKey(data.pix_key) } : data;
  },
  // Keep the desktop footer's agent heartbeat current without requiring a manual F5.
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
});

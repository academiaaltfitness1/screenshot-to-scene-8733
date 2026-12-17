import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_ANON_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Configuração pública do Supabase ausente no servidor.");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}


async function hashPin(pin: string) {
  const { randomBytes, scryptSync } = await import("node:crypto");
  const salt = randomBytes(16);
  return salt.toString("hex") + ":" + scryptSync(pin, salt, 64).toString("hex");
}
async function verifyPin(pin: string, stored: string) {
  const { scryptSync, timingSafeEqual } = await import("node:crypto");
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
const isProfessorCargo = (cargo: string) => /professor/i.test(cargo);
/** Professor e administrador: uma senha so (6 digitos) vale para o
 *  sistema e para a catraca, com acesso ilimitado. */
const hasCatracaPassword = (cargo: string, admin?: boolean) => isProfessorCargo(cargo) || !!admin;
async function technicalPassword() {
  const { randomBytes } = await import("node:crypto");
  return randomBytes(48).toString("base64url");
}

/** Login by choosing a name from the team list: the e-mail never leaves the server. */
export const staffSignIn = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ userId: z.string().uuid(), password: z.string().min(1).max(200) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [profile, roles] = await Promise.all([
      supabaseAdmin.from("profiles").select("active").eq("id", data.userId).maybeSingle(),
      supabaseAdmin.from("user_roles").select("role").eq("user_id", data.userId),
    ]);
    if (profile.error || roles.error) {
      return { ok: false as const, error: "Não foi possível validar o acesso da equipe. Tente novamente." };
    }
    if (!profile.data || profile.data.active !== true || !(roles.data ?? []).some((row) => row.role === "admin" || row.role === "staff")) {
      return { ok: false as const, error: "Usuário inativo ou sem permissão de equipe." };
    }
    const { data: u, error: userError } = await supabaseAdmin.auth.admin.getUserById(data.userId);
    if (userError) return { ok: false as const, error: "Usuário não encontrado." };
    const email = u.user?.email;
    if (!email) return { ok: false as const, error: "Usuário não encontrado." };
    const pinHash = (u.user?.app_metadata as { pin_hash?: string } | undefined)?.pin_hash;
    if (pinHash) {
      if (!(await verifyPin(data.password, pinHash))) return { ok: false as const, error: "Senha incorreta." };
      const { data: link, error: linkError } = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
      const tokenHash = link.properties?.hashed_token;
      if (!tokenHash || linkError) return { ok: false as const, error: "Não foi possível entrar agora. Tente novamente." };
      const { data: s, error } = await publicClient().auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
      if (error || !s.session) return { ok: false as const, error: "Não foi possível entrar agora. Tente novamente." };
      return { ok: true as const, access_token: s.session.access_token, refresh_token: s.session.refresh_token };
    }
    const { data: s, error } = await publicClient().auth.signInWithPassword({ email, password: data.password });
    if (error || !s.session) return { ok: false as const, error: "Senha incorreta." };
    return { ok: true as const, access_token: s.session.access_token, refresh_token: s.session.refresh_token };
  });

async function assertAdmin(context: { supabase: ReturnType<typeof publicClient>; userId: string }) {
  const { data, error } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
  if (error) throw new Error("Não foi possível validar a permissão de administrador.");
  if (!data) throw new Error("Somente o administrador pode fazer isso.");
}

const MODULE_KEYS = [
  "alunos", "matriculas", "frequencia", "turmas", "funcionarios", "produtos", "vendas", "receber",
  "pagar", "caixa", "avaliacao", "treinos", "sistema", "backup", "catraca", "relatorios", "comunicados",
] as const;


const SENHA_REPETIDA_MSG = "Esta senha já está em uso por outro professor ou administrador. Escolha outra senha de 6 dígitos — cada um precisa de uma senha diferente, senão a catraca reconhece a pessoa errada.";

/** Trava: dois professores nao podem ter a mesma senha (sistema/catraca),
 *  nem a senha do professor pode coincidir com a senha da catraca ou a
 *  matricula de um aluno, senao o teclado de senhas reconhece a pessoa
 *  errada. Nao expoe a senha de ninguem na mensagem. */
async function assertProfessorPasswordAvailable(
  supabaseAdmin: any,
  password: string,
  excludeUserId?: string,
) {
  for (let page = 1; page <= 10; page++) {
    const { data: listed, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error("Não foi possível conferir se a senha já está em uso. Tente novamente.");
    const users = listed?.users ?? [];
    for (const u of users) {
      if (excludeUserId && u.id === excludeUserId) continue;
      if ((u.app_metadata as { catraca_password?: string } | undefined)?.catraca_password === password) {
        throw new Error(SENHA_REPETIDA_MSG);
      }
    }
    if (users.length < 1000) break;
  }
  const { data: clash, error: clashError } = await supabaseAdmin
    .from("student_overview")
    .select("id")
    .or(`access_password.eq.${password},matricula.eq.${password}`)
    .limit(1);
  if (clashError) throw new Error("Não foi possível conferir se a senha já está em uso. Tente novamente.");
  if ((clash ?? []).length) {
    throw new Error("Esta senha já está em uso por um aluno (senha da catraca ou matrícula). Escolha outra senha de 6 dígitos, senão a catraca reconhece a pessoa errada.");
  }
}

/** Usado pelo cadastro de alunos: a senha da catraca do aluno nao pode ser
 *  igual a senha de um professor de Funcionarios. */
export const assertCatracaPasswordNotProfessor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ password: z.string().trim().min(1).max(20) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    for (let page = 1; page <= 10; page++) {
      const { data: listed, error } = await (supabaseAdmin as any).auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new Error("Não foi possível conferir se a senha já está em uso. Tente novamente.");
      const users = listed?.users ?? [];
      for (const u of users) {
        if ((u.app_metadata as { catraca_password?: string } | undefined)?.catraca_password === data.password) {
          throw new Error("Esta senha da catraca já está em uso por um professor ou administrador. Escolha outra senha para este aluno, senão a catraca reconhece a pessoa errada.");
        }
      }
      if (users.length < 1000) break;
    }
    return { ok: true };
  });

export const createEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        full_name: z.string().trim().min(2).max(100),
        cargo: z.string().trim().min(1).max(60),
        email: z.string().trim().email().max(200).optional().or(z.literal("")),
        password: z.string().min(6).max(100),
        permissions: z.array(z.enum(MODULE_KEYS)).max(20),
        admin: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    // Professor/administrador: uma senha so (6 digitos) vale para o
    // sistema e para a catraca.
    if (hasCatracaPassword(data.cargo, data.admin) && !/^\d{6}$/.test(data.password)) {
      throw new Error("Professor/administrador: a senha deve ter 6 dígitos — a mesma vale para entrar no sistema e para a catraca.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (hasCatracaPassword(data.cargo, data.admin)) {
      await assertProfessorPasswordAvailable(supabaseAdmin, data.password);
    }
    const email = data.email || `equipe-${crypto.randomUUID().slice(0, 8)}@equipe.altfitness.com.br`;
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: await technicalPassword(),
      email_confirm: true,
      app_metadata: { kind: "staff", pin_hash: await hashPin(data.password), ...(hasCatracaPassword(data.cargo, data.admin) ? { catraca_password: data.password } : {}) },
      user_metadata: { kind: "staff", full_name: data.full_name, cargo: data.cargo },
    });
    if (error || !created.user) throw new Error(error?.message.includes("already") ? "Este e-mail já está cadastrado." : error?.message ?? "Erro ao criar");
    const id = created.user.id;
    try {
      const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
        id, full_name: data.full_name, cargo: data.cargo, email: data.email || null, active: true,
      });
      if (profileError) throw new Error("Perfil: " + profileError.message);

      const { error: roleError } = await supabaseAdmin.from("user_roles").upsert(
        { user_id: id, role: data.admin ? "admin" : "staff" },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
      if (roleError) throw new Error("Permissão de equipe: " + roleError.message);

      if (data.permissions.length) {
        const { error: permissionsError } = await supabaseAdmin.from("employee_permissions").upsert(
          data.permissions.map((m) => ({ user_id: id, module: m })),
          { onConflict: "user_id,module", ignoreDuplicates: true },
        );
        if (permissionsError) throw new Error("Permissões dos módulos: " + permissionsError.message);
      }
      return { id };
    } catch (writeError) {
      const { error: rollbackError } = await supabaseAdmin.auth.admin.deleteUser(id);
      if (rollbackError) console.error("[ALT EQUIPE] Falha ao reverter usuário incompleto:", rollbackError.message);
      console.error("[ALT EQUIPE] Falha ao concluir cadastro:", writeError);
      throw new Error(writeError instanceof Error ? writeError.message : "Não foi possível concluir o cadastro do funcionário.");
    }
  });

export const updateEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        full_name: z.string().trim().min(2).max(100),
        cargo: z.string().trim().min(1).max(60),
        active: z.boolean(),
        password: z.string().min(6).max(100).optional().or(z.literal("")),
        permissions: z.array(z.enum(MODULE_KEYS)).max(20),
        admin: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    const ctx = context as unknown as { userId: string };
    if (data.userId === ctx.userId && (!data.admin || !data.active)) {
      throw new Error("Você não pode remover seu próprio acesso de administrador.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Professor: uma senha so (6 digitos) para sistema e catraca. Professor
    // antigo (cadastrado antes desta regra) precisa preencher a senha uma
    // vez ao salvar, para ela passar a valer tambem na catraca.
    const { data: current } = await supabaseAdmin.auth.admin.getUserById(data.userId);
    const currentMeta = { ...((current.user?.app_metadata ?? {}) as Record<string, unknown>) };
    if (hasCatracaPassword(data.cargo, data.admin)) {
      if (data.password && !/^\d{6}$/.test(data.password)) {
        throw new Error("Professor/administrador: a senha deve ter 6 dígitos — a mesma vale para entrar no sistema e para a catraca.");
      }
      if (!data.password && !currentMeta["catraca_password"]) {
        throw new Error("Professor/administrador: preencha a senha de 6 dígitos (a mesma do sistema) para ela valer também na catraca.");
      }
      const effectivePassword = data.password || String(currentMeta["catraca_password"] ?? "");
      if (/^\d{6}$/.test(effectivePassword)) {
        await assertProfessorPasswordAvailable(supabaseAdmin, effectivePassword, data.userId);
      }
    }
    if (data.password || (!hasCatracaPassword(data.cargo, data.admin) && currentMeta["catraca_password"])) {
      const meta: Record<string, unknown> = { ...currentMeta, kind: "staff" };
      if (data.password) meta["pin_hash"] = await hashPin(data.password);
      if (hasCatracaPassword(data.cargo, data.admin) && data.password) meta["catraca_password"] = data.password;
      if (!hasCatracaPassword(data.cargo, data.admin)) delete meta["catraca_password"];
      const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, {
        password: await technicalPassword(),
        app_metadata: meta,
      });
      if (error) throw new Error(error.message);
    }
    const { error: profileError } = await supabaseAdmin.from("profiles")
      .update({ full_name: data.full_name, cargo: data.cargo, active: data.active }).eq("id", data.userId);
    if (profileError) throw new Error("Perfil: " + profileError.message);
    const { error: deleteRolesError } = await supabaseAdmin.from("user_roles").delete().eq("user_id", data.userId);
    if (deleteRolesError) throw new Error("Não foi possível atualizar o perfil de acesso: " + deleteRolesError.message);
    const { error: roleError } = await supabaseAdmin.from("user_roles").insert({ user_id: data.userId, role: data.admin ? "admin" : "staff" });
    if (roleError) throw new Error("Permissão de equipe: " + roleError.message);
    const { error: deletePermissionsError } = await supabaseAdmin.from("employee_permissions").delete().eq("user_id", data.userId);
    if (deletePermissionsError) throw new Error("Não foi possível atualizar as permissões: " + deletePermissionsError.message);
    if (data.permissions.length) {
      const { error: permissionsError } = await supabaseAdmin.from("employee_permissions").insert(
        data.permissions.map((m) => ({ user_id: data.userId, module: m })),
      );
      if (permissionsError) throw new Error("Permissões dos módulos: " + permissionsError.message);
    }
    return { ok: true };
  });

export const deleteEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ userId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    if (data.userId === (context as unknown as { userId: string }).userId) throw new Error("Você não pode excluir a si mesmo.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

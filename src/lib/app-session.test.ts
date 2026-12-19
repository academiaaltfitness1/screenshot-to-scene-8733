import { beforeEach, describe, expect, it, vi } from "vitest";
import { appAuthStorageKey, appFromPathname, appServiceWorker } from "./app-identity";
import { isStaleChunkError } from "./chunk-error";

const clients = vi.hoisted(() => new Map<string, any>());

vi.mock("@/lib/supabase-app", () => ({
  supabaseForApp: (app: string) => {
    if (!clients.has(app)) {
      const state: { session: any } = { session: null };
      clients.set(app, {
        state,
        auth: {
          getSession: vi.fn(async () => ({ data: { session: state.session } })),
          setSession: vi.fn(async (tokens: { access_token: string; refresh_token: string }) => {
            const kind = tokens.refresh_token.startsWith("aluno") ? "student" : "staff";
            state.session = { ...tokens, user: { id: tokens.refresh_token, app_metadata: { kind } } };
            return { data: { session: state.session }, error: null };
          }),
          signOut: vi.fn(async () => { state.session = null; return { error: null }; }),
        },
      });
    }
    return clients.get(app);
  },
}));

import { activateAppSession, legacySessionOwner, sharedSessionOwner, signOutApp } from "./app-session";

const stored = (refresh: string, kind = "staff") => JSON.stringify({
  access_token: `access-${refresh}`,
  refresh_token: refresh,
  user: { id: refresh, app_metadata: { kind } },
});

beforeEach(() => {
  localStorage.clear();
  clients.clear();
  vi.clearAllMocks();
});

describe("identidade separada dos três aplicativos", () => {
  it("rota, chave de sessão, escopo e cache são próprios", () => {
    expect(appFromPathname("/aluno")).toBe("aluno");
    expect(appFromPathname("/professor")).toBe("professor");
    expect(appFromPathname("/painel")).toBe("principal");
    expect(new Set(["principal", "professor", "aluno"].map((a) => appAuthStorageKey(a as never))).size).toBe(3);
    expect(appServiceWorker("aluno")).toMatchObject({ script: "/sw.js?app=aluno", scope: "/aluno" });
    expect(appServiceWorker("professor")).toMatchObject({ script: "/sw.js?app=professor", scope: "/professor" });
    expect(appServiceWorker("principal").cache).not.toBe(appServiceWorker("aluno").cache);
  });

  it("dono da sessão antiga e da cópia compartilhada", () => {
    expect(legacySessionOwner("student", "principal")).toBe("aluno");
    expect(legacySessionOwner("staff", "professor")).toBe("professor");
    expect(legacySessionOwner("staff", null)).toBe("principal");
    expect(sharedSessionOwner(["principal", "professor"], "professor")).toBe("professor");
    expect(sharedSessionOwner(["principal", "professor"], "aluno")).toBe("principal");
  });

  it("pedaço antigo após publicar é reconhecido para recarregar uma vez", () => {
    expect(isStaleChunkError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
    expect(isStaleChunkError(new Error("Senha incorreta"))).toBe(false);
  });
});

describe("migração sem conflito entre aplicativos", () => {
  it("aluno migra a própria sessão sem tocar na do principal", async () => {
    localStorage.setItem(appAuthStorageKey("principal"), stored("principal-1"));
    localStorage.setItem("alt-sessao-aluno", stored("aluno-1", "student"));
    await expect(activateAppSession("aluno")).resolves.toBe(true);
    expect(clients.get("aluno").auth.setSession).toHaveBeenCalledWith({
      access_token: "access-aluno-1", refresh_token: "aluno-1",
    });
    expect(localStorage.getItem(appAuthStorageKey("principal"))).toBe(stored("principal-1"));
    expect(localStorage.getItem("alt-sessao-aluno")).toBeNull();
  });

  it("mesmo token em principal e professor fica só com o dono", async () => {
    localStorage.setItem("alt-app-ativo", "principal");
    localStorage.setItem("alt-sessao-principal", stored("equipe-1"));
    localStorage.setItem("alt-sessao-professor", stored("equipe-1"));
    await expect(activateAppSession("professor")).resolves.toBe(false);
    expect(localStorage.getItem("alt-sessao-professor")).toBeNull();
    expect(localStorage.getItem("alt-sessao-principal")).toBe(stored("equipe-1"));
    await expect(activateAppSession("principal")).resolves.toBe(true);
  });

  it("sessão antiga de aluno não é consumida pelo principal", async () => {
    localStorage.setItem("sb-projeto-auth-token", stored("aluno-2", "student"));
    await expect(activateAppSession("principal")).resolves.toBe(false);
    expect(localStorage.getItem("sb-projeto-auth-token")).toBe(stored("aluno-2", "student"));
    await expect(activateAppSession("aluno")).resolves.toBe(true);
    expect(localStorage.getItem("sb-projeto-auth-token")).toBeNull();
  });

  it("sair encerra só a sessão daquele aplicativo", async () => {
    await signOutApp("professor");
    expect(clients.get("professor").auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});

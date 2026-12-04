import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";

const ORIGIN = "https://screenshot-to-scene-8733.lovable.app";
let dir = "";
let agent: ChildProcess | null = null;
let localPort = 0;
let countFile = "";

const PRELOAD = `
const cp = require("child_process");
const fs = require("fs");
Object.defineProperty(process, "platform", { value: "win32" });
const realSpawn = cp.spawn;
cp.spawn = function () {
  fs.appendFileSync(process.env.SMAK_COUNT_FILE, "x");
  return realSpawn(process.execPath, ["-e", "console.error('SKO12_DLL_AUSENTE: sk_access.dll nao encontrada'); setTimeout(function(){process.exit(2)}, 30)"], { stdio: ["ignore", "pipe", "pipe"] });
};
cp.execFile = function () {
  const cb = arguments[arguments.length - 1];
  if (typeof cb === "function") setImmediate(function () { cb(null, "", ""); });
  return { on: function () {} };
};
`;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(check: () => Promise<boolean> | boolean, ms = 8000) {
  const startedAt = Date.now();
  while (true) {
    try {
      if (await check()) return;
    } catch {
      // O servidor local pode ainda estar abrindo.
    }
    if (Date.now() - startedAt > ms) throw new Error("tempo esgotado");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function activations() {
  try {
    return readFileSync(countFile, "utf8").length;
  } catch {
    return 0;
  }
}

async function status() {
  const response = await fetch(`http://127.0.0.1:${localPort}/status`);
  return (await response.json()) as {
    sko12?: { ready?: boolean; error?: string | null; error_code?: string | null };
  };
}

beforeAll(async () => {
  localPort = await freePort();
  const unusedPort = await freePort();
  dir = mkdtempSync(path.join(tmpdir(), "agente-sko12-dll-"));
  countFile = path.join(dir, "smak-count.txt");
  writeFileSync(
    path.join(dir, "agente-henry.js"),
    readFileSync(path.resolve("src/agent/agente-henry.js.txt"), "utf8"),
  );
  writeFileSync(path.join(dir, "preload.cjs"), PRELOAD);
  writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({
      system_url: `http://127.0.0.1:${unusedPort}`,
      token: "teste",
      porta_local: localPort,
      allowed_origins: [ORIGIN],
      turnstile_ip: "127.0.0.1",
      turnstile_port: unusedPort,
      sko12_serial_enabled: true,
      sko12_port: "COM11",
    }),
  );
  agent = spawn(process.execPath, ["-r", "./preload.cjs", "agente-henry.js"], {
    cwd: dir,
    stdio: "ignore",
    env: { ...process.env, SMAK_COUNT_FILE: countFile },
  });
}, 15000);

afterAll(() => {
  agent?.kill();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("diagnóstico da biblioteca SMAK ausente", () => {
  it("informa a causa real e não reinicia a cada cinco segundos", async () => {
    await waitFor(async () => (await status()).sko12?.error_code === "sko12_dll_ausente");
    expect(activations()).toBe(1);
    expect((await status()).sko12?.error).toContain("sk_access.dll nao encontrada");

    await new Promise((resolve) => setTimeout(resolve, 5600));
    expect(activations()).toBe(1);
  }, 15000);

  it("o botão de ativação permite tentar de novo depois que a DLL for instalada", async () => {
    const response = await fetch(`http://127.0.0.1:${localPort}/sko12/ativar`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ action: "scrolllock", force: true }),
    });
    const body = (await response.json()) as { error?: string; message?: string };
    expect(response.status).toBe(503);
    expect(body.error).toBe("sko12_dll_ausente");
    expect(body.message).not.toContain("RuntimeException");
    expect(activations()).toBe(2);
  }, 15000);
});

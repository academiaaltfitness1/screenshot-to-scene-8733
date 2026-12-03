import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";

// Simula o Windows e a biblioteca SMAK para conferir quando o agente ativa o SKO-12.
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
  return realSpawn(process.execPath, ["-e", "console.log('SKO12_READY:sk_access.dll'); setInterval(function(){}, 1000)"], { stdio: ["ignore", "pipe", "pipe"] });
};
cp.execFile = function () {
  const cb = arguments[arguments.length - 1];
  if (typeof cb === "function") setImmediate(function () { cb(null, "", ""); });
  return { on: function () {} };
};
`;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

async function waitFor(check: () => Promise<boolean> | boolean, ms = 8000) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > ms) throw new Error("tempo esgotado");
    await new Promise((r) => setTimeout(r, 100));
  }
}

const activations = () => (existsSync(countFile) ? readFileSync(countFile, "utf8").length : 0);

async function sko12Ready(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${localPort}/status`);
    const body = (await res.json()) as { sko12?: { ready?: boolean } };
    return body.sko12?.ready === true;
  } catch {
    return false;
  }
}

function activate(body: Record<string, unknown>) {
  return fetch(`http://127.0.0.1:${localPort}/sko12/ativar`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  localPort = await freePort();
  const unusedPort = await freePort();
  dir = mkdtempSync(path.join(tmpdir(), "agente-sko12-"));
  countFile = path.join(dir, "smak-count.txt");
  writeFileSync(path.join(dir, "agente-henry.js"), readFileSync(path.resolve("src/agent/agente-henry.js.txt"), "utf8"));
  writeFileSync(path.join(dir, "preload.cjs"), PRELOAD);
  writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    system_url: `http://127.0.0.1:${unusedPort}`, token: "teste", porta_local: localPort,
    allowed_origins: [ORIGIN], turnstile_ip: "127.0.0.1", turnstile_port: unusedPort,
    sko12_serial_enabled: true, sko12_port: "COM11",
  }));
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

describe("ativação automática do teclado SKO-12", () => {
  it("ativa o SKO-12 sozinho ao abrir o agente, sem a tela pedir", async () => {
    await waitFor(sko12Ready);
    expect(activations()).toBe(1);
  }, 15000);

  it("abrir a tela Catraca não reinicia a sessão já ativa (o LED não apaga)", async () => {
    const res = await activate({ action: "scrolllock", trigger: "abertura_modulo_catraca" });
    const body = (await res.json()) as { ok?: boolean; already_active?: boolean };
    expect(body.ok).toBe(true);
    expect(body.already_active).toBe(true);
    expect(activations()).toBe(1);
  }, 15000);

  it("o botão Ativar teclado SKO 12 refaz a ativação", async () => {
    const res = await activate({ action: "scrolllock", force: true });
    const body = (await res.json()) as { ok?: boolean; already_active?: boolean };
    expect(body.ok).toBe(true);
    expect(body.already_active).toBe(false);
    expect(activations()).toBe(2);
  }, 15000);
});

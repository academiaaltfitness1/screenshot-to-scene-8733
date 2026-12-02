import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";

// Simula a catraca Henry (TCP) e a nuvem para conferir o comando enviado ao giro.
const ORIGIN = "https://screenshot-to-scene-8733.lovable.app";
let dir = "";
let agent: ChildProcess | null = null;
let turnstile: net.Server;
let cloud: http.Server;
let localPort = 0;
const frames: string[] = [];

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

function decode(buf: Buffer): string[] {
  const out: string[] = [];
  let b = buf;
  while (b.length >= 5) {
    const len = (b[1] ?? 0) | ((b[2] ?? 0) << 8);
    out.push(b.subarray(3, 3 + len).toString("latin1"));
    b = b.subarray(len + 5);
  }
  return out;
}

async function waitFor(check: () => boolean, ms = 8000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("tempo esgotado");
    await new Promise((r) => setTimeout(r, 50));
  }
}

let connected = false;
let turnstileSocket: net.Socket | null = null;

beforeAll(async () => {
  const today = new Date().toISOString().slice(0, 10);
  cloud = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/api/public/agent/sync")) {
      res.end(JSON.stringify({
        settings: { release_seconds: 5, tolerance_days: 5 },
        students: [{ id: "a1", matricula: 123, name: "Aluno Teste", status: "ativo", valid_until: today }],
        commands: [],
      }));
      return;
    }
    res.end("{}");
  });
  const cloudPort = await freePort();
  await new Promise<void>((r) => cloud.listen(cloudPort, "127.0.0.1", r));

  turnstile = net.createServer((sock) => {
    connected = true;
    turnstileSocket = sock;
    sock.on("data", (d) => frames.push(...decode(d)));
  });
  const turnstilePort = await freePort();
  await new Promise<void>((r) => turnstile.listen(turnstilePort, "127.0.0.1", r));

  localPort = await freePort();
  dir = mkdtempSync(path.join(tmpdir(), "agente-"));
  writeFileSync(path.join(dir, "agente-henry.js"), readFileSync(path.resolve("src/agent/agente-henry.js.txt"), "utf8"));
  writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    system_url: `http://127.0.0.1:${cloudPort}`, token: "teste", porta_local: localPort,
    allowed_origins: [ORIGIN], turnstile_ip: "127.0.0.1", turnstile_port: turnstilePort,
    codigo_liberar: "6", codigo_bloquear: "30", segundos_aviso: 3,
  }));
  agent = spawn(process.execPath, ["agente-henry.js"], { cwd: dir, stdio: "ignore" });
  await waitFor(() => connected);
}, 15000);

afterAll(() => {
  agent?.kill();
  turnstile?.close();
  cloud?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("giro da catraca Henry", () => {
  it("liberação pelo computador (SKO 12) usa o comando de abertura direta 4, não o 6", async () => {
    const res = await fetch(`http://127.0.0.1:${localPort}/identificar`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ credential: "123", source: "teclado" }),
    });
    const body = await res.json();
    expect(body.allowed).toBe(true);
    await waitFor(() => frames.length > 0);
    expect(frames[0]).toMatch(/^\d{2}\+REON\+00\+4\]5\][^\]]*\]\}1$/);
  }, 15000);

  it("pedido vindo da própria catraca é respondido com o comando 6 no mesmo índice", async () => {
    frames.length = 0;
    const text = "07+REON+000+0]123]01/12/2026 10:00:00]1]0]";
    const data = Buffer.from(text, "latin1");
    const out = Buffer.alloc(data.length + 5);
    out[0] = 0x02; out[1] = data.length & 0xff; out[2] = (data.length >> 8) & 0xff;
    data.copy(out, 3);
    let cs = (out[1] ?? 0) ^ (out[2] ?? 0);
    for (const byte of data) cs ^= byte;
    out[3 + data.length] = cs; out[4 + data.length] = 0x03;
    turnstileSocket!.write(out);
    await waitFor(() => frames.length > 0);
    expect(frames[0]).toMatch(/^07\+REON\+00\+6\]5\]/);
  }, 15000);
});

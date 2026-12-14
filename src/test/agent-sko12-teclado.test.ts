import { afterAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";

// Simula o Windows para conferir como o agente cuida do scaTeclado.exe do SCA,
// o programa que acende o LED verde do SKO-12.
const ORIGIN = "https://screenshot-to-scene-8733.lovable.app";
const AGENT_SOURCE = readFileSync(path.resolve("src/agent/agente-henry.js.txt"), "utf8");
const RAW_INPUT_SOURCE = readFileSync(path.resolve("src/agent/sko12-rawinput.cs"), "utf8");

const PRELOAD = `
const cp = require("child_process");
const fs = require("fs");
Object.defineProperty(process, "platform", { value: "win32" });
const realSpawn = cp.spawn;
cp.spawn = function (cmd, args, options) {
  fs.appendFileSync(process.env.SPAWN_LOG, JSON.stringify({ cmd: cmd, cwd: options && options.cwd, detached: options && options.detached }) + "\\n");
  return realSpawn(process.execPath, ["-e", "setTimeout(function(){}, 20000)"], { stdio: "ignore" });
};
cp.execFile = function (file) {
  const cb = arguments[arguments.length - 1];
  let stdout = "";
  if (file === "tasklist.exe") {
    stdout = fs.existsSync(process.env.RUNNING_FLAG)
      ? '"scaTeclado.exe","4321","Console","1","9.999 K"'
      : "INFORMACOES: nenhuma tarefa em execucao corresponde aos criterios especificados.";
  }
  if (typeof cb === "function") setImmediate(function () { cb(null, stdout, ""); });
  return { on: function () {} };
};
`;

type Sko12Status = {
  mode?: string;
  exe_path?: string;
  running?: boolean;
  started_by_agent?: boolean;
  already_open?: boolean;
  pid?: number | null;
  error?: string | null;
  error_code?: string | null;
};
type Running = { dir: string; port: number; exe: string; agent: ChildProcess };
const started: Running[] = [];

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

async function waitFor(check: () => Promise<boolean>, ms = 8000) {
  const start = Date.now();
  while (true) {
    try {
      if (await check()) return;
    } catch {
      // O servidor local pode ainda estar abrindo.
    }
    if (Date.now() - start > ms) throw new Error("tempo esgotado");
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function startAgent(options: { exeExists: boolean; alreadyRunning: boolean; students?: unknown[] }): Promise<Running> {
  const port = await freePort();
  const unusedPort = await freePort();
  const dir = mkdtempSync(path.join(tmpdir(), "agente-sko12-"));
  const exe = path.join(dir, "SCA", "scaTeclado.exe");
  if (options.exeExists) {
    mkdirSync(path.join(dir, "SCA"));
    writeFileSync(exe, "");
  }
  if (options.alreadyRunning) writeFileSync(path.join(dir, "running.flag"), "1");
  writeFileSync(path.join(dir, "agente-henry.js"), AGENT_SOURCE);
  if (options.students) {
    writeFileSync(
      path.join(dir, "alunos-cache.json"),
      JSON.stringify({ settings: { allow_sko12: true }, students: options.students }),
    );
  }
  writeFileSync(path.join(dir, "preload.cjs"), PRELOAD);
  writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({
      system_url: `http://127.0.0.1:${unusedPort}`,
      token: "teste",
      porta_local: port,
      allowed_origins: [ORIGIN],
      turnstile_ip: "127.0.0.1",
      turnstile_port: unusedPort,
      sko12_serial_enabled: true,
      sko12_port: "COM11",
      sko12_exe_path: exe,
    }),
  );
  const agent = spawn(process.execPath, ["-r", "./preload.cjs", "agente-henry.js"], {
    cwd: dir,
    stdio: "ignore",
    env: { ...process.env, SPAWN_LOG: path.join(dir, "spawn.log"), RUNNING_FLAG: path.join(dir, "running.flag") },
  });
  const running = { dir, port, exe, agent };
  started.push(running);
  return running;
}

function launches(r: Running): Array<{ cmd: string; cwd: string; detached: boolean }> {
  const file = path.join(r.dir, "spawn.log");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

async function sko12(r: Running): Promise<Sko12Status> {
  const res = await fetch(`http://127.0.0.1:${r.port}/status`);
  return ((await res.json()) as { sko12: Sko12Status }).sko12;
}

function activate(r: Running, body: Record<string, unknown>) {
  return fetch(`http://127.0.0.1:${r.port}/sko12/ativar`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
  });
}

afterAll(() => {
  for (const r of started) {
    r.agent.kill();
    rmSync(r.dir, { recursive: true, force: true });
  }
});

describe("teclado SKO-12 pelo scaTeclado.exe do SCA", () => {
  it("o caminho padrão é o executável do SCA e o agente não depende de DLL", () => {
    expect(AGENT_SOURCE).toContain("'C:\\\\PROSISTEMAS\\\\SCA\\\\scaTeclado.exe'");
    expect(AGENT_SOURCE).not.toContain("DllImport(\"sk");
    expect(AGENT_SOURCE).not.toContain("Scroll_Enable_On");
    expect(AGENT_SOURCE).not.toContain("Set_Interface");
    expect(AGENT_SOURCE).toContain("ensureSko12InputCapture");
    expect(AGENT_SOURCE).not.toContain("VID_C0F4&PID_01F5");
    expect(AGENT_SOURCE).toContain('payload.source === "sko12"');
    expect(AGENT_SOURCE).toContain("findSko12Student(credential)");
    expect(AGENT_SOURCE).toContain("normalizeMatricula");
    // Captura dupla: HID fisico (Raw Input) + teclas injetadas pelo
    // scaTeclado.exe no modo serial, sem bloquear nenhuma tecla.
    expect(RAW_INPUT_SOURCE).toContain("RegisterRawInputDevices");
    expect(RAW_INPUT_SOURCE).toContain("WH_KEYBOARD_LL");
    expect(RAW_INPUT_SOURCE).toContain("LLKHF_INJECTED");
    expect(RAW_INPUT_SOURCE).toContain("CallNextHookEx");
    expect(AGENT_SOURCE).toContain('remote === "127.0.0.1"');
    expect(AGENT_SOURCE).not.toContain("serialport");
  });

  it("abre o scaTeclado.exe sozinho ao iniciar, uma única vez, na pasta do SCA", async () => {
    const r = await startAgent({ exeExists: true, alreadyRunning: false });
    await waitFor(async () => (await sko12(r)).running === true);
    const status = await sko12(r);
    expect(status.started_by_agent).toBe(true);
    expect(status.already_open).toBe(false);
    expect(status.exe_path).toBe(r.exe);
    expect(launches(r)).toEqual([{ cmd: r.exe, cwd: path.dirname(r.exe), detached: true }]);

    // Abrir a tela Catraca e clicar no botão não abrem outra cópia.
    const opened = (await (await activate(r, { trigger: "abertura_modulo_catraca" })).json()) as { ok?: boolean; already_active?: boolean };
    expect(opened).toMatchObject({ ok: true, already_active: true });
    const button = (await (await activate(r, { force: true })).json()) as { ok?: boolean; already_active?: boolean };
    expect(button).toMatchObject({ ok: true, already_active: true });
    expect(launches(r)).toHaveLength(1);
  }, 20000);

  it("não abre outra cópia nem interfere quando o SCA Fit já deixou o programa aberto", async () => {
    const r = await startAgent({ exeExists: true, alreadyRunning: true });
    await waitFor(async () => (await sko12(r)).running === true);
    const status = await sko12(r);
    expect(status.already_open).toBe(true);
    expect(status.started_by_agent).toBe(false);
    const button = await activate(r, { force: true });
    expect(button.status).toBe(200);
    expect(launches(r)).toHaveLength(0);
    expect(readFileSync(path.join(r.dir, "agente.log"), "utf8")).toContain("scaTeclado.exe ja estava aberto");
  }, 20000);

  it("reconhece a matricula do ALT FITNESS com ou sem zeros a esquerda e nao duplica a liberacao", async () => {
    const r = await startAgent({
      exeExists: true,
      alreadyRunning: false,
      students: [
        { id: "aluno-1", matricula: "000123", name: "Aluno Teste", status: "ativo", valid_until: "2099-01-01" },
      ],
    });
    await waitFor(async () => (await sko12(r)).running === true);
    const identify = (credential: string, source: string) =>
      fetch(`http://127.0.0.1:${r.port}/identificar`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ credential, source }),
      });

    // Digitado no SKO-12 como 123; cadastro do ALT FITNESS e 000123.
    const first = await identify("123", "sko12");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ allowed: true, name: "Aluno Teste" });

    // A mesma digitacao chegando pela tela Catraca nao libera de novo.
    const second = await identify("000123", "teclado");
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ allowed: true, name: "Aluno Teste", duplicate: true });

    // Matricula que nao existe no ALT FITNESS continua nao encontrada
    // (o SCA Fit segue com a leitura dele, sem interferencia).
    // A tela Catraca consulta /status para mostrar o reconhecimento do
    // teclado fisico mesmo quando a captura foi em segundo plano.
    const status = await (await fetch(`http://127.0.0.1:${r.port}/status`, { headers: { origin: ORIGIN } })).json();
    expect(status.ultimo_acesso_sko12).toMatchObject({ matricula: "123", name: "Aluno Teste", allowed: true });

    const missing = await identify("999", "sko12");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: "aluno_nao_encontrado" });
  }, 20000);

  it("informa caminho errado sem tentar abrir nada", async () => {
    const r = await startAgent({ exeExists: false, alreadyRunning: false });
    await waitFor(async () => (await sko12(r)).error_code === "sko12_exe_ausente");
    const response = await activate(r, { force: true });
    const body = (await response.json()) as { error?: string; message?: string };
    expect(response.status).toBe(503);
    expect(body.error).toBe("sko12_exe_ausente");
    expect(body.message).toContain(r.exe);
    expect(launches(r)).toHaveLength(0);
  }, 20000);
});

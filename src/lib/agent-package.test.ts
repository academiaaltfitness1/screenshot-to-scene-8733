import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { AGENT_BUILD, AGENT_SYSTEM_URL, agentAllowedOrigins, buildAgentZip, isOutdatedAgent } from "./agent-package";

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe("pacote do Agente Local", () => {
  it("usa o endereço público estável, nunca a prévia, para sincronizar com a nuvem", async () => {
    const previewOrigin = "https://id-preview--6058a297-1ce8-4b91-915f-3c03d4798d03.lovable.app";
    const blob = await buildAgentZip({
      system_url: AGENT_SYSTEM_URL,
      token: "credencial-de-teste-sem-uso-real",
      porta_local: 3001,
      allowed_origins: agentAllowedOrigins(previewOrigin),
    });
    const zip = await JSZip.loadAsync(await readBlob(blob));
    const configFile = zip.file("agente-henry-altfitness/config.json");
    expect(configFile).not.toBeNull();
    const config = JSON.parse(await configFile!.async("string"));

    expect(config.system_url).toBe(
      "https://project--6058a297-1ce8-4b91-915f-3c03d4798d03.lovable.app",
    );
    expect(config.system_url).not.toContain("id-preview");
    expect(config.allowed_origins).toContain(previewOrigin);
    expect(config.allowed_origins).toContain("https://screenshot-to-scene-8733.lovable.app");
    expect(config.allowed_origins).toContain(AGENT_SYSTEM_URL);
    expect(config.porta_local).toBe(3001);
  });

  it("leva o agente que abre o scaTeclado.exe do SCA para o teclado SKO-12", async () => {
    const blob = await buildAgentZip({
      system_url: AGENT_SYSTEM_URL,
      token: "credencial-de-teste-sem-uso-real",
      porta_local: 3001,
      allowed_origins: agentAllowedOrigins(AGENT_SYSTEM_URL),
    });
    const zip = await JSZip.loadAsync(await readBlob(blob));
    const source = await zip.file("agente-henry-altfitness/agente-henry.js")!.async("string");
    expect(source).toContain("C:\\\\PROSISTEMAS\\\\SCA\\\\scaTeclado.exe");
    expect(source).not.toContain("DllImport(\"sk");
    const rawInput = await zip.file("agente-henry-altfitness/sko12-rawinput.cs")!.async("string");
    const ps1 = await zip.file("agente-henry-altfitness/sko12-rawinput.ps1")!.async("string");
    expect(rawInput).toContain("RegisterRawInputDevices");
    expect(rawInput).toContain("GetRawInputDeviceList");
    expect(rawInput).toContain("LogInputDevices");
    expect(rawInput).toContain("RIDEV_INPUTSINK");
    expect(rawInput).not.toContain("VID_C0F4&PID_01F5"); // teclado do computador, nao o SKO-12
    expect(zip.file("agente-henry-altfitness/sko12-serial.ps1")).toBeTruthy();
    expect(rawInput).toContain("VID_03EB&PID_2421");
    // Modo serial: o scaTeclado.exe injeta as teclas; o gancho apenas observa
    // as injetadas e sempre repassa, sem bloquear o SCA Fit.
    expect(rawInput).toContain("WH_KEYBOARD_LL");
    expect(rawInput).toContain("LLKHF_INJECTED");
    expect(rawInput).toContain("CallNextHookEx");
    // Diagnóstico rawinput-7: cada tecla fica no log, mesmo a que não vira
    // dígito, para identificar código inesperado em um único teste físico.
    expect(rawInput).toContain("Diagnostico tecla SKO12 HID");
    expect(rawInput).toContain("Diagnostico tecla injetada");
    expect(rawInput).toContain("descartado por pausa maior que 8s");
    // rawinput-8: o agente guarda o ultimo reconhecimento do teclado fisico
    // para a tela Catraca mostrar, mesmo com o SCA Fit em primeiro plano.
    expect(source).toContain("ultimo_acesso_sko12");
    expect(source).toContain("lastSko12Access");
    expect(source).toContain("/sko12/modo");
    expect(source).toContain("sko12-serial.ps1");
    expect(source).toContain("fechado pelo agente a pedido do usuario");
    expect(source).toContain("teclado assumido pelo ALT FITNESS");
    expect(source).toContain("somAcesso");
    expect(ps1).toContain("Add-Type");
    expect(source).toContain("sko12-rawinput.ps1");
    const config = JSON.parse(await zip.file("agente-henry-altfitness/config.json")!.async("string"));
    expect(config.sko12_exe_path).toBe("C:\\PROSISTEMAS\\SCA\\scaTeclado.exe");
  });

  it("não repete origens quando a tela já usa o endereço estável", () => {
    const origins = agentAllowedOrigins(AGENT_SYSTEM_URL);
    expect(origins.filter((origin) => origin === AGENT_SYSTEM_URL)).toHaveLength(1);
    expect(origins).toHaveLength(2);
  });

  it("avisa que o agente é antigo quando a resposta local não traz a versão atual", async () => {
    // Resposta real do agente antigo (sem versão) que ainda procurava a DLL.
    expect(isOutdatedAgent({ ok: false, error: "sko12_dll_ausente" } as { build?: unknown })).toBe(true);
    expect(isOutdatedAgent({ build: AGENT_BUILD })).toBe(false);

    const blob = await buildAgentZip({
      system_url: AGENT_SYSTEM_URL,
      token: "credencial-de-teste-sem-uso-real",
      porta_local: 3001,
      allowed_origins: agentAllowedOrigins(AGENT_SYSTEM_URL),
    });
    const zip = await JSZip.loadAsync(await readBlob(blob));
    const source = await zip.file("agente-henry-altfitness/agente-henry.js")!.async("string");
    expect(source).toContain(`var AGENT_BUILD = "${AGENT_BUILD}";`);
    expect(AGENT_BUILD).toBe("sko12-serial-13");
    expect(source).toContain("EADDRINUSE");
  });

  it("o iniciar-agente.bat fecha cópias antigas do agente antes de abrir, sem tocar no scaTeclado.exe", async () => {
    const blob = await buildAgentZip({
      system_url: AGENT_SYSTEM_URL,
      token: "credencial-de-teste-sem-uso-real",
      porta_local: 3001,
      allowed_origins: agentAllowedOrigins(AGENT_SYSTEM_URL),
    });
    const zip = await JSZip.loadAsync(await readBlob(blob));
    const bat = await zip.file("agente-henry-altfitness/iniciar-agente.bat")!.async("string");
    const lines = bat.split("\r\n");
    const killWindow = lines.findIndex((line) => line.includes('WINDOWTITLE eq Agente Catraca - ALT FITNESS*'));
    const setTitle = lines.findIndex((line) => line === "title Agente Catraca - ALT FITNESS");
    const startNode = lines.findIndex((line) => line === "node agente-henry.js");
    expect(killWindow).toBeGreaterThan(-1);
    // O título só é definido depois, para a janela nova não fechar a si mesma.
    expect(setTitle).toBeGreaterThan(killWindow);
    expect(startNode).toBeGreaterThan(setTitle);
    expect(bat).toContain(`netstat -ano ^| findstr /c:"127.0.0.1:3001 " ^| findstr LISTENING`);
    expect(bat).toContain('find /i "node.exe"');
    // Capturadores órfãos do ALT são encerrados, com filtro restrito ao
    // sko12-rawinput.ps1, sem fechar nenhum outro programa.
    expect(bat).toContain("sko12-rawinput.ps1");
    expect(bat).toContain("Get-CimInstance Win32_Process");
    expect(bat.toLowerCase()).not.toContain("scateclado");
    expect(bat.toLowerCase()).not.toContain("sca fit");
  });
});

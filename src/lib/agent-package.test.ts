import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { AGENT_SYSTEM_URL, agentAllowedOrigins, buildAgentZip } from "./agent-package";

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
    expect(source).not.toContain("DllImport");
    const config = JSON.parse(await zip.file("agente-henry-altfitness/config.json")!.async("string"));
    expect(config.sko12_exe_path).toBe("C:\\PROSISTEMAS\\SCA\\scaTeclado.exe");
  });

  it("não repete origens quando a tela já usa o endereço estável", () => {
    const origins = agentAllowedOrigins(AGENT_SYSTEM_URL);
    expect(origins.filter((origin) => origin === AGENT_SYSTEM_URL)).toHaveLength(1);
    expect(origins).toHaveLength(2);
  });
});

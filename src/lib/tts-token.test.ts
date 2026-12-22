import { describe, expect, it } from "vitest";
import { EDGE_GEC_VERSION, edgeTtsUrl, generateSecMsGecV2 } from "./tts-token";

describe("autenticação da voz 1 (Sec-MS-GEC v2)", () => {
  it("gera o token v2 no formato que o serviço atual aceita", async () => {
    // Vetor conferido contra a implementação de referência do formato v2:
    // o token antigo (v1, SHA-256 puro) passou a ser recusado com 403 e a
    // mensagem editada não falava.
    await expect(generateSecMsGecV2(1797947108)).resolves.toBe(
      "716D1FEBC696A052-03AF02D801C7E8E4DB5343A4FCA77CC133A71041283CC3F6FF714D7F7A111B85",
    );
  });

  it("conecta no endpoint atual com a versão v2", async () => {
    const url = await edgeTtsUrl(1797947108_000);
    expect(url).toContain("wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1?");
    expect(url).toContain("Ocp-Apim-Subscription-Key=");
    expect(url).toContain(`Sec-MS-GEC-Version=${EDGE_GEC_VERSION}`);
    expect(EDGE_GEC_VERSION.startsWith("2-")).toBe(true);
  });
});

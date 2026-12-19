import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Voz das mensagens faladas: a mesma voz 1 das mensagens prontas —
 *  feminina, calma, suave e acolhedora. As prontas são gravações dessa
 *  voz; a mensagem avulsa (e texto editado/novo) é gerada na hora nesta
 *  mesma voz feminina calma pt-BR (neural), nunca na voz robótica antiga
 *  do tradutor. Se a geração neural falhar, cai para a antiga só para a
 *  mensagem não ficar muda. */

const VOZ1_NEURAL = "pt-BR-FranciscaNeural";
const EDGE_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";

function escapeXml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

async function edgeUrl() {
  // Token de cliente do leitor em voz alta do Edge (mesmo cálculo do
  // navegador): relógio do Windows arredondado para 5 minutos + token.
  let ticks = (Date.now() / 1000 + 11644473600) * 1e7;
  ticks -= ticks % (300 * 1e7);
  const gec = await sha256Hex(`${ticks.toFixed(0)}${EDGE_TOKEN}`);
  return `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${EDGE_TOKEN}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75`;
}

interface VoiceSocket {
  send(data: string): void;
  close(): void;
  onMessage(fn: (data: string | ArrayBuffer) => void): void;
  onError(fn: () => void): void;
  onClose(fn: () => void): void;
}

async function openVoiceSocket(url: string): Promise<VoiceSocket> {
  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
    Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
  };
  // Runtime do Lovable (Workers): WebSocket de saída pelo fetch com Upgrade.
  try {
    const response = await fetch(url.replace(/^wss:/, "https:"), {
      headers: { ...headers, Upgrade: "websocket" },
    });
    const ws = (response as unknown as { webSocket?: WebSocket & { accept?: () => void } }).webSocket;
    if (ws) {
      ws.accept?.();
      return {
        send: (data) => ws.send(data),
        close: () => { try { ws.close(); } catch { /* ignore */ } },
        onMessage: (fn) => ws.addEventListener("message", (ev: MessageEvent) => fn(ev.data as string | ArrayBuffer)),
        onError: (fn) => ws.addEventListener("error", fn),
        onClose: (fn) => ws.addEventListener("close", fn),
      };
    }
  } catch { /* tenta o WebSocket comum abaixo */ }
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 8000);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("websocket")); }, { once: true });
  });
  return {
    send: (data) => ws.send(data),
    close: () => { try { ws.close(); } catch { /* ignore */ } },
    onMessage: (fn) => ws.addEventListener("message", (ev: MessageEvent) => fn(ev.data as string | ArrayBuffer)),
    onError: (fn) => ws.addEventListener("error", fn),
    onClose: (fn) => ws.addEventListener("close", fn),
  };
}

async function synthesizeVoz1(text: string): Promise<string> {
  const socket = await openVoiceSocket(await edgeUrl());
  const chunks: Uint8Array[] = [];
  try {
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 15000);
      socket.onError(() => { clearTimeout(timer); reject(new Error("websocket")); });
      socket.onClose(() => {
        // Fechou depois de entregar o áudio: vale o que chegou.
        if (chunks.length) { clearTimeout(timer); resolve(); }
      });
      socket.onMessage((data) => {
        if (typeof data === "string") {
          if (data.includes("Path:turn.end")) { clearTimeout(timer); resolve(); }
          return;
        }
        const buf = new Uint8Array(data);
        if (buf.length < 2) return;
        const headerLen = (buf[0] << 8) | buf[1];
        const header = new TextDecoder().decode(buf.subarray(2, 2 + headerLen));
        if (header.includes("Path:audio")) chunks.push(buf.subarray(2 + headerLen));
      });
    });
    const timestamp = new Date().toISOString();
    socket.send(
      `X-Timestamp:${timestamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "false" },
                outputFormat: "audio-24khz-48kbitrate-mono-mp3",
              },
            },
          },
        }),
    );
    const ssml =
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='pt-BR'>` +
      `<voice name='${VOZ1_NEURAL}'><prosody pitch='+0Hz' rate='-5%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
    socket.send(
      `X-RequestId:${crypto.randomUUID().replace(/-/g, "")}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${timestamp}Z\r\nPath:ssml\r\n\r\n${ssml}`,
    );
    await done;
  } finally {
    socket.close();
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  if (!total) throw new Error("sem áudio");
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  let binary = "";
  for (let i = 0; i < merged.length; i += 0x8000) {
    binary += String.fromCharCode(...merged.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function synthesizeFallback(text: string): Promise<string[]> {
  const chunks = text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g)?.map((c) => c.trim()).filter(Boolean) ?? [text];
  const parts: string[] = [];
  for (const chunk of chunks) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=pt-BR&q=${encodeURIComponent(chunk.slice(0, 190))}`;
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" },
    });
    if (!response.ok) throw new Error("Não foi possível gerar a voz agora.");
    const buffer = Buffer.from(await response.arrayBuffer());
    parts.push(buffer.toString("base64"));
  }
  return parts;
}

export const synthesizeSpeech = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ text: z.string().min(1).max(600) }).parse(input))
  .handler(async ({ data }) => {
    try {
      // Avulsa, prévia no celular, texto editado e mensagem nova: tudo na
      // mesma voz 1 feminina calma das mensagens prontas.
      return { audios: [await synthesizeVoz1(data.text)] };
    } catch {
      return { audios: await synthesizeFallback(data.text) };
    }
  });

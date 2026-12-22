import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { edgeTtsUrl } from "@/lib/tts-token";

/** Voz das mensagens faladas: a mesma voz 1 das mensagens prontas —
 *  feminina, calma, suave e acolhedora. As prontas são gravações dessa
 *  voz; a mensagem avulsa (e texto editado/novo) é gerada na hora nesta
 *  mesma voz feminina calma pt-BR (neural), nunca na voz robótica antiga
 *  do tradutor. Ademar ouviu a avulsa diferente e mandou corrigir: a
 *  causa era a reserva silenciosa — quando a geração neural falhava, a
 *  mensagem saía na voz antiga sem avisar. Agora tenta de novo e, se
 *  mesmo assim não gerar, devolve erro para a tela avisar. Outra voz,
 *  nunca. */

const VOZ1_NEURAL = "pt-BR-FranciscaNeural";

function escapeXml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface VoiceSocket {
  send(data: string): void;
  close(): void;
  onMessage(fn: (data: string | ArrayBuffer | Blob | Uint8Array) => void): void;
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
        onMessage: (fn) => ws.addEventListener("message", (ev: MessageEvent) => fn(ev.data as string | ArrayBuffer | Blob)),
        onError: (fn) => ws.addEventListener("error", fn),
        onClose: (fn) => ws.addEventListener("close", fn),
      };
    }
  } catch { /* tenta o WebSocket comum abaixo */ }
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 6000);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("websocket")); }, { once: true });
  });
  return {
    send: (data) => ws.send(data),
    close: () => { try { ws.close(); } catch { /* ignore */ } },
    onMessage: (fn) => ws.addEventListener("message", (ev: MessageEvent) => fn(ev.data as string | ArrayBuffer | Blob)),
    onError: (fn) => ws.addEventListener("error", fn),
    onClose: (fn) => ws.addEventListener("close", fn),
  };
}

async function synthesizeVoz1(text: string): Promise<string> {
  const socket = await openVoiceSocket(await edgeTtsUrl());
  const chunks: Uint8Array[] = [];
  try {
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 10000);
      // Conversões de binário ainda em andamento (Blob): o fim da
      // geração só vale depois que todos os pedaços entraram, na
      // ordem em que chegaram.
      const pendingChunks: Promise<void>[] = [];
      let nextChunkIndex = 0;
      const finish = () => {
        void Promise.all(pendingChunks).then(() => {
          clearTimeout(timer);
          if (chunks.some((chunk) => (chunk?.length ?? 0) > 0)) resolve();
          else reject(new Error("fechou sem áudio"));
        });
      };
      socket.onError(() => { clearTimeout(timer); reject(new Error("websocket")); });
      socket.onClose(() => {
        // Fechou depois de entregar o áudio: vale o que chegou. Fechou
        // sem entregar nada: erro na hora, para a nova tentativa não
        // esperar o prazo inteiro segurando a fila do aparelho.
        finish();
      });
      socket.onMessage((data) => {
        if (typeof data === "string") {
          if (data.includes("Path:turn.end")) finish();
          return;
        }
        // O runtime pode entregar o binário como ArrayBuffer, Blob ou
        // Uint8Array conforme a conexão: aceitar os três, senão o
        // áudio chega e é descartado como se não tivesse gerado.
        const index = nextChunkIndex;
        nextChunkIndex += 1;
        pendingChunks.push((async () => {
          const buf = data instanceof Uint8Array
            ? data
            : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
          if (buf.length < 2) return;
          const headerLen = (buf[0] << 8) | buf[1];
          const header = new TextDecoder().decode(buf.subarray(2, 2 + headerLen));
          if (header.includes("Path:audio")) chunks[index] = buf.subarray(2 + headerLen);
        })().catch(() => undefined));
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
  const total = chunks.reduce((a, c) => a + (c?.length ?? 0), 0);
  if (!total) throw new Error("sem áudio");
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { if (!chunk) continue; merged.set(chunk, offset); offset += chunk.length; }
  let binary = "";
  for (let i = 0; i < merged.length; i += 0x8000) {
    binary += String.fromCharCode(...merged.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// Frase exata já gerada neste servidor: reaproveita em vez de gerar de
// novo a cada disparo/janela. Pedidos simultâneos da mesma frase
// compartilham uma geração só — gerar em paralelo era o que fazia o
// serviço limitar e o anúncio automático falhar.
const serverVoiceCache = new Map<string, string>();
const serverVoiceInFlight = new Map<string, Promise<string>>();

async function synthesizeVoz1Cached(text: string): Promise<string> {
  const cached = serverVoiceCache.get(text);
  if (cached) return cached;
  const inFlight = serverVoiceInFlight.get(text);
  if (inFlight) return inFlight;
  const promise = (async () => {
    // Avulsa, prévia no celular, texto editado e mensagem nova: tudo na
    // mesma voz 1 feminina calma das mensagens prontas. Duas tentativas
    // curtas com pausa (o aparelho também repete com espera); se não
    // gerar, erro claro na tela — nunca outra voz.
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const audio = await synthesizeVoz1(text);
        if (serverVoiceCache.size >= 50) {
          const oldest = serverVoiceCache.keys().next().value;
          if (oldest) serverVoiceCache.delete(oldest);
        }
        serverVoiceCache.set(text, audio);
        return audio;
      } catch (error) {
        lastError = error;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 750));
      }
    }
    throw new Error(
      "Não consegui gerar a mensagem na voz 1 agora. Confira a internet e tente de novo — não mandei em outra voz.",
      { cause: lastError },
    );
  })();
  serverVoiceInFlight.set(text, promise);
  try {
    return await promise;
  } finally {
    if (serverVoiceInFlight.get(text) === promise) serverVoiceInFlight.delete(text);
  }
}

export const synthesizeSpeech = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ text: z.string().min(1).max(600) }).parse(input))
  .handler(async ({ data }) => ({ audios: [await synthesizeVoz1Cached(data.text)] }));

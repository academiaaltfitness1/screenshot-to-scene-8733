/**
 * Autenticação atual do leitor em voz alta do Edge (Sec-MS-GEC v2).
 *
 * Em outubro/2026 a Microsoft passou a recusar o token antigo (v1,
 * SHA-256 puro) com 403 no WebSocket: a tela mostrava "Preparando a
 * mensagem para anunciar..." e depois "Não consegui gerar a voz do
 * texto editado", sem sair voz nenhuma. O formato atual é
 * CS64-SHA256: prefixo fixo + ticks do Windows arredondados para
 * 5 minutos + token do cliente, no endpoint novo
 * api.msedgeservices.com. A voz continua a mesma voz 1
 * (pt-BR-FranciscaNeural); muda só a autenticação da conexão.
 */

export const EDGE_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
export const EDGE_GEC_VERSION = "2-143.0.3650.75";
export const EDGE_TTS_WSS_URL =
  "wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1";

const PREFIX = new TextEncoder().encode(
  "Copyright (C) Microsoft Corporation. All rights reserved.",
);

const COEFFICIENTS: ReadonlyArray<readonly [number, number]> = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167],
];

const mul = Math.imul;
const rol16 = (x: number) => ((x << 16) | (x >>> 16)) >>> 0;

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function cs64Digest(data: Uint8Array, shaDigest: Uint8Array): Uint8Array {
  const keyA = (readUInt32LE(shaDigest, 0) | 1) >>> 0;
  const keyB = (readUInt32LE(shaDigest, 4) | 1) >>> 0;
  const factors = [mul(keyA, 0x82893933) >>> 0, mul(keyB, 0x82893933) >>> 0];
  const terms = COEFFICIENTS.map(([coefficient], i) =>
    mul(coefficient, factors[i % 2]!) >>> 0,
  );
  const offsets = COEFFICIENTS.map(([, offset]) => offset);
  const padded = new Uint8Array(Math.ceil((data.length + 1) / 8) * 8);
  padded.set(data, 1);
  for (let i = 0; i < padded.length / 4; i++) {
    const word = readUInt32LE(padded, i * 4);
    let term = mul(word, i % 2 === 0 ? keyA : keyB);
    let offset = mul(rol16(word), i % 2 === 0 ? 0xef0569fb : 0xc31713db);
    if (i === 0) {
      term = (term + mul(0xf2f90b1a, factors[0]!)) >>> 0;
      offset = (offset + 0x0b1a0000) >>> 0;
    }
    terms.push(term >>> 0);
    offsets.push(offset >>> 0);
  }
  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i]!;
    const y = terms[i + 1]!;
    let t = rol16((offsets[i]! + x) >>> 0);
    let q = mul(t, 0x76f50f34);
    swapAcc += (mul(rol16(q), 0xc3efeA97) + q) >>> 0;
    t = rol16((offsets[i + 1]! + y) >>> 0);
    q = mul(t, 0x1881ce3c);
    swapLast = (mul(rol16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;
    state = (mul(state, keyA) + x) >>> 0;
    for (const k of [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83]) {
      state = mul(rol16(state), k) >>> 0;
    }
    acc += state;
    t = (mul(state, keyB) + y) >>> 0;
    t = mul(rol16(t), 0xa27416f5) >>> 0;
    t = mul(rol16(t), 0xd38396ff) >>> 0;
    state = mul(rol16(mul(rol16(t), 0x7c932b89)), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }
  const result = new Uint8Array(8);
  const view = new DataView(result.buffer);
  view.setUint32(0, (swapLast ^ state) >>> 0, true);
  view.setUint32(4, (swapAcc ^ acc) >>> 0, true);
  return result;
}

function toUpperHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Token Sec-MS-GEC v2 para o instante dado (segundos Unix). */
export async function generateSecMsGecV2(unixSeconds: number): Promise<string> {
  if (!Number.isFinite(unixSeconds)) throw new TypeError("unixSeconds inválido");
  const epochSeconds = BigInt(Math.floor(unixSeconds)) + 11644473600n;
  const roundedSeconds = epochSeconds - (epochSeconds % 300n);
  const ticks = roundedSeconds * 10000000n;
  const data = new TextEncoder().encode(`${ticks}${EDGE_CLIENT_TOKEN}`);
  const prefixed = new Uint8Array(PREFIX.length + data.length);
  prefixed.set(PREFIX);
  prefixed.set(data, PREFIX.length);
  const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", prefixed));
  return `${toUpperHex(cs64Digest(data, sha))}-${toUpperHex(sha)}`;
}

/** URL de conexão atual, com o token v2 do instante. */
export async function edgeTtsUrl(nowMs: number = Date.now()): Promise<string> {
  const gec = await generateSecMsGecV2(nowMs / 1000);
  return (
    `${EDGE_TTS_WSS_URL}?Ocp-Apim-Subscription-Key=${EDGE_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${EDGE_GEC_VERSION}`
  );
}

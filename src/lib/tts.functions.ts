import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Gera o áudio da voz feminina pt-BR no servidor, para tocar no alto-falante. */
export const synthesizeSpeech = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ text: z.string().min(1).max(600) }).parse(input))
  .handler(async ({ data }) => {
    const chunks = data.text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g)?.map((c) => c.trim()).filter(Boolean) ?? [data.text];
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
    return { audios: parts };
  });

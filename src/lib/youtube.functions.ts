import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Busca vídeos do YouTube sem sair do ALT (prescrição de treino e música da academia). */
export const searchYoutubeVideos = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ query: z.string().min(2).max(120), raw: z.boolean().optional() }).parse(input))
  .handler(async ({ data }) => {
    const response = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20241201.00.00", hl: "pt", gl: "BR" } },
        query: data.raw ? data.query : data.query + " execução correta",
      }),
    });
    if (!response.ok) throw new Error("Não foi possível buscar no YouTube agora.");
    const payload: any = await response.json();
    const videos: { id: string; title: string; channel: string; thumb: string }[] = [];
    const seen = new Set<string>();
    const walk = (node: any) => {
      if (!node || typeof node !== "object" || videos.length >= 8) return;
      const v = node.videoRenderer;
      if (v?.videoId && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        videos.push({
          id: v.videoId,
          title: v.title?.runs?.map((r: any) => r.text).join("") ?? "Vídeo",
          channel: v.ownerText?.runs?.[0]?.text ?? "",
          thumb: "https://i.ytimg.com/vi/" + v.videoId + "/mqdefault.jpg",
        });
      }
      for (const value of Object.values(node)) walk(value);
    };
    walk(payload);
    return videos;
  });

import { describe, expect, it } from "vitest";
import { SerialVoiceGenerationQueue, audioPauseIsNaturalEnd, autoCandidateOrder, partitionReadyFirst, presetVoicePlan, warmRetryDelayMs } from "./gym-message-voice";

describe("voz da mensagem pronta", () => {
  it("texto padrão usa a gravação, sem gerar", () => {
    expect(presetVoicePlan("frase padrão", "frase padrão", true)).toBe("recorded");
  });

  it("Natal editado só gera o texto novo, nunca a gravação com o dia 21", () => {
    const padrao = "dias 21, 22 e 23 de dezembro aberto normalmente";
    const editado = "dias 22 e 23 de dezembro aberto normalmente";
    expect(presetVoicePlan(editado, padrao, true)).toBe("generated");
  });

  it("mensagem nova sem gravação só gera", () => {
    expect(presetVoicePlan("frase nova", undefined, false)).toBe("generated");
  });
});

describe("fila de geração da voz", () => {
  it("gera uma frase por vez, nunca em paralelo", async () => {
    const queue = new SerialVoiceGenerationQueue();
    let running = 0;
    let maxRunning = 0;
    const job = (name: string) => async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return name;
    };
    const results = await Promise.all([
      queue.enqueue("warm", job("a")),
      queue.enqueue("warm", job("b")),
      queue.enqueue("warm", job("c")),
    ]);
    expect(results).toEqual(["a", "b", "c"]);
    expect(maxRunning).toBe(1);
  });

  it("fala passa na frente da pré-geração que ainda não começou", async () => {
    const queue = new SerialVoiceGenerationQueue();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const first = queue.enqueue("warm", async () => {
      order.push("primeira");
      await new Promise<void>((resolve) => { releaseFirst = resolve; });
    });
    const warm = queue.enqueue("warm", async () => { order.push("pre-geracao"); });
    const speak = queue.enqueue("speak", async () => { order.push("fala"); });
    releaseFirst();
    await Promise.all([first, warm, speak]);
    expect(order).toEqual(["primeira", "fala", "pre-geracao"]);
  });

  it("falha de uma geração não trava as próximas", async () => {
    const queue = new SerialVoiceGenerationQueue();
    await expect(queue.enqueue("warm", async () => { throw new Error("limite"); })).rejects.toThrow("limite");
    await expect(queue.enqueue("speak", async () => "ok")).resolves.toBe("ok");
  });

  it("espera da pré-geração cresce e estabiliza", () => {
    expect(warmRetryDelayMs(0)).toBe(15_000);
    expect(warmRetryDelayMs(2)).toBe(60_000);
    expect(warmRetryDelayMs(99)).toBe(300_000);
  });
});

describe("fila do anúncio automático", () => {
  const presets = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("escolhida primeiro, outras depois para tentar se ela falhar", () => {
    expect(autoCandidateOrder(presets, "b", "a").map((p) => p.id)).toEqual(["b", "a", "c"]);
  });

  it("última falada não abre a fila havendo outra", () => {
    expect(autoCandidateOrder(presets, "a", "a").map((p) => p.id)).toEqual(["b", "c", "a"]);
  });
});

describe("automático sem demora de geração", () => {
  const presets = [{ id: "editada" }, { id: "gravada" }, { id: "outra" }];

  it("quem tem áudio pronto fala primeiro, sem esperar gerar a editada", () => {
    expect(partitionReadyFirst(presets, new Set(["gravada", "outra"])).map((p) => p.id))
      .toEqual(["gravada", "outra", "editada"]);
  });

  it("ninguém pronto: mantém a ordem e gera a escolhida", () => {
    expect(partitionReadyFirst(presets, new Set()).map((p) => p.id))
      .toEqual(["editada", "gravada", "outra"]);
  });
});

describe("fim natural do áudio", () => {
  it("pause logo antes do ended é sucesso, não falha", () => {
    // Chrome: pause dispara antes de ended, já com ended=true. Era o
    // Natal falando e voltando como falha: relógio não gravava,
    // repetia em 1 minuto e ainda mostrava erro de gerar voz.
    expect(audioPauseIsNaturalEnd(true, 12, 12)).toBe(true);
    expect(audioPauseIsNaturalEnd(false, 11.99, 12)).toBe(true);
  });

  it("pause no meio (Parar voz) continua interrupção", () => {
    expect(audioPauseIsNaturalEnd(false, 3, 12)).toBe(false);
    expect(audioPauseIsNaturalEnd(false, 0, Number.NaN)).toBe(false);
  });
});

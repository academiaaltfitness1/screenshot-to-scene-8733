import { describe, expect, test } from "bun:test";
import { CHAVE_RELOGIO_AUTOMATICO, anuncioAutomaticoDevido, enqueuePendingDaily, estaNaHora, horariosDoPreset, prunePendingDaily, reconciliarRelogioNaAbertura, repeticaoDevida, respiroRespeitado, rotuloDias, tocaNoDia, vencidoDemais } from "./gym-messages-schedule";

// 19/12/2026 é sábado, 20/12 domingo, 21/12 segunda (conferido no calendário).
const bomDiaSemana = { daily: true, time: "06:30", days: [1, 2, 3, 4, 5] };
const fechamentoSemana = { daily: true, time: "22:45", days: [1, 2, 3, 4, 5], repeatAfterMinutes: [5, 10] };
const encerramentoSemana = { daily: true, time: "23:00", days: [1, 2, 3, 4, 5] };
const bomDiaSabado = { daily: true, time: "08:30", days: [6] };
const fechamentoSabado = { daily: true, time: "13:45", days: [6], repeatAfterMinutes: [5, 10] };
const encerramentoSabado = { daily: true, time: "14:00", days: [6] };

describe("mensagens por dia da semana", () => {
  test("sábado: bom dia 8:30 e fechamento 13:45 tocam; os da semana, não", () => {
    expect(estaNaHora(bomDiaSabado, new Date(2026, 11, 19, 8, 30))).toBe(true);
    expect(estaNaHora(fechamentoSabado, new Date(2026, 11, 19, 13, 45))).toBe(true);
    expect(estaNaHora(bomDiaSemana, new Date(2026, 11, 19, 6, 30))).toBe(false);
    expect(estaNaHora(fechamentoSemana, new Date(2026, 11, 19, 22, 45))).toBe(false);
  });

  test("segunda a sexta: bom dia 6:30 e fechamento 22:45 tocam; os de sábado, não", () => {
    expect(estaNaHora(bomDiaSemana, new Date(2026, 11, 21, 6, 30))).toBe(true);
    expect(estaNaHora(fechamentoSemana, new Date(2026, 11, 21, 22, 45))).toBe(true);
    expect(estaNaHora(bomDiaSabado, new Date(2026, 11, 21, 8, 30))).toBe(false);
    expect(estaNaHora(fechamentoSabado, new Date(2026, 11, 21, 13, 45))).toBe(false);
  });

  test("domingo não toca nenhuma das quatro", () => {
    for (const p of [bomDiaSemana, fechamentoSemana, bomDiaSabado, fechamentoSabado]) {
      const [h, m] = p.time.split(":").map(Number);
      expect(estaNaHora(p, new Date(2026, 11, 20, h, m))).toBe(false);
    }
  });

  test("fora do horário ou desmarcada não toca", () => {
    expect(estaNaHora(bomDiaSabado, new Date(2026, 11, 19, 8, 31))).toBe(false);
    expect(estaNaHora({ ...bomDiaSabado, daily: false }, new Date(2026, 11, 19, 8, 30))).toBe(false);
  });

  test("mensagem antiga sem dias continua todo dia; sem nenhum dia, nunca", () => {
    expect(tocaNoDia({ daily: true, time: "10:00" }, 6)).toBe(true);
    expect(tocaNoDia({ daily: true, time: "10:00", days: [] }, 6)).toBe(false);
  });

  test("fechamento repete de 5 em 5 minutos e encerra no horário de fechar", () => {
    // Segunda: aviso 22:45, repete 22:50 e 22:55, encerramento 23:00.
    for (const [h, m] of [[22, 45], [22, 50], [22, 55]] as const) {
      expect(estaNaHora(fechamentoSemana, new Date(2026, 11, 21, h, m))).toBe(true);
    }
    expect(estaNaHora(fechamentoSemana, new Date(2026, 11, 21, 23, 0))).toBe(false);
    expect(estaNaHora(encerramentoSemana, new Date(2026, 11, 21, 23, 0))).toBe(true);
    // Sábado: aviso 13:45, repete 13:50 e 13:55, encerramento 14:00.
    for (const [h, m] of [[13, 45], [13, 50], [13, 55]] as const) {
      expect(estaNaHora(fechamentoSabado, new Date(2026, 11, 19, h, m))).toBe(true);
    }
    expect(estaNaHora(fechamentoSabado, new Date(2026, 11, 19, 14, 0))).toBe(false);
    expect(estaNaHora(encerramentoSabado, new Date(2026, 11, 19, 14, 0))).toBe(true);
    // Repetição não vaza para o outro dia nem para o domingo.
    expect(estaNaHora(fechamentoSemana, new Date(2026, 11, 19, 22, 50))).toBe(false);
    expect(estaNaHora(fechamentoSabado, new Date(2026, 11, 21, 13, 50))).toBe(false);
    expect(estaNaHora(encerramentoSemana, new Date(2026, 11, 20, 23, 0))).toBe(false);
    expect(estaNaHora(encerramentoSabado, new Date(2026, 11, 20, 14, 0))).toBe(false);
    // Horários mostrados na tela acompanham o horário do aviso.
    expect(horariosDoPreset(fechamentoSemana)).toEqual(["22:45", "22:50", "22:55"]);
    expect(horariosDoPreset(fechamentoSabado)).toEqual(["13:45", "13:50", "13:55"]);
    expect(horariosDoPreset({ ...fechamentoSemana, time: "22:40" })).toEqual(["22:40", "22:45", "22:50"]);
    expect(horariosDoPreset(encerramentoSemana)).toEqual(["23:00"]);
  });

  test("rótulo dos dias para a tela", () => {
    expect(rotuloDias(bomDiaSemana)).toBe("segunda a sexta");
    expect(rotuloDias(fechamentoSabado)).toBe("sábado");
    expect(rotuloDias({ daily: true, time: "10:00" })).toBe("todo dia");
  });

  test("Natal a cada 20 minutos, separado do automático de 15", () => {
    const natal = { daily: false, time: "", repeatEveryMinutes: 20 };
    const t0 = new Date(2026, 11, 21, 9, 0).getTime();
    expect(repeticaoDevida(natal, 0, t0)).toBe(false);
    expect(repeticaoDevida(natal, t0, t0 + 15 * 60_000)).toBe(false);
    expect(repeticaoDevida(natal, t0, t0 + 20 * 60_000)).toBe(true);
    expect(repeticaoDevida({ ...natal, repeatEveryMinutes: 0 }, t0, t0 + 60 * 60_000)).toBe(false);
  });

  test("Natal de 15 em 15 não zera o relógio do automático de 25", () => {
    // Caso real de 22/12: Natal repetindo a cada 15 minutos e anúncio
    // automático a cada 25 — só o Natal falava, porque cada fala dele
    // empurrava o automático para daqui a 25 minutos.
    const t0 = new Date(2026, 11, 22, 10, 0).getTime();
    const base = { ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: t0 };
    // 10:15 o Natal falou; 10:24 o automático ainda não venceu os 25.
    expect(anuncioAutomaticoDevido({ ...base, ultimoAnuncioMs: t0 + 15 * 60_000, agoraMs: t0 + 24 * 60_000 })).toBe(false);
    // 10:25 venceu, mesmo com o Natal tendo falado às 10:15.
    expect(anuncioAutomaticoDevido({ ...base, ultimoAnuncioMs: t0 + 15 * 60_000, agoraMs: t0 + 25 * 60_000 })).toBe(true);
    // Natal e automático vencendo juntos (10:30): respiro de 1 minuto
    // para não emendar as falas, sem perder a vez do automático.
    expect(anuncioAutomaticoDevido({ ...base, ultimoAnuncioMs: t0 + 30 * 60_000, agoraMs: t0 + 30 * 60_000 + 20_000 })).toBe(false);
    expect(anuncioAutomaticoDevido({ ...base, ultimoAnuncioMs: t0 + 30 * 60_000, agoraMs: t0 + 31 * 60_000 })).toBe(true);
    // Desligado nunca é devido; intervalo curto respeita o mínimo de 5.
    expect(anuncioAutomaticoDevido({ ...base, ligado: false, ultimoAnuncioMs: 0, agoraMs: t0 + 90 * 60_000 })).toBe(false);
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 1, ultimoAutomaticoMs: t0, ultimoAnuncioMs: 0, agoraMs: t0 + 4 * 60_000 })).toBe(false);
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 1, ultimoAutomaticoMs: t0, ultimoAnuncioMs: 0, agoraMs: t0 + 5 * 60_000 })).toBe(true);
  });

  test("relógio vazio do automático, sozinho, não é devido sem reconciliar", () => {
    // A chave antiga era gravada por cada fala do Natal; a nova nasce
    // vazia. Quem decide a primeira fala é a reconciliação de
    // abertura (teste abaixo). Ligar na mão grava o relógio já
    // vencido e fala na hora.
    expect(CHAVE_RELOGIO_AUTOMATICO).not.toBe("alt-gym-messages-last-auto");
    const t0 = new Date(2026, 11, 22, 13, 9).getTime();
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: 0, ultimoAnuncioMs: 0, agoraMs: t0 })).toBe(false);
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: t0 - 25 * 60_000, ultimoAnuncioMs: 0, agoraMs: t0 })).toBe(true);
  });

  test("rajada ao reabrir: respiro entre qualquer automática", () => {
    // Caso real de 22/12 13:09: fechou tudo, reabriu e disparou uma
    // atrás da outra. Respiro de 1 minuto vale para pendente,
    // repetição e automático; vencido há dois intervalos ou mais
    // (programa fechado) não fala fora de hora.
    const t0 = new Date(2026, 11, 22, 13, 9).getTime();
    expect(respiroRespeitado(0, t0)).toBe(true);
    expect(respiroRespeitado(t0, t0 + 5_000)).toBe(false);
    expect(respiroRespeitado(t0, t0 + 59_000)).toBe(false);
    expect(respiroRespeitado(t0, t0 + 60_000)).toBe(true);
    // Natal 15: vencido há 16 (tick atrasado) fala; há 30+ volta ao relógio.
    expect(vencidoDemais(t0 - 16 * 60_000, 15, t0)).toBe(false);
    expect(vencidoDemais(t0 - 30 * 60_000, 15, t0)).toBe(true);
    // Automático 25: vencido há 26 fala; há 50+ volta ao relógio.
    expect(vencidoDemais(t0 - 26 * 60_000, 25, t0)).toBe(false);
    expect(vencidoDemais(t0 - 50 * 60_000, 25, t0)).toBe(true);
    expect(vencidoDemais(0, 25, t0)).toBe(false);
    expect(vencidoDemais(t0 + 60_000, 25, t0)).toBe(false);
  });

  test("abertura depois de fechado: uma devida fala logo, a outra espera o intervalo", () => {
    // Caso real de 23/12: programa fechado de ontem para hoje, Natal
    // de 15 e automático de 25 vencidos há muitas horas. Voltar os
    // dois para "agora" = 5 minutos de silêncio na abertura (primeira
    // fala só aos 15). Deixar os dois vencidos = rajada de 22/12.
    const abertura = new Date(2026, 11, 23, 9, 3).getTime();
    const ontem = new Date(2026, 11, 22, 22, 40).getTime();
    // Natal tem a vez de falar logo: relógio fica exatamente vencido.
    const natal = reconciliarRelogioNaAbertura({
      ultimaVezMs: ontem, intervaloMinutos: 15, agoraMs: abertura, podeFalarLogo: true,
    });
    expect(natal.devidaLogo).toBe(true);
    expect(repeticaoDevida({ daily: false, time: "", repeatEveryMinutes: 15 }, natal.ultimaVezMs, abertura)).toBe(true);
    // Automático volta para o relógio dele: próxima só depois dos 25.
    const auto = reconciliarRelogioNaAbertura({
      ultimaVezMs: ontem, intervaloMinutos: 25, agoraMs: abertura, podeFalarLogo: false,
    });
    expect(auto).toEqual({ ultimaVezMs: abertura, devidaLogo: false });
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: auto.ultimaVezMs, ultimoAnuncioMs: abertura, agoraMs: abertura + 24 * 60_000 })).toBe(false);
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: auto.ultimaVezMs, ultimoAnuncioMs: abertura, agoraMs: abertura + 25 * 60_000 })).toBe(true);
    // Sem repetição marcada, o automático é quem fala logo.
    const autoLogo = reconciliarRelogioNaAbertura({
      ultimaVezMs: 0, intervaloMinutos: 25, agoraMs: abertura, podeFalarLogo: true,
    });
    expect(autoLogo.devidaLogo).toBe(true);
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: autoLogo.ultimaVezMs, ultimoAnuncioMs: 0, agoraMs: abertura })).toBe(true);
    // Relógio dentro do intervalo não é mexido: reabrir 2 minutos
    // depois de falar não repete nada fora de hora.
    const dentro = reconciliarRelogioNaAbertura({
      ultimaVezMs: abertura - 2 * 60_000, intervaloMinutos: 15, agoraMs: abertura, podeFalarLogo: true,
    });
    expect(dentro).toEqual({ ultimaVezMs: abertura - 2 * 60_000, devidaLogo: false });
    // Registro no futuro também reconcilia sem travar nem disparar duas.
    expect(reconciliarRelogioNaAbertura({
      ultimaVezMs: abertura + 3_600_000, intervaloMinutos: 15, agoraMs: abertura, podeFalarLogo: false,
    })).toEqual({ ultimaVezMs: abertura, devidaLogo: false });
  });

  test("registro no futuro não dispara fora de hora", () => {
    // O motor regrava o relógio para agora e a contagem recomeça no
    // intervalo configurado, sem travar e sem rajada.
    const t0 = new Date(2026, 11, 22, 12, 0).getTime();
    const natal = { daily: false, time: "", repeatEveryMinutes: 15 };
    expect(repeticaoDevida(natal, t0 + 60 * 60_000, t0)).toBe(false);
    expect(anuncioAutomaticoDevido({ ligado: true, intervaloMinutos: 25, ultimoAutomaticoMs: t0 + 60 * 60_000, ultimoAnuncioMs: 0, agoraMs: t0 })).toBe(false);
  });

  test("duas mensagens no mesmo minuto entram as duas na fila", () => {
    const t0 = new Date(2026, 11, 22, 12, 0).getTime();
    let fila = enqueuePendingDaily([], { presetId: "a", dailyKey: "a|hoje 12:00", expiresAt: t0 + 900_000 });
    fila = enqueuePendingDaily(fila, { presetId: "b", dailyKey: "b|hoje 12:00", expiresAt: t0 + 900_000 });
    fila = enqueuePendingDaily(fila, { presetId: "a", dailyKey: "a|hoje 12:00", expiresAt: t0 + 900_000 });
    expect(fila.map((p) => p.presetId)).toEqual(["a", "b"]);
    // Já falada não volta; vencida e malformada saem da fila.
    expect(enqueuePendingDaily(fila, { presetId: "c", dailyKey: "c|hoje 12:00", expiresAt: t0 + 900_000 }, ["c|hoje 12:00"])).toEqual(fila);
    expect(prunePendingDaily([...fila, null, { presetId: "x" }, { presetId: "y", dailyKey: "y|ontem", expiresAt: t0 - 1 }], t0, ["a|hoje 12:00"]).map((p) => p.presetId)).toEqual(["b"]);
    expect(prunePendingDaily("quebrado", t0)).toEqual([]);
  });
});

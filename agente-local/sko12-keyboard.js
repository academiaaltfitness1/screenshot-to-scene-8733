"use strict";

/*
 * Mantem o utilitario oficial do teclado SKO-12 ativo sem abrir instancias
 * duplicadas. Nao encerra processos existentes do SCA Fit.
 *
 * Uso no agente principal:
 *   const { createSko12Keeper } = require("./sko12-keyboard");
 *   const sko12 = createSko12Keeper(log);
 *   sko12.ensureActive("inicio_agente");
 *   // Dentro do tratamento de um pedido de acesso Henry:
 *   sko12.ensureActive("evento_henry");
 */
var childProcess = require("child_process");
var path = require("path");

var EXE_PATH = "C:\\PROSISTEMAS\\SCA\\scaTeclado.exe";
var EXE_NAME = path.basename(EXE_PATH);
var CHECK_INTERVAL_MS = 5000;

function createSko12Keeper(log) {
  log = typeof log === "function" ? log : function () {};
  var child = null;
  var inFlight = null;
  var lastAttemptAt = 0;

  function writeLog() {
    try { log.apply(null, arguments); } catch (e) {}
  }

  function findExisting(callback) {
    // tasklist evita iniciar uma segunda instancia caso o SCA Fit ja tenha
    // aberto o mesmo executavel. A verificacao e conservadora por nome:
    // se houver qualquer scaTeclado.exe, nao inicia outro.
    childProcess.execFile(
      "tasklist.exe",
      ["/FI", "IMAGENAME eq " + EXE_NAME, "/FO", "CSV", "/NH"],
      { windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 },
      function (err, stdout, stderr) {
        if (err) {
          return callback(new Error("Nao foi possivel verificar processos existentes: " + err.message));
        }
        var output = String(stdout || "");
        var exists = output.toLowerCase().indexOf(EXE_NAME.toLowerCase()) >= 0;
        callback(null, exists);
      }
    );
  }

  function ensureActive(reason) {
    if (process.platform !== "win32") {
      writeLog("SKO-12: inicializacao ignorada; sistema operacional nao e Windows.");
      return Promise.resolve({ ok: false, reason: "nao_windows" });
    }
    if (child && child.exitCode === null && !child.killed) {
      return Promise.resolve({ ok: true, alreadyActive: true, source: "instancia_iniciada_pelo_agente" });
    }
    if (inFlight) return inFlight;

    var now = Date.now();
    if (now - lastAttemptAt < CHECK_INTERVAL_MS) {
      return Promise.resolve({ ok: false, reason: "verificacao_em_intervalo" });
    }
    lastAttemptAt = now;

    inFlight = new Promise(function (resolve) {
      findExisting(function (checkError, exists) {
        if (checkError) {
          writeLog("SKO-12: erro ao verificar scaTeclado.exe:", checkError.message);
          inFlight = null;
          return resolve({ ok: false, error: "verificacao_falhou" });
        }
        if (exists) {
          writeLog("SKO-12: scaTeclado.exe ja esta em execucao; nenhuma instancia adicional sera aberta. Motivo:", reason || "nao_informado");
          inFlight = null;
          return resolve({ ok: true, alreadyActive: true, source: "processo_existente" });
        }

        var spawned;
        try {
          spawned = childProcess.spawn(EXE_PATH, [], {
            cwd: path.dirname(EXE_PATH),
            detached: true,
            windowsHide: true,
            stdio: "ignore"
          });
        } catch (e) {
          writeLog("SKO-12: falha ao iniciar " + EXE_PATH + ":", e.message);
          inFlight = null;
          return resolve({ ok: false, error: "falha_ao_iniciar" });
        }

        child = spawned;
        var settled = false;
        spawned.once("spawn", function () {
          writeLog("SKO-12: scaTeclado.exe iniciado com sucesso (PID " + spawned.pid + "). Motivo:", reason || "nao_informado");
          try { spawned.unref(); } catch (e) {}
          if (!settled) {
            settled = true;
            inFlight = null;
            resolve({ ok: true, started: true, pid: spawned.pid });
          }
        });
        spawned.once("error", function (e) {
          writeLog("SKO-12: erro ao iniciar executavel (caminho/permissao):", e.message);
          if (child === spawned) child = null;
          if (!settled) {
            settled = true;
            inFlight = null;
            resolve({ ok: false, error: "erro_execucao", message: e.message });
          }
        });
        spawned.once("exit", function (code, signal) {
          writeLog("SKO-12: scaTeclado.exe encerrou. Codigo:", code, "Sinal:", signal || "nenhum");
          if (child === spawned) child = null;
        });
      });
    });

    return inFlight;
  }

  return { ensureActive: ensureActive };
}

module.exports = { createSko12Keeper: createSko12Keeper };

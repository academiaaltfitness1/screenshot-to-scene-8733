/**
 * Cache persistente do áudio gerado das mensagens editadas.
 *
 * Antes o áudio vivia só em memória: fechar/abrir o programa apagava
 * tudo e o anúncio automático dependia de gerar de novo na hora — se a
 * geração falhasse, a mensagem não falava. Agora o áudio da frase
 * exata fica guardado neste aparelho (IndexedDB): gerou uma vez, o
 * automático toca o guardado sem depender do serviço de voz. Alterar
 * a frase muda a chave, então áudio de frase antiga nunca é reusado.
 */

const DB_NAME = "alt-gym-generated-voice-v1";
const STORE = "audios";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadPersistedGeneratedVoice(spoken: string): Promise<string[] | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<string[] | null>((resolve) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(spoken);
      request.onsuccess = () => {
        const value = request.result as { audios?: unknown } | undefined;
        const audios = Array.isArray(value?.audios)
          ? value.audios.filter((audio): audio is string => typeof audio === "string" && audio.length > 0)
          : [];
        resolve(audios.length ? audios : null);
      };
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function savePersistedGeneratedVoice(spoken: string, audios: string[]): Promise<void> {
  if (!audios.length) return;
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ audios, savedAt: Date.now() }, spoken);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* sem persistência, vale o cache em memória desta sessão */
  } finally {
    db.close();
  }
}

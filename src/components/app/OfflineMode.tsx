import { useCallback, useEffect, useState } from "react";
import { CloudOff, RefreshCw, Save, Wifi } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type QueueItem =
  | { id: string; kind: "aluno"; name: string; whatsapp: string; birth_date: string; createdAt: string }
  | { id: string; kind: "treino"; studentName: string; letter: string; exercisesText: string; createdAt: string };

const KEY = "alt-offline-queue-v1";
const load = (): QueueItem[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };
const save = (items: QueueItem[]) => localStorage.setItem(KEY, JSON.stringify(items));

/** Sem internet: cadastro e treino ficam guardados no computador e sincronizam ao voltar. */
export function OfflineMode() {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [queue, setQueue] = useState<QueueItem[]>(load);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(""); const [whatsapp, setWhatsapp] = useState(""); const [birth, setBirth] = useState("");
  const [studentName, setStudentName] = useState(""); const [letter, setLetter] = useState("A"); const [exercises, setExercises] = useState("");

  const sync = useCallback(async () => {
    const items = load();
    if (!items.length || !navigator.onLine) return;
    const remaining: QueueItem[] = [];
    for (const item of items) {
      try {
        if (item.kind === "aluno") {
          const { error } = await supabase.from("students").insert({ name: item.name, whatsapp: item.whatsapp || null, birth_date: item.birth_date || null, status: "ativo" });
          if (error) throw error;
        } else {
          const { data: found } = await supabase.from("students").select("id,name").ilike("name", item.studentName.trim()).limit(1);
          const student = found?.[0];
          if (!student) { remaining.push(item); continue; }
          const { data: workout, error } = await supabase.from("workouts").insert({ student_id: student.id, letter: item.letter, name: `Treino ${item.letter}` }).select().single();
          if (error) throw error;
          const rows = item.exercisesText.split("\n").map((l) => l.trim()).filter(Boolean).map((exercise, k) => ({ exercise, sets: 3, reps: "12", workout_id: workout.id, sort_order: k }));
          if (rows.length) await supabase.from("workout_exercises").insert(rows);
        }
      } catch { remaining.push(item); }
    }
    save(remaining); setQueue(remaining);
    if (remaining.length < items.length) toast.success("Internet voltou: lançamentos offline sincronizados com o ALT FITNESS.");
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      // Aplicativo instalado (celular) precisa pegar a versão nova sozinho
      // depois de publicar, sem depender de fechar nos recentes: procura
      // atualização ao abrir e ao voltar para a tela, e recarrega uma vez
      // quando a versão nova assume.
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });
      void navigator.serviceWorker.register("/sw.js").then((registration) => {
        const check = () => { void registration.update().catch(() => undefined); };
        check();
        const onVisible = () => { if (document.visibilityState === "visible") check(); };
        document.addEventListener("visibilitychange", onVisible);
      }).catch(() => undefined);
    }
    const on = () => { setOnline(true); void sync(); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    void sync();
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [sync]);

  const add = (item: QueueItem) => { const next = [...queue, item]; save(next); setQueue(next); toast.success("Guardado neste computador. Sincroniza quando a internet voltar."); void sync(); };

  return (
    <>
      <button type="button" onClick={() => setOpen((v) => !v)} className={`fixed bottom-10 right-3 z-40 inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-black shadow-lg ${online ? "bg-emerald-500 text-white" : "bg-red-500 text-white"}`}>
        {online ? <Wifi className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
        {online ? "Online" : "Sem internet — trabalhando offline"}
        {queue.length > 0 && <span className="rounded-full bg-white px-2 text-black">{queue.length} pendente(s)</span>}
      </button>
      {open && (
        <div className="fixed bottom-24 right-3 z-40 grid max-h-[75vh] w-[min(430px,94vw)] gap-3 overflow-auto rounded-xl border border-border bg-card p-4 shadow-2xl">
          <h3 className="font-black">Trabalho offline</h3>
          <p className="text-xs text-muted-foreground">Cadastre alunos e monte treinos mesmo sem internet. Fica guardado neste computador e, quando a internet voltar, o ALT envia tudo sozinho.</p>
          <div className="grid gap-2 rounded border border-border p-2">
            <p className="text-sm font-bold">Novo aluno</p>
            <Input placeholder="Nome do aluno" value={name} onChange={(e) => setName(e.target.value)} />
            <Input placeholder="WhatsApp" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
            <label className="text-xs font-semibold">Data de nascimento<Input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} /></label>
            <Button size="sm" disabled={!name.trim()} onClick={() => { add({ id: String(Date.now()), kind: "aluno", name: name.trim(), whatsapp, birth_date: birth, createdAt: new Date().toISOString() }); setName(""); setWhatsapp(""); setBirth(""); }}><Save /> Guardar cadastro</Button>
          </div>
          <div className="grid gap-2 rounded border border-border p-2">
            <p className="text-sm font-bold">Montar treino</p>
            <Input placeholder="Nome do aluno (igual ao cadastro)" value={studentName} onChange={(e) => setStudentName(e.target.value)} />
            <select className="h-9 rounded border border-border bg-background px-2" value={letter} onChange={(e) => setLetter(e.target.value)}>
              {["A","B","C","D"].map((l) => <option key={l} value={l}>Treino {l}</option>)}
            </select>
            <textarea className="min-h-28 rounded border border-border bg-background p-2 text-sm" placeholder={"Um exercício por linha:\nSupino reto 4x12\nCrucifixo 3x15"} value={exercises} onChange={(e) => setExercises(e.target.value)} />
            <Button size="sm" disabled={!studentName.trim() || !exercises.trim()} onClick={() => { add({ id: String(Date.now()), kind: "treino", studentName, letter, exercisesText: exercises, createdAt: new Date().toISOString() }); setExercises(""); }}><Save /> Guardar treino</Button>
          </div>
          {queue.length > 0 && (
            <div className="grid gap-1 text-sm">
              <p className="font-bold">Aguardando sincronizar ({queue.length})</p>
              {queue.map((q) => <p key={q.id} className="rounded bg-muted px-2 py-1">{q.kind === "aluno" ? `Aluno: ${q.name}` : `Treino ${q.letter}: ${q.studentName}`}</p>)}
              <Button size="sm" variant="outline" onClick={() => void sync()}><RefreshCw /> Sincronizar agora</Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

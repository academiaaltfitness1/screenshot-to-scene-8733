import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Save, Upload, Image as ImageIcon } from "lucide-react";
import { supabase } from "@/lib/supabase-app";
import type { Tables } from "@/integrations/supabase/types";
import { ModuleWindow } from "@/components/shell/ModuleWindow";
import { Field } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { settingsQuery } from "@/hooks/use-staff";
import { errMsg } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/sistema")({
  head: () => ({
    meta: [
      { title: "Configurações do Sistema — ALT FITNESS" },
      { name: "description", content: "Dados da academia, chave Pix, tolerância e alertas." },
      { property: "og:title", content: "Configurações do Sistema — ALT FITNESS" },
      { property: "og:description", content: "Dados da academia, chave Pix, tolerância e alertas." },
    ],
  }),
  component: SistemaPage,
});

type Settings = Tables<"settings">;

function SistemaPage() {
  const qc = useQueryClient();
  const { data } = useQuery(settingsQuery);
  const [f, setF] = useState<Partial<Settings>>({});
  const [mascotFile, setMascotFile] = useState<File | null>(null);
  const [uploadingMascot, setUploadingMascot] = useState(false);
  const initialized = useRef(false);
  useEffect(() => {
    // settings recarrega a cada 10s (heartbeat do agente); só preencher o
    // formulário na primeira vez para não apagar o que está sendo editado.
    if (data && !initialized.current) {
      initialized.current = true;
      setF(data);
    }
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("settings")
        .update({
          gym_name: f.gym_name ?? "",
          phone: f.phone ?? "",
          address: f.address ?? "",
          pix_key: (f.pix_key ?? "").trim(),
          tolerance_days: Number(f.tolerance_days ?? 5),
          bill_alert_days: Number(f.bill_alert_days ?? 3),
          welcome_message: f.welcome_message ?? "Bem-vindo",
          dashboard_mascot_url: f.dashboard_mascot_url ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Configurações salvas");
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const uploadMascot = async () => {
    if (!mascotFile) return;
    if (!mascotFile.type.startsWith("image/")) {
      toast.error("Selecione um arquivo de imagem.");
      return;
    }
    if (mascotFile.size > 15 * 1024 * 1024) {
      toast.error("A imagem deve ter no máximo 15 MB.");
      return;
    }
    setUploadingMascot(true);
    try {
      // Sem depender de bucket de storage: reduz a imagem no navegador e
      // guarda a cópia otimizada junto das configurações.
      const bitmap = await createImageBitmap(mascotFile);
      const maxSide = 900;
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Não foi possível preparar a imagem.");
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let dataUrl = canvas.toDataURL("image/webp", 0.85);
      if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/png");
      if (dataUrl.length > 1_500_000) dataUrl = canvas.toDataURL("image/jpeg", 0.8);
      const { error } = await supabase
        .from("settings")
        .update({ dashboard_mascot_url: dataUrl, updated_at: new Date().toISOString() })
        .eq("id", 1);
      if (error) throw error;
      setF((current) => ({ ...current, dashboard_mascot_url: dataUrl }));
      setMascotFile(null);
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success("Imagem salva e aplicada no painel.");
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setUploadingMascot(false);
    }
  };

  const text = (k: keyof Settings, label: string, hint?: string) => (
    <Field label={label}>
      <Input value={String(f[k] ?? "")} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </Field>
  );

  return (
    <ModuleWindow
      module="sistema"
      overlay
      actions={
        <Button size="sm" variant="accent" onClick={() => save.mutate()}>
          <Save /> Salvar
        </Button>
      }
    >
      <div className="mx-auto grid max-w-3xl gap-6 p-6">
        <section className="grid gap-3 sm:grid-cols-2">
          <h3 className="text-lg font-bold sm:col-span-2">Personalizar tela inicial interna</h3>
          <div className="grid gap-3 sm:col-span-2">
            <p className="text-sm text-muted-foreground">Escolha a imagem do tubarão exibida dentro do painel após entrar no sistema. A imagem padrão continua disponível quando nenhuma imagem personalizada estiver salva.</p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-lg border bg-muted">
                {f.dashboard_mascot_url ? <img src={f.dashboard_mascot_url} alt="Prévia do mascote do painel" className="h-full w-full object-contain" /> : <ImageIcon className="h-8 w-8 text-muted-foreground" />}
              </div>
              <div className="grid gap-2">
                <Input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => setMascotFile(e.target.files?.[0] ?? null)} />
                <Button type="button" size="sm" variant="outline" disabled={!mascotFile || uploadingMascot} onClick={uploadMascot}>
                  <Upload /> {uploadingMascot ? "Enviando..." : "Enviar imagem"}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setF((current) => ({ ...current, dashboard_mascot_url: null }))}>
                  Restaurar imagem padrão
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Formatos: PNG, JPG ou WEBP. A imagem é reduzida automaticamente. A tela externa preta com o tubarão não é afetada.</p>
          </div>
        </section>
        <section className="grid gap-3 sm:grid-cols-2">
          <h3 className="text-lg font-bold sm:col-span-2">Dados da academia</h3>
          {text("gym_name", "Nome da academia")}
          {text("phone", "Telefone / WhatsApp")}
          <div className="sm:col-span-2">{text("address", "Endereço")}</div>
        </section>
        <section className="grid gap-3 sm:grid-cols-2">
          <h3 className="text-lg font-bold sm:col-span-2">Financeiro</h3>
          {text("pix_key", "Chave Pix da academia (editável)", "A chave da academia já vem salva aqui e é ela que aparece para o aluno no alerta de mensalidade, na aba Pagamentos e no QR Pix. Para trocar, apague, escreva a nova e toque em Salvar — vale na hora para todos os alunos.")}
          {text("bill_alert_days", "Avisar contas com quantos dias de antecedência")}
        </section>
        <section className="grid gap-3 sm:grid-cols-2">
          <h3 className="text-lg font-bold sm:col-span-2">Bloqueio de acesso</h3>
          {text("tolerance_days", "Dias de tolerância após o vencimento", "Depois disso a catraca bloqueia automaticamente.")}
          {text("welcome_message", "Mensagem de boas-vindas no visor")}
        </section>
      </div>
    </ModuleWindow>
  );
}

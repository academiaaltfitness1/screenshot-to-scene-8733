// Método da prescrição (Único/Bi-set/Tri-set/Super-set/Drop-set/Cluster-set).
// O método mora num marcador no início das observações do exercício:
// [[ALT_TECHNIQUE:bi-set:grupo]] — exercícios do mesmo grupo formam o
// conjunto que o aluno vê num quadradinho só.
export const TECHNIQUE_COUNT: Record<string, number> = {
  none: 1, "bi-set": 2, "tri-set": 3, "super-set": 4, "drop-set": 1, "cluster-set": 1,
};
export const TECHNIQUE_LABELS: Record<string, string> = {
  "bi-set": "Bi-Set", "tri-set": "Tri-Set", "super-set": "Super-Set",
  "drop-set": "Drop-Set", "cluster-set": "Cluster-Set",
};
export const TECHNIQUE_DESCRIPTIONS: Record<string, string> = {
  "bi-set": "2 exercícios juntos: faça um atrás do outro, sem descanso entre eles. Descanse só depois do último e repita a combinação.",
  "tri-set": "3 exercícios juntos: faça um atrás do outro, sem descanso entre eles. Descanse só depois do último e repita a combinação.",
  "super-set": "4 exercícios juntos: faça um atrás do outro, sem descanso entre eles. Descanse só depois do último e repita a combinação.",
  "drop-set": "Carga pesada: faça as repetições e, sem descanso, diminua a carga e continue — umas 3 reduções fecham 1 série. Aí descansa e faz de novo.",
  "cluster-set": "Mesma carga pesada o tempo todo: faça umas 5 repetições, descanse só um pouquinho e faça de novo, sem mudar a carga.",
};
export const COMBINED_TECHNIQUES = ["bi-set", "tri-set", "super-set"];

export function parseTechnique(value?: string | null) {
  const match = (value ?? "").match(/^\[\[ALT_TECHNIQUE:([a-z-]+):([a-zA-Z0-9_-]+)\]\]/);
  return match
    ? { type: match[1] ?? "", group: match[2] ?? "", text: (value ?? "").slice(match[0].length).replace(/^\s*\|\s*/, "").trim() }
    : { type: "", group: "", text: value ?? "" };
}
export function withTechnique(value: string, type: string, group: string) {
  const parsed = parseTechnique(value);
  const marker = type ? `[[ALT_TECHNIQUE:${type}:${group}]]` : "";
  return [marker, parsed.text].filter(Boolean).join(parsed.text && marker ? " | " : "");
}

/** Agrupa a lista ordenada: conjunto do método vira um bloco só. */
export function groupByTechnique<T extends { notes?: string | null }>(exercises: T[]) {
  const blocks: { type: string; group: string; items: T[]; start: number }[] = [];
  const seen = new Set<string>();
  exercises.forEach((ex, index) => {
    const tech = parseTechnique(ex.notes);
    if (tech.type && tech.group && COMBINED_TECHNIQUES.includes(tech.type)) {
      if (seen.has(tech.group)) return;
      seen.add(tech.group);
      blocks.push({
        type: tech.type, group: tech.group, start: index,
        items: exercises.filter((x) => parseTechnique(x.notes).group === tech.group),
      });
    } else {
      blocks.push({ type: tech.type, group: tech.group, items: [ex], start: index });
    }
  });
  return blocks;
}

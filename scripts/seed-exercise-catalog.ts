import { createClient } from "@supabase/supabase-js";

const DATASET_URL = "https://raw.githubusercontent.com/RepDB/exercise-dataset/main/exercises.json";
const IMAGE_BASE = "https://raw.githubusercontent.com/RepDB/exercise-dataset/main/";

const replacements: Array<[string, string]> = [
  ["Press por Encima de la Cabeza", "Desenvolvimento acima da cabeça"], ["Press de Hombros", "Desenvolvimento de ombros"],
  ["Press Militar", "Desenvolvimento militar"], ["Press de Banca", "Supino"], ["Jalón al Pecho", "Puxada pela frente"],
  ["Prensa de piernas", "Leg press"], ["Peso Muerto Rumano", "Levantamento terra romeno"], ["Peso Muerto", "Levantamento terra"],
  ["Curl de Piernas", "Flexão de pernas"], ["Curl de Muñeca", "Rosca de punho"], ["Rueda Abdominal", "Roda abdominal"],
  ["Bicicleta de Aire", "Air bike"], ["Domo de Equilibrio", "Bosu"], ["Pelota de Estabilidad", "Bola suíça"],
  ["Puente de Glúteos", "Ponte de glúteos"], ["Empuje de Cadera", "Elevação pélvica"],
  ["Máquina de Remo", "Remo ergométrico"], ["Hidrante de Fuego", "Abdução de quadril em quatro apoios"],
  ["Almejas", "Abdução de quadril deitada"], ["Pájaro Invertido", "Crucifixo inverso"],
  ["Dominadas", "Barra fixa"], ["Dominada", "Barra fixa"], ["Jalón", "Puxada"], ["Sentadilla", "Agachamento"],
  ["Zancada", "Avanço"], ["Elevación", "Elevação"], ["Curl", "Rosca"], ["Fondos", "Mergulho"],
  ["Flexiones", "Flexão de braço"], ["Flexión", "Flexão"], ["Push-Ups", "Flexão de braço"], ["Push-Up", "Flexão de braço"],
  ["Aperturas", "Crucifixo"], ["Extensión", "Extensão"], ["Estiramiento", "Alongamento"], ["Remo", "Remada"],
  ["Caminata", "Caminhada"], ["Correr", "Corrida"], ["Plancha", "Prancha"], ["Paseo", "Caminhada"],
  ["Banda Elástica", "elástico"], ["Mancuernas", "halteres"], ["Pesas Rusas", "kettlebells"], ["Pesa Rusa", "kettlebell"],
  ["Peso Corporal", "peso corporal"], ["Pantorrillas", "panturrilhas"], ["Pantorrilla", "panturrilha"],
  ["Isquiotibiales", "posterior de coxa"], ["Cuádriceps", "quadríceps"], ["Hombros", "ombros"], ["Hombro", "ombro"],
  ["Pecho", "peitoral"], ["Espalda", "costas"], ["Abdominales", "abdominais"], ["Abdominal", "abdominal"],
  ["Rodilla", "joelho"], ["Piernas", "pernas"], ["Pierna", "perna"], ["Cuello", "pescoço"],
  ["De Pie", "em pé"], ["Tumbado", "deitado"], ["Arrodillado", "ajoelhado"], ["Búlgara", "búlgaro"],
  ["Cerrado", "fechado"], ["Abierto", "aberto"], ["Agarre", "pegada"], ["Ancho", "aberta"],
  ["Talones", "calcanhares"], ["Tijera", "afundo"], ["Pelota", "bola"], ["Caja", "caixa"], ["Pared", "parede"],
  ["Cuerdas", "cordas"], ["Cuerda", "corda"], ["Equilibrio", "equilíbrio"], ["Sostén", "isometria"],
  ["Rusa", "russa"], ["Ruso", "russo"], ["Aire", "ar"], ["Polea", "polia"], ["Brazos", "braços"],
  ["Brazo", "braço"], ["Tobillo", "tornozelo"], ["Dorsales", "dorsais"], ["Mantenimiento", "sustentação"],
  ["A Una Pierna", "unilateral"], ["Una Pierna", "uma perna"], ["a Un Brazo", "com um braço"], ["con", "com"],
];
const musclePt: Record<string, string> = {
  abductors: "abdutores", adductors: "adutores", anterior_deltoid: "deltoide anterior",
  biceps_brachii: "bíceps", brachialis: "braquial", brachioradialis: "braquiorradial",
  erector_spinae: "eretores da coluna", forearm_extensors: "extensores do antebraço",
  forearm_flexors: "flexores do antebraço", gastrocnemius: "gastrocnêmio",
  gluteus_maximus: "glúteo máximo", gluteus_medius: "glúteo médio", hamstrings: "posterior de coxa",
  hip_flexors: "flexores do quadril", infraspinatus_teres_minor: "infraespinal e redondo menor",
  lateral_deltoid: "deltoide lateral", latissimus_dorsi: "latíssimo do dorso", obliques: "oblíquos",
  pectoralis_major: "peitoral", posterior_deltoid: "deltoide posterior", quadratus_lumborum: "quadrado lombar",
  quadriceps: "quadríceps", rectus_abdominis: "reto abdominal", rhomboids: "romboides",
  soleus: "sóleo", tibialis_anterior: "tibial anterior", transverse_abdominis: "transverso do abdômen",
  trapezius: "trapézio", triceps_brachii: "tríceps",
};
const bodyPt: Record<string, string> = {
  upper_legs: "Pernas", lower_legs: "Panturrilhas", back: "Costas", chest: "Peitoral",
  shoulders: "Ombros", upper_arms: "Braços", lower_arms: "Antebraços", waist: "Abdômen",
  hips: "Quadril", neck: "Pescoço", full_body: "Corpo todo",
};
const equipmentPt: Record<string, string> = {
  ab_crunch_machine: "Máquina abdominal", ab_wheel: "Roda abdominal", air_bike: "Air bike",
  assisted_pullup_machine: "Máquina de barra fixa assistida", back_extension_machine: "Máquina de extensão lombar",
  barbell: "Barra", battle_rope: "Corda naval", bicep_curl_machine: "Máquina de bíceps", bicycle: "Bicicleta",
  bosu_ball: "Bosu", cable: "Polia/Cabo", chest_fly_machine: "Máquina de crucifixo",
  chest_press_machine: "Máquina de supino", climbing_rope: "Corda de escalada", dip_machine: "Máquina de mergulho",
  dip_station: "Paralelas", donkey_calf_raise_machine: "Máquina de panturrilha", dumbbell: "Halteres",
  elliptical: "Elíptico", ez_bar: "Barra W", flat_bench: "Banco reto", glute_ham_developer: "Banco GHD",
  hack_squat: "Máquina hack", hip_abduction_machine: "Máquina abdutora", hip_adduction_machine: "Máquina adutora",
  hip_thrust_machine: "Máquina de elevação pélvica", jump_rope: "Corda de pular", kettlebell: "Kettlebell",
  lat_pulldown_machine: "Máquina de puxada", leg_curl: "Mesa flexora", leg_extension: "Cadeira extensora",
  leg_press: "Leg press", loop_band: "Mini band", medicine_ball: "Medicine ball", none: "Sem equipamento",
  pec_deck: "Peck deck", plate_loaded_dip_machine: "Máquina de mergulho articulada",
  plate_loaded_lateral_raise_machine: "Máquina de elevação lateral", plates: "Anilhas", plyo_box: "Caixa pliométrica",
  preacher_curl_machine: "Banco Scott / máquina", pull_up_bar: "Barra fixa", resistance_band: "Elástico",
  reverse_fly_machine: "Máquina de crucifixo inverso", rings: "Argolas", rower: "Remo ergométrico",
  sandbag: "Saco de areia", seated_calf_raise_machine: "Máquina de panturrilha sentada",
  seated_row_machine: "Máquina de remada sentada", shoulder_press_machine: "Máquina de desenvolvimento",
  shrug_machine: "Máquina de encolhimento", ski_erg: "SkiErg", slam_ball: "Bola de impacto",
  sled: "Trenó", smith_machine: "Máquina Smith", stability_ball: "Bola suíça", stair_climber: "Escada ergométrica",
  standing_calf_raise_machine: "Máquina de panturrilha em pé", stationary_bike: "Bicicleta ergométrica",
  suspension_trainer: "TRX", trap_bar: "Barra hexagonal", treadmill: "Esteira",
  tricep_extension_machine: "Máquina de tríceps", wall_ball: "Wall ball", wrist_roller: "Rolo de punho",
};
function translateName(input: string) {
  let name = input;
  for (const [from, to] of replacements) name = name.replace(new RegExp(from.replace(/[.*+?^$*()|[\]{}]/g, "\\$&"), "gi"), to);
  name = name.replace(/\ben\b/gi, "em").replace(/\by\b/gi, "e").replace(/\bdel\b/gi, "do")
    .replace(/\bde la\b/gi, "da").replace(/\bde los\b/gi, "dos").replace(/\bde las\b/gi, "das")
    .replace(/\s+/g, " ").trim();
  return name.charAt(0).toLocaleUpperCase("pt-BR") + name.slice(1);
}
async function main() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente local seguro.");
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const response = await fetch(DATASET_URL);
  if (!response.ok) throw new Error("Falha ao baixar RepDB: HTTP " + response.status);
  const dataset = await response.json() as { exercises: any[] };
  const rows = dataset.exercises.map((exercise) => {
    const flat = exercise.images?.flat ?? {};
    const start = flat.start ?? flat.main ?? null;
    const end = flat.peak ?? flat.main ?? flat.start ?? null;
    const primary = exercise.primary_muscles ?? [];
    const secondary = exercise.secondary_muscles ?? [];
    return {
      id: exercise.id, name_pt: translateName(exercise.name_es ?? exercise.name_en),
      name_en: exercise.name_en, name_es: exercise.name_es ?? null, description_pt: null, instructions_pt: [],
      body_part: exercise.body_part ?? null, body_part_pt: bodyPt[exercise.body_part] ?? exercise.body_part ?? null,
      primary_muscles: primary, primary_muscles_pt: primary.map((m: string) => musclePt[m] ?? m.replaceAll("_", " ")),
      secondary_muscles: secondary, secondary_muscles_pt: secondary.map((m: string) => musclePt[m] ?? m.replaceAll("_", " ")),
      equipment: exercise.equipment ?? "none", equipment_pt: equipmentPt[exercise.equipment ?? "none"] ?? exercise.equipment ?? "Sem equipamento",
      category: exercise.category ?? null, difficulty: exercise.difficulty ?? null,
      image_start_url: start ? IMAGE_BASE + start : null, image_end_url: end ? IMAGE_BASE + end : null,
      source: "RepDB", source_license: "RepDB Free Tier License v1.0",
      attribution: "Exercise data by RepDB (repdb.co)", updated_at: new Date().toISOString(),
    };
  });
  for (let offset = 0; offset < rows.length; offset += 100) {
    const result = await supabase.from("exercise_catalog").upsert(rows.slice(offset, offset + 100), { onConflict: "id" });
    if (result.error) throw result.error;
  }
  console.info("RepDB: " + rows.length + " exercícios sincronizados.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

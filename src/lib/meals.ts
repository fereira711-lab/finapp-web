export type MealSlot = "cafe" | "almoco" | "lanche" | "jantar";

export const MEAL_SLOTS: { key: MealSlot; label: string }[] = [
  { key: "cafe", label: "Café" },
  { key: "almoco", label: "Almoço" },
  { key: "lanche", label: "Lanche" },
  { key: "jantar", label: "Jantar" },
];

/** seg = 0 ... dom = 6 (mesma ordem de mondayOf em lib/shopping) */
export const WEEK_DAYS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

export const MAX_MEAL_LEN = 200;

export interface MealPlanRow {
  id: string;
  user_id: string;
  week_start: string;
  day: number;
  slot: MealSlot;
  content: string;
}

export function mealKey(day: number, slot: MealSlot) {
  return `${day}:${slot}`;
}

/** Texto inicial do campo "Como eu como" (editável na tela; vai para a IA como contexto). */
export const DEFAULT_ROUTINE_NOTE =
  "Moro sozinho. Gasto até uns R$ 100 por semana com comida (vale-refeição, recebo toda segunda). " +
  "Faço carne para a semana (peito de frango), dura 5 dias, com 1 batata-doce e 1 cenoura raladas. " +
  "Feijão dura a semana. Arroz dura 2 dias (almoço e jantar). Salada de alface e/ou repolho com tomate.";

/** Dia da semana de hoje (seg = 0 ... dom = 6) */
export function todayIndex(date: Date = new Date()) {
  return (date.getDay() + 6) % 7;
}

export interface SuggestedDay {
  cafe: string;
  almoco: string;
  lanche: string;
  jantar: string;
}

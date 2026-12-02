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

/** Categorias de Compras que são comida (higiene e limpeza ficam de fora da despensa). */
export const FOOD_CATEGORIES = ["hortifruti", "carnes", "mercearia", "bebidas"];

/** Item fixo de Compras, só com o que o Cardápio precisa. */
export interface PantryFixed {
  id: string;
  name: string;
  qty: string;
  category: string;
  estimated_price: number;
  duration_days: number | null;
  last_bought_at: string | null;
  paused?: boolean;
  snoozed_until?: string | null;
}

/** Lista de Compras da semana aberta na tela. */
export interface ListInfo {
  id: string;
  status: "open" | "done";
  /** nomes de todos os itens já na lista (para não duplicar) */
  names: string[];
  count: number;
}

/** O que a despensa diz, em nomes de itens. */
export interface Pantry {
  /** em estoque (ainda dura) ou já comprado nesta semana */
  have: string[];
  /** na lista de Compras da semana, ainda não comprado */
  listed: string[];
  /** acabou ou sem registro de estoque, e fora da lista */
  out: string[];
}

/** Ingrediente que o cardápio usa e que não está em casa nem na lista. */
export interface MissingItem {
  name: string;
  category: string;
}

/** Compara nomes sem acento, caixa ou espaços extras. */
export function normName(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export interface SuggestedDay {
  cafe: string;
  almoco: string;
  lanche: string;
  jantar: string;
}

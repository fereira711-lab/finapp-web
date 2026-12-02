import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { NvidiaNotConfiguredError, extractJson, nvidiaChat } from "@/lib/ai/nvidia";
import { MAX_MEAL_LEN, type MissingItem, type SuggestedDay } from "@/lib/meals";
import { SHOP_CATEGORIES } from "@/lib/shopping";

// Rota com sessao; nao acessa o banco e nao grava. Recebe a "despensa" montada pela tela a partir de Compras
// (o que tem, o que esta na lista, o que acabou) e devolve um rascunho de cardapio + o que falta comprar.

const cleanList = (v: unknown) =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 60)).filter(Boolean).slice(0, 40)
    : [];

const joinOr = (l: string[]) => (l.length ? l.join("; ") : "nenhum");

export async function POST(req: NextRequest) {
  try {
    const supabase = await createServerSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 800) : "";
    const have = cleanList(body?.have);
    const listed = cleanList(body?.listed);
    const out = cleanList(body?.out);

    const modeRule =
      "Prefira os itens em casa e os da lista de compras. Todo ingrediente que o cardápio usa e que NÃO está em casa nem na lista de compras " +
      "(ex.: ovos, queijo, banana, sardinha, tomate) vai em \"faltam\"; se usar um item de \"acabou\", ele também vai em \"faltam\". " +
      "Liste TODOS os ingredientes ausentes, sem repetir (máximo 16), só comida, nome curto; use o nome exato do item quando ele estiver nas listas. ";

    const text = await nvidiaChat(
      [
        {
          role: "system",
          content:
            "Você monta o cardápio da semana de UMA pessoa adulta que mora sozinha no Brasil, com comida simples, barata e fácil de preparar em lote. " +
            "Responda APENAS com JSON no formato " +
            "{\"dias\": [{\"cafe\": \"...\", \"almoco\": \"...\", \"lanche\": \"...\", \"jantar\": \"...\"}, ...], " +
            "\"faltam\": [{\"item\": \"...\", \"categoria\": \"hortifruti|carnes|mercearia|bebidas\"}]} " +
            "com exatamente 7 itens em \"dias\", de segunda a domingo. Cada campo é uma frase curta em português (até 90 caracteres). " +
            "Respeite a rotina descrita. Proteína em toda refeição principal. " +
            "Varie a proteína no fim de semana (ovos, sardinha ou atum) em vez de repetir só o frango. " +
            "Varie o café da manhã e o lanche entre os dias (ex.: ovos mexidos, tapioca, aveia, banana, iogurte, queijo, pasta de amendoim); " +
            "não repita o mesmo café ou lanche em mais de 2 dias. Prefira água ou café sem açúcar a suco ou refrigerante. " +
            "O jantar segue a mesma base do almoço (arroz, feijão, proteína e salada), se a rotina disser que é assim. " +
            modeRule +
            "Não conte calorias e não dê aconselhamento médico.",
        },
        {
          role: "user",
          content:
            `Rotina: ${notes || "não informada"}\n` +
            `Em casa: ${joinOr(have)}\n` +
            `Na lista de compras da semana: ${joinOr(listed)}\n` +
            `Acabou e não está na lista: ${joinOr(out)}`,
        },
      ],
      // o cardápio de 7 dias é uma resposta longa: dá folga de tokens e de tempo por modelo
      { maxTokens: 1800, temperature: 0.4, timeoutMs: 25000 },
    );

    const parsed = extractJson<{ dias?: unknown; faltam?: unknown }>(text);
    const raw = Array.isArray(parsed?.dias) ? parsed.dias : [];
    if (raw.length < 7) {
      return NextResponse.json({ error: "A IA não retornou o cardápio completo." }, { status: 502 });
    }
    const clean = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_MEAL_LEN) : "");
    const dias: SuggestedDay[] = raw.slice(0, 7).map((d) => {
      const r = (d ?? {}) as Record<string, unknown>;
      return { cafe: clean(r.cafe), almoco: clean(r.almoco), lanche: clean(r.lanche), jantar: clean(r.jantar) };
    });

    // "faltam" aceita texto solto ou {item, categoria}; categoria invalida vira mercearia
    const seen = new Set<string>();
    const faltam: MissingItem[] = !Array.isArray(parsed?.faltam) ? [] : parsed.faltam.flatMap((f): MissingItem[] => {
      const o = (typeof f === "string" ? { item: f } : (f ?? {})) as Record<string, unknown>;
      const name = typeof o.item === "string" ? o.item.trim().slice(0, 60) : "";
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return [];
      seen.add(key);
      const cat = typeof o.categoria === "string" && o.categoria in SHOP_CATEGORIES ? o.categoria : "mercearia";
      return [{ name, category: cat }];
    }).slice(0, 16);

    return NextResponse.json({ dias, faltam });
  } catch (err) {
    if (err instanceof NvidiaNotConfiguredError) {
      return NextResponse.json({ error: "IA não configurada (falta NVIDIA_API_KEY)." }, { status: 503 });
    }
    console.error("meals/suggest error:", err);
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("chave recusada")) {
      return NextResponse.json({ error: "A NVIDIA recusou a chave (confira NVIDIA_API_KEY na Vercel)." }, { status: 502 });
    }
    if (msg.startsWith("Nenhum modelo da NVIDIA")) {
      return NextResponse.json({ error: "Nenhum modelo da NVIDIA respondeu agora. Tente de novo em instantes." }, { status: 503 });
    }
    return NextResponse.json({ error: "Erro ao consultar a IA." }, { status: 500 });
  }
}

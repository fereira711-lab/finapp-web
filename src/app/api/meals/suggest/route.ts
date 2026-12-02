import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { NvidiaNotConfiguredError, extractJson, nvidiaChat } from "@/lib/ai/nvidia";
import { MAX_MEAL_LEN, type SuggestedDay } from "@/lib/meals";

// Rota com sessao; so le (itens fixos de Compras) e devolve um rascunho de cardapio. Nao grava.
export async function POST(req: NextRequest) {
  try {
    const supabase = await createServerSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 800) : "";

    const { data: items } = await supabase.from("shopping_items").select("name, qty")
      .eq("user_id", user.id).order("position", { ascending: true, nullsFirst: false }).limit(60);
    const bought = (items || []).map((i) => `${i.name} (${i.qty})`).join("; ") || "nenhum item cadastrado";

    const text = await nvidiaChat(
      [
        {
          role: "system",
          content:
            "Você monta o cardápio da semana de UMA pessoa adulta que mora sozinha no Brasil, com comida simples, barata e fácil de preparar em lote. " +
            "Responda APENAS com JSON no formato {\"dias\": [{\"cafe\": \"...\", \"almoco\": \"...\", \"lanche\": \"...\", \"jantar\": \"...\"}, ...]} " +
            "com exatamente 7 itens, de segunda a domingo. Cada campo é uma frase curta em português (até 90 caracteres). " +
            "Respeite a rotina descrita e use de preferência o que a pessoa já compra. Proteína em toda refeição principal. " +
            "Varie a proteína no fim de semana (ovos, sardinha ou atum) em vez de repetir só o frango. " +
            "Varie o café da manhã e o lanche entre os dias (ex.: ovos mexidos, tapioca, aveia, banana, iogurte, queijo, pasta de amendoim); " +
            "não repita o mesmo café ou lanche em mais de 2 dias. Prefira água ou café sem açúcar a suco ou refrigerante. " +
            "O jantar segue a mesma base do almoço (arroz, feijão, proteína e salada), se a rotina disser que é assim. " +
            "Não conte calorias e não dê aconselhamento médico.",
        },
        {
          role: "user",
          content: `Rotina: ${notes || "não informada"}\nItens que costumo comprar: ${bought}`,
        },
      ],
      // o cardápio de 7 dias é uma resposta longa: dá folga de tokens e de tempo por modelo
      { maxTokens: 1500, temperature: 0.4, timeoutMs: 25000 },
    );

    const parsed = extractJson<{ dias?: unknown }>(text);
    const raw = Array.isArray(parsed?.dias) ? parsed.dias : [];
    if (raw.length < 7) {
      return NextResponse.json({ error: "A IA não retornou o cardápio completo." }, { status: 502 });
    }
    const clean = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_MEAL_LEN) : "");
    const dias: SuggestedDay[] = raw.slice(0, 7).map((d) => {
      const r = (d ?? {}) as Record<string, unknown>;
      return { cafe: clean(r.cafe), almoco: clean(r.almoco), lanche: clean(r.lanche), jantar: clean(r.jantar) };
    });
    return NextResponse.json({ dias });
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

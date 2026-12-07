"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { updateWalletBalance } from "@/lib/wallet";
import { categoryKey } from "@/lib/useCategories";
import {
  DEFAULT_BUDGET, SKIP_PATTERN_DAYS, SKIP_PATTERN_MIN, addDays, daysBetween, durationAfterSkips, isSuppressed,
  mondayOf, shopCat, shortDate, stockStatus, todayStr,
  type FinishPayment, type NewListItem, type ShoppingItem, type ShoppingList, type ShoppingListItem,
} from "@/lib/shopping";
import { computeBilling } from "@/lib/cardBilling";
import AppShell from "@/components/AppShell";
import { ListSkeleton } from "@/components/Skeleton";
import WeekTab from "@/components/shopping/WeekTab";
import FixedTab from "@/components/shopping/FixedTab";
import HistoryTab from "@/components/shopping/HistoryTab";
import LaterTab from "@/components/shopping/LaterTab";
import { useStockAlerts, daysLeftLabel } from "@/lib/useStockAlerts";
import VoiceEntryModal from "@/components/dashboard/VoiceEntryModal";
import { AlertTriangle, ShoppingCart, ChevronLeft, ChevronRight, Mic } from "lucide-react";

type Tab = "semana" | "fixos" | "depois" | "hist";
const TABS: { key: Tab; label: string }[] = [
  { key: "semana", label: "Semana" },
  { key: "fixos", label: "Itens fixos" },
  { key: "depois", label: "Depois" },
  { key: "hist", label: "Histórico" },
];

export default function ShoppingPage() {
  const [tab, setTab] = useState<Tab>("semana");
  const [weekStart, setWeekStart] = useState(mondayOf());
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<ShoppingList | null>(null);
  const [items, setItems] = useState<ShoppingListItem[]>([]);
  const [fixed, setFixed] = useState<ShoppingItem[]>([]);
  const [history, setHistory] = useState<ShoppingList[]>([]);
  const [monthCats, setMonthCats] = useState<Record<string, number>>({});
  const [toast, setToast] = useState("");
  const [cards, setCards] = useState<{ id: string; name: string; closing_day: number; due_day: number }[]>([]);
  const [showVoice, setShowVoice] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  // pergunta de ajuste de duração, depois de pular o mesmo item "acabando" mais de uma vez
  const [adjust, setAdjust] = useState<{ itemId: string; name: string; from: number; to: number; skips: number } | null>(null);

  // cartoes de credito: para escolher onde a compra da semana foi paga
  useEffect(() => {
    createClient().from("credit_cards").select("id, name, closing_day, due_day").order("name")
      .then(({ data }) => setCards((data || []) as typeof cards));
  }, []);

  // Atalho da Siri: /shopping?voz=frase abre o "Falar" ja interpretando a compra
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("voz");
    // abre mesmo com a frase vazia (Atalho sem texto): o usuario fala/digita na tela
    if (q !== null) {
      setVoiceText(q.trim().slice(0, 300));
      setShowVoice(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  }

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

    const [listRes, fixedRes, histRes, monthRes] = await Promise.all([
      supabase.from("shopping_lists").select("*").eq("user_id", user.id).eq("week_start", weekStart)
        .order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("shopping_items").select("*").eq("user_id", user.id)
        .order("position", { ascending: true, nullsFirst: false }).order("created_at"),
      supabase.from("shopping_lists").select("*").eq("user_id", user.id).eq("status", "done")
        .order("week_start", { ascending: false }).limit(8),
      supabase.from("shopping_lists").select("id").eq("user_id", user.id).eq("status", "done")
        .gte("finished_at", monthStart),
    ]);

    const toNum = <T extends { budget?: unknown; total?: unknown }>(l: T) => ({
      ...l, budget: Number(l.budget), total: l.total == null ? null : Number(l.total),
    });
    const cur = listRes.data ? (toNum(listRes.data) as ShoppingList) : null;
    setList(cur);
    setFixed((fixedRes.data || []).map((f) => ({ ...f, estimated_price: Number(f.estimated_price) })));
    setHistory((histRes.data || []).map((l) => toNum(l) as ShoppingList));

    const [curItemsRes, monthItemsRes] = await Promise.all([
      cur
        ? supabase.from("shopping_list_items").select("*").eq("list_id", cur.id)
            .order("position", { ascending: true, nullsFirst: false }).order("created_at")
        : Promise.resolve({ data: [] as ShoppingListItem[] }),
      (monthRes.data || []).length > 0
        ? supabase.from("shopping_list_items").select("category, price")
            .eq("checked", true).in("list_id", (monthRes.data || []).map((l) => l.id))
        : Promise.resolve({ data: [] as { category: string; price: number | null }[] }),
    ]);

    setItems(((curItemsRes.data || []) as ShoppingListItem[]).filter((i) => !i.skip_until).map((i) => ({
      ...i, estimated_price: Number(i.estimated_price), price: i.price == null ? null : Number(i.price),
    })));
    const cats: Record<string, number> = {};
    (monthItemsRes.data || []).forEach((i) => {
      cats[i.category] = (cats[i.category] || 0) + Number(i.price || 0);
    });
    setMonthCats(cats);
    setLoading(false);
  }, [weekStart]);

  useEffect(() => { load(); }, [load]);

  async function getUserId() {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
  }

  // ---------- Semana ----------
  async function generateList() {
    const supabase = createClient();
    const uid = await getUserId();
    if (!uid) return;

    // com varias compras por semana permitidas, evita criar lista repetida por toque duplo
    const { data: already } = await supabase.from("shopping_lists").select("id")
      .eq("user_id", uid).eq("week_start", weekStart).limit(1);
    if (already && already.length > 0) { load(); return; }

    // orcamento herdado da lista mais recente
    const { data: last } = await supabase.from("shopping_lists").select("id, budget")
      .eq("user_id", uid).lt("week_start", weekStart).order("week_start", { ascending: false })
      .order("created_at", { ascending: false }).limit(1).maybeSingle();

    const { data: created, error } = await supabase.from("shopping_lists")
      .insert({ user_id: uid, week_start: weekStart, budget: last ? Number(last.budget) : DEFAULT_BUDGET })
      .select().single();
    if (error || !created) { showToast("Não foi possível criar a lista"); return; }

    // avulsos nao comprados da lista anterior vao junto
    let carried: { name: string; qty: string; category: string; estimated_price: number; skipped: boolean }[] = [];
    if (last) {
      const { data: pend } = await supabase.from("shopping_list_items").select("name, qty, category, estimated_price, skip_until")
        .eq("list_id", last.id).eq("checked", false).is("item_id", null);
      carried = (pend || []).map(({ skip_until, ...p }) => ({
        ...p, estimated_price: Number(p.estimated_price), skipped: !!skip_until,
      }));
    }

    // itens com duracao so entram se acabam antes da proxima compra
    const rows = [
      ...fixed.flatMap((f) => {
        if (isSuppressed(f, weekStart)) return []; // pausado, ou pulado até uma segunda futura
        const st = stockStatus(f, weekStart);
        if (!st.due) return [];
        return [{
          item_id: f.id, name: f.name, qty: f.qty, category: f.category,
          estimated_price: f.estimated_price, hint: st.hint,
        }];
      }),
      ...carried.map(({ skipped, ...c }) => ({
        item_id: null, hint: skipped ? "Pulado da semana passada" : "Sobrou da semana passada", ...c,
      })),
    ].map((r, i) => ({ ...r, list_id: created.id, user_id: uid, position: i }));

    if (rows.length > 0) await supabase.from("shopping_list_items").insert(rows);
    load();
  }

  function patchItem(id: string, patch: Partial<ShoppingListItem>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  async function saveItem(id: string, patch: { checked?: boolean; price?: number | null }) {
    patchItem(id, patch);
    const supabase = createClient();
    const { error } = await supabase.from("shopping_list_items").update(patch).eq("id", id);
    if (error) { showToast("Erro ao salvar item"); load(); }
  }

  // Registra a decisão sobre um item fixo (base do aprendizado). Falha aqui nunca atrapalha a ação.
  async function logEvent(
    uid: string,
    row: { item_id: string | null; item_name: string; action: "skip" | "pause" | "resume" | "remove" | "duration_adjusted"; was_due?: boolean },
  ) {
    try {
      const supabase = createClient();
      await supabase.from("shopping_events").insert({ user_id: uid, week_start: weekStart, ...row });
    } catch { /* sem a tabela de eventos (migração 013) o app segue funcionando */ }
  }

  async function removeItem(id: string) {
    const it = items.find((i) => i.id === id);
    setItems((prev) => prev.filter((i) => i.id !== id));
    const supabase = createClient();
    await supabase.from("shopping_list_items").delete().eq("id", id);
    if (it?.item_id) {
      const uid = await getUserId();
      if (uid) logEvent(uid, { item_id: it.item_id, item_name: it.name, action: "remove" });
    }
  }

  // "Pular": tira da lista e só volta na próxima segunda. Não muda a duração sozinho:
  // se o mesmo item "acabando" for pulado de novo (padrão), pergunta antes de ajustar.
  async function skipItem(id: string) {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    if (!it.item_id) {
      // item avulso (nao e fixo): some desta semana e volta na proxima
      const sb = createClient();
      const uidA = await getUserId();
      if (!uidA) return;
      const nextWeek = addDays(weekStart, 7);
      // se a lista da proxima semana ja existe, o item vai direto para ela; senao fica escondido
      // aqui e e levado junto quando a proxima lista for gerada
      const { data: nextList } = await sb.from("shopping_lists").select("id")
        .eq("user_id", uidA).eq("week_start", nextWeek).order("created_at", { ascending: false }).limit(1).maybeSingle();
      let err: { message: string } | null = null;
      if (nextList) {
        ({ error: err } = await sb.from("shopping_list_items").insert({
          list_id: nextList.id, user_id: uidA, item_id: null, name: it.name, qty: it.qty, category: it.category,
          estimated_price: it.estimated_price, hint: "Pulado da semana passada", position: 999,
        }));
        if (!err) await sb.from("shopping_list_items").delete().eq("id", id);
      } else {
        ({ error: err } = await sb.from("shopping_list_items").update({ skip_until: nextWeek }).eq("id", id));
      }
      if (err) { showToast("Não foi possível pular o item (falta aplicar a migração 018 no Supabase)"); return; }
      setItems((prev) => prev.filter((i) => i.id !== id));
      showToast(`${it.name} volta na próxima semana`);
      return;
    }
    const f = fixed.find((x) => x.id === it.item_id);
    const uid = await getUserId();
    if (!uid) return;
    const supabase = createClient();
    const wasDue = !!(f?.duration_days && f.last_bought_at && stockStatus(f, weekStart).due);

    const { error } = await supabase.from("shopping_items")
      .update({ snoozed_until: addDays(weekStart, 7) }).eq("id", it.item_id);
    if (error) { showToast("Não foi possível pular (falta aplicar a migração 013 no Supabase)"); return; }
    setItems((prev) => prev.filter((i) => i.id !== id));
    await supabase.from("shopping_list_items").delete().eq("id", id);
    await logEvent(uid, { item_id: it.item_id, item_name: it.name, action: "skip", was_due: wasDue });
    showToast(`${it.name} volta na próxima semana`);

    if (wasDue && f?.duration_days && f.last_bought_at) {
      const since = addDays(todayStr(), -SKIP_PATTERN_DAYS);
      const { data: ev } = await supabase.from("shopping_events").select("id")
        .eq("user_id", uid).eq("item_id", it.item_id).eq("action", "skip").eq("was_due", true).gte("created_at", since);
      const skips = (ev || []).length;
      if (skips >= SKIP_PATTERN_MIN) {
        const to = durationAfterSkips(f.duration_days, f.last_bought_at, weekStart);
        if (to !== f.duration_days) setAdjust({ itemId: f.id, name: f.name, from: f.duration_days, to, skips });
      }
    }
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  // "Pausar": o item deixa de ser sugerido até você retomar em Itens fixos.
  async function pauseItem(id: string) {
    const it = items.find((i) => i.id === id);
    if (!it?.item_id) return;
    const uid = await getUserId();
    if (!uid) return;
    const supabase = createClient();
    const { error } = await supabase.from("shopping_items").update({ paused: true }).eq("id", it.item_id);
    if (error) { showToast("Não foi possível pausar (falta aplicar a migração 013 no Supabase)"); return; }
    setItems((prev) => prev.filter((i) => i.id !== id));
    await supabase.from("shopping_list_items").delete().eq("id", id);
    await logEvent(uid, { item_id: it.item_id, item_name: it.name, action: "pause" });
    showToast(`${it.name} pausado · retome em Itens fixos`);
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  async function resumeFixed(id: string) {
    const f = fixed.find((x) => x.id === id);
    const uid = await getUserId();
    if (!f || !uid) return;
    const supabase = createClient();
    const { error } = await supabase.from("shopping_items").update({ paused: false, snoozed_until: null }).eq("id", id);
    if (error) { showToast("Não foi possível retomar"); return; }
    await logEvent(uid, { item_id: id, item_name: f.name, action: "resume" });
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  async function applyAdjust() {
    if (!adjust) return;
    const supabase = createClient();
    const uid = await getUserId();
    const { error } = await supabase.from("shopping_items").update({ duration_days: adjust.to }).eq("id", adjust.itemId);
    if (error) { showToast("Não foi possível ajustar a duração"); return; }
    if (uid) await logEvent(uid, { item_id: adjust.itemId, item_name: adjust.name, action: "duration_adjusted" });
    showToast(`Duração de ${adjust.name}: ${adjust.from} → ${adjust.to} dias ✓`);
    setAdjust(null);
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  const addingAvulso = useRef(false);
  async function addAvulso(n: NewListItem) {
    if (!list || addingAvulso.current) return;
    addingAvulso.current = true;
    try {
      await addAvulsoNow(n, list);
    } finally {
      addingAvulso.current = false;
    }
  }

  async function addAvulsoNow(n: NewListItem, list: ShoppingList) {
    const supabase = createClient();
    const uid = await getUserId();
    if (!uid) return;

    let itemId: string | null = null;
    if (n.saveAsFixed) {
      const { data } = await supabase.from("shopping_items").insert({
        user_id: uid, name: n.name, qty: n.qty, category: n.category,
        estimated_price: n.estimated_price, duration_days: n.duration_days, position: fixed.length,
      }).select().single();
      itemId = data?.id || null;
    }
    await supabase.from("shopping_list_items").insert({
      list_id: list.id, user_id: uid, item_id: itemId, name: n.name, qty: n.qty,
      category: n.category, estimated_price: n.estimated_price, position: items.length,
    });
    load();
  }

  async function setBudget(v: number) {
    if (!list || v <= 0) return;
    setList({ ...list, budget: v });
    const supabase = createClient();
    await supabase.from("shopping_lists").update({ budget: v }).eq("id", list.id);
  }

  async function finish(pay: FinishPayment) {
    if (!list || list.status === "done") return;
    const supabase = createClient();
    const uid = await getUserId();
    if (!uid) return;

    const done = items.filter((i) => i.checked);
    const r2 = (n: number) => Math.round(n * 100) / 100;

    // uma despesa por categoria de mercado (higiene, carnes, mercearia...), sem perguntar
    const byCat = new Map<string, number>();
    done.forEach((i) => byCat.set(i.category, r2((byCat.get(i.category) || 0) + (i.price ?? 0))));
    const parts = Array.from(byCat.entries()).filter(([, v]) => v > 0)
      .map(([shop, amount]) => {
        const c = shopCat(shop);
        return { shop, amount, label: c.label, name: categoryKey(c.label), color: c.color };
      });
    const total = r2(parts.reduce((s, p) => s + p.amount, 0));
    if (total <= 0) { showToast("Informe o preço dos itens comprados"); return; }

    // categoria do app com o mesmo nome (ex.: "higiene"); se não existir, é criada
    const { data: existing } = await supabase.from("categories").select("name")
      .eq("user_id", uid).in("name", parts.map((p) => p.name));
    const have = new Set((existing || []).map((e) => e.name as string));
    const missing = parts.filter((p) => !have.has(p.name));
    if (missing.length > 0) {
      const { error: cErr } = await supabase.from("categories").upsert(
        missing.map((p) => ({ user_id: uid, name: p.name, color: p.color, icon: "📦" })),
        { onConflict: "user_id,name", ignoreDuplicates: true },
      );
      if (cErr) { showToast("Erro ao criar categorias: " + cErr.message); return; }
    }

    const card = pay.method === "card" ? cards.find((c) => c.id === pay.cardId) : null;
    if (pay.method === "card" && !card) { showToast("Selecione o cartão"); return; }

    let firstTxId: string | null = null;
    if (card) {
      // cartao de credito: entra na fatura (pelo fechamento do cartao) e vira conta a pagar no vencimento,
      // igual ao Lancamento Rapido. Nao mexe no saldo da carteira.
      const date = todayStr();
      const period = computeBilling(date, card.closing_day, card.due_day);
      const { error: cardErr } = await supabase.from("card_transactions").insert(
        parts.map((p) => ({
          user_id: uid, card_id: card.id,
          description: `Compras da semana ${shortDate(list.week_start)} · ${p.label}`,
          amount: p.amount, date, bill_date: period.billDate,
          installments: 1, installment_current: 1, category: p.name,
        })),
      );
      if (cardErr) { showToast("Erro ao lançar no cartão: " + cardErr.message); return; }
      await supabase.from("bills").insert(
        parts.map((p) => ({
          user_id: uid, description: `${card.name} - Compras da semana ${shortDate(list.week_start)} · ${p.label}`,
          amount: p.amount, due_date: period.dueDate, type: "payable" as const, status: "pending" as const,
          recurrent: false, recurrence_day: null, notes: `card:${card.id}`,
        })),
      );
    } else {
      const { data: txs, error } = await supabase.from("transactions").insert(
        parts.map((p) => ({
          user_id: uid,
          description: `Compras da semana ${shortDate(list.week_start)} · ${p.label}`,
          amount: -p.amount,
          category: p.name,
          date: todayStr(),
          type: "expense",
          status: "completed",
        })),
      ).select("id");
      if (error || !txs || txs.length === 0) { showToast("Erro ao lançar despesa: " + (error?.message || "")); return; }
      firstTxId = txs[0].id;
    }

    await supabase.from("shopping_lists").update({
      status: "done", total, transaction_id: firstTxId, finished_at: new Date().toISOString(),
    }).eq("id", list.id);

    // registra a data da compra dos itens fixos (base do alerta "esta acabando") e
    // aprende o ritmo real: aproxima a duração do intervalo desde a compra anterior
    // (70% valor atual + 30% intervalo real, para não oscilar com uma compra fora do normal).
    // Não aprende de item comprado antes da hora ("Adicionado antes da hora") nem de intervalos < 3 dias.
    const today = todayStr();
    const fixedById = new Map(fixed.map((f) => [f.id, f]));
    // Item SEM duração: a 1ª compra só registra a data; a próxima calcula a duração
    // (intervalo real entre as duas compras).
    let learned = 0;
    let firstCalc = 0;
    await Promise.all(
      done.flatMap((i) => {
        if (!i.item_id) return [];
        const f = fixedById.get(i.item_id);
        const patch: { last_bought_at: string; duration_days?: number } = { last_bought_at: today };
        if (f?.last_bought_at && !i.hint?.startsWith("Adicionado antes")) {
          const gap = daysBetween(f.last_bought_at, today);
          if (gap >= 3) {
            if (f.duration_days) {
              const next = Math.min(365, Math.max(1, Math.round(f.duration_days * 0.7 + gap * 0.3)));
              if (next !== f.duration_days) { patch.duration_days = next; learned++; }
            } else {
              patch.duration_days = Math.min(365, gap);
              firstCalc++;
            }
          }
        }
        return [supabase.from("shopping_items").update(patch).eq("id", i.item_id)];
      }),
    );

    let walletOk = true;
    if (!card) {
      try { await updateWalletBalance(supabase, uid, -total); } catch { walletOk = false; }
    }

    window.dispatchEvent(new Event("finapp:data-changed"));
    const learnedMsg =
      (firstCalc > 0 ? ` · ${firstCalc} ${firstCalc === 1 ? "duração calculada" : "durações calculadas"} pela 2ª compra` : "") +
      (learned > 0 ? ` · ${learned} ${learned === 1 ? "duração ajustada" : "durações ajustadas"} pelo seu histórico` : "");
    window.dispatchEvent(new Event("finapp:stock-changed"));
    const launched = card
      ? (parts.length === 1 ? "Compra lançada" : `${parts.length} compras lançadas (uma por categoria)`)
      : (parts.length === 1 ? "Despesa lançada" : `${parts.length} despesas lançadas (uma por categoria)`);
    showToast(card
      ? `${launched} no ${card.name} ✓` + learnedMsg
      : (walletOk ? `${launched} em Transações ✓` : `${launched}, mas o saldo não foi atualizado`) + learnedMsg);
    load();
  }

  // Nova compra na mesma semana, depois de finalizar a anterior:
  // abre outra lista com o que sobrou e o orçamento que restou da semana.
  async function newPurchase() {
    if (!list || list.status !== "done") return;
    const supabase = createClient();
    const uid = await getUserId();
    if (!uid) return;

    const { data: weekLists } = await supabase.from("shopping_lists").select("budget, total, status")
      .eq("user_id", uid).eq("week_start", list.week_start).order("created_at", { ascending: true });
    const rows = weekLists || [];
    const weekBudget = rows.length > 0 ? Number(rows[0].budget) : list.budget;
    const spent = rows.filter((l) => l.status === "done").reduce((s, l) => s + Number(l.total ?? 0), 0);
    const remaining = Math.max(Math.round((weekBudget - spent) * 100) / 100, 0);

    const { data: created, error } = await supabase.from("shopping_lists")
      .insert({ user_id: uid, week_start: list.week_start, budget: remaining }).select().single();
    if (error || !created) {
      showToast(error?.code === "23505"
        ? "Falta liberar mais de uma compra por semana (migração 011 no Supabase)"
        : "Não foi possível abrir a nova compra");
      return;
    }

    // o que não foi comprado na lista anterior continua na nova
    const left = items.filter((i) => !i.checked).map((i, idx) => ({
      list_id: created.id, user_id: uid, item_id: i.item_id, name: i.name, qty: i.qty, category: i.category,
      estimated_price: i.estimated_price, hint: "Sobrou da compra anterior", position: idx,
    }));
    if (left.length > 0) await supabase.from("shopping_list_items").insert(left);

    showToast(`Nova compra aberta · orçamento restante ${remaining.toFixed(2).replace(".", ",")}`);
    load();
  }

  // ---------- Itens fixos ----------
  async function saveFixed(data: { name: string; qty: string; category: string; estimated_price: number; duration_days: number | null; last_bought_at: string | null }, id?: string) {
    const supabase = createClient();
    const uid = await getUserId();
    if (!uid) return;
    if (id) {
      await supabase.from("shopping_items").update(data).eq("id", id);
    } else {
      await supabase.from("shopping_items").insert({ ...data, user_id: uid, position: fixed.length });
    }
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  // Toques repetidos em "+ Adicionar" (a tela demora a atualizar no celular) criavam o mesmo item várias vezes:
  // trava por item e mostra o item na lista na hora, sem esperar o recarregamento.
  const addingIds = useRef<Set<string>>(new Set());
  async function addFromStock(f: ShoppingItem) {
    if (!list || list.status === "done") return;
    if (addingIds.current.has(f.id) || items.some((i) => i.item_id === f.id)) return;
    addingIds.current.add(f.id);
    try {
      const supabase = createClient();
      const uid = await getUserId();
      if (!uid) return;
      const st = stockStatus(f, weekStart);
      const { data, error } = await supabase.from("shopping_list_items").insert({
        list_id: list.id, user_id: uid, item_id: f.id, name: f.name, qty: f.qty, category: f.category,
        estimated_price: f.estimated_price, hint: st.hint ? `Adicionado antes da hora · ${st.hint.toLowerCase()}` : null,
        position: items.length,
      }).select().single();
      if (error || !data) { showToast("Não foi possível adicionar o item"); return; }
      const row = data as ShoppingListItem;
      setItems((prev) => prev.some((i) => i.id === row.id) ? prev : [
        ...prev, { ...row, estimated_price: Number(row.estimated_price), price: row.price == null ? null : Number(row.price) },
      ]);
      load();
    } finally {
      addingIds.current.delete(f.id);
    }
  }

  async function applyDurations(updates: { id: string; days: number }[]) {
    const supabase = createClient();
    await Promise.all(updates.map((u) => supabase.from("shopping_items").update({ duration_days: u.days }).eq("id", u.id)));
    showToast("Durações atualizadas ✓");
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  async function deleteFixed(id: string) {
    const supabase = createClient();
    await supabase.from("shopping_items").delete().eq("id", id);
    window.dispatchEvent(new Event("finapp:stock-changed"));
    load();
  }

  async function reorderFixed(next: ShoppingItem[]) {
    setFixed(next);
    const supabase = createClient();
    const results = await Promise.all(
      next.map((f, i) => supabase.from("shopping_items").update({ position: i }).eq("id", f.id))
    );
    if (results.some((r) => r.error)) load();
  }

  const stockAlerts = useStockAlerts();
  const isCurrentWeek = weekStart === mondayOf();

  return (
    <AppShell>
      {loading ? (
        <ListSkeleton rows={4} />
      ) : (
        <div className="space-y-4 pb-40">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShoppingCart size={18} className="text-[#6366F1]" />
              <h1 className="text-lg font-bold">Compras</h1>
              {isCurrentWeek && (
                <button onClick={() => { setVoiceText(""); setShowVoice(true); }} aria-label="Falar item comprado"
                  className="ml-1 glass-btn-active flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium">
                  <Mic size={14} /> Falar
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 text-xs">
              <button onClick={() => { setLoading(true); setWeekStart(addDays(weekStart, -7)); }}
                className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white" aria-label="Semana anterior">
                <ChevronLeft size={16} />
              </button>
              <button onClick={() => { setLoading(true); setWeekStart(mondayOf()); }}
                className="font-bold min-w-[72px] text-center" title="Voltar para a semana atual">
                Seg {shortDate(weekStart)}
              </button>
              <button onClick={() => { setLoading(true); setWeekStart(addDays(weekStart, 7)); }}
                className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white" aria-label="Próxima semana">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          {/* Itens acabando */}
          {stockAlerts.items.length > 0 && (
            <div className="glass-card px-3 py-2.5 border border-amber-500/30">
              <p className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                <AlertTriangle size={14} /> Acabando
              </p>
              <p className="text-xs text-white/60 mt-1">
                {stockAlerts.items.map((i) => `${i.name} (${daysLeftLabel(i.daysLeft)})`).join(" · ")}
              </p>
              <p className="text-[11px] text-white/35 mt-1">
                Entram na lista da semana com a dica. Na aba Semana, &quot;Em estoque&quot; mostra o que ainda dura.
              </p>
            </div>
          )}

          {/* Tabs */}
          <div className="flex gap-1.5 glass-card p-1">
            {TABS.map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  tab === t.key ? "bg-[#6366F1]/30 text-white" : "text-white/45 hover:text-white"}`}>
                {t.label}
              </button>
            ))}
          </div>

          {tab === "semana" && (
            <WeekTab
              list={list} items={items} weekStart={weekStart} isCurrentWeek={isCurrentWeek}
              hasFixed={fixed.length > 0}
              onGenerate={generateList} onSaveItem={saveItem} onRemoveItem={removeItem}
              onAddAvulso={addAvulso} onBudget={setBudget} onFinish={finish} cards={cards} onNewPurchase={newPurchase}
              onSkipItem={skipItem} onPauseItem={pauseItem}
              inStock={fixed.filter((f) => f.duration_days && !isSuppressed(f, weekStart) && !items.some((i) => i.item_id === f.id))}
              weekStartForStock={weekStart} onAddFromStock={addFromStock}
            />
          )}
          {tab === "fixos" && (
            <FixedTab items={fixed} weekStart={weekStart} onSave={saveFixed} onDelete={deleteFixed}
              onReorder={reorderFixed} onApplyDurations={applyDurations} onResume={resumeFixed} />
          )}
          {tab === "depois" && (
            <LaterTab canSendToWeek={!!list && list.status === "open"} onSendToWeek={addAvulso} />
          )}
          {tab === "hist" && <HistoryTab history={history} monthCats={monthCats} />}

          {showVoice && (
            <VoiceEntryModal
              mode="shopping"
              initialText={voiceText}
              onClose={() => setShowVoice(false)}
              onSaved={() => { showToast("Item marcado como comprado ✓"); load(); }}
              onEntry={() => setShowVoice(false)}
            />
          )}

          {adjust && (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setAdjust(null)}>
              <div className="glass w-full max-w-sm p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
                <h2 className="text-sm font-bold">Ajustar a duração de {adjust.name}?</h2>
                <p className="text-xs text-white/50">
                  Você pulou {adjust.name} {adjust.skips} vezes quando ele estava para acabar, então ele deve durar mais do que o cadastrado.
                </p>
                <p className="text-sm">{adjust.from} dias → <b>{adjust.to} dias</b></p>
                <div className="flex gap-3 pt-1">
                  <button onClick={() => setAdjust(null)} className="glass-btn flex-1 py-2.5 text-sm">Agora não</button>
                  <button onClick={applyAdjust} className="glass-btn-active flex-1 py-2.5 text-sm font-medium">Ajustar</button>
                </div>
              </div>
            </div>
          )}

          {toast && (
            <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] bg-green-600 text-white text-sm px-4 py-2.5 rounded-xl shadow-lg">
              {toast}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}


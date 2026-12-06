"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/format";
import { parsePrice, type NewListItem } from "@/lib/shopping";
import { Check, Plus, Send, Trash2 } from "lucide-react";

interface WishItem {
  id: string;
  name: string;
  note: string | null;
  estimated_price: number | null;
  bought: boolean;
}

interface Props {
  /** ha uma lista aberta nesta semana para receber o item? */
  canSendToWeek: boolean;
  onSendToWeek: (n: NewListItem) => void;
}

// "Comprar depois": lista separada da compra da semana (nao entra no orcamento nem no historico).
export default function LaterTab({ canSendToWeek, onSendToWeek }: Props) {
  const [items, setItems] = useState<WishItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [showBought, setShowBought] = useState(false);
  const adding = useRef(false);

  const load = useCallback(async () => {
    const { data, error: e } = await createClient().from("shopping_wishlist")
      .select("id, name, note, estimated_price, bought")
      .order("created_at", { ascending: false });
    if (e) setError("Não consegui carregar a lista: " + e.message);
    else { setError(""); setItems((data || []) as WishItem[]); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add() {
    const n = name.trim();
    if (!n || adding.current) return;
    adding.current = true;
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { adding.current = false; return; }
    const p = parsePrice(price);
    const { error: e } = await supabase.from("shopping_wishlist").insert({
      user_id: user.id, name: n, note: note.trim() || null, estimated_price: p > 0 ? p : null,
    });
    adding.current = false;
    if (e) { setError("Erro ao salvar: " + e.message); return; }
    setName(""); setPrice(""); setNote("");
    load();
  }

  async function setBought(it: WishItem, bought: boolean) {
    setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, bought } : x)));
    await createClient().from("shopping_wishlist")
      .update({ bought, bought_at: bought ? new Date().toISOString() : null }).eq("id", it.id);
  }

  async function remove(it: WishItem) {
    setItems((prev) => prev.filter((x) => x.id !== it.id));
    await createClient().from("shopping_wishlist").delete().eq("id", it.id);
  }

  async function sendToWeek(it: WishItem) {
    onSendToWeek({
      name: it.name, qty: "1 un", category: "outros",
      estimated_price: it.estimated_price ?? 0, duration_days: null, saveAsFixed: false,
    });
    await setBought(it, true);
  }

  const pending = items.filter((i) => !i.bought);
  const bought = items.filter((i) => i.bought);
  const totalEst = Math.round(pending.reduce((s, i) => s + (i.estimated_price ?? 0), 0) * 100) / 100;

  if (loading) return <p className="text-white/30 text-sm text-center py-12">Carregando...</p>;

  return (
    <div className="space-y-4">
      <div className="glass-card p-4 space-y-3">
        <p className="label-upper">Comprar depois</p>
        <p className="text-[11px] text-white/35">
          Lista separada da compra da semana: anote o que precisa comprar no futuro. Não entra no orçamento da semana.
        </p>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="O que comprar?"
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          className="w-full glass-input px-3 py-3 text-base text-white" />
        <div className="flex gap-2">
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="Valor (opcional)"
            className="w-36 glass-input px-3 py-3 text-base text-white" />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Observação (opcional)"
            className="flex-1 min-w-0 glass-input px-3 py-3 text-base text-white" />
        </div>
        <button type="button" onClick={add} disabled={!name.trim()}
          className="w-full glass-btn-active py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50">
          <Plus size={16} /> Adicionar
        </button>
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>

      {pending.length === 0 ? (
        <p className="text-center text-white/30 text-sm py-6">Nada para comprar depois.</p>
      ) : (
        <div className="glass-card px-3 py-1">
          <div className="flex items-center justify-between py-2 border-b border-white/[0.08]">
            <span className="text-xs text-white/50">{pending.length} {pending.length === 1 ? "item" : "itens"}</span>
            {totalEst > 0 && <span className="text-xs text-white/50">estimado {formatCurrency(totalEst)}</span>}
          </div>
          {pending.map((it) => (
            <div key={it.id} className="flex items-center gap-2 py-2.5 border-b border-white/[0.08] last:border-0">
              <button type="button" aria-label="Marcar como comprado" onClick={() => setBought(it, true)}
                className="w-6 h-6 rounded-md border border-white/25 flex items-center justify-center shrink-0 hover:bg-white/10" />
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate">{it.name}</p>
                {(it.note || it.estimated_price) && (
                  <p className="text-[11px] text-white/40 truncate">
                    {[it.estimated_price ? formatCurrency(it.estimated_price) : "", it.note || ""].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              {canSendToWeek && (
                <button type="button" aria-label="Mandar para a lista da semana" title="Mandar para a lista da semana"
                  onClick={() => sendToWeek(it)} className="text-white/40 hover:text-white p-1.5"><Send size={16} /></button>
              )}
              <button type="button" aria-label="Apagar" onClick={() => remove(it)}
                className="text-white/30 hover:text-red-400 p-1.5"><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
      )}

      {bought.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowBought(!showBought)} className="text-xs text-white/40 hover:text-white">
            {showBought ? "Ocultar" : "Ver"} comprados ({bought.length})
          </button>
          {showBought && (
            <div className="glass-card px-3 py-1 mt-2">
              {bought.map((it) => (
                <div key={it.id} className="flex items-center gap-2 py-2.5 border-b border-white/[0.08] last:border-0">
                  <button type="button" aria-label="Desmarcar" onClick={() => setBought(it, false)}
                    className="w-6 h-6 rounded-md bg-green-500/30 flex items-center justify-center shrink-0"><Check size={14} /></button>
                  <p className="flex-1 min-w-0 text-sm text-white/40 line-through truncate">{it.name}</p>
                  <button type="button" aria-label="Apagar" onClick={() => remove(it)}
                    className="text-white/30 hover:text-red-400 p-1.5"><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

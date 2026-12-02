"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { addDays, mondayOf, shortDate } from "@/lib/shopping";
import {
  DEFAULT_ROUTINE_NOTE, MAX_MEAL_LEN, MEAL_SLOTS, WEEK_DAYS, mealKey, todayIndex,
  type MealPlanRow, type MealSlot, type SuggestedDay,
} from "@/lib/meals";
import AppShell from "@/components/AppShell";
import { ListSkeleton } from "@/components/Skeleton";
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, Sparkles, UtensilsCrossed } from "lucide-react";

const NOTES_KEY = "finapp:meal-notes";

function isMissingTable(err: { code?: string; message?: string } | null) {
  return !!err && (err.code === "PGRST205" || err.code === "42P01" || /meal_plans/.test(err.message || ""));
}

export default function MealsPage() {
  const [weekStart, setWeekStart] = useState(mondayOf());
  const [loading, setLoading] = useState(true);
  const [meals, setMeals] = useState<Record<string, string>>({});
  const savedRef = useRef<Record<string, string>>({});
  const [missingTable, setMissingTable] = useState(false);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState<"" | "copy" | "ai">("");
  const [notes, setNotes] = useState(DEFAULT_ROUTINE_NOTE);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem(NOTES_KEY);
      if (saved) setNotes(saved);
    } catch { /* sem armazenamento local: usa o texto padrão */ }
  }, []);

  function saveNotes(v: string) {
    setNotes(v);
    try { localStorage.setItem(NOTES_KEY, v); } catch { /* ignora */ }
  }

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data, error } = await supabase.from("meal_plans").select("*")
      .eq("user_id", user.id).eq("week_start", weekStart);
    if (error) {
      setMissingTable(isMissingTable(error));
      if (!isMissingTable(error)) showToast("Erro ao carregar o cardápio");
      setMeals({});
      savedRef.current = {};
      setLoading(false);
      return;
    }
    setMissingTable(false);
    const map: Record<string, string> = {};
    ((data || []) as MealPlanRow[]).forEach((r) => { map[mealKey(r.day, r.slot)] = r.content; });
    setMeals(map);
    savedRef.current = { ...map };
    setLoading(false);
  }, [weekStart]);

  useEffect(() => { load(); }, [load]);

  async function getUserId() {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
  }

  function changeWeek(next: string) {
    setLoading(true);
    setWeekStart(next);
  }

  // Salva ao sair do campo; campo vazio apaga a refeicao
  async function persist(day: number, slot: MealSlot, value: string) {
    const k = mealKey(day, slot);
    const text = value.trim().slice(0, MAX_MEAL_LEN);
    if ((savedRef.current[k] ?? "") === text) return;
    const uid = await getUserId();
    if (!uid) return;
    const supabase = createClient();
    const { error } = text
      ? await supabase.from("meal_plans").upsert(
          { user_id: uid, week_start: weekStart, day, slot, content: text },
          { onConflict: "user_id,week_start,day,slot" },
        )
      : await supabase.from("meal_plans").delete()
          .eq("user_id", uid).eq("week_start", weekStart).eq("day", day).eq("slot", slot);
    if (error) {
      if (isMissingTable(error)) setMissingTable(true);
      showToast("Não foi possível salvar");
      return;
    }
    if (text) savedRef.current[k] = text; else delete savedRef.current[k];
  }

  // Grava varias refeicoes de uma vez (copiar semana / sugestao da IA), so em campos vazios
  async function fillEmpty(entries: { day: number; slot: MealSlot; content: string }[]) {
    const rows = entries.filter((e) => e.content && !meals[mealKey(e.day, e.slot)]);
    if (rows.length === 0) return 0;
    const uid = await getUserId();
    if (!uid) return 0;
    const supabase = createClient();
    const { error } = await supabase.from("meal_plans").upsert(
      rows.map((r) => ({
        user_id: uid, week_start: weekStart, day: r.day, slot: r.slot,
        content: r.content.slice(0, MAX_MEAL_LEN),
      })),
      { onConflict: "user_id,week_start,day,slot" },
    );
    if (error) {
      if (isMissingTable(error)) setMissingTable(true);
      showToast("Não foi possível salvar");
      return 0;
    }
    const patch: Record<string, string> = {};
    rows.forEach((r) => { patch[mealKey(r.day, r.slot)] = r.content.slice(0, MAX_MEAL_LEN); });
    savedRef.current = { ...savedRef.current, ...patch };
    setMeals((prev) => ({ ...prev, ...patch }));
    return rows.length;
  }

  async function copyPrevious() {
    setBusy("copy");
    try {
      const uid = await getUserId();
      if (!uid) return;
      const supabase = createClient();
      const { data, error } = await supabase.from("meal_plans").select("*")
        .eq("user_id", uid).eq("week_start", addDays(weekStart, -7));
      if (error) { showToast("Não foi possível ler a semana anterior"); return; }
      const prev = (data || []) as MealPlanRow[];
      if (prev.length === 0) { showToast("A semana anterior está vazia"); return; }
      const n = await fillEmpty(prev.map((r) => ({ day: r.day, slot: r.slot, content: r.content })));
      showToast(n > 0 ? `${n} refeições copiadas ✓` : "Nada para copiar: os campos já estão preenchidos");
    } finally {
      setBusy("");
    }
  }

  async function suggest() {
    setBusy("ai");
    try {
      const res = await fetch("/api/meals/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      const data = await res.json();
      if (!res.ok) { showToast(data.error || "Erro ao consultar a IA"); return; }
      const entries = (data.dias as SuggestedDay[]).flatMap((d, day) =>
        MEAL_SLOTS.map((s) => ({ day, slot: s.key, content: d[s.key] })));
      const n = await fillEmpty(entries);
      showToast(n > 0 ? `IA preencheu ${n} refeições (só campos vazios) ✓` : "Nada para preencher: os campos já estão preenchidos");
    } catch {
      showToast("Erro de conexão com a IA");
    } finally {
      setBusy("");
    }
  }

  const isCurrentWeek = weekStart === mondayOf();
  const today = todayIndex();

  return (
    <AppShell>
      {loading ? (
        <ListSkeleton rows={4} />
      ) : (
        <div className="space-y-4 pb-40">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UtensilsCrossed size={18} className="text-[#6366F1]" />
              <h1 className="text-lg font-bold">Cardápio</h1>
            </div>
            <div className="flex items-center gap-1 text-xs">
              <button onClick={() => changeWeek(addDays(weekStart, -7))}
                className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white" aria-label="Semana anterior">
                <ChevronLeft size={16} />
              </button>
              <button onClick={() => changeWeek(mondayOf())}
                className="font-bold min-w-[72px] text-center" title="Voltar para a semana atual">
                Seg {shortDate(weekStart)}
              </button>
              <button onClick={() => changeWeek(addDays(weekStart, 7))}
                className="p-1.5 rounded-lg hover:bg-white/10 text-white/50 hover:text-white" aria-label="Próxima semana">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          {missingTable && (
            <div className="glass-card px-3 py-2.5 border border-amber-500/30">
              <p className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                <AlertTriangle size={14} /> Falta criar a tabela do cardápio
              </p>
              <p className="text-xs text-white/60 mt-1">
                Aplique a migração 012_create_meal_plans.sql no Supabase para salvar o cardápio.
              </p>
            </div>
          )}

          {/* Ações */}
          <div className="flex flex-wrap gap-2">
            <button onClick={suggest} disabled={busy !== "" || missingTable}
              className="glass-btn-active flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-50">
              <Sparkles size={14} /> {busy === "ai" ? "Pensando..." : "Sugerir com IA"}
            </button>
            <button onClick={copyPrevious} disabled={busy !== "" || missingTable}
              className="glass-btn flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-50">
              <Copy size={14} /> {busy === "copy" ? "Copiando..." : "Copiar semana anterior"}
            </button>
          </div>

          {/* Contexto para a IA */}
          <details className="glass-card px-3 py-2.5">
            <summary className="text-xs font-semibold text-white/70 cursor-pointer">Como eu como (a IA usa isto)</summary>
            <textarea value={notes} onChange={(e) => saveNotes(e.target.value.slice(0, 800))} rows={4}
              className="glass-input w-full mt-2 px-3 py-2 text-xs" />
            <p className="text-[11px] text-white/35 mt-1">
              Fica salvo só neste aparelho. A IA também olha os itens fixos de Compras e só preenche campos vazios.
            </p>
          </details>

          {/* Dias */}
          <div className="grid gap-3 md:grid-cols-2">
            {WEEK_DAYS.map((name, day) => {
              const isToday = isCurrentWeek && day === today;
              return (
                <div key={name}
                  className={`glass-card px-3 py-3 space-y-2 ${isToday ? "border border-[#6366F1]/50" : ""}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold">
                      {name} <span className="text-white/35 font-normal text-xs">{shortDate(addDays(weekStart, day))}</span>
                    </p>
                    {isToday && (
                      <span className="text-[10px] font-semibold text-[#6366F1] bg-[#6366F1]/15 px-2 py-0.5 rounded-full">Hoje</span>
                    )}
                  </div>
                  {MEAL_SLOTS.map((s) => {
                    const k = mealKey(day, s.key);
                    return (
                      <label key={s.key} className="flex items-center gap-2">
                        <span className="w-14 shrink-0 text-[11px] text-white/45">{s.label}</span>
                        <textarea
                          rows={1}
                          value={meals[k] ?? ""}
                          maxLength={MAX_MEAL_LEN}
                          disabled={missingTable}
                          // cresce com o texto, para frases longas não ficarem cortadas
                          ref={(el) => { if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }}
                          onChange={(e) => setMeals((prev) => ({ ...prev, [k]: e.target.value.replace(/\n/g, " ") }))}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
                          onBlur={(e) => persist(day, s.key, e.target.value)}
                          placeholder="—"
                          className="glass-input flex-1 min-w-0 px-3 py-1.5 text-sm resize-none overflow-hidden"
                        />
                      </label>
                    );
                  })}
                </div>
              );
            })}
          </div>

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

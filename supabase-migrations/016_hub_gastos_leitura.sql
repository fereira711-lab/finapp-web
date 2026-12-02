-- Recuperada do banco em 2026-12-02 (schema_migrations 20261022005952 "hub_gastos_leitura").
-- JA APLICADA no projeto finapp (ycyeyifnvvzxreeecwnk). Este arquivo so versiona o SQL; nao reaplicar sem revisar.
-- Leitura de gastos do mes e metas por categoria, por token (mesmo padrao das outras funcoes hub_*).

create or replace function public.hub_gastos(p_token text, p_offset int default 0)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user  uuid := hub_user(p_token);
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_first date := (date_trunc('month', v_today) + make_interval(months => greatest(-36, least(36, coalesce(p_offset, 0)))))::date;
  v_last  date := (v_first + interval '1 month' - interval '1 day')::date;
begin
  return jsonb_build_object(
    'ano', extract(year from v_first)::int,
    'mes', extract(month from v_first)::int,
    'hoje', v_today,
    'lancamentos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'descricao', t.description, 'valor', t.amount, 'categoria', t.category,
               'data', t.date, 'tipo', t.type)
             order by t.date desc, t.created_at desc)
        from transactions t
       where t.user_id = v_user and t.date between v_first and v_last
         and coalesce(t.status, 'completed') = 'completed'), '[]'::jsonb),
    'metas', coalesce((
      select jsonb_agg(jsonb_build_object('categoria', g.category, 'limite', g.monthly_limit)
             order by g.position nulls last, g.created_at)
        from goals g where g.user_id = v_user), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.hub_gastos(text, int) from public;
grant execute on function public.hub_gastos(text, int) to anon;

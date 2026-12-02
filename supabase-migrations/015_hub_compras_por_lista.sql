-- Recuperada do banco em 2026-12-02 (schema_migrations 20261021234437 "hub_compras_por_lista").
-- JA APLICADA no projeto finapp (ycyeyifnvvzxreeecwnk). Este arquivo so versiona o SQL; nao reaplicar sem revisar.
-- Redefine hub_compras (criada na 014) para devolver todas as listas da semana ('listas'), mantendo 'itens' por compatibilidade.

create or replace function public.hub_compras(p_token text, p_offset int default 0)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user  uuid := hub_user(p_token);
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_week  date := date_trunc('week', v_today)::date + 7 * greatest(-52, least(52, coalesce(p_offset, 0)));
  v_first shopping_lists;
begin
  select * into v_first from shopping_lists
   where user_id = v_user and week_start = v_week
   order by created_at asc limit 1;

  return jsonb_build_object(
    'semana_ini', v_week,
    'orcamento', coalesce(v_first.budget, 0),
    'status', v_first.status,
    'listas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'status', l.status, 'orcamento', l.budget, 'total', l.total,
               'itens', coalesce((
                  select jsonb_agg(jsonb_build_object(
                           'nome', i.name, 'qtd', i.qty, 'categoria', i.category,
                           'estimado', i.estimated_price, 'preco', i.price, 'marcado', i.checked)
                         order by i.position nulls last, i.created_at)
                    from shopping_list_items i where i.list_id = l.id), '[]'::jsonb))
             order by l.created_at)
        from shopping_lists l
       where l.user_id = v_user and l.week_start = v_week), '[]'::jsonb),
    'itens', case when v_first.id is null then null else coalesce((
      select jsonb_agg(jsonb_build_object(
               'nome', i.name, 'qtd', i.qty, 'categoria', i.category,
               'estimado', i.estimated_price, 'preco', i.price, 'marcado', i.checked)
             order by l.created_at, i.position nulls last, i.created_at)
        from shopping_list_items i
        join shopping_lists l on l.id = i.list_id
       where l.user_id = v_user and l.week_start = v_week), '[]'::jsonb) end
  );
end;
$$;
revoke all on function public.hub_compras(text, int) from public;
grant execute on function public.hub_compras(text, int) to anon;

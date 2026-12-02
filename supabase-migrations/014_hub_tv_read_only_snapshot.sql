-- Recuperada do banco em 2026-12-02 (schema_migrations 20261021225435 "hub_tv_read_only_snapshot").
-- JA APLICADA no projeto finapp (ycyeyifnvvzxreeecwnk). Este arquivo so versiona o SQL; nao reaplicar sem revisar.
-- Hub (TV): leitura somente-leitura por token. O token em texto NUNCA fica no banco nem no repo:
-- hub_tokens guarda so o sha256 em hexadecimal. RLS ligado e sem policies (so as funcoes SECURITY DEFINER leem).
-- Obs.: a funcao hub_gastos e criada na migration 016; hub_compras e redefinida na 015.

create table if not exists public.hub_tokens (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  token_hash text not null,
  created_at timestamptz default now()
);
alter table public.hub_tokens enable row level security;

create or replace function public.hub_user(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare v_user uuid;
begin
  select user_id into v_user
    from hub_tokens
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if v_user is null then
    raise exception 'unauthorized' using errcode = '28000';
  end if;
  return v_user;
end;
$$;
revoke all on function public.hub_user(text) from public, anon, authenticated;

create or replace function public.hub_financeiro(p_token text, p_offset int default 0)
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
  v_start date := v_first - extract(dow from v_first)::int;
  v_end   date := v_last + (6 - extract(dow from v_last)::int);
  v_saldo numeric;
begin
  select coalesce(
           (select balance from accounts where user_id = v_user and lower(name) = 'carteira' limit 1),
           (select sum(balance) from accounts where user_id = v_user), 0)
    into v_saldo;

  return jsonb_build_object(
    'ano', extract(year from v_first)::int,
    'mes', extract(month from v_first)::int,
    'hoje', v_today,
    'saldo', v_saldo,
    'contas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'descricao', b.description, 'valor', b.amount,
               'vence', b.due_date, 'status', b.status, 'tipo', b.type,
               'card_id', substring(b.notes from '(?:^|\|)card:([^|]+)'))
             order by b.due_date, b.description)
        from bills b
       where b.user_id = v_user and b.due_date between v_start and v_end), '[]'::jsonb)
  );
end;
$$;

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

create or replace function public.hub_casa(p_token text, p_offset int default 0)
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
    'tarefas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'nome', t.name, 'cor', t.color,
               'weekdays', to_jsonb(t.weekdays), 'month_days', to_jsonb(t.month_days),
               'start_time', t.start_time, 'duration_min', t.duration_min,
               'starts_on', t.starts_on) order by t.position nulls last, t.created_at)
        from chore_tasks t
       where t.user_id = v_user and t.mode = 'fixed' and t.start_time is not null), '[]'::jsonb),
    'feitos', coalesce((
      select jsonb_agg(jsonb_build_object('task_id', g.task_id, 'data', g.log_date))
        from chore_logs g
       where g.user_id = v_user and g.slot = 'f' and g.log_date between v_first and v_last), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.hub_financeiro(text, int), public.hub_compras(text, int),
                       public.hub_casa(text, int) from public;
grant execute on function public.hub_financeiro(text, int), public.hub_compras(text, int),
                          public.hub_casa(text, int) to anon;

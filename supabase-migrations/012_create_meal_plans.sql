-- Cardapio semanal: uma linha por refeicao (semana + dia + refeicao)

create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  week_start date not null,
  day smallint not null check (day between 0 and 6), -- 0 = segunda ... 6 = domingo
  slot text not null check (slot in ('cafe', 'almoco', 'lanche', 'jantar')),
  content text not null check (char_length(content) between 1 and 200),
  created_at timestamptz default now(),
  unique (user_id, week_start, day, slot)
);

create index if not exists meal_plans_user_week_idx on public.meal_plans(user_id, week_start desc);

alter table public.meal_plans enable row level security;

create policy "users_own_meal_plans" on public.meal_plans
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

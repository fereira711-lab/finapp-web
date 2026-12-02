-- Pular para a proxima semana, pausar itens e registrar as decisoes sobre itens sugeridos

alter table public.shopping_items
  add column if not exists paused boolean not null default false,
  add column if not exists snoozed_until date;

create table if not exists public.shopping_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_id uuid references public.shopping_items(id) on delete set null,
  item_name text not null,
  week_start date not null,
  action text not null check (action in ('skip', 'pause', 'resume', 'remove', 'duration_adjusted')),
  -- o item estava para acabar pela duracao cadastrada quando a decisao foi tomada
  was_due boolean,
  created_at timestamptz default now()
);

create index if not exists shopping_events_user_item_idx
  on public.shopping_events(user_id, item_id, created_at desc);

alter table public.shopping_events enable row level security;

create policy "users_own_shopping_events" on public.shopping_events
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

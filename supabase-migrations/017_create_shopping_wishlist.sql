-- "Comprar depois": lista separada da compra da semana, para nao esquecer de comprar no futuro.
-- Nao entra no orcamento nem no historico semanal; o item pode ser mandado para a lista da semana.

create table if not exists public.shopping_wishlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  note text check (note is null or char_length(note) <= 200),
  estimated_price numeric(10,2),
  bought boolean not null default false,
  bought_at timestamptz,
  created_at timestamptz default now()
);

create index if not exists shopping_wishlist_user_idx on public.shopping_wishlist(user_id, bought, created_at desc);

alter table public.shopping_wishlist enable row level security;

create policy "users_own_shopping_wishlist" on public.shopping_wishlist
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

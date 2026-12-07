-- Item avulso "pulado": some da lista desta semana e volta na proxima (fica escondido ate skip_until).
-- A linha continua na lista antiga, nao comprada; ao gerar a lista da proxima semana ela e levada junto.
alter table public.shopping_list_items
  add column if not exists skip_until date;

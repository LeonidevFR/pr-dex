-- La Gen 2 en boutique, fermée jusqu'au 1er février 2027 (heure de Paris).
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois, puis `seed.sql` pour les
-- articles gen2-*. Les deux peuvent précéder le 1er février : le front cache les articles Gen 2
-- avant la date, et ce verrou refuse leur achat par l'API.
--
-- Même modèle que `arena_opening` : une table d'une ligne, que la pile locale recule
-- (`seed-local.sql`) pour que les tests trouvent la Gen 2 ouverte. Sans ligne, le verrou
-- retombe sur la date d'ouverture, fermé plutôt qu'ouvert. La date du front vit dans
-- `shared/gen2.js`.
--
-- Retour arrière : rejouer `arena_buy` de 20260811000000_arena.sql, puis
-- `drop function public.arena_assert_gen2_open(); drop table public.gen2_opening;`.

begin;

create table public.gen2_opening (
  id boolean primary key default true check (id),
  opens_at timestamptz not null
);
alter table public.gen2_opening enable row level security;
revoke all on public.gen2_opening from anon, authenticated;
insert into public.gen2_opening (opens_at) values (timestamptz '2027-02-01 00:00:00 Europe/Paris');

create or replace function public.arena_assert_gen2_open()
returns void language plpgsql stable set search_path = public as $$
begin
  if now() < coalesce((select opens_at from public.gen2_opening),
                      timestamptz '2027-02-01 00:00:00 Europe/Paris') then
    raise exception 'boutique : la Gen 2 arrive le 1er février';
  end if;
end;
$$;
revoke execute on function public.arena_assert_gen2_open() from public, anon, authenticated;

create or replace function public.arena_buy(p_slug text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_art record;
  v_solde int;
  v_pack bigint;
begin
  perform public.arena_assert_open();
  if v_uid is null then
    raise exception 'arene : il faut être connecté pour acheter';
  end if;

  select * into v_art from public.arena_shop where slug = p_slug;
  if v_art.slug is null then
    raise exception 'boutique : article inconnu (%)', p_slug;
  end if;
  if v_art.gen = 2 then
    perform public.arena_assert_gen2_open();
  end if;

  -- `for update` : deux achats simultanés ne doivent pas lire le même solde et le dépenser
  -- deux fois. Même raison que le verrou de `arena_accept`, sur une ressource différente.
  select pokedollars into v_solde from public.arena_wallet where user_id = v_uid for update;
  v_solde := coalesce(v_solde, 0);

  if v_solde < v_art.price then
    raise exception 'boutique : il manque % pokédollars', v_art.price - v_solde;
  end if;

  update public.arena_wallet set pokedollars = pokedollars - v_art.price where user_id = v_uid;

  insert into public.arena_packs (user_id, tier, gen, fresh)
  values (v_uid, v_art.tier, v_art.gen, v_art.fresh)
  returning id into v_pack;

  return v_pack;
end;
$$;

commit;

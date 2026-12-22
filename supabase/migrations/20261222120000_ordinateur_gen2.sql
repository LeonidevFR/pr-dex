-- L'ordinateur ne joue plus de Pokémon Gen 2 avant l'ouverture du 1er février 2027.
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois.
--
-- `arena_computer_pick` tirait dans tout `species_stats`, qui porte les deux générations pour
-- que le combat connaisse toute espèce affichable. Le verrou `gen2_opening` ne gardait que la
-- boutique. Le tirage le lit désormais aussi : la Gen 2 rejoint l'ordinateur d'elle-même le
-- jour de l'ouverture. Sans ligne, la date retombe sur le 1er février, fermé plutôt qu'ouvert.
--
-- Aucune donnée modifiée : les duels déjà joués gardent leur adversaire, enregistré avec eux.
--
-- Retour arrière : rejouer `arena_computer_pick` de 20260811000000_arena.sql.

begin;

create or replace function public.arena_computer_pick(seed text, level_cap int)
returns table (foe_species int, foe_tier text, foe_level int)
language sql stable strict as $$
  with t as (
    select case
      when public.fnv1a(arena_computer_pick.seed || ':ia-palier') :: double precision
             / 4294967296 :: double precision < 0.20 then 'c'
      when public.fnv1a(arena_computer_pick.seed || ':ia-palier') :: double precision
             / 4294967296 :: double precision < 0.65 then 'u'
      else 'r' end :: text as tier
  ),
  pool as (
    -- `order by` explicite : sans lui l'ordre d'agrégation dépendrait du plan, et la même
    -- graine ne rendrait pas toujours la même espèce.
    select t.tier, array_agg(s.species order by s.species) as ids
    from t join public.species_stats s on s.tier = t.tier
    -- La Gen 1 s'arrête à 151, comme dans `dex_sale_price`.
    where s.species <= 151
       or now() >= coalesce((select opens_at from public.gen2_opening),
                            timestamptz '2027-02-01 00:00:00 Europe/Paris')
    group by t.tier
  )
  select pool.ids[(public.fnv1a(arena_computer_pick.seed || ':ia-espece')
                   % array_length(pool.ids, 1)) :: int + 1],
         pool.tier,
         (public.fnv1a(arena_computer_pick.seed || ':ia-niveau')
          % greatest(1, arena_computer_pick.level_cap)) :: int + 1
  from pool
$$;

commit;

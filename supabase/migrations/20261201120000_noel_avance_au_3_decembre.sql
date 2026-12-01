-- L'édition Noël avance au 3 décembre 2026 : l'équipe part en vacances le 14.
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois, avant le 3 décembre.
--
-- Les deux règles de lecture de 20261123130000_cartes_equipe_noel.sql ouvraient l'équipe et
-- ses photos aux joueurs le 15 décembre ; elles s'ouvrent désormais le 3 (heure de Paris).
-- Aucune donnée modifiée. La date du front vit dans `shared/noel.js` (`FIRST_SEASON_START`).
--
-- Retour arrière : rejouer ces deux `alter policy` avec `date '2026-12-15'`.

begin;

alter policy "team_members_select_authenticated" on public.team_members
  using ((now() at time zone 'Europe/Paris')::date >= date '2026-12-03');

-- Sauté quand Storage est absent : la base locale le coupe (supabase/config.toml).
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'Storage absent : règle des photos inchangée.';
    return;
  end if;

  alter policy "equipe_select_authenticated" on storage.objects
    using (bucket_id = 'equipe' and (now() at time zone 'Europe/Paris')::date >= date '2026-12-03');
end
$$;

commit;

-- Les duels et les saisons déjà montrés au joueur, consignés dans son état.
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois, AVANT de merger le front :
-- le front lit ces deux colonnes au chargement, et leur absence ferait échouer la lecture de
-- l'état entier.
--
-- Pourquoi : le front écrivait `seenDuels` et `seenSeasons` dans `state`, qui n'a pas ces
-- colonnes. L'écriture était refusée en bloc, et la lecture ne les demandait pas : la
-- cérémonie des duels récents se rejouait à chaque chargement de page.
--
-- `seen_duels` porte des identifiants d'`arena_duels`, `seen_seasons` des noms de saison.
--
-- Retour arrière : `alter table public.state drop column seen_duels, drop column seen_seasons;`
-- après être revenu au front précédent.

alter table public.state
  add column seen_duels jsonb not null default '[]'::jsonb,
  add column seen_seasons jsonb not null default '[]'::jsonb;

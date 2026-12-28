-- Un défi posté avec un Pokémon évolué peut être relevé.
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois.
--
-- `arena_engage` accepte un exemplaire obtenu par évolution (clé `evo:<id>`), mais les deux
-- fonctions qui résolvent ensuite le défi relisaient l'espèce du challenger dans `catches`, où
-- une évolution n'a pas de ligne :
--   - `arena_accept` refusait quiconque relevait : « le défi porte un exemplaire introuvable » ;
--   - `arena_resolve_expired` refermait le défi au bout de 24 h, sans combat ni gain.
-- Les deux passent par `dex_species_of`, qui lit les captures et les évolutions.
--
-- Aucune donnée modifiée. Un défi encore ouvert devient relevable aussitôt ; ceux déjà refermés
-- sans combat le restent.
--
-- Retour arrière : rejouer ces deux fonctions depuis 20260811000000_arena.sql.

begin;

create or replace function public.arena_accept(p_duel_id bigint, p_entry_key text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_duel record;
  v_species int;
  v_tier text;
  v_level int;
  v_destroyed timestamptz;
  v_foe_species int;
  v_foe_tier text;
  v_foe_level int;
  v_stake text;
  v_out record;
  v_winner uuid;
  v_winner_key text;
  v_loser uuid;
  v_loser_key text;
  v_day text := to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD');
begin
  perform public.arena_assert_open();
  if v_uid is null then
    raise exception 'arene : appel non authentifié';
  end if;

  -- 1. LE VERROU, avant toute vérification. `for update` bloque la seconde transaction jusqu'à
  -- la fin de la première ; elle relit alors la ligne dans son état COMMITTÉ le plus récent,
  -- y voit `status = 'resolved'` et échoue proprement à l'étape suivante. Sans lui, les deux
  -- liraient « ouvert » en même temps.
  select * into v_duel from public.arena_duels d where d.id = p_duel_id for update;

  if v_duel.id is null then
    raise exception 'arene : défi introuvable (%)', p_duel_id;
  end if;

  -- 2. Le défi est-il encore à prendre ? C'est la vérification que le verrou rend fiable :
  -- posée après lui, elle porte sur l'état réel et non sur une lecture d'il y a un instant.
  if v_duel.status <> 'open' then
    raise exception 'arene : ce défi n''est plus ouvert';
  end if;

  -- 3. On ne joue pas contre soi-même : ni la destruction, ni le pli, ni les points n'auraient
  -- de sens, et le plafond hebdomadaire par paire deviendrait contournable.
  if v_duel.challenger_id = v_uid then
    raise exception 'arene : on ne relève pas son propre défi';
  end if;

  -- Sérialise les acceptations d'un même preneur, pour la même raison que dans `arena_engage`
  -- et sans conflit avec le verrou ci-dessus : les crédits et le plafond par paire sont DÉDUITS
  -- des duels enregistrés, donc deux acceptations simultanées de DEUX défis différents par le
  -- même joueur liraient toutes deux le solde d'avant. Pris après le verrou de ligne, jamais
  -- avant : l'ordre est le même pour tout le monde, donc aucun interblocage.
  perform pg_advisory_xact_lock(hashtextextended(v_uid :: text, 0));

  -- 4. La propriété se lit dans `catches`, seule source de vérité sur ce qu'un joueur possède.
  -- `dex_species_of` et non une lecture directe de `catches` : un Pokémon obtenu par évolution
  -- n'a pas de ligne de capture, et l'arène l'excluait donc du jeu sans que personne l'ait
  -- décidé — les formes évoluées, souvent les plus belles bêtes, ne pouvaient pas combattre.
  -- La fonction cherche dans les deux endroits, et vérifie l'appartenance dans les deux.
  v_species := public.dex_species_of(v_uid, p_entry_key);

  if v_species is null then
    raise exception 'arene : exemplaire non possédé (%)', p_entry_key;
  end if;

  -- Consommé par une évolution : sa ligne de capture subsiste, mais l'exemplaire n'existe plus.
  -- Sans ce contrôle, on pouvait faire évoluer son Pikachu puis engager le Pikachu disparu — un
  -- duel sans rien à perdre, puisqu'il n'était déjà plus là.
  if exists (
    select 1 from public.evolutions where user_id = v_uid and from_key = p_entry_key
  ) then
    raise exception 'arene : exemplaire déjà évolué (%)', p_entry_key;
  end if;

  select e.level, e.destroyed_at into v_level, v_destroyed
  from public.arena_exemplars e
  where e.user_id = v_uid and e.entry_key = p_entry_key;
  v_level := coalesce(v_level, 1);

  if v_destroyed is not null then
    raise exception 'arene : exemplaire détruit (%)', p_entry_key;
  end if;

  -- Un exemplaire déjà posé sur un autre défi ouvert serait misé deux fois pour n'en perdre
  -- qu'un. Le duel qu'on relève ne compte pas : il appartient au challenger, pas à nous.
  if exists (
    select 1 from public.arena_duels d
    where d.status = 'open'
      and ((d.challenger_id = v_uid and d.challenger_key = p_entry_key)
        or (d.opponent_id = v_uid and d.opponent_key = p_entry_key))
  ) then
    raise exception 'arene : exemplaire déjà engagé (%)', p_entry_key;
  end if;

  -- 5. Vérifié APRÈS la propriété : « tu n'as plus de crédit » sur un exemplaire qu'on ne
  -- possède pas serait un diagnostic faux, et enverrait le joueur attendre demain pour rien.
  if public.arena_credits(v_uid) <= 0 then
    raise exception 'arene : aucun crédit d''engagement disponible cette semaine';
  end if;

  -- 6. Deux duels par semaine et par paire (§ 2). Le compte porte sur les duels DÉJÀ joués
  -- entre ces deux joueurs cette semaine — celui qu'on est en train de relever n'a pas encore
  -- d'opponent_id, il ne peut donc pas se compter lui-même. Même convention de semaine que les
  -- crédits, `arena_week_start`, pour que les deux limites ne se décalent jamais l'une de
  -- l'autre.
  if (
    select count(*) from public.arena_duels d
    where ((d.challenger_id = v_uid and d.opponent_id = v_duel.challenger_id)
        or (d.challenger_id = v_duel.challenger_id and d.opponent_id = v_uid))
      and d.created_at >= (public.arena_week_start(now()) :: timestamp
                           at time zone 'Europe/Paris')
  ) >= 2 then
    raise exception 'arene : deux duels par semaine maximum contre le même joueur';
  end if;

  -- Le palier des deux camps. Celui du challenger se relit de son espèce, elle-même relue de
  -- sa capture : la mise n'est jamais recopiée dans le duel autrement que comme `stake_tier`,
  -- qui portera l'ENJEU et non l'engagement.
  -- `dex_species_of` et non `catches` seul : un exemplaire obtenu par évolution (`evo:<id>`)
  -- n'a pas de ligne de capture, et le défi qui le portait était déclaré introuvable.
  v_foe_species := public.dex_species_of(v_duel.challenger_id, v_duel.challenger_key);

  if v_foe_species is null then
    raise exception 'arene : le défi porte un exemplaire introuvable (%)', v_duel.challenger_key;
  end if;

  select coalesce(e.level, 1) into v_foe_level
  from public.arena_exemplars e
  where e.user_id = v_duel.challenger_id and e.entry_key = v_duel.challenger_key;
  v_foe_level := coalesce(v_foe_level, 1);

  select s.tier into v_tier from public.species_stats s where s.species = v_species;
  select s.tier into v_foe_tier from public.species_stats s where s.species = v_foe_species;
  if v_tier is null or v_foe_tier is null then
    raise exception 'arene : espèce inconnue (% ou %)', v_species, v_foe_species;
  end if;

  -- 7. La résolution, et rien d'autre : le moteur est `arena_resolve`, on ne recalcule rien
  -- ici. Le challenger est le camp `left` — mais `arena_resolve` confronte le tirage au camp
  -- canoniquement premier, donc l'issue ne dépend pas de cet ordre. La graine est
  -- l'identifiant du duel, dérivé d'une clé d'identité : stable une fois écrite, elle laisse
  -- le client rejouer le combat et retomber sur le même vainqueur.
  select * into v_out from public.arena_resolve(
    v_duel.challenger_key, v_foe_species, v_foe_level, coalesce(v_duel.challenger_day, v_day),
    p_entry_key, v_species, v_level, v_day,
    'duel:' || v_duel.id);

  -- L'enjeu : le plus PETIT des deux engagements. Battre un rare ne rapporte 250 que si les
  -- DEUX ont engagé un rare.
  v_stake := public.arena_covered_tier(v_tier, v_foe_tier);

  if v_out.winner = 'left' then
    v_winner := v_duel.challenger_id;
    v_winner_key := v_duel.challenger_key;
    v_loser := v_uid;
    v_loser_key := p_entry_key;
  else
    v_winner := v_uid;
    v_winner_key := p_entry_key;
    v_loser := v_duel.challenger_id;
    v_loser_key := v_duel.challenger_key;
  end if;

  -- 8. Les écritures. Toutes dans la même transaction que le verrou : ou bien elles arrivent
  -- ensemble, ou bien aucune n'arrive.

  -- L'exemplaire du perdant est détruit. Espèce et bonbons sont conservés — c'est l'exemplaire
  -- qui meurt, avec le niveau qu'on avait mis à le monter, et c'est là tout l'enjeu du mode.
  insert into public.arena_exemplars (user_id, entry_key, destroyed_at)
  values (v_loser, v_loser_key, now())
  on conflict (user_id, entry_key) do update set destroyed_at = excluded.destroyed_at;

  -- Le niveau du vainqueur vient de `arena_resolve`, plafond de 10 compris : un seul calcul du
  -- rapport de puissance sert au combat et au barème, aucune seconde formule.
  insert into public.arena_exemplars (user_id, entry_key, level, wins)
  values (v_winner, v_winner_key, v_out.level_after, 1)
  on conflict (user_id, entry_key) do update
    set level = excluded.level, wins = arena_exemplars.wins + 1;

  -- Pokédollars, points et pli : au vainqueur SEULEMENT, et tous trois au palier de l'enjeu.
  -- Le perdant ne reçoit rien — un lot de consolation rendrait la défaite indolore alors
  -- qu'elle vient de coûter un Pokémon.
  insert into public.arena_wallet (user_id, pokedollars)
  values (v_winner, public.arena_reward_dollars(v_stake))
  on conflict (user_id) do update
    set pokedollars = arena_wallet.pokedollars + excluded.pokedollars;

  insert into public.arena_season_points (user_id, season, points)
  values (v_winner, public.arena_season(now()), public.arena_reward_points(v_stake))
  on conflict (user_id, season) do update
    set points = arena_season_points.points + excluded.points;

  -- Un pli DÛ, pas encore une capture : le lot 2d le matérialisera en ligne `catches` de
  -- source `arene`. La dette et son règlement sont deux moments distincts, et une panne entre
  -- les deux ne doit pas faire disparaître le dû.
  insert into public.arena_packs (user_id, tier, duel_id) values (v_winner, v_stake, v_duel.id);

  -- Les deux puissances, la probabilité et le tirage sont CONSERVÉS. Ce n'est pas de la
  -- traçabilité de confort : une issue probabiliste sans explication passe pour arbitraire,
  -- surtout quand elle vient de détruire un Pokémon. Le résumé de combat les rejoue, et
  -- n'importe qui peut refaire le calcul.
  update public.arena_duels set
    opponent_id = v_uid,
    opponent_key = p_entry_key,
    status = 'resolved',
    winner_id = v_winner,
    stake_tier = v_stake,
    challenger_power = v_out.left_power,
    opponent_power = v_out.right_power,
    -- Attention aux noms : ici `v_foe_*` désigne le CHALLENGER — l'adversaire de celui qui
    -- relève — et `v_species`/`v_level` l'exemplaire de l'appelant. L'inverse des deux autres
    -- écrivains, où l'appelant EST le challenger.
    challenger_species = v_foe_species,
    opponent_species = v_species,
    challenger_level = v_foe_level,
    opponent_level = v_level,
    -- Deux jours, et c'est voulu : chacun combat avec la forme qu'il avait sous les yeux au
    -- moment d'engager. `coalesce` pour les défis postés avant l'existence de la colonne.
    challenger_form = public.arena_form_index(
      v_duel.challenger_key, coalesce(v_duel.challenger_day, v_day)),
    opponent_form = public.arena_form_index(p_entry_key, v_day),
    probability = v_out.probability,
    roll = v_out.roll,
    resolved_at = now()
  where id = v_duel.id;

  return v_duel.id;
end;
$$;

create or replace function public.arena_resolve_expired(older_than interval default interval '24 hours')
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_duel record;
  v_foe record;
  v_out record;
  v_seed text;
  v_foe_key text;
  v_stake text;
  v_species int;
  v_level int;
  v_tier text;
  v_day text;
  v_n int := 0;
begin
  -- `for update skip locked` : deux passages concurrents du travail planifié ne doivent pas
  -- résoudre deux fois le même défi. Celui qui arrive second saute simplement les lignes que
  -- l'autre tient déjà, plutôt que d'attendre puis de rejouer sur un état périmé.
  for v_duel in
    select * from public.arena_duels
    where status = 'open' and created_at < now() - older_than
    for update skip locked
  loop
    -- `dex_species_of` et non `catches` seul : un exemplaire obtenu par évolution (`evo:<id>`)
    -- n'a pas de ligne de capture, et son défi se refermait sans combat.
    select s.species, coalesce(e.level, 1), s.tier
      into v_species, v_level, v_tier
    from public.species_stats s
    left join public.arena_exemplars e
      on e.user_id = v_duel.challenger_id and e.entry_key = v_duel.challenger_key
    where s.species = public.dex_species_of(v_duel.challenger_id, v_duel.challenger_key);

    -- Un exemplaire introuvable ne doit pas bloquer le travail planifié pour tous les autres :
    -- le défi est refermé sans gain, et l'exemplaire libéré.
    if v_species is null then
      update public.arena_duels
        set status = 'computer', resolved_at = now()
        where id = v_duel.id;
      v_n := v_n + 1;
      continue;
    end if;

    v_day := to_char((now() at time zone 'Europe/Paris') :: date, 'YYYY-MM-DD');
    v_seed := 'duel:' || v_duel.id;
    v_foe_key := 'ordinateur:' || v_duel.id;

    select * into v_foe from public.arena_computer_pick(v_seed, public.arena_field_level_cap());

    select * into v_out from public.arena_resolve(
      v_duel.challenger_key, v_species, v_level, coalesce(v_duel.challenger_day, v_day),
      v_foe_key, v_foe.foe_species, v_foe.foe_level, v_day,
      v_seed);

    v_stake := public.arena_covered_tier(v_tier, v_foe.foe_tier);

    update public.arena_duels set
      status = 'computer',
      opponent_key = v_foe_key,
      stake_tier = v_stake,
      winner_id = case when v_out.winner = 'left' then v_duel.challenger_id end,
      challenger_power = v_out.left_power,
      opponent_power = v_out.right_power,
      challenger_species = v_species,
      opponent_species = v_foe.foe_species,
      challenger_level = v_level,
      opponent_level = v_foe.foe_level,
      challenger_form = public.arena_form_index(
        v_duel.challenger_key, coalesce(v_duel.challenger_day, v_day)),
      opponent_form = public.arena_form_index(v_foe_key, v_day),
      probability = v_out.probability,
      roll = v_out.roll,
      resolved_at = now()
    where id = v_duel.id;

    if v_out.winner = 'left' then
      insert into public.arena_wallet (user_id, pokedollars)
      values (v_duel.challenger_id, public.arena_reward_dollars(v_stake) / 5)
      on conflict (user_id) do update
        set pokedollars = arena_wallet.pokedollars + excluded.pokedollars;
    end if;

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$$;

commit;

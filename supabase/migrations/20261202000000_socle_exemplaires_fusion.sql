-- Le socle des exemplaires et la fusion, fermée jusqu'au 1er février 2027 (heure de Paris).
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois, puis `seed.sql` pour la
-- colonne `species_evo.fusion_n`. Les deux peuvent précéder le 1er février : jusque-là, rien ne
-- change pour les joueurs, l'évolution reste aux bonbons et `dex_fuse` refuse.
--
-- AVANT de la coller en production : la jouer sur une copie de la base, et lire le décompte des
-- doubles sorties que la reprise affiche (§ 2). Il doit être nul.
--
-- Spec : docs/spec-fusion-echange.md, § 4 (fusion) et § 5.1 (socle).
--
-- 1. Le socle. Un exemplaire quittait le stock de trois façons, chacune notée ailleurs :
--    `evolutions.from_key` (consommé), `arena_exemplars.destroyed_at` (détruit),
--    `arena_exemplars.sold_at` (vendu). Chaque fonction refaisait sa propre liste de contrôles,
--    et une sortie oubliée suffisait : `arena_engage` acceptait un exemplaire revendu,
--    `dex_evolve` aussi. `stock_exits` les réunit, avec une ligne par exemplaire sorti et une
--    clé primaire qui interdit qu'il sorte deux fois — la leçon des deux doubles dépenses déjà
--    corrigées. Des triggers l'alimentent depuis les écritures existantes : aucune fonction qui
--    écrit ne change, seules les lectures passent par la table.
--
-- 2. La fusion (`dex_fuse`). Quatre exemplaires d'une espèce, choisis par le joueur, donnent un
--    exemplaire de son évolution ; quatorze Magicarpe pour un Léviator. Le premier est le
--    porteur : il garde son shiny et ses victoires. Le niveau d'arène est le plus haut des
--    quatre. Fermée jusqu'à `fusion_opening`, comme l'arène et la Gen 2.
--
-- 3. Deux défis ne se jouaient pas : `arena_accept` et `arena_resolve_expired` cherchaient
--    l'exemplaire du challenger dans `catches` seul. Un Pokémon obtenu par évolution y est
--    absent — et après la fusion, toute forme évoluée en est un.
--
-- Retour arrière : rejouer `arena_engage`, `arena_accept`, `arena_resolve_expired`, `dex_evolve`,
-- `dex_sell` et `dex_stock` de leur dernière migration, puis
-- `drop function public.dex_fuse(text[], integer, text); drop view public.owned_exemplars;`
-- `drop table public.stock_exits, public.fusion_opening;`
-- `drop function public.dex_fusion_open(), public.dex_exit_reason(uuid, text),
--  public.dex_exit_label(text, text), public.stock_exits_from_evolution(),
--  public.stock_exits_from_arena();`
-- `alter table public.species_evo drop column fusion_n;`
-- Aucune donnée n'est perdue : la table ne fait que recopier des sorties notées ailleurs, sauf
-- les trois exemplaires consommés par chaque fusion, qui n'existent pas avant le 1er février.

begin;

-- 1. Le socle ------------------------------------------------------------------------------

create table public.stock_exits (
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_key text not null,
  -- `evolution` : le porteur d'une évolution ou d'une fusion (`evolutions.from_key`).
  -- `fusion` : un des exemplaires consommés par une fusion, aux côtés du porteur.
  reason text not null check (reason in ('evolution', 'fusion', 'destroyed', 'sold')),
  evolution_id bigint references public.evolutions(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, entry_key),
  constraint stock_exits_evolution_liee
    check ((reason in ('evolution', 'fusion')) = (evolution_id is not null))
);

alter table public.stock_exits enable row level security;
revoke all on public.stock_exits from anon, authenticated;
grant select on public.stock_exits to authenticated;
create policy stock_exits_select_own on public.stock_exits
  for select using (auth.uid() = user_id);

-- 2. La reprise. Un exemplaire déjà sorti deux fois — évolué puis détruit, par exemple, avant la
-- correction du contrôle dans `dex_evolve` — ne garde que sa première sortie dans l'ordre
-- évolution, destruction, vente. Le décompte s'affiche dans les messages de l'éditeur SQL.
do $$
declare
  v_doubles int;
begin
  select count(*) into v_doubles from (
    select user_id, entry_key from (
      select user_id, from_key as entry_key from public.evolutions
      union all
      select user_id, entry_key from public.arena_exemplars where destroyed_at is not null
      union all
      select user_id, entry_key from public.arena_exemplars where sold_at is not null
    ) s
    group by user_id, entry_key
    having count(*) > 1
  ) d;
  raise notice 'stock_exits : % exemplaire(s) sorti(s) plus d''une fois', v_doubles;
end $$;

insert into public.stock_exits (user_id, entry_key, reason, evolution_id, created_at)
select user_id, from_key, 'evolution', id, created_at from public.evolutions
on conflict (user_id, entry_key) do nothing;

insert into public.stock_exits (user_id, entry_key, reason, created_at)
select user_id, entry_key, 'destroyed', destroyed_at from public.arena_exemplars
where destroyed_at is not null
on conflict (user_id, entry_key) do nothing;

insert into public.stock_exits (user_id, entry_key, reason, created_at)
select user_id, entry_key, 'sold', sold_at from public.arena_exemplars
where sold_at is not null
on conflict (user_id, entry_key) do nothing;

-- 3. Les triggers. Créés APRÈS la reprise, pour qu'elle ne se double pas. Ils n'ont pas de
-- `on conflict` : une seconde sortie du même exemplaire doit faire échouer la transaction qui
-- l'écrit, quelle que soit la fonction qui a oublié de la contrôler.

create function public.stock_exits_from_evolution()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.stock_exits (user_id, entry_key, reason, evolution_id)
  values (new.user_id, new.from_key, 'evolution', new.id);
  return new;
end $$;
revoke execute on function public.stock_exits_from_evolution() from public, anon, authenticated;

create trigger stock_exits_evolution
  after insert on public.evolutions
  for each row execute function public.stock_exits_from_evolution();

-- Les sorties `destroyed` et `sold` suivent `arena_exemplars` dans les deux sens : une ligne
-- effacée ou une date remise à `null` (un geste d'administration, ou la remise à zéro d'un test)
-- rend l'exemplaire au stock. Les sorties `evolution` et `fusion` suivent `evolutions` par la
-- clé étrangère `evolution_id`.
create function public.stock_exits_from_arena()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    if old.destroyed_at is not null and (tg_op = 'DELETE' or new.destroyed_at is null) then
      delete from public.stock_exits
      where user_id = old.user_id and entry_key = old.entry_key and reason = 'destroyed';
    end if;
    if old.sold_at is not null and (tg_op = 'DELETE' or new.sold_at is null) then
      delete from public.stock_exits
      where user_id = old.user_id and entry_key = old.entry_key and reason = 'sold';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if new.destroyed_at is not null and (tg_op = 'INSERT' or old.destroyed_at is null) then
      insert into public.stock_exits (user_id, entry_key, reason, created_at)
      values (new.user_id, new.entry_key, 'destroyed', new.destroyed_at);
    end if;
    if new.sold_at is not null and (tg_op = 'INSERT' or old.sold_at is null) then
      insert into public.stock_exits (user_id, entry_key, reason, created_at)
      values (new.user_id, new.entry_key, 'sold', new.sold_at);
    end if;
  end if;
  return null;
end $$;
revoke execute on function public.stock_exits_from_arena() from public, anon, authenticated;

create trigger stock_exits_arena
  after insert or update of destroyed_at, sold_at or delete on public.arena_exemplars
  for each row execute function public.stock_exits_from_arena();

-- 4. Les lectures --------------------------------------------------------------------------

create function public.dex_exit_reason(uid uuid, entry_key text)
returns text language sql stable security definer set search_path = public as $$
  select x.reason from public.stock_exits x
  where x.user_id = dex_exit_reason.uid and x.entry_key = dex_exit_reason.entry_key
$$;
revoke execute on function public.dex_exit_reason(uuid, text) from public, anon, authenticated;

-- Le message d'erreur d'une sortie. Les formulations d'avant sont gardées (« déjà évolué »,
-- « détruit ») : le front et les tests les reconnaissent.
create function public.dex_exit_label(reason text, entry_key text)
returns text language sql immutable set search_path = public as $$
  select case dex_exit_label.reason
           when 'evolution' then 'déjà évolué'
           when 'fusion' then 'déjà fusionné'
           when 'destroyed' then 'détruit'
           when 'sold' then 'déjà vendu'
           else 'sorti de la collection'
         end || ' (' || dex_exit_label.entry_key || ')'
$$;
revoke execute on function public.dex_exit_label(text, text) from public, anon, authenticated;

-- Les exemplaires possédés : captures et évolutions, moins les sorties. `security_invoker` :
-- un joueur n'y lit que ses lignes, par les politiques de `catches` et `evolutions`.
create view public.owned_exemplars with (security_invoker = true) as
  select t.user_id, t.entry_key, t.species, t.via
  from (
    select c.user_id, c.source || ':' || c.external_id as entry_key, c.species, 'catch' as via
    from public.catches c
    union all
    select v.user_id, 'evo:' || v.id, v.to_species, 'evo'
    from public.evolutions v
  ) t
  where not exists (
    select 1 from public.stock_exits x
    where x.user_id = t.user_id and x.entry_key = t.entry_key
  );
revoke all on public.owned_exemplars from anon, authenticated;
grant select on public.owned_exemplars to authenticated;

create or replace function public.dex_stock(uid uuid, species integer)
returns integer language sql stable security definer set search_path = public as $$
  select count(*) :: int from public.owned_exemplars o
  where o.user_id = dex_stock.uid and o.species = dex_stock.species
$$;

-- 5. L'ouverture de la fusion --------------------------------------------------------------
-- Même modèle que `arena_opening` et `gen2_opening` : une table d'une ligne. Sans ligne, le
-- verrou retombe sur la date, fermé plutôt qu'ouvert. La date du front vit dans
-- `shared/fusion.js`.

create table public.fusion_opening (
  id boolean primary key default true check (id),
  opens_at timestamptz not null
);
alter table public.fusion_opening enable row level security;
revoke all on public.fusion_opening from anon, authenticated;
insert into public.fusion_opening (opens_at) values (timestamptz '2027-02-01 00:00:00 Europe/Paris');

create function public.dex_fusion_open()
returns boolean language sql stable security definer set search_path = public as $$
  select now() >= coalesce((select opens_at from public.fusion_opening),
                           timestamptz '2027-02-01 00:00:00 Europe/Paris')
$$;
revoke execute on function public.dex_fusion_open() from public, anon, authenticated;

-- Le nombre d'exemplaires qu'une fusion consomme, porteur compris. Recopié de
-- `shared/species.js` par `seed.sql`, comme `cost` ; la valeur posée ici ne sert qu'entre le
-- collage de la migration et celui du seed.
alter table public.species_evo add column fusion_n integer
  check (fusion_n is null or fusion_n >= 2);
update public.species_evo
  set fusion_n = case when cost is null then null when species = 129 then 14 else 4 end;

-- 6. Les fonctions qui lisent les sorties ---------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."arena_engage"("p_entry_key" "text", "p_vs_computer" boolean DEFAULT false) RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_species int;
  v_tier text;
  v_level int;
  v_exit text;
  v_duel_id bigint;
  v_foe_key text;
  v_stake text;
  v_foe record;
  v_out record;
  v_day text := to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD');
  v_seed text;
begin
  perform public.arena_assert_open();
  if v_uid is null then
    raise exception 'arene : appel non authentifié';
  end if;

  -- Sérialise les engagements d'un même joueur pour la durée de la transaction. Les crédits
  -- sont DÉDUITS des duels déjà enregistrés : deux appels simultanés liraient tous les deux le
  -- solde d'avant et dépenseraient un crédit qui n'existe qu'une fois — la classe de bug de la
  -- double dépense de bonbons déjà rencontrée dans ce projet. Le verrou ne gêne personne : il
  -- ne bloque qu'un joueur contre lui-même.
  perform pg_advisory_xact_lock(hashtextextended(v_uid :: text, 0));

  -- La propriété se lit dans `catches`, seule source de vérité sur ce qu'un joueur possède.
  -- `dex_species_of` et non une lecture directe de `catches` : un Pokémon obtenu par évolution
  -- n'a pas de ligne de capture, et l'arène l'excluait donc du jeu sans que personne l'ait
  -- décidé — les formes évoluées, souvent les plus belles bêtes, ne pouvaient pas combattre.
  -- La fonction cherche dans les deux endroits, et vérifie l'appartenance dans les deux.
  v_species := public.dex_species_of(v_uid, p_entry_key);

  if v_species is null then
    raise exception 'arene : exemplaire non possédé (%)', p_entry_key;
  end if;

  -- Sorti du stock, quelle qu'en soit la raison : évolué, fusionné, détruit ou vendu. Une seule
  -- lecture, `stock_exits`, au lieu d'un contrôle par sortie — c'est en en oubliant une qu'on
  -- pouvait engager un exemplaire revendu.
  v_exit := public.dex_exit_reason(v_uid, p_entry_key);
  if v_exit is not null then
    raise exception 'arene : exemplaire %', public.dex_exit_label(v_exit, p_entry_key);
  end if;

  -- Aucune ligne `arena_exemplars` pour un exemplaire jamais engagé : c'est le cas NORMAL, et
  -- il vaut niveau 1, non détruit. On ne crée pas la ligne ici — un engagement ne change rien
  -- à l'exemplaire tant que le duel n'est pas résolu.
  select e.level into v_level
  from public.arena_exemplars e
  where e.user_id = v_uid and e.entry_key = p_entry_key;
  v_level := coalesce(v_level, 1);

  -- Les deux camps sont couverts : un exemplaire immobilisé l'est qu'on ait posté le défi ou
  -- qu'on l'ait relevé. Seuls les duels OUVERTS immobilisent — un duel résolu a rendu son
  -- exemplaire (ou l'a détruit, et c'est `destroyed_at` qui le dit).
  if exists (
    select 1 from public.arena_duels d
    where d.status = 'open'
      and ((d.challenger_id = v_uid and d.challenger_key = p_entry_key)
        or (d.opponent_id = v_uid and d.opponent_key = p_entry_key))
  ) then
    raise exception 'arene : exemplaire déjà engagé (%)', p_entry_key;
  end if;

  -- Vérifié APRÈS la propriété : « tu n'as plus de crédit » sur un exemplaire qu'on ne possède
  -- pas serait un diagnostic faux, et enverrait le joueur attendre demain pour rien.
  if public.arena_credits(v_uid) <= 0 then
    raise exception 'arene : aucun crédit d''engagement disponible cette semaine';
  end if;

  select s.tier into v_tier from public.species_stats s where s.species = v_species;
  if v_tier is null then
    raise exception 'arene : espèce inconnue (%)', v_species;
  end if;

  if not p_vs_computer then
    -- Un défi ouvert porte sa mise en base sans la rendre lisible : la policy exclut les duels
    -- ouverts et la vue `arena_open_challenges` n'expose pas la colonne. On relève à l'aveugle.
    insert into public.arena_duels (challenger_id, challenger_key, status, stake_tier, challenger_day)
    values (v_uid, p_entry_key, 'open', v_tier, v_day)
    returning id into v_duel_id;
    return v_duel_id;
  end if;

  -- Contre l'ordinateur, RIEN n'est détruit ni créé : il ne possède rien. S'il détruisait un
  -- exemplaire, un Pokémon disparaîtrait du monde sans contrepartie ; s'il donnait un pli, il
  -- en apparaîtrait un depuis rien. Il paye des pokédollars, et c'est tout.
  --
  -- La ligne est insérée d'abord parce que son identifiant EST la graine du duel : dérivée
  -- d'une clé d'identité, elle est stable une fois écrite, donc le client peut rejouer le
  -- combat et retomber sur le même vainqueur — ce que le résumé de combat exige.
  insert into public.arena_duels (challenger_id, challenger_key, status)
  values (v_uid, p_entry_key, 'computer')
  returning id into v_duel_id;

  v_seed := 'duel:' || v_duel_id;
  v_foe_key := 'ordinateur:' || v_duel_id;

  select * into v_foe from public.arena_computer_pick(v_seed, public.arena_field_level_cap());

  select * into v_out from public.arena_resolve(
    p_entry_key, v_species, v_level, v_day,
    v_foe_key, v_foe.foe_species, v_foe.foe_level, v_day,
    v_seed);

  -- L'enjeu, et non la mise du joueur : engager un légendaire contre un terrain de peu communs
  -- ne rapporte que le peu commun, exactement comme contre un humain.
  v_stake := public.arena_covered_tier(v_tier, v_foe.foe_tier);

  update public.arena_duels set
    opponent_key = v_foe_key,
    stake_tier = v_stake,
    -- `winner_id` nul sur un duel `computer` signifie que l'ordinateur a gagné : il n'a pas de
    -- compte, on ne peut donc pas l'y écrire. Le statut lève l'ambiguïté avec un duel en cours.
    winner_id = case when v_out.winner = 'left' then v_uid end,
    challenger_power = v_out.left_power,
    opponent_power = v_out.right_power,
    challenger_species = v_species,
    opponent_species = v_foe.foe_species,
    challenger_level = v_level,
    opponent_level = v_foe.foe_level,
    challenger_form = public.arena_form_index(p_entry_key, v_day),
    opponent_form = public.arena_form_index(v_foe_key, v_day),
    probability = v_out.probability,
    roll = v_out.roll,
    resolved_at = now()
  where id = v_duel_id;

  if v_out.winner = 'left' then
    -- Des pokédollars, au cinquième du tarif humain, et rien d'autre. Ni point de classement,
    -- ni pli, ni NIVEAU : sans cette dernière exclusion on monterait un champion sans jamais
    -- rien risquer, et le niveau cesserait de mesurer ce qu'on a osé. C'est pourquoi
    -- `v_out.level_after` est délibérément ignoré ici.
    insert into public.arena_wallet (user_id, pokedollars)
    values (v_uid, public.arena_reward_dollars(v_stake) / 5)
    on conflict (user_id) do update
      set pokedollars = arena_wallet.pokedollars + excluded.pokedollars;
  end if;

  return v_duel_id;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."arena_accept"("p_duel_id" bigint, "p_entry_key" "text") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_duel record;
  v_species int;
  v_tier text;
  v_level int;
  v_exit text;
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

  -- Sorti du stock, quelle qu'en soit la raison : évolué, fusionné, détruit ou vendu. Une seule
  -- lecture, `stock_exits`, au lieu d'un contrôle par sortie — c'est en en oubliant une qu'on
  -- pouvait engager un exemplaire revendu.
  v_exit := public.dex_exit_reason(v_uid, p_entry_key);
  if v_exit is not null then
    raise exception 'arene : exemplaire %', public.dex_exit_label(v_exit, p_entry_key);
  end if;

  select e.level into v_level
  from public.arena_exemplars e
  where e.user_id = v_uid and e.entry_key = p_entry_key;
  v_level := coalesce(v_level, 1);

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
  -- `dex_species_of` et non `catches` seul : un exemplaire obtenu par évolution ou par fusion
  -- (`evo:<id>`) n'a pas de ligne de capture. Le défi qui le portait était déclaré introuvable.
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


CREATE OR REPLACE FUNCTION "public"."arena_resolve_expired"("older_than" interval DEFAULT '24:00:00'::interval) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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
    -- `dex_species_of` et non `catches` seul : un exemplaire obtenu par évolution ou par fusion
    -- n'a pas de ligne de capture, et son défi se refermait sans combat.
    v_species := public.dex_species_of(v_duel.challenger_id, v_duel.challenger_key);
    v_level := null;
    v_tier := null;
    select coalesce(e.level, 1) into v_level
    from public.arena_exemplars e
    where e.user_id = v_duel.challenger_id and e.entry_key = v_duel.challenger_key;
    v_level := coalesce(v_level, 1);
    select s.tier into v_tier from public.species_stats s where s.species = v_species;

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


CREATE OR REPLACE FUNCTION "public"."dex_evolve"("p_from_key" "text", "p_to" integer, "p_day" "text") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_from int;
  v_cost int;
  v_family int;
  v_targets int[];
  v_id bigint;
  v_exit text;
begin
  if v_uid is null then
    raise exception 'dex : appel non authentifié';
  end if;

  -- Depuis l'ouverture de la fusion, une évolution se paie en exemplaires (`dex_fuse`), plus en
  -- bonbons. Les bonbons ne sont pas effacés — ils ne sont stockés nulle part — ils cessent de
  -- servir.
  if public.dex_fusion_open() then
    raise exception 'dex : l''évolution se fait désormais par fusion';
  end if;

  -- Sérialise les évolutions d'un même joueur pour la durée de la transaction.
  perform 1 from public.state where user_id = v_uid for update;

  v_from := public.dex_species_of(v_uid, p_from_key);
  if v_from is null then
    raise exception 'dex : exemplaire inconnu (%)', p_from_key;
  end if;

  -- Sorti du stock, quelle qu'en soit la raison. Détruit à l'arène notamment : sans ce
  -- contrôle, on pouvait perdre un duel puis faire évoluer le mort, et ressortir avec un
  -- Pokémon plus fort. Vendu aussi, ce que l'ancien contrôle laissait passer.
  v_exit := public.dex_exit_reason(v_uid, p_from_key);
  if v_exit is not null then
    raise exception 'dex : exemplaire %', public.dex_exit_label(v_exit, p_from_key);
  end if;

  -- Engagé dans un défi ouvert : il est immobilisé, pas disponible. L'évoluer le ferait
  -- disparaître de sous le duel qui l'attend.
  if exists (
    select 1 from public.arena_duels d
    where d.status = 'open'
      and ((d.challenger_id = v_uid and d.challenger_key = p_from_key)
        or (d.opponent_id = v_uid and d.opponent_key = p_from_key))
  ) then
    raise exception 'dex : exemplaire engagé à l''arène (%)', p_from_key;
  end if;

  select cost, family, targets into v_cost, v_family, v_targets
  from public.species_evo where species = v_from;

  if v_cost is null or not (p_to = any(v_targets)) then
    raise exception 'dex : % n''évolue pas en %', v_from, p_to;
  end if;

  if public.dex_candies(v_uid, v_family) < v_cost then
    raise exception 'dex : bonbons insuffisants (% requis)', v_cost;
  end if;

  insert into public.evolutions (user_id, from_species, to_species, from_key, day)
  values (v_uid, v_from, p_to, p_from_key, p_day)
  returning id into v_id;

  return v_id;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."dex_sell"("p_keys" "text"[]) RETURNS TABLE("sold" integer, "total" integer, "balance" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_keys text[];
  v_key text;
  v_species int;
  v_level int;
  v_price int;
  v_total int := 0;
  v_n int := 0;
begin
  perform public.arena_assert_open();
  if v_uid is null then
    raise exception 'dex : appel non authentifié';
  end if;

  select array_agg(distinct k) into v_keys from unnest(coalesce(p_keys, '{}'::text[])) k;
  if v_keys is null then
    raise exception 'dex : aucun exemplaire à vendre';
  end if;

  -- Sérialise les ventes et les évolutions d'un même joueur pour la durée de la transaction.
  perform 1 from public.state where user_id = v_uid for update;

  foreach v_key in array v_keys loop
    v_species := public.dex_species_of(v_uid, v_key);
    if v_species is null then
      raise exception 'dex : exemplaire inconnu (%)', v_key;
    end if;

    if public.dex_exit_reason(v_uid, v_key) in ('evolution', 'fusion') then
      raise exception 'dex : cet exemplaire a servi à une évolution (%)', v_key;
    end if;

    if public.dex_exit_reason(v_uid, v_key) is not null then
      raise exception 'dex : cet exemplaire a déjà quitté ta collection (%)', v_key;
    end if;

    -- Engagé dans un défi ouvert : immobilisé, pas disponible. Le vendre le ferait disparaître
    -- de sous le duel qui l'attend.
    if exists (
      select 1 from public.arena_duels d
      where d.status = 'open'
        and ((d.challenger_id = v_uid and d.challenger_key = v_key)
          or (d.opponent_id = v_uid and d.opponent_key = v_key))
    ) then
      raise exception 'dex : cet exemplaire est engagé dans un défi ouvert (%)', v_key;
    end if;

    if public.dex_stock(v_uid, v_species) <= 1 then
      raise exception 'dex : on ne vend pas son dernier exemplaire d''une espèce (%)', v_key;
    end if;

    select coalesce(x.level, 1) into v_level
    from (select 1) z
    left join public.arena_exemplars x on x.user_id = v_uid and x.entry_key = v_key;

    v_price := public.dex_sale_price(v_species, v_level, public.dex_shiny_of(v_uid, v_key));
    if v_price is null then
      raise exception 'dex : espèce sans prix (%)', v_species;
    end if;

    insert into public.arena_exemplars (user_id, entry_key, level, sold_at, sold_price)
    values (v_uid, v_key, v_level, now(), v_price)
    on conflict (user_id, entry_key) do update
      set sold_at = now(), sold_price = v_price;

    v_total := v_total + v_price;
    v_n := v_n + 1;
  end loop;

  insert into public.arena_wallet (user_id, pokedollars)
  values (v_uid, v_total)
  on conflict (user_id) do update
    set pokedollars = arena_wallet.pokedollars + excluded.pokedollars;

  return query
    select v_n, v_total, w.pokedollars
    from public.arena_wallet w where w.user_id = v_uid;
end $$;


ALTER FUNCTION "public"."dex_sell"("p_keys" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."dex_shiny_of"("uid" "uuid", "entry_key" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_key text := entry_key;
  v_shiny boolean;
  v_from text;
  v_pas int := 0;
begin
  loop
    -- Une chaîne d'évolutions est finie par construction, mais on ne parie pas la disponibilité
    -- du serveur sur une donnée : au-delà de toute lignée plausible, on rend le défaut.
    v_pas := v_pas + 1;
    if v_pas > 32 then return false; end if;

    select c.shiny into v_shiny from public.catches c
    where c.user_id = uid and c.source || ':' || c.external_id = v_key;
    if found then return coalesce(v_shiny, false); end if;

    select v.from_key into v_from from public.evolutions v
    where v.user_id = uid and 'evo:' || v.id = v_key;
    if not found then return false; end if;

    v_key := v_from;
  end loop;
end $$;


ALTER FUNCTION "public"."dex_shiny_of"("uid" "uuid", "entry_key" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."dex_species_of"("uid" "uuid", "entry_key" "text") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce(
    (select c.species from public.catches c
      where c.user_id = dex_species_of.uid
        and c.source || ':' || c.external_id = dex_species_of.entry_key),
    (select v.to_species from public.evolutions v
      where v.user_id = dex_species_of.uid
        and 'evo:' || v.id = dex_species_of.entry_key)
  )
$$;

-- 7. La fusion -----------------------------------------------------------------------------

create function public.dex_fuse(p_keys text[], p_to integer, p_day text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_porter text;
  v_from int;
  v_n int;
  v_targets int[];
  v_key text;
  v_exit text;
  v_level int;
  v_wins int;
  v_id bigint;
begin
  if v_uid is null then
    raise exception 'dex : appel non authentifié';
  end if;

  if not public.dex_fusion_open() then
    raise exception 'dex : la fusion arrive le 1er février';
  end if;

  -- Sérialise les fusions, évolutions et ventes d'un même joueur. La clé primaire de
  -- `stock_exits` reste le dernier rempart : deux fusions qui passeraient quand même ne
  -- pourraient pas consommer le même exemplaire.
  perform 1 from public.state where user_id = v_uid for update;

  if p_keys is null or cardinality(p_keys) = 0 then
    raise exception 'dex : aucun exemplaire à fusionner';
  end if;
  if cardinality(p_keys) <> (select count(distinct k) from unnest(p_keys) k) then
    raise exception 'dex : un exemplaire compte deux fois dans la fusion';
  end if;

  -- Le premier exemplaire est le porteur : celui qui devient l'évolution, avec son shiny et ses
  -- victoires.
  v_porter := p_keys[1];
  v_from := public.dex_species_of(v_uid, v_porter);
  if v_from is null then
    raise exception 'dex : exemplaire inconnu (%)', v_porter;
  end if;

  select fusion_n, targets into v_n, v_targets
  from public.species_evo where species = v_from;

  if v_n is null or not (p_to = any(v_targets)) then
    raise exception 'dex : % n''évolue pas en %', v_from, p_to;
  end if;

  if cardinality(p_keys) <> v_n then
    raise exception 'dex : la fusion demande % exemplaires (% fournis)', v_n, cardinality(p_keys);
  end if;

  foreach v_key in array p_keys loop
    -- Dans l'espèce seulement : quatre Chenipan, pas un mélange de la famille.
    if public.dex_species_of(v_uid, v_key) is distinct from v_from then
      raise exception 'dex : exemplaire inconnu ou d''une autre espèce (%)', v_key;
    end if;

    v_exit := public.dex_exit_reason(v_uid, v_key);
    if v_exit is not null then
      raise exception 'dex : exemplaire %', public.dex_exit_label(v_exit, v_key);
    end if;

    if exists (
      select 1 from public.arena_duels d
      where d.status = 'open'
        and ((d.challenger_id = v_uid and d.challenger_key = v_key)
          or (d.opponent_id = v_uid and d.opponent_key = v_key))
    ) then
      raise exception 'dex : exemplaire engagé à l''arène (%)', v_key;
    end if;
  end loop;

  -- Le niveau est le plus haut des quatre, pas leur somme : additionner les niveaux revendrait
  -- des niveaux contre des cartes (spec, § 4). Les victoires sont celles du porteur.
  select max(coalesce(x.level, 1)) into v_level
  from unnest(p_keys) k
  left join public.arena_exemplars x on x.user_id = v_uid and x.entry_key = k;

  select x.wins into v_wins
  from public.arena_exemplars x
  where x.user_id = v_uid and x.entry_key = v_porter;
  v_wins := coalesce(v_wins, 0);

  -- Le porteur sort par le trigger de `evolutions` (motif `evolution`), les autres ici.
  insert into public.evolutions (user_id, from_species, to_species, from_key, day)
  values (v_uid, v_from, p_to, v_porter, p_day)
  returning id into v_id;

  insert into public.stock_exits (user_id, entry_key, reason, evolution_id)
  select v_uid, k, 'fusion', v_id from unnest(p_keys[2:]) k;

  if v_level > 1 or v_wins > 0 then
    insert into public.arena_exemplars (user_id, entry_key, level, wins)
    values (v_uid, 'evo:' || v_id, v_level, v_wins);
  end if;

  return v_id;
end;
$$;

revoke execute on function public.dex_fuse(text[], integer, text) from public, anon;
grant execute on function public.dex_fuse(text[], integer, text) to authenticated;

commit;

-- Accès réservé à l'équipe, et droits resserrés, suite à l'audit de sécurité du 1er décembre 2026.
-- À coller dans SQL Editor (Supabase dashboard) et exécuter UNE fois, AVANT de merger le front :
-- le front n'écrit plus `spent` ni `evolutions` dans `state`, mais l'ancien front, lui, les
-- écrit encore, et ses écritures seraient refusées en bloc après cette migration. Ordre :
--   1. ce SQL ;
--   2. Authentication > Hooks > « Before User Created » : Postgres, fonction
--      `public.hook_before_user_created` ;
--   3. Authentication > Providers > Email : désactivé (l'interface ne s'en sert pas) ;
--   4. merger le front et redéployer les fonctions `trigger-catch` et `catch-status`.
--
-- 1. Inscriptions. GitHub et l'email créaient un compte à n'importe qui : il voyait les pseudos
--    et avatars de l'équipe, le classement, les cartes de l'équipe dès le 3 décembre. Un compte ne
--    se crée plus que par le Slack de Guest Suite. GitHub se lie ensuite depuis les Réglages :
--    une liaison ajoute une identité à un compte existant, elle ne crée pas de compte. Les comptes
--    déjà créés par GitHub ne passent plus par ce contrôle et continuent de se connecter.
--
-- 2. `state` : le propriétaire réécrivait toute sa ligne. `evolutions` alimente encore le
--    classement des autres joueurs (`leaderboard_players`), et n'est plus écrite par le front
--    depuis la bascule des évolutions côté serveur (20260814000000). `spent` n'est plus lue
--    nulle part. Restent modifiables les colonnes que le front écrit : `claimed`, `seen_duels`,
--    `seen_seasons`, `version`.
--
-- 3. `anon` : aucun écran ne lit la base sans connexion. Ses droits ne servaient à rien, et seule
--    la RLS les neutralisait. Les droits par défaut, qui accordaient tout à `anon` et
--    `authenticated` sur chaque nouvel objet de `public`, sont retirés : une table créée sans
--    RLS ne serait plus ouverte à tous. Chaque migration accorde déjà explicitement ce que le
--    front utilise.
--
-- Retour arrière :
--   Authentication > Hooks : désactiver « Before User Created », puis
--   drop function public.hook_before_user_created(jsonb);
--   grant update on public.state to authenticated;
--   alter default privileges for role postgres in schema public grant all on tables to anon, authenticated;
--   alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated;
--   alter default privileges for role postgres in schema public grant all on functions to anon, authenticated;
--   (les droits d'`anon` retirés ne servaient à rien, aucun retour arrière n'est utile.)

begin;

-- `T04HSC3TM` : le workspace Slack de Guest Suite, cf. 20261013000000_connexion_slack.sql.
-- La documentation de Supabase décrit `user` comme une ligne d'`auth.users` (`user_metadata`,
-- `identities`) sans montrer de connexion OAuth : l'identifiant du workspace est cherché aux
-- deux endroits où il peut se trouver. À vérifier après activation, en créant un compte Slack
-- de test : un refus montrerait qu'il est ailleurs.
create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  u jsonb := event -> 'user';
  claim text := 'https://slack.com/team_id';
begin
  if u -> 'app_metadata' ->> 'provider' = 'slack_oidc'
    and 'T04HSC3TM' in (
      u -> 'user_metadata' -> 'custom_claims' ->> claim,
      u -> 'identities' -> 0 -> 'identity_data' -> 'custom_claims' ->> claim
    ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'PR·DEX est réservé à l''équipe Guest Suite : un premier accès passe par son Slack.'
  ));
end;
$$;

grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;

revoke update on public.state from anon, authenticated;
grant update (claimed, seen_duels, seen_seasons, version) on public.state to authenticated;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
-- `execute` d'une fonction neuve reste accordé à `public`, dont `anon` hérite : Postgres ne
-- retire pas ce droit schéma par schéma, seulement pour tous les schémas à la fois, extensions
-- comprises. Chaque fonction garde donc son `revoke execute ... from public` explicite, comme
-- toutes les migrations le font déjà. Les seules fonctions encore ouvertes ainsi sont les trois
-- fonctions de trigger (relevé sur la base locale), qu'on ne peut de toute façon pas appeler
-- directement : un trigger ne vérifie pas ce droit en se déclenchant.
revoke execute on function public.handle_new_user(), public.handle_new_identity(),
  public.handle_removed_identity() from public;

commit;

-- POUR VÉRIFIER APRÈS COUP, dans le même éditeur (aucune ligne attendue pour chacune) :
--   select table_name, privilege_type from information_schema.role_table_grants
--   where table_schema = 'public' and grantee = 'anon';
--   select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');

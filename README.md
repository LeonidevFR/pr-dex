# PR-DEX

Un pokédex personnel qui se remplit tout seul depuis les actes qu'on pose au travail.
Chaque événement d'une **source** déclarée — aujourd'hui les pull requests mergées sur
GitHub et les participations au monkey-testing — tire, de façon déterministe, un Pokémon à partir de son identifiant chez cette
source. L'ouverture se joue comme un booster, dans l'application.

Une source choisit **quel acte vaut un tirage** ; elle ne choisit pas ce que vaut un
tirage. Les paliers de rareté et les chances de chromatique sont les mêmes partout, sans
quoi ce ne serait plus un jeu commun mais plusieurs jeux qui partagent une planche.

## L'ouverture

Une **carte**, dos visible. On la retourne. C'est tout — rien ne se déclenche sans le joueur,
il n'y a ni sceau à briser ni minuteur qui court.

La carte est un objet, pas une vignette. Son carton dit la rareté : carton nu en commun,
trame pointillée verte en peu commun, carton cuivré en rare, or guilloché en légendaire —
sur un carton noir en thème sombre, ivoire en thème clair. On l'incline au pointeur et la
lumière balaie le métal. Son dos porte le logo, le numéro, la date et la provenance — la PR
qui l'a produite et son titre. Dans le rituel, le numéro reste masqué tant que la carte n'est
pas retournée. Le dos change aussi avec la rareté une fois la carte connue :
Dorure or pour un légendaire, Dorure iris pour un shiny, Holo pour un légendaire shiny. Avant
le retournement, il reste neutre — rien ne se devine avant le geste.

La fanfare du retournement suit le même barème : **rien du tout en commun**, quelques
étincelles en peu commun, une onde et une secousse en rare, tout en légendaire. Un
chromatique relève ce plancher au niveau du rare, quel que soit son palier. C'est le silence
du commun qui donne sa valeur au reste : ces plis s'ouvrent quelques centaines de fois par
an, et un plancher bruyant rendrait le plafond insignifiant.

La même carte se retrouve sur la fiche de l'espèce, à plat et en lumière du jour. C'est le
même objet — une carte qui changerait d'identité entre l'écran où on la gagne et celui où on
la retrouve ne se posséderait pas.

Rien n'est conditionné à `prefers-reduced-motion`, et c'est délibéré : plusieurs postes de
l'équipe forcent ce réglage sans que personne l'ait demandé — profil durci, préférence
cachée — et s'y fier revenait à leur servir une application sans aucune animation. La
décision remonte à `ac68ba4` et vaut pour tout le jeu.

Aucun serveur applicatif : le jeu s'appuie sur l'API GitHub et sur Supabase (Postgres +
Auth + une fonction Edge pour le bouton de sync), en base de données et fournisseur de
connexion — voir « Architecture » plus bas.

## Le décor

L'app est posée sur un velours sombre, éclairé par le dessus, avec l'or comme seul accent ;
ou, en thème clair, sur un papier crème. Le thème suit le système tant qu'on ne l'a pas
choisi avec le bouton de l'en-tête. La carte suit le thème (Onyx en sombre, ivoire en clair,
même métal par palier) ; le rituel et l'évolution restent des scènes de nuit dans les deux.
Dans la grille, un légendaire capturé porte un halo doré, un shiny un halo irisé — un seul
halo par case, l'irisé l'emporte.

La collection, le leaderboard et les statistiques sont trois vues de la même page, en onglets ; la fiche,
le rituel et l'évolution restent des scènes par-dessus. Espace ne retourne une carte que
depuis la collection.

Le vocabulaire est fixé : une PR mergée donne une **carte**, qu'on retourne ; « shiny » et
non « chromatique » ; « Pokédex » pour les espèces déjà vues, « collection » pour l'onglet.

## Le tableau des scores

L'onglet Leaderboard ouvre le seul écran où l'on regarde les autres : un classement par espèces
distinctes (puis espèces shiny, puis légendaires), et ses propres stats — cartes retournées, tirages par
palier, espèces shiny sur 151, évolutions. Sous le classement, la liste des espèces que personne
dans l'équipe n'a encore vues.

Le shiny se compte par espèce, évolutions comprises, comme l'étoile de la grille : un Chenipan
shiny qui évolue en Chrysacier fait deux espèces shiny pour une seule carte. Seul l'onglet
Statistiques donne en plus le nombre de cartes shiny tirées.

Seules les cartes **retournées** comptent, comme dans le dex : le classement ne dévoile pas
un légendaire avant que son propriétaire l'ait vu. Ni le titre ni le lien des PR ne sortent
de la base pour un autre joueur — la fonction `leaderboard_players()` (voir
`supabase/migrations/2026-09-30-leaderboard.sql`) ne renvoie que l'espèce, le chromatisme
et la date de chaque capture ouverte. Le calcul des colonnes passe par le même `useDex`
que le dex personnel : un classement ne peut pas contredire le compteur /151 d'un joueur.

## L'édition Noël

Du 3 décembre au 6 janvier, une carte gagnée sur vingt-cinq (PR ou monkey-testing) apporte en
plus de son Pokémon une **carte équipe** : un membre de l'équipe, sa photo et une description.
Chaque joueur reçoit aussi un booster de Noël daté du 25 décembre, offert à partir de ce jour
et à ouvrir quand il veut ; une popup le lui rappelle à chaque connexion tant qu'il est fermé.
Le tirage (`shared/noel.js`) suit la même règle que celui des Pokémon : le seul seed est la clé
d'exemplaire.

Ces cartes sont décoratives. Elles vivent dans `team_cards`, pas dans `catches` : ni le
Pokédex, ni le leaderboard, ni les statistiques, ni les bonbons ne les voient. Une seule
exception, le succès caché « L'atelier au complet » : il se débloque quand on a ouvert une carte
de chaque membre, saisons confondues, et compte au classement comme tout succès. On les
retrouve dans l'étagère « Équipe · Noël » de la Collection, qui n'apparaît qu'à la première
carte.

Le repo étant public, rien de l'équipe n'y entre. Les membres sont dans `team_members`, remplie
à la main (`id`, `name`, `blurb`, `photo`), et les photos dans le bucket privé `equipe` de
Supabase Storage, où `photo` donne le chemin du fichier. Les deux ne sont lisibles qu'avec une
session. Sans aucun membre en base, `catch.mjs` ne distribue aucune carte équipe.

Pour l'essayer en local : `?demo&noel`, avec une équipe inventée.

## Lancer en local

```bash
npm install
npm run dev
```

Il faut un fichier `.env.local` (jamais commité, `*.local` est dans `.gitignore`) avec :

```
VITE_SUPABASE_URL=https://<ton-projet>.supabase.co
VITE_SUPABASE_ANON_KEY=<clé anon public>
```

Ces deux valeurs sont publiques par construction (Vite les inline dans le build) — ce
qui protège les données de chaque dev, c'est RLS côté base, pas le secret de ces valeurs.

Pour l'essayer sans backend et sans connexion, ouvrir l'URL du serveur de développement
(`npm run dev`) avec `?demo`. Le site publié ignore ce paramètre :

```
http://localhost:5173/?demo
```

Ce mode charge 42 fausses PR (`src/fixtures/demo.js`, chargé dynamiquement, absent
du build de production) : toute l'interface est cliquable sans compte ni
connexion réseau.

## Tests

```bash
npm test
```

## Architecture

Deux repos, volontairement :

- un repo **public** — celui-ci — servi par GitHub Pages, qui contient la coquille de
  l'application. Un repo public est gratuit sur Pages ; un repo privé demande une offre
  payante. Le build ne contient aucune donnée de jeu et n'a besoin d'aucun secret — la
  clé `anon` Supabase est publique par nature, RLS fait le reste.
- un repo **privé**, `pr-dex-data` — il ne contient plus que le workflow planifié et les
  deux secrets privilégiés (voir plus bas), aucun code : à chaque passage, son workflow
  clone `main` de ce repo-ci et lance `scripts/catch.mjs`. Le script d'ingestion, le
  connecteur GitHub et le tirage (`shared/`) n'existent donc qu'ici, à un seul endroit —
  une règle posée dans `shared/species.js` vaut pour le front et pour le run du même
  commit. Rester privé reste utile : ces secrets n'ont aucune raison d'être visibles.

Tables Supabase (instantané du schéma dans `supabase/schema.sql`, généré depuis les migrations), RLS activé partout :

| Table | Écrite par | Contenu |
|---|---|---|
| `profiles` | auto-créée par un trigger à la première connexion OAuth | la personne, rien de spécifique à une source |
| `identities` | le trigger `on_auth_identity_created` pour GitHub et Slack, à la main pour les autres sources | comment chaque source la reconnaît : `(source, handle, config)` |
| `catches` | uniquement l'Action `catch.yml`, via `service_role` | l'historique des captures, par `user_id` et par source |
| `state` | uniquement le navigateur du joueur concerné (RLS : `auth.uid() = user_id`) | ce qu'il a réclamé, dépensé, fait évoluer |

Chaque joueur ne lit/écrit que ses propres lignes (RLS), sans repo ni jeton à gérer : se
connecter une fois suffit, le profil se crée tout seul.

`identities` existe parce que **la façon dont on se connecte n'est pas la façon dont une
source nous reconnaît**. Une même personne peut relever de plusieurs sources. La connexion
se fait en OAuth GitHub ou Slack, et chacune prouve du même geste le handle de sa source :
le login pour `github`, l'identifiant de membre pour `slack`. Seul le workspace Slack de
Guest Suite crée un compte : le hook « Before User Created » (`hook_before_user_created`,
`20261201150000_acces_reserve_equipe`) refuse toute autre inscription, GitHub et email compris.
Un nouveau joueur se connecte donc par Slack, puis lie GitHub depuis les Réglages (« Manual
linking » doit être activé dans Supabase) et garde une seule collection. Les comptes créés par
GitHub avant ce hook continuent de se connecter. La contrainte
`unique (source, handle)` empêche de réclamer le handle de quelqu'un d'autre pour recevoir
ses captures, et la table est en lecture seule pour les joueurs : personne ne peut changer
son propre handle ni ses dépôts surveillés depuis le navigateur.

Un exemplaire est identifié par sa **clé** `source:external_id` (`shared/entry.js`), et
c'est elle que `state.claimed` et `state.evolutions[].fromKey` référencent. Le préfixe n'est
pas décoratif : deux sources numérotent leurs événements indépendamment, l'identifiant « 42 »
existe partout.

`species` et `shiny` sont dérivés de cette clé au moment de la capture, mais **stockés**
dans `catches` plutôt que recalculés à la volée. Ainsi, un futur changement de l'algorithme
de tirage (`shared/draw.js`) ne réécrit jamais l'historique des captures déjà faites —
seules les nouvelles entrées suivent la nouvelle règle.

## Ajouter une source

Un connecteur (`scripts/connectors/`) déclare trois choses : sa clé `id`, la variable
d'environnement `secretEnv` qui porte son jeton de lecture, et une fonction `collect()` qui
rend les événements d'un handle depuis une date. Chaque événement porte :

| Champ | Rôle |
|---|---|
| `externalId` | identifiant stable chez la source — déduplication et seed du tirage |
| `label` | ce qui s'affiche en grand sur le pli et dans le journal |
| `ref` | référence courte, facultative (`moi/atlas#142 · a3f8c21`) |
| `url` | page de l'événement, facultative — rend la ligne du journal cliquable |
| `date` | jour de l'événement |

Le connecteur n'attribue aucune espèce : le tirage vit dans `catch.mjs`, seul endroit où il
vit, ce qui garantit que toutes les sources jouent au même jeu. Il reste à inscrire le
connecteur dans `CONNECTORS` et à ajouter son secret dans `pr-dex-data`.

Le critère auquel ce découpage se juge : **ajouter un pôle ne doit toucher ni le front, ni
le schéma, ni la logique de jeu.**

### La source `slack` : des attributions plutôt qu'une API

Certaines activités n'ont pas d'API à interroger : c'est un agent qui décide qui a participé.
Il écrit un fichier par session dans `pr-dex-data/attributions/<activité>/`, et le
connecteur `slack` (`scripts/connectors/slack.mjs`) le lit au passage suivant de `catch.yml`.
Une personne y est reconnue par son identifiant Slack.

Ajouter une activité de ce genre ne demande aucun code ici : un dossier et un agent.
Le connecteur plafonne `draws` à 10 et ignore la fenêtre de sept jours — une attribution
n'expire pas. Une participation vaut 10 tirages, mais **3 pour un dev** : quelqu'un qui a une
identité GitHub, ou des captures GitHub s'il l'a déliée. Un dev gagne déjà ses cartes avec
ses PR ; le monkey-testing est surtout la porte d'entrée de ceux qui n'en font pas. Un fichier mal formé fait finir le run en rouge, avec son chemin.

`state.version` remplace le SHA de blob git de l'ancienne version comme jeton de
concurrence optimiste (un appareil qui écrit sur une version périmée reçoit un conflit,
rejoué une fois sur l'état frais — même logique qu'avant, autre mécanisme de stockage).

## L'agent du monkey-testing

`pr-dex-data/.github/workflows/monkey-testing.yml` tourne chaque jour ouvré, ou à la main
avec le lien d'un thread. Il clone `main` d'ici et enchaîne quatre scripts de
`scripts/agents/monkey-testing/` :

1. `collect.mjs` lit #monkey-testing et prépare une entrée par session terminée (24 h sans
   message). Une session est un message posté par un **organisateur** (variable
   `MONKEY_TESTING_ORGANIZERS` de pr-dex-data, identifiants Slack séparés par des virgules),
   dont le thread a des réponses d'au moins deux autres personnes. Sans cette liste, un
   message et deux complices suffiraient à se distribuer des boosters. Un retour posté dans
   la room, par n'importe qui, rejoint la session ouverte. Une **relance** est un message
   d'organisateur qui contient le lien du lancement d'une session pas encore jugée : ses
   réponses comptent pour cette session (un booster par personne, un récap). Une fois la
   session jugée, un message qui renvoie vers elle est un nouveau test.
2. `judge.mjs` fait juger chaque entrée par Claude Code, **sans aucun outil**, selon
   `agents/monkey-testing.md`. Il tourne sur un abonnement (`CLAUDE_CODE_OAUTH_TOKEN`).
3. `apply.mjs` contrôle chaque verdict — ni l'organisateur, ni quelqu'un d'absent, ni une
   preuve qui n'est pas un message de la personne — puis écrit
   `attributions/monkey-testing/<date>-<ts>.json`. On ajoute, on ne retire jamais.
4. Après le push, `announce.mjs` poste le récap dans le thread, et le workflow lance
   `catch.yml`.

Les messages Slack sont écrits par n'importe qui, et Claude les lit : c'est pour ça qu'il n'a
aucun outil et que ses verdicts sont contrôlés. Une consigne glissée dans un message ne peut
changer que la liste des gagnants d'une session, dans les limites de ces contrôles.

Un mode « à blanc » (`dry_run`) juge sans commiter ni poster ; le résultat est dans
l'artefact du run.

## Le bouton de sync

`refresh()` (bouton ⟳ dans `TheRail`) fait deux choses : déclencher `catch.yml` tout de
suite plutôt que d'attendre le prochain passage du cron, puis relire Supabase. Le
déclenchement passe par une fonction Edge Supabase (`supabase/functions/trigger-catch`),
jamais par un appel direct du front à l'API GitHub — le front n'a que sa session
Supabase habituelle, aucun jeton GitHub capable d'écrire quoi que ce soit. Un
`workflow_dispatch` accepté ne dit pas que le run est fini : une seconde fonction Edge,
`supabase/functions/catch-status`, demande à GitHub où en est la capture lancée depuis le
clic (en attente, en cours, réussie, en échec). Un message en bas de l'écran (`SyncToast`)
suit cet état et dit qu'il est inutile de recharger la page : on le faisait en boucle, ce qui
coupait justement l'attente. À la fin, il annonce les cartes trouvées, ou disparaît s'il n'y a
rien. L'heure du clic est gardée : un rechargement reprend le suivi. Sans `catch-status`
déployée, le bouton retombe sur l'ancienne méthode, relire les cartes jusqu'à en voir une
nouvelle.

## Les passages planifiés

GitHub Actions retarde ou saute les passages planifiés d'un petit repo, parfois de plusieurs
heures. Supabase lance donc lui-même `catch.yml` (toutes les heures, de 6 h à 17 h UTC) et
`monkey-testing.yml` (chaque jour ouvré à 8 h UTC), par pg_cron et pg_net, avec un PAT rangé
dans le Vault (`github_dispatch_token`). Voir `supabase/migrations/20261016000000_declenchements_planifies.sql`.
Les crons de GitHub restent en secours : un passage en double ne refait rien.

## Les trois secrets privilégiés

- **`CATCH_TOKEN`** et **`SUPABASE_SERVICE_ROLE_KEY`** (secrets GitHub Actions), vivent
  uniquement dans le repo privé `pr-dex-data`, jamais dans le front :
  - **`CATCH_TOKEN`** : jeton de la source `github` — PAT fine-grained, lecture seule
    (`Pull requests: Read`) sur les repos à surveiller, ou *All repositories* sur
    l'organisation si aucune identité ne restreint `config.repos`. Aucun droit d'écriture
    nulle part. Chaque source ajoutée apporte son propre secret, déclaré par son connecteur
    (`secretEnv`) et posé dans `pr-dex-data`.
  - **`ATTRIBUTIONS_DIR`** (pas un secret) : chemin du dossier `attributions/` du checkout
    de `pr-dex-data`, posé par `catch.yml`. Requis dès qu'une identité `slack` existe.
  - **`SUPABASE_SERVICE_ROLE_KEY`** : contourne RLS — c'est le seul moyen d'écrire dans
    `catches` pour n'importe quel `user_id`, puisque les utilisateurs n'ont eux-mêmes
    aucune permission d'écriture sur cette table.
- **`CATCH_DISPATCH_TOKEN`** (secret de la fonction Edge Supabase, réglage
  Project Settings → Edge Functions → Secrets — pas GitHub Actions). PAT fine-grained,
  scopé au seul repo `pr-dex-data`, permission `Actions: Read and write` — c'est ce qui
  permet d'appeler `workflow_dispatch` sur `catch.yml`. Rien d'autre : pas d'accès
  contenu, pas d'accès aux autres repos.

Aucun de ces trois secrets ne doit **jamais** transiter par un chat, un log, ou le front.

Le workflow tourne toutes les heures entre 8h et 19h heure de Paris (calé sur l'été
CEST, glisse d'1h en hiver CET faute de fuseau horaire dans la syntaxe cron de GitHub
Actions), boucle sur chaque identité enregistrée et insère ses nouvelles captures — plus,
depuis peu, sur `workflow_dispatch` (déclenché par le bouton de sync). Détails
d'installation dans `pr-dex-data/README.md`.

## Base de données locale

La CLI Supabase fabrique une base Postgres jetable, sous Docker, pour éprouver les policies
RLS et les fonctions `security definer` avant de les approcher de la production.

```bash
npm run db:start    # démarre la pile locale (premier lancement : plusieurs Go d'images)
npm run db:reset    # rejoue le schéma sur une base vierge
npm run db:check    # vérifie que schema.sql est à jour avec les migrations
npm run db:dump     # régénère schema.sql depuis la base locale
npm run db:stop     # arrête la pile
```

> **Ne jamais lier ce dépôt au projet Supabase de production, ni lancer `supabase db push`.**
>
> La base en service porte plusieurs semaines de captures réelles et ignore la table de suivi
> de migrations de la CLI : un `push` y rejouerait le schéma entier par-dessus des données
> existantes. **La production se déploie comme depuis le premier jour** — on colle le SQL dans
> l'éditeur du dashboard, une fois, à la main.
>
> Ce n'est pas qu'une consigne : `scripts/check-local-db.mjs` fait échouer toutes les
> commandes `db:*` dès qu'un lien vers un projet distant apparaît.
>
> Le mode arène ajoute `supabase/seed.sql`, que `db:reset` applique automatiquement après les
> migrations. En production, la mise en service se fait donc en **deux collages** dans
> l'éditeur SQL du dashboard : la migration d'abord, `supabase/seed.sql` ensuite.

Les deux répertoires de migrations ne servent pas à la même chose, et les confondre casse la
base locale : `supabase/migrations/` contient le **schéma complet**, sous un nom que la CLI
comprend, et c'est lui que `db:reset` rejoue ; `supabase/migrations-appliquees/` garde les
bascules déjà passées à la main sur la base en service, qu'une base neuve ne doit jamais
rejouer puisqu'elle part directement du schéma complet.

## Structure du dépôt

```
supabase/schema.sql               instantané généré du schéma public (npm run db:dump), à ne pas éditer
supabase/migrations/              l'histoire complète du schéma, horodatée — elle fabrique la base de
                                  TEST locale (`supabase db reset`) et sert de référence pour ce qui
                                  reste à passer à la main sur la base en service.
                                  Déjà appliquées en production : `20260720000000_schema_initial`,
                                  `20260930000000_leaderboard`, `20261001000000_identities_lecture_seule`,
                                  `20261013000000_connexion_slack`.
                                  Restent à coller, dans cet ordre : `20260811000000_arena`,
                                  `20260814000000_evolutions`, `20260924000000_revente`,
                                  `20261014000000_leaderboard_evolutions`, puis `seed.sql`
supabase/functions/trigger-catch  fonction Edge : déclenche workflow_dispatch sur catch.yml
shared/battle.js          puissance, forme du jour, probabilité de victoire, résolution d'un duel d'arène
shared/arena-economy.js   enjeu du duel, gains, boutique, plafonds de jeu
shared/species-stats.js   total des stats de base par espèce, généré depuis PokéAPI
scripts/simulate-arena.mjs        simulation d'équilibrage de l'arène, en ligue de cinq joueurs
supabase/functions/catch-status   fonction Edge : état de la capture lancée depuis un clic sur ⟳
shared/species.js         table des 151 espèces + DEX/PARENT/POOL/familyOf/hasEvoInFamily
shared/draw.js            fnv1a + drawFrom, partagé front ↔ Action
shared/entry.js           entryKey(source, externalId) — clé d'exemplaire et seed du tirage
scripts/catch.mjs         Action : registre des sources, boucle sur les identités, tirage, insertion
scripts/connectors/       une source par fichier ; github.mjs, slack.mjs
scripts/agents/monkey-testing/  l'agent du monkey-testing : collecte, jugement, écriture, récap
agents/monkey-testing.md  le prompt du jugement, et son schéma de sortie
src/lib/                  supabaseClient.js, supabaseData.js (seul module réseau du jeu), sprites.js
src/composables/          useAuth.js (session OAuth), useDex.js (dérivation pure), useCollection.js (effets)
src/components/           TheRail, TheTray, SpeciesSheet, RitualOverlay, EvolutionOverlay,
                          SettingsPanel, ConnectScreen
src/fixtures/demo.js      42 fausses PR, chargées dynamiquement derrière ?demo
docs/                     brief de design, spec technique, maquette
```

Voir aussi `NOTES.md` pour les partis pris de conception et d'implémentation.

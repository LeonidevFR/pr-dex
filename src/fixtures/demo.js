import { fnv1a, drawFrom, drawFromPool } from '../../shared/draw.js'
import { entryKey } from '../../shared/entry.js'
import { DEX, poolOf, familyOf, CANDY_PER_CATCH } from '../../shared/species.js'
import { FORMS, formOf, parisDay, power, resolveDuel } from '../../shared/battle.js'
import { REWARD, SHOP, coveredTier, salePrice } from '../../shared/arena-economy.js'
import { evaluate } from '../lib/achievements.js'

const FAKE_PRS = [
  ['fix: race condition à l\'upload de fichiers', 'moi/atlas', 142, '2026-02-03'],
  ['feat: pagination curseur sur /events', 'moi/atlas', 145, '2026-02-11'],
  ['chore: bump vite 5 → 6', 'moi/atlas', 147, '2026-02-14'],
  ['refactor: extraire le client HTTP', 'moi/atlas', 151, '2026-02-20'],
  ['fix: fuseau horaire dans les exports CSV', 'moi/atlas', 153, '2026-02-24'],
  ['feat: mode sombre', 'moi/pergola', 12, '2026-03-01'],
  ['test: couvrir le parser de dates', 'moi/atlas', 158, '2026-03-05'],
  ['fix: memory leak sur le worker', 'moi/atlas', 161, '2026-03-09'],
  ['docs: README de contribution', 'moi/pergola', 14, '2026-03-12'],
  ['feat: recherche floue dans la sidebar', 'moi/pergola', 17, '2026-03-18'],
  ['perf: index sur user_id', 'moi/atlas', 166, '2026-03-22'],
  ['fix: crash au resize sur Safari', 'moi/pergola', 21, '2026-03-27'],
  ['feat: webhooks sortants', 'moi/atlas', 170, '2026-04-02'],
  ['chore: migrer CI vers Actions', 'moi/atlas', 172, '2026-04-06'],
  ['fix: double soumission du formulaire', 'moi/pergola', 25, '2026-04-10'],
  ['feat: raccourcis clavier', 'moi/pergola', 28, '2026-04-15'],
  ['refactor: virer le state global', 'moi/atlas', 178, '2026-04-19'],
  ['fix: encodage des accents en PDF', 'moi/atlas', 181, '2026-04-23'],
  ['feat: import CSV en masse', 'moi/atlas', 184, '2026-04-28'],
  ['style: harmoniser les espacements', 'moi/pergola', 31, '2026-05-02'],
  ['fix: retry exponentiel sur 429', 'moi/atlas', 188, '2026-05-07'],
  ['feat: aperçu avant publication', 'moi/pergola', 34, '2026-05-11'],
  ['chore: nettoyer les deps mortes', 'moi/atlas', 191, '2026-05-15'],
  ['fix: focus trap dans la modale', 'moi/pergola', 37, '2026-05-19'],
  ['feat: export vers Notion', 'moi/atlas', 195, '2026-05-24'],
  ['perf: lazy-load des sprites', 'moi/pergola', 40, '2026-05-28'],
  ['fix: régression sur le tri par date', 'moi/atlas', 199, '2026-06-02'],
  ['feat: filtres combinés', 'moi/atlas', 203, '2026-06-06'],
  ['refactor: passer les hooks en composables', 'moi/pergola', 44, '2026-06-11'],
  ['fix: 404 sur les routes profondes', 'moi/pergola', 47, '2026-06-15'],
  ['feat: undo/redo', 'moi/pergola', 51, '2026-06-20'],
  ['chore: passer en pnpm', 'moi/atlas', 208, '2026-06-24'],
  ['fix: overflow sur mobile', 'moi/pergola', 54, '2026-06-28'],
  ['feat: notifications par e-mail', 'moi/atlas', 212, '2026-07-02'],
  ['test: e2e du parcours d\'inscription', 'moi/atlas', 215, '2026-07-06'],
  ['fix: cache invalidé trop tôt', 'moi/pergola', 58, '2026-07-09'],
  ['feat: thèmes personnalisés', 'moi/pergola', 61, '2026-07-13'],
  ['fix: null check sur avatar_url', 'moi/atlas', 219, '2026-07-15'],
  ['feat: recherche par tag', 'moi/atlas', 221, '2026-07-16'],
  ['chore: mettre à jour les types', 'moi/pergola', 63, '2026-07-17'],
]

// Cinq hachages 32 bits rendus en hexadécimal — on utilise tous les bits de sortie.
// Un `% 16` sur FNV-1a ne dépendrait que des quartets bas de l'entrée et s'effondrerait
// sur une poignée de valeurs distinctes (16 sha pour 40 PR, mesuré).
const fakeSha = (i) =>
  Array.from({ length: 5 }, (_, k) => fnv1a(`seed${i}/${k}`).toString(16).padStart(8, '0')).join('')

/** Une capture GitHub telle que le connecteur la produirait, sans passer par l'API. */
const ghCatch = (sha, repo, pr, label, date, species, shiny) => ({
  source: 'github',
  external_id: sha,
  label,
  ref: `${repo}#${pr} · ${sha.slice(0, 7)}`,
  url: `https://github.com/${repo}/pull/${pr}`,
  date,
  species,
  shiny,
})

/**
 * Une seconde source, inventée pour la démo. Aucune source métier réelle n'est branchée à ce
 * jour : `crm` n'existe que dans ce fichier, jamais en base ni dans `CONNECTORS`.
 *
 * Elle est là pour rendre visible ce que le découpage par source a changé — un dex qui mêle
 * deux pôles — sur les trois endroits où ça se voit : la provenance sous chaque case du
 * tiroir, le libellé du pli, et la ligne du journal. Elle sert aussi de cas limite utile :
 * pas d'`url`, donc une ligne de journal non cliquable, ce qu'une source sans page par
 * événement produirait pour de vrai.
 */
const crmCatch = (id, client, note, date) => {
  const { species, shiny } = drawFrom(entryKey('crm', id))
  return {
    source: 'crm',
    external_id: id,
    label: `${client} · ${note}/10`,
    ref: `enquête valeur · ${date}`,
    url: null,
    date,
    species,
    shiny,
  }
}

/**
 * Une capture de monkey-testing telle que le connecteur `slack` la produit : un des dix tirages
 * d'une participation, au libellé du sujet de la session. L'espèce est imposée, choisie hors
 * de toute famille, pour ne rien changer aux bonbons ni aux évolutions de la démo.
 */
const slackCatch = (session, n, subject, date, species) => ({
  source: 'slack',
  external_id: `monkey-testing:${session}:U0DEMO:${n}`,
  label: `Monkey-testing · ${subject}`,
  ref: 'monkey-testing',
  url: `https://guestsuite.slack.com/archives/C0DEMO/p${session.replace('.', '')}`,
  date,
  species,
  shiny: false,
})

const FAKE_CRM = [
  ['104428', 'Groupe Meridiem', 9, '2026-06-12'],
  ['104517', 'Hôtels du Littoral', 10, '2026-06-19'],
  ['104603', 'Résidences Vallon', 8, '2026-06-27'],
  ['104790', 'Groupe Meridiem', 10, '2026-07-08'],
  ['104862', 'Camping Les Ormes', 9, '2026-07-14'],
]

export function demoCatches() {
  const drawn = FAKE_PRS.map(([title, repo, pr, date], i) => {
    const sha = fakeSha(i)
    const { species, shiny } = drawFrom(entryKey('github', sha))
    // Aucun chromatique ne sort naturellement des 40 tirages : on en force deux pour que
    // le cas soit visible en démo — un capturé (au tiroir et à la fiche) et un en attente
    // (au rituel).
    const forcedShiny = i === 9 || i === FAKE_PRS.length - 2
    return ghCatch(sha, repo, pr, title, date, species, shiny || forcedShiny)
  })

  // Aucune famille n'atteint le seuil de bonbons dans les 40 tirages naturels : on force une
  // troisième capture Roucool (la lignée en compte déjà deux, cf. plus haut) pour que le badge
  // « peut évoluer » de la grille soit visible dès la démo. Insérée juste avant les 3 en attente
  // pour rester capturée sans toucher ni aux 40 tirages naturels ni au nombre de plis en attente.
  drawn.splice(-3, 0, ghCatch(
    'ev0e1c10ded1c4700000000000000000000000',
    'moi/atlas', 224, 'fix: timeout sur le webhook Slack', '2026-07-18', 16, false,
  ))

  // Un troisième exemplaire Chenipan, forcé chromatique : Chenipan a déjà deux exemplaires
  // non-shiny et évolue dès la démo (cf. les 40 tirages naturels), ce qui en fait le cas de
  // démo du sélecteur d'exemplaire — un shiny pré-coché par défaut, mais un normal disponible
  // pour tester le changement de sélection avant de confirmer l'évolution.
  drawn.splice(-3, 0, ghCatch(
    'ev2ch3n1p4n000000000000000000000000000',
    'moi/atlas', 226, 'fix: timeout sur la génération du sprite', '2026-07-19', 10, true,
  ))

  // Un second Mackogneur, qui restera au niveau 1.
  //
  // Le champion de la démo — le seul exemplaire aguerri, monté au niveau 5 — est un Mackogneur,
  // et il était seul de son espèce : la liste des exemplaires d'une même espèce ne montrait donc
  // jamais deux niveaux différents, qui est pourtant le cas où le choix compte. Avec ce cadet,
  // on voit ce qu'on met en jeu : le vétéran ou le bleu.
  drawn.splice(-3, 0, ghCatch(
    'ev3m4ckogn3ur00000000000000000000000000',
    'moi/atlas', 227, 'refactor: extraction du client Supabase', '2026-07-19', 68, false,
  ))

  // Un tas de Nidoran, le cas même que la revente existe pour résoudre.
  //
  // Sur quarante tirages, aucune espèce ne s'accumule assez pour qu'on sente ce que « quinze
  // exemplaires dont on ne sait rien faire » veut dire — or c'est exactement l'encombrement que
  // la boutique doit pouvoir absorber en un geste. Neuf d'un coup, dont un chromatique et un
  // aguerri (niveau 7, cf. `levels` plus bas) : de quoi voir la présélection épargner ce qu'il
  // faut, et la dernière case se verrouiller.
  drawn.splice(-3, 0, ...Array.from({ length: 9 }, (_, n) => ghCatch(
    `ev4n1dor4n${String(n).padStart(2, '0')}0000000000000000000000000000`.slice(0, 39),
    'moi/atlas', 230 + n, `chore: bump des dépendances (${n + 1}/9)`, '2026-07-20', 29,
    n === 4,
  )))

  // Idem pour une légendaire : à 0,5 % par tirage, aucune ne sort naturellement sur 40-41
  // essais. Sulfura forcée pour que le halo légendaire de la grille soit visible en démo.
  drawn.splice(-3, 0, ghCatch(
    'ev1eg3ndary000000000000000000000000000',
    'moi/atlas', 225, 'perf: cache des agrégats du dashboard', '2026-07-19', 146, false,
  ))

  // Un Mewtwo shiny, déjà ouvert : sans légendaire shiny, la démo ne montrerait jamais le dos
  // Holo, réservé à la carte la plus rare du jeu. Inséré avant la file pour rester capturé.
  drawn.splice(-3, 0, ghCatch(
    'ev3m3wtw0sh1ny0000000000000000000000000',
    'moi/atlas', 241, 'feat: classement d’équipe', '2026-07-20', 150, true,
  ))

  // Deux cartes de monkey-testing déjà ouvertes : leur dos se voit dans la fiche de Tauros et
  // de Métamorph.
  drawn.splice(-3, 0,
    slackCatch('1783328400.000100', 1, 'Création de campagne multi-établissements', '2026-07-06', 128),
    slackCatch('1783328400.000100', 2, 'Création de campagne multi-établissements', '2026-07-06', 132),
  )

  // Quatre captures de la seconde source déjà ouvertes, insérées avant la file d'attente…
  drawn.splice(-3, 0, ...FAKE_CRM.slice(0, -1).map((c) => crmCatch(...c)))

  // …et la cinquième glissée dans les derniers, donc en attente. Sa date la place en tête de
  // file : le premier pli scellé de la démo vient de l'autre pôle, ce qui est précisément ce
  // qu'on cherche à montrer.
  //
  // Têtarte forcé : la carte juste avant elle est Ptitard, sa pré-évolution. Retourner ce
  // premier pli débloque donc « Sur la tête » : la démo montre un toast dès la première carte.
  // Ptitard passe de 3 à 6 bonbons, sous les 8 de son évolution : rien ne devient évoluable.
  drawn.splice(-1, 0, { ...crmCatch(...FAKE_CRM[FAKE_CRM.length - 1]), species: 61 })

  // Une seconde légendaire, celle-là laissée EN ATTENTE : sans elle, la démo ne permet pas
  // d'ouvrir un pli légendaire, donc pas de juger la seule fanfare qui tape vraiment fort.
  // Insérée en DERNIER, après toutes les autres : chaque `splice` en fin de tableau repousse
  // ce qui précède, et une insertion trop tôt sortait de la file d'attente sans qu'on le voie.
  // Sa date la place juste derrière le pli de la seconde source, qui garde la tête de file.
  drawn.splice(-1, 0, ghCatch(
    'ev1eg3ndary2000000000000000000000000000',
    'moi/atlas', 227, 'feat: file d’attente prioritaire sur la synchro', '2026-07-15', 144, false,
  ))

  // Une carte de monkey-testing encore scellée, la cinquième de la file : son dos se voit au
  // rituel, avant de la retourner. `loadDemoClient` laisse donc cinq plis en attente.
  //
  // Chromatique, pour que ce dernier pli débloque deux succès d'un coup (« Booster
  // chromatique » et la 5e espèce chromatique) : la démo montre deux toasts empilés.
  drawn.push({ ...slackCatch('1784538000.000200', 1, 'Export CSV des avis', '2026-07-20', 131), shiny: true })

  return drawn
}

// Avatar sans réseau : une lettre sur un disque, en SVG inline. Jamais une URL GitHub
// réelle — la démo ne doit désigner personne.
const svgAvatar = (login) =>
  'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#6f6350"/>` +
    `<text x="20" y="26" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#e7ddc7">${login[0].toUpperCase()}</text></svg>`,
  )

// Quatre joueurs fictifs à effectifs très différents, pour que le classement ait un ordre
// lisible d'un coup d'œil. Tirages déterministes (`drawFrom` sur un seed fixe), datés en
// remontant depuis aujourd'hui tous les six jours : les derniers tombent dans les 30 jours.
const FAKE_PLAYERS = [['marge', 12], ['ondine', 27], ['pierre', 41], ['sacha', 58]]

function demoPlayers() {
  const now = Date.now()
  const dateAt = (stepsBack) => new Date(now - stepsBack * 6 * 86_400_000).toISOString().slice(0, 10)
  return FAKE_PLAYERS.map(([login, count]) => {
    const catches = Array.from({ length: count }, (_, n) => {
      const id = `${login}-${n}`
      const { species, shiny } = drawFrom(entryKey('demo', id))
      return { source: 'demo', external_id: id, species, shiny, date: dateAt(count - 1 - n) }
    })
    // Aucun chromatique ni légendaire ne sort naturellement sur si peu de tirages, et une
    // lignée complète demande une évolution : on force ce qu'il faut sur le meneur pour que
    // chaque colonne soit non nulle au moins une fois. Chenipan (10) en n=7 puis deux
    // évolutions en chaîne donnent la lignée Chenipan → Chrysacier → Papilusion.
    let evolutions = []
    if (login === 'sacha') {
      catches[3].shiny = true
      catches[5].species = 150
      catches[7].species = 10
      evolutions = [
        { species: 11, from: 10, date: dateAt(2), fromKey: entryKey('demo', `${login}-7`) },
        { species: 12, from: 11, date: dateAt(1), fromKey: 'evo:0' },
      ]
    }
    if (login === 'ondine') catches[10].shiny = true
    return { login, avatar_url: svgAvatar(login), is_me: false, catches, evolutions }
  })
}

/**
 * Une équipe inventée : la démo ne doit désigner personne, ni par le nom ni par la photo. Un
 * membre sans photo montre le repli à l'initiale. Le booster du 25 reste à ouvrir, pour que la
 * popup de Noël s'affiche au chargement, et la première carte de la file porte un bonus, qui
 * se retourne juste après elle. Seulement avec `?demo&noel` : sans, la démo est celle
 * d'un joueur hors saison, sans aucune carte équipe.
 */
const svgPortrait = (name, bg) =>
  'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="${bg}"/>` +
    `<circle cx="60" cy="48" r="22" fill="#f1e3c8"/><path d="M20 120c4-28 22-40 40-40s36 12 40 40z" fill="#f1e3c8"/>` +
    `<text x="60" y="56" text-anchor="middle" font-family="serif" font-size="22" fill="${bg}">${name[0]}</text></svg>`,
  )
const FAKE_TEAM = [
  { id: 'demo-ada', name: 'Ada', blurb: 'Merge le vendredi à 17 h 58. Ne regrette rien.', photoUrl: svgPortrait('Ada', '#7a3b2e') },
  { id: 'demo-basile', name: 'Basile', blurb: 'A déjà relu une PR de 4 000 lignes en un seul « LGTM ».', photoUrl: svgPortrait('Basile', '#2e5a4a') },
  { id: 'demo-chloe', name: 'Chloé', blurb: 'Parle couramment le YAML, le SQL et le sarcasme.', photoUrl: svgPortrait('Chloé', '#3b4a7a') },
  { id: 'demo-dimitri', name: 'Dimitri', blurb: 'Son café a plus d’uptime que la prod.', photoUrl: null },
]
const FAKE_TEAM_CARDS = [
  { key: 'noel:demo:1', member: 'demo-chloe', date: '2026-12-18', label: 'fix: arrondi des notes moyennes', ref: 'moi/atlas#312', opened_at: '2026-12-18T10:00:00Z' },
  { key: 'noel:crm:104862', member: 'demo-ada', date: '2026-07-14', label: 'Camping Les Ormes — 9/10', ref: 'enquête valeur · 2026-07-14', opened_at: null },
  { key: 'noel:2026', member: 'demo-basile', date: '2026-12-25', label: 'Booster de Noël', ref: null, opened_at: null },
]

/**
 * Client en mémoire respectant l'interface commune des clients de données. Quatre plis restent
 * à ouvrir : un venu de la seconde source, un légendaire, et deux ordinaires. Le classement y
 * compte quatre joueurs fictifs plus le joueur courant.
 */
export function loadDemoClient({ noel = false } = {}) {
  const catches = demoCatches()
  let state = {
    claimed: catches.slice(0, -5).map((c) => entryKey(c.source, c.external_id)),
    spent: {},
    evolutions: [],
  }
  // Les succès du joueur de démo, en mémoire : vides au chargement, pour que l'onglet ouvre
  // le récap comme au lancement réel.
  let achievements = []
  const teamCards = noel ? FAKE_TEAM_CARDS.map((c) => ({ ...c })) : []
  return {
    readTeam: async () => ({ members: FAKE_TEAM, cards: teamCards.map((c) => ({ ...c })) }),
    openTeamCard: async (key) => {
      const card = teamCards.find((c) => c.key === key)
      if (card) card.opened_at = new Date().toISOString()
    },
    checkAccess: async () => true,
    // Une copie, jamais le tableau lui-même : `catches.value = c` avec la même référence ne
    // déclenche aucune réactivité, et un pli acheté restait invisible — la file, le compteur du
    // rail, tout gardait l'état d'avant. Un vrai client renvoie de toute façon une charge neuve
    // à chaque lecture ; la démo doit se comporter pareil, sinon elle ne prouve rien.
    readCatches: async () => catches.map((c) => ({ ...c })),
    readState: async () => ({ state: JSON.parse(JSON.stringify(state)), blobSha: 'demo' }),

    // La ligne « démo » se construit à chaque appel depuis l'état courant : ouvrir un pli ou
    // faire une évolution, puis rouvrir le panneau, doit faire bouger sa ligne — c'est ce
    // qui rend la démo utile pour juger le panneau.
    readLeaderboard: async () => {
      const opened = catches
        .filter((c) => state.claimed.includes(entryKey(c.source, c.external_id)))
        .map(({ source, external_id, species, shiny, date }) => ({ source, external_id, species, shiny, date }))
      // Comme `readAchievementCounts` : les fictifs par les règles, le joueur de démo par sa table.
      const unlocked = (p) => Object.keys(evaluate({
        catches: p.catches, claimed: p.catches.map((c) => entryKey(c.source, c.external_id)), evolutions: p.evolutions,
      }).unlocked).length
      return [
        ...demoPlayers().map((p) => ({ ...p, achievements: unlocked(p) })),
        // Le même nom que dans le classement de saison : les deux tableaux se touchent désormais
        // sur un seul écran, et deux identités pour la même personne s'y lisaient comme un bug.
        { login: 'leonard', avatar_url: svgAvatar('leonard'), is_me: true, catches: opened, evolutions: state.evolutions, achievements: achievements.length },
      ]
    },
    readAchievements: async () => JSON.parse(JSON.stringify(achievements)),
    // Même effet que `on conflict do nothing` : un code déjà là n'est pas réécrit. Renvoie,
    // comme la base, les seules lignes insérées.
    insertAchievements: async (rows) => {
      const fresh = rows.filter((r) => !achievements.some((a) => a.code === r.code))
      achievements.push(...fresh.map((r) => ({ ...r })))
      return fresh.map((r) => ({ code: r.code }))
    },
    markAnnounced: async (codes) => {
      achievements = achievements.map((a) => (codes.includes(a.code) ? { ...a, announced: true } : a))
    },
    // Les joueurs fictifs n'ont pas de table : leurs succès se déduisent de leurs captures,
    // par les mêmes règles. Le joueur de démo compte par ce qu'il a inséré, comme en base.
    readAchievementCounts: async () => {
      const counts = {}
      for (const p of demoPlayers()) {
        const claimed = p.catches.map((c) => entryKey(c.source, c.external_id))
        for (const code of Object.keys(evaluate({ catches: p.catches, claimed, evolutions: p.evolutions }).unlocked)) {
          counts[code] = (counts[code] ?? 0) + 1
        }
      }
      for (const a of achievements) counts[a.code] = (counts[a.code] ?? 0) + 1
      return Object.entries(counts).map(([code, players]) => ({ code, players }))
    },

    writeState: async (next) => { state = JSON.parse(JSON.stringify(next)); return { blobSha: 'demo' } },
    // Rien à déclencher en démo : pas de vraie Action, pas de vrai repo derrière.
    triggerCatch: async () => {},
    // Pas de vraie capture à suivre : elle est « finie » tout de suite.
    catchStatus: async () => 'success',
    ...demoArena(catches, state.claimed),
  }
}

/**
 * L'arène en mémoire, avec le VRAI moteur de combat — `resolveDuel` est le même module que
 * celui dont la parité avec le SQL est prouvée. La démo n'imite donc pas les duels, elle les
 * joue : ce qu'on voit sans compte est exactement ce qui se produirait avec.
 *
 * Ce qu'elle ne reproduit pas, et ne peut pas : la concurrence, l'atomicité et les policies —
 * tout ce qui n'existe que parce qu'il y a plusieurs joueurs et une base.
 */
export function demoArena(catches, ouvertes = []) {
  const RIVAUX = [
    { id: 'demo-bob', slug: 'bob-dev', login: 'bob-dev', species: 130, level: 6 },
    { id: 'demo-ada', slug: 'ada-lov', login: 'ada-lov', species: 59, level: 2 },
  ]
  const JOUR = '2026-08-11'
  const MOI = 'demo-moi'

  let credits = 5
  const evolutions = []
  // De quoi essayer tous les articles, légendaire inédit compris : la démo sert à voir.
  let pokedollars = 14000
  let points = 120
  let seq = 100
  const levels = new Map()
  const destroyed = new Set()
  /** Les exemplaires revendus, et à quel prix — comme `sold_at`/`sold_price` en base. */
  const sold = new Map()
  /** Les exemplaires consommés par une fusion aux côtés du porteur — `stock_exits`, motif `fusion`. */
  const fusionnes = new Set()
  const duels = new Map()
  /** Ses propres défis postés. Pluriel : on peut en poster autant qu'on a de crédits. */
  const miens = []
  const challenges = RIVAUX.map((r, i) => ({
    id: i + 1, challenger_id: r.id, slug: r.slug, login: r.login, created_at: JOUR, rival: r,
  }))

  /**
   * Les fiches des adversaires, cohérentes avec le classement affiché à côté : une fiche qui
   * dirait autre chose que le tableau d'où l'on vient de cliquer se lirait comme un bug.
   */
  const FICHES_RIVAUX = {
    'bob-dev': { user_id: 'demo-bob', slug: 'bob-dev', login: 'bob-dev', species: 112, wins: 31, losses: 4 },
    'ada-lov': { user_id: 'demo-ada', slug: 'ada-lov', login: 'ada-lov', species: 64, wins: 9, losses: 12 },
  }

  const especeDe = (key) => catches.find((c) => entryKey(c.source, c.external_id) === key)?.species

  /**
   * L'espèce ET le shiny d'un exemplaire, capture ou évolution. Un Pokémon obtenu par évolution
   * hérite du shiny de l'exemplaire consommé, de proche en proche — comme le fait `dex_shiny_of`
   * côté serveur. Le prix en dépend, donc les deux doivent lire la même chaîne.
   */
  const exemplaireDe = (key, pas = 0) => {
    if (pas > 32) return null
    const c = catches.find((x) => entryKey(x.source, x.external_id) === key)
    if (c) return { species: c.species, shiny: !!c.shiny }
    const v = evolutions.find((e) => `evo:${e.id}` === key)
    if (!v) return null
    return { species: v.to_species, shiny: exemplaireDe(v.from_key, pas + 1)?.shiny ?? false }
  }

  /** Combien d'exemplaires d'une espèce restent en main, `encours` compris comme déjà partis. */
  const stockDe = (species, encours = new Map()) => [
    ...catches.filter((c) => c.species === species).map((c) => entryKey(c.source, c.external_id)),
    ...evolutions.filter((e) => e.to_species === species).map((e) => `evo:${e.id}`),
  ].filter((k) => !evolutions.some((e) => e.from_key === k)
    && !destroyed.has(k) && !sold.has(k) && !fusionnes.has(k) && !encours.has(k)).length

  // Un champion déjà aguerri dans la main de départ : sans lui, tout est au niveau 1 et l'effet
  // du niveau sur un duel reste invisible à l'essai.
  const champion = catches.find((c) => DEX[c.species].tier === 'r') ?? catches[0]
  if (champion) levels.set(entryKey(champion.source, champion.external_id), 5)

  // Un Nidoran aguerri dans le tas : c'est lui qui montre que le prix suit le niveau, et que la
  // présélection épargne d'office ce qu'on a fait monter.
  const nidoranAguerri = catches.find((c) => c.species === 29 && c.external_id.startsWith('ev4'))
  if (nidoranAguerri) {
    levels.set(entryKey(nidoranAguerri.source, nidoranAguerri.external_id), 7)
  }

  const cote = (key, species, level) => ({
    key, species, level, form: formOf(key, JOUR),
  })

  /** Écrit le duel résolu sous la forme exacte que rend la base, pour que l'écran ne voie aucune différence. */
  function enregistrer(id, moi, lui, out, statut, adversaireId) {
    const gagne = out.winner === 'left'
    duels.set(id, {
      id,
      challenger_id: MOI,
      challenger_key: moi.key,
      opponent_id: adversaireId,
      opponent_key: lui.key,
      status: statut,
      winner_id: gagne ? MOI : adversaireId,
      stake_tier: coveredTier(DEX[moi.species].tier, DEX[lui.species].tier),
      challenger_species: moi.species,
      opponent_species: lui.species,
      challenger_level: moi.level,
      opponent_level: lui.level,
      challenger_form: FORMS.indexOf(moi.form),
      opponent_form: FORMS.indexOf(lui.form),
      challenger_power: power(moi),
      opponent_power: power(lui),
      probability: out.probability,
      roll: out.roll,
      resolved_at: JOUR,
    })
    if (gagne) {
      levels.set(moi.key, out.levelAfter)
      const enjeu = duels.get(id).stake_tier
      if (statut === 'computer') {
        pokedollars += Math.round(REWARD[enjeu].dollars / 5)
      } else {
        pokedollars += REWARD[enjeu].dollars
        points += REWARD[enjeu].points

        /**
         * Le pli de la victoire. La démonstration ne le créait pas : l'écran de duel le
         * promettait — « un pli t'attend au prochain passage » — et la file ne recevait rien,
         * si bien qu'on ne voyait jamais la moitié de ce qu'un duel rapporte.
         *
         * Tiré comme le fait l'Action, sur la même clé et dans le même ensemble : au palier de
         * l'enjeu, dans la première génération. En production il arrive au passage suivant de
         * la collecte ; ici tout de suite, faute de collecte à attendre.
         */
        const cle = entryKey('arene', String(id))
        const { species, shiny } = drawFromPool(cle, poolOf(enjeu, 1))
        catches.push({
          source: 'arene', external_id: String(id), label: 'Victoire en arène',
          ref: `duel #${id}`, url: null, date: JOUR, species, shiny,
        })
      }
    } else if (statut !== 'computer') {
      destroyed.add(moi.key)
    }
    return duels.get(id)
  }

  function jouer(key, adversaire, statut, adversaireId) {
    credits = Math.max(0, credits - 1)
    const id = ++seq
    const moi = cote(key, especeDe(key), levels.get(key) ?? 1)
    const lui = cote(`${statut}:${id}`, adversaire.species, adversaire.level)
    const out = resolveDuel({ left: moi, right: lui, seed: `demo:${id}` })
    return enregistrer(id, moi, lui, out, statut, adversaireId)
  }

  /**
   * Des duels plus anciens, pour l'historique seulement : sans eux, la démo n'aurait rien à
   * montrer tant qu'on n'a pas joué, et ni le « Voir plus » ni les filtres ne s'essaieraient.
   * Tenus hors de `readMyDuels` : ils se rejoueraient sinon comme des duels manqués à chaque
   * chargement. Résolus par la même fonction que les vrais, sur des tirages fixes.
   */
  const ARCHIVES = Array.from({ length: 26 }, (_, i) => {
    const id = 60 - i
    const rival = i % 3 === 2 ? null : RIVAUX[i % 2]
    const statut = rival ? 'resolved' : 'computer'
    const pioche = (graine) => {
      const pool = poolOf(['c', 'u', 'r'][fnv1a(`${graine}:palier`) % 3], 1)
      return pool[fnv1a(graine) % pool.length]
    }
    const jour = new Date(Date.parse(`${JOUR}T12:00:00Z`) - (i + 1) * 86_400_000 * 0.6)
      .toISOString().slice(0, 10)
    const moi = cote(`archive:moi:${id}`, pioche(`archive:moi:${id}`), 1 + (fnv1a(`niv:${id}`) % 6))
    const lui = cote(`archive:lui:${id}`, pioche(`archive:lui:${id}`), 1 + (fnv1a(`niv:lui:${id}`) % 6))
    const out = resolveDuel({ left: moi, right: lui, seed: `demo:archive:${id}` })
    const gagne = out.winner === 'left'
    return {
      id, challenger_id: MOI, challenger_key: moi.key,
      opponent_id: rival?.id ?? null, opponent_key: rival ? lui.key : null,
      status: statut, winner_id: gagne ? MOI : rival?.id ?? null,
      stake_tier: coveredTier(DEX[moi.species].tier, DEX[lui.species].tier),
      challenger_species: moi.species, opponent_species: lui.species,
      challenger_level: moi.level, opponent_level: lui.level,
      challenger_form: FORMS.indexOf(moi.form), opponent_form: FORMS.indexOf(lui.form),
      challenger_power: power(moi), opponent_power: power(lui),
      probability: out.probability, roll: out.roll, resolved_at: jour,
    }
  })

  /** Même contrat que `readDuelHistory` côté Supabase : filtres appliqués avant la page. */
  const readDuelHistory = async ({ userId, offset = 0, limit = 20, issue = 'tous', adversaire = 'tous' }) => {
    const tous = [...[...duels.values()].sort((a, b) => b.id - a.id), ...ARCHIVES].filter((d) =>
      (issue === 'tous' || (issue === 'gagnes') === (d.winner_id === userId))
      && (adversaire === 'tous' || (adversaire === 'joueur') === (d.status === 'resolved')))
    const login = (id) => RIVAUX.find((r) => r.id === id)?.login ?? null
    return {
      duels: tous.slice(offset, offset + limit).map((d) => ({ ...d, adversaire_login: login(d.opponent_id) })),
      plus: tous.length > offset + limit,
    }
  }

  /**
   * Sa propre fiche publique, recalculée depuis les duels réellement joués : une fiche figée
   * donnerait l'impression que l'écran n'a pas vu ce qui vient de se passer, alors que c'est
   * précisément ce qu'on essaie en démo.
   */
  const maFiche = async () => {
    const joues = [...duels.values()]
    return {
      user_id: MOI,
      slug: 'leonard',
      login: 'leonard',
      // Les cartes OUVERTES et les évolutions, comme la vue `arena_public_profile`. Les cartes
      // encore en file n'y sont pas : leur compter des espèces divulgâcherait les plis en
      // attente, et l'écart avec le compteur du Pokédex dirait combien d'inédits y dorment.
      species: new Set([
        ...catches.filter((c) => ouvertes.includes(entryKey(c.source, c.external_id)))
          .map((c) => c.species),
        ...evolutions.map((e) => e.to_species),
      ]).size,
      wins: joues.filter((d) => d.winner_id === MOI).length,
      losses: joues.filter((d) => d.winner_id !== MOI).length,
    }
  }

  return {
    readArena: async () => ({
      credits,
      pokedollars,
      exemplars: [...levels].map(([entry_key, level]) => ({
        entry_key, level, wins: level - 1, destroyed_at: null, sold_at: null, sold_price: null,
      })).concat([...destroyed].map((entry_key) => ({
        entry_key, level: levels.get(entry_key) ?? 1, wins: 0, destroyed_at: JOUR,
        sold_at: null, sold_price: null,
      }))).concat([...sold].map(([entry_key, sold_price]) => ({
        entry_key, level: levels.get(entry_key) ?? 1, wins: 0, destroyed_at: null,
        sold_at: JOUR, sold_price,
      }))),
    }),
    readOpenChallenges: async () => challenges.map(({ rival, ...c }) => c),
    /**
     * Les fiches publiques. Celle des autres est fixe, la sienne se recalcule — et la vue
     * `arena_public_profile` contient TOUT LE MONDE, soi compris : c'est ce qui permet à
     * l'application de reconnaître un lien vers sa propre fiche et de rediriger vers la sienne.
     */
    readPublicProfile: async (login) =>
      FICHES_RIVAUX[login] ?? (login === 'leonard' ? await maFiche() : null),
    readMyProfile: maFiche,
    readDestroyed: async () => [...destroyed].map((entry_key) => ({
      entry_key, level: levels.get(entry_key) ?? 1, wins: 0, destroyed_at: JOUR,
    })),

    /**
     * Les duels résolus, du plus frais au plus ancien. En démonstration, un défi que l'on a
     * posté reste ouvert — personne d'autre ne joue — donc cette liste ne contient que ce qu'on
     * a soi-même provoqué.
     */
    /**
     * Les évolutions, comme le serveur les tient — avec ses refus, pas seulement ses succès.
     * Une démonstration qui accepterait tout laisserait croire que la validation a disparu, et
     * c'est justement elle que cette bascule apporte.
     */
    readEvolutions: async () => evolutions.map((e) => ({ ...e })),

    /**
     * Vendre un lot, avec les mêmes refus que le serveur — et la même atomicité : un seul refus
     * annule tout. Une démonstration qui encaisserait à moitié apprendrait une règle fausse.
     */
    sell: async (keys) => {
      const uniques = [...new Set(keys ?? [])]
      if (!uniques.length) throw new Error('dex : aucun exemplaire à vendre')

      const encours = new Map()
      let total = 0
      for (const key of uniques) {
        const ex = exemplaireDe(key)
        if (!ex) throw new Error(`dex : exemplaire inconnu (${key})`)
        if (sold.has(key) || encours.has(key) || destroyed.has(key) || fusionnes.has(key)) {
          throw new Error(`dex : cet exemplaire a déjà quitté ta collection (${key})`)
        }
        if (evolutions.some((e) => e.from_key === key)) {
          throw new Error(`dex : cet exemplaire a servi à une évolution (${key})`)
        }
        if (miens.some((d) => d.challenger_key === key)) {
          throw new Error(`dex : cet exemplaire est engagé dans un défi ouvert (${key})`)
        }
        // Le stock se relit à chaque clé, en tenant compte de ce que le lot vient d'emporter :
        // vendre neuf Nidoran sur dix passe, le dixième est refusé.
        if (stockDe(ex.species, encours) <= 1) {
          throw new Error(`dex : on ne vend pas son dernier exemplaire d'une espèce (${key})`)
        }
        const prix = salePrice(ex.species, levels.get(key) ?? 1, ex.shiny)
        encours.set(key, prix)
        total += prix
      }

      for (const [key, prix] of encours) sold.set(key, prix)
      pokedollars += total
      return { sold: encours.size, total, balance: pokedollars }
    },
    evolve: async (fromKey, to, day) => {
      const source = catches.find((c) => entryKey(c.source, c.external_id) === fromKey)
        ?? evolutions.find((e) => `evo:${e.id}` === fromKey)
      const espece = source ? (source.species ?? source.to_species) : null
      if (espece == null) throw new Error(`dex : exemplaire inconnu (${fromKey})`)
      if (evolutions.some((e) => e.from_key === fromKey)) {
        throw new Error(`dex : exemplaire déjà évolué (${fromKey})`)
      }
      if (destroyed.has(fromKey)) throw new Error(`dex : exemplaire détruit (${fromKey})`)

      const cibles = DEX[espece]?.to
      const permises = cibles ? (Array.isArray(cibles) ? cibles : [cibles]) : []
      if (!permises.includes(to)) throw new Error(`dex : ${espece} n'évolue pas en ${to}`)

      const fam = familyOf(espece)
      const gagnes = catches.filter((c) => familyOf(c.species) === fam).length * CANDY_PER_CATCH
      const depenses = evolutions
        .filter((e) => familyOf(e.from_species) === fam)
        .reduce((somme, e) => somme + (DEX[e.from_species]?.cost ?? 0), 0)
      if (gagnes - depenses < DEX[espece].cost) {
        throw new Error(`dex : bonbons insuffisants (${DEX[espece].cost} requis)`)
      }

      const id = evolutions.length + 1
      evolutions.push({ id, from_species: espece, to_species: to, from_key: fromKey, day })
      return id
    },

    /** Les mêmes refus que `dex_fuse`, dans le même ordre. Le porteur est `keys[0]`. */
    fuse: async (keys, to, day) => {
      if (!keys?.length) throw new Error('dex : aucun exemplaire à fusionner')
      if (new Set(keys).size !== keys.length) throw new Error('dex : un exemplaire compte deux fois dans la fusion')
      const espece = exemplaireDe(keys[0])?.species
      if (espece == null) throw new Error(`dex : exemplaire inconnu (${keys[0]})`)
      const cibles = DEX[espece]?.to
      const permises = cibles ? (Array.isArray(cibles) ? cibles : [cibles]) : []
      if (!permises.includes(to)) throw new Error(`dex : ${espece} n'évolue pas en ${to}`)
      const n = DEX[espece].fusion
      if (keys.length !== n) throw new Error(`dex : la fusion demande ${n} exemplaires (${keys.length} fournis)`)
      for (const k of keys) {
        if (exemplaireDe(k)?.species !== espece) throw new Error(`dex : exemplaire inconnu ou d'une autre espèce (${k})`)
        if (evolutions.some((e) => e.from_key === k)) throw new Error(`dex : exemplaire déjà évolué (${k})`)
        if (fusionnes.has(k)) throw new Error(`dex : exemplaire déjà fusionné (${k})`)
        if (destroyed.has(k)) throw new Error(`dex : exemplaire détruit (${k})`)
        if (sold.has(k)) throw new Error(`dex : exemplaire déjà vendu (${k})`)
      }
      const id = evolutions.length + 1
      evolutions.push({ id, from_species: espece, to_species: to, from_key: keys[0], day })
      for (const k of keys.slice(1)) fusionnes.add(k)
      const niveau = Math.max(...keys.map((k) => levels.get(k) ?? 1))
      if (niveau > 1) levels.set(`evo:${id}`, niveau)
      return id
    },

    readExits: async () => [...fusionnes].map((entry_key) => ({ entry_key, reason: 'fusion' })),

    readMyDuels: async () => [...duels.values()]
      .sort((a, b) => b.id - a.id)
      .map((d) => ({ ...d })),

    readDuelHistory,

    /**
     * Le classement porte l'identité GitHub, comme celui d'équipe : `login` nomme, `slug`
     * adresse la fiche.
     */
    readSeasonLeaderboard: async () => [
      { user_id: 'demo-bob', slug: 'bob-dev', login: 'bob-dev', points: 275 },
      { user_id: MOI, slug: 'leonard', login: 'leonard', points: points },
      { user_id: 'demo-ada', slug: 'ada-lov', login: 'ada-lov', points: 90 },
    ].sort((a, b) => b.points - a.points)
      .map((l, i) => ({ ...l, avatar_url: svgAvatar(l.login), rank: i + 1 })),
    /**
     * Trois saisons closes plutôt qu'une : l'étagère des podiums ne se comprend qu'au pluriel.
     * Avec une seule médaille, on ne voit ni que les huit tournent, ni que le rang se lit sur
     * une pastille — et c'est précisément ce qu'on vient vérifier ici.
     *
     * Les trois rangs y sont, dans les trois couleurs de pastille, et les trois médailles
     * diffèrent : Niveau, Forme, Pli. Une quatrième saison est gagnée par quelqu'un d'autre,
     * pour que l'étagère montre aussi ce qu'on a manqué — un socle vide raconte une histoire.
     */
    readSeasons: async () => [
      { season: '2026-S2', podium: [{ user_id: 'demo-ada', rank: 1, prize: 1000 }, { user_id: 'demo-bob', rank: 2, prize: 500 }] },
      { season: '2026-S3', podium: [{ user_id: 'demo-ada', rank: 1, prize: 1000 }, { user_id: MOI, rank: 2, prize: 500 }, { user_id: 'demo-bob', rank: 3, prize: 250 }] },
      { season: '2026-S4', podium: [{ user_id: 'demo-bob', rank: 1, prize: 1000 }, { user_id: 'demo-ada', rank: 2, prize: 500 }, { user_id: MOI, rank: 3, prize: 250 }] },
      { season: '2026-S5', podium: [{ user_id: MOI, rank: 1, prize: 1000 }, { user_id: 'demo-bob', rank: 2, prize: 500 }, { user_id: 'demo-ada', rank: 3, prize: 250 }] },
    ],
    readShop: async () => SHOP.map(({ slug, gen, tier, fresh, price }) => ({ slug, gen, tier, fresh, price })),
    /**
     * En démo l'achat est immédiat : il n'y a pas d'Action pour matérialiser le pli plus tard,
     * et faire attendre un joueur qui essaie le jeu sans compte n'apprendrait rien à personne.
     */
    buy: async (slug) => {
      const art = SHOP.find((a) => a.slug === slug)
      if (!art) throw new Error(`boutique : article inconnu (${slug})`)
      if (pokedollars < art.price) throw new Error(`boutique : il manque ${art.price - pokedollars} pokédollars`)
      pokedollars -= art.price

      // Le pli est tiré avec le VRAI moteur, dans le même ensemble que celui qu'emprunterait
      // l'Action : la génération vient de l'article, « inédit garanti » retire ce qu'on possède
      // déjà. La démo montre donc ce qui se produirait, pas une approximation.
      const id = ++seq
      let ids = poolOf(art.tier, art.gen)
      if (art.fresh) {
        const deja = new Set(catches.map((c) => c.species))
        const inedits = ids.filter((i) => !deja.has(i))
        if (inedits.length) ids = inedits
      }
      const { species, shiny } = drawFromPool(entryKey('boutique', String(id)), ids)

      // Ajouté à la collection sans être réclamé : il rejoint la file d'ouverture, exactement
      // comme une PR fraîchement mergée. En production il faudrait attendre le passage de la
      // collecte ; ici l'attente n'apprendrait rien à personne.
      catches.push({
        source: 'boutique', external_id: String(id), label: 'Acheté en boutique',
        ref: null, url: null, date: parisDay(), species, shiny,
      })
      return id
    },
    readDuel: async (id) => duels.get(id) ?? null,
    readMyOpen: async () => miens.map((d) => ({
      id: d.id, challenger_key: d.key, species: especeDe(d.key),
    })),
    /**
     * Poster un défi ne le résout pas : il reste ouvert, comme en vrai, et c'est l'ordinateur
     * qui le relèvera au bout de 24 h si personne ne s'en charge. La démo le rend visible dans
     * la liste et rappelle qui l'a posé — sans jamais montrer ce qui a été engagé.
     */
    engage: async (key, vsComputer) => {
      if (!vsComputer) {
        credits = Math.max(0, credits - 1)
        const id = ++seq
        // Le défi posté ne rejoint PAS la liste publique : c'est celle des autres, et le serveur
        // refuse qu'on relève le sien. Il rejoignait `challenges` avec un adversaire nul, si
        // bien qu'au second défi posté — le premier n'étant plus « le sien » — on pouvait le
        // relever, et la démonstration plantait faute d'adversaire.
        miens.push({ id, key })
        return id
      }
      return jouer(key, { species: 20, level: 2 }, 'computer', null).id
    },
    accept: async (duelId, key) => {
      const defi = challenges.find((c) => c.id === duelId)
      if (!defi) throw new Error('arene : défi introuvable')
      // Le crédit est décompté par `jouer`, qui résout le duel — et par lui SEUL. Décompté ici
      // aussi, relever en coûtait deux : on tombait de cinq à trois pour un seul combat.
      const duel = jouer(key, defi.rival, 'resolved', defi.challenger_id)
      challenges.splice(challenges.indexOf(defi), 1)
      return duel.id
    },

  }
}

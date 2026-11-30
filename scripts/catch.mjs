import { pathToFileURL } from 'node:url'
import { drawFrom, drawFromPool } from '../shared/draw.js'
import { poolOf } from '../shared/species.js'
import { entryKey } from '../shared/entry.js'
import { noelSeasonOf, christmasGift, teamBonus, pickMember } from '../shared/noel.js'
import * as github from './connectors/github.mjs'
import * as slack from './connectors/slack.mjs'
import { slackClient } from './agents/monkey-testing/slack.mjs'
import { seasonLabel, seasonOf } from '../shared/arena-economy.js'

/**
 * Registre des sources : ajouter un pôle, c'est écrire un connecteur et l'inscrire ici.
 * Ni le schéma, ni le front, ni la logique de jeu n'ont à bouger — c'est le critère auquel
 * ce découpage se juge.
 */
export const CONNECTORS = Object.fromEntries([github, slack].map((c) => [c.id, c]))

/** Statuts d'une source qui condamnent tout le run, pas la seule identité en cours. */
const GLOBAL_FAILURES = new Set([401, 403, 429])

const sbHeaders = (key) => ({
  apikey: key,
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json',
})

/** Décalage en jours sur une date `AAAA-MM-JJ`, en UTC — le seul calendrier de ce script. */
export function shiftDays(date, days) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Fenêtre d'accueil d'une identité neuve : les sept jours qui précèdent son inscription.
 *
 * Partir du jour du run laissait un trou que personne ne voyait : une PR mergée la veille de
 * la première connexion n'était plus jamais cherchée, puisque la marge de sept jours de
 * `sinceDate` ne s'applique qu'à partir d'une capture existante. Un nouveau arrivait donc sur
 * un dex vide et n'avait rien à ouvrir.
 *
 * L'ancre est `created_at`, pas le jour du run : la fenêtre reste accrochée à l'inscription
 * même si le premier passage a lieu bien après, et elle reste bornée à sept jours quelle que
 * soit la date d'arrivée — c'est ce qui la distingue d'un `BOOTSTRAP_SINCE` fixe, qui ferait
 * rattraper tout son historique à quelqu'un inscrit six mois après la mise en service.
 */
export function bootstrapDate(identity, today) {
  return shiftDays((identity.created_at ?? today).slice(0, 10), -7)
}

/**
 * Point de départ de la recherche pour UNE identité : sa capture la plus récente sur CETTE
 * source moins sept jours de marge, ou la date de bootstrap tant qu'elle n'a aucune capture.
 *
 * Le curseur est par source, pas par personne : une source active tirerait sinon la fenêtre
 * d'une source plus lente en avant, dont les événements passeraient alors hors fenêtre sans
 * jamais être vus.
 */
export function sinceDate(catches, bootstrap) {
  if (!catches.length) return bootstrap
  const latest = catches.reduce((max, c) => (c.date > max ? c.date : max), catches[0].date)
  return shiftDays(latest, -7)
}

/**
 * Le tirage vit ici, et nulle part ailleurs : un connecteur rend des événements bruts, il
 * n'attribue aucune espèce. C'est ce qui garantit que toutes les sources jouent au même jeu.
 */
export function toRows(userId, source, events) {
  return events.map((e) => {
    const { species, shiny } = drawFrom(entryKey(source, e.externalId), e.date)
    return {
      user_id: userId,
      source,
      external_id: e.externalId,
      label: e.label,
      ref: e.ref ?? null,
      url: e.url ?? null,
      date: e.date,
      species,
      shiny,
    }
  })
}

/**
 * Un pli gagné en arène devient une capture comme une autre, de source `arene`.
 *
 * Le tirage n'a délibérément pas été porté en SQL : `catches` garde ainsi son écrivain unique
 * — cette Action — et il n'existe toujours qu'un seul endroit au monde où une espèce est
 * attribuée. La fonction de résolution en base se contente d'enregistrer qu'un pli est dû, à
 * quel palier ; c'est ici qu'il prend un visage.
 *
 * Le palier vient du duel, l'espèce et le chromatique se tirent aux cotes de tout le monde.
 */
export function packRows(packs, ownedByUser = {}) {
  return packs.map((p) => {
    const external = String(p.id)
    const source = p.duel_id ? 'arene' : 'boutique'

    // L'ensemble dans lequel on pioche, et lui seul, distingue un pli d'un autre : la
    // génération vient de l'article acheté, et « inédit garanti » retire ce que le joueur
    // possède déjà. Les cotes, elles, ne bougent jamais — c'est ce qui permet à la boutique de
    // récompenser sans avantager.
    let ids = poolOf(p.tier, p.gen ?? 1)
    if (p.fresh) {
      const deja = ownedByUser[p.user_id] ?? new Set()
      const inedits = ids.filter((id) => !deja.has(id))
      // Tout posséder au palier acheté est possible : mieux vaut un doublon qu'un pli perdu.
      if (inedits.length) ids = inedits
    }

    const { species, shiny } = drawFromPool(entryKey(source, external), ids)
    return {
      user_id: p.user_id,
      source,
      external_id: external,
      label: p.duel_id ? 'Victoire en arène' : 'Acheté en boutique',
      ref: p.duel_id ? `duel #${p.duel_id}` : null,
      url: null,
      date: String(p.created_at).slice(0, 10),
      species,
      shiny,
    }
  })
}

const MEDALS = ['🥇', '🥈', '🥉']
const formatDollars = (n) => n.toLocaleString('fr-FR').replace(/\u202f/g, ' ')

/** Le message Slack d'une saison close : son podium, puis la saison qui commence. */
export function seasonAnnouncement({ season, podium, current, url }) {
  const lignes = podium.length
    ? podium.map((p) => `${MEDALS[p.rank - 1]} *${p.login}* · ${p.points} pts · +${formatDollars(p.prize)} ₽`)
    : ['Personne n’a marqué de point cette saison.']
  return [
    `:trophy: *${seasonLabel(season)} terminée !*`,
    '',
    ...lignes,
    '',
    `La ${seasonLabel(current)} commence : les points repartent de zéro.${url ? ` <${url}|Ouvrir pr-dex>` : ''}`,
  ].join('\n')
}

/**
 * Annonce sur Slack les saisons que la clôture vient de fermer, les plus anciennes d'abord.
 * Le podium et ses primes sont relus dans `arena_season_podium`, le login et les points dans
 * `arena_leaderboard`. Des ex aequo partagent un rang : il peut y avoir plus de trois lignes.
 */
export async function announceClosedSeasons(supabaseUrl, serviceKey, n, { post, channel, url, now = new Date() }, fetchFn = fetch) {
  const get = async (path) => {
    const res = await fetchFn(`${supabaseUrl}/rest/v1/${path}`, { headers: sbHeaders(serviceKey) })
    if (!res.ok) throw new Error(`${path.split('?')[0]} a répondu ${res.status}`)
    return res.json()
  }
  const closes = (await get(`arena_seasons?select=season&order=season.desc&limit=${n}`)).reverse()
  for (const { season } of closes) {
    const marches = await get(`arena_season_podium?select=user_id,rank,prize&season=eq.${season}&order=rank`)
    const board = await get(`arena_leaderboard?select=user_id,login,points&season=eq.${season}&rank=lte.3`)
    const podium = marches.map((m) => ({ login: 'un joueur', points: 0, ...m, ...board.find((b) => b.user_id === m.user_id) }))
    await post(channel, undefined, seasonAnnouncement({ season, podium, current: seasonOf(now), url }))
  }
  return closes.length
}

/**
 * Résout les défis que personne n'a relevés depuis 24 h.
 *
 * L'arène n'a pas son propre planificateur : elle se greffe sur celui qui existe déjà. C'est
 * suffisant — un défi posté en fin de journée expire le lendemain matin, et un retard d'une
 * heure sur une péremption de vingt-quatre n'a aucune conséquence.
 */
export async function resolveExpiredDuels(supabaseUrl, serviceKey, fetchFn = fetch) {
  const res = await fetchFn(`${supabaseUrl}/rest/v1/rpc/arena_resolve_expired`, {
    method: 'POST',
    headers: sbHeaders(serviceKey),
    body: '{}',
  })
  if (!res.ok) throw new Error(`arena_resolve_expired a répondu ${res.status}`)
  return res.json()
}

/**
 * Ferme les saisons révolues : podium consigné, pokédollars versés, badges acquis.
 *
 * Comme la péremption des défis, l'arène se greffe sur le planificateur qui existe déjà plutôt
 * que d'en réclamer un. Une saison finit à minuit le dernier jour du mois et se ferme au
 * premier passage suivant — quelques heures de décalage sur deux mois de jeu ne changent rien,
 * et le classement affiché est de toute façon exact avant comme après.
 *
 * Sans cet appel, la fonction existait sans que rien ne la déclenche : aucune saison ne se
 * serait jamais fermée, et aucun badge n'aurait atterri sur une étagère.
 */
export async function closeFinishedSeasons(supabaseUrl, serviceKey, fetchFn = fetch) {
  const res = await fetchFn(`${supabaseUrl}/rest/v1/rpc/arena_close_finished_seasons`, {
    method: 'POST',
    headers: sbHeaders(serviceKey),
    body: '{}',
  })
  if (!res.ok) throw new Error(`arena_close_finished_seasons a répondu ${res.status}`)
  return res.json()
}

/** Toutes les espèces déjà possédées par un joueur — base des plis « inédit garanti ». */
export async function fetchAllCatches(supabaseUrl, serviceKey, userId, fetchFn = fetch) {
  const res = await fetchFn(
    `${supabaseUrl}/rest/v1/catches?user_id=eq.${userId}&select=species`,
    { headers: sbHeaders(serviceKey) },
  )
  if (!res.ok) throw new Error(`catches (lecture) a répondu ${res.status} pour ${userId}`)
  return res.json()
}

/** Les plis gagnés que personne n'a encore matérialisés en captures. */
export async function fetchOwedPacks(supabaseUrl, serviceKey, fetchFn = fetch) {
  const res = await fetchFn(
    `${supabaseUrl}/rest/v1/arena_packs?claimed_at=is.null&select=id,user_id,tier,gen,fresh,duel_id,created_at`,
    { headers: sbHeaders(serviceKey) },
  )
  if (!res.ok) throw new Error(`arena_packs (lecture) a répondu ${res.status}`)
  return res.json()
}

/**
 * Marqué APRÈS l'insertion, jamais avant : si le run meurt entre les deux, le pli est
 * simplement rematérialisé au passage suivant et la contrainte unique de `catches` absorbe le
 * doublon. Marquer d'abord ferait disparaître un pli gagné sans que personne ne le voie.
 */
export async function markPacksClaimed(supabaseUrl, serviceKey, ids, fetchFn = fetch) {
  if (!ids.length) return
  const res = await fetchFn(
    `${supabaseUrl}/rest/v1/arena_packs?id=in.(${ids.join(',')})`,
    {
      method: 'PATCH',
      headers: { ...sbHeaders(serviceKey), Prefer: 'return=minimal' },
      body: JSON.stringify({ claimed_at: new Date().toISOString() }),
    },
  )
  if (!res.ok) throw new Error(`arena_packs (écriture) a répondu ${res.status}`)
}

/**
 * Une ligne par (personne, source) — créée à la connexion pour GitHub, ajoutée à la main sinon.
 * `created_at` sert de repère à la fenêtre d'accueil (cf. `bootstrapDate`).
 */
export async function fetchIdentities(supabaseUrl, serviceKey, fetchFn = fetch) {
  const res = await fetchFn(`${supabaseUrl}/rest/v1/identities?select=user_id,source,handle,config,created_at`, {
    headers: sbHeaders(serviceKey),
  })
  if (!res.ok) throw new Error(`identities a répondu ${res.status}`)
  return res.json()
}

/** Vrai si la personne a déjà au moins une capture de cette source. */
export async function hasCatches(supabaseUrl, serviceKey, userId, source, fetchFn = fetch) {
  const res = await fetchFn(
    `${supabaseUrl}/rest/v1/catches?user_id=eq.${userId}&source=eq.${source}&select=external_id&limit=1`,
    { headers: sbHeaders(serviceKey) },
  )
  if (!res.ok) throw new Error(`catches (lecture) a répondu ${res.status} pour ${userId}/${source}`)
  return (await res.json()).length > 0
}

/** Taille d'une page de lecture : au plus le plafond par défaut de Supabase (`max_rows`). */
export const PAGE_SIZE = 1000

/**
 * Captures déjà connues d'une identité — base de la déduplication et de `sinceDate`.
 *
 * Lues page par page, triées par `id`, jusqu'à une page vide : Supabase tronque une réponse
 * à `max_rows` (1000 par défaut) sans le signaler. Une lecture d'un seul tenant faisait
 * passer, au-delà de 1000 captures, les autres pour inconnues : le script tentait de les
 * réinsérer, et le run tombait pour tout le monde. S'arrêter à la première page vide plutôt
 * qu'à la première page incomplète reste juste si `max_rows` est réglé plus bas.
 */
export async function fetchExistingCatches(supabaseUrl, serviceKey, userId, source, fetchFn = fetch) {
  const all = []
  for (;;) {
    const res = await fetchFn(
      `${supabaseUrl}/rest/v1/catches?user_id=eq.${userId}&source=eq.${source}`
        + `&select=external_id,url,date&order=id.asc&limit=${PAGE_SIZE}&offset=${all.length}`,
      { headers: sbHeaders(serviceKey) },
    )
    if (!res.ok) throw new Error(`catches (lecture) a répondu ${res.status} pour ${userId}/${source}`)
    const page = await res.json()
    if (!page.length) return all
    all.push(...page)
  }
}

/**
 * `on_conflict` + `resolution=ignore-duplicates` : garde-fou d'idempotence côté base, en plus
 * de la déduplication déjà faite en mémoire. Sans `on_conflict`, PostgREST ne visait que la
 * clé primaire `id` : un doublon sur (user_id, source, external_id) répondait 409 au lieu
 * d'être ignoré.
 */
export async function insertCatches(supabaseUrl, serviceKey, rows, fetchFn = fetch) {
  if (!rows.length) return
  const res = await fetchFn(`${supabaseUrl}/rest/v1/catches?on_conflict=user_id,source,external_id`, {
    method: 'POST',
    headers: { ...sbHeaders(serviceKey), Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  })
  if (!res.ok) {
    // Le corps porte le code Postgres et la contrainte en cause : sans lui, un 409 ne dit pas
    // s'il s'agit d'un doublon ou d'une clé étrangère.
    const detail = await res.text().catch(() => '')
    throw new Error(`catches (écriture) a répondu ${res.status} pour ${rows[0].user_id}${detail ? ` : ${detail}` : ''}`)
  }
}

/**
 * Les cartes équipe que donnent ces captures : une sur `TEAM_ODDS` pendant la saison de Noël, en
 * plus du Pokémon. Même clé d'exemplaire que la capture, préfixée : le tirage reste rejouable.
 */
export function teamRows(rows, members) {
  if (!members.length) return []
  return rows
    .filter((r) => teamBonus(entryKey(r.source, r.external_id), r.date))
    .map((r) => {
      const key = `noel:${entryKey(r.source, r.external_id)}`
      return { user_id: r.user_id, key, member: pickMember(key, members), date: r.date, label: r.label, ref: r.ref }
    })
}

/** Le booster du 25 décembre, un par joueur et par saison, à ouvrir quand il veut. */
export function giftRows(userIds, members, today) {
  const gift = christmasGift(today)
  if (!gift || !members.length) return []
  return userIds.map((userId) => ({
    user_id: userId,
    key: gift.key,
    member: pickMember(`${gift.key}:${userId}`, members),
    date: gift.date,
    label: 'Booster de Noël',
    ref: null,
  }))
}

/**
 * Hors saison, la table n'est pas lue : la capture ne dépend de l'easter egg que trois semaines
 * par an. Une table absente ou illisible désactive les cartes équipe sans bloquer les captures.
 */
export async function fetchTeamMembers(supabaseUrl, serviceKey, fetchFn = fetch) {
  const res = await fetchFn(`${supabaseUrl}/rest/v1/team_members?select=id`, { headers: sbHeaders(serviceKey) })
  if (!res.ok) {
    console.warn(`team_members a répondu ${res.status} : pas de carte équipe à ce passage.`)
    return []
  }
  return res.json()
}

/** Même idempotence que `insertCatches`, sur la contrainte unique (user_id, key). */
export async function insertTeamCards(supabaseUrl, serviceKey, rows, fetchFn = fetch) {
  if (!rows.length) return
  const res = await fetchFn(`${supabaseUrl}/rest/v1/team_cards?on_conflict=user_id,key`, {
    method: 'POST',
    headers: { ...sbHeaders(serviceKey), Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  })
  if (!res.ok) throw new Error(`team_cards (écriture) a répondu ${res.status}`)
}

/**
 * Secrets des seules sources réellement présentes en base, vérifiés avant la première
 * requête : un secret manquant doit arrêter le run tout de suite, pas après quelques
 * insertions. Une source déclarée sans connecteur n'arrête rien — le run continue sur les
 * autres, sinon un pôle en cours d'installation gèlerait la capture de tout le monde.
 */
export function planSources(identities) {
  const sources = [...new Set(identities.map((i) => i.source))]
  const unknown = sources.filter((s) => !CONNECTORS[s])
  const missing = [...new Set(
    sources.filter((s) => CONNECTORS[s]).map((s) => CONNECTORS[s].secretEnv).filter((env) => !process.env[env]),
  )]
  return { unknown, missing }
}

export async function main() {
  const supabaseUrl = process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const today = new Date().toISOString().slice(0, 10)
  // Échappatoire manuelle, et rien de plus : sans elle, chaque identité neuve part de sa
  // propre fenêtre d'accueil plutôt que d'une date globale figée.
  const forcedBootstrap = process.env.BOOTSTRAP_SINCE || null

  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis.')
  }

  const identities = await fetchIdentities(supabaseUrl, serviceKey)
  const { unknown, missing } = planSources(identities)
  if (missing.length) throw new Error(`Secret(s) de source manquant(s) : ${missing.join(', ')}.`)
  if (unknown.length) console.warn(`Source(s) sans connecteur, ignorée(s) : ${unknown.join(', ')}.`)

  const members = noelSeasonOf(today) === null ? [] : await fetchTeamMembers(supabaseUrl, serviceKey)
  const teamCards = []

  let total = 0
  const failed = []
  // Les sources par lesquelles chaque personne est connue : une source peut en tenir compte
  // (le monkey-testing donne moins de cartes à un dev, qui en gagne déjà avec ses PR).
  const sourcesByUser = new Map()
  for (const i of identities) {
    if (!sourcesByUser.has(i.user_id)) sourcesByUser.set(i.user_id, new Set())
    sourcesByUser.get(i.user_id).add(i.source)
  }

  for (const identity of identities) {
    const connector = CONNECTORS[identity.source]
    if (!connector) continue

    const existing = await fetchExistingCatches(supabaseUrl, serviceKey, identity.user_id, identity.source)
    // Délier GitHub ne fait pas d'un dev quelqu'un d'autre : ses captures GitHub le désignent
    // encore. Sans ça, délier puis relier GitHub suffisait à toucher les cartes refusées.
    const sources = new Set(sourcesByUser.get(identity.user_id))
    if (identity.source !== 'github' && !sources.has('github')
      && await hasCatches(supabaseUrl, serviceKey, identity.user_id, 'github')) sources.add('github')
    let events
    try {
      events = await connector.collect({
        handle: identity.handle,
        config: identity.config,
        since: sinceDate(existing, forcedBootstrap ?? bootstrapDate(identity, today)),
        secret: process.env[connector.secretEnv],
        existing,
        sources,
      })
    } catch (e) {
      // Jeton refusé ou quota épuisé : toutes les identités suivantes échoueraient pareil.
      if (GLOBAL_FAILURES.has(e.status)) throw e
      // Le reste ne concerne que ce handle (compte renommé ou supprimé, par exemple) et se
      // reproduirait à chaque run : sans cette isolation, tous ceux qui suivent dans la liste
      // ne recevraient plus aucune capture.
      failed.push(`${identity.source}/${identity.handle} : ${e.message}`)
      console.error(`${identity.source}/${identity.handle} : échec, identité ignorée (${e.message}).`)
      continue
    }

    const rows = toRows(identity.user_id, identity.source, events)
    if (rows.length) {
      try {
        await insertCatches(supabaseUrl, serviceKey, rows)
      } catch (e) {
        // Même isolation que pour la collecte : une écriture refusée pour une personne ne doit
        // pas priver de leurs captures tous ceux qui la suivent dans la liste.
        failed.push(`${identity.source}/${identity.handle} : ${e.message}`)
        console.error(`${identity.source}/${identity.handle} : écriture refusée, identité ignorée (${e.message}).`)
        continue
      }
      total += rows.length
      teamCards.push(...teamRows(rows, members))
    }
    console.log(`${identity.source}/${identity.handle} : ${rows.length} nouvelle(s) capture(s).`)
  }

  // La péremption AVANT la matérialisation : un défi qui expire à ce passage-ci peut produire
  // un pli, et on préfère le donner tout de suite plutôt qu'au passage suivant.
  const expires = await resolveExpiredDuels(supabaseUrl, serviceKey)
  if (expires) console.log(`arène : ${expires} défi(s) périmé(s) résolu(s) contre l'ordinateur.`)

  // La clôture avant la matérialisation elle aussi : le podium verse des pokédollars, autant
  // qu'ils soient en caisse quand le joueur revient voir.
  const closes = await closeFinishedSeasons(supabaseUrl, serviceKey)
  if (closes) console.log(`arène : ${closes} saison(s) close(s), podium consigné.`)
  // L'annonce ne doit jamais faire échouer la collecte : le podium est déjà consigné.
  if (closes && process.env.SLACK_BOT_TOKEN && process.env.PRDEX_SLACK_CHANNEL_ID) {
    try {
      await announceClosedSeasons(supabaseUrl, serviceKey, closes, {
        post: slackClient(process.env.SLACK_BOT_TOKEN).post,
        channel: process.env.PRDEX_SLACK_CHANNEL_ID,
        url: process.env.PRDEX_URL,
      })
    } catch (e) {
      console.error(`arène : annonce Slack de la clôture impossible (${e.message}).`)
    }
  }

  // Les plis d'arène après les captures de travail, et dans le même run : l'arène n'a pas
  // besoin de son propre déclencheur, elle profite de celui qui existe déjà — y compris du
  // bouton de synchronisation, qui devient donc aussi le bouton « montre-moi ce que j'ai
  // gagné ».
  const packs = await fetchOwedPacks(supabaseUrl, serviceKey)
  if (packs.length) {
    // Ce que chaque joueur possède déjà, pour les plis « inédit garanti ». Lu une fois par
    // joueur concerné plutôt qu'une fois par pli.
    const owned = {}
    for (const uid of [...new Set(packs.filter((p) => p.fresh).map((p) => p.user_id))]) {
      const rows = await fetchAllCatches(supabaseUrl, serviceKey, uid)
      owned[uid] = new Set(rows.map((c) => c.species))
    }
    await insertCatches(supabaseUrl, serviceKey, packRows(packs, owned))
    await markPacksClaimed(supabaseUrl, serviceKey, packs.map((p) => p.id))
    total += packs.length
    console.log(`arène : ${packs.length} pli(s) gagné(s) matérialisé(s).`)
  }

  console.log(`${total} nouvelle(s) capture(s) au total sur ${identities.length} identité(s).`)

  // Après les captures : une carte équipe en échec ne doit priver personne de ses Pokémon.
  teamCards.push(...giftRows([...sourcesByUser.keys()], members, today))
  try {
    await insertTeamCards(supabaseUrl, serviceKey, teamCards)
    if (teamCards.length) console.log(`${teamCards.length} carte(s) équipe proposée(s).`)
  } catch (e) {
    failed.push(e.message)
  }
  // Les autres ont été servies, mais le run doit finir rouge : un échec silencieux priverait
  // quelqu'un de ses captures sans que personne ne le sache.
  if (failed.length) throw new Error(`Identité(s) en échec — ${failed.join(' ; ')}`)
  return total
}

// `pathToFileURL` plutôt qu'un `file://` concaténé : `import.meta.url` est encodé, donc un
// chemin avec une espace ou un accent ne correspondait pas et le script sortait sans rien faire.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1) })
}

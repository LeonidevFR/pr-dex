import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  sinceDate, bootstrapDate, toRows, teamRows, giftRows, planSources, packRows, main, CONNECTORS,
  seasonAnnouncement, announceClosedSeasons,
} from './catch.mjs'
import { teamBonus } from '../shared/noel.js'
import { drawFrom, drawInTier } from '../shared/draw.js'
import { entryKey } from '../shared/entry.js'
import { DEX, poolOf } from '../shared/species.js'

const searchPage = (items, more = false) => ({
  ok: true, status: 200,
  json: async () => ({ total_count: items.length, items }),
  headers: new Headers(more ? { link: '<https://x?page=2>; rel="next"' } : {}),
})
const prDetail = (sha, mergedAt) => ({
  ok: true, status: 200,
  json: async () => ({ merge_commit_sha: sha, merged_at: mergedAt }),
  headers: new Headers(),
})

const item = (repo, number, title) => ({
  number, title,
  repository_url: `https://api.github.com/repos/${repo}`,
  pull_request: { merged_at: '2026-02-03T10:00:00Z' },
})

const identity = (userId, extra = {}) => ({
  user_id: userId,
  source: 'github',
  handle: 'moi',
  config: { repos: ['moi/atlas'] },
  created_at: '2026-01-08T09:00:00Z',
  ...extra,
})

describe('sinceDate', () => {
  it('recule de sept jours par rapport à la capture la plus récente', () => {
    expect(sinceDate([{ date: '2026-02-10' }, { date: '2026-03-01' }], '2026-01-01')).toBe('2026-02-22')
  })

  it('retombe sur la date de départ quand il n’y a aucune capture', () => {
    expect(sinceDate([], '2026-01-01')).toBe('2026-01-01')
  })

  it('franchit correctement un début de mois', () => {
    expect(sinceDate([{ date: '2026-03-03' }], '2026-01-01')).toBe('2026-02-24')
  })

  it('franchit correctement un début d’année', () => {
    expect(sinceDate([{ date: '2026-01-03' }], '2025-01-01')).toBe('2025-12-27')
  })
})

describe('bootstrapDate', () => {
  it('ouvre la fenêtre sept jours avant l’inscription, pour que la PR mergée juste avant compte', () => {
    expect(bootstrapDate({ created_at: '2026-03-10T09:00:00Z' }, '2026-06-01')).toBe('2026-03-03')
  })

  it('reste accrochée à l’inscription même si le premier run a lieu bien plus tard', () => {
    expect(bootstrapDate({ created_at: '2026-01-03T23:59:00Z' }, '2026-12-31')).toBe('2025-12-27')
  })

  it('retombe sur le jour du run quand l’identité n’a pas de date d’inscription', () => {
    expect(bootstrapDate({}, '2026-03-10')).toBe('2026-03-03')
  })
})

describe('toRows', () => {
  const event = { externalId: 'sha-a', label: 'fix: bug', ref: 'moi/atlas#1 · sha-a', url: 'https://x/1', date: '2026-02-03' }

  it('attribue l’espèce que le front dériverait de la même clé d’exemplaire', () => {
    const [row] = toRows('u1', 'github', [event])
    expect({ species: row.species, shiny: row.shiny }).toEqual(drawFrom(entryKey('github', 'sha-a')))
  })

  it('donne deux tirages différents au même identifiant venu de deux sources', () => {
    const [gh] = toRows('u1', 'github', [event])
    const [crm] = toRows('u1', 'crm', [event])
    expect([gh.species, gh.shiny]).not.toEqual([crm.species, crm.shiny])
  })

  // La date de la carte décide, pas l'heure du run : une PR de la veille reste dans la Gen 1.
  it('ne tire la Gen 2 qu’à partir des cartes datées du 1er février 2027', () => {
    const gen = (date) => toRows('u1', 'github', Array.from({ length: 2000 }, (_, i) => ({ externalId: `sha-${i}`, label: 'x', date })))
      .map((r) => DEX[r.species].gen)
    expect(gen('2027-01-31')).not.toContain(2)
    expect(gen('2027-02-01')).toContain(2)
  })

  it('accepte un événement sans ref ni url', () => {
    const [row] = toRows('u1', 'crm', [{ externalId: '42', label: 'note 10/10', date: '2026-02-03' }])
    expect(row).toMatchObject({ source: 'crm', external_id: '42', ref: null, url: null })
  })
})

describe('planSources', () => {
  beforeEach(() => { process.env.CATCH_TOKEN = 't' })
  afterEach(() => { delete process.env.CATCH_TOKEN })

  it('ne réclame que les secrets des sources réellement présentes', () => {
    expect(planSources([identity('u1')])).toEqual({ unknown: [], missing: [] })
  })

  it('signale un secret manquant pour une source présente', () => {
    delete process.env.CATCH_TOKEN
    expect(planSources([identity('u1')]).missing).toEqual(['CATCH_TOKEN'])
  })

  it('ne réclame aucun secret quand aucune identité n’existe', () => {
    delete process.env.CATCH_TOKEN
    expect(planSources([])).toEqual({ unknown: [], missing: [] })
  })

  it('repère une source déclarée sans connecteur sans la confondre avec un secret manquant', () => {
    expect(planSources([identity('u1', { source: 'hubspot' })])).toEqual({ unknown: ['hubspot'], missing: [] })
  })

  it('réclame le dossier d’attributions dès qu’une identité slack existe', () => {
    delete process.env.ATTRIBUTIONS_DIR
    expect(planSources([identity('u1', { source: 'slack', handle: 'U0ALICE' })]))
      .toEqual({ unknown: [], missing: ['ATTRIBUTIONS_DIR'] })
  })
})

describe('main', () => {
  const SB = 'https://x.supabase.co'

  /**
   * Un seul mock `fetch` pour deux APIs distinctes (GitHub + PostgREST) : on dispatche sur
   * l'URL. `github` fournit les réponses GitHub dans l'ordre d'appel, communes à toutes les
   * identités traitées par ce run — suffisant tant qu'une seule identité par test a du nouveau.
   */
  function makeFetch({ identities, catchesByUser = {}, github = [], packs = [], maxRows = Infinity, rejectInsert = {}, members = [] } = {}) {
    const githubQueue = [...github]
    const inserted = []
    const claimed = []
    const expired = []
    const closed = []
    const team = []
    const fn = vi.fn(async (url, init = {}) => {
      if (url.includes('/rest/v1/team_members')) {
        return { ok: true, status: 200, json: async () => members, headers: new Headers() }
      }
      if (url.includes('/rest/v1/team_cards')) {
        team.push(...JSON.parse(init.body))
        return { ok: true, status: 201, json: async () => [], headers: new Headers() }
      }
      if (url.includes('/rest/v1/identities')) {
        return { ok: true, status: 200, json: async () => identities, headers: new Headers() }
      }
      if (url.includes('/rest/v1/rpc/arena_resolve_expired')) {
        expired.push(url)
        return { ok: true, status: 200, json: async () => 0, headers: new Headers() }
      }
      if (url.includes('/rest/v1/rpc/arena_close_finished_seasons')) {
        closed.push(url)
        return { ok: true, status: 200, json: async () => 0, headers: new Headers() }
      }
      if (url.includes('/rest/v1/arena_packs') && (!init.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => packs, headers: new Headers() }
      }
      if (url.includes('/rest/v1/arena_packs') && init.method === 'PATCH') {
        claimed.push(url)
        return { ok: true, status: 204, json: async () => [], headers: new Headers() }
      }
      if (url.includes('/rest/v1/catches') && (!init.method || init.method === 'GET')) {
        const params = new URL(url).searchParams
        const userId = params.get('user_id').replace('eq.', '')
        const source = params.get('source').replace('eq.', '')
        // Comme PostgREST : `offset`/`limit` respectés, et réponse tronquée à `max_rows`.
        const offset = Number(params.get('offset') ?? 0)
        const limit = Math.min(Number(params.get('limit') ?? Infinity), maxRows)
        const rows = (catchesByUser[userId] ?? []).filter((c) => c.source === source)
        return {
          ok: true, status: 200, headers: new Headers(),
          json: async () => rows.slice(offset, offset + limit),
        }
      }
      if (url.includes('/rest/v1/catches') && init.method === 'POST') {
        const body = JSON.parse(init.body)
        const status = rejectInsert[body[0].user_id]
        if (status) {
          return { ok: false, status, headers: new Headers(), text: async () => '{"code":"23505"}' }
        }
        fn.insertUrls.push(url)
        inserted.push(body)
        return { ok: true, status: 201, json: async () => [], headers: new Headers() }
      }
      const next = githubQueue.shift()
      if (!next) throw new Error(`fetch non mocké : ${url}`)
      return next
    })
    fn.inserted = inserted
    fn.closed = closed
    fn.claimed = claimed
    fn.expired = expired
    fn.insertUrls = []
    fn.team = team
    return fn
  }

  beforeEach(() => {
    process.env.SUPABASE_URL = SB
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
    process.env.CATCH_TOKEN = 't'
    process.env.BOOTSTRAP_SINCE = '2026-01-01'
    vi.unstubAllGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.SUPABASE_URL
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    delete process.env.CATCH_TOKEN
    delete process.env.BOOTSTRAP_SINCE
  })

  it('insère les nouvelles captures scopées au bon user_id et à la bonne source', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      github: [searchPage([item('moi/atlas', 1, 'a')]), prDetail('sha-a', '2026-01-02T10:00:00Z')],
    })
    vi.stubGlobal('fetch', fetchMock)

    const total = await main()

    expect(total).toBe(1)
    expect(fetchMock.inserted).toHaveLength(1)
    expect(fetchMock.inserted[0]).toEqual([{
      user_id: 'u1',
      source: 'github',
      external_id: 'sha-a',
      label: 'a',
      ref: 'moi/atlas#1 · sha-a',
      url: 'https://github.com/moi/atlas/pull/1',
      date: '2026-01-02',
      species: expect.any(Number),
      shiny: expect.any(Boolean),
    }])
  })

  it('traite chaque identité indépendamment, avec son propre historique et son propre handle', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1'), identity('u2', { handle: 'toi' })],
      catchesByUser: {
        u1: [{ source: 'github', external_id: 'old', url: 'https://github.com/moi/atlas/pull/0', date: '2026-01-05' }],
      },
      github: [
        searchPage([]), // recherche pour u1 : rien de nouveau
        searchPage([item('moi/atlas', 9, 'nouvelle')]), prDetail('sha-9', '2026-01-06T10:00:00Z'), // pour u2
      ],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    expect(fetchMock.inserted).toHaveLength(1)
    expect(fetchMock.inserted[0][0].user_id).toBe('u2')
  })

  /**
   * Le curseur est par source : l'historique d'une autre source, même plus récent, ne doit
   * pas décaler la fenêtre de celle-ci. Sans cette isolation, la recherche GitHub partirait
   * de mars au lieu de janvier et manquerait les PR intermédiaires.
   */
  it('calcule la fenêtre de recherche sur la seule source traitée', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      catchesByUser: {
        u1: [
          { source: 'github', external_id: 'g', url: 'https://github.com/moi/atlas/pull/0', date: '2026-01-20' },
          { source: 'crm', external_id: '42', url: null, date: '2026-03-30' },
        ],
      },
      github: [searchPage([])],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    const search = fetchMock.mock.calls.find(([url]) => url.includes('search/issues'))
    expect(search[0]).toContain('merged%3A%3E%3D2026-01-13')
  })

  it('config vide sur une identité replie sur DEFAULT_ORG (Guest-Suite), pas sur tous les repos', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1', { config: {} })],
      github: [searchPage([item('Guest-Suite/atlas', 1, 'a')]), prDetail('sha-a', '2026-01-02T10:00:00Z')],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    expect(fetchMock.inserted[0][0].url).toBe('https://github.com/Guest-Suite/atlas/pull/1')
  })

  it('config vide écarte un dépôt personnel hors Guest-Suite', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1', { config: {} })],
      github: [searchPage([item('moi/pr-dex', 1, 'a')])],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    expect(fetchMock.inserted).toHaveLength(0)
  })

  it("n'insère rien pour une identité sans nouvelle capture", async () => {
    const fetchMock = makeFetch({ identities: [identity('u1')], github: [searchPage([])] })
    vi.stubGlobal('fetch', fetchMock)

    const total = await main()

    expect(total).toBe(0)
    expect(fetchMock.inserted).toHaveLength(0)
  })

  it('ignore une source sans connecteur et traite quand même les autres', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1', { source: 'hubspot', handle: 'moi@guestapp.me' }), identity('u2')],
      github: [searchPage([item('moi/atlas', 1, 'a')]), prDetail('sha-a', '2026-01-02T10:00:00Z')],
    })
    vi.stubGlobal('fetch', fetchMock)

    const total = await main()

    expect(total).toBe(1)
    expect(fetchMock.inserted[0][0].user_id).toBe('u2')
  })

  it('échoue avec un message clair si des variables d’environnement sont manquantes', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    await expect(main()).rejects.toThrow(/SUPABASE_SERVICE_ROLE_KEY/)
  })

  it('échoue avant toute insertion si le secret d’une source présente manque', async () => {
    delete process.env.CATCH_TOKEN
    const fetchMock = makeFetch({ identities: [identity('u1')] })
    vi.stubGlobal('fetch', fetchMock)

    await expect(main()).rejects.toThrow(/CATCH_TOKEN/)
    expect(fetchMock.inserted).toHaveLength(0)
  })

  it('sans BOOTSTRAP_SINCE, un nouveau part des sept jours précédant son inscription', async () => {
    process.env.BOOTSTRAP_SINCE = ''
    const fetchMock = makeFetch({
      identities: [identity('u1', { created_at: '2026-03-10T09:00:00Z' })],
      github: [searchPage([item('moi/atlas', 1, 'a')]), prDetail('sha-a', '2026-03-05T10:00:00Z')],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    const search = fetchMock.mock.calls.find(([url]) => url.includes('search/issues'))
    expect(search[0]).toContain('merged%3A%3E%3D2026-03-03')
    expect(fetchMock.inserted[0][0].date).toBe('2026-03-05')
  })

  /**
   * La fenêtre d'accueil est propre à chaque identité : deux personnes inscrites à des jours
   * différents ne doivent pas partager un point de départ, sinon on retombe sur la date globale
   * que ce réglage remplace.
   */
  it('donne à chaque identité neuve sa propre fenêtre d’accueil', async () => {
    process.env.BOOTSTRAP_SINCE = ''
    const fetchMock = makeFetch({
      identities: [
        identity('u1', { created_at: '2026-03-10T09:00:00Z' }),
        identity('u2', { handle: 'toi', created_at: '2026-05-20T09:00:00Z' }),
      ],
      github: [searchPage([]), searchPage([])],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    const searches = fetchMock.mock.calls.filter(([url]) => url.includes('search/issues')).map(([url]) => url)
    expect(searches[0]).toContain('merged%3A%3E%3D2026-03-03')
    expect(searches[1]).toContain('merged%3A%3E%3D2026-05-13')
  })

  it('BOOTSTRAP_SINCE défini reste prioritaire, comme rattrapage manuel', async () => {
    process.env.BOOTSTRAP_SINCE = '2025-11-01'
    const fetchMock = makeFetch({
      identities: [identity('u1', { created_at: '2026-03-10T09:00:00Z' })],
      github: [searchPage([])],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    const search = fetchMock.mock.calls.find(([url]) => url.includes('search/issues'))
    expect(search[0]).toContain('merged%3A%3E%3D2025-11-01')
  })

  it('propage l’échec de la source sans l’avaler', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      github: [{ ok: false, status: 401, headers: new Headers(), json: async () => ({}) }],
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(main()).rejects.toThrow(/401/)
  })

  /**
   * Un handle que GitHub ne connaît plus (compte renommé ou supprimé) fait répondre 422 à la
   * recherche, à chaque run. Sans isolation, tous ceux qui suivent dans la liste ne
   * recevraient plus jamais de capture. Le run finit quand même en échec, pour que ça se voie.
   */
  it('une identité en échec n’empêche pas les suivantes, et le run échoue à la fin', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1', { handle: 'parti' }), identity('u2', { handle: 'toi' })],
      github: [
        { ok: false, status: 422, headers: new Headers(), json: async () => ({}) },
        searchPage([item('moi/atlas', 9, 'nouvelle')]), prDetail('sha-9', '2026-01-06T10:00:00Z'),
      ],
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(main()).rejects.toThrow(/github\/parti.*422/)
    expect(fetchMock.inserted).toHaveLength(1)
    expect(fetchMock.inserted[0][0].user_id).toBe('u2')
  })

  /**
   * Supabase tronque une réponse à `max_rows` (1000 par défaut). Lue d'un seul tenant, une
   * capture au-delà passait pour inconnue, était réinsérée, et la base répondait 409.
   */
  it('lit toutes les captures existantes au-delà du plafond de Supabase', async () => {
    const known = Array.from({ length: 1002 }, (_, i) => ({
      source: 'github', external_id: `sha-${i}`, url: `https://github.com/moi/atlas/pull/${i}`, date: '2026-01-05',
    }))
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      catchesByUser: { u1: known },
      maxRows: 1000,
      // La PR 1001 est déjà en base, mais au-delà de la 1000e ligne.
      github: [searchPage([item('moi/atlas', 1001, 'déjà là')])],
    })
    vi.stubGlobal('fetch', fetchMock)

    const total = await main()

    expect(total).toBe(0)
    expect(fetchMock.inserted).toHaveLength(0)
  })

  it('vise la contrainte unique de capture pour ignorer un doublon', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      github: [searchPage([item('moi/atlas', 1, 'a')]), prDetail('sha-a', '2026-01-02T10:00:00Z')],
    })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    expect(fetchMock.insertUrls[0]).toContain('on_conflict=user_id,source,external_id')
  })

  it('une écriture refusée n’empêche pas les identités suivantes, et le run échoue à la fin', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1'), identity('u2', { handle: 'toi' })],
      rejectInsert: { u1: 409 },
      github: [
        searchPage([item('moi/atlas', 1, 'a')]), prDetail('sha-a', '2026-01-02T10:00:00Z'),
        searchPage([item('moi/atlas', 9, 'b')]), prDetail('sha-9', '2026-01-06T10:00:00Z'),
      ],
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(main()).rejects.toThrow(/github\/moi.*409.*23505/)
    expect(fetchMock.inserted).toHaveLength(1)
    expect(fetchMock.inserted[0][0].user_id).toBe('u2')
  })

  it('un quota épuisé arrête le run tout de suite, sans insister sur les identités suivantes', async () => {
    const limited = { ok: false, status: 429, headers: new Headers({ 'retry-after': '1' }), json: async () => ({}) }
    const fetchMock = makeFetch({
      identities: [identity('u1'), identity('u2', { handle: 'toi' })],
      github: [limited, limited, limited, limited],
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()

    const run = expect(main()).rejects.toThrow(/429/)
    await vi.runAllTimersAsync()
    await run
    vi.useRealTimers()

    expect(fetchMock.mock.calls.filter(([url]) => url.includes('search/issues'))).toHaveLength(4)
  })

  describe('monkey-testing', () => {
    let dir
    const attribution = {
      activity: 'monkey-testing', id: 's1', label: 'Monkey-testing · X',
      url: 'https://guestsuite.slack.com/archives/C1/p1', date: '2026-10-12', draws: 10,
      recipients: [{ slack_id: 'U0ALICE' }],
    }
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'attr-'))
      await mkdir(join(dir, 'monkey-testing'))
      await writeFile(join(dir, 'monkey-testing', 's1.json'), JSON.stringify(attribution))
      process.env.ATTRIBUTIONS_DIR = dir
    })
    afterEach(async () => {
      delete process.env.ATTRIBUTIONS_DIR
      await rm(dir, { recursive: true, force: true })
    })
    const slackRows = (fetchMock) => fetchMock.inserted.flat().filter((r) => r.source === 'slack')
    const slackIdentity = (userId) => identity(userId, { source: 'slack', handle: 'U0ALICE', config: {} })

    it('donne 10 cartes par participation à quelqu’un sans GitHub', async () => {
      const fetchMock = makeFetch({ identities: [slackIdentity('u1')] })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      expect(slackRows(fetchMock)).toHaveLength(10)
    })

    it('en donne 3 à un dev, reconnu à son identité GitHub', async () => {
      const fetchMock = makeFetch({ identities: [identity('u1'), slackIdentity('u1')], github: [searchPage([])] })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      expect(slackRows(fetchMock)).toHaveLength(3)
    })

    // Délier GitHub ne doit pas suffire à toucher les 7 cartes restantes de chaque session.
    it('en donne 3 à un dev qui a délié GitHub mais garde ses captures GitHub', async () => {
      const fetchMock = makeFetch({
        identities: [slackIdentity('u1')],
        catchesByUser: { u1: [{ source: 'github', external_id: 'sha', url: null, date: '2026-01-02' }] },
      })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      expect(slackRows(fetchMock)).toHaveLength(3)
    })
  })

  describe('cartes équipe', () => {
    const members = [{ id: 'alex' }, { id: 'zoe' }]
    const at = (day) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(`${day}T10:00:00Z`)) }
    afterEach(() => vi.useRealTimers())

    it('hors saison, ne lit pas les membres et n’écrit aucune carte équipe', async () => {
      at('2026-07-01')
      const fetchMock = makeFetch({ identities: [identity('u1')], github: [searchPage([])], members })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      expect(fetchMock.mock.calls.some(([url]) => url.includes('team_'))).toBe(false)
    })

    it('à partir du 25 décembre, offre à chaque joueur un booster daté du 25', async () => {
      at('2026-12-27')
      const fetchMock = makeFetch({ identities: [identity('u1'), identity('u2', { handle: 'toi' })], github: [searchPage([]), searchPage([])], members })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      expect(fetchMock.team.map((r) => [r.user_id, r.key, r.date])).toEqual([
        ['u1', 'noel:2026', '2026-12-25'], ['u2', 'noel:2026', '2026-12-25'],
      ])
      expect(fetchMock.team.every((r) => ['alex', 'zoe'].includes(r.member))).toBe(true)
    })

    it('sans membre en base, n’écrit rien et laisse passer les captures', async () => {
      at('2026-12-27')
      const fetchMock = makeFetch({ identities: [identity('u1')], github: [searchPage([])] })
      vi.stubGlobal('fetch', fetchMock)
      await expect(main()).resolves.toBe(0)
      expect(fetchMock.team).toEqual([])
    })
  })

  it('n’enregistre que des sources dont le connecteur déclare la même clé', () => {
    for (const [key, connector] of Object.entries(CONNECTORS)) expect(connector.id).toBe(key)
  })

  // L'arène n'a pas son propre déclencheur : elle profite du run qui existe déjà, et donc du
  // bouton de synchronisation, qui devient aussi « montre-moi ce que j'ai gagné ».
  it('matérialise les plis d’arène dus dans le même run que les captures', async () => {
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      github: [searchPage([])],
      packs: [
        { id: 11, user_id: 'u1', tier: 'r', duel_id: 3, created_at: '2026-08-11T09:00:00+00:00' },
        { id: 12, user_id: 'u2', tier: 'c', duel_id: 4, created_at: '2026-08-11T10:00:00+00:00' },
      ],
    })
    vi.stubGlobal('fetch', fetchMock)

    const total = await main()

    expect(total).toBe(2)
    const lignes = fetchMock.inserted.flat()
    expect(lignes.map((l) => [l.user_id, l.source, l.external_id]))
      .toEqual([['u1', 'arene', '11'], ['u2', 'arene', '12']])
    expect(DEX[lignes[0].species].tier).toBe('r')
    expect(DEX[lignes[1].species].tier).toBe('c')
  })

  // Marquer avant d'insérer ferait disparaître un pli gagné si le run mourait entre les deux ;
  // marquer après ne coûte qu'un doublon, que la contrainte unique de `catches` absorbe.
  it('ne marque les plis comme matérialisés qu’après les avoir insérés', async () => {
    const ordre = []
    const fetchMock = makeFetch({
      identities: [identity('u1')],
      github: [searchPage([])],
      packs: [{ id: 21, user_id: 'u1', tier: 'u', duel_id: 5, created_at: '2026-08-11T09:00:00+00:00' }],
    })
    const suivi = vi.fn(async (url, init = {}) => {
      if (url.includes('/rest/v1/catches') && init.method === 'POST') ordre.push('insert')
      if (url.includes('/rest/v1/arena_packs') && init.method === 'PATCH') ordre.push('marque')
      return fetchMock(url, init)
    })
    vi.stubGlobal('fetch', suivi)

    await main()

    expect(ordre).toEqual(['insert', 'marque'])
  })

  it('ne touche pas aux plis quand il n’y en a aucun de dû', async () => {
    const fetchMock = makeFetch({ identities: [identity('u1')], github: [searchPage([])] })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    expect(fetchMock.claimed).toEqual([])
  })

  // La péremption se greffe sur le run qui existe déjà : l'arène n'a pas besoin de son propre
  // planificateur, et un retard d'une heure sur un délai de vingt-quatre n'a aucun effet.
  it('résout les défis périmés à chaque passage', async () => {
    const fetchMock = makeFetch({ identities: [identity('u1')], github: [searchPage([])] })
    vi.stubGlobal('fetch', fetchMock)

    await main()

    expect(fetchMock.expired).toHaveLength(1)
  })


  /**
   * La clôture des saisons se greffe sur le même passage que le reste : l'arène n'a pas son
   * propre planificateur. Sans cet appel, `arena_close_finished_seasons` existait sans que rien
   * ne la déclenche — aucune saison ne se serait jamais fermée, et aucun badge n'aurait atterri
   * sur une étagère.
   */
  describe('clôture des saisons', () => {
    it('demande la clôture à chaque passage de la collecte', async () => {
      const fetchMock = makeFetch({ identities: [], github: [] })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      expect(fetchMock.closed).toHaveLength(1)
    })

    // Le podium verse des pokédollars : mieux vaut qu'ils soient en caisse avant que les plis
    // gagnés ne se matérialisent, pour que le joueur trouve tout en arrivant.
    it('ferme les saisons avant de matérialiser les plis', async () => {
      const fetchMock = makeFetch({ identities: [], github: [] })
      vi.stubGlobal('fetch', fetchMock)
      await main()
      const urls = fetchMock.mock.calls.map(([u]) => u)
      const cloture = urls.findIndex((u) => u.includes('arena_close_finished_seasons'))
      const plis = urls.findIndex((u) => u.includes('/rest/v1/arena_packs'))
      expect(cloture).toBeGreaterThanOrEqual(0)
      expect(cloture).toBeLessThan(plis)
    })
  })

})

describe('packRows', () => {
  const pli = (over = {}) => ({
    id: 42, user_id: 'u1', tier: 'r', duel_id: 7,
    created_at: '2026-08-11T09:30:00+00:00', ...over,
  })

  it('fabrique une capture de source arène', () => {
    const [row] = packRows([pli()])
    expect(row.source).toBe('arene')
    expect(row.external_id).toBe('42')
    expect(row.user_id).toBe('u1')
    expect(row.date).toBe('2026-08-11')
    expect(row.ref).toBe('duel #7')
  })

  // Le palier vient du duel, jamais du hasard : c'est tout ce que l'arène décide du tirage.
  it('respecte le palier de l’enjeu', () => {
    for (const tier of ['c', 'u', 'r', 'l']) {
      for (let id = 1; id < 60; id++) {
        const [row] = packRows([pli({ id, tier })])
        expect(DEX[row.species].tier).toBe(tier)
      }
    }
  })

  // Même clé, même exemplaire : un pli rematérialisé après un run interrompu doit retomber
  // sur la même espèce, sinon la contrainte unique absorberait un doublon différent.
  it('est déterministe pour un même pli', () => {
    expect(packRows([pli()])).toEqual(packRows([pli()]))
  })

  it('tire le même exemplaire que le tirage direct sur la clé d’arène', () => {
    const [row] = packRows([pli()])
    const attendu = drawInTier(entryKey('arene', '42'), 'r')
    expect({ species: row.species, shiny: row.shiny }).toEqual(attendu)
  })

})

/**
 * Un pli acheté ne se distingue d'un pli gagné que par l'ensemble dans lequel il pioche : la
 * génération vient de l'article, « inédit garanti » retire ce qu'on possède déjà. Les cotes ne
 * bougent jamais — c'est ce qui permet à la boutique de récompenser sans avantager.
 */
describe('plis de boutique', () => {
  const achat = (over = {}) => ({
    id: 900, user_id: 'u1', tier: 'r', gen: 1, fresh: false, duel_id: null,
    created_at: '2026-08-11T09:00:00+00:00', ...over,
  })

  it('se reconnaît à sa source et à son intitulé', () => {
    const [row] = packRows([achat()])
    expect(row.source).toBe('boutique')
    expect(row.label).toBe('Acheté en boutique')
    expect(row.ref).toBeNull()
  })

  it('tire dans la génération achetée', () => {
    for (let id = 900; id < 940; id++) {
      const [g2] = packRows([achat({ id, gen: 2 })])
      expect(g2.species).toBeGreaterThan(151)
      const [g1] = packRows([achat({ id, gen: 1 })])
      expect(g1.species).toBeLessThanOrEqual(151)
    }
  })

  it('respecte le palier acheté dans les deux générations', () => {
    for (const gen of [1, 2]) {
      for (const tier of ['c', 'u', 'r', 'l']) {
        const [row] = packRows([achat({ id: 950 + gen, tier, gen })])
        expect(DEX[row.species].tier).toBe(tier)
      }
    }
  })

  it('évite ce qu’on possède déjà quand l’inédit est garanti', () => {
    const deja = new Set(poolOf('r', 1).slice(0, -1))
    const [row] = packRows([achat({ fresh: true })], { u1: deja })
    expect(deja.has(row.species)).toBe(false)
  })

  // Mieux vaut un doublon qu'un pli perdu : tout posséder au palier acheté doit rester jouable.
  it('rend quand même un exemplaire quand tout le palier est déjà possédé', () => {
    const tout = new Set(poolOf('r', 1))
    const [row] = packRows([achat({ fresh: true })], { u1: tout })
    expect(DEX[row.species].tier).toBe('r')
  })

  it('reste déterministe pour un même achat', () => {
    expect(packRows([achat()])).toEqual(packRows([achat()]))
  })
})

describe('annonce de fin de saison', () => {
  it('donne le podium, les gains, puis la saison qui commence', () => {
    const texte = seasonAnnouncement({
      season: '2026-S6',
      podium: [
        { login: 'alice', points: 310, rank: 1, prize: 1000 },
        { login: 'bob', points: 200, rank: 2, prize: 500 },
        { login: 'carol', points: 90, rank: 3, prize: 250 },
      ],
      current: '2027-S1',
      url: 'https://exemple.test/pr-dex/',
    })
    expect(texte).toContain('*Saison 1 terminée !*')
    expect(texte).toContain('🥇 *alice* · 310 pts · +1 000 ₽')
    expect(texte).toContain('🥉 *carol* · 90 pts · +250 ₽')
    expect(texte).toContain('La Saison 2 commence : les points repartent de zéro. <https://exemple.test/pr-dex/|Ouvrir pr-dex>')
  })

  it('donne la même médaille aux ex aequo, avec leur part des primes', () => {
    const texte = seasonAnnouncement({
      season: '2026-S6',
      podium: [
        { login: 'alice', points: 300, rank: 1, prize: 750 },
        { login: 'bob', points: 300, rank: 1, prize: 750 },
        { login: 'carol', points: 90, rank: 3, prize: 250 },
      ],
      current: '2027-S1',
    })
    expect(texte).toContain('🥇 *alice* · 300 pts · +750 ₽\n🥇 *bob* · 300 pts · +750 ₽\n🥉 *carol* · 90 pts · +250 ₽')
  })

  it('dit quand personne n’a joué', () => {
    expect(seasonAnnouncement({ season: '2026-S6', podium: [], current: '2027-S1' })).toContain('Personne n’a marqué')
  })

  it('poste une annonce par saison close, la plus ancienne d’abord', async () => {
    const posts = []
    const fetchFn = async (url) => ({
      ok: true,
      json: async () => {
        if (url.includes('arena_seasons')) return [{ season: '2027-S1' }, { season: '2026-S6' }]
        if (url.includes('arena_season_podium')) return [{ user_id: 'u1', rank: 1, prize: 1000 }]
        return [{ user_id: 'u1', login: url.includes('2026-S6') ? 'alice' : 'bob', points: 10 }]
      },
    })
    const n = await announceClosedSeasons('https://sb.test', 'cle', 2, {
      post: async (channel, thread, text) => posts.push({ channel, text }), channel: 'C1', now: new Date('2027-03-02'),
    }, fetchFn)
    expect(n).toBe(2)
    expect(posts.map((p) => p.text.split('\n')[0])).toEqual([':trophy: *Saison 1 terminée !*', ':trophy: *Saison 2 terminée !*'])
    expect(posts[0].text).toContain('🥇 *alice* · 10 pts · +1 000 ₽')
    expect(posts[0].channel).toBe('C1')
  })
})


describe('teamRows', () => {
  const members = [{ id: 'alex' }, { id: 'zoe' }]
  const row = (id, date) => ({ user_id: 'u1', source: 'github', external_id: id, label: `PR ${id}`, ref: null, date })
  const ids = Array.from({ length: 300 }, (_, i) => `sha${i}`)

  it('ajoute une carte équipe aux seules captures que le tirage de Noël désigne, en saison', () => {
    const rows = ids.map((id) => row(id, '2026-12-18'))
    const team = teamRows(rows, members)
    const expected = ids.filter((id) => teamBonus(`github:${id}`, '2026-12-18'))
    expect(expected.length).toBeGreaterThan(0)
    expect(team.map((t) => t.key)).toEqual(expected.map((id) => `noel:github:${id}`))
  })

  it('ne donne rien hors saison', () => {
    expect(teamRows(ids.map((id) => row(id, '2026-12-14')), members)).toEqual([])
  })
})

describe('giftRows', () => {
  it('tire un membre propre à chaque joueur', () => {
    const members = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}` }))
    const users = Array.from({ length: 20 }, (_, i) => `u${i}`)
    const picked = new Set(giftRows(users, members, '2026-12-25').map((r) => r.member))
    expect(picked.size).toBeGreaterThan(1)
  })
})

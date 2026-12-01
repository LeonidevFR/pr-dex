import { describe, it, expect } from 'vitest'
import { withDb, dbAvailable } from './db-test-helper.mjs'
import { DEX } from '../shared/species.js'

const disponible = await dbAvailable()

const MOI = 'ff110000-0000-0000-0000-000000000001'
const AUTRE = 'ff220000-0000-0000-0000-000000000002'

const CHENIPAN = 10
const CHRYSACIER = 11
const PAPILUSION = 12
const MAGICARPE = 129
const LEVIATOR = 130

/** Chaque scène tourne dans une transaction annulée : la base locale ne garde rien. */
async function scene(fn, { fusionOuverte = true } = {}) {
  return withDb(async (c) => {
    await c.query('begin')
    try {
      for (const id of [MOI, AUTRE]) {
        await c.query(
          `insert into auth.users (id, instance_id, aud, role, email)
           values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)`,
          [id, `${id}@fusion.test`],
        )
      }
      if (fusionOuverte) {
        await c.query(`update public.fusion_opening set opens_at = timestamptz '2000-01-01 00:00:00+00'`)
      }
      return await fn(c)
    } finally {
      await c.query('rollback')
    }
  })
}

async function capture(c, uid, species, n, { shiny = false } = {}) {
  const cle = `github:${uid.slice(0, 6)}-${species}-${n}`
  await c.query(
    `insert into public.catches (user_id, source, external_id, label, date, species, shiny)
     values ($1, 'github', $2, 'PR', current_date, $3, $4)`,
    [uid, cle.split(':')[1], species, shiny],
  )
  await c.query(
    `insert into public.state (user_id, claimed) values ($1, to_jsonb(array[$2::text]))
     on conflict (user_id) do update set claimed = public.state.claimed || to_jsonb(array[$2::text])`,
    [uid, cle],
  )
  return cle
}

async function captures(c, uid, species, n) {
  const cles = []
  for (let i = 0; i < n; i++) cles.push(await capture(c, uid, species, i))
  return cles
}

const commeJoueur = (c, uid) => c.query(
  `select set_config('request.jwt.claims', json_build_object('sub', $1::text)::text, true)`, [uid])

/**
 * Un appel sous savepoint : un refus attendu annulerait sinon toute la transaction de la scène,
 * et l'appel suivant échouerait sur « current transaction is aborted » au lieu de son propre motif.
 */
async function essai(c, sql, params) {
  await c.query('savepoint essai')
  try {
    const r = await c.query(sql, params)
    await c.query('release savepoint essai')
    return r
  } catch (e) {
    await c.query('rollback to savepoint essai')
    throw e
  }
}

const fusionner = async (c, uid, cles, cible) => {
  await commeJoueur(c, uid)
  return essai(c, `select public.dex_fuse($1, $2, '2027-02-01') as id`, [cles, cible])
    .then((r) => Number(r.rows[0].id))
}

const evoluer = async (c, uid, cle, cible) => {
  await commeJoueur(c, uid)
  return essai(c, `select public.dex_evolve($1, $2, '2027-02-01') as id`, [cle, cible])
}

const sorties = (c, uid) => c.query(
  'select entry_key, reason, evolution_id from public.stock_exits where user_id = $1 order by entry_key',
  [uid],
).then((r) => r.rows)

const stock = (c, uid, species) => c.query('select public.dex_stock($1, $2) as n', [uid, species])
  .then((r) => r.rows[0].n)

/**
 * Le socle : une table des sorties de stock, une ligne par exemplaire sorti, quelle qu'en soit la
 * raison. Les contrôles dispersés en oubliaient : un exemplaire revendu pouvait encore être engagé
 * à l'arène ou évoluer.
 */
describe.skipIf(!disponible)('stock_exits', () => {
  it('note une évolution, une destruction et une vente', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 3)
      const evo = await c.query(
        `insert into public.evolutions (user_id, from_species, to_species, from_key, day)
         values ($1, $2, $3, $4, '2026-12-01') returning id`,
        [MOI, CHENIPAN, CHRYSACIER, cles[0]],
      ).then((r) => Number(r.rows[0].id))
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, destroyed_at) values ($1, $2, now())`,
        [MOI, cles[1]])
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, sold_at, sold_price)
         values ($1, $2, now(), 5)`,
        [MOI, cles[2]])

      expect(await sorties(c, MOI)).toEqual([
        { entry_key: cles[0], reason: 'evolution', evolution_id: String(evo) },
        { entry_key: cles[1], reason: 'destroyed', evolution_id: null },
        { entry_key: cles[2], reason: 'sold', evolution_id: null },
      ])
    }, { fusionOuverte: false })
  })

  it('refuse en base qu’un exemplaire sorte deux fois', async () => {
    await scene(async (c) => {
      const [cle] = await captures(c, MOI, CHENIPAN, 1)
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, destroyed_at) values ($1, $2, now())`,
        [MOI, cle])
      await expect(essai(c,
        `insert into public.evolutions (user_id, from_species, to_species, from_key, day)
         values ($1, $2, $3, $4, '2026-12-01')`,
        [MOI, CHENIPAN, CHRYSACIER, cle],
      )).rejects.toThrow(/stock_exits_pkey/)
    }, { fusionOuverte: false })
  })

  it('rend l’exemplaire au stock quand sa destruction est effacée', async () => {
    await scene(async (c) => {
      const [cle] = await captures(c, MOI, CHENIPAN, 1)
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, destroyed_at) values ($1, $2, now())`,
        [MOI, cle])
      expect(await stock(c, MOI, CHENIPAN)).toBe(0)
      await c.query('delete from public.arena_exemplars where user_id = $1', [MOI])
      expect(await sorties(c, MOI)).toEqual([])
      expect(await stock(c, MOI, CHENIPAN)).toBe(1)
    }, { fusionOuverte: false })
  })

  it('ne compte dans le stock que les exemplaires possédés', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 4)
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, sold_at, sold_price)
         values ($1, $2, now(), 5)`,
        [MOI, cles[0]])
      expect(await stock(c, MOI, CHENIPAN)).toBe(3)

      const vue = await c.query(
        'select entry_key from public.owned_exemplars where user_id = $1 order by entry_key', [MOI])
      expect(vue.rows.map((r) => r.entry_key)).toEqual(cles.slice(1))
    }, { fusionOuverte: false })
  })

  // L'ancien contrôle de `dex_evolve` ne regardait que la destruction.
  it('refuse de faire évoluer un exemplaire vendu', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 3)
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, sold_at, sold_price)
         values ($1, $2, now(), 5)`,
        [MOI, cles[0]])
      await expect(evoluer(c, MOI, cles[0], CHRYSACIER)).rejects.toThrow(/déjà vendu/)
    }, { fusionOuverte: false })
  })

  // L'ancien contrôle d'`arena_engage` ne regardait que la destruction et l'évolution.
  it('refuse d’engager un exemplaire vendu', async () => {
    await scene(async (c) => {
      const [cle] = await captures(c, MOI, CHENIPAN, 1)
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, sold_at, sold_price)
         values ($1, $2, now(), 5)`,
        [MOI, cle])
      await commeJoueur(c, MOI)
      await expect(essai(c, 'select public.arena_engage($1)', [cle])).rejects.toThrow(/déjà vendu/)
    }, { fusionOuverte: false })
  })

  /**
   * Un défi posé avec un Pokémon obtenu par évolution se refermait sans combat au bout de
   * vingt-quatre heures : l'exemplaire était cherché dans `catches` seul. Après la fusion, toute
   * forme évoluée est dans ce cas.
   */
  it('résout le défi expiré d’un exemplaire obtenu par évolution', async () => {
    await scene(async (c) => {
      const [cle] = await captures(c, MOI, CHENIPAN, 1)
      const evo = await c.query(
        `insert into public.evolutions (user_id, from_species, to_species, from_key, day)
         values ($1, $2, $3, $4, '2026-12-01') returning id`,
        [MOI, CHENIPAN, CHRYSACIER, cle],
      ).then((r) => r.rows[0].id)
      const duel = await c.query(
        `insert into public.arena_duels (challenger_id, challenger_key, status, created_at)
         values ($1, $2, 'open', now() - interval '2 days') returning id`,
        [MOI, `evo:${evo}`],
      ).then((r) => r.rows[0].id)

      await c.query('select public.arena_resolve_expired()')

      const { rows } = await c.query(
        'select challenger_species, challenger_power from public.arena_duels where id = $1', [duel])
      expect(rows[0].challenger_species).toBe(CHRYSACIER)
      expect(rows[0].challenger_power).not.toBeNull()
    }, { fusionOuverte: false })
  })
})

/**
 * La fusion : quatre exemplaires d'une espèce, choisis par le joueur, donnent un exemplaire de
 * son évolution. Le premier est le porteur.
 */
describe.skipIf(!disponible)('dex_fuse', () => {
  it('reste fermée avant son ouverture, et l’évolution aux bonbons continue', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 4)
      await expect(fusionner(c, MOI, cles, CHRYSACIER)).rejects.toThrow(/la fusion arrive le 1er février/)
      await expect(evoluer(c, MOI, cles[0], CHRYSACIER)).resolves.toBeDefined()
    }, { fusionOuverte: false })
  })

  it('remplace l’évolution aux bonbons une fois ouverte', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 4)
      await expect(evoluer(c, MOI, cles[0], CHRYSACIER)).rejects.toThrow(/par fusion/)
    })
  })

  it('consomme quatre exemplaires et en rend un de l’évolution', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 5)
      const id = await fusionner(c, MOI, cles.slice(0, 4), CHRYSACIER)

      const { rows } = await c.query('select * from public.evolutions where id = $1', [id])
      expect(rows[0]).toMatchObject({ user_id: MOI, from_species: CHENIPAN, to_species: CHRYSACIER, from_key: cles[0] })

      expect(await sorties(c, MOI)).toEqual([
        { entry_key: cles[0], reason: 'evolution', evolution_id: String(id) },
        { entry_key: cles[1], reason: 'fusion', evolution_id: String(id) },
        { entry_key: cles[2], reason: 'fusion', evolution_id: String(id) },
        { entry_key: cles[3], reason: 'fusion', evolution_id: String(id) },
      ])
      expect(await stock(c, MOI, CHENIPAN)).toBe(1)
      expect(await stock(c, MOI, CHRYSACIER)).toBe(1)
    })
  })

  // Le produit d'une fusion fusionne à son tour : seize Chenipan donnent un Papilusion.
  it('enchaîne vers le second stade', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 16)
      const evos = []
      for (let i = 0; i < 4; i++) {
        evos.push(`evo:${await fusionner(c, MOI, cles.slice(i * 4, i * 4 + 4), CHRYSACIER)}`)
      }
      await fusionner(c, MOI, evos, PAPILUSION)
      expect(await stock(c, MOI, PAPILUSION)).toBe(1)
      expect(await stock(c, MOI, CHRYSACIER)).toBe(0)
    })
  })

  it('demande quatorze Magicarpe pour un Léviator', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, MAGICARPE, 14)
      expect(DEX[MAGICARPE].fusion).toBe(14)
      await expect(fusionner(c, MOI, cles.slice(0, 4), LEVIATOR))
        .rejects.toThrow(/la fusion demande 14 exemplaires \(4 fournis\)/)
      await fusionner(c, MOI, cles, LEVIATOR)
      expect(await stock(c, MOI, LEVIATOR)).toBe(1)
    })
  })

  it('refuse un compte faux d’exemplaires', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 5)
      await expect(fusionner(c, MOI, cles.slice(0, 3), CHRYSACIER)).rejects.toThrow(/demande 4 exemplaires/)
      await expect(fusionner(c, MOI, cles, CHRYSACIER)).rejects.toThrow(/demande 4 exemplaires/)
    })
  })

  it('refuse un exemplaire compté deux fois', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 3)
      await expect(fusionner(c, MOI, [...cles, cles[1]], CHRYSACIER)).rejects.toThrow(/compte deux fois/)
    })
  })

  // Dans l'espèce seulement : quatre Chenipan, pas un mélange de la famille.
  it('refuse un mélange d’espèces de la même famille', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 3)
      const [autre] = await captures(c, MOI, CHRYSACIER, 1)
      await expect(fusionner(c, MOI, [...cles, autre], CHRYSACIER)).rejects.toThrow(/autre espèce/)
    })
  })

  it('refuse l’exemplaire d’un autre joueur', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 3)
      const [sien] = await captures(c, AUTRE, CHENIPAN, 1)
      await expect(fusionner(c, MOI, [...cles, sien], CHRYSACIER)).rejects.toThrow(/inconnu/)
    })
  })

  it('refuse une cible hors de la lignée', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 4)
      await expect(fusionner(c, MOI, cles, PAPILUSION)).rejects.toThrow(/n'évolue pas en/)
    })
  })

  it('refuse un exemplaire déjà sorti du stock', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 8)
      await fusionner(c, MOI, cles.slice(0, 4), CHRYSACIER)
      await expect(fusionner(c, MOI, [...cles.slice(4, 7), cles[2]], CHRYSACIER))
        .rejects.toThrow(/déjà fusionné/)
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, destroyed_at) values ($1, $2, now())`,
        [MOI, cles[7]])
      await expect(fusionner(c, MOI, cles.slice(4, 8), CHRYSACIER)).rejects.toThrow(/détruit/)
    })
  })

  it('refuse un exemplaire engagé dans un défi ouvert', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 4)
      await c.query(
        `insert into public.arena_duels (challenger_id, challenger_key, status) values ($1, $2, 'open')`,
        [MOI, cles[3]])
      await expect(fusionner(c, MOI, cles, CHRYSACIER)).rejects.toThrow(/engagé/)
    })
  })

  /**
   * Le porteur garde son shiny et ses victoires ; le niveau est le plus haut des quatre, pas leur
   * somme. Une évolution aux bonbons, elle, remettait le niveau à 1.
   */
  it('garde le shiny et les victoires du porteur, et le niveau le plus haut des quatre', async () => {
    await scene(async (c) => {
      const porteur = await capture(c, MOI, CHENIPAN, 0, { shiny: true })
      const autres = [await capture(c, MOI, CHENIPAN, 1), await capture(c, MOI, CHENIPAN, 2),
        await capture(c, MOI, CHENIPAN, 3)]
      await c.query(
        `insert into public.arena_exemplars (user_id, entry_key, level, wins)
         values ($1, $2, 3, 2), ($1, $3, 7, 5)`,
        [MOI, porteur, autres[1]])

      const id = await fusionner(c, MOI, [porteur, ...autres], CHRYSACIER)

      const ex = await c.query(
        'select level, wins from public.arena_exemplars where user_id = $1 and entry_key = $2',
        [MOI, `evo:${id}`])
      expect(ex.rows[0]).toEqual({ level: 7, wins: 2 })
      const shiny = await c.query('select public.dex_shiny_of($1, $2) as s', [MOI, `evo:${id}`])
      expect(shiny.rows[0].s).toBe(true)
    })
  })

  it('n’écrit pas de ligne d’arène pour un exemplaire qui n’a jamais combattu', async () => {
    await scene(async (c) => {
      const cles = await captures(c, MOI, CHENIPAN, 4)
      const id = await fusionner(c, MOI, cles, CHRYSACIER)
      const ex = await c.query(
        'select 1 from public.arena_exemplars where user_id = $1 and entry_key = $2', [MOI, `evo:${id}`])
      expect(ex.rows).toEqual([])
    })
  })
})

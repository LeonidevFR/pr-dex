import { describe, it, expect } from 'vitest'
import { withDb, dbAvailable } from './db-test-helper.mjs'

const disponible = await dbAvailable()
const JOUEUR = 'f0f0f0f0-6666-6666-6666-666666666666'

/**
 * Rejoue un appel comme PostgREST le ferait pour un joueur connecté, avec une date d'ouverture
 * donnée, dans une transaction annulée.
 */
const commeJoueur = async (c, ouverture, sql) => {
  await c.query('begin')
  try {
    await c.query('update public.arena_opening set opens_at = $1', [ouverture])
    await c.query('set local role authenticated')
    await c.query(`set local request.jwt.claims = '{"sub":"${JOUEUR}","role":"authenticated"}'`)
    return (await c.query(sql)).rows
  } finally {
    await c.query('rollback')
  }
}

/**
 * Le front cache l'arène avant le 1er décembre ; la base doit la fermer aussi, sans quoi la fiche
 * d'espèce ou un appel direct à l'API jouaient des duels comptés dans une saison antérieure.
 */
describe.skipIf(!disponible)('ouverture de l’arène', () => {
  it('refuse d’engager, de relever, d’acheter et de vendre avant l’ouverture', async () => {
    await withDb(async (c) => {
      for (const sql of [
        "select public.arena_engage('github:x', false)",
        "select public.arena_accept(1, 'github:x')",
        "select public.arena_buy('gen1-c')",
        "select public.dex_sell(array['github:x'])",
      ]) {
        await expect(commeJoueur(c, '2999-01-01', sql), sql).rejects.toThrow(/ouvre le 1er décembre/)
      }
    })
  })

  it('laisse passer une fois la date atteinte', async () => {
    await withDb(async (c) => {
      // Appelé comme le font les fonctions du serveur : un joueur n'a pas le droit de l'exécuter.
      await c.query('begin')
      try {
        await c.query("update public.arena_opening set opens_at = '2000-01-01'")
        await expect(c.query('select public.arena_assert_open()')).resolves.toBeDefined()
      } finally {
        await c.query('rollback')
      }
    })
  })

  // Sans ligne, le verrou retombe sur la date du lancement : fermé plutôt qu'ouvert.
  it('reste fermé si la date d’ouverture a disparu', async () => {
    await withDb(async (c) => {
      await c.query('begin')
      try {
        await c.query('delete from public.arena_opening')
        const { rows } = await c.query("select now() < timestamptz '2026-12-01 00:00:00 Europe/Paris' as avant")
        if (rows[0].avant) await expect(c.query('select public.arena_assert_open()')).rejects.toThrow(/ouvre le 1er décembre/)
        else await expect(c.query('select public.arena_assert_open()')).resolves.toBeDefined()
      } finally {
        await c.query('rollback')
      }
    })
  })

  // La migration écrit la date du lancement, en heure de Paris et non en UTC.
  it('ouvre le 1er décembre 2026 à minuit, heure de Paris', async () => {
    await withDb(async (c) => {
      const { rows } = await c.query("select pg_get_functiondef('public.arena_assert_open()'::regprocedure) as def")
      expect(rows[0].def).toContain("'2026-12-01 00:00:00 Europe/Paris'")
    })
  })
})

/** Un achat comme PostgREST le ferait, arène ouverte, avec une date d'ouverture de la Gen 2 donnée. */
const acheter = async (c, ouvertureGen2, slug) => {
  await c.query('begin')
  try {
    await c.query("update public.arena_opening set opens_at = '2000-01-01'")
    await c.query('update public.gen2_opening set opens_at = $1', [ouvertureGen2])
    await c.query('set local role authenticated')
    await c.query(`set local request.jwt.claims = '{"sub":"${JOUEUR}","role":"authenticated"}'`)
    return (await c.query('select public.arena_buy($1)', [slug])).rows
  } finally {
    await c.query('rollback')
  }
}

/**
 * Les articles Gen 2 sont en base dès le merge, avant le 1er février 2027. Le front les cache ;
 * la base doit en refuser l'achat, sans quoi un appel direct à l'API les vendait.
 */
describe.skipIf(!disponible)('ouverture de la Gen 2', () => {
  it('refuse un article Gen 2 avant la date, arène ouverte', async () => {
    await withDb(async (c) => {
      await expect(acheter(c, '2999-01-01', 'gen2-c')).rejects.toThrow(/Gen 2 arrive le 1er février/)
    })
  })

  it('laisse la Gen 1 en vente avant la date', async () => {
    await withDb(async (c) => {
      // Sans pokédollars, le refus vient du solde : le verrou de la Gen 2 ne l'a pas arrêté.
      await expect(acheter(c, '2999-01-01', 'gen1-c')).rejects.toThrow(/il manque/)
    })
  })

  it('laisse passer la Gen 2 une fois la date atteinte', async () => {
    await withDb(async (c) => {
      await expect(acheter(c, '2000-01-01', 'gen2-c')).rejects.toThrow(/il manque/)
    })
  })

  it('ouvre le 1er février 2027 à minuit, heure de Paris, et ne se lit pas par un joueur', async () => {
    await withDb(async (c) => {
      const { rows } = await c.query("select pg_get_functiondef('public.arena_assert_gen2_open()'::regprocedure) as def")
      expect(rows[0].def).toContain("'2027-02-01 00:00:00 Europe/Paris'")
      await c.query('begin')
      try {
        await c.query('set local role authenticated')
        await expect(c.query('select * from public.gen2_opening')).rejects.toThrow(/permission denied/)
      } finally {
        await c.query('rollback')
      }
    })
  })

  // L'ordinateur tire dans `species_stats`, qui connaît les deux générations dès le merge. La
  // pile locale ouvre la Gen 2 : sans remettre la date, aucun test ne verrait la fuite.
  const especesOrdinateur = (ouvertureGen2) => withDb(async (c) => {
    await c.query('begin')
    try {
      if (ouvertureGen2) await c.query('update public.gen2_opening set opens_at = $1', [ouvertureGen2])
      else await c.query('delete from public.gen2_opening')
      const { rows } = await c.query(`
        select p.foe_species, p.foe_tier, s.tier
        from generate_series(1, 500) g
        cross join lateral public.arena_computer_pick('duel:' || g, 10) p
        join public.species_stats s on s.species = p.foe_species`)
      return rows
    } finally {
      await c.query('rollback')
    }
  })

  it('ne donne à l’ordinateur que des Pokémon de la Gen 1 avant la date', async () => {
    const tirages = await especesOrdinateur('2999-01-01')
    expect(tirages).toHaveLength(500)
    expect(tirages.filter((t) => t.foe_species > 151)).toEqual([])
    expect(new Set(tirages.map((t) => t.foe_tier))).toEqual(new Set(['c', 'u', 'r']))
    for (const t of tirages) expect(t.foe_tier).toBe(t.tier)
  })

  it('donne les deux générations à l’ordinateur une fois la date atteinte', async () => {
    const tirages = await especesOrdinateur('2000-01-01')
    expect(tirages).toHaveLength(500)
    expect(new Set(tirages.map((t) => t.foe_species > 151))).toEqual(new Set([true, false]))
  })

  it('garde la date du 1er février pour l’ordinateur si la ligne a disparu', async () => {
    const tirages = await especesOrdinateur(null)
    const { rows } = await withDb((c) =>
      c.query("select now() >= timestamptz '2027-02-01 00:00:00 Europe/Paris' as ouverte"))
    expect(tirages.some((t) => t.foe_species > 151)).toBe(rows[0].ouverte)
  })
})

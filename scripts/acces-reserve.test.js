import { describe, it, expect } from 'vitest'
import { withDb, dbAvailable } from './db-test-helper.mjs'

const disponible = await dbAvailable()

const FRANK = 'f0f0f0f0-6666-4666-8666-666666666666'

/** Rejoue un appel sous un rôle donné, comme PostgREST, dans une transaction annulée. */
const comme = async (c, role, uid, sql) => {
  await c.query('begin')
  try {
    await c.query(`set local role ${role}`)
    if (uid) await c.query(`set local request.jwt.claims = '{"sub":"${uid}","role":"${role}"}'`)
    return (await c.query(sql)).rows
  } finally {
    await c.query('rollback')
  }
}

const SLACK_GS = 'T04HSC3TM'
const evenement = (provider, { team = SLACK_GS, ou = 'user_metadata' } = {}) => {
  const claims = { custom_claims: { 'https://slack.com/team_id': team } }
  return {
    metadata: { name: 'before-user-created' },
    user: {
      app_metadata: { provider, providers: [provider] },
      user_metadata: ou === 'user_metadata' ? claims : {},
      identities: ou === 'identities' ? [{ provider, identity_data: claims }] : [],
    },
  }
}
const verdict = async (c, event) =>
  (await c.query('select public.hook_before_user_created($1::jsonb) as r', [JSON.stringify(event)])).rows[0].r

/** Migration 20261201150000_acces_reserve_equipe.sql, suite à l'audit de sécurité du 1er décembre 2026. */
describe.skipIf(!disponible)('accès réservé à l’équipe', () => {
  it('ne crée un compte que par le Slack de Guest Suite', async () => {
    await withDb(async (c) => {
      expect(await verdict(c, evenement('slack_oidc'))).toEqual({})
      expect(await verdict(c, evenement('slack_oidc', { ou: 'identities' }))).toEqual({})
      for (const refuse of [evenement('github'), evenement('email'), evenement('slack_oidc', { team: 'T00AUTRE' })]) {
        expect((await verdict(c, refuse)).error.http_code).toBe(403)
      }
    })
  })

  it('réserve le hook à Supabase Auth', async () => {
    await withDb(async (c) => {
      for (const role of ['anon', 'authenticated']) {
        await expect(comme(c, role, FRANK, `select public.hook_before_user_created('{}'::jsonb)`)).rejects.toThrow(/permission denied/)
      }
    })
  })

  it('ne laisse modifier dans state que les colonnes écrites par le front', async () => {
    await withDb(async (c) => {
      await comme(c, 'authenticated', FRANK,
        'update public.state set claimed = claimed, seen_duels = seen_duels, seen_seasons = seen_seasons, version = version where user_id = auth.uid()')
      for (const col of ['evolutions', 'spent']) {
        await expect(comme(c, 'authenticated', FRANK, `update public.state set ${col} = ${col} where user_id = auth.uid()`))
          .rejects.toThrow(/permission denied/)
      }
    })
  })

  it('ne laisse rien à anon dans public', async () => {
    await withDb(async (c) => {
      const tables = await c.query(`select table_name from information_schema.role_table_grants
        where table_schema = 'public' and grantee = 'anon'`)
      expect(tables.rows).toEqual([])
      const fonctions = await c.query(`select p.oid::regprocedure::text as f from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`)
      expect(fonctions.rows).toEqual([])
    })
  })

  // Une table créée sans `grant` ni RLS n'est plus ouverte à tous.
  it('n’accorde plus rien par défaut sur une nouvelle table', async () => {
    await withDb(async (c) => {
      await c.query('begin')
      try {
        await c.query('create table public.zz_sans_grant (x int)')
        for (const role of ['anon', 'authenticated']) {
          const { rows: [{ v }] } = await c.query(`select has_table_privilege('${role}', 'public.zz_sans_grant', 'select') as v`)
          expect(v, role).toBe(false)
        }
      } finally {
        await c.query('rollback')
      }
    })
  })
})

import { describe, it, expect } from 'vitest'
import { bearerOf, callerId, recentRun } from './caller.js'

const req = (authorization) => new Request('https://x.test', { method: 'POST', headers: authorization ? { authorization } : {} })

describe('bearerOf', () => {
  it('lit le jeton de l’en-tête Authorization', () => {
    expect(bearerOf(req('Bearer abc.def.ghi'))).toBe('abc.def.ghi')
  })

  it('rend null sans en-tête ou avec un autre schéma', () => {
    expect(bearerOf(req())).toBeNull()
    expect(bearerOf(req('Basic abc'))).toBeNull()
  })
})

describe('callerId', () => {
  const player = async () => ({ data: { user: { id: 'u1' } }, error: null })

  it('rend l’identifiant du joueur connecté', async () => {
    expect(await callerId(req('Bearer session'), player)).toBe('u1')
  })

  // La clé anon est un JWT valide pour la plateforme, mais n'a aucun utilisateur.
  it('refuse la seule clé anon', async () => {
    const anon = async () => ({ data: { user: null }, error: { message: 'missing sub claim' } })
    expect(await callerId(req('Bearer anon-key'), anon)).toBeNull()
  })

  it('refuse un appel sans jeton, sans même interroger Supabase', async () => {
    let asked = false
    expect(await callerId(req(), async () => { asked = true; return player() })).toBeNull()
    expect(asked).toBe(false)
  })

  it('refuse quand Supabase est injoignable', async () => {
    expect(await callerId(req('Bearer session'), async () => { throw new Error('réseau') })).toBeNull()
  })
})

describe('recentRun', () => {
  const NOW = Date.parse('2026-12-01T10:00:00Z')
  const run = (created_at, status) => ({ created_at, status })

  it('ne retient rien sans capture récente', () => {
    expect(recentRun([], NOW)).toBeNull()
    expect(recentRun([run('2026-12-01T09:58:00Z', 'in_progress')], NOW)).toBeNull()
  })

  it('retient une capture lancée il y a moins d’une minute et pas finie', () => {
    const r = run('2026-12-01T09:59:30Z', 'queued')
    expect(recentRun([r], NOW)).toBe(r)
  })

  it('ignore une capture récente déjà finie', () => {
    expect(recentRun([run('2026-12-01T09:59:30Z', 'completed')], NOW)).toBeNull()
  })

  it('retient la plus récente', () => {
    const older = run('2026-12-01T09:59:10Z', 'in_progress')
    const newer = run('2026-12-01T09:59:40Z', 'queued')
    expect(recentRun([older, newer], NOW)).toBe(newer)
  })
})

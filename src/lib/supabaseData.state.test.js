import { describe, it, expect, vi, beforeEach } from 'vitest'

// Faux client qui se comporte comme PostgREST sur `state` : il ne rend que les colonnes
// demandées, et refuse en bloc une écriture qui nomme une colonne absente de la table.
const db = vi.hoisted(() => ({ row: null, colonnes: [] }))

vi.mock('./supabaseClient.js', () => {
  const builder = () => {
    let demandees = null
    let ecrit = null
    const b = {
      select: (liste) => { demandees = liste.split(',').map((c) => c.trim()); return b },
      update: (valeurs) => { ecrit = valeurs; return b },
      eq: () => b,
      single: async () => ({
        data: Object.fromEntries(demandees.map((c) => [c, db.row[c]])), error: null,
      }),
      then: (ok, ko) => {
        const inconnue = Object.keys(ecrit).find((c) => !db.colonnes.includes(c))
        if (inconnue) return Promise.resolve({ data: null, error: { code: 'PGRST204', message: inconnue } }).then(ok, ko)
        db.row = { ...db.row, ...ecrit }
        return Promise.resolve({ data: [{ version: db.row.version }], error: null }).then(ok, ko)
      },
    }
    return b
  }
  return { supabase: { from: () => builder() } }
})

const { createSupabaseClient } = await import('./supabaseData.js')

describe('état du joueur', () => {
  beforeEach(() => {
    db.colonnes = ['claimed', 'spent', 'evolutions', 'seen_duels', 'seen_seasons', 'version']
    db.row = { claimed: [], spent: {}, evolutions: [], seen_duels: [], seen_seasons: [], version: 3 }
  })

  // Sans cette relecture, la cérémonie des duels récents se rejouait à chaque chargement.
  it('retrouve à la relecture les duels et les saisons marqués vus', async () => {
    const client = createSupabaseClient('u1')
    const { state, blobSha } = await client.readState()

    await client.writeState({ ...state, seenDuels: [41, 42], seenSeasons: ['2026-S1'] }, blobSha)
    const relu = await client.readState()

    expect(relu.state.seenDuels).toEqual([41, 42])
    expect(relu.state.seenSeasons).toEqual(['2026-S1'])
    expect(relu.blobSha).toBe(4)
  })

  // PostgREST refuse toute l'écriture pour une seule clé sans colonne : la progression du
  // joueur ne doit pas dépendre de ce qu'un appelant a ajouté à l'état en mémoire.
  it('n’envoie que les colonnes de la table', async () => {
    const client = createSupabaseClient('u1')

    await client.writeState({ claimed: ['github:a'], spent: {}, evolutions: [], brouillon: true }, 3)

    expect(db.row.claimed).toEqual(['github:a'])
    expect(db.row).not.toHaveProperty('brouillon')
  })
})

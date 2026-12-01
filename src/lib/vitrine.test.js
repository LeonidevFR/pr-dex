import { describe, it, expect } from 'vitest'
import { vitrine } from './vitrine.js'
import { DEX } from '../../shared/species.js'

const idDe = (tier) => Number(Object.keys(DEX).find((id) => DEX[id].tier === tier))
const e = (species, shiny = false, date = '2026-09-01') => ({ species, shiny, date })

describe('vitrine', () => {
  it('range les cartes de la plus rare à la plus commune', () => {
    const cartes = vitrine([e(idDe('c')), e(idDe('l')), e(idDe('u')), e(idDe('r'))])
    expect(cartes.map((c) => c.tier)).toEqual(['l', 'r', 'u', 'c'])
  })

  it('fait passer un shiny commun devant un rare ordinaire', () => {
    const cartes = vitrine([e(idDe('r')), e(idDe('c'), true)])
    expect(cartes[0]).toMatchObject({ tier: 'c', shiny: true })
  })

  it('ne montre qu’une carte par espèce, la shiny si elle existe', () => {
    const id = idDe('r')
    const cartes = vitrine([e(id), e(id, true), e(id)])
    expect(cartes).toEqual([{ species: id, tier: 'r', shiny: true }])
  })

  it('s’arrête au nombre demandé', () => {
    const ids = Object.keys(DEX).slice(0, 9).map(Number)
    expect(vitrine(ids.map((id) => e(id)), 5)).toHaveLength(5)
  })
})

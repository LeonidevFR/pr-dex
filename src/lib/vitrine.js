import { DEX } from '../../shared/species.js'

const RANG = { l: 3, r: 2, u: 1, c: 0 }

/**
 * Les cartes qu'on expose : une par espèce, la plus rare d'abord, le shiny devant à rareté
 * égale, puis la plus récente. Un shiny commun passe avant un rare ordinaire : c'est le tirage
 * à 1/128 qu'on montre, pas l'espèce.
 */
export function vitrine(entries, n = 5) {
  const parEspece = new Map()
  for (const e of entries) {
    const deja = parEspece.get(e.species)
    if (!deja || (e.shiny && !deja.shiny) || (e.shiny === deja.shiny && e.date > deja.date)) parEspece.set(e.species, e)
  }
  const poids = (e) => RANG[DEX[e.species].tier] * 2 + (e.shiny ? 5 : 0)
  return [...parEspece.values()]
    .sort((a, b) => poids(b) - poids(a) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.species - b.species)
    .slice(0, n)
    .map((e) => ({ species: e.species, tier: DEX[e.species].tier, shiny: !!e.shiny }))
}

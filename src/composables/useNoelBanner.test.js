import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import { useNoelBanner } from './useNoelBanner.js'

describe('useNoelBanner', () => {
  it('ne s’affiche que pendant la saison', () => {
    expect(useNoelBanner({ today: '2026-12-02' }).visible.value).toBe(false)
    expect(useNoelBanner({ today: '2026-12-03' }).visible.value).toBe(true)
    expect(useNoelBanner({ today: '2027-01-07' }).visible.value).toBe(false)
  })

  const memStorage = () => {
    const m = new Map()
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
  }

  it('fermé, il ne revient pas au rechargement de la page', () => {
    const storage = memStorage()
    const b = useNoelBanner({ today: '2026-12-20', storage })
    b.dismiss()
    expect(b.visible.value).toBe(false)
    expect(useNoelBanner({ today: '2027-01-02', storage }).visible.value).toBe(false)
  })

  it('fermé une saison, il revient à la suivante', () => {
    const storage = memStorage()
    useNoelBanner({ today: '2026-12-20', storage }).dismiss()
    expect(useNoelBanner({ today: '2027-12-20', storage }).visible.value).toBe(true)
  })

  it('sans stockage utilisable, il se ferme quand même pour la page', () => {
    const storage = { getItem: () => { throw new Error() }, setItem: () => { throw new Error() } }
    const b = useNoelBanner({ today: '2026-12-20', storage })
    expect(b.visible.value).toBe(true)
    b.dismiss()
    expect(b.visible.value).toBe(false)
  })

  it('disparaît au premier lutin découvert : l’onglet Équipe prend le relais', () => {
    const discovered = ref(0)
    const b = useNoelBanner({ today: '2026-12-20', discovered })
    expect(b.visible.value).toBe(true)
    discovered.value = 1
    expect(b.visible.value).toBe(false)
  })
})

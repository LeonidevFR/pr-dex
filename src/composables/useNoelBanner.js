import { ref, computed } from 'vue'
import { noelSeasonOf } from '../../shared/noel.js'

const KEY = 'prdex.noel-banner-dismissed'

// Le stockage peut manquer ou jeter (navigation privée, données bloquées) : le bandeau se
// ferme alors pour la page, sans s'en souvenir.
const read = (storage) => { try { return storage?.getItem(KEY) } catch { return null } }
const write = (storage, v) => { try { storage?.setItem(KEY, v) } catch { /* rien à faire */ } }

/**
 * Le bandeau n'annonce l'édition qu'à ceux qui n'ont encore découvert aucun lutin : ensuite,
 * l'onglet Équipe · Noël porte la même explication. Fermé, il ne revient plus de la saison sur
 * ce navigateur ; la saison suivante le remontre. `season` force une saison (la démo, hors calendrier).
 */
export function useNoelBanner({ today, season = noelSeasonOf(today), discovered = ref(0), storage = globalThis.localStorage } = {}) {
  const dismissed = ref(season !== null && read(storage) === String(season))
  const visible = computed(() => season !== null && !dismissed.value && discovered.value === 0)
  const dismiss = () => {
    dismissed.value = true
    if (season !== null) write(storage, String(season))
  }
  return { visible, dismiss }
}

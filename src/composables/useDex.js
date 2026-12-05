import { computed, ref } from 'vue'
import { DEX, familyOf, hasEvoInFamily, CANDY_PER_CATCH } from '../../shared/species.js'
import { entryKey } from '../../shared/entry.js'

/**
 * Dérive tout l'état affichable de `catches.json` et `state.json`. Aucun effet de bord,
 * aucune écriture : c'est `useCollection` qui décide, celui-ci ne fait que déduire.
 *
 * @param {import('vue').Ref<Array>} catches — entrées écrites par l'Action, append-only
 * @param {import('vue').Ref<Object>} state  — { claimed, spent, evolutions } écrit par le front
 * @param {import('vue').Ref<Set<string>>} partis — clés des exemplaires qui ont quitté le stock :
 *   détruits à l'arène ou revendus
 * @param {import('vue').Ref<Array>} evolutions — lignes `{ id, from_species, to_species, from_key }`
 *   telles que le serveur les tient. Elles vivaient dans `state.evolutions` ; le serveur les
 *   écrit désormais, et sa clé (`evo:<id>`) remplace l'index du tableau — un identifiant
 *   attribué par la base est stable, un rang dans un tableau ne l'est pas.
 * @param {Object} [options]
 * @param {import('vue').Ref<Set<string>>} [options.fusionnes] — clés consommées par une fusion
 *   aux côtés du porteur (`stock_exits`, motif `fusion`)
 * @param {import('vue').Ref<boolean>} [options.fusionOuverte] — vrai une fois la fusion ouverte
 *   (`shared/fusion.js`) : l'évolution se paie alors en exemplaires, plus en bonbons
 */
export function useDex(catches, state, partis = ref(new Set()), evolutions = ref([]), {
  fusionnes = ref(new Set()),
  fusionOuverte = ref(false),
} = {}) {
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

  const claimedSet = computed(() => new Set(state.value.claimed))

  // `key` identifie un exemplaire précis, capture ou évolution, indépendamment de l'espèce :
  // une capture se reconnaît par sa source et son identifiant chez elle, une évolution par son
  // rang dans `state.evolutions` (append-only, donc stable). Sert à savoir quel exemplaire
  // précis a été consommé par une évolution ultérieure.
  //
  // `via` ne distingue que la provenance de l'exemplaire dans le jeu — capturé ou fabriqué par
  // une évolution. La source métier reste lisible à part, dans `source` : le front n'a jamais
  // à connaître la liste des sources pour afficher une capture.
  const keyed = computed(() =>
    catches.value.map((c) => ({ ...c, via: 'catch', key: entryKey(c.source, c.external_id) })),
  )

  const claimed = computed(() => keyed.value.filter((c) => claimedSet.value.has(c.key)).sort(byDate))

  const pending = computed(() => keyed.value.filter((c) => !claimedSet.value.has(c.key)).sort(byDate))

  // Le chromatique est hérité de la capture précise qui a évolué, identifiée par sa clé.
  // Construit par accumulation (pas de simple `.map`) : une évolution en chaîne (ex. Ivysaur →
  // Venusaur) doit pouvoir retrouver un exemplaire produit par une évolution précédente, pas
  // seulement une capture. `fromSha` reste lu pour les entrées écrites par une version
  // antérieure (avant l'introduction de `fromKey`).
  const evolved = computed(() => {
    const result = []
    for (const e of evolutions.value) {
      const pool = [...claimed.value, ...result]
      const origin = pool.find((c) => c.key === e.from_key)
      result.push({
        species: e.to_species, from: e.from_species, date: e.day,
        via: 'evo', shiny: origin?.shiny ?? false, key: `evo:${e.id}`,
      })
    }
    return result
  })

  /**
   * Ce qui peut descendre dans l'arène : les captures ouvertes ET les Pokémon obtenus par
   * évolution. Ces derniers en étaient exclus tant que le serveur cherchait l'espèce dans
   * `catches` — une exclusion que personne n'avait décidée, et qui écartait justement les plus
   * belles bêtes.
   */
  const engageables = computed(() => [...claimed.value, ...evolved.value])

  const bySpecies = computed(() => {
    const map = {}
    for (const e of [...claimed.value, ...evolved.value]) (map[e.species] ??= []).push(e)
    return map
  })

  const caughtCount = computed(() => Object.keys(bySpecies.value).length)

  // Un exemplaire consommé par une évolution ne compte plus dans le stock courant — mais
  // l'espèce reste acquise pour toujours dans `bySpecies` (le Pokédex garde ce qui a été vu,
  // même si le dernier exemplaire a servi à évoluer).
  const consumedKeys = computed(
    () => new Set([...evolutions.value.map((e) => e.from_key).filter(Boolean), ...fusionnes.value]),
  )

  /**
   * Le stock réellement disponible : ni consommé par une évolution, ni parti — détruit à
   * l'arène ou revendu.
   *
   * La destruction manquait, et le trou n'était pas qu'un compteur faux. Un exemplaire évolué
   * reçoit une clé NEUVE (`evo:0`) : on pouvait donc perdre un duel, faire évoluer le mort, et
   * ressortir avec un Pokémon plus fort portant une clé que l'arène croit vierge. La perte
   * était annulée, et récompensée.
   *
   * L'espèce et les bonbons restent acquis, eux — c'est la règle du mode : « l'exemplaire est
   * détruit, l'espèce et les bonbons sont conservés ». On perd ce qu'on avait en main, pas ce
   * qu'on a rencontré.
   */
  function availableEntries(id) {
    return (bySpecies.value[id] ?? [])
      .filter((e) => !consumedKeys.value.has(e.key) && !partis.value.has(e.key))
  }

  function copyCount(id) {
    return availableEntries(id).length
  }

  /**
   * Bonbons disponibles pour la famille de `id`. Seules les captures en produisent :
   * une évolution consomme, elle ne crédite pas.
   *
   * Fonction simple et non `computed` : un `computed` qui ne fait que renvoyer une closure
   * ne mémoïse rien — sa propre dépendance est vide. La réactivité vient des `.value` lus
   * à l'appel, que le rendu d'un template suit correctement.
   */
  function candies(id) {
    const fam = familyOf(id)
    // Dépensés : la somme des coûts des évolutions faites dans la famille. `state.spent` n'en
    // était que la valeur matérialisée, et une somme stockée finit toujours par diverger de ses
    // termes — ici elle se recalcule, donc elle ne peut plus mentir.
    const earned = claimed.value.filter((e) => familyOf(e.species) === fam).length * CANDY_PER_CATCH
    const spent = evolutions.value
      .filter((e) => familyOf(e.from_species) === fam)
      .reduce((somme, e) => somme + (DEX[e.from_species]?.cost ?? 0), 0)
    return earned - spent
  }

  // Une évolution consomme un exemplaire précis : sans stock disponible, plus de matière à
  // évoluer, même si l'espèce reste acquise et même si la famille a encore des bonbons. Une
  // fois la fusion ouverte, il en faut `DEX[id].fusion` de l'espèce, et les bonbons ne comptent
  // plus.
  function canEvolve(id) {
    const s = DEX[id]
    if (!s?.to) return false
    if (fusionOuverte.value) return copyCount(id) >= s.fusion
    if (copyCount(id) < 1) return false
    return candies(id) >= s.cost
  }

  function isDeadEnd(id) {
    return !hasEvoInFamily(id)
  }

  /**
   * Espèce jamais rencontrée : absente de `bySpecies`, donc ni capturée-ouverte ni obtenue par
   * évolution — la même définition que `caughtCount`, pour que le marqueur du rituel et le
   * compteur du rail ne puissent pas se contredire. Une capture encore en attente ne compte
   * pas : tant que le pli n'est pas ouvert, l'espèce n'a pas été vue.
   */
  function isNewSpecies(id) {
    return !bySpecies.value[id]
  }

  // Au moins une forme cible encore jamais vue : pour Évoli, il suffit qu'une des trois manque.
  function missingEvolvedForm(id) {
    const to = DEX[id]?.to
    if (!to) return false
    return (Array.isArray(to) ? to : [to]).some((t) => isNewSpecies(t))
  }

  // Grille : quelles cases capturées ont de quoi évoluer maintenant ET rapporteraient une forme
  // qui manque encore au Pokédex — pour un badge discret et le filtre « Évoluables ». Une
  // évolution déjà acquise reste faisable depuis la fiche (`canEvolve`), mais elle n'a plus rien
  // à apporter à la collection, donc rien à signaler ici.
  const evolvableIds = computed(
    () => new Set(
      Object.keys(bySpecies.value).map(Number).filter((id) => canEvolve(id) && missingEvolvedForm(id)),
    ),
  )

  return {
    claimed, pending, evolved, bySpecies, caughtCount, candies, canEvolve, isDeadEnd, evolvableIds,
    availableEntries, copyCount, isNewSpecies, consumedKeys, engageables,
  }
}

<script setup>
import { computed, ref } from 'vue'
import { TIER_VAR } from '../../shared/species.js'

const props = defineProps({
  pokedollars: { type: Number, required: true },
  shop: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  /** L'onglet ouvert : `acheter`, ou `revente` dont le contenu arrive par le slot. */
  tab: { type: String, default: 'acheter' },
  /** Le nombre d'exemplaires en trop, affiché sur l'onglet Revendre. */
  saleCount: { type: Number, default: 0 },
})
const emit = defineEmits(['buy', 'tab'])
const ONGLETS = [['acheter', 'Acheter'], ['revente', 'Revendre']]

const ARTICLE = { c: 'commune', u: 'peu commune', r: 'rare', l: 'légendaire' }

/** Le nom dit ce qu'on obtient, pas la référence du catalogue : personne n'achète un `gen2-r`. */
const nomPli = (p) => `Carte ${ARTICLE[p.tier]}${p.gen === 2 ? ' · Gen 2' : ''}`

/**
 * Un pli par palier et par génération : la carte simple et son inédite garantie sont le même
 * objet posé sur la table, à deux prix. Le catalogue peut ne proposer que l'une des deux.
 */
const plis = computed(() => {
  const parCle = new Map()
  for (const a of props.shop) {
    const cle = `${a.gen}-${a.tier}`
    if (!parCle.has(cle)) parCle.set(cle, { cle, gen: a.gen, tier: a.tier, articles: [] })
    parCle.get(cle).articles.push(a)
  }
  return [...parCle.values()]
})

/**
 * Un achat se confirme. Un pli légendaire coûte plusieurs semaines de duels et la dépense est
 * définitive : un clic de travers ne doit pas la déclencher. Le second clic dit le prix, pour
 * qu'on confirme ce qu'on paie et pas seulement qu'on a cliqué.
 */
const aConfirmer = ref(null)
const abordable = (a) => !props.busy && props.pokedollars >= a.price
function cliquer(a) {
  if (!abordable(a)) return
  if (aConfirmer.value !== a.slug) { aConfirmer.value = a.slug; return }
  aConfirmer.value = null
  emit('buy', a.slug)
}
const libelle = (a) =>
  props.pokedollars < a.price ? `il manque ${a.price - props.pokedollars} ₽`
  : aConfirmer.value === a.slug ? `Confirmer · ${a.price} ₽` : 'Acheter'
</script>

<template>
  <section class="view" @click="aConfirmer = null">
    <div class="view-head">
      <div>
        <h1 class="view-title">Boutique</h1>
      </div>
      <div class="view-totals">
        <div>
          <div class="eyebrow">En caisse</div>
          <div class="view-num gold">{{ pokedollars }} ₽</div>
        </div>
      </div>
    </div>

  <!-- On gagne et on dépense les pokédollars au même endroit : la caisse reste en tête, les
       deux usages se partagent la page en onglets. -->
  <div class="onglets" role="tablist">
    <button
      v-for="[cle, label] in ONGLETS" :key="cle" class="onglet" role="tab"
      :class="{ active: tab === cle }" :aria-selected="tab === cle" @click="emit('tab', cle)"
    >
      {{ label }}<span v-if="cle === 'revente' && saleCount" class="onglet-compte mono">{{ saleCount }}</span>
    </button>
  </div>

  <slot v-if="tab === 'revente'" />
  <div v-else class="shop">
    <div class="plis">
      <article
        v-for="p in plis" :key="p.cle" class="pli" :data-tier="p.tier" :style="{ '--tier': TIER_VAR[p.tier] }"
        :class="{ 'is-armed': p.articles.some((a) => a.slug === aConfirmer) }"
      >
        <!-- Le dos seul : la face vendrait une espèce que le tirage n'a pas encore choisie. -->
        <div class="pli-dos" aria-hidden="true" @click.stop="p.articles[0] && cliquer(p.articles[0])">
          <span class="pli-rosace"></span>
          <span class="pli-coin tl"></span><span class="pli-coin tr"></span>
          <span class="pli-coin bl"></span><span class="pli-coin br"></span>
          <span class="pli-mark"><i>PR</i>·DEX</span>
        </div>
        <h2 class="pli-nom">{{ nomPli(p) }}</h2>
        <div v-for="a in p.articles" :key="a.slug" class="pli-offre" :class="{ 'is-inedite': a.fresh }">
          <span v-if="a.fresh" class="pli-variante">Inédite garantie</span>
          <span class="pli-prix">{{ a.price }} <span class="pli-devise">₽</span></span>
          <button
            class="pli-buy" :class="{ confirming: aConfirmer === a.slug }"
            :aria-label="aConfirmer === a.slug || pokedollars < a.price ? null : `Acheter : ${nomPli(p)}${a.fresh ? ', inédite garantie' : ''}, ${a.price} ₽`"
            :disabled="busy || pokedollars < a.price" @click.stop="cliquer(a)"
          >{{ libelle(a) }}</button>
        </div>
      </article>
    </div>
    <p class="shop-avis" aria-live="polite">
      <template v-if="aConfirmer">La dépense est définitive. Clique ailleurs pour renoncer.</template>
    </p>
    <div class="shop-notes">
      <p>
        Une carte achetée se découvre comme les autres, aux mêmes cotes. Seul l’ensemble dans lequel
        elle est tirée est fixé d’avance. L’<b>inédite garantie</b> ne tire que parmi les espèces qui te manquent encore.
      </p>
      <p>
        La carte s’ouvre dès que la collecte la rapporte, en général dans la minute. Si elle
        tarde, elle t’est due : elle rejoindra ta file d’ouverture au prochain passage.
      </p>
    </div>
  </div>
  </section>
</template>

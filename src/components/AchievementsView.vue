<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import AchievementBadge from './AchievementBadge.vue'
import { ACHIEVEMENTS } from '../lib/achievements.js'
import { TIER_LABEL } from '../../shared/species.js'
import { formatDate } from '../lib/dates.js'

const props = defineProps({
  owned: { type: Object, required: true },
  counts: { type: Object, required: true },
  progress: { type: Object, required: true },
  ready: { type: Boolean, default: false },
  error: { type: String, default: null },
  // `{ code, seq }` : le succès à montrer, demandé depuis un toast. `seq` change à chaque
  // demande, pour qu'un second clic sur le même succès le remontre.
  focus: { type: Object, default: null },
  /**
   * Faux avant l'ouverture de l'arène : ses succès n'y sont pas encore. Affichés, ils se
   * liraient comme des objectifs impossibles plutôt que comme une annonce.
   */
  arenaOpen: { type: Boolean, default: true },
  /** Faux avant l'ouverture de la Gen 2 : les succès de Johto restent hors du compte. */
  gen2Open: { type: Boolean, default: true },
})
defineEmits(['retry'])

const FILTERS = [['all', 'Tous'], ['owned', 'Obtenus'], ['todo', 'En cours'], ['hidden', 'Cachés']]
const filter = ref('all')
const tier = ref(null)
const focused = ref(null)

const catalogue = computed(() => ACHIEVEMENTS.filter((a) =>
  (props.arenaOpen || a.group !== 'arena') && (props.gen2Open || a.group !== 'gen2')))
const items = computed(() => catalogue.value.map((a) => {
  const row = props.owned[a.code] ?? null
  return {
    a, row,
    state: row ? 'owned' : a.hidden ? 'hidden' : 'todo',
    players: props.counts[a.code] ?? 0,
    progress: props.progress[a.code] ?? null,
  }
}))

const newestFirst = (x, y) => (x.row.unlocked_at < y.row.unlocked_at ? 1 : x.row.unlocked_at > y.row.unlocked_at ? -1 : 0)
// Un succès caché non obtenu ne montre pas sa rareté : le filtre par rareté ne doit pas la
// trahir en le comptant.
const ofTier = (i, t) => i.state !== 'hidden' && i.a.tier === t
// « Cachés » regroupe tous les succès cachés, ceux déjà trouvés compris : on y vient voir ce
// qu'on a découvert autant que ce qu'il reste.
const ofStatus = (i, key) => key === 'all' || (key === 'hidden' ? i.a.hidden : i.state === key)
const shown = computed(() => (tier.value ? items.value.filter((i) => ofTier(i, tier.value)) : items.value))

const groups = computed(() => {
  const kept = shown.value.filter((i) => ofStatus(i, filter.value))
  return [
    ['owned', 'Obtenus', kept.filter((i) => i.state === 'owned').sort(newestFirst)],
    ['todo', 'En cours', kept.filter((i) => i.state === 'todo')],
    ['hidden', 'Cachés', kept.filter((i) => i.state === 'hidden')],
  ].filter(([, , list]) => list.length)
})

const countOf = (key) => shown.value.filter((i) => ofStatus(i, key)).length
// Sur « Cachés », le compteur dit aussi combien on en a trouvé.
const countLabel = (key) => {
  if (key !== 'hidden') return countOf(key)
  const all = shown.value.filter((i) => ofStatus(i, 'hidden'))
  return `${all.filter((i) => i.state === 'owned').length} / ${all.length}`
}
const tierCountOf = (t) => items.value.filter((i) => ofTier(i, t) && ofStatus(i, filter.value)).length
const ownedCount = computed(() => items.value.filter((i) => i.state === 'owned').length)
const byTier = computed(() =>
  ['c', 'u', 'r', 'l'].map((t) => ({ t, n: items.value.filter((i) => i.state === 'owned' && i.a.tier === t).length })))

const who = (n) => (n === 0 ? 'Personne encore' : `${n} joueur${n > 1 ? 's' : ''} l’${n > 1 ? 'ont' : 'a'}`)
const pct = (p) => `${Math.min(100, (p.current / p.target) * 100)}%`

watch(
  () => props.focus?.seq,
  async () => {
    if (!props.focus) return
    filter.value = 'all'
    tier.value = null
    focused.value = props.focus.code
    await nextTick()
    document.querySelector(`[data-code="${props.focus.code}"]`)?.scrollIntoView?.({ block: 'center' })
  },
  { immediate: true },
)
</script>

<template>
  <section class="view">
    <div class="view-head">
      <div>
        <h1 class="view-title">Succès</h1>
      </div>
    </div>

    <div v-if="error" class="board-error">
      <p>{{ error }}</p>
      <button class="btn-ghost" @click="$emit('retry')">Réessayer</button>
    </div>
    <div v-else-if="!ready" class="board-loading">Chargement…</div>

    <!-- La feuille reste en papier dans les deux thèmes : posée sur le velours, elle se lit
         comme un objet, au même titre que les cartes. -->
    <div v-else class="ach-sheet">
      <div class="ach-head">
        <h2 class="ach-title">Registre des succès</h2>
        <div class="ach-total"><b>{{ ownedCount }}</b> / {{ catalogue.length }}</div>
        <div class="ach-tiers">
          <span v-for="{ t, n } in byTier" :key="t" class="ach-tier-count" :class="`ach-t-${t}`" :title="TIER_LABEL[t]">
            <i></i>{{ n }}
          </span>
        </div>
      </div>

      <div class="ach-filters">
        <button
          v-for="[key, label] in FILTERS" :key="key" class="ach-filter" :class="{ active: filter === key }"
          :aria-pressed="filter === key" @click="filter = key"
        >{{ label }}<em>{{ countLabel(key) }}</em></button>
      </div>
      <div class="ach-filters ach-filters-tier">
        <button class="ach-filter" :class="{ active: !tier }" :aria-pressed="!tier" @click="tier = null">Toutes raretés</button>
        <button
          v-for="t in ['c', 'u', 'r', 'l']" :key="t" class="ach-filter" :class="[`ach-t-${t}`, { active: tier === t }]"
          :aria-pressed="tier === t" @click="tier = tier === t ? null : t"
        ><i></i>{{ TIER_LABEL[t] }}<em>{{ tierCountOf(t) }}</em></button>
      </div>

      <template v-for="[key, label, list] in groups" :key="key">
        <h3 class="ach-group">{{ label }}</h3>
        <ul class="ach-list">
          <li
            v-for="item in list" :key="item.a.code" class="ach-row"
            :class="[`is-${item.state}`, { focused: focused === item.a.code }]" :data-code="item.a.code"
          >
            <AchievementBadge :achievement="item.a" :state="item.state" />
            <div class="ach-text">
              <div class="ach-name">{{ item.state === 'hidden' ? 'Succès caché' : item.a.name }}</div>
              <div class="ach-desc">
                {{ item.state === 'hidden' ? 'Il se révèle le jour où tu le débloques.' : item.a.desc }}
              </div>
            </div>
            <div class="ach-when">
              <span v-if="item.state === 'owned'" class="ach-date">{{ formatDate(item.row.unlocked_at) }}</span>
              <template v-else-if="item.progress">
                <span class="ach-hand">{{ item.progress.current }} / {{ item.progress.target }}</span>
                <span class="ach-bar"><i :style="{ width: pct(item.progress) }"></i></span>
              </template>
            </div>
            <div class="ach-rarity">
              <b v-if="item.state !== 'hidden'" :class="`ach-t-${item.a.tier}`">{{ TIER_LABEL[item.a.tier] }}</b>
              <small>{{ who(item.players) }}</small>
            </div>
          </li>
        </ul>
      </template>
    </div>
  </section>
</template>

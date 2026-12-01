<script setup>
import { ArrowRight, Gem, Sparkle } from '@lucide/vue'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { DEX, TIER_LABEL, TIER_VAR, familyOf } from '../../shared/species.js'
import { spriteUrl } from '../lib/sprites.js'

const props = defineProps({
  from: { type: Number, required: true },
  to: { type: Number, required: true },
  shiny: { type: Boolean, default: false },
  // Lu par App.vue AVANT l'écriture : `evolve` inscrit l'espèce cible au dex dès l'appel,
  // donc une lecture après coup répondrait toujours « déjà à la planche » et le marqueur
  // ne s'allumerait jamais. Même piège que `isNew` du rituel, même parade.
  isNew: { type: Boolean, default: false },
  // Solde de la famille APRÈS la dépense, à l'inverse : ici on veut ce qu'il reste,
  // pas ce qui vient d'être gagné.
  // `null` une fois la fusion ouverte : les bonbons ne servent plus, la note n'en parle plus.
  candies: { type: Number, default: null },
})
defineEmits(['done'])

const target = computed(() => DEX[props.to])
const family = computed(() => DEX[familyOf(props.to)])

const nextEl = ref(null)
let focusTimer = null

// Aligné sur le retard d'apparition de `.evo-cap` dans styles.css (fadeUp … 2.4s) : donner
// le focus avant la fin de la cérémonie permettrait de l'escamoter d'un Espace pressé trop tôt.
//
// Le délai ne consulte pas `prefers-reduced-motion`, comme le rituel depuis ac68ba4 : des
// postes le forcent (réglage caché, profil durci) alors que la cérémonie, elle, joue quand
// même. Raccourcir le focus sur ce signal rendrait le bouton activable pendant une animation
// bien visible — l'Espace suivant l'escamoterait.
const CAP_DELAY = 2400

onMounted(() => { focusTimer = setTimeout(() => nextEl.value?.focus(), CAP_DELAY) })
onUnmounted(() => clearTimeout(focusTimer))
</script>

<template>
  <div class="evostage" :style="{ '--tier': TIER_VAR[target.tier] }">
    <div class="evo-frame">
      <div class="evo-glow"></div>
      <img class="evo-from" :src="spriteUrl(from, shiny)" :alt="DEX[from].name">
      <img class="evo-to" :src="spriteUrl(to, shiny)" :alt="target.name">
    </div>
    <div class="evo-cap">
      <div v-if="shiny" class="reveal-banner"><Sparkle :size="13" fill="currentColor" aria-hidden="true" />Shiny<Sparkle :size="13" fill="currentColor" aria-hidden="true" /></div>
      <div v-else-if="target.tier === 'l'" class="reveal-banner"><Gem :size="13" aria-hidden="true" />Légendaire<Gem :size="13" aria-hidden="true" /></div>
      <div v-else class="reveal-banner">Évolution</div>
      <div class="reveal-name">{{ DEX[from].name }}<span class="sr-only"> devient </span><ArrowRight class="reveal-arrow" aria-hidden="true" />{{ target.name }}</div>
      <div class="reveal-tags">
        <span v-if="isNew" class="chip new-chip">Nouveau</span>
        <span class="chip">{{ TIER_LABEL[target.tier] }}</span>
        <span v-if="shiny" class="chip shiny-chip"><Sparkle :size="11" fill="currentColor" aria-hidden="true" />Shiny</span>
      </div>
      <div class="reveal-note mono">
        {{ isNew ? 'Nouveau dans ton Pokédex' : 'Déjà dans ton Pokédex' }}<template v-if="candies !== null"> ·
        il reste {{ candies }} bonbon{{ candies > 1 ? 's' : '' }} <b>{{ family.name }}</b></template>
      </div>
      <button ref="nextEl" class="next-btn" style="margin-top:20px" @click="$emit('done')">Voir la collection</button>
    </div>
  </div>
</template>

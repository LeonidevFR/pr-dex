<script setup>
import { ref, watch } from 'vue'
import SeasonBadge from './SeasonBadge.vue'
import { seasonLabel } from '../../shared/arena-economy.js'

const props = defineProps({
  client: { type: Object, default: null },
  /** Les saisons closes, avec leur podium : `{ season, podium: [{ user_id, rank }] }`. */
  seasons: { type: Array, default: () => [] },
  userId: { type: String, default: '' },
})

/**
 * Le classement du moment repart de zéro et ne porte plus les noms des podiums passés : chaque
 * saison close relit donc le sien. Une lecture qui échoue laisse la saison sans noms plutôt que
 * de la retirer, le podium lui-même étant déjà là.
 */
const noms = ref({})
watch(() => props.seasons.map((s) => s.season).join(), async () => {
  const lus = await Promise.all(props.seasons.map(async (s) => {
    try { return [s.season, (await props.client?.readSeasonLeaderboard(s.season)) ?? []] } catch { return [s.season, []] }
  }))
  noms.value = Object.fromEntries(lus.map(([season, board]) => [season, Object.fromEntries(board.map((l) => [l.user_id, l.login]))]))
}, { immediate: true })

const podium = (s) => [...(s.podium ?? [])].sort((a, b) => a.rank - b.rank)
const ordinal = (n) => (n === 1 ? '1er' : `${n}e`)
</script>

<template>
  <div class="sect">
    <div class="eyebrow sect-h"><span>Saisons passées</span></div>
    <p v-if="!seasons.length" class="muted">
      C’est la première saison. Son podium s’inscrira ici à la clôture.
    </p>
    <ul v-else class="passees">
      <li v-for="s in seasons" :key="s.season" class="passee">
        <SeasonBadge :season="s.season" :rank="0" :size="52" />
        <b class="passee-nom">{{ seasonLabel(s.season) }}</b>
        <ol class="passee-podium">
          <li v-for="p in podium(s)" :key="p.rank" :class="{ me: p.user_id === userId }">
            <span class="passee-rang">{{ ordinal(p.rank) }}</span>
            {{ p.user_id === userId ? 'toi' : (noms[s.season]?.[p.user_id] ?? 'un joueur') }}
          </li>
        </ol>
      </li>
    </ul>
  </div>
</template>

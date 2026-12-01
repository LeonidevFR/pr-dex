<script setup>
import { computed } from 'vue'
import SeasonBadge from './SeasonBadge.vue'
import { REWARD, seasonLabel } from '../../shared/arena-economy.js'

const props = defineProps({
  /** Le classement de la saison en cours : `{ user_id, slug, login, avatar_url, points, rank }`. */
  leaderboard: { type: Array, default: () => [] },
  userId: { type: String, default: '' },
  season: { type: String, default: '' },
})
defineEmits(['profile', 'me'])

/**
 * La saison en cours : trois marches, puis ceux qui les visent.
 *
 * Le badge est posé au-dessus des marches parce que c'est lui qu'on joue : les trois premiers
 * l'emportent à la clôture, et les points, eux, repartent de zéro.
 */
// La première marche au centre, comme sur un vrai podium : deuxième, premier, troisième.
// Des ex aequo partagent leur marche, et la suivante reste vide : deux premiers, pas de deuxième.
// C'est le rang de la base, celui que la clôture applique aux badges et aux primes.
const marches = computed(() => [2, 1, 3].map((rank) => {
  const joueurs = props.leaderboard.filter((l) => l.rank === rank)
  const prise = !joueurs.length && props.leaderboard.filter((l) => l.rank < rank).length >= rank
  return { rank, joueurs, prise }
}))
const suite = computed(() => props.leaderboard.filter((l) => l.rank > 3))
const ordinal = (n) => (n === 1 ? '1er' : `${n}e`)

const moi = computed(() => props.leaderboard.find((l) => l.user_id === props.userId) ?? null)

/**
 * Ce qu'il faut atteindre pour un badge : les points du troisième. Un classement dit où l'on
 * est ; il ne dit pas ce qu'il reste à faire, et c'est pourtant la seule question qu'on se pose
 * en le regardant.
 */
// Le dernier rang du podium n'est pas toujours le troisième : des ex aequo peuvent le sauter.
const coupe = computed(() => {
  const podium = props.leaderboard.filter((l) => l.rank <= 3)
  return podium.length >= 3 ? Math.min(...podium.map((l) => l.points)) : null
})

const retard = computed(() => {
  if (!moi.value || !coupe.value || moi.value.rank <= 3) return null
  return coupe.value - moi.value.points
})
</script>

<template>
  <div class="sect">
    <p v-if="!leaderboard.length" class="muted">
      Personne n’a encore marqué. Le premier duel gagné ouvre le classement.
    </p>

    <template v-else>
      <div class="podium-scene">
      <ol class="podium">
        <li
          v-for="m in marches" :key="m.rank" class="podium-marche"
          :class="[`rang-${m.rank}`, { libre: !m.joueurs.length }]"
        >
          <!--
            `slug` adresse la fiche, `login` la nomme : les deux coïncident pour un dev, et
            diffèrent pour un testeur venu de Slack. Sa propre marche mène à « Ma fiche », pas à
            /profile/soi : cette page-là est la vue d'un tiers.
          -->
          <component
            :is="j.slug ? 'button' : 'div'" v-for="j in m.joueurs" :key="j.user_id"
            class="podium-joueur" :class="{ 'podium-voir': j.slug, me: j.user_id === userId }"
            :title="j.slug ? (j.user_id === userId ? 'Voir ta fiche' : `Voir la fiche de ${j.login}`) : null"
            @click="j.slug && $emit(j.user_id === userId ? 'me' : 'profile', j.slug)"
          >
            <img v-if="j.avatar_url" class="podium-avatar" :src="j.avatar_url" alt="">
            <span v-else class="podium-avatar">{{ (j.login ?? '?')[0].toUpperCase() }}</span>
            <span class="podium-nom">{{ j.login ?? 'inconnu' }}<i v-if="j.user_id === userId"> · toi</i></span>
            <span class="podium-points"><b>{{ j.points }}</b> points</span>
          </component>
          <div v-if="!m.joueurs.length" class="podium-joueur">
            <span class="podium-nom">{{ m.prise ? 'Ex æquo' : 'Marche libre' }}</span>
          </div>
          <div class="podium-socle"><span>{{ ordinal(m.rank) }}</span></div>
        </li>
      </ol>
      <div class="podium-enjeu">
        <SeasonBadge v-if="season" :season="season" :rank="0" :size="72" />
        <p>
          <b>Le badge de la {{ seasonLabel(season) }}</b>
          Les trois premiers l’emportent à la clôture. Une saison ne se rejoue pas.
        </p>
      </div>
      </div>

      <table v-if="suite.length" class="board-table podium-suite">
        <thead>
          <tr>
            <th class="board-rank">Rang</th>
            <th class="board-who">Joueur</th>
            <th>Points</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in suite" :key="l.user_id" :class="{ me: l.user_id === userId }">
            <td class="board-rank">{{ l.rank }}</td>
            <td class="board-who">
              <component
                :is="l.slug ? 'button' : 'span'" class="board-who-in"
                :class="{ 'saison-voir': l.slug }"
                :title="l.slug ? (l.user_id === userId ? 'Voir ta fiche' : `Voir la fiche de ${l.login}`) : null"
                @click="l.slug && $emit(l.user_id === userId ? 'me' : 'profile', l.slug)"
              >
                <img v-if="l.avatar_url" class="board-avatar" :src="l.avatar_url" alt="">
                <span v-else class="board-avatar">{{ (l.login ?? '?')[0].toUpperCase() }}</span>
                <span class="board-login">{{ l.login ?? 'inconnu' }}</span>
              </component>
            </td>
            <td class="lead">{{ l.points }}</td>
          </tr>
        </tbody>
      </table>

      <!-- Ce qu'il reste à faire, et non seulement où l'on est. -->
      <p v-if="retard" class="muted podium-note">
        Il te manque <b>{{ retard }} point{{ retard > 1 ? 's' : '' }}</b> pour la troisième
        marche. Un duel gagné sur un enjeu rare en rapporte {{ REWARD.r.points }}.
      </p>
      <p v-else-if="moi && moi.rank <= 3" class="muted podium-note">
        Tu es sur le podium. Rien n’est acquis avant la clôture : les points continuent de
        bouger jusqu’au dernier jour.
      </p>
    </template>
  </div>
</template>

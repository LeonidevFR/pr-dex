<script setup>
import { computed, ref } from 'vue'
import SeasonBoard from './SeasonBoard.vue'
import PastSeasons from './PastSeasons.vue'
import TeamBoard from './TeamBoard.vue'
import { rankPlayers, teamTotals } from '../lib/leaderboard.js'
import { useLeaderboardRows } from '../composables/useLeaderboardRows.js'
import { daysLeftInSeason, seasonBounds, seasonLabel } from '../../shared/arena-economy.js'
import { DEX, TIER_VAR } from '../../shared/species.js'
import { spriteUrl } from '../lib/sprites.js'

const props = defineProps({
  client: { type: Object, default: null },
  today: { type: String, required: true },
  userId: { type: String, default: '' },
  /** La dernière saison close et son classement, rappelée une semaine après sa clôture. */
  lastSeason: { type: Object, default: null },
  /** Le classement de la saison en cours. Vide tant que l'arène n'a pas ouvert. */
  leaderboard: { type: Array, default: () => [] },
  season: { type: String, default: '' },
  /** Faux avant le 1er décembre : il n'y a alors qu'un classement à montrer. */
  arenaOpen: { type: Boolean, default: false },
  /** Les saisons closes, avec leur podium. */
  seasons: { type: Array, default: () => [] },
  /** L'onglet ouvert : `saison` ou `collection`. Sans arène, il n'y a que la collection. */
  tab: { type: String, default: 'collection' },
})
defineEmits(['profile', 'me', 'tab'])

const ONGLETS = [['collection', 'Collection'], ['saison', 'Saison']]
const onglet = computed(() => (props.arenaOpen ? props.tab : 'collection'))
const restants = computed(() => (props.season ? daysLeftInSeason(props.season) : 0))
const passees = computed(() => [...props.seasons].sort((a, b) => (a.season < b.season ? 1 : -1)))

// Plusieurs dizaines de silhouettes poussaient tout le reste hors de l'écran : une rangée
// suffit à dire ce qui manque, le reste se déplie.
const APERCU = 7
const toutes = ref(false)

/**
 * Les classements : les mêmes personnes, sur deux mesures.
 *
 * Elles ont partagé une seule page, la saison rangée sous les statistiques de collection. Les
 * points de duel repartent de zéro tous les deux mois et ne concernent que ceux qui jouent : ils
 * ont leur onglet, en second : la collection, que tout le monde remplit, ouvre la page.
 *
 * Tant que l'arène est fermée il n'y a qu'une mesure, et la page n'a donc pas d'onglets.
 */

/**
 * La lecture vit ici et non dans le tableau : les totaux de l'en-tête sortent des mêmes lignes
 * que lui, et deux blocs qui liraient chacun pour soi feraient deux requêtes pour une réponse.
 */
const { rows, loading, error, load } = useLeaderboardRows(props.client)
const MEDALS = ['🥇', '🥈', '🥉']
const RAPPEL_JOURS = 7
const bandeau = computed(() => {
  const s = props.lastSeason
  if (!s) return null
  const fin = seasonBounds(s.season).end
  const depuis = (new Date(`${props.today}T12:00:00`) - fin) / 86_400_000
  if (depuis < 0 || depuis > RAPPEL_JOURS) return null
  const nom = (id) => s.board?.find((r) => r.user_id === id)?.login ?? 'un joueur'
  const podium = [...(s.podium ?? [])].sort((a, b) => a.rank - b.rank)
    .map((p) => `${MEDALS[p.rank - 1]} ${nom(p.user_id)}`)
  return { titre: `${seasonLabel(s.season)} terminée`, podium }
})

const players = computed(() => (rows.value ? rankPlayers(rows.value, props.today) : []))
const totals = computed(() => (rows.value ? teamTotals(rows.value, props.today) : null))
</script>

<template>
  <section class="view">
    <div class="view-head">
      <div>
        <h1 class="view-title">Classements</h1>
      </div>
      <div v-if="onglet === 'saison'" class="view-totals">
        <div data-total="season"><div class="eyebrow">En cours</div><div class="view-num gold">{{ seasonLabel(season) }}</div></div>
        <div data-total="days"><div class="eyebrow">Jour{{ restants > 1 ? 's' : '' }} restant{{ restants > 1 ? 's' : '' }}</div><div class="view-num">{{ restants }}</div></div>
      </div>
      <div v-else-if="totals" class="view-totals">
        <div data-total="collective"><div class="eyebrow">Pokédex collectif</div><div class="view-num">{{ totals.collective }} <small>/ 151</small></div></div>
        <div data-total="opened"><div class="eyebrow">Cartes retournées</div><div class="view-num">{{ totals.opened }}</div></div>
        <div data-total="shiny"><div class="eyebrow">Shiny</div><div class="view-num gold">{{ totals.shiny }} <small>/ 151</small></div></div>
      </div>
    </div>

    <div v-if="arenaOpen" class="onglets" role="tablist">
      <button
        v-for="[cle, label] in ONGLETS" :key="cle" class="onglet" role="tab"
        :class="{ active: onglet === cle }" :aria-selected="onglet === cle" @click="$emit('tab', cle)"
      >
        {{ label }}
      </button>
    </div>

    <template v-if="onglet === 'saison'">
      <div v-if="bandeau" class="season-banner" role="status">
        <b>{{ bandeau.titre }}</b>
        <span v-for="p in bandeau.podium" :key="p">{{ p }}</span>
      </div>
      <SeasonBoard
        :leaderboard="leaderboard" :user-id="userId" :season="season"
        @profile="$emit('profile', $event)" @me="$emit('me')"
      />
      <PastSeasons :client="client" :seasons="passees" :user-id="userId" />
    </template>

    <template v-else>
      <TeamBoard :players="players" :loading="loading" :error="error" @retry="load" />

      <!-- Un objectif d'équipe, pas un score. Pas de spoiler : la grille de chacun montre déjà
           les 151 silhouettes, celle-ci ne dit que lesquelles restent éteintes chez tout le monde. -->
      <section v-if="totals" class="team-missing" data-section="missing">
        <h2 v-if="totals.missing.length" class="team-missing-title">
          {{ totals.missing.length }} espèce{{ totals.missing.length > 1 ? 's' : '' }} que personne n'a encore vue{{ totals.missing.length > 1 ? 's' : '' }}
        </h2>
        <h2 v-else class="team-missing-title">L'équipe a vu les 151 espèces.</h2>
        <ul v-if="totals.missing.length" class="missing-grid">
          <li v-for="id in (toutes ? totals.missing : totals.missing.slice(0, APERCU))" :key="id" class="missing-item">
            <img :src="spriteUrl(id)" alt="" loading="lazy">
            <span class="missing-no mono">{{ String(id).padStart(3, '0') }}</span>
            <span class="missing-name"><span class="board-dot" :style="{ background: TIER_VAR[DEX[id].tier] }"></span>{{ DEX[id].name }}</span>
          </li>
        </ul>
        <button v-if="totals.missing.length > APERCU" class="btn-ghost missing-plus" :aria-expanded="toutes" @click="toutes = !toutes">
          {{ toutes ? 'Replier' : `Voir les ${totals.missing.length} espèces` }}
        </button>
      </section>
    </template>
  </section>
</template>

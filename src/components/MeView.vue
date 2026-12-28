<script setup>
import { computed } from 'vue'
import SeasonBadge from './SeasonBadge.vue'
import PodiumShelf from './PodiumShelf.vue'
import PokeCard from './PokeCard.vue'
import { myStats } from '../lib/leaderboard.js'
import { TIER_VAR } from '../../shared/species.js'
import { useLeaderboardRows } from '../composables/useLeaderboardRows.js'
import { daysLeftInSeason, seasonLabel } from '../../shared/arena-economy.js'

const props = defineProps({
  client: { type: Object, required: true },
  today: { type: String, required: true },
  userId: { type: String, default: '' },
  /** Ce que l'arène sait de soi : caisse, crédits, stock, pertes, ventes. */
  prive: { type: Object, default: null },
  /** Ses propres victoires et défaites, telles que la vue publique les rend. */
  fiche: { type: Object, default: null },
  seasons: { type: Array, default: () => [] },
  points: { type: Number, default: 0 },
  season: { type: String, default: '' },
  rank: { type: Number, default: 0 },
  /** Faux avant le 1er décembre : il n'y a alors rien d'arène à montrer. */
  arenaOpen: { type: Boolean, default: false },
  /** Les cartes exposées en tête, déjà choisies : `{ species, tier, shiny }`. */
  cartes: { type: Array, default: () => [] },
  /** 'fiche' ou 'succes' : l'onglet est dans l'adresse, pour qu'un toast puisse y mener. */
  tab: { type: String, default: 'fiche' },
  /** Succès débloqués pas encore montrés : la pastille de l'onglet. */
  succesBadge: { type: Number, default: 0 },
})

defineEmits(['species', 'tab'])

const ONGLETS = [['fiche', 'Fiche'], ['succes', 'Succès']]

/**
 * Tout ce qui parle de soi, sur un écran.
 *
 * Il y en avait deux : « Statistiques », qui comptait la collection, et « Fiche », qui comptait
 * l'arène — chacune montrant une moitié de la même personne, dans deux quartiers différents.
 * On allait donc dans deux endroits pour répondre à une seule question.
 *
 * L'étagère des podiums y était même dessinée deux fois, par deux calculs distincts.
 *
 * Avant l'ouverture de l'arène, il ne reste que la collection : la page se réduit d'elle-même
 * plutôt que d'annoncer des caisses vides et des duels qu'on ne peut pas jouer.
 */
const { rows, loading, error, load } = useLeaderboardRows(props.client)
const stats = computed(() => (rows.value ? myStats(rows.value, props.today) : null))

const fmtPct = (n) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`

const restants = computed(() => (props.season ? daysLeftInSeason(props.season) : 0))

/**
 * Le palmarès d'arène, sans caviardage : on est chez soi. C'est toute la différence avec la
 * fiche publique d'un collègue, qui montre les mêmes cases avec des barres à la place des
 * chiffres — et c'est pourquoi les deux écrans ne sont plus le même composant.
 */
const groupes = computed(() => {
  const d = props.fiche ?? {}
  const p = props.prive ?? {}
  return [
    {
      nom: 'En main',
      cases: [
        // « Exemplaires » tout court doublait « Cartes retournées », juste en dessous, dont il ne
        // diffère que par les exemplaires perdus et vendus. Ce chiffre-ci est celui qu'on peut
        // engager en duel, et c'est à ce titre qu'on le lit.
        { v: p.copies ?? 0, l: 'Exemplaires disponibles' },
        { v: `${p.pokedollars ?? 0} ₽`, l: 'Pokédollars' },
        // « Crédits » tout court se lisait comme des plis à ouvrir. Ce sont des engagements
        // d'arène : un par jour ouvré, cinq au plus, perdus le dimanche soir.
        { v: p.credits ?? 0, l: 'Crédits d’arène' },
      ],
    },
    { nom: 'Duels', cases: [{ v: d.wins ?? 0, l: 'Duels gagnés' }, { v: d.losses ?? 0, l: 'Perdus' }] },
    {
      nom: 'Partis',
      cases: [
        { v: p.destroyed ?? 0, l: 'Exemplaires perdus' },
        // Vendu n'est pas perdu : l'un est une défaite, l'autre une décision — et celle-ci a
        // rapporté quelque chose, qu'on affiche avec elle.
        { v: p.sold ?? 0, l: p.soldTotal ? `Revendus · ${p.soldTotal} ₽` : 'Revendus' },
      ],
    },
  ]
})
</script>

<template>
  <section class="view">
    <div class="view-head">
      <div>
        <h1 class="view-title">Ma fiche</h1>
      </div>
      <div v-if="arenaOpen" class="view-totals">
        <div>
          <div class="eyebrow">Points · {{ seasonLabel(season) }}</div>
          <div class="view-num gold">{{ points }}</div>
        </div>
        <div v-if="rank">
          <div class="eyebrow">Ton rang</div>
          <div class="view-num">{{ rank }}<small>{{ rank === 1 ? 'er' : 'e' }}</small></div>
        </div>
        <div>
          <div class="eyebrow">Jour{{ restants > 1 ? 's' : '' }} restant{{ restants > 1 ? 's' : '' }}</div>
          <div class="view-num">{{ restants }}</div>
        </div>
      </div>
    </div>

    <div class="onglets" role="tablist">
      <button
        v-for="[cle, label] in ONGLETS" :key="cle" class="onglet" role="tab"
        :class="{ active: tab === cle }" :aria-selected="tab === cle" @click="$emit('tab', cle)"
      >
        {{ label }}<span v-if="cle === 'succes' && succesBadge" class="onglet-compte mono">{{ succesBadge }}</span>
      </button>
    </div>

    <slot v-if="tab === 'succes'" name="succes" />

    <template v-else>
    <div v-if="cartes.length" class="sect">
      <div class="eyebrow sect-h"><span>Tes plus belles cartes</span></div>
      <ul class="vitrine">
        <li v-for="c in cartes" :key="c.species" class="pkc-stage vitrine-carte">
          <PokeCard :species-id="c.species" :tier="c.tier" :shiny="c.shiny" @activate="$emit('species', c.species)" />
        </li>
      </ul>
    </div>

    <!-- Ce sont les chiffres qui bougent tous les jours ; ceux de la collection se consultent de temps en temps. -->
    <div v-if="arenaOpen" class="sect">
      <div class="eyebrow sect-h"><span>Arène</span></div>
      <div class="prof-groupes">
        <div v-for="g in groupes" :key="g.nom" class="prof-groupe">
          <h3>{{ g.nom }}</h3>
          <div class="prof-cases">
            <div v-for="c in g.cases" :key="c.l" class="prof-case">
              <b>{{ c.v }}</b>
              <span>{{ c.l }}</span>
            </div>
          </div>
        </div>
      </div>
      <p class="muted">
        Ta caisse, tes crédits, tes pertes et tes ventes ne figurent dans aucune vue publique.
        Le reste se lit au classement, le nombre d’exemplaires compris : sa colonne
        <b>Cartes</b> le publie pour tout le monde.
      </p>
    </div>

    <div v-if="loading" class="board-loading">Chargement…</div>
    <div v-else-if="error" class="board-error">
      <p>{{ error }}</p>
      <button class="btn-ghost" @click="load">Réessayer</button>
    </div>
    <p v-else-if="!stats" class="board-empty">Retourne une carte pour voir tes stats.</p>

    <div v-else class="sect">
      <div class="eyebrow sect-h"><span>Collection</span></div>
      <div class="prof-cases">
        <div class="prof-chiffre" data-stat="opened"><b>{{ stats.opened }}</b><span>Cartes retournées</span></div>
        <div class="prof-chiffre" data-stat="species"><b>{{ stats.species }}<small> / 151</small></b><span>Espèces</span></div>
        <div class="prof-chiffre" data-stat="shiny">
          <b>{{ stats.shiny.species }}<small> / 151</small></b>
          <span>Shiny · {{ stats.shiny.copies }} carte{{ stats.shiny.copies > 1 ? 's' : '' }}</span>
        </div>
        <div class="prof-chiffre" data-stat="evolved"><b>{{ stats.evolved }}</b><span>Pokémon évolués</span></div>
      </div>
      <div class="rarete" aria-hidden="true">
        <i v-for="t in stats.tiers" :key="t.tier" :style="{ flexGrow: t.count, background: TIER_VAR[t.tier] }"></i>
      </div>
      <ul class="rarete-legende">
        <li v-for="t in stats.tiers" :key="t.tier" :data-stat="'tier-' + t.tier">
          <span class="board-dot" :style="{ background: TIER_VAR[t.tier] }"></span>{{ t.label }}
          <b>{{ t.count }}</b> <small>{{ fmtPct(t.pct) }}</small>
        </li>
      </ul>
    </div>

    <!--
      Le badge en jeu : c'est ce que la saison met sur la table, et le savoir change la façon de
      la jouer. Sans rang, puisqu'il n'est encore à personne.
    -->
    <template v-if="arenaOpen">
      <div class="sect">
        <div class="eyebrow sect-h"><span>Badge de la saison</span></div>
        <div class="saison-prix">
          <SeasonBadge :season="season" :rank="0" :size="84" />
          <p class="muted">
            Les trois premiers l’épinglent ici à la clôture. Il change à chaque saison, et une
            saison ne se rejoue pas.
          </p>
        </div>
      </div>

      <PodiumShelf :seasons="seasons" :user-id="userId" />
    </template>
    </template>
  </section>
</template>

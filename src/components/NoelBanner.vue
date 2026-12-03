<script setup>
import { Gift, X } from '@lucide/vue'
defineEmits(['dismiss'])
</script>

<template>
  <!-- Annonce l’édition sans la dévoiler : le détail (lutins, booster du 25) se découvre en jouant, puis dans l’onglet Équipe · Noël. -->
  <div class="banner invite noel-banner">
    <Gift class="bico" :size="16" aria-hidden="true" />
    <div class="invite-copy">
      <span class="bt">Édition Noël, jusqu’au 6 janvier.</span>
      Quelques surprises se sont glissées dans les boosters. Ouvre l’œil.
    </div>
    <button class="invite-x" aria-label="Fermer le bandeau" @click="$emit('dismiss')"><X :size="16" aria-hidden="true" /></button>
  </div>
</template>

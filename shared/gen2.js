/**
 * La Gen 2 arrive d'un bloc au début de la saison 2 : étagère, articles de boutique, succès de
 * Johto et tirage des PR. `day` est un jour `AAAA-MM-JJ` à l'heure de Paris (`parisDay`), ou la
 * date d'une carte pour le tirage : une PR mergée la veille reste tirée dans la Gen 1, même
 * capturée le jour J.
 *
 * Le serveur tient la même date dans `gen2_opening`, qui refuse l'achat d'un article Gen 2 avant.
 */
export const GEN2_OPENS = '2027-02-01'
export const gen2Open = (day) => !!day && day >= GEN2_OPENS

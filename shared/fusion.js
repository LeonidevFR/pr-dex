/**
 * La fusion remplace les bonbons au début de la saison 2 : quatre exemplaires d'une espèce, choisis
 * par le joueur, donnent un exemplaire de son évolution (`DEX[id].fusion` en donne le nombre).
 * Elle s'annonce à sa sortie et pas avant : connue pendant la saison 1, elle aurait poussé à garder
 * ses doublons plutôt qu'à les revendre (spec-fusion-echange.md, § 6).
 *
 * `day` est un jour `AAAA-MM-JJ` à l'heure de Paris (`parisDay`). Le serveur tient la même date
 * dans `fusion_opening` : avant, `dex_fuse` refuse ; après, c'est `dex_evolve` qui refuse.
 */
export const FUSION_OPENS = '2027-02-01'
export const fusionOpen = (day) => !!day && day >= FUSION_OPENS

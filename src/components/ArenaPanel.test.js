import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ArenaPanel from './ArenaPanel.vue'

const exemplaire = (key, species, shiny = false) => ({ key, species, shiny })

const monter = (props = {}) => mount(ArenaPanel, {
  props: {
    credits: 3,
    pokedollars: 250,
    challenges: [],
    engageable: [exemplaire('github:a', 6), exemplaire('github:b', 25)],
    myOpen: [],
    levelOf: (k) => (k === 'github:a' ? 4 : 1),
    formOfKey: () => ({ name: 'Normal', factor: 1 }),
    ...props,
  },
})

describe('ArenaPanel', () => {
  it('annonce les engagements restants et le portefeuille', () => {
    const w = monter()
    expect(w.text()).toContain('3')
    expect(w.text()).toContain('Engagements')
    expect(w.text()).toContain('250')
    expect(w.text()).toContain('₽')
  })

  // Faire disparaître la liste donnait un écran qui semblait cassé alors qu'il appliquait une
  // règle : on la garde visible, désactivée, avec l'explication à côté.
  it('garde la liste visible mais inerte quand il ne reste aucun engagement', () => {
    const w = monter({ credits: 0 })
    expect(w.text()).toContain('un par jour ouvré')
    expect(w.findAll('.especes .specimen')).toHaveLength(2)
    expect(w.find('.especes .specimen').attributes('disabled')).toBeDefined()
  })

  it('propose d’engager chaque exemplaire disponible, avec son niveau', () => {
    const w = monter()
    const choix = w.findAll('.especes .specimen')
    expect(choix).toHaveLength(2)
    expect(choix[0].text()).toContain('Dracaufeu')
    expect(choix[0].text()).toContain('niv. 4')
  })

  // Rien ne part tant qu'on n'a pas confirmé : le clic sur un Pokémon choisit, il n'engage pas.
  it('ne déclenche rien au simple choix d’un exemplaire', async () => {
    const w = monter()
    await w.findAll('.especes .specimen')[0].trigger('click')
    expect(w.emitted('engage')).toBeUndefined()
  })

  // La barre d'action est collée au bas du panneau : posée à la suite d'une grille défilante,
  // elle sortait de l'écran juste après le clic qui l'avait fait apparaître.
  it('rappelle l’enjeu dans la barre d’action, sans quitter l’écran', async () => {
    const w = monter()
    await w.findAll('.especes .specimen')[0].trigger('click')
    const barre = w.find('.table-jeu')
    expect(barre.exists()).toBe(true)
    expect(barre.text()).toContain('Dracaufeu')
    expect(barre.text()).toContain('est détruit')
  })

  it('pose la mise sur une table, face à une carte cachée, avec ce que son palier met en jeu', async () => {
    const w = monter()
    await w.findAll('.especes .specimen')[0].trigger('click')
    const table = w.find('.table-jeu')
    expect(table.find('.table-carte').exists()).toBe(true)
    expect(table.find('.table-dos').exists()).toBe(true)
    // Dracaufeu est rare : 250 ₽ et 25 points au plus contre un joueur, 50 ₽ contre l'ordinateur.
    expect(table.find('.table-enjeu').text()).toContain('250 ₽')
    expect(table.find('.table-enjeu').text()).toContain('25 points')
    expect(table.find('.table-enjeu').text()).toContain('50 ₽')
    await table.findAll('button').find((b) => b.text() === 'Changer de Pokémon').trigger('click')
    expect(w.find('.table-jeu').exists()).toBe(false)
    expect(w.findAll('.especes .specimen')).toHaveLength(2)
  })

  it('cherche, filtre par rareté et trie la main sans rien écarter d’office', async () => {
    const w = monter()
    expect(w.findAll('.especes .specimen').map((v) => v.text())).toEqual([expect.stringContaining('Dracaufeu'), expect.stringContaining('Pikachu')])
    await w.find('.tray-search').setValue('pika')
    expect(w.findAll('.especes .specimen')).toHaveLength(1)
    await w.find('.tray-search').setValue('')
    await w.findAll('.tier-chip').find((c) => c.text() === 'Légendaire').trigger('click')
    expect(w.findAll('.especes .specimen')).toHaveLength(0)
    await w.findAll('button').find((b) => b.text() === 'Tout montrer').trigger('click')
    await w.find('.board-tri select').setValue('numero')
    expect(w.findAll('.especes .specimen')[0].text()).toContain('Dracaufeu')
    await w.find('.board-tri select').setValue('nom')
    expect(w.findAll('.especes .specimen')[0].text()).toContain('Dracaufeu')
  })

  it('poste un défi avec l’exemplaire choisi', async () => {
    const w = monter()
    await w.findAll('.especes .specimen')[0].trigger('click')
    await w.find('.btn-solid').trigger('click')
    expect(w.emitted('engage')[0]).toEqual(['github:a', false])
  })

  it('n’engage rien tant qu’aucun exemplaire n’est retenu', async () => {
    const w = monter({
      engageable: [exemplaire('github:a', 6), exemplaire('github:a2', 6)],
    })
    await w.find('.especes .specimen').trigger('click')
    expect(w.find('.btn-solid').exists()).toBe(false)
  })

  it('affronte l’ordinateur avec le même exemplaire', async () => {
    const w = monter()
    await w.findAll('.especes .specimen')[1].trigger('click')
    await w.findAll('.btn-ghost').find((b) => b.text().includes('ordinateur')).trigger('click')
    expect(w.emitted('engage')[0]).toEqual(['github:b', true])
  })

  // Les deux mises se révèlent en même temps : on choisit la sienne avant de savoir contre qui,
  // et jamais après avoir vu celle d'en face.
  it('n’affiche jamais la mise d’un défi ouvert', () => {
    const w = monter({ challenges: [{ id: 7, login: 'bob-dev', created_at: 'x' }] })
    expect(w.find('.defi').text()).toContain('bob-dev te défie')
    expect(w.find('.defi').text()).toContain('reste caché')
  })

  it('relever un défi demande d’abord le Pokémon qu’on lui oppose', async () => {
    const w = monter({ challenges: [{ id: 7, login: 'bob-dev', created_at: 'x' }] })
    await w.find('.defi-btn').trigger('click')
    expect(w.emitted('accept')).toBeUndefined()
    expect(w.find('.defi-rappel').text()).toContain('Tu relèves le défi de bob-dev')
    expect(w.find('.defi-btn').text()).toBe('Choisi')
  })

  it('relève un défi une fois la mise choisie', async () => {
    const w = monter({ challenges: [{ id: 7, login: 'bob-dev', created_at: 'x' }] })
    await w.find('.defi-btn').trigger('click')
    await w.findAll('.especes .specimen')[0].trigger('click')
    await w.findAll('.table-jeu button').find((b) => b.text() === 'Relever le défi de bob-dev').trigger('click')
    expect(w.emitted('accept')[0]).toEqual([7, 'github:a'])
    expect(w.find('.defi-rappel').exists()).toBe(false)
  })

  // On ne peut pas se battre contre soi-même : son propre défi est rappelé à part, avec sa mise,
  // que l'on est seul à voir.
  it('sort son propre défi de la liste des défis relevables', () => {
    const w = monter({
      challenges: [{ id: 7, login: 'leonard', created_at: 'x' }],
      myOpen: [{ id: 7, challenger_key: 'github:a', species: 6 }],
    })
    expect(w.findAll('.defi')).toHaveLength(0)
    expect(w.text()).toContain('Dracaufeu est sur la table')
  })

  it('mène à l’onglet Saison de Classements par un lien', async () => {
    const w = monter()
    const lien = w.findAll('a').find((a) => a.text() === 'Classements')
    expect(lien.attributes('href')).toMatch(/classements\/saison$/)
    await lien.trigger('click')
    expect(w.emitted('navigate')).toEqual([['classements', 'saison']])
  })

  it('dit qu’un défi sans preneur finira contre l’ordinateur', () => {
    const w = monter()
    expect(w.text()).toContain('l’ordinateur le relèvera demain')
  })

  // Les règles doivent être lisibles sur place : personne n'ira les chercher ailleurs, et sans
  // elles « l'enjeu est le plus petit des deux engagements » ne veut rien dire pour quiconque
  // n'a pas conçu le mode.
  it('explique les règles à la demande, sans les imposer', async () => {
    const w = monter()
    expect(w.text()).not.toContain('le moins rare des deux Pokémon')
    await w.findAll('.btn-ghost').find((b) => b.text() === 'Règles').trigger('click')
    expect(w.text()).toContain('le moins rare des deux Pokémon')
    expect(w.text()).toContain('une chance sur vingt')
    expect(w.text()).toContain('Joueur ou ordinateur')
  })

  // À cinquante exemplaires ouverts, une liste à plat devient illisible : une vignette par
  // espèce, portant le niveau du meilleur, et le choix de l'exemplaire au clic.
  it('n’affiche qu’une vignette par espèce, avec son meilleur niveau', () => {
    const w = monter({
      engageable: [
        exemplaire('github:a', 6), exemplaire('github:a2', 6), exemplaire('github:b', 25),
      ],
      levelOf: (k) => (k === 'github:a2' ? 7 : 1),
    })
    const choix = w.findAll('.especes .specimen')
    expect(choix).toHaveLength(2)
    expect(choix[0].text()).toContain('niv. 7')
    expect(choix[0].text()).toContain('×2')
  })

  it('demande lequel engager quand l’espèce a plusieurs exemplaires', async () => {
    const w = monter({
      engageable: [exemplaire('github:a', 6), exemplaire('github:a2', 6)],
      levelOf: (k) => (k === 'github:a2' ? 7 : 1),
    })
    await w.find('.especes .specimen').trigger('click')
    expect(w.text()).toContain('Lequel de tes')
    expect(w.findAll('.exemplaires .specimen')).toHaveLength(2)
    // Du plus aguerri au plus frais : c'est l'ordre dans lequel on décide.
    expect(w.findAll('.exemplaires .specimen')[0].text()).toContain('niv. 7')
  })

  // Un seul exemplaire, un seul geste possible : autant l'épargner au joueur.
  it('choisit directement quand l’espèce n’a qu’un exemplaire', async () => {
    const w = monter({ engageable: [exemplaire('github:b', 25)] })
    await w.find('.especes .specimen').trigger('click')
    expect(w.findAll('.exemplaires .specimen')).toHaveLength(0)
    await w.find('.btn-solid').trigger('click')
    expect(w.emitted('engage')[0]).toEqual(['github:b', false])
  })

  it('bloque les boutons pendant un appel en cours', async () => {
    const w = monter({ busy: true })
    await w.findAll('.especes .specimen')[0].trigger('click')
    expect(w.find('.btn-solid').attributes('disabled')).toBeDefined()
  })
})

/**
 * La forme du jour entre dans le calcul de puissance au même titre que le niveau. L'afficher
 * est la seule façon d'engager en connaissance de cause : sans elle, on envoie son champion un
 * jour où il est épuisé et l'on perd sans jamais savoir pourquoi.
 */
describe('forme du jour', () => {
  const enForme = { name: 'En pleine forme', factor: 1.10 }
  const epuise = { name: 'Épuisé', factor: 0.90 }

  it('annonce la forme de l’exemplaire retenu dans la barre d’action', async () => {
    const w = monter({ formOfKey: () => enForme })
    await w.findAll('.especes .specimen')[0].trigger('click')
    expect(w.find('.table-jeu').text().toLowerCase()).toContain('en pleine forme')
  })

  it('distingue visuellement une forme au-dessus et en dessous de la normale', async () => {
    const bon = monter({ formOfKey: () => enForme })
    await bon.findAll('.especes .specimen')[0].trigger('click')
    expect(bon.find('.table-jeu .form-up').exists()).toBe(true)

    const mauvais = monter({ formOfKey: () => epuise })
    await mauvais.findAll('.especes .specimen')[0].trigger('click')
    expect(mauvais.find('.table-jeu .form-down').exists()).toBe(true)
  })

  it('la donne aussi pour chaque exemplaire au moment de choisir', async () => {
    const w = monter({
      engageable: [exemplaire('github:a', 6), exemplaire('github:a2', 6)],
      formOfKey: (k) => (k === 'github:a' ? epuise : enForme),
    })
    await w.find('.especes .specimen').trigger('click')
    const lignes = w.findAll('.exemplaires .specimen')
    expect(lignes.map((l) => l.text())).toEqual(
      expect.arrayContaining([expect.stringContaining('Épuisé'), expect.stringContaining('En pleine forme')]),
    )
  })
})

// Venir depuis la fiche, c'est arriver avec un Pokémon déjà en tête : l'obliger à le retrouver
// dans la grille qu'il vient de quitter serait absurde.
describe('arrivée depuis la fiche d’une espèce', () => {
  it('retient d’emblée le Pokémon présélectionné', () => {
    const w = monter({ preselect: 'github:b' })
    expect(w.find('.table-jeu').exists()).toBe(true)
    expect(w.find('.table-jeu').text()).toContain('Pikachu')
  })

  it('laisse alors toutes les options ouvertes', () => {
    const w = monter({
      preselect: 'github:b',
      challenges: [{ id: 7, login: 'bob-dev', created_at: 'x' }],
    })
    expect(w.find('.table-jeu .btn-solid').text()).toContain('Poster un défi')
    expect(w.findAll('.table-jeu .btn-ghost').some((b) => b.text().includes('ordinateur'))).toBe(true)
    expect(w.find('.defi-btn').attributes('disabled')).toBeUndefined()
  })
})

/**
 * Le classement est du prestige, pas de la matière : les points repartent à zéro chaque saison,
 * et c'est le badge qui reste. D'où deux sources distinctes — le classement en cours vient des
 * points, les badges des podiums consignés, qu'aucun recalcul ne pourrait retrouver.
 */
/**
 * Le classement et les badges vivaient ici, en onglet. Ils montraient un sous-ensemble de ce que
 * la page Saison montre désormais — sans le compte à rebours, le badge en jeu, le barème ni
 * l'étagère — et deux écrans qui disent la même chose finissent par ne plus la dire pareil.
 * Leurs cas ont suivi le contenu : ils vivent dans `SeasonPanel.test.js`.
 */
describe('la saison n’est plus dans l’arène', () => {
  it('ne double plus le classement', async () => {
    const w = await monter()
    // Le mot y figure, dans le lien qui renvoie à la page : c'est le tableau qui n'y est plus.
    expect(w.find('.podium, .podium-suite, .board-table').exists()).toBe(false)
    expect(w.findAll('.arena-badge')).toHaveLength(0)
  })

  // On y renvoie plutôt que de la résumer : sans ce renvoi, un joueur qui cherche son rang
  // depuis l'arène ne saurait pas où aller.
  it('renvoie vers l’écran qui la porte', async () => {
    expect((await monter()).text()).toContain('page Classements')
  })
})

/**
 * Après un engagement, on revient à la grille des espèces.
 *
 * La liste des exemplaires d'une espèce REMPLACE la grille : ouverte, elle la masque. Laissée
 * ouverte après l'engagement, elle obligeait à comprendre qu'il y avait une liste à refermer
 * avant de pouvoir en engager un second — sur une espèce dont on venait justement de jouer un
 * exemplaire.
 */
describe('retour à la grille après un engagement', () => {
  const deuxMemes = [
    exemplaire('github:mack-1', 68),
    exemplaire('github:mack-2', 68),
    exemplaire('github:autre', 25),
  ]

  // On vise l'espèce qui a DEUX exemplaires : une espèce unique se choisit d'un clic, sans
  // liste — et c'est précisément la liste qu'on veut voir se refermer.
  const ouvrirLaListe = async (w) => {
    await w.findAll('.especes .specimen').find((c) => c.text().includes('Mackogneur')).trigger('click')
    await w.vm.$nextTick()
    // Les exemplaires se choisissent au clic sur leur vignette, comme dans la fiche : les
    // boutons radio ont disparu avec l'ancienne liste.
    const vignettes = w.findAll('.exemplaires .specimen')
    expect(vignettes.length).toBeGreaterThan(0)
    await vignettes[0].trigger('click')
    return w
  }

  it('referme la liste des exemplaires en postant un défi', async () => {
    const w = await monter({ engageable: deuxMemes })
    await ouvrirLaListe(w)
    // L'exemplaire choisi, la table prend la place des deux grilles.
    expect(w.findAll('.especes .specimen')).toHaveLength(0)
    expect(w.find('.table-jeu').exists()).toBe(true)

    await w.findAll('button').find((b) => b.text().includes('Poster un défi')).trigger('click')
    expect(w.emitted('engage')).toHaveLength(1)
    expect(w.findAll('.especes .specimen').length).toBeGreaterThan(0)
  })

  it('la referme aussi en relevant un défi', async () => {
    const w = await monter({
      engageable: deuxMemes,
      challenges: [{ id: 7, challenger_id: 'u-x', login: 'bob-dev', created_at: '2026-09-02' }],
    })
    await w.find('.defi-btn').trigger('click')
    await ouvrirLaListe(w)
    await w.findAll('.table-jeu button').find((b) => b.text().startsWith('Relever le défi')).trigger('click')
    expect(w.emitted('accept')).toHaveLength(1)
    expect(w.findAll('.especes .specimen').length).toBeGreaterThan(0)
  })
})

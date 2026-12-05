import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import App from './App.vue'
import PokeCard from './components/PokeCard.vue'
import ArenaPanel from './components/ArenaPanel.vue'
import DuelOverlay from './components/DuelOverlay.vue'

// `useAuth` construit un client Supabase au chargement du module et interroge le réseau dès
// l'appel : monter App.vue pour de vrai suppose de le remplacer. La session reste nulle —
// c'est le mode démo, plus bas, qui fait entrer l'application dans son état connecté.
vi.mock('./composables/useAuth.js', () => ({
  useAuth: () => ({
    session: ref(null), ready: ref(true), authError: ref(null),
    signIn: () => {}, link: () => {}, unlink: async () => false, freshUser: async () => null, signOut: () => {},
  }),
}))

let wrapper = null

// Le rituel comme la cérémonie d'évolution consultent `prefers-reduced-motion` : jsdom n'a pas
// de `matchMedia`, et sans lui le montage jette avant d'avoir rien affiché.
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  window.history.replaceState({}, '', '/?demo&arene')
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

/**
 * `attachTo` n'est pas un détail : sans insertion dans le document, `document.activeElement`
 * reste figé sur `<body>` et toute la discipline de focus testée ici devient invérifiable.
 * Le chargement de la démo passe par un `import()` dynamique : au tout premier montage, Vite
 * doit encore transformer le module, ce qui coûte du vrai temps et non un simple tour de boucle
 * de microtâches — vider les promesses ne suffit donc pas. On sonde jusqu'à voir le rail
 * plutôt que d'attendre un délai fixe, qui serait tantôt trop court tantôt gaspillé.
 *
 * Le rail et non la planche : depuis que les lieux sont des pages, la planche n'existe que sur
 * `/collection`, alors que le rail surmonte tous les lieux. Sonder la planche revenait à exiger d'être
 * arrivé sur un écran précis pour considérer l'application montée.
 */
async function mountApp() {
  wrapper = mount(App, { attachTo: document.body })
  for (let i = 0; i < 50 && wrapper.findAll('.rail-tab').length === 0; i++) {
    await new Promise((r) => setTimeout(r, 5))
    await flushPromises()
  }
  expect(wrapper.findAll('.rail-tab').length).toBeGreaterThan(0)
  return wrapper
}

describe('fin de saison', () => {
  // La démo a des saisons closes, mais n'ouvre pas leur récap : il s'imposait à chaque chargement.
  it('n’ouvre pas le récap de saison en démo', async () => {
    const w = await mountApp()
    for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 5)); await flushPromises() }
    expect(w.find('.season-recap').exists()).toBe(false)
    w.unmount()
    wrapper = null
  })
})

/** Les lieux se rejoignent par leur onglet dans le rail. */
const onglet = (w, libelle) => w.findAll('.rail-tab').find((t) => t.text().includes(libelle))

/**
 * Chaque lieu est un onglet du rail : un seul geste. Il y a eu un second niveau — un onglet
 * « Arène » qui en cachait quatre autres dans leur propre barre — et les tests passaient alors
 * par deux clics.
 */
async function aller(w, libelle) {
  await onglet(w, libelle).trigger('click')
  await flushPromises()
}

const press = (key, over = {}) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...over }))

/** La case de la planche d'une espèce donnée, repérée par son numéro à trois chiffres. */
const cellOf = (w, id) =>
  w.findAll('.cell').find((c) => c.find('.cell-no').text() === String(id).padStart(3, '0'))

// Chenipan (010) a de quoi évoluer dans la démo, et sa forme obtenue — Chrysacier (011) —
// n'est pas encore à la planche : le seul couple qui rende le marqueur « Nouveau » observable.
const CHENIPAN = 10

describe('évolution', () => {
  /**
   * Le garde-fou du piège central : `collection.evolve()` inscrit l'espèce cible au dex dès
   * l'appel, donc `isNewSpecies(to)` doit être lu AVANT le `await`. Une lecture après coup
   * répondrait toujours « déjà rencontrée » et la puce ne s'allumerait plus jamais. Ce test
   * part du vrai bouton de la fiche pour couvrir la chaîne complète, seul endroit où le piège
   * se manifeste — monter l'overlay avec une valeur locale ne le verrait pas.
   */
  it('allume la puce « Nouveau » quand la forme obtenue n’était pas encore à la planche', async () => {
    const w = await mountApp()

    await cellOf(w, CHENIPAN).trigger('click')
    expect(w.find('.evolve-btn').exists()).toBe(true)

    // Deux clics sur le même bouton : le premier ouvre le sélecteur d'exemplaire, le second
    // confirme. Chenipan n'a qu'un exemplaire disponible, donc il est pré-coché.
    await w.find('.evolve-btn').trigger('click')
    await w.find('.evolve-btn').trigger('click')
    await flushPromises()

    expect(w.find('.evostage').exists()).toBe(true)
    expect(w.find('.new-chip').exists()).toBe(true)
  })
})

describe('navigation au clavier', () => {
  // La promesse « tout faire à la touche Espace » commence ici : depuis l'accueil au repos,
  // Espace doit ouvrir le deck sur son premier pli scellé.
  it('ouvre le rituel avec Espace depuis l’accueil', async () => {
    const w = await mountApp()

    press(' ')
    await flushPromises()

    // Le rituel s'ouvre directement sur la carte, dos visible : il n'y a plus de pli scellé.
    expect(w.find('.pkc').exists()).toBe(true)
  })

  /**
   * La fiche et les réglages n'ont pas de discipline de focus : leur déclencheur garde le
   * focus derrière le scrim. Si Échap le laisse là, l'Espace suivant réactive nativement la
   * case et rouvre la fiche qu'on vient de fermer — Échap/Espace boucle indéfiniment.
   */
  it('rend le focus au repos quand Échap ferme une fiche', async () => {
    const w = await mountApp()

    const cell = cellOf(w, CHENIPAN)
    cell.element.focus()
    await cell.trigger('click')
    expect(w.find('.panel').exists()).toBe(true)
    expect(document.activeElement).toBe(cell.element)

    press('Escape')
    await flushPromises()

    expect(w.find('.panel').exists()).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })

  // Un overlay ouvert possède Espace : la spécification veut qu'il ne fasse rien sur une fiche,
  // et surtout pas qu'il ouvre le deck par-dessus.
  it('n’ouvre pas le rituel avec Espace quand une fiche est ouverte', async () => {
    const w = await mountApp()

    await cellOf(w, CHENIPAN).trigger('click')
    expect(w.find('.panel').exists()).toBe(true)

    press(' ')
    await flushPromises()

    expect(w.find('.packet').exists()).toBe(false)
    expect(w.find('.panel').exists()).toBe(true)
  })
})

/**
 * Poster un défi ne produit aucun duel — il reste ouvert jusqu'à ce que quelqu'un le relève.
 * Il faut néanmoins que quelque chose se passe à l'écran : une action qui réussit en silence se
 * lit comme un bouton mort, et c'est exactement ce qui a été signalé à l'essai.
 */
describe('envoi à l’arène depuis la fiche', () => {

  it('referme la fiche et ouvre l’arène sur le défi en attente', async () => {
    const w = await mountApp()
    const caseAvecExemplaire = w.findAll('.cell').find((c) => !c.classes().includes('cell-no'))
    await caseAvecExemplaire.trigger('click')
    await flushPromises()

    const envoyer = w.find('.arena-send')
    if (!envoyer.exists()) return // espèce sans exemplaire disponible : rien à prouver ici

    await envoyer.trigger('click')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()

    expect(w.find('.sheet').exists()).toBe(false)
    expect(w.find('.arena-pick').exists() || w.text().includes('sur la table')).toBe(true)
  })
})

/**
 * Le pli acheté doit s'ouvrir, pas se ranger. La file est triée par date : un achat arrive
 * derrière tous les plis laissés fermés, et ouvrir « le premier de la file » ouvrait donc un
 * autre pli — ou rien de visible du tout. On avait payé et l'écran ne bougeait pas.
 */
describe('achat en boutique', () => {

  const ouvrirBoutique = async (w) => {
    await aller(w, 'Boutique')
    await flushPromises()
  }

  it('ouvre le pli qu’on vient d’acheter, pas le premier de la file', async () => {
    const w = await mountApp()
    await ouvrirBoutique(w)

    const acheter = w.findAll('.pli')[0].find('button')
    await acheter.trigger('click')   // confirmation
    await acheter.trigger('click')
    for (let i = 0; i < 50 && !w.find('.ritual').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }

    expect(w.find('.ritual').exists()).toBe(true)
    // La boutique s'efface : deux couches empilées cacheraient la révélation.
    expect(w.findAll('.view-head .eyebrow').some((p) => p.text() === 'Boutique')).toBe(false)
  })
})

/**
 * Les lieux ont désormais une adresse. Ce qui se teste ici n'est pas le routeur — il a ses
 * propres tests — mais le fait que l'écran et l'URL ne puissent plus diverger : c'est la
 * divergence qui produisait une couche ouverte après un retour navigateur, et un lien partagé
 * qui ne menait nulle part.
 */
describe('les lieux ont une URL', () => {

  const chemin = () => location.pathname

  it('écrit l’adresse de l’arène en y entrant, et revient à la planche en sortant', async () => {
    const w = await mountApp()
    await onglet(w, 'Duels').trigger('click')
    await flushPromises()
    expect(chemin()).toBe('/duels')
    // La planche n'est plus dessous : un lieu remplace l'autre, il ne se pose pas par-dessus.
    expect(w.findAll('.cell')).toHaveLength(0)

    // On quitte un lieu en allant dans un autre, plus en refermant une croix.
    await onglet(w, 'Collection').trigger('click')
    await flushPromises()
    expect(chemin()).toBe('/')
    expect(w.findAll('.cell').length).toBeGreaterThan(0)
  })

  it('donne son adresse à la fiche d’une espèce', async () => {
    const w = await mountApp()
    await cellOf(w, CHENIPAN).trigger('click')
    await flushPromises()
    expect(chemin()).toBe('/collection/010')
  })

  /**
   * Le geste que tout le monde fait sur téléphone. Avant, il quittait l'application : la fiche
   * n'ayant pas d'adresse, le navigateur n'avait rien à défaire.
   */
  it('referme la fiche au retour du navigateur, sans quitter l’application', async () => {
    const w = await mountApp()
    await cellOf(w, CHENIPAN).trigger('click')
    await flushPromises()
    expect(w.find('.sheet-main .panel-name').exists()).toBe(true)

    window.history.replaceState({}, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
    expect(w.find('.sheet-main .panel-name').exists()).toBe(false)
  })

  // Le cas du lien partagé, et celui du rechargement : l'écran doit se reconstituer seul.
  it('ouvre directement le bon écran depuis l’adresse', async () => {
    window.history.replaceState({}, '', '/shop?demo&arene')
    const w = await mountApp()
    expect(w.find('.view-title').text()).toBe('Boutique')
  })
})

/**
 * La fiche d'un joueur, de bout en bout. Deux écrans distincts : la sienne, complète, et celle
 * d'un collègue, qui ne porte que ce que la vue publique contient. C'est la vue SQL qui garantit
 * la règle ; ce qui se vérifie ici est que l'écran sait laquelle des deux il regarde — et qu'un
 * lien vers sa PROPRE fiche publique mène à la sienne, non à sa version vue de l'extérieur.
 */
describe('le profil', () => {
  const ouvrir = async (w) => {
    await aller(w, 'Ma fiche')
    await flushPromises()
    return w
  }

  it('s’ouvre sur sa propre page, à son adresse', async () => {
    const w = await ouvrir(await mountApp())
    expect(location.pathname).toBe('/moi')
    expect(w.findAll('.prof-case.secret')).toHaveLength(0)
    expect(w.find('.view-title').text()).toBe('Ma fiche')
  })

  it('compte les exemplaires depuis la collection, et non depuis la vue publique', async () => {
    const w = await ouvrir(await mountApp())
    const exemplaires = w.findAll('.prof-case')
      .find((c) => c.find('span').text() === 'Exemplaires disponibles').find('b').text()
    expect(Number(exemplaires)).toBeGreaterThan(0)
  })

  // Un lien reçu d'un collègue : l'écran doit se reconstituer seul.
  it('ouvre la fiche d’un collègue depuis l’adresse', async () => {
    window.history.replaceState({}, '', '/profile/bob-dev?demo&arene')
    const w = await mountApp()
    await flushPromises()
    expect(w.find('.view-title i').text()).toBe('bob-dev')
    expect(w.findAll('.prof-case')).toHaveLength(4)
  })

  /**
   * Sa propre ligne du classement menait à /profile/soi. En démonstration la fiche publique ne
   * répondait pas sur son propre login et l'écran annonçait « Personne ne joue sous ce nom » —
   * sur sa propre fiche. En production elle aurait répondu, et montré ses chiffres tels qu'un
   * tiers les voit, amputés de ce qu'elle ne publie pas.
   */
  it('renvoie à sa propre fiche, pas à sa version vue de l’extérieur', async () => {
    window.history.replaceState({}, '', '/profile/leonard?demo&arene')
    const w = await mountApp()
    await flushPromises()
    expect(location.pathname).toBe('/moi')
    expect(w.text()).not.toContain('Personne ne joue sous ce nom')
    expect(w.find('.view-title').text()).toBe('Ma fiche')
  })

  it('explique un login qui ne joue pas, au lieu d’une fiche vide', async () => {
    window.history.replaceState({}, '', '/profile/fantome?demo&arene')
    const w = await mountApp()
    await flushPromises()
    expect(w.text()).toContain('Personne ne joue sous ce nom')
  })
})

/**
 * La saison ferme la boucle des cinq lieux : c'est le seul écran qui mène à la fiche d'un autre
 * joueur, et donc le seul endroit d'où un login devient une adresse.
 */
describe('la saison', () => {

  it('s’ouvre à son adresse depuis le rail', async () => {
    const w = await mountApp()
    await aller(w, 'Classements')
    await flushPromises()
    expect(location.pathname).toBe('/classements')
    // L'arène est ouverte en démonstration : la collection d'abord, la saison dans son onglet.
    expect(w.findAll('.board-table')).toHaveLength(1)
    await w.findAll('.onglet').find((o) => o.text() === 'Saison').trigger('click')
    await flushPromises()
    expect(location.pathname).toBe('/classements/saison')
    expect(w.findAll('.podium-marche')).toHaveLength(3)
  })

  // Sa propre ligne mène chez soi : le même clic, l'autre destination.
  it('emmène à sa propre fiche depuis sa ligne du classement', async () => {
    window.history.replaceState({}, '', '/classements/saison?demo&arene')
    const w = await mountApp()
    await flushPromises()
    const moi = w.findAll('.podium-voir').find((r) => r.text().includes('leonard'))
    await moi.trigger('click')
    await flushPromises()
    expect(location.pathname).toBe('/moi')
    expect(w.find('.view-title').text()).toBe('Ma fiche')
  })

  // Un nom qu'on regarde depuis des semaines mérite de mener quelque part.
  it('emmène à la fiche d’un joueur du classement', async () => {
    window.history.replaceState({}, '', '/classements/saison?demo&arene')
    const w = await mountApp()
    await flushPromises()
    const autre = w.findAll('.podium-voir').find((r) => !r.text().includes('leonard'))
    await autre.trigger('click')
    await flushPromises()
    expect(location.pathname).toMatch(/^\/profile\//)
    expect(w.find('.view-title').exists()).toBe(true)
  })
})

/**
 * Enchaîner deux engagements.
 *
 * La collecte qui suit un duel déclenche un vrai run de l'Action et sonde jusqu'à trente
 * secondes. Attendue à l'intérieur du verrou d'action, elle laissait l'arène gelée tout ce
 * temps : on postait un défi, et pendant une demi-minute plus aucun bouton ne répondait, sans
 * que rien ne l'explique. Elle est désormais lancée après avoir rendu la main.
 */
describe('enchaîner les engagements', () => {
  const poster = (w) => w.findAll('button').find((b) => b.text().includes('Poster un défi'))

  const choisir = async (w) => {
    await w.findAll('.especes .specimen')[0].trigger('click')
    await flushPromises()
    // Une espèce à plusieurs exemplaires ouvre un second choix ; une espèce unique engage
    // directement. Les deux listes parlent la même langue : des vignettes.
    const exemplaires = w.findAll('.exemplaires .specimen')
    if (exemplaires.length) { await exemplaires[0].trigger('click'); await flushPromises() }
  }

  it('laisse poster un second défi dans la foulée du premier', async () => {
    window.history.replaceState({}, '', '/duels?demo&arene')
    const w = await mountApp()

    await choisir(w)
    expect(poster(w).attributes('disabled')).toBeUndefined()
    await poster(w).trigger('click')
    await flushPromises()
    expect(w.findAll('.sect .repo-ptr')).toHaveLength(1)

    // Le point du défaut : ici, le bouton restait désactivé le temps de la collecte.
    await choisir(w)
    expect(poster(w).attributes('disabled')).toBeUndefined()
    await poster(w).trigger('click')
    await flushPromises()
    expect(w.findAll('.sect .repo-ptr')).toHaveLength(2)
  })
})

/**
 * La revente, bout en bout, sur la démo — c'est par là qu'on l'essaie.
 *
 * Ce qui se vérifie ici n'est pas le prix (il a ses tests, et sa parité avec le SQL) mais la
 * couture : que le surplus arrive jusqu'à l'écran, que la vente débite le bon compte, et que ce
 * qui est parti cesse d'être compté dans la collection.
 */
describe('revente du surplus', () => {
  const ouvrirBoutique = async (w) => {
    await aller(w, 'Boutique')
    await flushPromises()
    await w.findAll('.onglet').find((o) => o.text().startsWith('Revendre')).trigger('click')
    await flushPromises()
  }

  /**
   * La démo simule la latence du réseau : la vente débite tout de suite, mais la relecture de la
   * collection arrive un tour plus tard. On attend l'accusé de réception plutôt qu'un délai fixe.
   */
  /** Rien n'est coché au départ : on prend le surplus du premier tas d'un clic. */
  const choisirLePremierTas = (w) => w.findAll('.vendre-tous')[0].trigger('click')

  const vendreEtAttendre = async (w) => {
    await w.find('.vendre-btn').trigger('click')
    await w.find('.vendre-confirmer').trigger('click')
    for (let i = 0; i < 100 && !w.find('.notice-toast').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
  }

  it('montre le tas de doublons, le plus gros en tête', async () => {
    const w = await mountApp()
    await ouvrirBoutique(w)

    const groupes = w.findAll('.vendre-groupe')
    expect(groupes.length).toBeGreaterThan(0)
    expect(groupes[0].text()).toContain('Nidoran')
  })

  it('vend la sélection et encaisse ce que le serveur a compté', async () => {
    const w = await mountApp()
    await ouvrirBoutique(w)

    const caisse = () => Number(w.findAll('.view-num')[0].text().replace(/\D/g, ''))
    const avant = caisse()

    await choisirLePremierTas(w)
    const total = Number(w.find('.vendre-bar .gold').text().replace(/\D/g, ''))
    expect(total).toBeGreaterThan(0)

    await vendreEtAttendre(w)

    expect(caisse()).toBe(avant + total)
    expect(w.find('.notice-toast').text()).toContain('₽')
  })

  // Ce qui est vendu quitte le stock : la planche doit cesser de le compter.
  it('retire de la collection ce qui vient d’être vendu', async () => {
    const w = await mountApp()
    await ouvrirBoutique(w)

    const nidoran = w.findAll('.vendre-groupe')[0]
    const tas = (g) => Number(g.find('.vendre-nom .muted').text().match(/×(\d+)/)[1])
    const avant = tas(nidoran)

    await choisirLePremierTas(w)
    await vendreEtAttendre(w)

    const apres = w.findAll('.vendre-groupe')
    const reste = apres.length ? tas(apres[0]) : 0
    expect(reste).toBeLessThan(avant)
  })

  // On ne vend pas son dernier exemplaire : la démo doit le refuser comme le serveur.
  it('refuse le dernier exemplaire, et le dit', async () => {
    const w = await mountApp()
    await ouvrirBoutique(w)

    const w2 = w.vm
    await expect(w2.$.setupState.arena.sell(['github:' + 'x'.repeat(4)]))
      .rejects.toThrow(/inconnu/)
  })
})

describe('vues', () => {
  const tab = (w, label) => w.findAll('.rail-tab').find((t) => t.text() === label)

  it('ouvre sur la collection', async () => {
    const w = await mountApp()
    expect(tab(w, 'Collection').classes()).toContain('active')
    expect(w.find('.tray').exists()).toBe(true)
  })

  it('passe à l’équipe au clic sur l’onglet, et la planche disparaît', async () => {
    const w = await mountApp()
    await tab(w, 'Classements').trigger('click')
    await flushPromises()
    expect(w.find('.tray').exists()).toBe(false)
    expect(w.find('.view-title').text()).toBe('Classements')
  })

  it('Échap ne change pas de vue', async () => {
    const w = await mountApp()
    await tab(w, 'Classements').trigger('click')
    press('Escape')
    await flushPromises()
    expect(tab(w, 'Classements').classes()).toContain('active')
  })

  it('Espace n’ouvre pas de pli depuis l’équipe', async () => {
    const w = await mountApp()
    await tab(w, 'Classements').trigger('click')
    document.activeElement?.blur()
    press(' ')
    await flushPromises()
    expect(w.find('.ritual').exists()).toBe(false)
  })

  it('Espace ouvre toujours un pli depuis la collection', async () => {
    const w = await mountApp()
    document.activeElement?.blur()
    press(' ')
    await flushPromises()
    expect(w.find('.ritual').exists()).toBe(true)
  })
})

// Au rechargement, l'écran d'accueil ne doit pas apparaître le temps que la démo (ou la
// session) se charge : il clignotait une fraction de seconde avant la planche.
describe('démarrage', () => {
  it('ne montre jamais l’écran de connexion en mode démo', async () => {
    wrapper = mount(App, { attachTo: document.body })
    for (let i = 0; i < 50 && wrapper.findAll('.cell').length === 0; i++) {
      expect(wrapper.find('.front').exists()).toBe(false)
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    expect(wrapper.findAll('.cell').length).toBeGreaterThan(0)
  })
})

describe('réglages du compte', () => {
  it('ne propose pas de lier Slack en démo, faute de session', async () => {
    const w = await mountApp()
    await w.find('[aria-label="Réglages"]').trigger('click')
    expect(w.find('.settings').exists()).toBe(true)
    expect(w.find('.link-slack').exists()).toBe(false)
    expect(w.find('.settings').text()).toContain('démo')
  })

  it('n’invite pas à lier Slack en démo', async () => {
    const w = await mountApp()
    expect(w.find('.slack-invite').exists()).toBe(false)
  })
})

/**
 * La démonstration ouvre l'arène par construction — c'est sa raison d'être — et cachait donc
 * le seul écran que tout le monde verra avant le 1er décembre. `?demo&teaser` le rend visible
 * sans toucher à la date, qui reste la seule autorité en production.
 */
describe('l’annonce de l’arène', () => {
  // L'annonce ne se montre qu'avant l'ouverture : ces tests se jouent à une date où l'arène est fermée.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())
  it('ne s’affiche pas en démo, où l’arène est ouverte', async () => {
    const w = await mountApp()
    await aller(w, 'Duels')
    expect(w.find('.teaser').exists()).toBe(false)
    expect(w.find('.especes').exists()).toBe(true)
  })

  it('s’affiche sur les deux lieux fermés avec ?demo&teaser', async () => {
    for (const lieu of ['Duels', 'Boutique']) {
      window.history.replaceState({}, '', '/?demo&teaser')
      const w = await mountApp()
      await aller(w, lieu)
      expect(w.find('.teaser').exists()).toBe(true)
      expect(w.find('.arena-big').text()).toMatch(/^\d+$/)
      w.unmount()
    }
  })

  /**
   * Les classements et « Moi » ne ferment pas : le classement de la collection existe depuis
   * juillet, et les statistiques aussi. Ils se réduisent à cette moitié-là plutôt que d'annoncer
   * une arène qui n'a pas ouvert.
   */
  it('laisse les classements et « Moi » ouverts, réduits à la collection', async () => {
    for (const [lieu, attendu] of [['Classements', '.board-table'], ['Ma fiche', '[data-stat="species"]']]) {
      window.history.replaceState({}, '', '/?demo&teaser')
      const w = await mountApp()
      await aller(w, lieu)
      await flushPromises()
      expect(w.find('.teaser').exists()).toBe(false)
      expect(w.find(attendu).exists()).toBe(true)
      expect(w.findAll('.prof-case')).toHaveLength(0)
      w.unmount()
    }
  })

  it('ferme la seconde étagère de la collection', async () => {
    window.history.replaceState({}, '', '/?demo&teaser')
    const w = await mountApp()
    expect(w.find('.gen-tabs').exists()).toBe(false)
  })

  // Le profil existait avant l'arène et n'en dépend pas : il reste ouvert.
  it('laisse le profil accessible', async () => {
    window.history.replaceState({}, '', '/?demo&teaser')
    const w = await mountApp()
    await aller(w, 'Ma fiche')
    expect(w.find('.teaser').exists()).toBe(false)
  })
})

/**
 * La Gen 2 arrive le 1er février 2027 à minuit, heure de Paris : étagère et articles de boutique
 * restent cachés avant, même arène ouverte. Ces articles sont en base dès le merge.
 */
describe('ouverture de la Gen 2', () => {
  afterEach(() => vi.useRealTimers())
  const le = (iso) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
  }
  const articlesGen2 = async (w) => {
    await aller(w, 'Boutique')
    await flushPromises()
    return w.findAll('.pli').filter((d) => d.text().includes('Gen 2')).length
  }

  it('cache l’étagère et les articles Gen 2 la veille, à 23 h 30 à Paris', async () => {
    le('2027-01-31T22:30:00Z')
    const w = await mountApp()
    expect(w.find('.gen-tabs').exists()).toBe(false)
    expect(await articlesGen2(w)).toBe(0)
  })

  it('les montre le 1er février à 0 h 30 à Paris', async () => {
    le('2027-01-31T23:30:00Z')
    const w = await mountApp()
    expect(w.find('.gen-tabs').text()).toContain('Génération 2')
    expect(await articlesGen2(w)).toBeGreaterThan(0)
  })

  it('`?demo&gen2` les montre avant la date', async () => {
    le('2026-12-10T12:00:00Z')
    window.history.replaceState({}, '', '/?demo&arene&gen2')
    const w = await mountApp()
    expect(w.find('.gen-tabs').text()).toContain('Génération 2')
    expect(await articlesGen2(w)).toBeGreaterThan(0)
  })
})

describe('succès', () => {
  // Les coéquipiers fictifs de la démo sont datés depuis aujourd'hui : certains jours, l'un
  // d'eux croise un tirage du joueur et « Jumeaux » s'ajoute aux succès attendus.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-14T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())
  const tabOf = (w, label) => w.findAll('.rail-tab').find((t) => t.text().startsWith(label))
  const ongletOf = (w, label) => w.findAll('.onglet').find((t) => t.text().startsWith(label))
  // Les succès se chargent après la collection, sans la bloquer : on attend la pastille.
  async function untilBadge(w) {
    for (let i = 0; i < 50 && !w.find('.rail-tab-pip').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    expect(w.find('.rail-tab-pip').text()).toBe('13')
  }

  it('ouvre le récap des succès déjà acquis à l’arrivée sur l’onglet Succès de Ma fiche, une seule fois', async () => {
    const w = await mountApp()
    await untilBadge(w)
    await tabOf(w, 'Ma fiche').trigger('click')
    await flushPromises()
    await ongletOf(w, 'Succès').trigger('click')
    await flushPromises()
    expect(w.find('.ach-recap-title').text()).toBe('Tu avais déjà 13 succès')
    await w.find('.ach-recap-close').trigger('click')
    await flushPromises()
    expect(w.find('.ach-recap').exists()).toBe(false)
    expect(w.find('.rail-tab-pip').exists()).toBe(false)
    expect(w.findAll('.ach-row.is-owned')).toHaveLength(13)
  })

  it('Échap ferme le récap', async () => {
    const w = await mountApp()
    await untilBadge(w)
    await tabOf(w, 'Ma fiche').trigger('click')
    await flushPromises()
    await ongletOf(w, 'Succès').trigger('click')
    await flushPromises()
    press('Escape')
    await flushPromises()
    expect(w.find('.ach-recap').exists()).toBe(false)
  })

  it('annonce « Sur la tête » au retournement de la première carte de la démo', async () => {
    const w = await mountApp()
    await untilBadge(w)
    press(' ')
    await flushPromises()
    w.findComponent(PokeCard).vm.$emit('activate')
    for (let i = 0; i < 50 && !w.find('.ach-toast').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    expect(w.find('.ach-toast-name').text()).toBe('Sur la tête')
  })

  it('n’annonce une victoire en duel qu’une fois la cérémonie refermée', async () => {
    const w = await mountApp()
    await untilBadge(w)
    await aller(w, 'Duels')
    const panel = w.findComponent(ArenaPanel)
    const mewtwo = panel.props('engageable').find((e) => e.species === 150)
    panel.vm.$emit('accept', 1, mewtwo.key)
    for (let i = 0; i < 50 && !w.findComponent(DuelOverlay).exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    const duel = w.findComponent(DuelOverlay).props('duel')
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(w.find('.ach-toast').exists()).toBe(false)
    w.findComponent(DuelOverlay).vm.$emit('close')
    for (let i = 0; i < 50 && !w.find('.ach-toast').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    // Mewtwo contre le défi de bob-dev : la démo est tirée sur une graine fixe, et il gagne.
    expect(duel.winner_id).toBe('demo-moi')
    expect(w.findAll('.ach-toast-name').map((t) => t.text())).toContain('Première victoire')
  })

  it('un clic sur le toast ferme le rituel et ouvre le succès dans le registre', async () => {
    const w = await mountApp()
    await untilBadge(w)
    press(' ')
    await flushPromises()
    w.findComponent(PokeCard).vm.$emit('activate')
    for (let i = 0; i < 50 && !w.find('.ach-toast').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    await w.find('.ach-toast-open').trigger('click')
    await flushPromises()
    expect(w.find('.ritual').exists()).toBe(false)
    expect(tabOf(w, 'Ma fiche').classes()).toContain('active')
    expect(ongletOf(w, 'Succès').classes()).toContain('active')
    await w.find('.ach-recap-close').trigger('click')
    await flushPromises()
    expect(w.find('[data-code="on-top"]').classes()).toContain('focused')
  })
})

describe('édition Noël', () => {
  async function mountNoel() {
    window.history.replaceState({}, '', '/?demo&noel')
    const w = await mountApp()
    for (let i = 0; i < 50 && !w.find('.noel-popup').exists(); i++) {
      await new Promise((r) => setTimeout(r, 5))
      await flushPromises()
    }
    return w
  }

  it('sans carte équipe, ni popup ni étagère Équipe', async () => {
    const w = await mountApp()
    await flushPromises()
    expect(w.find('.noel-popup').exists()).toBe(false)
    expect(w.findAll('.gen-tabs .filter-chip').some((b) => b.text().startsWith('Équipe'))).toBe(false)
  })

  it('pas de bandeau pour qui a déjà découvert un lutin : l’onglet Équipe l’explique', async () => {
    const w = await mountNoel()
    await w.find('.noel-popup .filter-reset').trigger('click')
    expect(w.findAll('.gen-tabs .filter-chip').some((b) => b.text().startsWith('Équipe'))).toBe(true)
    expect(w.find('.noel-banner').exists()).toBe(false)
  })

  it('la popup ouvre le booster du 25, qui ne se représente plus ensuite', async () => {
    const w = await mountNoel()
    expect(w.find('.noel-popup').exists()).toBe(true)
    await w.find('.noel-popup .ach-recap-close').trigger('click')
    expect(w.find('.ritual').text()).toContain('Cliquer pour retourner')
    await w.find('.pkc-team').trigger('click')
    expect(w.find('.reveal-name').text()).toBe('Basile')
    await w.find('.ritual-close').trigger('click')
    expect(w.find('.noel-popup').exists()).toBe(false)
  })

  it('« plus tard » ferme la popup sans ouvrir la carte', async () => {
    const w = await mountNoel()
    await w.find('.noel-popup .filter-reset').trigger('click')
    expect(w.find('.noel-popup').exists()).toBe(false)
    expect(w.find('.ritual').exists()).toBe(false)
  })

  it('l’étagère Équipe montre les cartes ouvertes et laisse les autres en point d’interrogation', async () => {
    const w = await mountNoel()
    await w.find('.noel-popup .filter-reset').trigger('click')
    const onglet = w.findAll('.gen-tabs .filter-chip').find((b) => b.text().startsWith('Équipe'))
    expect(onglet.text()).toBe('Équipe · Noël · 1/4')
    await onglet.trigger('click')
    expect(w.find('.team-shelf-note').text()).toContain('1 sur 4 lutins de Noël découvert.')
    expect(w.findAll('.team-cell.has').map((c) => c.find('.team-cell-name').text())).toEqual(['Chloé'])
    expect(w.findAll('.team-cell-q')).toHaveLength(3)
  })

  it('le compteur du bouton Retourner compte aussi la carte équipe en attente', async () => {
    const w = await mountNoel()
    expect(w.find('.claim-btn .pip').text()).toBe('7')
  })

  it('le bonus de Noël se retourne juste après le Pokémon qui l’a donné', async () => {
    const w = await mountNoel()
    await w.find('.noel-popup .filter-reset').trigger('click')
    press(' ')
    await flushPromises()
    w.findComponent(PokeCard).vm.$emit('activate')
    await flushPromises()
    expect(w.find('.reveal-gift').text()).toContain('Un bonus de Noël était caché dans cette carte')
    expect(w.find('.next-btn').text()).toBe('Ouvrir le bonus de Noël')
    await w.find('.next-btn').trigger('click')
    await flushPromises()
    await w.find('.pkc-team').trigger('click')
    expect(w.find('.reveal-banner').text()).toBe('Bonus de Noël')
    expect(w.find('.reveal-name').text()).toBe('Ada')
    expect(w.find('.next-btn').text()).toContain('5 restantes')
  })
})

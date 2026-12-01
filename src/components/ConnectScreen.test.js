import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ConnectScreen from './ConnectScreen.vue'

const mountConnect = (props = {}) => mount(ConnectScreen, { props })

describe('ConnectScreen', () => {
  it('ne contient aucun raccourci de maquette', () => {
    const w = mountConnect()
    expect(w.find('.sim').exists()).toBe(false)
    expect(w.text()).not.toContain('Aperçu maquette')
  })

  it('émet connect avec le fournisseur choisi', async () => {
    const w = mountConnect()
    await w.find('.btn-solid').trigger('click')
    await w.find('.btn-slack').trigger('click')
    expect(w.emitted('connect')).toEqual([['github'], ['slack_oidc']])
  })

  it('désactive aussi le bouton Slack pendant la connexion', () => {
    expect(mountConnect({ busy: true }).find('.btn-slack').attributes('disabled')).toBeDefined()
  })

  it('dit que la première connexion passe par Slack', () => {
    expect(mountConnect().text()).toContain('Première connexion ? Passe par Slack')
  })

  it('explique le refus d’une inscription hors de l’équipe', () => {
    const w = mountConnect({ accountError: { code: 'unexpected_failure', description: 'réservé' } })
    expect(w.find('.notice-toast').text()).toContain('Accès réservé à l’équipe')
  })

  it('ne dit rien quand le joueur abandonne sur la page de GitHub ou de Slack', () => {
    expect(mountConnect({ accountError: { code: 'access_denied', description: '' } }).find('.notice-toast').exists()).toBe(false)
  })

  it.each([
    ['offline', 'Pas de réseau'],
    ['server', 'Service indisponible'],
  ])('donne un diagnostic distinct pour « %s »', (kind, expected) => {
    expect(mountConnect({ error: kind }).find('.notice-toast').text()).toContain(expected)
  })

  it('n’affiche aucun message sans erreur', () => {
    expect(mountConnect().find('.notice-toast').exists()).toBe(false)
  })

  it('referme le message à la croix, et le rouvre au prochain essai', async () => {
    const w = mountConnect({ error: 'offline' })
    await w.find('.toast-x').trigger('click')
    expect(w.find('.notice-toast').exists()).toBe(false)
    await w.setProps({ busy: true })
    await w.setProps({ busy: false })
    expect(w.find('.notice-toast').text()).toContain('Pas de réseau')
  })

  it('désactive le bouton pendant la connexion', () => {
    const w = mountConnect({ busy: true })
    expect(w.find('.btn-solid').attributes('disabled')).toBeDefined()
    expect(w.find('.btn-solid').text()).toBe('Connexion…')
  })

  it('montre les quatre paliers en éventail : Roucool, Goupix, Salamèche, Sulfura', () => {
    const cartes = mountConnect().findAllComponents({ name: 'PokeCard' })
    expect(cartes.map((c) => [c.props('speciesId'), c.props('tier')])).toEqual([
      [16, 'c'], [37, 'u'], [4, 'r'], [146, 'l'],
    ])
    expect(cartes.every((c) => c.props('scene') === 'night')).toBe(true)
  })

  it('sort l’éventail de la tabulation', () => {
    expect(mountConnect().find('.front-fan').attributes('inert')).toBeDefined()
  })
})

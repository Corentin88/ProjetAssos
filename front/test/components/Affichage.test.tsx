import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { AffichageProvider, CommandesAffichage } from '../../src/components/layout/Affichage'

const CLE = 'projetassos_affichage_v1'
const racine = document.documentElement

function renderAffichage() {
  return render(<MemoryRouter><AffichageProvider><CommandesAffichage /></AffichageProvider></MemoryRouter>)
}
const enregistrees = () => JSON.parse(localStorage.getItem(CLE) ?? 'null')

async function ouvrirPanneau(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Ouvrir les réglages d’accessibilité' }))
  return screen.getByRole('dialog', { name: 'Accessibilité et affichage' })
}

describe('Préférences d’affichage', () => {
  afterEach(() => {
    // Les attributs sont posés sur <html> : retour à un document neutre entre deux tests.
    for (const attribute of [...racine.attributes]) if (attribute.name.startsWith('data-')) racine.removeAttribute(attribute.name)
    racine.removeAttribute('style')
  })

  it('valeurs par défaut sans préférence enregistrée', () => {
    renderAffichage()
    expect(racine.dataset.themeAffichage).toBe('clair')
    expect(racine.style.getPropertyValue('--affichage-taille')).toBe('100%')
    expect(racine.hasAttribute('data-contraste-renforce')).toBe(false)
    expect(racine.hasAttribute('data-navigation-compacte')).toBe(false)
  })

  it('applique et persiste le thème, le contraste, la taille et l’espacement', async () => {
    const user = userEvent.setup()
    renderAffichage()
    await user.click(screen.getByRole('button', { name: 'Passer au thème nuit' }))
    expect(racine.dataset.themeAffichage).toBe('sombre')
    expect(screen.getByRole('button', { name: 'Passer au thème jour' })).toBeTruthy()

    const panneau = await ouvrirPanneau(user)
    await user.click(screen.getByRole('checkbox', { name: 'Contraste renforcé' }))
    expect(racine.hasAttribute('data-contraste-renforce')).toBe(true)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lignes' }), 'Très aéré')
    expect(racine.style.getPropertyValue('--affichage-interligne')).toBe('2')
    // Texte agrandi : la navigation compacte prend le relais.
    const taille = screen.getByRole('slider', { name: 'Taille du texte' })
    // jsdom ne déplace pas un curseur au clavier : la valeur est fixée comme le ferait le navigateur.
    fireEvent.change(taille, { target: { value: '125' } })
    expect(racine.style.getPropertyValue('--affichage-taille')).toBe('125%')
    expect(taille.getAttribute('aria-valuetext')).toBe('125 %')
    expect(racine.hasAttribute('data-navigation-compacte')).toBe(true)
    expect(panneau).toBeTruthy()

    await waitFor(() => expect(enregistrees()).toMatchObject({ theme: 'sombre', contraste: true, interligne: 2, taille: 125 }))
  })

  it('restaure les préférences enregistrées au chargement', () => {
    localStorage.setItem(CLE, JSON.stringify({ theme: 'sombre', taille: 125, liens: true, dyslexie: true }))
    renderAffichage()
    expect(racine.dataset.themeAffichage).toBe('sombre')
    expect(racine.style.getPropertyValue('--affichage-taille')).toBe('125%')
    expect(racine.hasAttribute('data-liens-soulignes')).toBe(true)
    // Lecture facilitée : espacements de confort appliqués sans réglage explicite.
    expect(racine.style.getPropertyValue('--affichage-mots')).toBe('0.12em')
  })

  it('ignore un stockage corrompu ou des valeurs hors limites', () => {
    localStorage.setItem(CLE, '{pas du JSON')
    renderAffichage()
    expect(racine.dataset.themeAffichage).toBe('clair')
    expect(racine.style.getPropertyValue('--affichage-taille')).toBe('100%')

    localStorage.setItem(CLE, JSON.stringify({ theme: 'violet', taille: 900, contraste: 'oui', interligne: 7, lettres: 0.08 }))
    renderAffichage()
    expect(racine.dataset.themeAffichage).toBe('clair')
    // Taille bornée à 150 %, booléen non strict refusé, espacement hors liste ignoré, espacement valide gardé.
    expect(racine.style.getPropertyValue('--affichage-taille')).toBe('150%')
    expect(racine.hasAttribute('data-contraste-renforce')).toBe(false)
    expect(racine.hasAttribute('data-espacement-interligne')).toBe(false)
    expect(racine.style.getPropertyValue('--affichage-lettres')).toBe('0.08em')
  })

  it('réinitialise les préférences en conservant le thème choisi', async () => {
    localStorage.setItem(CLE, JSON.stringify({ theme: 'sombre', taille: 140, contraste: true, reperes: true }))
    const user = userEvent.setup()
    renderAffichage()
    await ouvrirPanneau(user)
    await user.click(screen.getByRole('button', { name: 'Réinitialiser les préférences' }))
    expect(racine.dataset.themeAffichage).toBe('sombre')
    expect(racine.style.getPropertyValue('--affichage-taille')).toBe('100%')
    expect(racine.hasAttribute('data-contraste-renforce')).toBe(false)
    expect(racine.hasAttribute('data-reperes-renforces')).toBe(false)
    expect((screen.getByRole('checkbox', { name: 'Contraste renforcé' }) as HTMLInputElement).checked).toBe(false)
    await waitFor(() => expect(enregistrees()).toMatchObject({ theme: 'sombre', taille: 100, contraste: false }))
  })

  it('stockage indisponible : les réglages restent actifs pour la session', async () => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = () => { throw new DOMException('Stockage refusé', 'SecurityError') }
    try {
      const user = userEvent.setup()
      renderAffichage()
      await user.click(screen.getByRole('button', { name: 'Passer au thème nuit' }))
      expect(racine.dataset.themeAffichage).toBe('sombre')
    } finally {
      Storage.prototype.setItem = setItem
    }
  })
})

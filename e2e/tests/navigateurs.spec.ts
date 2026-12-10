import { accounts, accountNavigation, expect, login, test } from './support/fixtures';
import { articles } from '../seed/dataset.mjs';

// Smoke multinavigateur (Firefox, WebKit) : parcours essentiels seulement, la recette complète restant
// dans Chromium. WebKit sous Windows n'est pas Safari : la validation Safari réelle reste manuelle.

test.describe('Smoke multinavigateur @navigateurs', () => {
  test('accueil, article avec carte, connexion, administration et déconnexion', { annotation: { type: 'quota', description: 'auth 6' } }, async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    await page.goto('/#/actualites');
    await page.getByRole('main').getByRole('link', { name: articles.trail.title, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: articles.trail.title })).toBeVisible();
    // Tracé Leaflet dessiné (SVG) : le rendu cartographique fonctionne dans ce moteur.
    const map = page.getByRole('region', { name: 'Carte du tracé de randonnée' });
    // La carte n'est initialisée qu'à son entrée dans la zone visible.
    await map.scrollIntoViewIfNeeded();
    await expect(map).toBeVisible();
    await expect(map.locator('.leaflet-overlay-pane path').first()).toBeAttached();

    await login(page, accounts.admin);
    await page.goto('/#/admin/utilisateurs');
    await expect(page.getByRole('table', { name: 'Liste des comptes utilisateurs' })).toBeVisible();
    await page.goto('/#/');
    await accountNavigation(page).getByRole('button', { name: 'Déconnexion' }).click();
    await expect(accountNavigation(page).getByRole('link', { name: 'Connexion' })).toBeVisible();
  });
});

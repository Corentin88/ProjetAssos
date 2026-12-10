import { expect, test } from './support/fixtures';
import { articles, categories, tags } from '../seed/dataset.mjs';

// Parcours publics (visiteur anonyme). L'affichage de base d'un article (image, commentaires) est déjà
// vérifié par les tests d'infrastructure : ces scénarios portent sur la navigation, la recherche et les filtres.

const results = (page: import('@playwright/test').Page) => page.getByRole('main').getByRole('list').filter({ has: page.getByRole('article') });

test.describe('Navigation publique', () => {
  test('la navigation principale mène aux pages publiques et marque la page courante', async ({ page }) => {
    await page.goto('/');
    const navigation = page.getByRole('banner').getByRole('navigation', { name: 'Navigation principale' });
    for (const [link, heading] of [['Actualités', 'Actualités'], ['L’association', 'L’association'], ['Contact', 'Contact']]) {
      await navigation.getByRole('link', { name: link }).click();
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(navigation.getByRole('link', { name: link })).toHaveAttribute('aria-current', 'page');
    }
    await page.getByRole('main').getByRole('complementary', { name: 'Nos coordonnées' }).waitFor();
    await navigation.getByRole('link', { name: 'Accueil' }).click();
    await expect(page.getByRole('region', { name: 'Les dernières actualités' })).toBeVisible();
  });

  test('les groupes de catégories filtrent les actualités', async ({ page }) => {
    await page.goto('/#/actualites');
    const nav = page.getByRole('navigation', { name: 'Catégories des articles' });
    const sections = nav.getByRole('button', { name: 'Sections' });
    await sections.click();
    await expect(sections).toHaveAttribute('aria-expanded', 'true');
    // Le groupe « Sections » ne propose que ses catégories ; « Archives de recette » appartient à l'autre groupe.
    await expect(nav.getByRole('link', { name: categories[0].name })).toBeVisible();
    await expect(nav.getByRole('link', { name: categories[1].name })).toBeVisible();
    await expect(nav.getByRole('link', { name: categories[2].name })).toHaveCount(0);

    await nav.getByRole('link', { name: categories[0].name }).click();
    await expect(page).toHaveURL(/[?&]cat=[0-9a-f-]{36}/);
    await expect(page.getByRole('status').filter({ hasText: /article.? trouvé/ })).toHaveText('1 article trouvé');
    await expect(results(page).getByRole('heading', { name: articles.trail.title })).toBeVisible();
    await expect(results(page).getByRole('heading', { name: articles.assembly.title })).toHaveCount(0);

    // La catégorie d'archives ne contient qu'un brouillon : aucun résultat public.
    await nav.getByRole('button', { name: 'Archives' }).click();
    await nav.getByRole('link', { name: categories[2].name }).click();
    await expect(page.getByRole('status').filter({ hasText: /article.? trouvé/ })).toHaveText(/^(0|Aucun) article/);
    await expect(page.getByText(articles.draft.title)).toHaveCount(0);
  });

  test('la recherche rapide et les filtres avancés restent dans l’adresse', async ({ page }) => {
    await page.goto('/');
    const quick = page.getByRole('search', { name: 'Recherche rapide d’articles' });
    await quick.getByRole('searchbox', { name: 'Rechercher un article' }).fill('assemblée');
    await quick.getByRole('button', { name: 'Rechercher' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Actualités' })).toBeVisible();
    await expect(page).toHaveURL(/q=assembl/);
    const count = page.getByRole('status').filter({ hasText: /article.? trouvé/ });
    await expect(count).toHaveText('1 article trouvé');
    await expect(results(page).getByRole('heading', { name: articles.assembly.title })).toBeVisible();

    // Un brouillon n'est jamais trouvé, même par son titre exact.
    const search = page.getByRole('searchbox', { name: /^Rechercher dans les articles/ });
    await search.fill('programme de printemps');
    await expect(count).toHaveText(/^(0|Aucun) article/);

    // Filtre par tag dans le panneau, puis réinitialisation.
    await search.fill('');
    await expect(count).toHaveText('2 articles trouvés');
    const filters = page.getByRole('button', { name: /^Filtres/ });
    await filters.click();
    await expect(filters).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('combobox', { name: 'Tag' }).selectOption({ label: `#${tags[0]}` });
    await expect(count).toHaveText('1 article trouvé');
    await expect(page).toHaveURL(/tag=[0-9a-f-]{36}/);
    await expect(results(page).getByRole('heading', { name: articles.trail.title })).toBeVisible();

    // L'adresse filtrée se recharge à l'identique (partage d'un lien de recherche).
    await page.reload();
    await expect(count).toHaveText('1 article trouvé');
    await page.getByRole('button', { name: 'Réinitialiser' }).click();
    await expect(count).toHaveText('2 articles trouvés');
    await expect(page).not.toHaveURL(/tag=/);
  });

  test('le tri par titre ordonne les résultats', async ({ page }) => {
    await page.goto('/#/actualites');
    await page.getByRole('combobox', { name: 'Trier les résultats' }).selectOption({ label: 'Titre : A → Z' });
    await expect(results(page).getByRole('heading', { level: 3 })).toHaveText([articles.assembly.title, articles.trail.title]);
    await page.getByRole('combobox', { name: 'Trier les résultats' }).selectOption({ label: 'Titre : Z → A' });
    await expect(results(page).getByRole('heading', { level: 3 })).toHaveText([articles.trail.title, articles.assembly.title]);
  });

  test('un article publié propose fil d’Ariane, classement et médias', async ({ page }) => {
    await page.goto('/#/actualites');
    await results(page).getByRole('link', { name: articles.trail.title, exact: true }).click();
    const article = page.getByRole('main').getByRole('article').first();
    await expect(article.getByRole('heading', { level: 1, name: articles.trail.title })).toBeVisible();
    await expect(article.getByRole('navigation', { name: 'Fil d\'Ariane' }).getByRole('link', { name: 'Actualités' })).toBeVisible();
    // Couverture et illustration : de vraies images décodées, servies depuis le stockage E2E.
    for (const image of await article.getByRole('img').all()) {
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth))
        .toBeGreaterThan(0);
    }
    // Couverture : le navigateur charge une déclinaison WebP adaptée à la largeur affichée (srcset).
    const cover = article.locator('img[srcset]').first();
    await expect(cover).toHaveAttribute('srcset', /\/variants\/360\?v=\d+ 360w/);
    await expect.poll(() => cover.evaluate((element: HTMLImageElement) => element.currentSrc))
      .toMatch(/\/api\/v1\/media\/[0-9a-f-]{36}\/variants\/(360|768|1200)\?v=\d+$/);
    const classification = article.getByRole('list', { name: 'Catégories et tags' });
    await classification.getByRole('link', { name: categories[0].name }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Actualités' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /article.? trouvé/ })).toHaveText('1 article trouvé');
  });
});

test.describe('Affichage mobile', { tag: '@mobile' }, () => {
  test('le menu mobile est un dialogue accessible et la page ne déborde pas', async ({ page }) => {
    await page.goto('/');
    // Sur petit écran, la navigation principale est repliée dans un dialogue.
    await expect(page.getByRole('banner').getByRole('navigation', { name: 'Navigation principale' })).toBeHidden();
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Navigation' });
    await expect(menu).toBeVisible();
    await menu.getByRole('link', { name: 'Actualités' }).click();
    await expect(menu).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'Actualités' })).toBeVisible();

    for (const path of ['/#/actualites', '/#/', '/#/contact']) {
      await page.goto(path);
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `débordement horizontal sur ${path}`).toBeLessThanOrEqual(0);
    }

    // Échap ferme le menu et rend le focus au bouton qui l'a ouvert.
    const trigger = page.getByRole('button', { name: 'Menu' });
    await trigger.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('un article reste lisible sur mobile, parcours compris', async ({ page }) => {
    await page.goto('/#/actualites');
    await results(page).getByRole('link', { name: articles.trail.title, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: articles.trail.title })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Carte du tracé de randonnée' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

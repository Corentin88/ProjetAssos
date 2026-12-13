import { type Page } from '@playwright/test';
import { accounts, expect, signIn, state, test, uniqueSuffix } from './support/fixtures';
import { gpx } from './support/files.mjs';
import { articles, media } from '../seed/dataset.mjs';

// Parcours GPX. Les fonds de carte (IGN, OpenStreetMap) et l'altimétrie IGN ne sont jamais sollicités :
// la fixture réseau bloque toute requête hors de l'application et les consigne.

const mapProviders = /(^|\.)(ign\.fr|geopf\.fr|openstreetmap\.org|tile\.openstreetmap\.fr|opentopomap\.org)$/;

async function openPublicArticle(page: Page, title: string, query: string) {
  await page.goto(`/#/actualites?q=${encodeURIComponent(query)}`);
  await page.getByRole('main').getByRole('link', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test.describe('Parcours GPX', () => {
  test('import d’un GPX, association à un article, carte, profil et téléchargement', { annotation: { type: 'quota', description: 'general 70' } }, async ({ page, externalRequests }) => {
    const suffix = uniqueSuffix();
    const fileName = `boucle-recette-${suffix}.gpx`;
    const title = `Randonnée GPX de recette ${suffix}`;
    const trailName = `Boucle des crêtes ${suffix}`;
    await signIn(page, accounts.admin);

    // 1. Import dans la médiathèque.
    await page.goto('/#/admin/medias');
    await page.getByRole('main').getByRole('button', { name: 'Importer', exact: true }).click();
    const importDialog = page.getByRole('dialog', { name: /^Importer des (fichiers|médias)$/ });
    await importDialog.locator('input[type=file]').setInputFiles({ name: fileName, mimeType: 'application/gpx+xml', buffer: gpx(trailName) });
    await importDialog.getByRole('button', { name: 'Importer', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Médias' }).getByRole('button', { name: new RegExp(`^${fileName}.*Parcours GPX`) }))
      .toBeVisible({ timeout: 30_000 });

    // 2. Article avec un bloc « Randonnée / GPX » : les mesures sont calculées depuis la trace.
    await page.goto('/#/admin/articles/nouveau');
    await page.getByRole('textbox', { name: /^Titre de l'article/ }).fill(title);
    await page.getByRole('button', { name: 'Ajouter un bloc' }).click();
    await page.getByRole('button', { name: /^Randonnée \/ GPX/ }).click();
    await page.getByRole('button', { name: 'Choisir un GPX' }).click();
    const picker = page.getByRole('dialog', { name: 'Choisir un GPX' });
    await picker.getByRole('button', { name: new RegExp(`^${fileName}`) }).click();
    await picker.getByRole('button', { name: 'Choisir', exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByRole('spinbutton', { name: /^Distance \(km\)/ })).not.toHaveValue('', { timeout: 15_000 });
    await page.getByRole('textbox', { name: /^Nom du parcours/ }).fill(trailName);
    await page.getByRole('button', { name: 'Publier' }).click();
    await expect(page.getByText('Article publié.').first()).toBeVisible();

    try {
      // 3. Consultation publique : informations, carte (tracé vectoriel), profil, téléchargement.
      await openPublicArticle(page, title, suffix);
      const section = page.getByRole('region', { name: trailName });
      await expect(section.getByRole('definition').filter({ hasText: /km/ }).first()).toBeVisible();
      const map = section.getByRole('region', { name: 'Carte du tracé de randonnée' });
      await map.scrollIntoViewIfNeeded();
      await expect(section.getByRole('button', { name: 'Zoom avant sur le parcours' })).toBeEnabled();
      await expect(map.locator('.leaflet-overlay-pane path').first()).toBeAttached();
      await section.getByRole('button', { name: 'Afficher le profil altimétrique' }).click();
      await expect(section.getByRole('group', { name: /^Profil altimétrique/ })).toBeVisible();

      const download = page.waitForEvent('download');
      await section.getByRole('button', { name: 'Télécharger le parcours GPX' }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/\.gpx$/);

      // Aucune requête hors de l'application, sinon vers un fournisseur de tuiles (bloquée).
      expect(externalRequests.filter(host => !mapProviders.test(host))).toEqual([]);
    } finally {
      // Retrait de la publication : les autres scénarios publics restent sur le jeu de données initial.
      await page.goto('/#/admin/articles');
      await page.getByRole('table').getByRole('row').filter({ hasText: title }).getByRole('button', { name: 'Retirer de la publication' }).click();
      await page.getByRole('dialog', { name: 'Retirer cet article de la publication ?' })
        .getByRole('button', { name: 'Retirer de la publication' }).click();
      await expect(page.getByText(/^Article retiré de la publication/).first()).toBeVisible();
    }
  });

  test('parcours du seed : le téléchargement est réservé aux membres connectés', async ({ page }) => {
    await openPublicArticle(page, articles.trail.title, 'lac');
    const section = page.getByRole('region', { name: media.gpx.name });
    await expect(section.getByText('Facile')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Télécharger le parcours GPX' })).toHaveCount(0);
    // Le visiteur est invité à se connecter, puis revient au parcours.
    await section.getByRole('link', { name: 'Se connecter pour télécharger le GPX' }).click();
    const form = page.getByRole('form', { name: 'Formulaire de connexion' });
    await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(accounts.member.email);
    await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(state.E2E_ACCOUNT_PASSWORD);
    await form.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: articles.trail.title })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('region', { name: media.gpx.name }).getByRole('button', { name: 'Télécharger le parcours GPX' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.gpx$/);
  });
});

test.describe('Parcours GPX sur mobile', { tag: '@mobile' }, () => {
  test('la carte et le profil restent utilisables sur petit écran', async ({ page }) => {
    await openPublicArticle(page, articles.trail.title, 'lac');
    const section = page.getByRole('region', { name: media.gpx.name });
    const map = section.getByRole('region', { name: 'Carte du tracé de randonnée' });
    await map.scrollIntoViewIfNeeded();
    const box = await map.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.height).toBeGreaterThan(150);
    await expect(section.getByRole('button', { name: 'Plein écran' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

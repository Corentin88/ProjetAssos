import AxeBuilder from '@axe-core/playwright';
import { type Page, type TestInfo } from '@playwright/test';
import { accounts, expect, signIn, test, uniqueSuffix } from './support/fixtures';

// Textes de présentation des pages publiques (lot V1.1-3) : modification depuis l'onglet
// d'administration de la page, affichage public immédiat, restauration avec confirmation,
// accessibilité (thèmes clair et sombre, texte agrandi, mobile) et navigation au clavier.
// Chaque test rétablit les textes d'origine : la recette suivante retrouve le site d'origine.

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PREFERENCES = 'projetassos_affichage_v1';
const INTRO_CONTACT = 'Une question sur l’adhésion, une activité ou la salle polyvalente ? Écrivez à l’association.';

async function audit(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/^Chargement/)).toHaveCount(0);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const violations = results.violations.map(item => ({ regle: item.id, cibles: item.nodes.slice(0, 5).map(node => node.target.join(' ')) }));
  await testInfo.attach(`axe ${name}`, { body: JSON.stringify(violations, null, 2), contentType: 'application/json' });
  expect.soft(violations, `violations axe confirmées sur ${name}`).toEqual([]);
}

/** Onglet « Présentation de la page Contact » de l'administration des messages. */
async function openContactPresentation(page: Page) {
  await page.goto('/#/admin/messages');
  await page.getByRole('tab', { name: 'Présentation de la page Contact' }).click();
  await expect(page.getByRole('heading', { name: 'Présentation de la page Contact' })).toBeVisible();
}

/** Rétablit les textes d'origine s'ils ont été personnalisés (confirmation comprise). */
async function restoreContact(page: Page) {
  await openContactPresentation(page);
  const restore = page.getByRole('button', { name: 'Rétablir les textes d’origine' });
  if (await restore.isDisabled()) return;
  await restore.click();
  const dialog = page.getByRole('dialog', { name: 'Rétablir les textes d’origine ?' });
  await dialog.getByRole('button', { name: 'Rétablir les textes' }).click();
  await expect(page.getByText('Textes d’origine rétablis sur le site.').first()).toBeVisible();
}

test.describe('Textes des pages publiques', () => {
  test.afterEach(async ({ page }) => {
    await signIn(page, accounts.admin);
    await restoreContact(page);
  });

  test('modification de la page Contact, affichage public et restauration', { annotation: { type: 'quota', description: 'auth 4, general 60' } }, async ({ page }) => {
    const titre = `Écrivez-nous ${uniqueSuffix()}`;
    await signIn(page, accounts.admin);
    await openContactPresentation(page);
    // Valeurs d'origine proposées, sans modifier la liste des messages.
    await expect(page.getByRole('textbox', { name: /^Introduction/ })).toHaveValue(INTRO_CONTACT);
    await page.getByRole('textbox', { name: /^Titre de la page/ }).fill(titre);
    await page.getByRole('textbox', { name: /^Introduction/ }).fill('Une idée d’atelier ? « Œuvres » et crème brûlée.\nRéponse sous 48 h.');
    await page.getByRole('textbox', { name: /^Titre du formulaire/ }).fill('Votre message');
    await page.getByRole('button', { name: 'Enregistrer les textes' }).click();
    await expect(page.getByText('Textes enregistrés : ils sont visibles sur le site.').first()).toBeVisible();
    // La section des messages reste disponible et inchangée.
    await page.getByRole('tab', { name: 'Messages reçus' }).click();
    await expect(page.getByRole('search', { name: 'Filtrer les messages' })).toBeVisible();

    // Affichage public immédiat (cache invalidé), sans HTML interprété.
    await page.goto('/#/contact');
    await expect(page.getByRole('heading', { level: 1, name: titre })).toBeVisible();
    await expect(page.getByText('Réponse sous 48 h.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Votre message' })).toBeVisible();
    // Le formulaire de contact lui-même est inchangé.
    await expect(page.getByRole('button', { name: 'Envoyer le message' })).toBeVisible();

    await restoreContact(page);
    await page.goto('/#/contact');
    await expect(page.getByRole('heading', { level: 1, name: 'Contact' })).toBeVisible();
    await expect(page.getByText(INTRO_CONTACT)).toBeVisible();
  });

  test('titre obligatoire : erreur annoncée et focus sur le champ, au clavier', { annotation: { type: 'quota', description: 'auth 4, general 45' } }, async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/messages');
    // Onglets parcourus avec les flèches, comme le prévoit le motif ARIA.
    await page.getByRole('tab', { name: 'Messages reçus' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Présentation de la page Contact' })).toBeFocused();
    await page.keyboard.press('Enter');
    const titre = page.getByRole('textbox', { name: /^Titre du formulaire/ });
    await titre.fill('');
    await page.getByRole('button', { name: 'Enregistrer les textes' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Saisissez ce titre : il ne peut pas rester vide.')).toBeVisible();
    await expect(titre).toBeFocused();
  });

  for (const [mode, preferences] of Object.entries({
    clair: { theme: 'clair' }, sombre: { theme: 'sombre' }, 'texte agrandi': { theme: 'clair', taille: 150 },
  })) {
    test(`accessibilité en mode ${mode} : administration et pages publiques`, { tag: '@a11y', annotation: { type: 'quota', description: 'auth 5, general 60' } }, async ({ page }, testInfo) => {
      test.slow();
      await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [PREFERENCES, JSON.stringify(preferences)]);
      await page.goto('/#/contact');
      await audit(page, testInfo, `contact (${mode})`);
      await page.goto('/#/association');
      await audit(page, testInfo, `association (${mode})`);
      await signIn(page, accounts.admin);
      await openContactPresentation(page);
      await audit(page, testInfo, `présentation Contact (${mode})`);
      await page.goto('/#/admin/articles');
      await page.getByText('Présentation de la page Actualités').click();
      await expect(page.getByRole('textbox', { name: /^Titre de la page/ })).toBeVisible();
      await audit(page, testInfo, `présentation Actualités (${mode})`);
      await page.goto('/#/admin/accueil');
      await expect(page.getByRole('heading', { name: 'Titres des rubriques' })).toBeVisible();
      await audit(page, testInfo, `accueil administration (${mode})`);
    });
  }

  test('pages Contact, Association et administration sur mobile @mobile', { annotation: { type: 'quota', description: 'auth 5, general 60' } }, async ({ page }, testInfo) => {
    await page.goto('/#/contact');
    await expect(page.getByRole('heading', { level: 1, name: 'Contact' })).toBeVisible();
    await audit(page, testInfo, 'contact (mobile)');
    // Aucun débordement horizontal sur un écran étroit.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto('/#/association');
    await expect(page.getByRole('heading', { level: 1, name: 'L’association' })).toBeVisible();
    await audit(page, testInfo, 'association (mobile)');
    await signIn(page, accounts.admin);
    await openContactPresentation(page);
    await audit(page, testInfo, 'présentation Contact (mobile)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

import AxeBuilder from '@axe-core/playwright';
import { type Page, type TestInfo } from '@playwright/test';
import { accounts, accountNavigation, bell, expect, signIn, state, test } from './support/fixtures';
import { articles } from '../seed/dataset.mjs';

// Audit automatique axe-core (WCAG 2.0/2.1 A et AA, règles WCAG 2.2 AA disponibles) et parcours clavier.
// Aucune règle n'est désactivée. Les violations confirmées font échouer le test ; les résultats « à vérifier »
// (incomplete) sont joints au rapport pour contrôle manuel. Ce n'est ni un audit RGAA ni une conformité déclarée.

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PREFERENCES = 'projetassos_affichage_v1';

/** Variantes d'affichage appliquées avant le chargement, comme si le visiteur les avait choisies. */
const MODES = {
  clair: { theme: 'clair' },
  sombre: { theme: 'sombre' },
  'contraste renforcé': { theme: 'clair', contraste: true },
  'texte agrandi': { theme: 'clair', taille: 150 },
} as const;

async function audit(page: Page, testInfo: TestInfo, name: string) {
  // Attente d'un état stable : chargement terminé et aucune annonce « Chargement… » visible.
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/^Chargement/)).toHaveCount(0);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = (items: typeof results.violations) => items.map(item => ({
    regle: item.id, impact: item.impact, aide: item.help, criteres: item.tags.filter(tag => tag.startsWith('wcag')),
    cibles: item.nodes.slice(0, 10).map(node => node.target.join(' ')),
  }));
  await testInfo.attach(`axe ${name}`, {
    body: JSON.stringify({ violations: summary(results.violations), aVerifier: summary(results.incomplete) }, null, 2),
    contentType: 'application/json',
  });
  if (results.incomplete.length) {
    testInfo.annotations.push({ type: 'axe à vérifier', description: `${name} : ${results.incomplete.map(item => item.id).join(', ')}` });
  }
  expect.soft(summary(results.violations), `violations axe confirmées sur ${name}`).toEqual([]);
  // Contrôle complémentaire : axe classe les doublons d'identifiants en « à vérifier » quand une copie est masquée.
  // Un identifiant référencé par ARIA ou par un libellé doit pourtant rester unique dans tout le document.
  const duplicates = await page.evaluate(() => {
    const referenced = new Set<string>();
    for (const element of document.querySelectorAll('[aria-labelledby], [aria-describedby], [aria-controls], label[for]')) {
      for (const attribute of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
        for (const id of (element.getAttribute(attribute) ?? '').split(/\s+/)) if (id) referenced.add(id);
      }
    }
    return [...referenced].filter(id => document.querySelectorAll(`[id="${CSS.escape(id)}"]`).length > 1);
  });
  expect.soft(duplicates, `identifiants référencés en double sur ${name}`).toEqual([]);
}

async function openArticle(page: Page) {
  await page.goto('/#/actualites');
  await page.getByRole('main').getByRole('link', { name: articles.trail.title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: articles.trail.title })).toBeVisible();
}

test.describe('Accessibilité automatique (axe-core)', { tag: '@a11y' }, () => {
  for (const [mode, preferences] of Object.entries(MODES)) {
    test(`pages représentatives en mode ${mode}`, { annotation: { type: 'quota', description: 'general 45' } }, async ({ page }, testInfo) => {
      test.slow();
      await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [PREFERENCES, JSON.stringify(preferences)]);

      // Pages publiques et authentification, sans session.
      await page.goto('/#/');
      await audit(page, testInfo, `accueil (${mode})`);
      await openArticle(page);
      await audit(page, testInfo, `article (${mode})`);
      await page.goto('/#/connexion');
      await audit(page, testInfo, `connexion (${mode})`);
      await page.goto('/#/inscription');
      await audit(page, testInfo, `inscription (${mode})`);

      // Espace personnel et administration, avec la session de l'administrateur.
      await signIn(page, accounts.admin);
      await page.goto('/#/mon-compte');
      await audit(page, testInfo, `mon compte (${mode})`);
      await page.goto('/#/mon-compte/securite');
      await audit(page, testInfo, `sécurité du compte (${mode})`);
      await page.goto('/#/admin');
      await audit(page, testInfo, `tableau de bord (${mode})`);
      await page.goto('/#/admin/utilisateurs');
      await audit(page, testInfo, `utilisateurs (${mode})`);
      await page.goto('/#/admin/articles');
      await audit(page, testInfo, `articles (${mode})`);
    });
  }

  test('pages publiques sur mobile @mobile', async ({ page }, testInfo) => {
    await page.goto('/#/');
    await audit(page, testInfo, 'accueil (mobile)');
    await page.getByRole('button', { name: 'Menu' }).click();
    await audit(page, testInfo, 'menu ouvert (mobile)');
    await page.keyboard.press('Escape');
    await openArticle(page);
    await audit(page, testInfo, 'article (mobile)');
    await page.goto('/#/connexion');
    await audit(page, testInfo, 'connexion (mobile)');
  });
});

test.describe('Navigation au clavier', { tag: '@a11y' }, () => {
  test('lien d’évitement, connexion au clavier et cloche', async ({ page }) => {
    await page.goto('/#/connexion');
    // Le lien d'évitement précède tout autre élément atteignable : Maj+Tab depuis le premier lien de l'en-tête
    // y revient, il devient visible au focus et Entrée place le focus sur le contenu principal.
    await page.getByRole('banner').getByRole('link').first().focus();
    await page.keyboard.press('Shift+Tab');
    const skip = page.getByRole('link', { name: 'Aller au contenu principal' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('#contenu-principal')).toBeFocused();
    await expect(page).toHaveURL(/#\/connexion$/);

    // Formulaire rempli et envoyé uniquement au clavier.
    const email = page.getByRole('textbox', { name: /^Adresse e-mail/ });
    await email.focus();
    await page.keyboard.type(accounts.keyboard.email);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: /^Mot de passe/ })).toBeFocused();
    await page.keyboard.type(state.E2E_ACCOUNT_PASSWORD);
    await page.keyboard.press('Enter');
    await expect(accountNavigation(page).getByRole('button', { name: 'Déconnexion' })).toBeVisible();

    // La cloche est atteignable et activable au clavier.
    await bell(page).focus();
    await expect(bell(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/mon-compte\/notifications/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('panneau d’affichage : focus, Échap, retour du focus, persistance et réinitialisation', async ({ page }) => {
    await page.goto('/#/');
    const open = page.getByRole('banner').getByRole('button', { name: 'Ouvrir les réglages d’accessibilité' });
    await open.focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Accessibilité et affichage' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Fermer les réglages' })).toBeFocused();

    // Option cochée au clavier : appliquée immédiatement à la page.
    await panel.getByRole('checkbox', { name: 'Contraste renforcé' }).focus();
    await page.keyboard.press('Space');
    await expect(page.locator('html')).toHaveAttribute('data-contraste-renforce', '');
    // Aide contextuelle : le premier Échap ferme l'aide, le second ferme le panneau.
    const help = panel.getByRole('button', { name: 'Informations : Contraste renforcé' });
    await help.focus();
    await page.keyboard.press('Enter');
    await expect(help).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(open).toBeFocused();

    // Le réglage survit au rechargement, puis la réinitialisation le retire.
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-contraste-renforce', '');
    await open.click();
    await panel.getByRole('button', { name: 'Réinitialiser les préférences' }).click();
    await expect(page.locator('html')).not.toHaveAttribute('data-contraste-renforce', /.*/);
    await expect(panel.getByRole('checkbox', { name: 'Contraste renforcé' })).not.toBeChecked();

    // Bascule de thème au clavier.
    await panel.getByRole('button', { name: 'Fermer les réglages' }).click();
    await page.getByRole('banner').getByRole('button', { name: 'Passer au thème nuit' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme-affichage', 'sombre');
    await expect(page.getByRole('banner').getByRole('button', { name: 'Passer au thème jour' })).toBeFocused();
  });

  test('boîte de confirmation : focus piégé puis rendu au déclencheur', async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/journal');
    const trigger = page.getByRole('button', { name: 'Supprimer cette entrée' }).first();
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Supprimer cette entrée du journal ?' });
    await expect(dialog).toBeVisible();
    // Boîte modale native : l'arrière-plan est inerte. La tabulation ne quitte la boîte que vers l'interface
    // du navigateur (document.body actif), jamais vers un élément de la page située derrière.
    for (let index = 0; index < 6; index += 1) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate(element => element.contains(document.activeElement)
        || document.activeElement === document.body || document.activeElement === null)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

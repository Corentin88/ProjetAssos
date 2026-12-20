import AxeBuilder from '@axe-core/playwright';
import { type Page, type TestInfo } from '@playwright/test';
import { accounts, expect, signIn, test, uniqueSuffix } from './support/fixtures';

// Newsletter (lot V1.1-4) : abonnement public avec double opt-in (Mailpit), inscription avec la case
// facultative, gestion depuis Mon compte et onglet d'administration. L'environnement E2E utilise la
// newsletter simulée (NEWSLETTER_SIMULATION) : parcours complets sans aucun appel à Resend.

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEUTRE = 'Si votre adresse n’est pas déjà abonnée, vous allez recevoir un e-mail pour confirmer votre abonnement.';

async function audit(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/^Chargement/)).toHaveCount(0);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const violations = results.violations.map(item => ({ regle: item.id, cibles: item.nodes.slice(0, 5).map(node => node.target.join(' ')) }));
  await testInfo.attach(`axe ${name}`, { body: JSON.stringify(violations, null, 2), contentType: 'application/json' });
  expect.soft(violations, `violations axe confirmées sur ${name}`).toEqual([]);
}

test.describe('Newsletter', () => {
  test('abonnement public depuis le pied de page, confirmation par lien et désabonnement par l’administration', { annotation: { type: 'quota', description: 'general 60' } }, async ({ page, browser, mailpit }, testInfo) => {
    const email = `newsletter.${uniqueSuffix()}@projetassos.test`;
    await mailpit.clear(email);
    await page.goto('/#/');
    const footer = page.getByRole('contentinfo');
    const signup = footer.getByRole('region', { name: 'Newsletter' });
    await expect(signup.getByText('Recevez les nouvelles publications par e-mail. Désabonnement à tout moment.')).toBeVisible();
    await audit(page, testInfo, 'accueil avec formulaire newsletter');

    // Validation côté client, sans requête.
    await signup.getByRole('textbox', { name: 'Votre adresse e-mail' }).fill('pas-une-adresse');
    await signup.getByRole('button', { name: 'M’abonner' }).click();
    await expect(signup.getByRole('alert')).toContainText('format');

    await signup.getByRole('textbox', { name: 'Votre adresse e-mail' }).fill(email);
    await signup.getByRole('button', { name: 'M’abonner' }).click();
    await expect(signup.getByRole('status')).toHaveText(NEUTRE);

    const message = await mailpit.waitFor(email, /Confirmez votre abonnement/);
    expect(message.HTML).toContain('Confirmer mon abonnement');
    const link = mailpit.link(message, 'newsletter/confirmer');
    // Ouvrir le lien ne suffit pas : la confirmation exige un clic (protection contre les analyseurs de liens).
    await page.goto('about:blank');
    await page.goto(link);
    await expect(page).not.toHaveURL(/token=/);
    await page.getByRole('button', { name: 'Confirmer mon abonnement' }).click();
    await expect(page.getByText('Abonnement confirmé')).toBeVisible();

    // Lien à usage unique.
    await page.goto('about:blank');
    await page.goto(link);
    await page.getByRole('button', { name: 'Confirmer mon abonnement' }).click();
    await expect(page.getByText('Lien invalide ou expiré')).toBeVisible();

    // Administration : l'abonné apparaît, puis est désabonné.
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const admin = await context.newPage();
    try {
      await signIn(admin, accounts.admin);
      await admin.goto('/#/admin/newsletter');
      await expect(admin.getByRole('heading', { level: 1, name: 'Newsletter' })).toBeVisible();
      await admin.getByRole('searchbox', { name: 'Rechercher une adresse' }).fill(email);
      const item = admin.getByRole('listitem').filter({ hasText: email });
      await expect(item.getByText('Abonné', { exact: true })).toBeVisible();
      await audit(admin, testInfo, 'administration newsletter');
      await item.getByRole('button', { name: `Désabonner ${email}` }).click();
      await admin.getByRole('dialog').getByRole('button', { name: 'Désabonner' }).click();
      await expect(item.getByText('Désabonné', { exact: true })).toBeVisible();

      await admin.getByRole('tab', { name: 'Configuration' }).click();
      await expect(admin.getByText('Newsletter simulée (développement et tests)')).toBeVisible();
      await expect(admin.getByText(/re_[A-Za-z0-9]/)).toHaveCount(0);
      // Vérification sur demande : en simulation, aucun appel à Resend et aucune consommation lue.
      await admin.getByRole('button', { name: 'Vérifier auprès de Resend' }).click();
      await expect(admin.getByText('Mode simulation : aucun appel à Resend.')).toBeVisible();
      await expect(admin.getByText('Consommation non fournie en simulation.')).toBeVisible();
      await audit(admin, testInfo, 'configuration newsletter');
    } finally {
      await context.close();
    }
  });

  test('inscription avec la case newsletter puis gestion depuis Mon compte', { annotation: { type: 'quota', description: 'general 50' } }, async ({ page, mailpit }, testInfo) => {
    const email = `inscription.newsletter.${uniqueSuffix()}@projetassos.test`;
    await mailpit.clear(email);
    await page.goto('/#/inscription');
    const form = page.getByRole('form', { name: 'Formulaire d\'inscription' });
    const caseNewsletter = form.getByRole('checkbox', { name: 'Je souhaite recevoir la newsletter du CAPSC d’Arches.' });
    await expect(caseNewsletter).not.toBeChecked();
    await expect(form.getByText('Recevez les nouvelles publications du CAPSC d’Arches directement par e-mail. Vous pourrez vous désabonner à tout moment depuis votre compte ou depuis les e-mails reçus.')).toBeVisible();
    const password = `Newsletter-${uniqueSuffix()}-Aa1`;
    await form.getByRole('textbox', { name: /^Prénom/ }).fill('Nina');
    await form.getByRole('textbox', { name: /^Nom/ }).fill('Abonnée');
    await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(email);
    await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(password);
    await form.getByRole('textbox', { name: /^Confirmer le mot de passe/ }).fill(password);
    await form.getByRole('checkbox', { name: /politique de confidentialité/ }).check();
    await caseNewsletter.check();
    await form.getByRole('button', { name: 'Créer mon compte' }).click();
    await expect(page).toHaveURL(/#\/mon-compte$/);

    // Nom exact : le texte d'aide contient aussi le lien « Vos données et la newsletter » (Confidentialité).
    await page.getByRole('link', { name: 'Newsletter', exact: true }).click();
    await expect(page.getByText('Confirmation en attente')).toBeVisible();
    await audit(page, testInfo, 'Mon compte newsletter');

    const message = await mailpit.waitFor(email, /Confirmez votre abonnement/);
    await page.goto(mailpit.link(message, 'newsletter/confirmer'));
    await page.getByRole('button', { name: 'Confirmer mon abonnement' }).click();
    await expect(page.getByText('Abonnement confirmé')).toBeVisible();

    await page.goto('/#/mon-compte/newsletter');
    await expect(page.getByText('Abonné', { exact: true })).toBeVisible();
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Me désabonner' }).click();
    await expect(main.getByText('Désabonné', { exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'M’abonner' })).toBeVisible();
  });
  test('champ et bouton alignés dans les deux formulaires, y compris avec un message d’erreur', async ({ page }) => {
    await page.goto('/#/');
    for (const region of [page.getByRole('main').getByRole('region', { name: 'Recevoir les nouvelles publications' }),
      page.getByRole('contentinfo').getByRole('region', { name: 'Newsletter' })]) {
      await region.scrollIntoViewIfNeeded();
      const field = region.getByRole('textbox', { name: 'Votre adresse e-mail' });
      const button = region.getByRole('button', { name: 'M’abonner' });
      for (const state of ['initial', 'erreur']) {
        if (state === 'erreur') {
          await field.fill('pas-une-adresse');
          await button.click();
          await expect(region.getByRole('alert')).toBeVisible();
        }
        const [input, action] = [(await field.boundingBox())!, (await button.boundingBox())!];
        // Même hauteur et même ligne de base (écart d'un pixel toléré pour l'arrondi).
        expect(Math.abs(input.height - action.height), state).toBeLessThanOrEqual(1);
        expect(Math.abs(input.y + input.height - (action.y + action.height)), state).toBeLessThanOrEqual(1);
      }
    }
  });
  test('formulaires lisibles sur mobile, sans défilement horizontal @mobile', async ({ page }, testInfo) => {
    await page.goto('/#/');
    // Audit en haut de page, comme la recette d'accessibilité : après défilement, l'en-tête collant
    // recouvre des liens du pied de page et fausse la règle target-size.
    await audit(page, testInfo, 'accueil mobile');
    for (const region of [page.getByRole('main').getByRole('region', { name: 'Recevoir les nouvelles publications' }),
      page.getByRole('contentinfo').getByRole('region', { name: 'Newsletter' })]) {
      await region.scrollIntoViewIfNeeded();
      const button = region.getByRole('button', { name: 'M’abonner' });
      await expect(button).toBeVisible();
      // Cible tactile d'au moins 44 px.
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto('/#/inscription');
    await expect(page.getByRole('checkbox', { name: 'Je souhaite recevoir la newsletter du CAPSC d’Arches.' })).not.toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

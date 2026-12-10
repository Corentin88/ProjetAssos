import { accounts, expect, login, submitLogin, test } from './support/fixtures';
import { articles, comments, media } from '../seed/dataset.mjs';

// Tests de fumée de l'infrastructure : vrai frontend (Caddy), vrai backend, vraie base, vrais workers.

test.describe('Infrastructure E2E', () => {
  test('la page d’accueil affiche le contenu du seed et seulement lui', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: articles.trail.title }).first()).toBeVisible();
    await expect(page.getByText(articles.draft.title)).toHaveCount(0);
    // Indépendance du stockage : la base E2E ne contient que les 2 articles publiés du seed.
    const list = await (await page.request.get('/api/v1/content/articles')).json();
    expect(list.total).toBe(2);
    const titles = JSON.stringify(list.articles);
    expect(titles).toContain(articles.trail.title);
    expect(titles).toContain(articles.assembly.title);
    expect(titles).not.toContain(articles.draft.title);
    // L'ancien instantané monolithique n'est plus servi.
    expect((await page.request.get('/api/v1/content')).status()).toBe(404);
  });

  test('un article publié affiche son image, son parcours et ses commentaires', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: articles.trail.title }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: articles.trail.title })).toBeVisible();
    // L'image provient du volume de stockage E2E, servie par le backend.
    const image = page.getByRole('img', { name: media.illustration.alt });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    // Déclinaison servie par Caddy : WebP, revalidation obligatoire (pas de cache immuable) et 304 sur l'ETag.
    const variantUrl = (await image.getAttribute('srcset'))?.split(', ')[0]?.split(' ')[0];
    expect(variantUrl).toMatch(/\/api\/v1\/media\/[0-9a-f-]{36}\/variants\/360\?v=\d+$/);
    const variant = await page.request.get(variantUrl!);
    expect(variant.status()).toBe(200);
    expect(variant.headers()['content-type']).toBe('image/webp');
    expect(variant.headers()['cache-control']).toBe('no-cache');
    const revalidated = await page.request.get(variantUrl!, { headers: { 'If-None-Match': variant.headers().etag } });
    expect(revalidated.status()).toBe(304);
    await expect(page.getByText(comments.root)).toBeVisible();
    await expect(page.getByText(comments.reply)).toBeVisible();
  });

  test('un membre se connecte et accède à Mon compte', async ({ page }) => {
    await login(page, accounts.member);
    await page.goto('/#/mon-compte');
    await expect(page.getByRole('heading', { level: 1, name: 'Mon compte' })).toBeVisible();
    await expect(page.getByText(accounts.member.email)).toBeVisible();
  });

  test('un administrateur se connecte et accède à l’administration', async ({ page }) => {
    await login(page, accounts.admin);
    await page.goto('/#/admin');
    await expect(page.getByRole('heading', { name: /Actions/ })).toBeVisible();
    await page.goto('/#/admin/messages');
    await expect(page.getByText('Question sur les sorties (recette)')).toBeVisible();
  });

  test('un compte suspendu ne peut pas se connecter', async ({ page }) => {
    await submitLogin(page, accounts.suspended);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByText('Vous êtes connecté.')).toHaveCount(0);
    await page.goto('/#/mon-compte');
    await expect(page.getByRole('heading', { level: 1, name: 'Mon compte' })).toHaveCount(0);
  });

  test('les workers convertissent et affichent le document joint', { annotation: { type: 'quota', description: 'general 45' } }, async ({ page }) => {
    await login(page, accounts.member);
    await page.goto('/');
    await page.getByRole('link', { name: articles.assembly.title }).first().click();
    // Aperçu prêt : LibreOffice (document-worker) a converti le RTF, poppler (pdf-worker) a compté ses pages.
    await page.getByRole('button', { name: `Visualiser ${media.document.name}` }).click();
    const dialog = page.getByRole('dialog', { name: media.document.name });
    await expect(dialog).toBeVisible();
    // La page affichée est un PNG rendu à la demande par le pdf-worker.
    const rendered = dialog.locator('img').first();
    await expect.poll(() => rendered.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth))
      .toBeGreaterThan(0);
  });
});

test.describe('Courriels', () => {
  test('une demande de réinitialisation est reçue dans Mailpit avec un lien de test exploitable', async ({ page, mailpit }) => {
    const account = accounts.mail;
    await mailpit.clear(account.email);
    expect(await mailpit.relayEnabled()).toBe(false);

    await page.goto('/#/mot-de-passe-oublie');
    await page.getByLabel('Adresse e-mail du compte').fill(account.email);
    await page.getByRole('button', { name: 'Envoyer la demande' }).click();
    await expect(page.getByText('Demande enregistrée')).toBeVisible();

    const message = await mailpit.waitFor(account.email);
    expect(message.To.map(recipient => recipient.Address)).toEqual([account.email]);
    expect(message.From.Address).toBe('ne-pas-repondre@projetassos.test');
    const link = /https:\/\/localhost:\d+\/#\/reinitialiser-mot-de-passe\?token=[^\s"<]+/.exec(message.Text)?.[0];
    expect(link, 'lien de réinitialisation dans le courriel').toBeTruthy();

    // Le lien pointe vers l'environnement E2E et ouvre le formulaire, sans changer le mot de passe ici.
    await page.goto(link!);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByLabel(/Nouveau mot de passe/).first()).toBeVisible();
  });
});

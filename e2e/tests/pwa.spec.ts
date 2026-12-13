import { type Page } from '@playwright/test';
import { accounts, expect, signIn, test } from './support/fixtures';

// PWA, uniquement dans le projet « pwa-chromium » où le service worker est autorisé (étiquette @pwa).
// Émulation Chromium de bureau : ce n'est pas une validation d'installation sur un vrai iOS ou Android.
// La stratégie testée est celle du service worker existant : précache des ressources publiques du build,
// page hors connexion pour les seules entrées publiques, aucune réponse d'API ni donnée privée en cache.

async function activeWorker(page: Page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return { state: registration.active?.state, scope: registration.scope, script: registration.active?.scriptURL };
  });
}

async function cachedUrls(page: Page) {
  return page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(`${name} ${request.url}`);
    }
    return urls;
  });
}

test.describe('Application installable (PWA) @pwa', () => {
  test('manifeste, icônes et en-têtes de mise en cache', async ({ page, request }) => {
    await page.goto('/');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBeTruthy();
    const response = await request.get(new URL(href!, page.url()).href);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toContain('application/manifest+json');
    expect(response.headers()['cache-control']).toBe('no-cache');
    const manifest = await response.json();
    expect(manifest).toMatchObject({ name: "CAPSC d'Arches", short_name: 'CAPSC', display: 'standalone', start_url: './', scope: './', lang: 'fr' });
    // Chaque icône déclarée est servie en PNG ; une icône « maskable » est fournie.
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      const image = await request.get(new URL(icon.src, response.url()).href);
      expect(image.ok(), icon.src).toBe(true);
      expect(image.headers()['content-type']).toBe('image/png');
    }
    // Le script du worker n'est jamais mis en cache HTTP : une nouvelle version est toujours détectée.
    const worker = await request.get('/service-worker.js');
    expect(worker.headers()['cache-control']).toBe('no-cache');
  });

  test('enregistrement, activation, précache public et comportement hors connexion', { annotation: { type: 'quota', description: 'auth 6' } }, async ({ page, context }) => {
    test.slow();
    // Session de membre ouverte : ses réponses ne doivent jamais entrer dans Cache Storage.
    await signIn(page, accounts.member);
    // « ready » est résolu dès l'activation commencée : on attend la fin de l'activation.
    await expect.poll(() => activeWorker(page)).toMatchObject({ state: 'activated', script: expect.stringMatching(/\/service-worker\.js$/) });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.goto('/#/mon-compte');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Contenu du cache : ressources du build, page hors connexion et icône ; rien d'autre.
    const cached = await cachedUrls(page);
    expect(cached.length).toBeGreaterThan(3);
    expect(cached.some(entry => entry.endsWith('/pwa/offline.html'))).toBe(true);
    for (const entry of cached) {
      expect(entry, 'entrée de cache inattendue').toMatch(/ https:\/\/[^/]+\/(assets\/[\w.-]+|pwa\/offline\.html|pwa\/retry\.js|pwa\/capsc-logo\.webp)$/);
    }
    // Précache limité au site public : ni modules d'administration ni polices .woff de repli.
    expect(cached.filter(entry => /\/assets\/(AdminLayout|RichBlockEditor|ArticleEditor)-/.test(entry))).toEqual([]);
    expect(cached.filter(entry => /\.woff$/.test(entry))).toEqual([]);

    // Hors connexion : les ressources précachées restent disponibles, l'API ne l'est pas.
    await context.setOffline(true);
    const asset = cached.find(entry => /\/assets\/.+\.js$/.test(entry))!.split(' ')[1];
    expect(await page.evaluate(async url => (await fetch(url)).status, asset)).toBe(200);
    expect(await page.evaluate(async () => {
      try { return (await fetch('/api/v1/profiles/me', { credentials: 'include' })).status; } catch { return 'erreur réseau'; }
    })).toBe('erreur réseau');

    // Une route privée rechargée hors connexion affiche la page d'indisponibilité, sans aucune donnée du compte.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Connexion Internet indisponible' })).toBeVisible();
    await expect(page.getByText(accounts.member.email)).toHaveCount(0);
    await expect(page.getByText(accounts.member.firstName)).toHaveCount(0);

    // Retour en ligne : « Réessayer » recharge l'application et la session est toujours active.
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Connexion Internet indisponible' })).toBeHidden();
    await expect(page).toHaveURL(/#\/mon-compte/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Déconnexion' })).toBeVisible();
  });

  test('les modules d’administration sont mis en cache pour une fenêtre d’administrateur', async ({ page }) => {
    test.slow();
    await signIn(page, accounts.admin);
    await expect.poll(() => activeWorker(page)).toMatchObject({ state: 'activated' });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.goto('/#/admin');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Tout le groupe d'administration du build courant, y compris les éditeurs non encore ouverts.
    await expect.poll(async () => (await cachedUrls(page)).filter(entry => /\/assets\/(AdminLayout|RichBlockEditor|ArticleEditor)-[\w-]{8}\.js$/.test(entry)).length,
      { timeout: 15_000 }).toBe(3);
  });

  test('perte de connexion signalée dans l’application ouverte', async ({ page, context }) => {
    await page.goto('/#/actualites');
    await activeWorker(page);
    await context.setOffline(true);
    const notice = page.getByRole('region', { name: 'Connexion Internet' });
    await expect(notice.getByRole('status')).toHaveText('Connexion Internet indisponible.');
    await context.setOffline(false);
    await expect(notice).toBeHidden();
    // Aucune mise à jour n'est annoncée tant qu'aucun nouveau build n'est publié.
    await expect(page.getByRole('region', { name: 'Mise à jour de l’application' })).toHaveCount(0);
  });
});

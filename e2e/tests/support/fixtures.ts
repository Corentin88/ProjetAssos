import { expect, test as base, type APIRequestContext, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { readState } from '../../scripts/state.mjs';
import { accounts } from '../../seed/dataset.mjs';
import { pacedQuotas, recordUsage, savedSession, saveSession, takeUsage } from './quotas.mjs';

const state = readState();
const appHost = `localhost:${state.E2E_HTTPS_PORT}`;

export type Account = { email: string; firstName: string; lastName: string; role: string };

/** Client de l'API Mailpit (boucle locale) : lecture et isolement des courriels par destinataire. */
export class Mailpit {
  constructor(private readonly request: APIRequestContext) {}

  private url(path: string) {
    return `http://127.0.0.1:${state.E2E_MAILPIT_PORT}/api/v1${path}`;
  }

  /** Supprime les messages d'un destinataire : un test ne lit jamais le courriel d'un autre. */
  async clear(to: string) {
    const response = await this.request.delete(this.url(`/search?query=${encodeURIComponent(`to:"${to}"`)}`));
    expect(response.ok()).toBeTruthy();
  }

  /** Attend un message pour ce destinataire, par interrogation explicite de l'API (pas de délai fixe). */
  async waitFor(to: string, subject?: RegExp) {
    let found: { ID: string; Subject: string } | undefined;
    await expect.poll(async () => {
      const response = await this.request.get(this.url(`/search?query=${encodeURIComponent(`to:"${to}"`)}`));
      const messages: { ID: string; Subject: string }[] = (await response.json()).messages ?? [];
      found = messages.find(message => !subject || subject.test(message.Subject));
      return Boolean(found);
    }, { message: `courriel pour ${to}`, timeout: 15_000 }).toBe(true);
    const response = await this.request.get(this.url(`/message/${found!.ID}`));
    return await response.json() as {
      From: { Address: string }; To: { Address: string }[]; Subject: string; Text: string; HTML: string;
    };
  }

  /** Premier lien de l'environnement E2E (hôte et port de recette) du courriel contenant `fragment`. */
  link(message: { Text: string }, fragment: string) {
    const links = message.Text.match(new RegExp(`https://localhost:${state.E2E_HTTPS_PORT}/[^\\s"<>]+`, 'g')) ?? [];
    const link = links.find(candidate => candidate.includes(fragment));
    expect(link, `lien « ${fragment} » dans le courriel`).toBeTruthy();
    return link!;
  }

  async relayEnabled() {
    const response = await this.request.get(this.url('/webui'));
    return Boolean((await response.json()).MessageRelay?.Enabled);
  }
}

/** Saisie réelle du formulaire de connexion, comme un utilisateur. */
export async function submitLogin(page: Page, account: Account, { password = state.E2E_ACCOUNT_PASSWORD, remember = false } = {}) {
  await page.goto('/#/connexion');
  const form = page.getByRole('form', { name: 'Formulaire de connexion' });
  await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(account.email);
  await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(password);
  if (remember) await form.getByRole('checkbox', { name: 'Rester connecté' }).check();
  await form.getByRole('button', { name: 'Se connecter', exact: true }).click();
}

/** Connexion réussie : attend la confirmation affichée par l'application avant de poursuivre. */
export async function login(page: Page, account: Account, options?: Parameters<typeof submitLogin>[2]) {
  await submitLogin(page, account, options);
  await expect(page.getByText('Vous êtes connecté.').first()).toBeVisible();
  // La redirection qui suit la connexion est terminée avant toute autre navigation du test.
  await expect(page).not.toHaveURL(/#\/connexion/);
}

const sessionOwners = new WeakMap<BrowserContext, string>();

/**
 * Ouvre une session pour les parcours qui ne testent pas l'authentification elle-même :
 * la session laissée par le test précédent du même compte est reprise (le cookie de renouvellement,
 * en rotation, est transmis d'un test au suivant) ; à défaut, connexion réelle par le formulaire.
 * Les scénarios d'authentification utilisent toujours `login`.
 */
export async function signIn(page: Page, account: Account) {
  const cookies = savedSession(account.email);
  if (cookies.length) {
    await page.context().addCookies(cookies);
    // Un simple changement de fragment ne recharge pas l'application : chargement complet garanti.
    if (page.url() !== 'about:blank') await page.goto('about:blank');
    const refresh = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/refresh'));
    await page.goto('/#/');
    if ((await refresh).ok()) {
      // Navigation compacte (mobile, texte agrandi) : le compte est alors dans le menu.
      await expect(accountNavigation(page).getByRole('button', { name: 'Déconnexion' })
        .or(page.getByRole('banner').getByRole('button', { name: 'Menu' }))).toBeVisible();
      sessionOwners.set(page.context(), account.email);
      return;
    }
    await page.context().clearCookies();
  }
  await login(page, account);
  sessionOwners.set(page.context(), account.email);
}

/** Zone « Compte et session » de l'en-tête (affichage bureau). */
export function accountNavigation(page: Page) {
  return page.getByRole('banner').getByRole('navigation', { name: 'Compte et session' });
}

/** Lien de la cloche, dont le nom accessible porte le nombre de notifications non lues. */
export function bell(page: Page) {
  return accountNavigation(page).getByRole('link', { name: /^Notifications :/ });
}

/** Identifiant court et unique pour les données créées pendant un test (rejouable sans nouveau seed). */
export function uniqueSuffix() {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

type QuotaBudget = { auth: number; general: number };

/**
 * Budget par défaut, mesuré sur la recette (requêtes réelles par test, voir test-results/quotas.jsonl) :
 * il couvre la plupart des scénarios avec une marge. Un scénario plus gourmand le déclare par l'annotation
 * `{ type: 'quota', description: 'auth 10, general 60' }` (consommation mesurée + 2 en auth, + 20 % et 3
 * en général). Les quotas du backend, eux, ne changent jamais.
 */
const defaultBudget: QuotaBudget = { auth: 5, general: 40 };

function quotaBudget(testInfo: TestInfo): QuotaBudget {
  const declared = testInfo.annotations.find(annotation => annotation.type === 'quota')?.description;
  if (!declared) return { ...defaultBudget };
  const budget = { ...defaultBudget };
  for (const part of declared.split(',')) {
    const match = part.trim().match(/^(auth|general) (\d+)$/);
    if (!match) throw new Error(`Annotation « quota » invalide : « ${declared} » (attendu : « auth 10, general 60 »).`);
    budget[match[1] as keyof QuotaBudget] = Number(match[2]);
  }
  return budget;
}

/** Une attente imposée par les quotas n'est pas imputée au délai du test. */
function extendTimeout(testInfo: TestInfo) {
  return (milliseconds: number) => testInfo.setTimeout(testInfo.timeout + milliseconds);
}

/**
 * Règles réseau communes à tout contexte de navigateur de la recette : aucune requête vers un tiers
 * (tuiles IGN/OSM, YouTube, Google), bloquée et consignée ; requêtes vers l'API espacées pour respecter
 * les quotas réels du backend, qui ne sont jamais désactivés.
 */
export async function guardContext(context: BrowserContext, testInfo: TestInfo, blocked: string[] = []) {
  await context.route(() => true, async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.host !== appHost) {
      blocked.push(url.host);
      return route.abort('blockedbyclient');
    }
    await pacedQuotas.wait(route.request().method(), url.pathname, extendTimeout(testInfo));
    // La page a pu être fermée pendant l'attente : la requête est alors simplement abandonnée.
    return route.continue().catch(() => {});
  });
  return blocked;
}

/** Second navigateur indépendant (autre appareil du même utilisateur, par exemple), soumis aux mêmes règles. */
export async function secondContext(browser: Browser, testInfo: TestInfo) {
  const context = await browser.newContext({
    baseURL: `https://${state.PUBLIC_DOMAIN}`, ignoreHTTPSErrors: true, serviceWorkers: 'block',
    locale: 'fr-FR', timezoneId: 'Europe/Paris',
  });
  await guardContext(context, testInfo);
  return context;
}

export const test = base.extend<{ mailpit: Mailpit; externalRequests: string[] }>({
  externalRequests: [async ({ context }, use, testInfo) => {
    // Budget réservé avant le test : il doit couvrir toute sa consommation, sinon une requête attendrait la
    // fenêtre suivante en plein parcours. Trop large, il fait attendre une fenêtre inutilement.
    const budget = quotaBudget(testInfo);
    const waited = await pacedQuotas.reserve(budget, extendTimeout(testInfo));
    if (waited) testInfo.annotations.push({ type: 'attente-quota', description: `${Math.round(waited / 1000)} s avant le test` });
    takeUsage();
    await use(await guardContext(context, testInfo));
    // Consommation réelle, comparable au budget réservé : base des annotations « quota » des scénarios.
    const used = takeUsage();
    const requests: Record<string, number> = used.requests;
    testInfo.annotations.push({ type: 'quota-utilisé', description: Object.entries(requests).map(([name, count]) => `${name} ${count}`).join(', ') });
    const exceeded = (Object.keys(budget) as (keyof QuotaBudget)[]).filter(name => (requests[name] ?? 0) > budget[name]);
    if (exceeded.length) {
      // Signalé sans faire échouer le test : le budget du scénario est à relever (annotation « quota »).
      const detail = exceeded.map(name => `${name} ${requests[name]} > ${budget[name]}`).join(', ');
      testInfo.annotations.push({ type: 'quota-dépassé', description: detail });
      console.warn(`[quota] Budget dépassé (${detail}) : ${testInfo.titlePath.join(' › ')}`);
    }
    recordUsage({ project: testInfo.project.name, file: testInfo.file.split(/[\\/]/).pop(), title: testInfo.title, status: testInfo.status,
      requests: used.requests, paths: used.paths, waitedBeforeMs: waited, waitedDuringMs: used.waitedMs });
    // La session en rotation est transmise au prochain test du même compte.
    const owner = sessionOwners.get(context);
    if (owner) saveSession(owner, await context.cookies());
  }, { auto: true }],
  mailpit: async ({ playwright }, use) => {
    const request = await playwright.request.newContext();
    await use(new Mailpit(request));
    await request.dispose();
  },
});

export { expect, accounts, state };

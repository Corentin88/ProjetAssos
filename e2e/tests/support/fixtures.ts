import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import { readState } from '../../scripts/state.mjs';
import { accounts } from '../../seed/dataset.mjs';

const state = readState();
const appHost = `localhost:${state.E2E_HTTPS_PORT}`;

export type Account = (typeof accounts)[keyof typeof accounts];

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
  async waitFor(to: string) {
    let found: { ID: string } | undefined;
    await expect.poll(async () => {
      const response = await this.request.get(this.url(`/search?query=${encodeURIComponent(`to:"${to}"`)}`));
      found = (await response.json()).messages?.[0];
      return Boolean(found);
    }, { message: `courriel pour ${to}`, timeout: 15_000 }).toBe(true);
    const response = await this.request.get(this.url(`/message/${found!.ID}`));
    return await response.json() as {
      From: { Address: string }; To: { Address: string }[]; Subject: string; Text: string; HTML: string;
    };
  }

  async relayEnabled() {
    const response = await this.request.get(this.url('/webui'));
    return Boolean((await response.json()).MessageRelay?.Enabled);
  }
}

/** Saisie réelle du formulaire de connexion, comme un utilisateur. */
export async function submitLogin(page: Page, account: Account) {
  await page.goto('/#/connexion');
  const form = page.getByRole('form', { name: 'Formulaire de connexion' });
  await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(account.email);
  await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(state.E2E_ACCOUNT_PASSWORD);
  await form.getByRole('button', { name: 'Se connecter', exact: true }).click();
}

/** Connexion réussie : attend la confirmation affichée par l'application avant de poursuivre. */
export async function login(page: Page, account: Account) {
  await submitLogin(page, account);
  await expect(page.getByText('Vous êtes connecté.').first()).toBeVisible();
}

export const test = base.extend<{ mailpit: Mailpit; externalRequests: string[] }>({
  // Aucune requête vers un service tiers (tuiles IGN/OSM, YouTube, Google) : bloquée et consignée.
  externalRequests: [async ({ context }, use) => {
    const blocked: string[] = [];
    await context.route(() => true, route => {
      const url = new URL(route.request().url());
      if (url.host === appHost || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      blocked.push(url.host);
      return route.abort('blockedbyclient');
    });
    await use(blocked);
  }, { auto: true }],
  mailpit: async ({ playwright }, use) => {
    const request = await playwright.request.newContext();
    await use(new Mailpit(request));
    await request.dispose();
  },
});

export { expect, accounts, state };

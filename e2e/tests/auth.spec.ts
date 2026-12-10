import { accountNavigation, accounts, expect, login, secondContext, state, submitLogin, test, uniqueSuffix } from './support/fixtures';

// Parcours d'authentification réels : chaque scénario saisit les formulaires (aucune session réutilisée).
// Les comptes modifiés (mot de passe, profil, sessions) sont dédiés à un seul scénario.

const refreshCookie = 'projetassos_refresh';

/**
 * Mot de passe aléatoire (Web Crypto, 128 bits, 32 caractères hexadécimaux) conforme à la longueur exigée
 * (12 à 128 caractères) et garanti différent du mot de passe commun des comptes fictifs : un refus ne peut
 * donc venir que de la valeur incorrecte, jamais d'une coïncidence ou d'une longueur invalide.
 */
function randomPasswordDifferentFromAccounts() {
  let candidate: string;
  do {
    candidate = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  } while (candidate === state.E2E_ACCOUNT_PASSWORD);
  return candidate;
}

async function logout(page: import('@playwright/test').Page) {
  await accountNavigation(page).getByRole('button', { name: 'Déconnexion' }).click();
  await expect(accountNavigation(page).getByRole('link', { name: 'Connexion' })).toBeVisible();
}

test.describe('Authentification', () => {
  test('inscription selon les règles actuelles : validation, activation immédiate, espace personnel', async ({ page }) => {
    const email = `inscription.${uniqueSuffix()}@projetassos.test`;
    await page.goto('/#/inscription');
    const form = page.getByRole('form', { name: 'Formulaire d\'inscription' });
    await form.getByRole('textbox', { name: /^Prénom/ }).fill('Olivia');
    await form.getByRole('textbox', { name: /^Nom/ }).fill('Inscrite');
    await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(email);
    await form.getByRole('textbox', { name: /^Mot de passe/ }).fill('court');
    await form.getByRole('textbox', { name: /^Confirmer le mot de passe/ }).fill('autre');
    await form.getByRole('button', { name: 'Créer mon compte' }).click();
    // Validation côté client : 12 caractères minimum, confirmation identique, consentement obligatoire.
    await expect(form.getByText(/au moins 12 caractères/).first()).toBeVisible();
    await expect(form.getByText('La confirmation ne correspond pas au mot de passe saisi.')).toBeVisible();
    await expect(form.getByText(/accepter la politique de confidentialité/)).toBeVisible();

    const password = `Inscription-${uniqueSuffix()}-Aa1`;
    await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(password);
    await form.getByRole('textbox', { name: /^Confirmer le mot de passe/ }).fill(password);
    await form.getByRole('checkbox', { name: /politique de confidentialité/ }).check();
    await form.getByRole('button', { name: 'Créer mon compte' }).click();
    await expect(page.getByText('Votre compte est activé.').first()).toBeVisible();
    await expect(page).toHaveURL(/#\/mon-compte$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Mon compte' })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();

    // Une seconde inscription avec la même adresse est refusée.
    await logout(page);
    await page.goto('/#/inscription');
    await form.getByRole('textbox', { name: /^Prénom/ }).fill('Olivia');
    await form.getByRole('textbox', { name: /^Nom/ }).fill('Doublon');
    await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(email);
    await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(password);
    await form.getByRole('textbox', { name: /^Confirmer le mot de passe/ }).fill(password);
    await form.getByRole('checkbox', { name: /politique de confidentialité/ }).check();
    await form.getByRole('button', { name: 'Créer mon compte' }).click();
    await expect(form.getByText('Cette adresse e-mail est déjà utilisée.')).toBeVisible();
  });

  test('des identifiants incorrects sont refusés sans ouvrir de session', async ({ page, context }) => {
    const wrongLoginPassword = randomPasswordDifferentFromAccounts();
    await submitLogin(page, accounts.member, { password: wrongLoginPassword });
    await expect(page.getByRole('alert').filter({ hasText: 'Connexion impossible' })).toBeVisible();
    await expect(page.getByText('Vous êtes connecté.')).toHaveCount(0);
    expect((await context.cookies()).some(cookie => cookie.name === refreshCookie)).toBe(false);
    // Un compte inexistant reçoit la même réponse (pas d'énumération des adresses).
    await submitLogin(page, { ...accounts.member, email: 'personne@projetassos.test' });
    await expect(page.getByRole('alert').filter({ hasText: 'Connexion impossible' })).toBeVisible();
  });

  test('connexion, persistance de session, option « Rester connecté » et déconnexion', { annotation: { type: 'quota', description: 'auth 9, general 60' } }, async ({ page, context }) => {
    const refresh = async () => (await context.cookies()).find(cookie => cookie.name === refreshCookie);

    // Sans « Rester connecté » : cookie de session (supprimé à la fermeture du navigateur).
    await login(page, accounts.member);
    expect((await refresh())?.expires).toBe(-1);
    await page.reload();
    await expect(accountNavigation(page).getByRole('link', { name: 'Mon compte' })).toBeVisible();
    await logout(page);
    expect(await refresh()).toBeUndefined();

    // Avec « Rester connecté » : cookie persistant, httpOnly, sécurisé et limité au même site.
    await login(page, accounts.member, { remember: true });
    const persistent = await refresh();
    expect(persistent?.expires).toBeGreaterThan(Date.now() / 1000 + 24 * 3600);
    expect(persistent).toMatchObject({ httpOnly: true, secure: true });
    expect(['Strict', 'Lax']).toContain(persistent?.sameSite);
    await page.reload();
    await page.goto('/#/mon-compte');
    await expect(page.getByRole('heading', { level: 1, name: 'Mon compte' })).toBeVisible();

    // Après déconnexion, l'espace personnel redemande une connexion.
    await logout(page);
    await page.goto('/#/mon-compte');
    await expect(page).toHaveURL(/#\/connexion$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Connexion' })).toBeVisible();
  });

  test('une route protégée renvoie vers la connexion puis vers la page demandée', async ({ page }) => {
    await page.goto('/#/mon-compte/mes-commentaires');
    await expect(page).toHaveURL(/#\/connexion$/);
    await expect(page.getByText('La page demandée nécessite d’être connecté.')).toBeVisible();
    const form = page.getByRole('form', { name: 'Formulaire de connexion' });
    await form.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(accounts.member.email);
    await form.getByRole('textbox', { name: /^Mot de passe/ }).fill(state.E2E_ACCOUNT_PASSWORD);
    await form.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await expect(page).toHaveURL(/#\/mon-compte\/mes-commentaires$/);
    await expect(page.getByRole('heading', { level: 2, name: 'Mes commentaires' })).toBeVisible();

    // Un membre authentifié n'accède pas à l'administration.
    await page.goto('/#/admin/utilisateurs');
    await expect(page.getByRole('heading', { level: 1, name: 'Accès réservé aux administrateurs' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Utilisateurs' })).toHaveCount(0);
    await expect(accountNavigation(page).getByRole('link', { name: 'Administration' })).toHaveCount(0);

    // Un visiteur anonyme est renvoyé vers la connexion depuis l'administration.
    await page.goto('/#/');
    await logout(page);
    await page.goto('/#/admin');
    await expect(page).toHaveURL(/#\/connexion$/);
  });
});

test.describe('Mot de passe', () => {
  test('réinitialisation complète par le lien reçu dans Mailpit', { annotation: { type: 'quota', description: 'auth 10' } }, async ({ page, mailpit }) => {
    const account = accounts.resetter;
    await mailpit.clear(account.email);
    await page.goto('/#/connexion');
    await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click();
    await page.getByLabel('Adresse e-mail du compte').fill(account.email);
    await page.getByRole('button', { name: 'Envoyer la demande' }).click();
    await expect(page.getByText('Demande enregistrée')).toBeVisible();

    const message = await mailpit.waitFor(account.email);
    const resetForm = async (value: string) => {
      // Nouveau document à chaque ouverture du lien, comme depuis un client de messagerie.
      await page.goto('about:blank');
      await page.goto(mailpit.link(message, 'reinitialiser-mot-de-passe'));
      await page.getByRole('textbox', { name: /^Nouveau mot de passe/ }).fill(value);
      await page.getByRole('textbox', { name: /^Confirmer le nouveau mot de passe/ }).fill(value);
      await page.getByRole('button', { name: 'Enregistrer le nouveau mot de passe' }).click();
    };
    const password = `Reinit-${uniqueSuffix()}-Aa1`;
    await resetForm(password);
    await expect(page.getByText('Mot de passe modifié').first()).toBeVisible();

    // Le lien est à usage unique.
    await resetForm(`${password}x`);
    await expect(page.getByText(/Lien de réinitialisation inutilisable|Réinitialisation impossible/).first()).toBeVisible();

    // L'ancien mot de passe est refusé, le nouveau ouvre une session.
    await submitLogin(page, account);
    await expect(page.getByRole('alert').filter({ hasText: 'Connexion impossible' })).toBeVisible();
    await login(page, account, { password });
  });

  test('modification du mot de passe depuis l’espace personnel', { annotation: { type: 'quota', description: 'auth 9, general 45' } }, async ({ page }) => {
    const account = accounts.password;
    const changePassword = async (current: string, next: string) => {
      await page.goto('/#/mon-compte/securite');
      const section = page.getByRole('region', { name: 'Mot de passe' });
      await section.getByRole('textbox', { name: /^Mot de passe actuel/ }).fill(current);
      await section.getByRole('textbox', { name: /^Nouveau mot de passe/ }).fill(next);
      await section.getByRole('textbox', { name: /^Confirmer le nouveau mot de passe/ }).fill(next);
      await section.getByRole('button', { name: 'Modifier mon mot de passe' }).click();
      // Toutes les sessions sont invalidées : retour à la connexion.
      await expect(page.getByText(/Mot de passe modifié\. Toutes vos sessions ont été invalidées/).first()).toBeVisible();
      await expect(accountNavigation(page).getByRole('link', { name: 'Connexion' })).toBeVisible();
    };

    await login(page, account);
    // Un mot de passe actuel erroné est refusé.
    await page.goto('/#/mon-compte/securite');
    const section = page.getByRole('region', { name: 'Mot de passe' });
    const wrongCurrentPassword = randomPasswordDifferentFromAccounts();
    // Nouveau mot de passe valide en longueur : le refus vient uniquement du mot de passe actuel erroné.
    const rejectedNewPassword = randomPasswordDifferentFromAccounts();
    await section.getByRole('textbox', { name: /^Mot de passe actuel/ }).fill(wrongCurrentPassword);
    await section.getByRole('textbox', { name: /^Nouveau mot de passe/ }).fill(rejectedNewPassword);
    await section.getByRole('textbox', { name: /^Confirmer le nouveau mot de passe/ }).fill(rejectedNewPassword);
    await section.getByRole('button', { name: 'Modifier mon mot de passe' }).click();
    await expect(page.getByRole('alert').or(page.getByText(/incorrect/i)).first()).toBeVisible();
    await expect(accountNavigation(page).getByRole('button', { name: 'Déconnexion' })).toBeVisible();

    const temporary = `Temporaire-${uniqueSuffix()}-Aa1`;
    await changePassword(state.E2E_ACCOUNT_PASSWORD, temporary);
    await submitLogin(page, account);
    await expect(page.getByRole('alert').filter({ hasText: 'Connexion impossible' })).toBeVisible();
    await login(page, account, { password: temporary });
    // Remise du mot de passe commun : le scénario reste rejouable sans nouveau seed.
    await changePassword(temporary, state.E2E_ACCOUNT_PASSWORD);
  });
});

test.describe('Compte', () => {
  test('modification du profil et du nom public', async ({ page }) => {
    const account = accounts.profile;
    await login(page, account);
    await page.goto('/#/mon-compte');
    const informations = page.getByRole('region', { name: 'Mes informations' });
    const lastName = `Profil-${uniqueSuffix()}`;
    await informations.getByRole('textbox', { name: /^Nom/ }).fill(lastName);
    await informations.getByRole('button', { name: 'Enregistrer mes informations' }).click();
    await expect(page.getByText('Vos informations ont été enregistrées.').first()).toBeVisible();
    // Champ vide refusé.
    await informations.getByRole('textbox', { name: /^Prénom/ }).fill('');
    await informations.getByRole('button', { name: 'Enregistrer mes informations' }).click();
    await expect(informations.getByRole('textbox', { name: /^Prénom/ })).toHaveAttribute('aria-invalid', 'true');

    const identity = page.getByRole('region', { name: 'Identité publique' });
    // Choisit l'autre format que celui enregistré (scénario rejouable sans nouveau seed).
    const publicName = identity.getByRole('combobox', { name: /^Nom public préféré/ });
    const chosen = await publicName.evaluate((select: HTMLSelectElement) => select.options[select.selectedIndex === 0 ? 1 : 0].value);
    await publicName.selectOption(chosen);
    await identity.getByRole('button', { name: 'Enregistrer le nom public' }).click();
    await expect(page.getByText('Votre nom public préféré a été enregistré.').first()).toBeVisible();

    // Les valeurs sont relues depuis le serveur après rechargement.
    await page.reload();
    await expect(page.getByRole('region', { name: 'Mes informations' }).getByRole('textbox', { name: /^Nom/ })).toHaveValue(lastName);
    await expect(page.getByRole('region', { name: 'Mes informations' }).getByRole('textbox', { name: /^Prénom/ }))
      .toHaveValue(account.firstName);
    await expect(page.getByRole('region', { name: 'Identité publique' }).getByRole('combobox')).toHaveValue(chosen);
  });

  test('consultation et fermeture des sessions actives', { annotation: { type: 'quota', description: 'auth 7, general 50' } }, async ({ page, browser }, testInfo) => {
    const account = accounts.sessions;
    await login(page, account);
    // Un second appareil ouvre une autre session du même compte.
    const other = await secondContext(browser, testInfo);
    const otherPage = await other.newPage();
    await login(otherPage, account);

    await page.goto('/#/mon-compte/securite');
    const devices = page.getByRole('region', { name: 'Mes appareils et connexions' });
    await devices.getByRole('button', { name: 'Actualiser la liste' }).click();
    await expect(devices.getByText('Session actuelle', { exact: true })).toBeVisible();
    await expect(devices.getByText('Autre session', { exact: true }).first()).toBeVisible();

    // Fermeture ciblée de l'autre session : la session actuelle reste ouverte.
    await devices.getByRole('button', { name: /^Déconnecter la session ouverte le/ }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Déconnecter cette session' });
    await expect(dialog.getByText('La session actuelle restera ouverte.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Déconnecter cette session' }).click();
    await expect(page.getByText('Session déconnectée.').first()).toBeVisible();

    // Le second appareil perd sa session au rechargement.
    await otherPage.reload();
    await expect(accountNavigation(otherPage).getByRole('link', { name: 'Connexion' })).toBeVisible();
    await otherPage.goto('/#/mon-compte');
    await expect(otherPage).toHaveURL(/#\/connexion$/);

    // « Tout déconnecter » ferme aussi la session actuelle.
    await devices.getByRole('button', { name: 'Tout déconnecter' }).click();
    await page.getByRole('dialog', { name: 'Tout déconnecter' }).getByRole('button', { name: 'Tout déconnecter' }).click();
    await expect(accountNavigation(page).getByRole('link', { name: 'Connexion' })).toBeVisible();
    await other.close();
  });
});

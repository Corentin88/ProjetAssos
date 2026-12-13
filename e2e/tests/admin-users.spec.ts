import { type Page } from '@playwright/test';
import { accounts, expect, login, secondContext, signIn, test, uniqueSuffix } from './support/fixtures';
import { invitation, paginationAccounts } from '../seed/dataset.mjs';

// Administration des utilisateurs dans l'interface. Les comptes modifiés (rôle, suspension) sont dédiés.

const fullName = (account: { firstName: string; lastName: string }) => `${account.firstName} ${account.lastName}`;

async function openAccount(page: Page, account: { email: string; firstName: string; lastName: string }) {
  await page.goto('/#/admin/utilisateurs');
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill(account.email);
  await page.getByRole('link', { name: `Ouvrir la fiche de ${fullName(account)}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Fiche utilisateur : ${fullName(account)}` })).toBeVisible();
}

test.describe('Administration des utilisateurs', () => {
  test('recherche, filtres, pagination et taille de page conservés dans l’adresse', { annotation: { type: 'quota', description: 'auth 13, general 60' } }, async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/utilisateurs');
    const table = page.getByRole('table', { name: 'Liste des comptes utilisateurs' });

    // Recherche : seuls les comptes correspondants sont listés.
    await page.getByRole('searchbox', { name: 'Rechercher' }).fill('pagination');
    await expect(table.getByRole('row')).toHaveCount(1 + paginationAccounts.length);
    await expect(page).toHaveURL(/[?&]q=pagination/);

    // 12 comptes, 10 par page : deux pages.
    await page.getByRole('combobox', { name: 'Comptes par page' }).selectOption('10');
    const summary = page.locator('#comptes-debut');
    await expect(summary).toHaveText(/Comptes 1 à 10 sur 12 — Page 1 sur 2/);
    await expect(table.getByRole('row')).toHaveCount(11);

    // Page suivante depuis la pagination du bas : retour au début de la liste, focus compris.
    const bottom = page.getByRole('navigation', { name: 'Pagination des comptes, en bas' });
    await bottom.getByRole('button', { name: 'Page suivante' }).click();
    await expect(summary).toHaveText(/Comptes 11 à 12 sur 12 — Page 2 sur 2/);
    await expect(summary).toBeFocused();
    await expect(page).toHaveURL(/[?&]page=2/);
    await expect(page).toHaveURL(/[?&]taille=10/);

    // L'adresse complète survit à l'actualisation et à l'ouverture d'une fiche.
    await page.reload();
    await expect(summary).toHaveText(/Page 2 sur 2/);
    await expect(page.getByRole('searchbox', { name: 'Rechercher' })).toHaveValue('pagination');
    await table.getByRole('link').first().click();
    await expect(page.getByRole('heading', { level: 1, name: /^Fiche utilisateur/ })).toBeVisible();
    await page.goBack();
    await expect(summary).toHaveText(/Page 2 sur 2/);

    // Un nouveau filtre ramène à la première page.
    await page.getByRole('combobox', { name: 'Statut' }).selectOption({ label: 'Actif' });
    await expect(page).not.toHaveURL(/[?&]page=/);
    await expect(summary).toHaveText(/Page 1 sur 2/);
    // Filtre par statut seul : le compte suspendu du seed.
    await page.getByRole('searchbox', { name: 'Rechercher' }).fill('');
    await page.getByRole('combobox', { name: 'Statut' }).selectOption({ label: 'Suspendu' });
    await expect(table.getByRole('row').filter({ hasText: accounts.suspended.email })).toHaveCount(1);
    await expect(table.getByRole('row').filter({ hasText: 'Actif' })).toHaveCount(0);
  });

  test('invitation d’un membre reçue dans Mailpit puis premier mot de passe', { annotation: { type: 'quota', description: 'auth 10, general 45' } }, async ({ page, mailpit, browser }, testInfo) => {
    const email = `nina.invitee.${uniqueSuffix()}@projetassos.test`;
    await mailpit.clear(email);
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/utilisateurs');
    await page.getByRole('button', { name: 'Créer un compte' }).click();
    const dialog = page.getByRole('dialog', { name: 'Créer un compte utilisateur' });
    // Champs obligatoires vérifiés avant tout envoi.
    await dialog.getByRole('button', { name: 'Créer le compte' }).click();
    await expect(dialog.getByText('Le prénom est obligatoire.')).toBeVisible();
    await dialog.getByRole('textbox', { name: /^Prénom/ }).fill(invitation.firstName);
    await dialog.getByRole('textbox', { name: /^Nom/ }).fill(invitation.lastName);
    await dialog.getByRole('textbox', { name: /^Adresse e-mail/ }).fill(email);
    await dialog.getByRole('button', { name: 'Créer le compte' }).click();
    await expect(page.getByText(/^Compte créé\. L'utilisateur recevra un courriel/).first()).toBeVisible();
    await page.getByRole('searchbox', { name: 'Rechercher' }).fill(email);
    await expect(page.getByRole('table', { name: 'Liste des comptes utilisateurs' }).getByRole('row').filter({ hasText: email }))
      .toHaveCount(1);

    // Le lien reçu définit le premier mot de passe ; l'administrateur ne le connaît jamais.
    const message = await mailpit.waitFor(email);
    expect(message.From.Address).toBe('ne-pas-repondre@projetassos.test');
    // Le lien passe par l'API (/auth/link/invitation), qui redirige vers le formulaire du site.
    const link = mailpit.link(message, '/auth/link/invitation');
    const other = await secondContext(browser, testInfo);
    const invited = await other.newPage();
    await invited.goto(link);
    const password = `Invitation-${uniqueSuffix()}-Aa1`;
    // Page d'activation servie par l'API elle-même (hors application React).
    await expect(invited.getByRole('heading', { level: 1, name: 'Activer mon compte' })).toBeVisible();
    await invited.getByRole('textbox', { name: 'Nouveau mot de passe' }).fill(password);
    await invited.getByRole('textbox', { name: 'Confirmation' }).fill(password);
    await invited.getByRole('button', { name: 'Confirmer' }).click();
    await expect(invited.getByRole('status')).toHaveText('Confirmation enregistrée. Vous pouvez fermer cette page.');
    await login(invited, { email, firstName: invitation.firstName, lastName: invitation.lastName, role: 'USER' }, { password });
    await other.close();
  });

  test('promotion puis rétrogradation avec confirmation explicite', { annotation: { type: 'quota', description: 'auth 10, general 45' } }, async ({ page }) => {
    const account = accounts.promoted;
    await signIn(page, accounts.admin);
    await openAccount(page, account);
    const identity = page.getByRole('complementary', { name: 'Identité de l\'utilisateur' });

    await page.getByRole('button', { name: 'Promouvoir administrateur' }).click();
    let dialog = page.getByRole('dialog', { name: 'Confirmer le changement de rôle' });
    await dialog.getByRole('button', { name: 'Confirmer le changement de rôle' }).click();
    await expect(page.getByText('Rôle modifié. La personne devra se reconnecter.').first()).toBeVisible();
    await expect(identity.getByText('Administrateur', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Rétrograder en utilisateur' }).click();
    dialog = page.getByRole('dialog', { name: 'Confirmer le changement de rôle' });
    await dialog.getByRole('button', { name: 'Confirmer le changement de rôle' }).click();
    await expect(identity.getByText('Utilisateur', { exact: true })).toBeVisible();

    // Les deux changements sont tracés au journal d'activité.
    await page.goto('/#/admin/journal');
    await page.getByRole('combobox', { name: 'Type d\'action' }).selectOption({ label: 'Changement de rôle' });
    await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: fullName(account) })).toHaveCount(2);
  });

  test('suspension puis réactivation d’un compte', { annotation: { type: 'quota', description: 'auth 10' } }, async ({ page }) => {
    const account = accounts.toSuspend;
    await signIn(page, accounts.admin);
    await openAccount(page, account);
    await page.getByRole('button', { name: 'Suspendre le compte' }).click();
    await page.getByRole('dialog', { name: 'Suspendre ce compte ?' }).getByRole('button', { name: 'Suspendre le compte' }).click();
    await expect(page.getByText('Compte suspendu. L\'utilisateur a été déconnecté.').first()).toBeVisible();
    await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'Compte suspendu' }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Réactiver le compte' }).click();
    await page.getByRole('dialog', { name: 'Réactiver ce compte ?' }).getByRole('button', { name: 'Réactiver le compte' }).click();
    await expect(page.getByText('Compte réactivé.').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Suspendre le compte' })).toBeEnabled();
  });

  test('le dernier administrateur ne peut être ni rétrogradé ni suspendu', { annotation: { type: 'quota', description: 'auth 6' } }, async ({ page }) => {
    await signIn(page, accounts.admin);
    await openAccount(page, accounts.admin);
    await expect(page.getByText('Ce compte est le dernier compte administrateur')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rétrograder en utilisateur' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Suspendre le compte' })).toBeDisabled();
  });
});

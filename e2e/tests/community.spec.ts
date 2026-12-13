import { type Page } from '@playwright/test';
import { accounts, bell, expect, secondContext, signIn, test, uniqueSuffix } from './support/fixtures';
import { articles, comments } from '../seed/dataset.mjs';

// Commentaires et notifications entre plusieurs comptes fictifs. Les règles d'isolation et de permission
// (lecture des notifications d'autrui, etc.) sont déjà couvertes par les suites PostgreSQL du backend.

async function openArticle(page: Page, title: string) {
  await page.getByRole('banner').getByRole('link', { name: 'Actualités' }).click();
  await page.getByRole('main').getByRole('link', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** Bloc d'un commentaire racine (article) identifié par son texte. */
function thread(page: Page, text: string) {
  return page.getByRole('main').getByRole('article').filter({ has: page.getByText(text, { exact: true }) }).last();
}

test.describe('Commentaires et notifications', () => {
  test('réponse d’un autre membre : notification, cloche, accès direct, lecture', { annotation: { type: 'quota', description: 'auth 7, general 90' } }, async ({ page, browser }, testInfo) => {
    const text = `Question de Jules sur l’assemblée (${uniqueSuffix()})`;
    const reply = `Réponse de Karine (${uniqueSuffix()})`;

    // 1. Jules publie un commentaire racine.
    await signIn(page, accounts.author);
    await openArticle(page, articles.assembly.title);
    await expect(bell(page)).toHaveAccessibleName('Notifications : aucune non lue');
    await page.getByRole('textbox', { name: /^Votre commentaire/ }).fill(text);
    await page.getByRole('button', { name: 'Publier mon commentaire' }).click();
    await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'Commentaire publié' }).first()).toBeVisible();
    await expect(thread(page, text)).toBeVisible();

    // 2. Karine, dans un autre navigateur, lui répond.
    const other = await secondContext(browser, testInfo);
    const karine = await other.newPage();
    await signIn(karine, accounts.responder);
    await openArticle(karine, articles.assembly.title);
    await thread(karine, text).getByRole('button', { name: 'Répondre' }).click();
    await karine.getByRole('textbox', { name: /^Votre réponse/ }).fill(reply);
    await karine.getByRole('button', { name: 'Publier ma réponse' }).click();
    await expect(karine.getByText('Votre réponse a été publiée.').first()).toBeVisible();
    await expect(thread(karine, text).getByText(reply)).toBeVisible();
    await other.close();

    // 3. La cloche de Jules se met à jour à la navigation suivante, sans rechargement.
    await page.getByRole('banner').getByRole('link', { name: 'Accueil' }).click();
    await expect(bell(page)).toHaveAccessibleName('Notifications : 1 non lue');
    await expect(bell(page).getByText('1', { exact: true })).toBeVisible();

    // 4. Un clic sur la cloche ouvre directement la section Notifications.
    await bell(page).click();
    await expect(page).toHaveURL(/#\/mon-compte\/notifications$/);
    const list = page.getByRole('region', { name: 'Mes notifications' });
    const unread = list.getByRole('listitem', { name: 'Notification non lue' });
    await expect(unread).toHaveCount(1);
    await expect(unread.getByText(/^Réponse à votre commentaire/).first()).toBeVisible();

    // 5. Marquage explicite comme lue : le compteur disparaît, la cloche reste.
    await unread.getByRole('button', { name: 'Marquer comme lue' }).click();
    await expect(list.getByRole('listitem', { name: 'Notification non lue' })).toHaveCount(0);
    await expect(bell(page)).toHaveAccessibleName('Notifications : aucune non lue');
    await expect(bell(page)).toBeVisible();

    // 6. Le lien de la notification (désormais lue) mène au commentaire concerné dans l'article.
    await list.getByRole('listitem', { name: 'Notification lue' }).first()
      .getByRole('link', { name: /^Voir le contenu concerné/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: articles.assembly.title })).toBeVisible();
    await expect(page).toHaveURL(/#commentaire-[0-9a-f-]{36}$/);
    await expect(page.getByText(reply)).toBeInViewport();
    await page.reload();
    await expect(bell(page)).toHaveAccessibleName('Notifications : aucune non lue');
  });

  test('l’auteur modifie son commentaire et la mention « Modifié le » s’affiche', async ({ page }) => {
    const original = `Commentaire à corriger (${uniqueSuffix()})`;
    const corrected = `${original} — corrigé`;
    await signIn(page, accounts.author);
    await openArticle(page, articles.trail.title);
    await page.getByRole('textbox', { name: /^Votre commentaire/ }).fill(original);
    await page.getByRole('button', { name: 'Publier mon commentaire' }).click();
    const block = thread(page, original);
    await block.getByRole('button', { name: 'Modifier' }).click();
    await page.getByRole('textbox', { name: /^Modifier votre commentaire/ }).fill(corrected);
    await page.getByRole('button', { name: 'Enregistrer la modification' }).click();
    await expect(page.getByText('Commentaire modifié.').first()).toBeVisible();
    const edited = thread(page, corrected);
    await expect(edited.getByText(/^Modifié le/)).toBeVisible();
    await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  });

  test('la modération supprime un commentaire avec un motif obligatoire', { annotation: { type: 'quota', description: 'general 50' } }, async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/commentaires');
    await page.getByRole('searchbox', { name: 'Rechercher' }).fill('modérer pendant la recette');
    const item = page.getByRole('main').getByRole('listitem').filter({ hasText: comments.moderation });
    await expect(item).toHaveCount(1);
    await item.getByRole('button', { name: 'Supprimer (modération)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Supprimer ce commentaire (modération) ?' });
    // « Autre » exige une précision : la confirmation est refusée sans elle.
    await dialog.getByRole('radio', { name: 'Autre' }).check();
    await dialog.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await expect(dialog.getByText('Une précision est obligatoire pour le motif « Autre ».')).toBeVisible();
    await dialog.getByRole('radio', { name: 'Contenu hors sujet' }).check();
    await dialog.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await expect(page.getByText(/^Commentaire supprimé \(motif : Contenu hors sujet\)/).first()).toBeVisible();

    // Le texte supprimé n'est plus recherchable : la recherche est vidée avant de filtrer par statut.
    await page.getByRole('searchbox', { name: 'Rechercher' }).fill('');
    await page.getByRole('combobox', { name: 'Statut' }).selectOption({ label: 'Supprimés par la modération' });
    await expect(page).toHaveURL(/statut=/);
    await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: 'Contenu hors sujet' })).toHaveCount(1);

    // Côté public, la mention remplace le texte.
    await page.goto('/#/actualites');
    await page.getByRole('main').getByRole('link', { name: articles.assembly.title, exact: true }).click();
    await expect(page.getByText(comments.moderation)).toHaveCount(0);
    await expect(page.getByText('Par la modération').first()).toBeVisible();
  });
});

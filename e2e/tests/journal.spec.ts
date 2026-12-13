import { accounts, expect, signIn, test } from './support/fixtures';
import { journalFixtures } from '../seed/dataset.mjs';

// Journal d'activité : pagination, filtres conservés dans l'adresse, suppressions groupées confirmées.
// Les 25 entrées datées de janvier 2026 sont créées par le seed ; le vidage final est volontairement
// placé en dernier (exécution séquentielle, un seul worker).

test.describe.configure({ mode: 'serial' });

test.describe('Journal d’activité', () => {
  test('pagination, filtres et suppression filtrée avec confirmation renforcée', { annotation: { type: 'quota', description: 'general 75' } }, async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/journal');
    await expect(page.getByRole('heading', { level: 1, name: 'Journal d\'activité' })).toBeVisible();
    const total = page.getByText(/^\d+ entrées? au total$/);
    await expect(total).toBeVisible();
    const totalBefore = Number((await total.textContent())!.match(/^\d+/)![0]);

    // Filtres : type d'élément, recherche sur l'élément et période de janvier 2026.
    await page.getByRole('combobox', { name: 'Type d’élément' }).selectOption({ label: 'Décoration' });
    await page.getByRole('searchbox', { name: 'Élément concerné' }).fill(journalFixtures.marker.toLowerCase());
    await page.getByRole('textbox', { name: 'Du', exact: true }).fill(`${journalFixtures.month}-01`);
    await page.getByRole('textbox', { name: 'Au', exact: true }).fill(`${journalFixtures.month}-31`);
    const filtered = page.getByText(`${journalFixtures.count} entrées correspondant aux filtres, sur ${totalBefore}`);
    await expect(filtered).toBeVisible();

    // 25 entrées, 10 par page : trois pages ; la taille est conservée dans l'adresse.
    await page.getByRole('combobox', { name: 'Entrées par page' }).selectOption('10');
    const summary = page.locator('#journal-debut');
    await expect(summary).toHaveText(/Entrées 1 à 10 sur 25 — Page 1 sur 3/);
    const entries = page.getByRole('listitem').filter({ hasText: journalFixtures.marker });
    await expect(entries).toHaveCount(10);

    // Pagination du bas : page suivante, puis focus ramené sur le résumé du haut.
    const bottom = page.getByRole('navigation', { name: 'Pagination du journal, en bas' });
    await bottom.getByRole('button', { name: 'Page suivante' }).click();
    await expect(summary).toHaveText(/Entrées 11 à 20 sur 25 — Page 2 sur 3/);
    await expect(summary).toBeFocused();
    await bottom.getByRole('button', { name: 'Dernière page' }).click();
    await expect(summary).toHaveText(/Entrées 21 à 25 sur 25 — Page 3 sur 3/);
    await expect(entries).toHaveCount(5);
    for (const param of ['page=3', 'taille=10', 'target=DECORATION', `from=${journalFixtures.month}-01`, `before=${journalFixtures.month}-31`]) {
      await expect(page).toHaveURL(new RegExp(`[?&]${param}`));
    }

    // Paramètres et filtres survivent à l'actualisation.
    await page.reload();
    await expect(summary).toHaveText(/Page 3 sur 3/);
    await expect(page.getByRole('combobox', { name: 'Type d’élément' })).toHaveValue('DECORATION');
    await expect(page.getByRole('searchbox', { name: 'Élément concerné' })).toHaveValue(journalFixtures.marker.toLowerCase());
    await page.getByRole('navigation', { name: 'Pagination du journal, en haut' })
      .getByRole('button', { name: 'Première page' }).click();
    await expect(summary).toHaveText(/Page 1 sur 3/);

    // Période invalide : message explicite, aucune suppression proposée.
    await page.getByRole('textbox', { name: 'Au', exact: true }).fill('2025-12-31');
    await expect(page.getByText('La date de début doit précéder ou égaler la date de fin.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Supprimer les .* filtrées$/ })).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Au', exact: true }).fill(`${journalFixtures.month}-31`);
    await expect(filtered).toBeVisible();

    // Suppression filtrée : le mot exact est exigé avant de pouvoir confirmer.
    await page.getByRole('button', { name: `Supprimer les ${journalFixtures.count} entrées filtrées` }).click();
    const dialog = page.getByRole('dialog', { name: 'Supprimer les entrées filtrées ?' });
    await expect(dialog).toContainText(`${journalFixtures.count} entrées correspondant aux filtres actuels seront supprimées`);
    const confirm = dialog.getByRole('button', { name: 'Supprimer les entrées' });
    await expect(confirm).toBeDisabled();
    const word = dialog.getByRole('textbox', { name: /Pour confirmer, saisissez SUPPRIMER/ });
    await word.fill('supprimer');
    await expect(confirm).toBeDisabled();
    // Annulation : rien n'est supprimé.
    await dialog.getByRole('button', { name: 'Annuler' }).click();
    await expect(dialog).toBeHidden();
    await expect(filtered).toBeVisible();

    await page.getByRole('button', { name: `Supprimer les ${journalFixtures.count} entrées filtrées` }).click();
    await word.fill('SUPPRIMER');
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(`${journalFixtures.count} entrées supprimées. L'opération est inscrite au journal.`).first())
      .toBeVisible();
    await expect(page.getByText('Aucune entrée ne correspond aux filtres actuels.')).toBeVisible();

    // Les autres entrées sont conservées ; une seule nouvelle entrée retrace l'opération.
    await page.goto('/#/admin/journal');
    await expect(page.getByText(`${totalBefore - journalFixtures.count + 1} entrées au total`)).toBeVisible();
    await page.getByRole('combobox', { name: 'Type d’élément' }).selectOption({ label: 'Entrée du journal' });
    const trace = page.getByRole('listitem').filter({ hasText: 'Entrée du journal' });
    await expect(trace).toHaveCount(1);
    await expect(trace).toContainText(String(journalFixtures.count));
  });

  test('vidage complet du journal avec saisie de VIDER puis trace unique', async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/journal');
    await expect(page.getByText(/^\d+ entrées? au total$/)).toBeVisible();

    // Le vidage ignore les filtres : il est annoncé comme tel même avec un filtre actif.
    await page.getByRole('combobox', { name: 'Type d’élément' }).selectOption({ label: 'Compte' });
    await page.getByRole('button', { name: 'Vider le journal' }).click();
    const dialog = page.getByRole('dialog', { name: 'Vider tout le journal ?' });
    await expect(dialog).toContainText('quels que soient les filtres');
    const confirm = dialog.getByRole('button', { name: 'Vider le journal' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: /Pour confirmer, saisissez VIDER/ }).fill('SUPPRIMER');
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: /Pour confirmer, saisissez VIDER/ }).fill('VIDER');
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^\d+ entrées supprimées\. L'opération est inscrite au journal\.$/).first()).toBeVisible();

    // Seule subsiste la trace du vidage, attribuée à l'administrateur.
    await page.goto('/#/admin/journal');
    await expect(page.getByText('1 entrée au total')).toBeVisible();
    const trace = page.getByRole('listitem').filter({ hasText: 'Entrée du journal' });
    await expect(trace).toHaveCount(1);
    await expect(trace).toContainText(`${accounts.admin.firstName} ${accounts.admin.lastName}`);
  });
});

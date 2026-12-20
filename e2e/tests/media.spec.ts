import { type Page } from '@playwright/test';
import { accounts, expect, signIn, test, uniqueSuffix } from './support/fixtures';
import { fakeImage, pdf, png, rtf } from './support/files.mjs';
import { articles, media } from '../seed/dataset.mjs';

// Médiathèque et documents dans l'interface d'administration. Les protocoles et limites des workers
// (taille, pages, saturation) sont couverts par les tests unitaires et PostgreSQL du backend : ici, un parcours
// nominal de conversion réelle et les erreurs visibles par l'administrateur.

async function openImport(page: Page) {
  await page.getByRole('main').getByRole('button', { name: 'Importer', exact: true }).click();
  return page.getByRole('dialog', { name: /^Importer des (fichiers|médias)$/ });
}

function libraryItem(page: Page, name: string) {
  return page.getByRole('list', { name: 'Médias' }).getByRole('button', { name: new RegExp(`^${name}`) });
}

test.describe('Médiathèque', () => {
  test('import multiple avec refus partiel, dossier, déplacement et suppression', async ({ page }) => {
    const suffix = uniqueSuffix();
    const folder = `Dossier de recette ${suffix}`;
    const imageName = `image-recette-${suffix}`;
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/medias');

    // Création d'un dossier depuis la médiathèque : le bouton suit les filtres et les dossiers existants.
    const newFolder = page.getByRole('main').getByRole('button', { name: 'Nouveau dossier', exact: true });
    const filters = page.getByRole('main').getByRole('button', { name: 'Réinitialiser', exact: true });
    expect((await newFolder.boundingBox())!.y).toBeGreaterThan((await filters.boundingBox())!.y);
    await newFolder.click();
    const create = page.getByRole('dialog', { name: 'Créer un dossier' });
    await create.getByRole('textbox', { name: /^Nom du dossier/ }).fill(folder);
    await create.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('list', { name: 'Dossiers' }).getByRole('button', { name: folder })).toBeVisible();

    // Trois fichiers : une image valide, un ancien format bureautique (refusé avant envoi)
    // et une fausse image (refusée par le serveur). L'image valide est importée malgré les refus.
    const dialog = await openImport(page);
    await dialog.locator('input[type=file]').setInputFiles([
      { name: `${imageName}.png`, mimeType: 'image/png', buffer: png() },
      { name: `ancien-format-${suffix}.doc`, mimeType: 'application/msword', buffer: rtf() },
      { name: `fausse-image-${suffix}.png`, mimeType: 'image/png', buffer: fakeImage() },
    ]);
    await dialog.getByRole('combobox', { name: 'Dossier de destination' }).selectOption({ label: folder });
    const entries = dialog.getByRole('group', { name: 'Import de médias' });
    await expect(entries.getByText(/\.doc$/).locator('..').locator('..').getByRole('alert')).toBeVisible();
    for (const textbox of await dialog.getByRole('textbox', { name: /^Texte alternatif/ }).all())
      await textbox.fill('Dégradé vert généré pour la recette');
    await dialog.getByRole('button', { name: /^Importer( \d+ fichiers)?$/ }).click();
    await expect(dialog.getByText('Accepté')).toHaveCount(1);
    await expect(dialog.getByText('Refusé')).toHaveCount(2);
    await expect(dialog.getByRole('alert').first()).toBeVisible();
    await dialog.getByRole('button', { name: 'Annuler' }).or(dialog.getByRole('button', { name: /^Fermer/ })).first().click();

    // L'image est rangée dans le dossier.
    await page.getByRole('combobox', { name: 'Dossier' }).selectOption({ label: folder });
    await expect(libraryItem(page, imageName)).toHaveCount(1);
    await expect(page.getByRole('list', { name: 'Médias' }).getByRole('listitem')).toHaveCount(1);
    await libraryItem(page, imageName).click();
    const details = page.getByRole('region', { name: 'Détails du média' }).or(page.locator('section:has(#media-details)')).first();
    await expect(details.getByText('Aucune référence détectée')).toBeVisible();
    await expect(details.getByRole('img')).toBeVisible();

    // Déplacement à la racine puis suppression du dossier vide et de l'image inutilisée.
    await details.getByRole('button', { name: 'Déplacer' }).click();
    const move = page.getByRole('dialog', { name: 'Déplacer les médias' });
    await move.getByRole('combobox', { name: 'Dossier de destination' }).selectOption({ index: 0 });
    await move.getByRole('button', { name: 'Déplacer' }).click();
    await expect(move).toBeHidden();
    await page.getByRole('combobox', { name: 'Dossier' }).selectOption({ label: 'Tous les médias' });
    await libraryItem(page, imageName).click();
    await details.getByRole('button', { name: 'Supprimer' }).click();
    await page.getByRole('dialog', { name: 'Supprimer le média' }).getByRole('button', { name: 'Confirmer la suppression' }).click();
    await expect(libraryItem(page, imageName)).toHaveCount(0);
  });

  test('un média utilisé liste ses articles avec un lien vers l’éditeur et ne peut pas être supprimé', async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/medias');
    await libraryItem(page, media.cover.name).click();
    const usage = page.getByRole('region', { name: 'Articles utilisant ce média (1)' });
    await expect(usage.getByText('Publié', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Supprimer', exact: true })).toBeDisabled();
    await expect(page.getByText('Ce média est utilisé. Retirez ses références avant de le supprimer.')).toBeVisible();
    // Lien construit avec l'identifiant de l'article : ouverture directe de son éditeur.
    await usage.getByRole('link', { name: `${articles.trail.title} : ouvrir l’éditeur` }).click();
    await expect(page).toHaveURL(/#\/admin\/articles\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('textbox', { name: /^Titre de l'article/ })).toHaveValue(articles.trail.title);
  });

  test('le remplacement par une image existante présente ses conséquences avant toute modification', async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/medias');
    await libraryItem(page, media.cover.name).click();
    await page.getByRole('button', { name: 'Remplacer l’image', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Remplacer l’image' });
    await dialog.getByRole('radio', { name: /Choisir une image existante de la médiathèque/ }).check();
    await dialog.getByRole('button', { name: 'Choisir dans la médiathèque' }).click();
    const picker = page.getByRole('dialog', { name: 'Choisir l’image de remplacement' });
    // L'image remplacée est exclue du sélecteur, sans onglet d'import.
    await picker.getByRole('searchbox').fill('recette');
    await expect(picker.getByRole('button', { name: new RegExp(`^${media.illustration.name}`) })).toBeVisible();
    await expect(picker.getByRole('button', { name: new RegExp(`^${media.cover.name}`) })).toHaveCount(0);
    await expect(picker.getByRole('tab')).toHaveCount(0);
    await picker.getByRole('button', { name: new RegExp(`^${media.illustration.name}`) }).click();
    await picker.getByRole('button', { name: 'Choisir', exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(dialog.getByText('1 référence sera remplacée :')).toBeVisible();
    await expect(dialog.getByText('1 article (versions en ligne et brouillons)')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Remplacer partout' })).toBeDisabled();
    // Jeu de données partagé : la fenêtre est fermée sans confirmer.
    await dialog.getByRole('button', { name: 'Annuler' }).click();
    await expect(dialog).toBeHidden();
  });

  test('PDF et document bureautique : conversion asynchrone, aperçu et téléchargement', async ({ page }) => {
    test.setTimeout(150_000);
    const suffix = uniqueSuffix();
    const pdfName = `programme-recette-${suffix}`;
    const documentName = `compte-rendu-recette-${suffix}`;
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/medias');

    // Statuts de conversion observés dans les réponses de l'API (interrogation faite par l'application).
    const statuses = new Map<string, string>();
    page.on('response', async response => {
      const match = /\/admin\/content\/documents\/([0-9a-f-]{36})\/status$/.exec(response.url());
      if (match && response.ok()) statuses.set(match[1], (await response.json().catch(() => ({}))).status);
    });

    const dialog = await openImport(page);
    await dialog.locator('input[type=file]').setInputFiles([
      { name: `${pdfName}.pdf`, mimeType: 'application/pdf', buffer: pdf() },
      { name: `${documentName}.rtf`, mimeType: 'application/rtf', buffer: rtf() },
    ]);
    await dialog.getByRole('button', { name: 'Importer 2 fichiers' }).click();
    // Import séquentiel ; le document est d'abord validé par le document-worker. Une fois tout accepté,
    // la fenêtre se referme d'elle-même et les médias apparaissent dans la liste.
    await expect(libraryItem(page, documentName)).toBeVisible({ timeout: 60_000 });
    await expect(dialog).toBeHidden();

    // PDF : consultation du fichier protégé, chargé avec la session puis remis à l'onglet ouvert.
    // (Chromium sans interface n'a pas de visionneuse PDF : on vérifie le fichier servi et l'onglet.)
    await libraryItem(page, pdfName).click();
    await expect(page.getByText('Document PDF', { exact: true })).toBeVisible();
    const popup = page.context().waitForEvent('page');
    const served = page.waitForResponse(response => /\/media\/[0-9a-f-]{36}\/pdf$/.test(response.url()));
    await page.getByRole('button', { name: /^Consulter le PDF/ }).click();
    const response = await served;
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/pdf');
    expect((await response.body()).subarray(0, 5).toString()).toBe('%PDF-');
    await (await popup).close();
    await expect(page.getByText('Document PDF indisponible')).toHaveCount(0);

    // Document : attente déterministe de l'état READY (document-worker puis pdf-worker), puis aperçu.
    await libraryItem(page, documentName).click();
    await expect.poll(() => [...statuses.values()].includes('READY'), { timeout: 120_000, intervals: [1_000] }).toBe(true);
    const view = page.getByRole('button', { name: `Visualiser ${documentName}` });
    await expect(view).toBeVisible();
    await view.click();
    const viewer = page.getByRole('dialog', { name: documentName });
    const rendered = viewer.locator('img').first();
    await expect.poll(() => rendered.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
    await expect(view).toBeFocused();

    const documentDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: `Télécharger ${documentName}` }).click();
    expect((await documentDownload).suggestedFilename()).toBe(`${documentName}.rtf`);
  });
});

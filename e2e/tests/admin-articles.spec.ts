import { type Page } from '@playwright/test';
import { accounts, expect, signIn, test, uniqueSuffix } from './support/fixtures';
import { categories, media, tags } from '../seed/dataset.mjs';

// Parcours éditorial complet sur un article créé par le test (titre unique) : aucune donnée du seed n'est modifiée.

async function addBlock(page: Page, type: RegExp) {
  await page.getByRole('button', { name: 'Ajouter un bloc' }).click();
  await page.getByRole('button', { name: type }).click();
}

/** Bloc n° `position` de l'éditeur, repéré par sa mention « bloc N sur M ». */
function block(page: Page, position: number) {
  return page.getByRole('main').getByRole('listitem').filter({ hasText: new RegExp(`bloc ${position} sur \\d+`) });
}

function row(page: Page, title: string) {
  return page.getByRole('table').getByRole('row').filter({ hasText: title });
}

test.describe('Gestion des articles', () => {
  test('brouillon, blocs, classement, image, publication, retrait, corbeille et suppression définitive', { annotation: { type: 'quota', description: 'general 95' } }, async ({ page }) => {
    const suffix = uniqueSuffix();
    const title = `Article éditorial de recette ${suffix}`;
    const heading = `Programme ${suffix}`;
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/articles/nouveau');
    await page.getByRole('textbox', { name: /^Titre de l'article/ }).fill(title);

    // Blocs (champs de texte enrichi) : paragraphe, titre (remonté en tête), image de la médiathèque, liste ajoutée puis supprimée.
    await addBlock(page, /^Paragraphe/);
    await block(page, 1).getByRole('textbox', { name: /^Texte du paragraphe/ }).fill(`Premier jet du paragraphe ${suffix}.`);
    await addBlock(page, /^Titre/);
    await block(page, 2).getByRole('textbox', { name: /^Texte du bloc/ }).fill(heading);
    await block(page, 2).getByRole('button', { name: 'Monter' }).click();
    await expect(block(page, 1).getByRole('textbox', { name: /^Texte du bloc/ })).toHaveText(heading);
    await expect(block(page, 2).getByRole('textbox', { name: /^Texte du paragraphe/ })).toHaveText(/Premier jet/);

    await addBlock(page, /^Image/);
    await block(page, 3).getByRole('button', { name: 'Choisir dans la médiathèque' }).click();
    const picker = page.getByRole('dialog', { name: 'Choisir une image' });
    await picker.getByRole('button', { name: new RegExp(`^${media.cover.name}`) }).click();
    await picker.getByRole('button', { name: 'Choisir', exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(block(page, 3).getByRole('img')).toBeVisible();

    await addBlock(page, /^Liste/);
    await block(page, 4).getByRole('button', { name: 'Supprimer le bloc' }).click();
    await page.getByRole('dialog', { name: 'Supprimer ce bloc ?' }).getByRole('button', { name: 'Supprimer le bloc' }).click();
    await expect(page.getByText(/bloc \d+ sur 3$/)).toHaveCount(3);

    // Classement : une catégorie et un tag.
    const properties = page.getByRole('complementary', { name: 'Propriétés de l\'article' });
    await properties.getByRole('checkbox', { name: categories[1].name }).check();
    await properties.getByRole('button', { name: `#${tags[1]}` }).click();
    await expect(properties.getByRole('button', { name: `#${tags[1]}` })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Enregistrer le brouillon' }).first().click();
    await expect(page.getByText('Article enregistré.').first()).toBeVisible();
    await expect(page).toHaveURL(/#\/admin\/articles\/[0-9a-f-]{36}$/);

    // Un brouillon n'est pas public.
    await page.goto(`/#/actualites?q=${suffix}`);
    await expect(page.getByRole('status').filter({ hasText: /article.? trouvé/ })).toHaveText(/^(0|Aucun) article/);
    await page.goBack();

    // Modification puis publication.
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await page.getByRole('textbox', { name: /^Texte du paragraphe/ }).fill(`Paragraphe définitif ${suffix}.`);
    await page.getByRole('button', { name: 'Enregistrer le brouillon' }).first().click();
    await expect(page.getByText('Article enregistré.').first()).toBeVisible();
    await page.getByRole('button', { name: 'Publier' }).click();
    await expect(page.getByText('Article publié.').first()).toBeVisible();

    // Visibilité publique : ordre des blocs, image, classement.
    await page.goto(`/#/actualites?q=${suffix}`);
    await page.getByRole('main').getByRole('link', { name: title, exact: true }).click();
    const article = page.getByRole('main').getByRole('article').first();
    await expect(article.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(article.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    await expect(article.getByText(`Paragraphe définitif ${suffix}.`)).toBeVisible();
    await expect(article.getByText('Premier jet')).toHaveCount(0);
    await expect(article.getByRole('img', { name: media.cover.alt }).first()).toBeVisible();
    const classification = article.getByRole('list', { name: 'Catégories et tags' });
    await expect(classification.getByRole('link', { name: categories[1].name })).toBeVisible();
    await expect(classification.getByRole('link', { name: `#${tags[1]}` })).toBeVisible();

    // Retrait de la publication : l'article redevient un brouillon invisible.
    await page.goto('/#/admin/articles');
    await row(page, title).getByRole('button', { name: 'Retirer de la publication' }).click();
    await page.getByRole('dialog', { name: 'Retirer cet article de la publication ?' })
      .getByRole('button', { name: 'Retirer de la publication' }).click();
    await expect(page.getByText(/^Article retiré de la publication/).first()).toBeVisible();
    await page.goto(`/#/actualites?q=${suffix}`);
    await expect(page.getByRole('status').filter({ hasText: /article.? trouvé/ })).toHaveText(/^(0|Aucun) article/);

    // Corbeille puis suppression définitive.
    await page.goto('/#/admin/articles?onglet=brouillons');
    await row(page, title).getByRole('button', { name: 'Mettre à la corbeille' }).click();
    await expect(page.getByText('Article placé dans la corbeille.').first()).toBeVisible();
    await page.getByRole('group', { name: 'Articles par statut' }).getByRole('button', { name: /^Corbeille/ }).click();
    await row(page, title).getByRole('button', { name: 'Supprimer définitivement' }).click();
    await page.getByRole('dialog', { name: 'Supprimer définitivement cet article ?' })
      .getByRole('button', { name: 'Supprimer définitivement' }).click();
    await expect(page.getByText(/^Article supprimé définitivement/).first()).toBeVisible();
    await expect(row(page, title)).toHaveCount(0);
  });

  test('un article sans titre ne peut pas être publié', async ({ page }) => {
    await signIn(page, accounts.admin);
    await page.goto('/#/admin/articles/nouveau');
    await page.getByRole('button', { name: 'Publier' }).click();
    const titleField = page.getByRole('textbox', { name: /^Titre de l'article/ });
    await expect(titleField).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Renseignez le titre de l’article.')).toBeVisible();
    await expect(page).toHaveURL(/#\/admin\/articles\/nouveau$/);
  });
});

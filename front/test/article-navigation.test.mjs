import assert from 'node:assert/strict'
import { test } from 'node:test'
import { articleOrigin, canonicalArticleUrl, previousArticle, shareArticle } from '../src/lib/article-navigation.ts'
import { articleStateAfterLogin, destinationConnexion, retourDepuis } from '../src/lib/auth-return.ts'
import { articleDate, formatArticleDate, parisDay, validCivilDay } from '../src/lib/article-date.ts'
import { articleSortOptions, articleSortPatch, articleSortSelection, normaliserParametresArticles } from '../src/lib/articleSearchParams.ts'
import { categoryArrangement, expandedCategoryGroup, moveCategory } from '../src/lib/categoryOrganization.ts'

test('garde la liste exacte en traversant l’authentification depuis les commentaires', () => {
  const from = '/actualites?q=Sortie&cat=montagne&tag=club&du=2025-01-01&au=2025-12-31&groupe=archives&annee=2025&tri=titre&ordre=croissant&page=3#resultats-articles'
  const previous = '/actualites/sortie-precedente'
  const retour = retourDepuis({ pathname: '/actualites/sortie', search: '?origine=carte', hash: '', state: { from, previous } }, 'commentaires-article')
  const destination = destinationConnexion(retour, { id: 'm', role: 'utilisateur', statut: 'actif' })
  assert.equal(destination, '/actualites/sortie?origine=carte#commentaires-article')
  assert.deepEqual(articleStateAfterLogin(destination, retour), { from, previous })
  assert.equal(articleStateAfterLogin('/', retour), undefined)
})

test('préserve les anciens paramètres et traduit les quatre tris publics', () => {
  const legacy = normaliserParametresArticles(new URLSearchParams('categorie=marche&du=2024-01-01&au=2024-12-31&tri=auteur'))
  assert.equal(legacy.get('cat'), 'marche')
  assert.equal(legacy.get('du'), '2024-01-01')
  assert.equal(legacy.get('au'), '2024-12-31')
  assert.deepEqual(articleSortSelection(legacy), { tri: 'auteur', ordre: 'decroissant', value: 'legacy-author' })
  for (const { value } of articleSortOptions) {
    const params = new URLSearchParams(Object.entries(articleSortPatch(value)).filter(([, criterion]) => criterion))
    assert.equal(articleSortSelection(params).value, value)
  }
})

test('ouvre le groupe d’une catégorie directe et respecte les choix de déploiement', () => {
  assert.equal(expandedCategoryGroup(null), null)
  assert.equal(expandedCategoryGroup(null, 'INDEPENDENT'), null)
  assert.equal(expandedCategoryGroup(null, 'SECTIONS'), 'SECTIONS')
  assert.equal(expandedCategoryGroup(null, 'ARCHIVES'), 'ARCHIVES')
  assert.equal(expandedCategoryGroup('archives', 'SECTIONS'), 'ARCHIVES')
  assert.equal(expandedCategoryGroup('ferme', 'ARCHIVES'), null)
})

test('prépare le classement par position et déplace une catégorie sans toucher à la source', () => {
  const initial = categoryArrangement([
    { id: 'later', navigationGroup: 'SECTIONS', displayOrder: 1 },
    { id: 'first', navigationGroup: 'SECTIONS', displayOrder: 0 },
    { id: 'club', navigationGroup: 'INDEPENDENT', displayOrder: 0 },
    { id: 'events', navigationGroup: 'INDEPENDENT', displayOrder: 1 },
  ])
  assert.deepEqual(initial, { SECTIONS: ['first', 'later'], ARCHIVES: [], INDEPENDENT: ['club', 'events'] })
  const reordered = moveCategory(initial, 'later', 'SECTIONS', 'SECTIONS', 0)
  const archived = moveCategory(reordered, 'first', 'SECTIONS', 'ARCHIVES')
  const promoted = moveCategory(archived, 'first', 'ARCHIVES', 'INDEPENDENT')
  assert.deepEqual(promoted, { SECTIONS: ['later'], ARCHIVES: [], INDEPENDENT: ['club', 'events', 'first'] })
  assert.deepEqual(initial.SECTIONS, ['first', 'later'])
})

test('filtre les origines externes et les retours vers l’article lui-même', () => {
  for (const invalid of ['//externe.test', 'https://externe.test', '/admin', '/actualites/../', '/?x=%5c', '/?x=%0a', '/%2fexterne'])
    assert.equal(articleOrigin(invalid), undefined)
  assert.equal(articleOrigin('/?accueil=1'), '/?accueil=1')
  assert.equal(previousArticle('/actualites/sortie?x=1', '/actualites/sortie'), undefined)
  assert.equal(previousArticle('/actualites/sortie?x=1', '/actualites/autre'), '/actualites/sortie?x=1')
})

test('partage le lien canonique, permet la copie et respecte l’annulation', async () => {
  const url = canonicalArticleUrl('https://association.test', '/site/', 'sortie')
  assert.equal(url, 'https://association.test/site/#/actualites/sortie')
  const received = []
  const clipboard = { writeText: async value => { received.push(value) } }
  assert.equal(await shareArticle({ share: async payload => { received.push(payload) }, clipboard }, 'Sortie', url), 'shared')
  assert.equal(await shareArticle({ canShare: () => false, share: async () => assert.fail(), clipboard }, 'Sortie', url), 'copied')
  assert.equal(await shareArticle({ share: async () => { throw new DOMException('Annulé', 'AbortError') }, clipboard }, 'Sortie', url), 'cancelled')
  assert.equal(await shareArticle({}, 'Sortie', url), 'manual')
  assert.deepEqual(received, [{ title: 'Sortie', url }, url])
})

test('résout la date civile à Paris sans passer par la date de modification', () => {
  assert.equal(parisDay('2026-03-28T23:10:00Z'), '2026-03-29')
  assert.equal(parisDay('2026-10-24T22:10:00Z'), '2026-10-25')
  assert.equal(formatArticleDate('2026-09-19T22:00:00Z'), '20 septembre 2026')
  assert.equal(validCivilDay('2024-02-29'), '2024-02-29')
  assert.equal(validCivilDay('2026-02-29'), '')
  assert.equal(articleDate({ publishedAt: null, createdAt: '2021-08-01T10:00:00Z', updatedAt: '2026-01-01' }), '2021-08-01T10:00:00Z')
})

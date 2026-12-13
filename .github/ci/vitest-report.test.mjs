// Tests du contrôle des rapports Vitest : `node --test .github/ci/vitest-report.test.mjs`.
// Les rapports simulés reprennent la structure réelle de `--reporter=json` (Vitest 4).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summarizeVitestReport } from './vitest-report.mjs';

const test = (fullName, status) => ({ fullName, title: fullName, status, ancestorTitles: [] });
function report(files) {
  const all = files.flatMap(([, tests]) => tests);
  const count = (...statuses) => all.filter((t) => statuses.includes(t.status)).length;
  return {
    success: !count('failed'),
    numTotalTests: all.length,
    numPassedTests: count('passed'),
    numFailedTests: count('failed'),
    // Comme Vitest : `it.skipIf` et `skip()` en cours de test sont comptés comme « pending ».
    numPendingTests: count('skipped', 'pending'),
    numTodoTests: count('todo'),
    testResults: files.map(([name, assertionResults]) => ({ name, assertionResults })),
  };
}

describe('Contrôle des rapports Vitest', () => {
  it('accepte un rapport entièrement exécuté', () => {
    const summary = summarizeVitestReport(report([
      ['/home/runner/work/ProjetAssos/back/src/a.spec.ts', [test('a', 'passed'), test('b', 'passed')]],
    ]), 'Unitaires');
    assert.deepEqual(summary.counts, [2, 2, 0, 0]);
    assert.deepEqual(summary.errors, []);
  });

  it('refuse les tests ignorés et les nomme, même quand Vitest signale un succès', () => {
    const result = report([
      ['/home/runner/work/ProjetAssos/back/src/stored-file.spec.ts', [
        test('Lecture lit un fichier', 'passed'),
        test('Lecture refuse un lien symbolique', 'skipped'),
      ]],
      ['D:\\Sites Internet\\ProjetAssos\\back\\src\\content\\media-reconcile.spec.ts', [
        test('Concordance refuse un répertoire lié', 'skipped'),
      ]],
    ]);
    assert.equal(result.success, true);
    const summary = summarizeVitestReport(result, 'Unitaires');
    assert.deepEqual(summary.counts, [1, 1, 0, 2]);
    assert.deepEqual(summary.skipped, [
      'src/stored-file.spec.ts › Lecture refuse un lien symbolique (skipped)',
      'src/content/media-reconcile.spec.ts › Concordance refuse un répertoire lié (skipped)',
    ]);
    assert.equal(summary.errors.length, 1);
    assert.match(summary.errors[0], /Unitaires contient 2 test\(s\) ignoré\(s\)/);
    assert.match(summary.errors[0], /stored-file\.spec\.ts › Lecture refuse un lien symbolique/);
  });

  it('refuse les tests todo et les tests restés en attente', () => {
    const summary = summarizeVitestReport(report([
      ['/back/src/a.spec.ts', [test('a', 'passed'), test('b', 'todo'), test('c', 'pending')]],
    ]), 'E2E simulés');
    assert.deepEqual(summary.counts, [1, 1, 0, 2]);
    assert.equal(summary.skipped.length, 2);
    assert.equal(summary.errors.length, 1);
  });

  it('signale séparément les échecs sans les compter comme ignorés', () => {
    const summary = summarizeVitestReport(report([
      ['/back/src/a.spec.ts', [test('a', 'passed'), test('b', 'failed')]],
    ]), 'Unitaires');
    assert.deepEqual(summary.counts, [2, 1, 1, 0]);
    assert.deepEqual(summary.errors, ['Unitaires contient des échecs.']);
  });

  it('refuse un rapport sans aucun test exécuté', () => {
    const summary = summarizeVitestReport(report([]), 'E2E PostgreSQL');
    assert.deepEqual(summary.errors, ['E2E PostgreSQL n’a exécuté aucun test.']);
  });

  it('détecte un écart de total même si le détail des tests manque', () => {
    const summary = summarizeVitestReport({
      success: true, numTotalTests: 3, numPassedTests: 2, numFailedTests: 0,
      numPendingTests: 0, numTodoTests: 0, testResults: [],
    }, 'Unitaires');
    assert.match(summary.errors[0], /Unitaires contient 1 test\(s\) ignoré\(s\) ou non exécuté\(s\)/);
  });
});

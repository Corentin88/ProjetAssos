// Analyse d'un rapport Vitest au format JSON (--reporter=json), sans effet de bord.
//
// Le champ `success` du rapport reste vrai quand des tests sont ignorés : il ne suffit pas.
// Vitest compte dans `numPendingTests` aussi bien `it.skipIf(...)` (mode « skip ») que
// `skip()` appelé pendant le test (état « skip ») ; les deux apparaissent avec le statut
// `skipped` dans `assertionResults`. Les `todo` sont comptés à part dans `numTodoTests`.

const notExecuted = new Set(['skipped', 'pending', 'todo', 'disabled']);

/** Chemin lisible depuis `back/`, identique sous Linux et Windows. */
function displayPath(name) {
  return String(name).replace(/\\/g, '/').replace(/^.*\/back\//, '');
}

/**
 * Résume un rapport : décompte (exécutés, réussis, échecs, ignorés), tests non exécutés
 * nommément et anomalies bloquantes. Un test ignoré est toujours une anomalie : la CI tourne
 * sous Linux, où aucun test du projet n'a de raison d'être ignoré.
 */
export function summarizeVitestReport(result, label) {
  const { numPassedTests: passed, numFailedTests: failed, numPendingTests, numTodoTests, numTotalTests } = result;
  const executed = passed + failed;
  const ignored = numPendingTests + numTodoTests;
  const skipped = (result.testResults ?? []).flatMap((file) => (file.assertionResults ?? [])
    .filter((test) => notExecuted.has(test.status))
    .map((test) => `${displayPath(file.name)} › ${test.fullName} (${test.status})`));

  const errors = [];
  if (!result.success || failed) errors.push(`${label} contient des échecs.`);
  if (!executed) errors.push(`${label} n’a exécuté aucun test.`);
  // Le total couvre aussi les tests restés en attente : tout écart signale un test non exécuté.
  if (ignored || executed !== numTotalTests) {
    const count = Math.max(ignored, numTotalTests - executed, skipped.length);
    errors.push(`${label} contient ${count} test(s) ignoré(s) ou non exécuté(s) :`
      + skipped.map((name) => `\n  - ${name}`).join(''));
  }
  return { counts: [executed, passed, failed, ignored], skipped, errors };
}

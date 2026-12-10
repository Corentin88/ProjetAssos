import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { summarizeVitestReport } from './vitest-report.mjs';

// Sans argument : tous les groupes et la couverture fusionnée (job « Couverture »).
// Avec des noms de groupes (ex. `unitaires simules`, `postgres`) : ces rapports seulement,
// pour faire échouer au plus tôt le job qui les a produits.
const reports = [
  ['unitaires', 'Unitaires'],
  ['simules', 'E2E simulés'],
  ['postgres', 'E2E PostgreSQL'],
];
const requested = process.argv.slice(2);
const unknown = requested.filter((name) => !reports.some(([file]) => file === name));
if (unknown.length) {
  console.error(`Groupe(s) Vitest inconnu(s) : ${unknown.join(', ')}.`);
  process.exit(2);
}
const checkout = '.';
const coverage = join(checkout, 'back', 'coverage');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

console.log('## Tests Vitest\n');
console.log('| Groupe | Exécutés | Réussis | Échecs | Ignorés |');
console.log('| --- | ---: | ---: | ---: | ---: |');
const totals = [0, 0, 0, 0];
const errors = [];
for (const [file, label] of requested.length ? reports.filter(([name]) => requested.includes(name)) : reports) {
  const path = join(coverage, 'rapports', `${file}.json`);
  if (!existsSync(path)) {
    console.log(`| ${label} | — | — | — | — |`);
    errors.push(`Rapport manquant pour ${label}.`);
    continue;
  }
  const result = readJson(path);
  const { counts, errors: anomalies } = summarizeVitestReport(result, label);
  counts.forEach((value, index) => { totals[index] += value; });
  console.log(`| ${label} | ${counts.join(' | ')} |`);
  errors.push(...anomalies);
  if (file === 'postgres') {
    const { numPassedTests: passed } = result;
    const suites = readdirSync(join(checkout, 'back', 'test'))
      .filter((name) => name.endsWith('-postgres.e2e-spec.ts'));
    const executed = new Set(result.testResults
      .filter((suite) => suite.assertionResults.some((test) => test.status === 'passed'))
      .map((suite) => basename(suite.name)));
    // Minimum relevé lors de la consolidation des tests de décembre 2026 (135 tests réussis dans 13 suites) :
    // un test retiré ou non exécuté est signalé.
    if (suites.length < 13 || passed < 135 || suites.some((suite) => !executed.has(suite))) {
      errors.push('Toutes les suites PostgreSQL détectées doivent être exécutées (au moins 13 suites et 135 tests réussis).');
    }
  }
}
console.log(`| **Total disponible** | ${totals.join(' | ')} |`);

if (!requested.length) {
  console.log('\n## Couverture backend cumulée\n');
  const summary = join(coverage, 'fusion', 'coverage-summary.json');
  if (existsSync(summary)) {
    const { total } = readJson(summary);
    // Seuils anti-régression, quelques points sous la mesure de décembre 2026 (lignes 64,7 %, branches 78,2 %,
    // fonctions 64,8 %, instructions 63,5 %) : une baisse nette échoue, une variation ordinaire passe.
    // Aucun fichier n'est exclu du périmètre `src/**/*.ts`.
    const thresholds = { lines: 62, branches: 75, functions: 62, statements: 61 };
    console.log('| Mesure | Couvertes / Total | Couverture | Seuil |');
    console.log('| --- | ---: | ---: | ---: |');
    for (const [key, label] of [
      ['lines', 'Lignes'], ['branches', 'Branches'],
      ['functions', 'Fonctions'], ['statements', 'Instructions'],
    ]) {
      const { covered, total: count, pct } = total[key];
      console.log(`| ${label} | ${covered} / ${count} | ${pct} % | ${thresholds[key]} % |`);
      if (pct < thresholds[key]) errors.push(`Couverture ${label.toLowerCase()} ${pct} % sous le seuil de ${thresholds[key]} %.`);
    }
  } else {
    errors.push('La couverture cumulée est indisponible.');
  }
}

for (const message of errors) console.log(`\n- ${message}`);
if (errors.length) process.exitCode = 1;

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const postgresOnly = process.argv[2] === 'postgres';
const checkout = '.';
const coverage = join(checkout, 'back', 'coverage');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const reports = [
  ['unitaires', 'Unitaires'],
  ['simules', 'E2E simulés'],
  ['postgres', 'E2E PostgreSQL'],
];

console.log('## Tests Vitest\n');
console.log('| Groupe | Exécutés | Réussis | Échecs | Ignorés |');
console.log('| --- | ---: | ---: | ---: | ---: |');
const totals = [0, 0, 0, 0];
const errors = [];
for (const [file, label] of postgresOnly ? reports.slice(-1) : reports) {
  const path = join(coverage, 'rapports', `${file}.json`);
  if (!existsSync(path)) {
    console.log(`| ${label} | — | — | — | — |`);
    errors.push(`Rapport manquant pour ${label}.`);
    continue;
  }
  const result = readJson(path);
  const { numPassedTests: passed, numFailedTests: failed, numPendingTests, numTodoTests } = result;
  const counts = [passed + failed, passed, failed, numPendingTests + numTodoTests];
  counts.forEach((value, index) => { totals[index] += value; });
  console.log(`| ${label} | ${counts.join(' | ')} |`);
  if (!result.success || !counts[0] || counts[3] || counts[0] !== result.numTotalTests) {
    errors.push(`${label} contient des échecs ou des tests non exécutés.`);
  }
  if (file === 'postgres') {
    const suites = readdirSync(join(checkout, 'back', 'test'))
      .filter((name) => name.endsWith('-postgres.e2e-spec.ts'));
    const executed = new Set(result.testResults
      .filter((suite) => suite.assertionResults.some((test) => test.status === 'passed'))
      .map((suite) => basename(suite.name)));
    if (suites.length < 11 || passed < 102 || suites.some((suite) => !executed.has(suite))) {
      errors.push('Toutes les suites PostgreSQL détectées doivent être exécutées (au moins 11 suites et 102 tests réussis).');
    }
  }
}
console.log(`| **Total disponible** | ${totals.join(' | ')} |`);

if (!postgresOnly) {
  console.log('\n## Couverture backend cumulée\n');
  const summary = join(coverage, 'fusion', 'coverage-summary.json');
  if (existsSync(summary)) {
    const { total } = readJson(summary);
    console.log('| Mesure | Couvertes / Total | Couverture |');
    console.log('| --- | ---: | ---: |');
    for (const [key, label] of [
      ['lines', 'Lignes'], ['branches', 'Branches'],
      ['functions', 'Fonctions'], ['statements', 'Instructions'],
    ]) {
      const { covered, total: count, pct } = total[key];
      console.log(`| ${label} | ${covered} / ${count} | ${pct} % |`);
    }
  } else {
    errors.push('La couverture cumulée est indisponible.');
  }
}

for (const message of errors) console.log(`\n- ${message}`);
if (errors.length) process.exitCode = 1;

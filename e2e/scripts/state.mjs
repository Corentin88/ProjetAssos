// État local de l'environnement E2E (e2e/.state/e2e.env), partagé par les scripts et la configuration Playwright.
// Il ne contient que des valeurs générées pour les E2E ; le .env du projet n'est jamais lu.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const e2eProject = 'projetassos-e2e';
export const statePath = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), '.state', 'e2e.env');

const required = ['E2E_ENV_ID', 'PUBLIC_DOMAIN', 'E2E_HTTPS_PORT', 'E2E_MAILPIT_PORT', 'APP_DB_PASSWORD',
  'MIGRATOR_DB_PASSWORD', 'POSTGRES_PASSWORD', 'AUTH_JWT_SECRET', 'E2E_ACCOUNT_PASSWORD'];

export function readState() {
  if (!existsSync(statePath)) throw new Error('Environnement E2E absent : lancer « npm run env:up » dans e2e/.');
  const state = Object.fromEntries(readFileSync(statePath, 'utf8').split(/\r?\n/).filter(line => /^[A-Z0-9_]+=/.test(line))
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  const missing = required.filter(key => !state[key]);
  if (missing.length) throw new Error(`État E2E incomplet (${missing.join(', ')}) : lancer « npm run env:clean » puis « npm run env:up ».`);
  // Garde-fou : l'application E2E n'est servie que sur la boucle locale, sur son port dédié.
  if (state.PUBLIC_DOMAIN !== `localhost:${state.E2E_HTTPS_PORT}`) throw new Error('PUBLIC_DOMAIN E2E inattendu.');
  return state;
}

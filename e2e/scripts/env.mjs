#!/usr/bin/env node
// Pilotage de l'environnement E2E isolé (Windows PowerShell, Linux, future CI) : un seul script Node.
// Toutes les commandes Docker visent exclusivement le projet Compose « projetassos-e2e » ; aucune commande
// globale (prune, suppression par motif) n'est jamais lancée.
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { e2eProject, readState, statePath } from './state.mjs';
import { resetPacing } from '../tests/support/quotas.mjs';

const e2eDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(e2eDirectory, '..');
const backImage = 'projetassos-e2e-back:local';
// mail-tls (tâche ponctuelle) est lancé par la dépendance de Mailpit, sans attente de santé.
const services = ['db', 'mailpit', 'pdf-worker', 'document-worker', 'back', 'front'];

function fail(message) {
  console.error(`\n[e2e] ${message}`);
  process.exit(1);
}

/** Refuse un moteur Docker distant ou un projet Compose imposé par l'environnement. */
function assertExecutionContext() {
  const forced = process.env.COMPOSE_PROJECT_NAME;
  if (forced && forced !== e2eProject) fail(`COMPOSE_PROJECT_NAME=${forced} : seul ${e2eProject} est autorisé.`);
  const host = process.env.DOCKER_HOST;
  if (host && !/^(unix|npipe):\/\//.test(host)) fail('DOCKER_HOST désigne un moteur distant : refus.');
  if (!existsSync(join(root, 'compose.e2e.yaml')) || !existsSync(join(root, 'compose.production.yaml')))
    fail('Fichiers Compose introuvables : lancer les commandes depuis le dépôt ProjetAssos.');
}

function hex(bytes) {
  return randomBytes(bytes).toString('hex');
}

/**
 * Mot de passe commun des comptes fictifs : 18 octets aléatoires encodés en base64url, soit 24 caractères
 * et 144 bits d'entropie, sans aucune partie fixe. La politique ProjetAssos impose uniquement 12 à 128
 * caractères ; l'alphabet base64url (A-Z, a-z, 0-9, « - », « _ ») reste sûr dans le fichier d'état lu par
 * Docker Compose, le seed et Playwright (ni espace, ni guillemet, ni « $ »).
 */
function generateAccountPassword() {
  return randomBytes(18).toString('base64url');
}

/** Crée l'état local (identifiants aléatoires propres aux E2E) s'il n'existe pas encore. */
function ensureState() {
  if (existsSync(statePath)) return readState();
  mkdirSync(dirname(statePath), { recursive: true });
  const state = {
    E2E_ENV_ID: randomUUID(),
    PUBLIC_DOMAIN: 'localhost:18443',
    E2E_HTTPS_PORT: '18443',
    E2E_MAILPIT_PORT: '18025',
    ACME_EMAIL: 'e2e@projetassos.test',
    // Sous-réseau dédié : ni celui de la production (172.30.72.0/24) ni celui de la CI.
    EDGE_SUBNET: '10.231.72.0/24',
    EDGE_IP_RANGE: '10.231.72.128/25',
    EDGE_IP: '10.231.72.2',
    POSTGRES_PASSWORD: hex(24),
    APP_DB_PASSWORD: hex(24),
    MIGRATOR_DB_PASSWORD: hex(24),
    AUTH_JWT_SECRET: hex(32),
    // Mot de passe commun des comptes fictifs, jamais affiché : lu par le seed et par Playwright.
    E2E_ACCOUNT_PASSWORD: generateAccountPassword(),
  };
  writeFileSync(statePath, Object.entries(state).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 });
  console.log(`[e2e] État créé : ${statePath} (identifiants aléatoires, non versionnés).`);
  return state;
}

/**
 * Environnement transmis à Docker : les variables du shell qui porteraient le même nom que celles de l'état
 * (mots de passe, domaine…) sont retirées, sinon Compose les préférerait au fichier d'état.
 */
function dockerEnvironment(state) {
  const environment = { ...process.env };
  for (const key of [...Object.keys(state), 'COMPOSE_FILE', 'COMPOSE_PROFILES', 'COMPOSE_ENV_FILES', 'DATABASE_URL'])
    delete environment[key];
  environment.COMPOSE_PROJECT_NAME = e2eProject;
  return environment;
}

function compose(state, args, { capture = false, allowFailure = false } = {}) {
  const result = spawnSync('docker', [
    'compose', '--project-name', e2eProject, '--project-directory', root, '--env-file', statePath,
    '-f', join(root, 'compose.production.yaml'), '-f', join(root, 'compose.e2e.yaml'), ...args,
  ], { cwd: root, env: dockerEnvironment(state), stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8' });
  if (result.status !== 0 && !allowFailure) fail(`docker compose ${args.join(' ')} a échoué (code ${result.status}).`);
  return result;
}

function docker(args, options = {}) {
  return spawnSync('docker', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options });
}

async function timed(label, action) {
  const start = performance.now();
  await action();
  const seconds = (performance.now() - start) / 1000;
  console.log(`[e2e] ${label} : ${seconds.toFixed(1)} s`);
  return seconds;
}

/** Ressources Docker du projet E2E ; toute ressource hors préfixe fait échouer l'opération destructive. */
function projectResources() {
  const label = `label=com.docker.compose.project=${e2eProject}`;
  const list = args => docker(args).stdout.split(/\r?\n/).filter(Boolean);
  const volumes = list(['volume', 'ls', '-q', '--filter', label]);
  const containers = list(['ps', '-a', '--format', '{{.Names}}', '--filter', label]);
  const foreign = [...volumes, ...containers].filter(name => !name.startsWith(`${e2eProject}_`) && !name.startsWith(`${e2eProject}-`));
  if (foreign.length) fail(`Ressources inattendues sous l'étiquette du projet E2E : ${foreign.join(', ')}. Aucune suppression.`);
  return { volumes, containers };
}

const commands = {
  async up() {
    const state = ensureState();
    await timed('Construction des images', () => compose(state, ['build', 'back', 'front', 'migrate', 'pdf-worker', 'document-worker']));
    await timed('Démarrage de PostgreSQL', () => compose(state, ['up', '-d', '--wait', '--wait-timeout', '120', 'db']));
    await timed('Migrations', () => compose(state, ['--profile', 'operations', 'run', '--rm', '--no-deps', 'migrate']));
    // Certificats Mailpit créés ou renouvelés (échéance proche) : Mailpit et le backend doivent être recréés.
    const tls = compose(state, ['run', '--rm', '--no-deps', 'mail-tls'], { capture: true });
    const renewed = tls.stdout.includes('[mail-tls]');
    await timed('Démarrage des services', () => compose(state, ['up', '-d', '--wait', '--wait-timeout', '180',
      ...(renewed ? ['--force-recreate'] : []), ...services.filter(name => name !== 'db')]));
    console.log(`[e2e] Application : https://${state.PUBLIC_DOMAIN}/  —  Mailpit : http://127.0.0.1:${state.E2E_MAILPIT_PORT}/`);
  },

  async seed() {
    const state = readState();
    // Phase base : le backend est arrêté pendant la remise à zéro, puis redémarré sans cache ni quota en mémoire.
    await timed('Seed (base)', async () => {
      compose(state, ['stop', 'back']);
      compose(state, ['--profile', 'e2e-tools', 'run', '--rm', '--no-deps', 'seed', 'prepare']);
    });
    await timed('Redémarrage du backend', () => compose(state, ['up', '-d', '--wait', '--wait-timeout', '120', 'back', 'front']));
    // Backend redémarré : compteurs de quotas vides ; base remise à zéro : sessions enregistrées caduques.
    resetPacing();
    await timed('Seed (API)', () => compose(state, ['--profile', 'e2e-tools', 'run', '--rm', '--no-deps', 'seed', 'content']));
  },

  async test(args) {
    await commands.seed();
    await commands['test:only'](args);
  },

  async 'test:only'(args) {
    readState();
    await timed('Tests Playwright', () => {
      const result = spawnSync(process.execPath, [join(e2eDirectory, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', ...args],
        { cwd: e2eDirectory, stdio: 'inherit' });
      process.exitCode = result.status ?? 1;
    });
  },

  /**
   * Aperçu de tous les courriels dans le Mailpit isolé : modèles réels de l'application,
   * articles déjà présents (lecture seule), adresse fictive, aucun appel à Resend.
   */
  async 'mail-preview'(args) {
    compose(readState(), ['exec', '-T', 'back', 'node', 'dist/src/mail-preview.js', ...args]);
  },

  async stop() {
    compose(readState(), ['stop']);
  },

  async status() {
    compose(readState(), ['ps', '--all']);
  },

  async logs(args) {
    compose(readState(), ['logs', '--no-color', '--tail', '200', ...args]);
  },

  /** Supprime conteneurs et volumes du seul projet E2E, puis reconstruit une base vierge et la peuple. */
  async reset() {
    await commands.clean({ keepImages: true });
    await commands.up();
    await commands.seed();
  },

  /** Nettoyage du seul projet E2E. Les rapports Playwright (playwright-report, test-results) sont conservés. */
  async clean({ keepImages = false } = {}) {
    if (!existsSync(statePath)) {
      const { volumes, containers } = projectResources();
      if (volumes.length || containers.length) fail('État absent mais ressources E2E présentes : nettoyage refusé, vérifier manuellement.');
      console.log('[e2e] Rien à nettoyer.');
      return;
    }
    const state = readState();
    projectResources();
    compose(state, ['--profile', 'e2e-tools', '--profile', 'operations', 'down', '--volumes', '--remove-orphans',
      ...(keepImages ? [] : ['--rmi', 'local'])]);
    if (!keepImages && docker(['image', 'inspect', backImage]).status === 0) docker(['image', 'rm', backImage], { stdio: 'inherit' });
    const left = projectResources();
    if (left.volumes.length || left.containers.length) fail(`Ressources E2E restantes : ${[...left.volumes, ...left.containers].join(', ')}`);
    // Les identifiants n'ont plus d'usage une fois les volumes supprimés : un nouvel état sera généré.
    rmSync(statePath, { force: true });
    console.log('[e2e] Environnement E2E supprimé (rapports conservés).');
  },

  async report() {
    spawnSync(process.execPath, [join(e2eDirectory, 'node_modules', '@playwright', 'test', 'cli.js'), 'show-report', 'playwright-report'],
      { cwd: e2eDirectory, stdio: 'inherit' });
  },
};

assertExecutionContext();
const [name, ...args] = process.argv.slice(2);
if (!commands[name]) fail(`Commande inconnue. Disponibles : ${Object.keys(commands).join(', ')}.`);
await commands[name](args);

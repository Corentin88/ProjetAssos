import { defineConfig, devices } from '@playwright/test';
import { readState } from './scripts/state.mjs';

// Seule variable d'environnement lue ici (CI) ; évite d'ajouter @types/node à ce paquet.
declare const process: { env: Record<string, string | undefined> };

// Configuration lue dans l'état local généré par `npm run env:up` (jamais dans le .env du projet).
const state = readState();

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  // Exécution séquentielle : comptes partagés et quotas par adresse IP (un seul compteur pour la recette).
  // Avec un seul worker, `fullyParallel` ne parallélise rien : les tests gardent l'ordre du fichier. Il
  // permet seulement à `--shard` (CI) de répartir les tests d'un même fichier entre plusieurs environnements
  // E2E distincts, chacun avec sa base, son seed et ses compteurs. Les fichiers en mode `serial` restent groupés.
  fullyParallel: true,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],
  use: {
    baseURL: `https://${state.PUBLIC_DOMAIN}`,
    // Certificat émis par l'autorité locale de Caddy pour localhost : seul le navigateur de test l'accepte.
    ignoreHTTPSErrors: true,
    // Recette fonctionnelle classique : le service worker PWA est bloqué (la configuration PWA dédiée le réactive).
    serviceWorkers: 'block',
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  // Chromium porte la recette complète ; les autres projets ne rejouent que des scénarios étiquetés.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@mobile|@pwa|@navigateurs/ },
    // Profil mobile émulé dans Chromium (viewport, tactile) : pas une validation sur un vrai téléphone.
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
    // Service worker autorisé uniquement ici ; il reste bloqué dans toutes les recettes fonctionnelles.
    // Chromium refuse d'enregistrer un worker servi avec un certificat non reconnu (autorité locale de Caddy) :
    // l'option ne concerne que ce navigateur de test, jamais l'application ni le serveur.
    { name: 'pwa-chromium', use: { ...devices['Desktop Chrome'], serviceWorkers: 'allow',
      launchOptions: { args: ['--ignore-certificate-errors'] } }, grep: /@pwa/ },
    // Smoke multinavigateur ciblé (étiquette @navigateurs), lancé explicitement : npm run test:browsers.
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, grep: /@navigateurs/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, grep: /@navigateurs/ },
  ],
});

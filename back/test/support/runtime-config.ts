import type { RuntimeConfig } from '../../src/config/runtime.module.js';

/**
 * Configuration de test typée. Les suites remplaçaient RuntimeConfig par des objets littéraux libres :
 * une clé mal orthographiée ou un champ renommé passait inaperçu. Ici, toute clé inconnue est refusée
 * à la compilation ; les champs absents gardent la valeur `undefined`, comme une variable non définie.
 */
export function testRuntimeConfig(values: Partial<RuntimeConfig>): RuntimeConfig {
  return { avatarDirectory: 'storage/avatars', ...values } as RuntimeConfig;
}

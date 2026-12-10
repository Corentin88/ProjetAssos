import { Logger, type INestApplication } from '@nestjs/common';

/**
 * Activation de la documentation OpenAPI (Swagger UI), réservée au développement local.
 *
 * Ce fichier n'importe pas @nestjs/swagger : ce paquet est une dépendance de développement, absente de
 * l'image de production. Trois verrous successifs empêchent toute exposition en production :
 * 1. désactivée par défaut, la documentation exige `OPENAPI_DOCS=true` ;
 * 2. elle est refusée quand `NODE_ENV=production`, même si la variable est présente par erreur ;
 * 3. sans le paquet (image de production), le chargement échoue et l'API démarre sans documentation.
 * Tant qu'elle n'est pas activée, aucune route n'est enregistrée et aucune spécification n'est générée.
 */

/** Adresses servies quand la documentation est active, hors du préfixe /api/v1 de l'API. */
export const openApiPaths = {
  ui: 'api/docs',
  json: 'api/docs/openapi.json',
  yaml: 'api/docs/openapi.yaml',
} as const;

type Environment = Record<string, string | undefined>;

export function openApiEnabled(env: Environment = process.env) {
  return env.OPENAPI_DOCS === 'true' && env.NODE_ENV !== 'production';
}

/** À appeler avant `app.listen()` ou `app.init()`. Renvoie `true` si la documentation est servie. */
export async function setupOpenApiIfEnabled(app: INestApplication, env: Environment = process.env) {
  const logger = new Logger('OpenAPI');
  if (env.OPENAPI_DOCS === 'true' && env.NODE_ENV === 'production') {
    logger.warn('OPENAPI_DOCS est ignorée en production : la documentation de l’API n’est pas servie.');
    return false;
  }
  if (!openApiEnabled(env)) return false;
  let setup: typeof import('./openapi.setup.js');
  try {
    setup = await import('./openapi.setup.js');
  } catch (error) {
    if ((error as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw error;
    logger.warn('@nestjs/swagger n’est pas installé : la documentation de l’API n’est pas servie.');
    return false;
  }
  setup.setupOpenApi(app);
  logger.log(`Documentation de l’API servie sur /${openApiPaths.ui}`);
  return true;
}

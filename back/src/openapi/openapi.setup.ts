import type { INestApplication } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { openApiPaths } from './openapi.config.js';
import { createOpenApiDocument } from './openapi.document.js';

/**
 * Sert Swagger UI et la spécification. Chargé uniquement par setupOpenApiIfEnabled (développement local).
 *
 * - Les ressources de Swagger UI viennent du paquet swagger-ui-dist installé localement : aucun CDN.
 * - La spécification est générée à la première consultation, pas au démarrage de l'API.
 * - Le validateur en ligne de Swagger (validator.swagger.io) est désactivé et la CSP n'autorise que
 *   l'origine de l'API : la page ne contacte aucun service externe.
 * - Les identifiants saisis dans « Authorize » ne sont pas conservés (persistAuthorization: false).
 * - Les routes /api/v1 gardent leurs en-têtes et protections : seule l'adresse /api/docs est ajoutée.
 */
export function setupOpenApi(app: INestApplication) {
  // Enregistré avant SwaggerModule.setup pour s'appliquer aussi à la page, aux ressources et à la spécification.
  app.use(`/${openApiPaths.ui}`, (_request: Request, response: Response, next: NextFunction) => {
    response.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    next();
  });
  SwaggerModule.setup(openApiPaths.ui, app, () => createOpenApiDocument(app), {
    useGlobalPrefix: false,
    jsonDocumentUrl: openApiPaths.json,
    yamlDocumentUrl: openApiPaths.yaml,
    customSiteTitle: 'ProjetAssos API — documentation locale',
    swaggerOptions: {
      persistAuthorization: false,
      validatorUrl: null,
      docExpansion: 'none',
      filter: true,
      displayRequestDuration: true,
      tryItOutEnabled: false,
    },
  });
}

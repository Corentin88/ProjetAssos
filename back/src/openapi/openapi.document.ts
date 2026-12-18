import { type INestApplication, ParseIntPipe, ParseUUIDPipe, type Type } from '@nestjs/common';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import { ModulesContainer } from '@nestjs/core';
import {
  DocumentBuilder,
  type OpenAPIObject,
  type OperationObject,
  type ParameterObject,
  type ResponseObject,
  type SchemaObject,
  type SecurityRequirementObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { rolesMetadata } from '../auth/access.guard.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import { routeDocs, tags, type RouteDoc } from './openapi.routes.js';
import { apiDescription, ref, sharedSchemas } from './openapi.schemas.js';
import { documentValidatedClasses } from './openapi.validation.js';

/**
 * Génère la spécification OpenAPI de l'API.
 *
 * - @nestjs/swagger découvre les routes réellement déclarées, leurs paramètres et leurs DTO ;
 * - la sécurité et les refus génériques (401, 403, 429…) sont déduits des gardes, intercepteurs et pipes
 *   effectivement posés sur chaque route : la documentation suit le code sans le répéter ;
 * - openapi.routes.ts apporte le contenu rédigé (objet, réponses, erreurs métier) de chaque opération.
 * Les contrôleurs ne portent aucune annotation Swagger.
 */

const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** Métadonnées Nest d'une route, retrouvées à partir de son identifiant d'opération `Contrôleur_méthode`. */
export interface RouteMetadata {
  controller: Type;
  handler: string;
  guards: string[];
  interceptors: string[];
  roles: string[];
  file: boolean;
  parsedParams: Map<string, 'uuid' | 'integer'>;
  /** Noms des paramètres déclarés par @Query('nom'). */
  queryNames: Set<string>;
}

const nameOf = (value: unknown) =>
  typeof value === 'function' ? value.name : (value as object | undefined)?.constructor?.name ?? '';

/** Parcourt les contrôleurs enregistrés dans l'application et lit les métadonnées de leurs routes. */
export function collectRoutes(app: INestApplication) {
  const routes = new Map<string, RouteMetadata>();
  for (const module of app.get(ModulesContainer).values())
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as Type | null;
      if (!controller) continue;
      for (const handler of Object.getOwnPropertyNames(controller.prototype)) {
        const method = (controller.prototype as Record<string, unknown>)[handler];
        if (typeof method !== 'function' || Reflect.getMetadata(METHOD_METADATA, method) === undefined) continue;
        const args = Object.entries(
          (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, handler) ?? {}) as Record<
            string,
            { data?: unknown; pipes?: unknown[] }
          >,
        );
        routes.set(`${controller.name}_${handler}`, {
          controller,
          handler,
          guards: [
            ...((Reflect.getMetadata(GUARDS_METADATA, controller) ?? []) as unknown[]),
            ...((Reflect.getMetadata(GUARDS_METADATA, method) ?? []) as unknown[]),
          ].map(nameOf),
          interceptors: [
            ...((Reflect.getMetadata(INTERCEPTORS_METADATA, controller) ?? []) as unknown[]),
            ...((Reflect.getMetadata(INTERCEPTORS_METADATA, method) ?? []) as unknown[]),
          ].map(nameOf),
          roles: (Reflect.getMetadata(rolesMetadata, method) ?? Reflect.getMetadata(rolesMetadata, controller) ?? []) as string[],
          file: args.some(([key]) => Number(key.split(':')[0]) === RouteParamtypes.FILE),
          queryNames: new Set(args
            .filter(([key, arg]) => Number(key.split(':')[0]) === RouteParamtypes.QUERY && typeof arg.data === 'string')
            .map(([, arg]) => arg.data as string)),
          // Paramètres convertis par un pipe Nest : une valeur mal formée est refusée en 400.
          parsedParams: new Map(
            args.flatMap(([, arg]) => {
              const pipes = arg.pipes ?? [];
              const is = (pipe: Type) => pipes.some(candidate => candidate === pipe || candidate instanceof pipe);
              const kind = is(ParseUUIDPipe) ? 'uuid' : is(ParseIntPipe) ? 'integer' : undefined;
              return kind ? [[String(arg.data), kind] as const] : [];
            }),
          ),
        });
      }
    }
  return routes;
}

/** Libellés des quotas propres à certaines routes, en plus du quota général de l'API. */
const quotas: Record<string, string> = {
  AuthRateGuard: '30 requêtes par minute et par adresse IP pour les routes d’authentification sensibles',
  RegistrationRateGuard: '6 inscriptions par minute et par adresse IP, et 16 toutes les 5 secondes au total',
  NewsletterRateGuard: '5 requêtes par minute et par adresse IP, et 60 par minute au total',
  TrafficRateGuard: '30 mesures par minute et par adresse IP, et 600 par minute au total',
};
export const knownGuards = new Set(['AccessGuard', 'RoleGuard', 'BrowserOriginGuard', ...Object.keys(quotas)]);

const error = (description: string): ResponseObject => ({
  description,
  content: { 'application/json': { schema: ref('ErrorResponse') } },
});

const tooManyRequests = (description: string): ResponseObject => ({
  ...error(description),
  headers: { 'Retry-After': { description: 'Délai d’attente en secondes.', schema: { type: 'integer' } } },
});

/** Accès requis, en clair, ajouté à la fin de la description de chaque opération. */
function accessLine(route: RouteMetadata, doc: RouteDoc) {
  if (doc.security === 'optionalBearer')
    return 'Accès : public ; un jeton d’accès facultatif personnalise la réponse.';
  if (doc.security === 'refreshCookie') return 'Accès : cookie de renouvellement `projetassos_refresh`.';
  if (doc.security === 'bearerAndRefresh')
    return 'Accès : jeton d’accès de la session à fermer ; le cookie de renouvellement est effacé.';
  if (!route.guards.includes('AccessGuard')) return 'Accès : public.';
  return route.roles.includes('ADMIN') ? 'Accès : administrateur.' : 'Accès : utilisateur connecté.';
}

function securityOf(route: RouteMetadata, doc: RouteDoc): SecurityRequirementObject[] {
  switch (doc.security) {
    case 'optionalBearer': return [{}, { bearer: [] }];
    case 'refreshCookie': return [{ refreshCookie: [] }];
    case 'bearerAndRefresh': return [{ bearer: [], refreshCookie: [] }];
    default: return route.guards.includes('AccessGuard') ? [{ bearer: [] }] : [];
  }
}

function enrichParameters(operation: OperationObject, route: RouteMetadata, doc: RouteDoc) {
  // @nestjs/swagger ignore les paramètres de requête typés `unknown` (ex. retour OAuth) : ils sont ajoutés
  // ici, seulement s'ils sont réellement déclarés par @Query('nom') sur la route.
  const parameters = (operation.parameters ??= []) as ParameterObject[];
  for (const name of route.queryNames)
    if (!parameters.some(parameter => parameter.name === name))
      parameters.push({ name, in: 'query', required: false, schema: { type: 'string' } });
  for (const parameter of (operation.parameters ?? []) as ParameterObject[]) {
    const override = doc.params?.[parameter.name];
    const parsed = route.parsedParams.get(parameter.name);
    if (parsed) parameter.schema = parsed === 'integer' ? { type: 'integer' } : { type: 'string', format: 'uuid' };
    if (!override) continue;
    if (override.description) parameter.description = override.description;
    if (override.required !== undefined && parameter.in !== 'path') parameter.required = override.required;
    if (override.schema) parameter.schema = override.schema;
  }
}

/** Remplace le corps JSON déduit du DTO par un formulaire multipart contenant le fichier et les champs du DTO. */
function multipartBody(document: OpenAPIObject, operation: OperationObject, doc: RouteDoc) {
  const upload = doc.upload!;
  const json = (operation.requestBody as { content?: Record<string, { schema?: { $ref?: string } }> } | undefined)
    ?.content?.['application/json']?.schema?.$ref;
  const fields = json ? (document.components?.schemas?.[json.split('/').pop()!] as SchemaObject | undefined) : undefined;
  operation.requestBody = {
    required: true,
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          required: [upload.field, ...(fields?.required ?? [])],
          properties: {
            [upload.field]: { type: 'string', format: 'binary', description: upload.description },
            ...fields?.properties,
          },
        },
      },
    },
  };
}

function buildResponses(path: string, method: string, operation: OperationObject, route: RouteMetadata, doc: RouteDoc) {
  const generated = Object.keys(operation.responses ?? {}).find(code => /^2\d\d$/.test(code)) ?? '200';
  const status = doc.ok?.status ?? generated;
  const responses: Record<string, ResponseObject> = {
    [status]: {
      description: doc.ok?.description ?? (status === '204' ? 'Opération effectuée, sans contenu.' : 'Opération effectuée.'),
      ...(doc.ok?.content
        ? { content: doc.ok.content }
        : doc.ok?.schema
          ? { content: { 'application/json': { schema: doc.ok.schema } } }
          : {}),
      ...(doc.ok?.headers ? { headers: doc.ok.headers } : {}),
    },
  };
  for (const [code, description] of Object.entries(doc.redirects ?? {})) responses[code] = { description };

  const hasInput = Boolean(operation.requestBody)
    || ((operation.parameters ?? []) as ParameterObject[]).some(parameter =>
      parameter.in === 'query' || route.parsedParams.has(parameter.name));
  if (hasInput || route.file) responses['400'] = error('Paramètres, corps ou fichier invalides.');
  if (route.guards.includes('AccessGuard') || doc.security === 'bearerAndRefresh')
    responses['401'] = error('Jeton d’accès absent, invalide ou expiré, ou session révoquée.');
  const forbidden = [
    route.roles.includes('ADMIN') ? 'rôle administrateur requis' : '',
    route.guards.includes('BrowserOriginGuard') && method !== 'get' ? 'origine du navigateur refusée (protection CSRF)' : '',
  ].filter(Boolean);
  if (forbidden.length) responses['403'] = error(`Accès refusé : ${forbidden.join(' ; ')}.`);
  if (route.file) responses['413'] = error('Fichier trop volumineux.');
  const ownQuotas = route.guards.filter(guard => quotas[guard]).map(guard => quotas[guard]);
  if (path.startsWith('/api/v1'))
    responses['429'] = tooManyRequests(
      `Quota de requêtes dépassé${ownQuotas.length ? ` (${ownQuotas.join(' ; ')})` : ''}.`,
    );
  if (route.interceptors.some(name => name === 'ImageUploadLimit' || name === 'DocumentUploadLimit'))
    responses['503'] = error('Trop d’imports de fichiers en cours ; réessayer dans un instant.');
  for (const [code, description] of Object.entries(doc.errors ?? {}))
    responses[code] = Number(code) < 400 ? { description } : error(description);
  return Object.fromEntries(Object.entries(responses).sort(([a], [b]) => Number(a) - Number(b)));
}

export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  documentValidatedClasses();
  const builder = new DocumentBuilder()
    .setTitle('ProjetAssos API')
    .setDescription(apiDescription)
    .setVersion('v1')
    .addServer(app.get(RuntimeConfig).apiOrigin, 'API locale de développement')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Jeton d’accès (15 minutes) renvoyé par /auth/login ou /auth/refresh.' },
      'bearer',
    )
    .addCookieAuth(
      'projetassos_refresh',
      {
        type: 'apiKey',
        in: 'cookie',
        name: 'projetassos_refresh',
        description: 'Cookie HttpOnly de renouvellement, déposé par le navigateur ; il ne peut pas être saisi dans Swagger UI.',
      },
      'refreshCookie',
    );
  for (const tag of tags) builder.addTag(tag.name, tag.description);
  const document = SwaggerModule.createDocument(app, builder.build(), {
    operationIdFactory: (controller, handler) => `${controller}_${handler}`,
    autoTagControllers: false,
  });
  document.components = { ...document.components, schemas: { ...document.components?.schemas, ...sharedSchemas } };

  const routes = collectRoutes(app);
  for (const [path, item] of Object.entries(document.paths))
    for (const method of methods) {
      const operation = item[method];
      if (!operation) continue;
      const route = routes.get(operation.operationId!);
      const doc = routeDocs[operation.operationId!];
      if (!route || !doc) continue; // Signalé par les tests : toute route doit être documentée.
      operation.tags = [doc.tag];
      operation.summary = doc.summary;
      const notes = [accessLine(route, doc)];
      if (route.guards.includes('BrowserOriginGuard') && method !== 'get') notes.push('Protection CSRF : origine vérifiée.');
      operation.description = [doc.description, notes.join(' ')].filter(Boolean).join('\n\n');
      operation.security = securityOf(route, doc);
      enrichParameters(operation, route, doc);
      if (doc.upload) multipartBody(document, operation, doc);
      if (doc.body === false) delete operation.requestBody;
      operation.responses = buildResponses(path, method, operation, route, doc);
    }
  return document;
}

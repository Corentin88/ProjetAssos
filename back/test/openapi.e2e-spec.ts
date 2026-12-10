import { INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { Test } from '@nestjs/testing';
import type { OpenAPIObject, OperationObject, ParameterObject } from '@nestjs/swagger';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { openApiEnabled, setupOpenApiIfEnabled } from '../src/openapi/openapi.config.js';
import { collectRoutes, createOpenApiDocument, knownGuards } from '../src/openapi/openapi.document.js';
import { routeDocs } from '../src/openapi/openapi.routes.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

// Secret aléatoire propre au test : il ne doit jamais apparaître dans la spécification.
const jwtSecret = randomBytes(32).toString('base64url');
const httpMethods = ['get', 'post', 'put', 'patch', 'delete'] as const;

async function application(env?: Record<string, string>) {
  const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(RuntimeConfig)
    .useValue({
      databaseUrl: new URL('postgresql://127.0.0.1/projetassos'),
      jwtSecret,
      apiOrigin: 'http://localhost:3000',
      frontOrigin: 'http://localhost:5173',
    })
    .overrideProvider(PrismaService)
    .useValue({ article: { findMany: vi.fn().mockResolvedValue([]) }, session: { findFirst: vi.fn() } })
    .compile();
  const app = moduleFixture.createNestApplication();
  configureHttp(app);
  if (env) await setupOpenApiIfEnabled(app, env);
  await app.init();
  return app;
}

function operations(document: OpenAPIObject) {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    httpMethods.flatMap(method => (item[method] ? [{ path, method, operation: item[method] as OperationObject }] : [])));
}

describe('Activation de la documentation OpenAPI', () => {
  it('reste désactivée par défaut et refusée en production', () => {
    expect(openApiEnabled({})).toBe(false);
    expect(openApiEnabled({ OPENAPI_DOCS: 'false' })).toBe(false);
    expect(openApiEnabled({ OPENAPI_DOCS: '1' })).toBe(false);
    expect(openApiEnabled({ OPENAPI_DOCS: 'TRUE' })).toBe(false);
    expect(openApiEnabled({ OPENAPI_DOCS: 'true', NODE_ENV: 'production' })).toBe(false);
    expect(openApiEnabled({ OPENAPI_DOCS: 'true' })).toBe(true);
    expect(openApiEnabled({ OPENAPI_DOCS: 'true', NODE_ENV: 'development' })).toBe(true);
  });
});

describe('Spécification OpenAPI', () => {
  let app: INestApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    app = await application();
    document = createOpenApiDocument(app);
  });

  afterAll(() => app.close());

  it('décrit exactement les routes déclarées par les contrôleurs', () => {
    // Inventaire indépendant de @nestjs/swagger : chemins et méthodes lus dans les métadonnées Nest.
    const declared = [...collectRoutes(app).values()].map(({ controller, handler }) => {
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, controller.prototype[handler]) as number].toLowerCase();
      const segments = [Reflect.getMetadata(PATH_METADATA, controller), Reflect.getMetadata(PATH_METADATA, controller.prototype[handler])]
        .flatMap(part => String(part ?? '').split('/')).filter(Boolean)
        .map(segment => segment.replace(/^:(.+)$/, '{$1}'));
      // Seule la racine « GET / » est exclue du préfixe global (voir configureHttp).
      const path = segments.length ? `/api/v1/${segments.join('/')}` : '/';
      return `${method.toUpperCase()} ${path}`;
    });
    const documented = operations(document).map(({ path, method }) => `${method.toUpperCase()} ${path}`);
    expect(declared.length).toBeGreaterThanOrEqual(130);
    expect(new Set(declared).size).toBe(declared.length);
    expect([...documented].sort()).toEqual([...declared].sort());
  });

  it('documente chaque opération, sans entrée orpheline ni identifiant en double', () => {
    const ids = operations(document).map(({ operation }) => operation.operationId!);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter(id => !routeDocs[id])).toEqual([]);
    expect(Object.keys(routeDocs).filter(id => !ids.includes(id))).toEqual([]);
    for (const { operation } of operations(document)) {
      expect(operation.summary, operation.operationId).toBeTruthy();
      expect(operation.tags, operation.operationId).toHaveLength(1);
      expect(document.tags!.map(tag => tag.name)).toContain(operation.tags![0]);
      expect(Object.keys(operation.responses).some(code => /^[23]\d\d$/.test(code)), operation.operationId).toBe(true);
    }
  });

  it('ne contient que des références de schémas résolues', () => {
    const references = [...JSON.stringify(document).matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g)].map(match => match[1]);
    expect(references.length).toBeGreaterThan(20);
    for (const name of new Set(references)) expect(document.components!.schemas, name).toHaveProperty([name]);
  });

  it('décrit l’authentification réellement appliquée par les gardes', () => {
    expect(document.components!.securitySchemes).toMatchObject({
      bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      refreshCookie: { type: 'apiKey', in: 'cookie', name: 'projetassos_refresh' },
    });
    const routes = collectRoutes(app);
    for (const { method, operation } of operations(document)) {
      const route = routes.get(operation.operationId!)!;
      for (const guard of route.guards) expect(knownGuards, guard).toContain(guard);
      if (route.guards.includes('AccessGuard')) {
        expect(operation.security, operation.operationId).toEqual([{ bearer: [] }]);
        expect(operation.responses, operation.operationId).toHaveProperty(['401']);
      }
      if (route.roles.includes('ADMIN')) {
        expect(operation.responses['403'], operation.operationId).toBeDefined();
        expect(operation.description, operation.operationId).toContain('Accès : administrateur.');
      }
      if (route.guards.includes('BrowserOriginGuard') && method !== 'get')
        expect(operation.description, operation.operationId).toContain('Protection CSRF');
    }
    const byId = Object.fromEntries(operations(document).map(({ operation }) => [operation.operationId, operation]));
    expect(byId.AuthController_refresh.security).toEqual([{ refreshCookie: [] }]);
    expect(byId.CommentsController_article.security).toEqual([{}, { bearer: [] }]);
    expect(byId.HealthController_health.security).toEqual([]);
    expect(byId.UsersController_list.responses['403']).toBeDefined();
    expect(byId.AuthController_login.responses['429']).toBeDefined();
  });

  it('décrit les paramètres, les DTO, les imports et les réponses binaires', () => {
    for (const { operation } of operations(document))
      for (const parameter of (operation.parameters ?? []) as ParameterObject[])
        if (parameter.in === 'path') expect(parameter.description, `${operation.operationId} ${parameter.name}`).toBeTruthy();
    // Toute précision rédigée doit viser un paramètre réellement déclaré par la route.
    for (const { operation } of operations(document))
      for (const name of Object.keys(routeDocs[operation.operationId!].params ?? {}))
        expect((operation.parameters as ParameterObject[]).map(parameter => parameter.name), `${operation.operationId} ${name}`).toContain(name);
    const schemas = document.components!.schemas as Record<string, { required?: string[]; properties?: Record<string, Record<string, unknown>> }>;
    expect(schemas.RegisterDto.required).toEqual(expect.arrayContaining(['email', 'password', 'firstName', 'lastName']));
    expect(schemas.RegisterDto.properties!.password).toMatchObject({ type: 'string', minLength: 12, maxLength: 128 });
    expect(schemas.RegisterDto.properties!.email).toMatchObject({ type: 'string', format: 'email', maxLength: 254 });
    expect(schemas.LoginDto.required).not.toContain('rememberMe');
    expect(schemas.InviteDto.properties!.role).toMatchObject({ enum: ['USER', 'ADMIN'] });

    const byId = Object.fromEntries(operations(document).map(({ operation }) => [operation.operationId, operation]));
    const report = (byId.AdminTrafficController_report.parameters as ParameterObject[]).find(parameter => parameter.name === 'days');
    expect(report).toMatchObject({ in: 'query', required: false, schema: { enum: [7, 30, 90], default: 30 } });
    const accounts = (byId.UsersController_list.parameters as ParameterObject[]).map(parameter => parameter.name);
    expect(accounts).toEqual(expect.arrayContaining(['page', 'limit', 'q', 'role', 'status']));

    // Contenu public découpé : liste paginée filtrable, revalidation 304, plus d'instantané monolithique.
    const publicList = (byId.PublicContentController_list.parameters as ParameterObject[]).map(parameter => parameter.name);
    expect(publicList).toEqual(expect.arrayContaining(['q', 'annee', 'du', 'au', 'cat', 'tag', 'tri', 'ordre', 'page', 'limit']));
    for (const id of ['PublicContentController_site', 'PublicContentController_home', 'PublicContentController_list', 'PublicContentController_article']) {
      expect(byId[id].responses['200'].headers, id).toHaveProperty(['ETag']);
      expect(byId[id].responses, id).toHaveProperty(['304']);
    }
    expect(byId.PublicContentController_article.responses).toHaveProperty(['404']);
    expect(document.paths).not.toHaveProperty(['/api/v1/content']);

    const upload = byId.AdminMediaController_upload.requestBody as { content: Record<string, { schema: { properties: Record<string, unknown> } }> };
    expect(upload.content['multipart/form-data'].schema.properties.image).toEqual(expect.objectContaining({ type: 'string', format: 'binary' }));
    expect(byId.AdminMediaController_upload.responses).toHaveProperty(['413']);
    expect(byId.ProfilesController_image.responses['200'].content).toHaveProperty(['image/webp']);
    expect(byId.AuthController_logout.responses['204'].content).toBeUndefined();
  });

  it('ne publie ni secret ni donnée réelle dans les exemples', () => {
    const serialized = JSON.stringify(document);
    expect(serialized).not.toContain(jwtSecret);
    expect(serialized).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // jeton JWT
    expect(serialized).not.toMatch(/postgres(ql)?:\/\//i);
    const emails = serialized.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
    expect(emails.filter(email => !email.endsWith('@example.org'))).toEqual([]);
    expect(document.servers).toEqual([expect.objectContaining({ url: 'http://localhost:3000' })]);
  });
});

describe('Accès HTTP à la documentation', () => {
  const docs = ['/api/docs', '/api/docs/openapi.json', '/api/docs/openapi.yaml', '/api/docs/swagger-ui-bundle.js', '/api/docs/swagger-ui-init.js'];
  const defaults = ['/api', '/api-json', '/api-yaml', '/api/docs-json', '/api/v1/docs'];

  it('sert Swagger UI et la spécification en développement, sans ressource externe', async () => {
    const app = await application({ OPENAPI_DOCS: 'true', NODE_ENV: 'development' });
    try {
      const server = app.getHttpServer();
      const page = await request(server).get('/api/docs/').expect(200).expect('Content-Type', /html/);
      expect(page.headers['content-security-policy']).toContain("script-src 'self'");
      expect(page.headers['x-frame-options']).toBe('DENY');
      // Scripts et feuilles de style servis par l'API elle-même : aucun CDN, aucun script en ligne.
      expect(page.text).not.toMatch(/(src|href)="https?:\/\//);
      expect(page.text).not.toMatch(/<script>(?!\s*<\/script>)/);
      const init = await request(server).get('/api/docs/swagger-ui-init.js').expect(200);
      expect(init.text).toContain('"persistAuthorization": false');
      expect(init.text).toContain('"validatorUrl": null');
      await request(server).get('/api/docs/swagger-ui-bundle.js').expect(200);
      const spec = await request(server).get('/api/docs/openapi.json').expect(200).expect('Content-Type', /json/);
      expect(spec.body.info).toMatchObject({ title: 'ProjetAssos API', version: 'v1' });
      await request(server).get('/api/docs/openapi.yaml').expect(200).expect('Content-Type', /yaml/);
      for (const path of defaults) await request(server).get(path).expect(404);
    } finally {
      await app.close();
    }
  });

  it.each([
    ['production, même avec OPENAPI_DOCS=true', { OPENAPI_DOCS: 'true', NODE_ENV: 'production' }],
    ['variable absente', {}],
  ])('ne sert rien en %s', async (_label, env) => {
    const app = await application(env);
    try {
      const server = app.getHttpServer();
      for (const path of [...docs, '/api/docs/', ...defaults]) await request(server).get(path).expect(404);
    } finally {
      await app.close();
    }
  });

  it('laisse inchangés les en-têtes et les refus des routes de l’API', async () => {
    for (const env of [undefined, { OPENAPI_DOCS: 'true' }]) {
      const app = await application(env);
      try {
        const response = await request(app.getHttpServer()).get('/api/v1/auth/session').expect(401);
        expect(response.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
        expect(response.headers['cache-control']).toBe('no-store');
        await request(app.getHttpServer()).post('/api/v1/auth/logout')
          .set('Origin', 'https://site-tiers.example.org').expect(403);
      } finally {
        await app.close();
      }
    }
  });
});

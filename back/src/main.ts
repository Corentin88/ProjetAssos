import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { RuntimeConfig } from './config/runtime.module.js';
import { configureHttp } from './http.js';
import { setupOpenApiIfEnabled } from './openapi/openapi.config.js';
import { storageDirectories } from './storage-paths.js';
import { assertStorageDirectory } from './stored-file.js';

async function bootstrap() {
  // Corps brut conservé pour vérifier la signature des webhooks Resend (newsletter).
  const app = await NestFactory.create(AppModule, { rawBody: true });
  // Refuser de démarrer sur un volume dont un répertoire a été remplacé par un lien symbolique.
  for (const directory of storageDirectories(app.get(RuntimeConfig).avatarDirectory))
    await assertStorageDirectory(directory);
  configureHttp(app);
  // Documentation OpenAPI : uniquement si OPENAPI_DOCS=true hors production (voir openapi.config.ts).
  await setupOpenApiIfEnabled(app);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}
await bootstrap();

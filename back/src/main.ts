import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { RuntimeConfig } from './config/runtime.module.js';
import { configureHttp } from './http.js';
import { assertStorageDirectory } from './stored-file.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Refuser de démarrer sur un volume dont un répertoire a été remplacé par un lien symbolique.
  for (const directory of ['storage', 'storage/content-images', 'storage/trails', app.get(RuntimeConfig).avatarDirectory])
    await assertStorageDirectory(directory);
  configureHttp(app);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}
await bootstrap();

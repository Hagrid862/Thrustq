import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** Settings shared by the server and the tests. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}

export function openApiDocument(app: INestApplication) {
  const config = new DocumentBuilder().setTitle('Thrustq API').setVersion('0').build();
  return SwaggerModule.createDocument(app, config);
}

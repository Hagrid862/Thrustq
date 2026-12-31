import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { CONFIG } from '../config/config.js';
import { PermissionModule } from '../permission/permission.module.js';
import { DataImportController } from './import.controller.js';
import { DataImports } from './import.service.js';
import { deriveImportTokenKey, IMPORT_TOKEN_KEY } from './import-secret.js';
import { ImportWorker } from './import-worker.js';
import { SourceFactory } from './source-factory.js';
import { IMPORT_FETCH } from './source-http.js';

/**
 * The import of issues from GitHub and Linear (#57, docs/guides/import-in-app.md): the endpoints of the owner's steps,
 * and the two background jobs that read the source and make the issues.
 */
@Module({
  imports: [ClockModule, PermissionModule],
  controllers: [DataImportController],
  providers: [
    DataImports,
    ImportWorker,
    SourceFactory,
    { provide: IMPORT_FETCH, useValue: (input: string | URL | Request, init?: RequestInit) => fetch(input, init) },
    { provide: IMPORT_TOKEN_KEY, inject: [CONFIG], useFactory: deriveImportTokenKey },
  ],
})
export class DataImportModule {}

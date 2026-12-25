import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { DocumentController } from './document.controller.js';
import { DocumentReader } from './document-reader.service.js';

/** The online reads of documents (#710). Their changes are sync mutations. */
@Module({ imports: [PermissionModule], controllers: [DocumentController], providers: [DocumentReader] })
export class DocumentModule {}

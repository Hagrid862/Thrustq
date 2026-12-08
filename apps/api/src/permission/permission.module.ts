import { Module } from '@nestjs/common';
import { PermissionService } from './permission.service.js';

/** Import it in every module that reads or writes workspace data. */
@Module({ providers: [PermissionService], exports: [PermissionService] })
export class PermissionModule {}

import { Module } from '@nestjs/common';
import { McpController } from './mcp.controller.js';

/** The hosted MCP endpoint, `POST /api/mcp`. */
@Module({ controllers: [McpController] })
export class McpModule {}

import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateExample,
  createExampleSchema,
  type Example,
  type ExampleParams,
  exampleParamsSchema,
  exampleSchema,
} from '@thrustq/shared';
import { ExampleService } from './example.service.js';

/** The pattern for every route: shared zod schemas for each input and for the response. */
@Controller('examples')
export class ExampleController {
  constructor(private readonly examples: ExampleService) {}

  @Get(':id')
  @ApiOkResponse({ standardSchema: exampleSchema })
  find(@Param({ schema: exampleParamsSchema }) params: ExampleParams): Example {
    return this.examples.find(params.id);
  }

  @Post()
  @ApiCreatedResponse({ standardSchema: exampleSchema })
  create(@Body({ schema: createExampleSchema }) input: CreateExample): Example {
    return this.examples.create(input);
  }
}

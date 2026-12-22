import { Type } from '@nestjs/common';
import {
  ApiProperty,
  ApiResponseSchemaHost,
  getSchemaPath,
} from '@nestjs/swagger';

/** `meta` of every response. Only for Swagger: the real one is a plain object. */
export class ResponseMetaBody {
  @ApiProperty({
    format: 'uuid',
    description: 'The same value as the x-request-id response header.',
  })
  requestId: string;
}

/**
 * Swagger schema of a successful response: `{ data: <model>, meta }`.
 * The model (and `ResponseMetaBody`) must be listed in `@ApiExtraModels`
 * of the controller, or the `$ref` points to nothing.
 */
export function envelopeOf(
  model: Type<unknown>,
): ApiResponseSchemaHost['schema'] {
  return {
    type: 'object',
    required: ['data', 'meta'],
    properties: {
      data: { $ref: getSchemaPath(model) },
      meta: { $ref: getSchemaPath(ResponseMetaBody) },
    },
  };
}

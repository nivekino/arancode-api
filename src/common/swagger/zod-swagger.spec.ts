import { z } from 'zod';
import { esquemaSwagger, esquemaSwaggerSalida } from './zod-swagger';

const conValorPorOmision = z.object({
  code: z.string(),
  take: z.number().default(100),
});

describe('esquemaSwagger', () => {
  it('convierte un esquema de zod en un objeto de esquema de OpenAPI, con sus restricciones', () => {
    const resultado = esquemaSwagger(z.object({ code: z.string().min(1) }));

    // `minLength` viaja al documento: quien lee /api/docs ve la restriccion real,
    // no solo el tipo. Es lo que se perderia con una clase y `@ApiProperty()`
    // sin repetir cada regla a mano.
    expect(resultado).toEqual({
      type: 'object',
      properties: { code: { type: 'string', minLength: 1 } },
      required: ['code'],
    });
  });

  /**
   * OpenAPI no admite `$schema` dentro de un objeto de esquema: si se deja, el
   * documento generado es invalido y algunos generadores de cliente lo rechazan.
   */
  it('quita la llave $schema que emite zod', () => {
    expect(esquemaSwagger(z.object({ a: z.string() }))).not.toHaveProperty('$schema');
  });

  /**
   * La diferencia entre entrada y salida no es cosmetica: un campo con
   * `.default()` es OPCIONAL en el cuerpo que el cliente manda y SIEMPRE esta
   * presente en la respuesta. Documentarlo al reves hace que quien lea
   * `/api/docs` mande un campo que no hacia falta, o lo omita creyendo que la
   * respuesta puede no traerlo.
   */
  it('un campo con valor por omision NO es obligatorio a la entrada', () => {
    const resultado = esquemaSwagger(conValorPorOmision) as { required?: string[] };

    expect(resultado.required).toEqual(['code']);
  });

  it('un campo con valor por omision SI esta presente a la salida', () => {
    const resultado = esquemaSwaggerSalida(conValorPorOmision) as { required?: string[] };

    expect(resultado.required?.sort()).toEqual(['code', 'take']);
  });

  /**
   * `z.date()` no tiene representacion en JSON Schema y la conversion LANZA por
   * omision. Los DTO de salida llevan fechas (`createdAt`, `updatedAt`), asi que
   * sin `unrepresentable: 'any'` cada endpoint que las publique haria fallar el
   * arranque al construir el documento de Swagger.
   */
  it('no falla al convertir un esquema con fechas, que todos los DTO de salida llevan', () => {
    expect(() => esquemaSwaggerSalida(z.object({ createdAt: z.date() }))).not.toThrow();
  });

  it('conserva los enums numericos como lista de valores permitidos', () => {
    const resultado = esquemaSwagger(z.object({ level: z.union([z.literal(1), z.literal(2)]) }));

    expect(JSON.stringify(resultado)).toContain('1');
  });
});

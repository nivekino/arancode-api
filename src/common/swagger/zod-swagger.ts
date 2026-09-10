import { ApiBody } from '@nestjs/swagger';
import { z, type ZodType } from 'zod';

/**
 * Tipo del objeto de esquema que aceptan los decoradores de Swagger.
 *
 * Se DERIVA de la firma de `ApiBody` en vez de importar `SchemaObject`: ese tipo
 * vive en `@nestjs/swagger/dist/interfaces/open-api-spec.interface`, y el mapa
 * `exports` del paquete (v12) solo publica `.` y `./plugin` — la ruta profunda no
 * resuelve y `import` falla con TS2307. Derivarlo tambien lo mantiene correcto si
 * la forma cambia en una version futura.
 *
 * Hace falta el `Extract`: `ApiBodyOptions` es una UNION de dos formas
 * (`{ type }` para un DTO de clase y `{ schema }` para un esquema literal), y una
 * union no tiene la propiedad `schema` — indexarla directo da TS2339. El
 * `Extract` selecciona la rama que si la tiene.
 */
type EsquemaDeSwagger = Extract<Parameters<typeof ApiBody>[0], { schema: unknown }>['schema'];

/**
 * Convierte un esquema de zod en el objeto de esquema que consumen `@ApiBody` y
 * `@ApiResponse`.
 *
 * Existe para que la forma de cada contrato se declare **una sola vez**. La
 * alternativa habitual — un esquema de zod para validar y una clase con
 * `@ApiProperty` para documentar — declara la misma forma dos veces, y las dos
 * copias se desincronizan sin que nada falle: la validacion rechaza un campo que
 * Swagger sigue anunciando, o Swagger omite uno que la validacion exige. Quien
 * lee `/api/docs` no tiene forma de saber cual de las dos manda.
 *
 * `z.toJSONSchema` emite JSON Schema draft 2020-12, que es el dialecto de
 * OpenAPI 3.1. Se le quita la llave `$schema` porque OpenAPI no la admite dentro
 * de un objeto de esquema.
 */
export function esquemaSwagger(schema: ZodType): EsquemaDeSwagger {
  return convertir(schema, 'input');
}

/** Igual que `esquemaSwagger`, para respuestas: describe lo que la API DEVUELVE. */
export function esquemaSwaggerSalida(schema: ZodType): EsquemaDeSwagger {
  return convertir(schema, 'output');
}

/**
 * `io: 'input'` describe lo que el cliente ENVIA; `'output'`, lo que recibe. La
 * diferencia importa en cuanto un campo tiene `.default()` o `.transform()`: a la
 * entrada es opcional, a la salida siempre esta presente y con el tipo ya
 * transformado.
 */
function convertir(schema: ZodType, io: 'input' | 'output'): EsquemaDeSwagger {
  const jsonSchema: Record<string, unknown> = z.toJSONSchema(schema, {
    io,
    // Las fechas salen como `z.date()`, que JSON Schema no puede representar.
    // Sin esta opcion la conversion LANZA; con ella se emiten como cadena, que
    // es lo que el JSON realmente lleva.
    unrepresentable: 'any',
  });

  // `delete` y no destructuring con `{ $schema: _, ...resto }`: la variable
  // descartada del destructuring dispara no-unused-vars, y apagarla con un
  // patron `^_` seria relajar la regla para todo el repo por un caso.
  delete jsonSchema.$schema;

  return jsonSchema;
}

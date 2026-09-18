import { z } from 'zod';
import { SearchScope } from '../../searches/search-scope.enum';
import { TariffLevel } from '../enums/tariff-level.enum';

/**
 * Contratos de entrada y salida del modulo de aranceles, declarados con zod.
 *
 * Un solo esquema por contrato: la validacion (ZodValidationPipe), el tipo de
 * TypeScript (`z.infer`) y la documentacion de Swagger (`esquemaSwagger`) salen
 * todos de aqui. Con las reglas escritas dentro de cada metodo del controlador,
 * el tipo y la documentacion se mantienen aparte y se separan de la validacion a
 * la primera modificacion.
 */

/**
 * Codigo arancelario tal como lo escribe una persona: con o sin puntos, de 1 a 11
 * digitos. No se valida el nivel aqui — eso lo hace `normalizarCodigo` en
 * tariff-code.ts, que es donde viven las reglas — pero si se rechaza cualquier
 * cosa que no sean digitos y puntos, para que el mensaje de error sea util.
 *
 * El limite se acota por DIGITOS y no sobre el codigo ya formateado: los digitos
 * son lo que el usuario escribe, los puntos los pone el formateo.
 */
const codigoArancel = z
  .string()
  .trim()
  .min(1, 'El codigo es obligatorio')
  .regex(/^[\d.]+$/, 'El codigo solo admite digitos y puntos')
  .refine((v) => v.replace(/\./g, '').length <= 11, 'El codigo no puede pasar de 11 digitos');

const descripcion = z
  .string()
  .trim()
  .min(1, 'La descripcion es obligatoria')
  .max(2000, 'La descripcion no puede pasar de 2000 caracteres');

/**
 * DAI en porcentaje. `numeric(6,2)` en la base: hasta 9999.99, con dos decimales.
 *
 * Se acepta numero o cadena porque un formulario HTML siempre manda cadena, y el
 * origen lo validaba con `permit_empty|decimal` — que aceptaba la cadena vacia y
 * la guardaba como 0.00 en vez de NULL. Aqui la cadena vacia es `null`
 * explicito: "sin DAI capturado" y "DAI de 0%" son cosas distintas.
 */
const dai = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  })
  .refine((v) => v === null || (v >= 0 && v <= 9999.99), 'El DAI debe estar entre 0 y 9999.99');

// --- Entrada ---------------------------------------------------------------

export const crearArancelSchema = z.object({
  code: codigoArancel,
  description: descripcion,
  dai: dai,
  externalReference: z.string().trim().max(100).nullish().default(null),
});
export type CrearArancelDto = z.infer<typeof crearArancelSchema>;

/**
 * Sinonimo dentro de la actualizacion de un arancel. `id` presente = sinonimo
 * existente que se conserva o se edita; `id` ausente = alta.
 *
 * La señal es el `id` y nada mas. Un campo de auditoria como `created_at` usado
 * de bandera de control falla en cuanto el front lo envia en un alta: el backend
 * intenta actualizar un registro que no tiene identificador.
 */
export const sinonimoEnActualizacionSchema = z.object({
  id: z.string().regex(/^\d+$/).optional(),
  description: descripcion,
  isActive: z.boolean().default(true),
});

export const actualizarArancelSchema = z.object({
  code: codigoArancel.optional(),
  description: descripcion.optional(),
  dai: dai.optional(),
  externalReference: z.string().trim().max(100).nullish(),
  isActive: z.boolean().optional(),
  /**
   * Lista COMPLETA de sinonimos que debe quedar. Los que no aparezcan se borran.
   *
   * Conviene decirlo explicito porque es destructivo: mandar `synonyms: []`
   * borra todos los sinonimos del arancel. `undefined` (no mandar la llave) los
   * deja intactos.
   *
   * Esa distincion entre "lista vacia" y "llave ausente" es deliberada y el
   * esquema la sostiene: colapsar las dos convierte un `null` accidental en un
   * borrado silencioso.
   */
  synonyms: z.array(sinonimoEnActualizacionSchema).optional(),
});
export type ActualizarArancelDto = z.infer<typeof actualizarArancelSchema>;

export const crearSinonimoSchema = z.object({
  description: descripcion,
});
export type CrearSinonimoDto = z.infer<typeof crearSinonimoSchema>;

/**
 * Consulta del listado. `take`/`skip` con TOPE: aceptar los parametros y no
 * aplicarlos —o aplicarlos sin limite superior— devuelve los 11,306 aranceles con
 * sus sinonimos en una sola respuesta.
 */
export const listarArancelesSchema = z.object({
  parentId: z.string().regex(/^\d+$/).optional(),
  level: z.coerce.number().int().min(1).max(5).optional(),
  /** `true` devuelve solo las raices (capitulos). Es el arranque del arbol. */
  roots: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  take: z.coerce.number().int().min(1).max(500).default(100),
  skip: z.coerce.number().int().min(0).default(0),
});
export type ListarArancelesDto = z.infer<typeof listarArancelesSchema>;

/**
 * Consulta de la exportacion a Excel.
 *
 * `rootId` espeja EXACTAMENTE `parentId` del listado (mismo tipo, misma regex):
 * el arbol del front ya tiene ese id a la mano cuando el usuario esta parado en
 * una rama. Ausente = arbol completo.
 *
 * No hay `take`/`skip`: exportar es lo contrario de paginar hacia el cliente. La
 * paginacion ocurre DENTRO del servidor (ver `TariffExportService`), que es lo
 * que mantiene la memoria acotada sin obligar al cliente a pedir 23 paginas.
 */
export const exportarArancelesSchema = z.object({
  rootId: z.string().regex(/^\d+$/).optional(),
  /** Que hojas lleva el libro. Con `both` (lo normal) trae las dos. */
  kind: z.enum(['tariffs', 'synonyms', 'both']).default('both'),
});
export type ExportarArancelesDto = z.infer<typeof exportarArancelesSchema>;

/**
 * Busqueda. `scope` decide sobre que columna se busca y es lo que se registra en
 * la bitacora.
 */
export const buscarArancelesSchema = z.object({
  q: z.string().trim().min(2, 'Escribe al menos 2 caracteres').max(255),
  scope: z.enum(SearchScope).default(SearchScope.Synonyms),
  take: z.coerce.number().int().min(1).max(200).default(50),
});
export type BuscarArancelesDto = z.infer<typeof buscarArancelesSchema>;

// --- Salida ----------------------------------------------------------------

export const sinonimoSchema = z.object({
  id: z.string(),
  description: z.string(),
  isActive: z.boolean(),
});
export type SinonimoDto = z.infer<typeof sinonimoSchema>;

export const arancelSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  code: z.string(),
  description: z.string(),
  /**
   * DAI como numero en el JSON. En la base es `numeric` y el driver lo entrega
   * como cadena; la conversion ocurre una sola vez, aqui, al salir. El front
   * recibe un numero y no tiene que adivinar.
   */
  dai: z.number().nullable(),
  externalReference: z.string().nullable(),
  level: z.enum(TariffLevel),
  /** Etiqueta del nivel, para que el front no la tenga duplicada. */
  levelLabel: z.string(),
  isActive: z.boolean(),
  /** Si tiene descendientes. Es lo que decide si el arbol muestra el triangulo. */
  hasChildren: z.boolean(),
  synonyms: z.array(sinonimoSchema),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type ArancelDto = z.infer<typeof arancelSchema>;

export const listaArancelesSchema = z.object({
  items: z.array(arancelSchema),
  total: z.number(),
  take: z.number(),
  skip: z.number(),
});
export type ListaArancelesDto = z.infer<typeof listaArancelesSchema>;

/**
 * Resultado de una busqueda. Trae el arancel y **por que** hizo match: sin eso el
 * front no puede resaltar el termino ni explicar por que aparece un arancel cuya
 * descripcion no se parece a lo buscado (hizo match por un sinonimo).
 */
export const resultadoBusquedaSchema = z.object({
  tariff: arancelSchema,
  matchedOn: z.enum(SearchScope),
  matchedText: z.string(),
});
export type ResultadoBusquedaDto = z.infer<typeof resultadoBusquedaSchema>;

export const respuestaBusquedaSchema = z.object({
  items: z.array(resultadoBusquedaSchema),
  total: z.number(),
  term: z.string(),
  scope: z.enum(SearchScope),
});
export type RespuestaBusquedaDto = z.infer<typeof respuestaBusquedaSchema>;

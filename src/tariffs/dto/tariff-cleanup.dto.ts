import { z } from 'zod';
import type { TariffLevel } from '../enums/tariff-level.enum';

/**
 * Contratos de la limpieza de aranceles que en realidad son textos de sinonimo
 * (feature #2), declarados con zod.
 *
 * Un solo esquema por contrato: de aqui salen la validacion
 * (`ZodValidationPipe`), el tipo de TypeScript (`z.infer`) y la documentacion de
 * Swagger (`esquemaSwagger`). Declarar la forma dos veces —un esquema para
 * validar y una clase con `@ApiProperty` para documentar— las desincroniza sin
 * que nada falle.
 *
 * Las llaves del contrato publico van en INGLES, como el resto de la API; los
 * comentarios y los mensajes de negocio, en español.
 */

/**
 * Cubo de clasificacion del candidato. Existe para repartir la revision humana,
 * no para decidir por ella:
 *
 *   A  mecanico          sin hijos, sin sinonimos propios, sin DAI, sin colision
 *   B  arrastra estructura  tiene hijos o sinonimos propios
 *   C  parece arancel legitimo  tiene DAI, referencia externa, o su codigo
 *                              extiende al del padre
 *   D  colision de termino     el destino ya tiene ese mismo texto
 *
 * No son excluyentes: un renglon cae en el mas restrictivo (C > D > B > A).
 */
export const cuboCandidatoSchema = z.enum(['A', 'B', 'C', 'D']);
export type CuboCandidato = z.infer<typeof cuboCandidatoSchema>;

// --- Entrada ---------------------------------------------------------------

/**
 * Consulta del informe. `take`/`skip` espejan `listarArancelesSchema` (mismo
 * tope de 500): no por volumen —son 158 renglones— sino porque toda lectura de
 * este repositorio se pagina y porque un informe asi se revisa por partes.
 */
export const informeCandidatosSchema = z.object({
  take: z.coerce.number().int().min(1).max(500).default(200),
  skip: z.coerce.number().int().min(0).default(0),
  /** Limita el informe a un cubo, para repartir la revision. */
  bucket: cuboCandidatoSchema.optional(),
});
export type InformeCandidatosDto = z.infer<typeof informeCandidatosSchema>;

/**
 * Un renglon de la lista APROBADA. La decision de cual es el arancel real es una
 * ENTRADA de la operacion (D11), no una salida del algoritmo: el servicio no
 * recalcula el destino, solo verifica que el renglon siga siendo un candidato
 * legitimo.
 */
export const renglonLimpiezaSchema = z.object({
  tariffId: z.string().regex(/^\d+$/, 'El id del arancel debe ser numerico'),
  targetTariffId: z.string().regex(/^\d+$/, 'El id del arancel real debe ser numerico'),
});
export type RenglonLimpiezaDto = z.infer<typeof renglonLimpiezaSchema>;

export const aplicarLimpiezaSchema = z.object({
  items: z
    .array(renglonLimpiezaSchema)
    .min(1, 'El lote debe traer al menos un renglon aprobado')
    .max(500, 'El lote no puede pasar de 500 renglones'),
  /**
   * `true` por omision **a proposito**: el ensayo general es el modo con el que
   * se corre la primera vez, siempre. Quien quiera escribir de verdad tiene que
   * pedirlo explicitamente; el descuido cuesta una corrida en vacio, no 158
   * filas borradas.
   */
  dryRun: z.boolean().default(true),
});
export type AplicarLimpiezaDto = z.infer<typeof aplicarLimpiezaSchema>;

export const restaurarLimpiezaSchema = z.object({
  batchId: z.string().trim().min(1, 'El id del lote es obligatorio').max(64),
});
export type RestaurarLimpiezaDto = z.infer<typeof restaurarLimpiezaSchema>;

// --- Salida ----------------------------------------------------------------

export const candidatoSinonimoSchema = z.object({
  id: z.string(),
  code: z.string(),
  description: z.string(),
  /**
   * DAI como numero en el JSON. En la base es `numeric` y el driver lo entrega
   * como cadena: la conversion ocurre una sola vez, aqui, al salir. Un DAI
   * capturado es **evidencia en contra** de que la fila sea un texto de sinonimo.
   */
  dai: z.number().nullable(),
  externalReference: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.date(),
  parentId: z.string(),
  parentCode: z.string(),
  parentDescription: z.string(),
  /** ¿El "sinonimo" tiene sinonimos colgando? Deciden su cubo y su efecto colateral. */
  ownSynonymCount: z.number(),
  /** ¿Es padre de alguien? */
  ownChildrenCount: z.number(),
  /** El destino ya tiene ese mismo termino: anticipa `uq_synonyms_tariff_desc`. */
  duplicateOnParent: z.boolean(),
  /** Señal de que el hijo podria ser un arancel legitimo mal colgado. */
  codeExtendsParent: z.boolean(),
  /** **Sugerencia, no decision.** Es el `parentId` actual. */
  suggestedTargetId: z.string(),
  bucket: cuboCandidatoSchema,
  /** Queda fuera del alcance de esta limpieza y no se puede aplicar. */
  outOfScope: z.boolean(),
  outOfScopeReason: z.string().nullable(),
});
export type CandidatoSinonimoDto = z.infer<typeof candidatoSinonimoSchema>;

/**
 * La mitad importante del entregable: es la respuesta medida a "¿cuantos casos
 * requieren decision humana?". Se mide **siempre sobre el total**, nunca sobre la
 * pagina.
 */
export const resumenCandidatosSchema = z.object({
  total: z.number(),
  byBucket: z.object({
    A: z.number(),
    B: z.number(),
    C: z.number(),
    D: z.number(),
  }),
  withOwnSynonyms: z.number(),
  withOwnChildren: z.number(),
  withCapturedDai: z.number(),
  withCollision: z.number(),
  outOfScope: z.number(),
});
export type ResumenCandidatosDto = z.infer<typeof resumenCandidatosSchema>;

export const informeCandidatosSalidaSchema = z.object({
  items: z.array(candidatoSinonimoSchema),
  /** Renglones que quedan tras el filtro por cubo. El universo esta en `summary.total`. */
  total: z.number(),
  take: z.number(),
  skip: z.number(),
  summary: resumenCandidatosSchema,
});
export type InformeCandidatosSalidaDto = z.infer<typeof informeCandidatosSalidaSchema>;

/** Las cuatro medidas del §4.7 del diseño, tomadas ANTES y DESPUES en la misma transaccion. */
export const conteosLimpiezaSchema = z.object({
  tariffs: z.number(),
  synonyms: z.number(),
  orphanTariffs: z.number(),
  levelFiveOnLevelFive: z.number(),
});
export type ConteosLimpiezaDto = z.infer<typeof conteosLimpiezaSchema>;

export const resultadoLimpiezaSchema = z.object({
  batchId: z.string(),
  /** Con `true` la transaccion revirtio a proposito: la base quedo intacta. */
  dryRun: z.boolean(),
  applied: z.number(),
  createdSynonyms: z.number(),
  /** El termino del candidato ya existia en el destino: no se perdio, no se duplico. */
  skippedDuplicateTerms: z.number(),
  reassignedSynonyms: z.number(),
  /** Sinonimos propios que chocaban con uno del destino: se borraron y se reportan. */
  skippedDuplicateSynonyms: z.number(),
  reassignedChildren: z.number(),
  counts: z.object({ before: conteosLimpiezaSchema, after: conteosLimpiezaSchema }),
});
export type ResultadoLimpiezaDto = z.infer<typeof resultadoLimpiezaSchema>;

export const resultadoRestauracionSchema = z.object({
  batchId: z.string(),
  restoredTariffs: z.number(),
  /** `recreatedSynonyms + reassignedSynonyms`: lo que de verdad volvio a su lugar. */
  restoredSynonyms: z.number(),
  /**
   * Sinonimos propios que la limpieza **borro** por chocar con
   * `uq_synonyms_tariff_desc` y que la restauracion **reinserta** desde el
   * respaldo, con su id original. Sin este camino esas filas se perdian en
   * silencio: un `update` sobre una fila que ya no existe afecta 0 filas.
   */
  recreatedSynonyms: z.number(),
  /** Sinonimos que seguian vivos en el destino y se devolvieron al candidato. */
  reassignedSynonyms: z.number(),
  restoredChildren: z.number(),
  /**
   * Sinonimos creados por la limpieza que alguien **edito despues**: no se
   * borran. Destruir una edicion posterior seria peor que dejar el sinonimo.
   */
  editedSynonyms: z.number(),
  /**
   * Terminos que se habian omitido por duplicado y **no se recrean**: nunca
   * dejaron de existir en el destino.
   */
  notRecreatedDuplicateTerms: z.number(),
  counts: conteosLimpiezaSchema,
});
export type ResultadoRestauracionDto = z.infer<typeof resultadoRestauracionSchema>;

/**
 * Estado ANTERIOR completo de un candidato, tal como se guarda en la columna
 * `snapshot` (`jsonb`) del respaldo.
 *
 * Es `jsonb` y no columnas sueltas porque guarda tres formas distintas y porque
 * un respaldo debe poder sobrevivir a que `tariffs` gane una columna. **No
 * contiene datos personales:** son codigos y descripciones de arancel mas ids;
 * `createdBy` es un id opaco.
 */
export interface RespaldoCandidato {
  tariff: {
    id: string;
    parentId: string | null;
    code: string;
    description: string;
    /** `numeric` viaja tal cual, como cadena: convertirlo perderia exactitud. */
    dai: string | null;
    externalReference: string | null;
    level: TariffLevel;
    isActive: boolean;
    createdBy: string | null;
  };
  /**
   * Cada sinonimo propio con lo que hace falta para **recrearlo** tal cual si la
   * limpieza lo borro por chocar con `uq_synonyms_tariff_desc`: no basta con
   * saber que existia, hay que poder reinsertarlo con su id y su autor.
   */
  synonyms: { id: string; description: string; isActive: boolean; createdBy: string | null }[];
  /** Cada hijo con el `parent_id` que tenia ANTES, para devolverlo exacto. */
  children: { id: string; parentId: string | null }[];
}

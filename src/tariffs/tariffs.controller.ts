import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseFilePipeBuilder,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard, type UsuarioAutenticado } from '../auth/guards/session.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { esquemaSwagger, esquemaSwaggerSalida } from '../common/swagger/zod-swagger';
import { UserRole } from '../users/enums/user-role.enum';
import {
  actualizarArancelSchema,
  arancelSchema,
  buscarArancelesSchema,
  crearArancelSchema,
  crearSinonimoSchema,
  exportarArancelesSchema,
  listaArancelesSchema,
  listarArancelesSchema,
  respuestaBusquedaSchema,
  type ActualizarArancelDto,
  type BuscarArancelesDto,
  type CrearArancelDto,
  type CrearSinonimoDto,
  type ExportarArancelesDto,
  type ListarArancelesDto,
} from './dto/tariff.dto';
import {
  aplicarLimpiezaSchema,
  informeCandidatosSalidaSchema,
  informeCandidatosSchema,
  restaurarLimpiezaSchema,
  resultadoLimpiezaSchema,
  resultadoRestauracionSchema,
  type AplicarLimpiezaDto,
  type InformeCandidatosDto,
  type RestaurarLimpiezaDto,
} from './dto/tariff-cleanup.dto';
import { TariffExportService } from './tariff-export.service';
import { TAMANO_MAXIMO_ARCHIVO, TariffImportService } from './tariff-import.service';
import { TariffSynonymCleanupService } from './tariff-synonym-cleanup.service';
import { TariffsService } from './tariffs.service';

/** Tipo MIME de un .xlsx. */
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Aranceles y sinonimos.
 *
 * Todos los endpoints piden sesion (`SessionGuard`); los que escriben piden
 * ademas rol de administrador (`@Roles(UserRole.Admin)` + `RolesGuard`).
 *
 * Las dos comprobaciones son distintas y las dos hacen falta: comprobar que hay
 * sesion NO es comprobar el rol. Sin `@Roles(Admin)` en los endpoints de
 * escritura, cualquier usuario autenticado — incluidos los de rol Client — puede
 * dar de alta aranceles y subir un Excel que reescribe la tabla completa.
 *
 * `@ApiBearerAuth` NO aparece aqui a proposito: la autenticacion es por COOKIE de
 * sesion (better-auth), no por cabecera Bearer. Declarar el esquema Bearer
 * pondria en Swagger un boton *Authorize* que no autoriza nada, y quien probara
 * desde ahi veria 401 con el token puesto.
 */
@ApiTags('aranceles')
@UseGuards(SessionGuard, RolesGuard)
@Controller('tariffs')
export class TariffsController {
  constructor(
    private readonly tariffs: TariffsService,
    private readonly importador: TariffImportService,
    private readonly exportador: TariffExportService,
    private readonly limpieza: TariffSynonymCleanupService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Lista aranceles por rama, nivel o raiz, paginado',
    description:
      'Sin parametros devuelve los primeros 100 aranceles por codigo. Con roots=true, los ' +
      'capitulos. Con parentId, los hijos de esa rama: es asi como el arbol del front carga ' +
      'por demanda en vez de traerse los 11,306 registros de una vez.',
  })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(listaArancelesSchema) })
  @ApiResponse({ status: 401, description: 'Sesion ausente o expirada' })
  listar(@Query(new ZodValidationPipe(listarArancelesSchema)) consulta: ListarArancelesDto) {
    return this.tariffs.listar(consulta);
  }

  /**
   * Va ANTES de `:id` a proposito. Nest resuelve las rutas en el orden en que se
   * declaran: con `@Get(':id')` arriba, `GET /tariffs/search` entraria por ahi
   * con id = "search" y devolveria 404 en vez de buscar.
   */
  @Get('search')
  @ApiOperation({
    summary: 'Busca aranceles por codigo, descripcion o sinonimo y registra la busqueda',
    description:
      'La busqueda ocurre en PostgreSQL, con indices de trigramas y sin distinguir acentos ni ' +
      'mayusculas, y registra el termino junto con el numero de resultados.',
  })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(respuestaBusquedaSchema) })
  buscar(
    @Query(new ZodValidationPipe(buscarArancelesSchema)) consulta: BuscarArancelesDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.tariffs.buscar(consulta, usuario.id);
  }

  /**
   * Tambien va ANTES de `:id`, por el mismo motivo que `search`: con `@Get(':id')`
   * arriba, `GET /tariffs/export` entraria por ahi con id = "export".
   *
   * Exportar es una LECTURA, asi que la regla "todo endpoint de escritura exige
   * administrador" no decide este caso: es una decision de negocio tomada
   * (diseño §2.3). El archivo es el catalogo entero en un objeto portable y
   * subirlo ya es exclusivo de administradores.
   *
   * `@Res()` **sin `passthrough`** es lo que mantiene binaria la respuesta: con
   * el decorador puesto NestJS marca la respuesta como ya atendida y el
   * `ResponseInterceptor` global —que envuelve TODA respuesta exitosa en
   * `{ statusCode, message, resource, isError }`— nunca llega al socket. Si
   * alguien le agrega `passthrough: true`, el .xlsx sale dentro de `resource`
   * como JSON. Por eso el handler no devuelve cuerpo y hay una prueba que lo
   * fija.
   */
  @Get('export')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Exporta el arbol y los sinonimos a un archivo de Excel',
    description:
      'Devuelve un .xlsx con la hoja Aranceles y la hoja Sinonimos, listo para corregir y volver ' +
      'a subir por /tariffs/import. Sin rootId exporta el arbol completo; con rootId, esa rama. ' +
      'Las columnas level, parentCode, externalReference e isActive son INFORMATIVAS: el ' +
      'importador deduce el nivel del codigo, recalcula el padre y no lee las otras dos, asi que ' +
      'editarlas en Excel no tiene efecto al reimportar.',
  })
  @ApiProduces(MIME_XLSX)
  @ApiResponse({ status: 200, schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  @ApiResponse({ status: 404, description: 'La rama indicada no existe' })
  async exportar(
    @Query(new ZodValidationPipe(exportarArancelesSchema)) consulta: ExportarArancelesDto,
    @Res() res: Response,
  ): Promise<void> {
    // Fase 1: lo que pueda fallar, falla aqui — antes del primer byte, mientras
    // el HttpExceptionFilter todavia puede responder un JSON de error.
    const alcance = await this.exportador.prepararAlcance(consulta);

    res.setHeader('Content-Type', MIME_XLSX);
    // Nombre de archivo solo ASCII: un acento obligaria al filename*=UTF-8'' de
    // RFC 5987, que cada cliente trata distinto.
    res.setHeader('Content-Disposition', `attachment; filename="${alcance.nombreArchivo}"`);
    // Sin Content-Length a proposito: la respuesta queda en *chunked* y un corte
    // a media escritura llega al cliente como transferencia INCOMPLETA, no como
    // un archivo truncado que dice 200.
    res.setHeader('Cache-Control', 'no-store');

    // El handler NO devuelve cuerpo: `Promise<void>`. Lo que el
    // ResponseInterceptor construya nunca llega al socket porque `@Res()` sin
    // `passthrough` marca la respuesta como ya atendida.
    await this.exportador.escribir(alcance, res);
  }

  /**
   * Las TRES rutas de la limpieza de sinonimos van ANTES de `@Get(':id')`, por el
   * mismo motivo que `search`, `export` e `import/synonyms`: Nest resuelve en el
   * orden de declaracion. Con `:id` arriba, `GET /tariffs/synonym-candidates`
   * entraria por `obtener` con id = "synonym-candidates" y devolveria 404
   * "Arancel no encontrado", y `POST …/apply` respondería 400 de validacion.
   *
   * Este repositorio ya pago ese defecto una vez con
   * `POST /tariffs/import/synonyms`. No las bajes: lo fija la prueba "las rutas
   * de limpieza se declaran antes de la ruta por id".
   *
   * El informe es una LECTURA y aun asi exige administrador: enumera
   * irregularidades del catalogo y es lo que firma quien autoriza la limpieza. Es
   * el mismo criterio ya tomado para `GET /tariffs/export`.
   */
  @Get('synonym-candidates')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Informe de los aranceles que en realidad son textos de sinonimo',
    description:
      'Lista las relaciones nivel 5 -> nivel 5 con su padre, su codigo y su descripcion, y NO ' +
      'modifica nada: no abre transaccion ni escribe. `suggestedTargetId` es una SUGERENCIA (el ' +
      'padre actual), no una decision: cual es el arancel real lo decide una persona. Cada ' +
      'renglon trae su cubo (A mecanico, B arrastra estructura, C parece arancel legitimo, D ' +
      'colision de termino) y los candidatos con DAI capturado salen marcados como fuera de ' +
      'alcance, con su motivo. LIMITE DECLARADO: este informe NO puede anticipar cuantas filas ' +
      'de `synonyms` se borraran al aplicar el lote, y por eso no publica ningun campo que lo ' +
      'prometa. El motivo esta medido: las colisiones las produce EL PROPIO LOTE al avanzar. ' +
      'Varios candidatos comparten destino (68 destinos para los 158 candidatos del catalogo ' +
      'real, y hasta 13 candidatos por destino); cada uno inserta su termino en el destino y ' +
      'mueve ahi sus sinonimos, y el siguiente choca contra lo que el anterior acaba de poner. ' +
      'Un candidato aislado produce 0 colisiones; los 158 juntos produjeron 106. Ninguna ' +
      'consulta sobre el estado previo puede verlo. Ese numero SOLO lo da ' +
      '`POST /tariffs/synonym-candidates/apply` con `dryRun: true`, que simula el lote completo ' +
      'en orden — y es el que `apply` con `dryRun: false` exige confirmar.',
  })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(informeCandidatosSalidaSchema) })
  @ApiResponse({ status: 401, description: 'Sesion ausente o expirada' })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  informeCandidatos(
    @Query(new ZodValidationPipe(informeCandidatosSchema)) consulta: InformeCandidatosDto,
  ) {
    return this.limpieza.informe(consulta);
  }

  @Post('synonym-candidates/apply')
  @Roles(UserRole.Admin)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Aplica la lista APROBADA de aranceles que pasan a ser sinonimos',
    description:
      'Recibe la lista que una persona ya reviso y firmo: el servicio no recalcula el arancel ' +
      'real, solo revalida dentro de la transaccion que cada renglon siga siendo un candidato ' +
      'legitimo. Es todo o nada. Con `dryRun` (el valor por omision) ejecuta la operacion ' +
      'completa y REVIERTE a proposito, devolviendo los conteos que habria dejado. Cada lote ' +
      'queda respaldado en la misma transaccion y se puede deshacer por /rollback. EL ENSAYO ES ' +
      'LO QUE SE FIRMA: el ensayo es la UNICA fuente de cuantas filas de `synonyms` se borran, ' +
      'porque esas colisiones las crea el propio lote al avanzar y el informe no puede ' +
      'anticiparlas. Por eso `dryRun: false` EXIGE `confirmed` con los dos conteos que el ensayo ' +
      'devolvio sobre este mismo lote —`synonymRowsToDelete` (su `skippedDuplicateSynonyms`) y ' +
      '`tariffsToRemove` (su `applied`)—; el servidor los compara con lo que mide DENTRO de la ' +
      'transaccion y responde 409 sin aplicar nada si la realidad ya no coincide. Con ' +
      '`dryRun: true` el campo esta PROHIBIDO: pedir el ensayo no confirma nada.',
  })
  @ApiBody({ schema: esquemaSwagger(aplicarLimpiezaSchema) })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(resultadoLimpiezaSchema) })
  @ApiResponse({ status: 400, description: 'Lote vacio o con renglones que ya no son candidatos' })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  @ApiResponse({
    status: 409,
    description: 'Lo confirmado del ensayo ya no coincide con lo que la operacion encontro',
  })
  aplicarLimpieza(
    @Body(new ZodValidationPipe(aplicarLimpiezaSchema)) dto: AplicarLimpiezaDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.limpieza.aplicar(dto, usuario.id);
  }

  @Post('synonym-candidates/rollback')
  @Roles(UserRole.Admin)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Deshace un lote de limpieza desde su respaldo',
    description:
      'Reinserta cada arancel con su id ORIGINAL, devuelve sus sinonimos y sus hijos a donde ' +
      'estaban y marca el lote como restaurado. Los terminos que se habian omitido por duplicado ' +
      'NO se recrean: nunca dejaron de existir en el destino. Un sinonimo creado por la limpieza ' +
      'que alguien edito despues no se borra, se reporta.',
  })
  @ApiBody({ schema: esquemaSwagger(restaurarLimpiezaSchema) })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(resultadoRestauracionSchema) })
  @ApiResponse({ status: 404, description: 'Lote de limpieza no encontrado' })
  @ApiResponse({ status: 409, description: 'El lote ya se restauro' })
  restaurarLimpieza(
    @Body(new ZodValidationPipe(restaurarLimpiezaSchema)) dto: RestaurarLimpiezaDto,
  ) {
    return this.limpieza.restaurar(dto.batchId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Un arancel con sus sinonimos' })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(arancelSchema) })
  @ApiResponse({ status: 404, description: 'Arancel no encontrado' })
  obtener(@Param('id') id: string) {
    return this.tariffs.obtener(id);
  }

  @Get(':id/path')
  @ApiOperation({
    summary: 'Cadena de ancestros del arancel, de la raiz hacia el propio arancel',
    description:
      'Permite al front abrir el arbol directo en un resultado de busqueda sin cargar todo. ' +
      'Se resuelve con un CTE recursivo, en una sola consulta.',
  })
  @ApiResponse({
    status: 200,
    schema: { type: 'array', items: esquemaSwaggerSalida(arancelSchema) },
  })
  ruta(@Param('id') id: string) {
    return this.tariffs.ruta(id);
  }

  @Post()
  @Roles(UserRole.Admin)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Da de alta un arancel',
    description:
      'El nivel y el formato del codigo se deducen del codigo capturado; no se aceptan del ' +
      'cliente. Se le busca padre entre sus ancestros y se le asignan los descendientes que ' +
      'estuvieran sin padre.',
  })
  @ApiBody({ schema: esquemaSwagger(crearArancelSchema) })
  @ApiResponse({ status: 201, schema: esquemaSwaggerSalida(arancelSchema) })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  @ApiResponse({ status: 409, description: 'Ya existe un arancel con ese codigo' })
  crear(
    @Body(new ZodValidationPipe(crearArancelSchema)) dto: CrearArancelDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.tariffs.crear(dto, usuario.id);
  }

  @Put(':id')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Actualiza un arancel y sincroniza sus sinonimos',
    description:
      'Si se manda `synonyms`, la lista recibida es la que queda: los que no aparezcan se ' +
      'BORRAN. Omitir la llave deja los sinonimos intactos. Todo ocurre en una transaccion.',
  })
  @ApiBody({ schema: esquemaSwagger(actualizarArancelSchema) })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(arancelSchema) })
  @ApiResponse({ status: 404, description: 'Arancel no encontrado' })
  actualizar(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(actualizarArancelSchema)) dto: ActualizarArancelDto,
  ) {
    return this.tariffs.actualizar(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.Admin)
  @ApiOperation({
    summary: 'Borra un arancel',
    description:
      'Sus sinonimos caen con el (CASCADE); sus aranceles hijos quedan sin padre, no borrados. ' +
      'La respuesta dice cuantos de cada uno, porque borrar un capitulo deja aranceles sueltos.',
  })
  @ApiResponse({ status: 200, description: 'Borrado, con el conteo de lo afectado' })
  @ApiResponse({ status: 404, description: 'Arancel no encontrado' })
  eliminar(@Param('id') id: string) {
    return this.tariffs.eliminar(id);
  }

  /**
   * Las DOS rutas de importacion van ANTES de `@Post(':id/synonyms')`, y no es
   * cosmetico: es el mismo motivo que ya esta escrito para `@Get('search')` y
   * `@Get('export')`. Nest resuelve las rutas en el orden en que se declaran.
   *
   * Con `@Post(':id/synonyms')` arriba, `POST /tariffs/import/synonyms` entraba
   * por `agregarSinonimo` con id = "import" y su
   * `@Body(new ZodValidationPipe(crearSinonimoSchema))` rechazaba el cuerpo
   * multipart con 400 "Validacion fallida": el endpoint NUNCA fue alcanzable.
   * `import` a secas se salvaba solo porque no hay ningun `@Post(':id')`; el dia
   * que alguien lo agregue, cae con la misma.
   *
   * No las vuelvas a bajar: lo fija la prueba "las rutas de importacion se
   * declaran antes de la ruta por id" de `tariffs.controller.spec.ts`.
   */
  @Post('import')
  @Roles(UserRole.Admin)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Importa aranceles desde un archivo de Excel',
    description:
      'Reconoce los encabezados code/codigo/arancel, description/descripcion y dai. Los codigos ' +
      'que ya existen se ACTUALIZAN, no se duplican, asi que volver a subir el archivo ' +
      'corregido es la forma normal de trabajar. La respuesta trae los renglones rechazados con ' +
      'su numero de fila y su motivo.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiResponse({ status: 200, description: 'Resumen de la importacion' })
  @ApiResponse({ status: 403, description: 'Requiere rol de administrador' })
  importarAranceles(
    @UploadedFile(archivoDeImportacion()) file: Express.Multer.File,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.importador.importarAranceles(file.buffer, usuario.id);
  }

  @Post('import/synonyms')
  @Roles(UserRole.Admin)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Importa sinonimos desde un archivo de Excel',
    description:
      'Cada renglon aporta un termino al arancel de su codigo (o al ancestro mas cercano que ' +
      'exista). Escribe en la tabla de sinonimos, nunca como aranceles de nivel 5: eso ultimo ' +
      'es lo que produce relaciones nivel 5 -> nivel 5.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiResponse({ status: 200, description: 'Resumen de la importacion' })
  importarSinonimos(
    @UploadedFile(archivoDeImportacion()) file: Express.Multer.File,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.importador.importarSinonimos(file.buffer, usuario.id);
  }

  @Post(':id/synonyms')
  @Roles(UserRole.Admin)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Agrega un sinonimo a un arancel' })
  @ApiBody({ schema: esquemaSwagger(crearSinonimoSchema) })
  @ApiResponse({ status: 201, description: 'Sinonimo creado' })
  @ApiResponse({ status: 404, description: 'Arancel no encontrado' })
  @ApiResponse({ status: 409, description: 'El arancel ya tiene ese sinonimo' })
  agregarSinonimo(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(crearSinonimoSchema)) dto: CrearSinonimoDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.tariffs.agregarSinonimo(id, dto, usuario.id);
  }

  @Delete(':id/synonyms/:synonymId')
  @Roles(UserRole.Admin)
  @ApiOperation({ summary: 'Borra un sinonimo de un arancel' })
  @ApiResponse({ status: 200, description: 'Sinonimo borrado' })
  @ApiResponse({ status: 404, description: 'Sinonimo no encontrado en ese arancel' })
  eliminarSinonimo(@Param('id') id: string, @Param('synonymId') synonymId: string) {
    return this.tariffs.eliminarSinonimo(id, synonymId);
  }
}

/**
 * Validacion del archivo subido: tipo y tamaño, antes de leerlo.
 *
 * El tipo se comprueba por el MIME que declara el navegador. Eso NO prueba que
 * el contenido sea un Excel — eso lo descubre `xlsx.load()`, que
 * responde 400 con un mensaje claro. La comprobacion de aqui sirve para rechazar
 * pronto lo que claramente no es un archivo de datos, no como control de
 * seguridad.
 */
function archivoDeImportacion() {
  return new ParseFilePipeBuilder()
    .addFileTypeValidator({
      // xlsx, xls y csv, en las variantes que manda cada navegador.
      fileType: /(spreadsheetml\.sheet|ms-excel|vnd\.ms-excel|csv|text\/plain|octet-stream)/,
    })
    .addMaxSizeValidator({ maxSize: TAMANO_MAXIMO_ARCHIVO })
    .build({ fileIsRequired: true });
}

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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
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
  listaArancelesSchema,
  listarArancelesSchema,
  respuestaBusquedaSchema,
  type ActualizarArancelDto,
  type BuscarArancelesDto,
  type CrearArancelDto,
  type CrearSinonimoDto,
  type ListarArancelesDto,
} from './dto/tariff.dto';
import { TAMANO_MAXIMO_ARCHIVO, TariffImportService } from './tariff-import.service';
import { TariffsService } from './tariffs.service';

/**
 * Aranceles y sinonimos.
 *
 * Todos los endpoints piden sesion (`SessionGuard`); los que escriben piden
 * ademas rol de administrador (`@Roles(UserRole.Admin)` + `RolesGuard`).
 *
 * El origen NO tenia autorizacion: `app/Config/Routes.php` protegia el grupo
 * `api` con el filtro `jwt`, que solo comprobaba que la sesion existiera. El
 * `role` viajaba en el token y **nunca se consultaba**, asi que cualquier usuario
 * autenticado — incluidos los de rol Client — podia dar de alta aranceles y
 * subir un Excel que reescribe la tabla completa.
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
      'mayusculas. En el origen ocurria en el navegador, sobre los 11,306 aranceles ya ' +
      'descargados; este endpoint solo guardaba el termino en la bitacora.',
  })
  @ApiResponse({ status: 200, schema: esquemaSwaggerSalida(respuestaBusquedaSchema) })
  buscar(
    @Query(new ZodValidationPipe(buscarArancelesSchema)) consulta: BuscarArancelesDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.tariffs.buscar(consulta, usuario.id);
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
      'La respuesta dice cuantos de cada uno, porque borrar un capitulo deja aranceles sueltos. ' +
      'Este endpoint no existia en el origen: el boton del front llamaba a una ruta no declarada.',
  })
  @ApiResponse({ status: 200, description: 'Borrado, con el conteo de lo afectado' })
  @ApiResponse({ status: 404, description: 'Arancel no encontrado' })
  eliminar(@Param('id') id: string) {
    return this.tariffs.eliminar(id);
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
      'exista). Escribe en la tabla de sinonimos: la rutina equivalente del origen los ' +
      'insertaba como aranceles de nivel 5, que es de donde vienen las 158 relaciones ' +
      'nivel 5 -> nivel 5 del volcado.',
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
}

/**
 * Validacion del archivo subido: tipo y tamaño, antes de leerlo.
 *
 * El tipo se comprueba por el MIME que declara el navegador, igual que el
 * `ext_in[file,csv,xlsx,xls]` del origen comprobaba la extension. Ninguno de los
 * dos prueba que el contenido sea un Excel — eso lo descubre `xlsx.load()`, que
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

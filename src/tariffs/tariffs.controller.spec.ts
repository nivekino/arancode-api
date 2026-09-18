import { GUARDS_METADATA, HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger';
import { SearchScope } from '../searches/search-scope.enum';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard, type UsuarioAutenticado } from '../auth/guards/session.guard';
import { ROLES_METADATA } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { TariffsController } from './tariffs.controller';
import { aplicarLimpiezaSchema } from './dto/tariff-cleanup.dto';
import type { TariffExportService } from './tariff-export.service';
import type { TariffImportService } from './tariff-import.service';
import type { TariffSynonymCleanupService } from './tariff-synonym-cleanup.service';
import type { TariffsService } from './tariffs.service';

type ServicioMock = jest.Mocked<
  Pick<
    TariffsService,
    | 'listar'
    | 'obtener'
    | 'ruta'
    | 'buscar'
    | 'crear'
    | 'actualizar'
    | 'eliminar'
    | 'agregarSinonimo'
    | 'eliminarSinonimo'
  >
>;
type ImportadorMock = jest.Mocked<
  Pick<TariffImportService, 'importarAranceles' | 'importarSinonimos'>
>;
type ExportadorMock = jest.Mocked<Pick<TariffExportService, 'prepararAlcance' | 'escribir'>>;
type LimpiezaMock = jest.Mocked<
  Pick<TariffSynonymCleanupService, 'informe' | 'aplicar' | 'restaurar'>
>;

const usuario: UsuarioAutenticado = {
  id: 'usr_1',
  email: 'a@b.com',
  name: 'Ana',
  role: UserRole.Admin,
};

/**
 * Referencia al manejador de un metodo del controlador, para leer su metadato.
 *
 * Existe para acotar en UN lugar el acceso al prototipo: tomar
 * `Clase.prototype.metodo` separa el metodo de su objeto, y `jest/unbound-method`
 * lo marca — con razon, si se fuera a invocar. Aqui NO se invoca: se inspecciona
 * el metadato que NestJS leera en runtime, que es la unica forma de comprobar la
 * autorizacion declarada sin levantar la aplicacion.
 */
function manejador(metodo: keyof TariffsController): object {
  // `object` y no `unknown`: es lo que `Reflect.getMetadata` acepta como
  // objetivo, y un metodo de clase siempre lo es.
  const prototipo = TariffsController.prototype as unknown as Record<string, object>;
  return prototipo[metodo] ?? TariffsController;
}

/** Roles declarados en un metodo del controlador. */
function rolesDe(metodo: keyof TariffsController): unknown {
  return Reflect.getMetadata(ROLES_METADATA, manejador(metodo));
}

/** Ruta declarada en un metodo del controlador, o `undefined` si no declara. */
function rutaDe(metodo: keyof TariffsController): string | undefined {
  const ruta: unknown = Reflect.getMetadata(PATH_METADATA, manejador(metodo));
  return typeof ruta === 'string' ? ruta : undefined;
}

/**
 * Sustituye una dependencia del controlador con su doble de prueba.
 *
 * La conversion vive en una funcion generica: un
 * `doble as unknown as TariffExportService` en linea es lo que
 * `no-unnecessary-type-assertion` marca —y `eslint --fix` BORRA— mientras el tipo
 * todavia no existe (fase RED), y el hook `PostToolUse` corre `--fix` en cada
 * guardado. Acoplamiento #14 de `.claude/agents/planner.md`.
 */
function comoDependencia<T>(doble: Partial<Record<keyof T, unknown>>): T {
  return doble as unknown as T;
}

describe('TariffsController - autorizacion declarada', () => {
  /**
   * Esta es la razon de existir de este bloque: comprobar la sesion NO es
   * comprobar el rol. Sin la segunda, cualquier usuario autenticado puede dar de
   * alta aranceles o subir un Excel que reescribe la tabla.
   *
   * Un endpoint de escritura al que se le olvide `@Roles(Admin)` compila, pasa
   * los tests de delegacion y queda abierto. Estas pruebas lo detectan.
   */
  it.each([
    ['crear'],
    ['actualizar'],
    ['eliminar'],
    ['agregarSinonimo'],
    ['eliminarSinonimo'],
    ['importarAranceles'],
    ['importarSinonimos'],
    ['aplicarLimpieza'],
    ['restaurarLimpieza'],
  ] as [keyof TariffsController][])(
    'el endpoint de escritura %s exige rol de administrador',
    (metodo) => {
      expect(rolesDe(metodo)).toEqual([UserRole.Admin]);
    },
  );

  it.each([['listar'], ['obtener'], ['ruta'], ['buscar']] as [keyof TariffsController][])(
    'el endpoint de lectura %s no exige rol: basta la sesion',
    (metodo) => {
      expect(rolesDe(metodo)).toBeUndefined();
    },
  );

  it('declara SessionGuard y RolesGuard en el controlador, en ese orden', () => {
    // El orden importa: RolesGuard lee `request.usuario`, que lo pone
    // SessionGuard. Invertidos, RolesGuard rechaza todo con "falta SessionGuard".
    const guards = Reflect.getMetadata(GUARDS_METADATA, TariffsController) as unknown[];

    expect(guards).toEqual([SessionGuard, RolesGuard]);
  });

  /**
   * `@Get('search')` se declara ANTES de `@Get(':id')`. Nest resuelve las rutas
   * en el orden de declaracion: al revés, `GET /tariffs/search` entraria por
   * `:id` con id = "search" y devolveria 404 en vez de buscar.
   */
  it('declara la ruta search antes de la ruta con parametro', () => {
    const nombres = Object.getOwnPropertyNames(TariffsController.prototype);
    const rutas = nombres
      .filter((n) => n !== 'constructor')
      .map((n) => ({
        nombre: n,
        ruta: Reflect.getMetadata(PATH_METADATA, manejador(n as keyof TariffsController)) as
          string | undefined,
      }))
      .filter((r) => r.ruta !== undefined);

    const posicionSearch = rutas.findIndex((r) => r.ruta === 'search');
    const posicionId = rutas.findIndex((r) => r.ruta === ':id');

    expect(posicionSearch).toBeLessThan(posicionId);
  });

  /**
   * Exportar es una LECTURA, asi que la regla "todo endpoint de escritura exige
   * administrador" no decide este caso: es una decision de negocio tomada
   * (diseño §2.3 y `progress/current.md`). El archivo es el catalogo entero en un
   * objeto portable, y subirlo ya es exclusivo de administradores: un `client`
   * que pueda bajarlo no gana ninguna capacidad, solo se lleva el catalogo.
   */
  it('el endpoint de exportacion exige rol de administrador', () => {
    expect(rolesDe('exportar')).toEqual([UserRole.Admin]);
  });

  /**
   * Mismo motivo que `search`: Nest resuelve las rutas en el orden de
   * declaracion. Con `@Get(':id')` arriba, `GET /tariffs/export` entraria por ahi
   * con id = "export" y devolveria 404 en vez de exportar.
   */
  it('la ruta export se declara antes de la ruta por id', () => {
    const rutas = Object.getOwnPropertyNames(TariffsController.prototype)
      .filter((n) => n !== 'constructor')
      .map((n) => rutaDe(n as keyof TariffsController))
      .filter((ruta) => ruta !== undefined);

    expect(rutas).toContain('export');
    expect(rutas.indexOf('export')).toBeLessThan(rutas.indexOf(':id'));
  });

  /**
   * Misma regla que `search` y `export`, pero aqui ya habia MORDIDO en
   * produccion: con `@Post(':id/synonyms')` declarado arriba,
   * `POST /tariffs/import/synonyms` entra por `agregarSinonimo` con
   * id = "import", y su `@Body(new ZodValidationPipe(crearSinonimoSchema))`
   * rechaza el cuerpo multipart con 400 "Validacion fallida". El endpoint de
   * importacion de sinonimos NUNCA fue alcanzable.
   *
   * `import` a secas se salvaba solo porque no existe ningun `@Post(':id')`; si
   * alguien lo agrega, cae con la misma. Por eso la prueba fija las DOS rutas de
   * importacion, no solo la que fallaba.
   *
   * Lo destapo B11 de la suite de Nivel B (`test/app.e2e-spec.ts`), que es lo
   * que ningun test con mocks puede ver: el orden de declaracion solo importa
   * cuando lo resuelve el enrutador real.
   */
  it('las rutas de importacion se declaran antes de la ruta por id', () => {
    const rutas = Object.getOwnPropertyNames(TariffsController.prototype)
      .filter((n) => n !== 'constructor')
      .map((n) => rutaDe(n as keyof TariffsController))
      .filter((ruta) => ruta !== undefined);

    const posicionSinonimosPorId = rutas.indexOf(':id/synonyms');

    expect(rutas).toContain('import/synonyms');
    expect(rutas.indexOf('import')).toBeLessThan(posicionSinonimosPorId);
    expect(rutas.indexOf('import/synonyms')).toBeLessThan(posicionSinonimosPorId);
  });

  /**
   * El informe enumera irregularidades del catalogo y es lo que firma quien
   * autoriza la limpieza: es material de administracion, igual que
   * `GET /tariffs/export`. Ademas es una LECTURA, asi que la regla "todo endpoint
   * de escritura exige administrador" no lo decide sola — es una decision de
   * negocio tomada en el §2.1 del diseño.
   */
  it('el informe exige rol de administrador', () => {
    expect(rolesDe('informeCandidatos')).toEqual([UserRole.Admin]);
  });

  /**
   * Misma regla que `search`, `export` e `import/synonyms`, y este repositorio ya
   * pago el defecto una vez: Nest resuelve por ORDEN DE DECLARACION. Con
   * `@Get(':id')` arriba, `GET /tariffs/synonym-candidates` entraria por ahi con
   * id = "synonym-candidates" y devolveria 404 "Arancel no encontrado", y
   * `POST /tariffs/synonym-candidates/apply` respondería 400 de validacion.
   */
  it('las rutas de limpieza se declaran antes de la ruta por id', () => {
    const rutas = Object.getOwnPropertyNames(TariffsController.prototype)
      .filter((n) => n !== 'constructor')
      .map((n) => rutaDe(n as keyof TariffsController))
      .filter((ruta) => ruta !== undefined);

    const posicionId = rutas.indexOf(':id');

    expect(rutas).toContain('synonym-candidates');
    expect(rutas.indexOf('synonym-candidates')).toBeLessThan(posicionId);
    expect(rutas.indexOf('synonym-candidates/apply')).toBeLessThan(posicionId);
    expect(rutas.indexOf('synonym-candidates/rollback')).toBeLessThan(posicionId);
  });

  it('declara 201 en el alta de un arancel, no el 200 por omision', () => {
    const codigo = Reflect.getMetadata(HTTP_CODE_METADATA, manejador('crear')) as
      number | undefined;

    expect(codigo).toBe(201);
  });
});

describe('TariffsController - delegacion', () => {
  let tariffs: ServicioMock;
  let importador: ImportadorMock;
  let exportador: ExportadorMock;
  let limpieza: LimpiezaMock;
  let controlador: TariffsController;

  beforeEach(() => {
    tariffs = {
      listar: jest.fn(),
      obtener: jest.fn(),
      ruta: jest.fn(),
      buscar: jest.fn(),
      crear: jest.fn(),
      actualizar: jest.fn(),
      eliminar: jest.fn(),
      agregarSinonimo: jest.fn(),
      eliminarSinonimo: jest.fn(),
    };
    importador = { importarAranceles: jest.fn(), importarSinonimos: jest.fn() };
    exportador = { prepararAlcance: jest.fn(), escribir: jest.fn() };
    limpieza = { informe: jest.fn(), aplicar: jest.fn(), restaurar: jest.fn() };
    controlador = new TariffsController(
      tariffs as unknown as TariffsService,
      importador as unknown as TariffImportService,
      comoDependencia<TariffExportService>(exportador),
      comoDependencia<TariffSynonymCleanupService>(limpieza),
    );
  });

  it('listar delega la consulta ya validada al servicio', () => {
    const consulta = { roots: true, take: 100, skip: 0 };
    void controlador.listar(consulta);

    expect(tariffs.listar).toHaveBeenCalledWith(consulta);
  });

  /**
   * El controlador devuelve el DTO DESNUDO. Si armara su propio
   * `{ status, data }`, el ResponseInterceptor global lo envolveria otra vez y el
   * front recibiria `resource.data` — doble envoltura.
   */
  it('obtener devuelve lo del servicio sin envolverlo', async () => {
    const arancel = { id: '1', code: '01' };
    tariffs.obtener.mockResolvedValue(arancel as never);

    await expect(controlador.obtener('1')).resolves.toBe(arancel);
  });

  it('buscar pasa el id del usuario de la sesion, para registrar quien busco', () => {
    const consulta = { q: 'cafe', scope: SearchScope.Synonyms, take: 50 };
    void controlador.buscar(consulta, usuario);

    expect(tariffs.buscar).toHaveBeenCalledWith(consulta, 'usr_1');
  });

  it('crear pasa el id del usuario como autor del arancel', () => {
    const dto = { code: '01', description: 'Animales', dai: null, externalReference: null };
    void controlador.crear(dto, usuario);

    expect(tariffs.crear).toHaveBeenCalledWith(dto, 'usr_1');
  });

  it('actualizar pasa el id de la ruta y el cuerpo validado', () => {
    void controlador.actualizar('4117', { description: 'nueva' });

    expect(tariffs.actualizar).toHaveBeenCalledWith('4117', { description: 'nueva' });
  });

  it('eliminarSinonimo pasa los dos ids de la ruta, no solo el del sinonimo', () => {
    // Sin el id del arancel se podria borrar un sinonimo ajeno pasando su id en
    // una ruta que no le corresponde.
    void controlador.eliminarSinonimo('4117', '9');

    expect(tariffs.eliminarSinonimo).toHaveBeenCalledWith('4117', '9');
  });

  it('importarAranceles entrega al importador el buffer del archivo y el autor', () => {
    const archivo = { buffer: Buffer.from('x') } as Express.Multer.File;
    void controlador.importarAranceles(archivo, usuario);

    expect(importador.importarAranceles).toHaveBeenCalledWith(archivo.buffer, 'usr_1');
  });

  it('el informe de candidatos delega la consulta ya validada al servicio de limpieza', () => {
    const consulta = { take: 200, skip: 0 };
    void controlador.informeCandidatos(consulta);

    expect(limpieza.informe).toHaveBeenCalledWith(consulta);
  });

  it('aplicar la limpieza pasa el id del administrador que la autoriza', () => {
    const lote = { items: [{ tariffId: '8412', targetTariffId: '8411' }], dryRun: false };
    void controlador.aplicarLimpieza(lote, usuario);

    expect(limpieza.aplicar).toHaveBeenCalledWith(lote, 'usr_1');
  });

  it('restaurar la limpieza pasa el id del lote y no el cuerpo completo', () => {
    void controlador.restaurarLimpieza({ batchId: 'lote-1' });

    expect(limpieza.restaurar).toHaveBeenCalledWith('lote-1');
  });

  it('importarSinonimos usa el importador de sinonimos y no el de aranceles', () => {
    const archivo = { buffer: Buffer.from('x') } as Express.Multer.File;
    void controlador.importarSinonimos(archivo, usuario);

    expect(importador.importarSinonimos).toHaveBeenCalledWith(archivo.buffer, 'usr_1');
    expect(importador.importarAranceles).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Feature #7 - El dryRun es lo que se firma
//
// El ensayo del 2026-09-18 contra una copia del catalogo real midio que el
// informe NO puede anticipar cuantas filas de `synonyms` se borraran: un
// candidato aislado produce 0 colisiones y los 158 juntos producen 106, porque
// hay 68 destinos para 158 candidatos y las colisiones LAS CREA EL PROPIO LOTE
// al avanzar. Solo `apply` con `dryRun: true` lo sabe, porque simula el lote
// completo en orden.
//
// De ahi los dos hechos que este bloque fija: que el informe DECLARE su limite,
// y que el contrato de `apply` EXIJA la confirmacion de lo que el ensayo midio.
// ---------------------------------------------------------------------------

describe('TariffsController - el contrato de la limpieza declara su limite', () => {
  /** Descripcion de Swagger declarada en un metodo del controlador. */
  function descripcionDe(metodo: keyof TariffsController): string {
    const operacion = Reflect.getMetadata(DECORATORS.API_OPERATION, manejador(metodo)) as
      { description?: string } | undefined;
    return operacion?.description ?? '';
  }

  /**
   * Criterio 1. Quien lee `/api/docs` tiene que enterarse ahi mismo de que este
   * informe **no** puede anticipar los borrados, y del motivo: varios candidatos
   * comparten destino y cada uno mueve sus sinonimos al avanzar, asi que la
   * colision la produce el propio lote. Un informe que calla su limite invita a
   * firmar creyendo que no se borra nada.
   */
  it('el informe declara en Swagger que no puede anticipar cuantas filas de sinonimo se borraran y que solo el dryRun lo sabe', () => {
    const descripcion = descripcionDe('informeCandidatos');

    expect(descripcion).toMatch(/no puede anticipar/i);
    expect(descripcion).toMatch(/el propio lote/i);
    expect(descripcion).toMatch(/dryRun/);
  });

  /**
   * Criterio 3, a la altura del CONTRATO. El cuerpo de `apply` obliga a repetir
   * los conteos que el ensayo devolvio, y solo cuando se va a escribir de
   * verdad: pedir el ensayo no confirma nada, y aceptar el campo ahi sugeriria
   * que si.
   *
   * Se afirma sobre el esquema de zod y no sobre una clase de Swagger porque el
   * contrato es UNO SOLO: de ese mismo esquema salen la validacion, el tipo y la
   * documentacion.
   */
  it('el contrato de apply exige la confirmacion del ensayo cuando dryRun es false y la prohibe cuando es true', () => {
    const items = [{ tariffId: '8412', targetTariffId: '8411' }];
    const confirmed = { synonymRowsToDelete: 106, tariffsToRemove: 158 };

    const sinConfirmar = aplicarLimpiezaSchema.safeParse({ items, dryRun: false });
    const confirmando = aplicarLimpiezaSchema.safeParse({ items, dryRun: false, confirmed });
    const ensayoConfirmado = aplicarLimpiezaSchema.safeParse({ items, dryRun: true, confirmed });

    expect(sinConfirmar.success).toBe(false);
    expect(confirmando.success).toBe(true);
    expect(ensayoConfirmado.success).toBe(false);
  });
});

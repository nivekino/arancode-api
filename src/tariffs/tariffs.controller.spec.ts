import { GUARDS_METADATA, HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { SearchScope } from '../searches/search-scope.enum';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard, type UsuarioAutenticado } from '../auth/guards/session.guard';
import { ROLES_METADATA } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { TariffsController } from './tariffs.controller';
import type { TariffImportService } from './tariff-import.service';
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

describe('TariffsController - autorizacion declarada', () => {
  /**
   * Esta es la razon de existir de este bloque, y cubre la brecha del origen: el
   * filtro `jwt` de CodeIgniter solo comprobaba que la sesion existiera, y el
   * `role` viajaba en el token **sin que nada lo consultara**. Cualquier usuario
   * autenticado podia dar de alta aranceles o subir un Excel que reescribe la
   * tabla.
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
  ] as [keyof TariffsController][])(
    'el endpoint de escritura %s exige rol de administrador',
    (metodo) => {
      expect(rolesDe(metodo)).toEqual([UserRole.Admin]);
    },
  );

  it.each([['listar'], ['obtener'], ['ruta'], ['buscar']] as [keyof TariffsController][])(
    'el endpoint de lectura %s no exige rol: basta la sesion, como en el origen',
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

  it('declara 201 en el alta de un arancel, no el 200 por omision', () => {
    const codigo = Reflect.getMetadata(HTTP_CODE_METADATA, manejador('crear')) as
      number | undefined;

    expect(codigo).toBe(201);
  });
});

describe('TariffsController - delegacion', () => {
  let tariffs: ServicioMock;
  let importador: ImportadorMock;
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
    controlador = new TariffsController(
      tariffs as unknown as TariffsService,
      importador as unknown as TariffImportService,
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

  it('importarSinonimos usa el importador de sinonimos y no el de aranceles', () => {
    const archivo = { buffer: Buffer.from('x') } as Express.Multer.File;
    void controlador.importarSinonimos(archivo, usuario);

    expect(importador.importarSinonimos).toHaveBeenCalledWith(archivo.buffer, 'usr_1');
    expect(importador.importarAranceles).not.toHaveBeenCalled();
  });
});

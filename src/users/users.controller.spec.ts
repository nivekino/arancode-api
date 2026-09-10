import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ROLES_METADATA } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionGuard, type UsuarioAutenticado } from '../auth/guards/session.guard';
import { SearchesController } from '../searches/searches.controller';
import type { SearchesService } from '../searches/searches.service';
import { UserRole } from './enums/user-role.enum';
import { UsersController } from './users.controller';
import type { UsersService } from './users.service';

const usuario: UsuarioAutenticado = {
  id: 'usr_1',
  email: 'a@b.com',
  name: 'Ana',
  role: UserRole.Client,
};

describe('UsersController', () => {
  let servicio: jest.Mocked<Pick<UsersService, 'perfil' | 'listar'>>;
  let controlador: UsersController;

  beforeEach(() => {
    servicio = { perfil: jest.fn(), listar: jest.fn() };
    controlador = new UsersController(servicio as unknown as UsersService);
  });

  it('perfil usa el id de la SESION y no uno que venga de la peticion', () => {
    // Es la diferencia entre "mi perfil" y "el perfil de quien yo diga": tomar el
    // id de un parametro permitiria leer el perfil de cualquiera.
    void controlador.perfil(usuario);

    expect(servicio.perfil).toHaveBeenCalledWith('usr_1');
  });

  it('perfil no exige rol: cualquier usuario autenticado consulta el suyo', () => {
    expect(Reflect.getMetadata(ROLES_METADATA, UsersController.prototype.perfil)).toBeUndefined();
  });

  it('el listado de usuarios exige rol de administrador', () => {
    expect(Reflect.getMetadata(ROLES_METADATA, UsersController.prototype.listar)).toEqual([
      UserRole.Admin,
    ]);
  });

  it('declara SessionGuard antes de RolesGuard', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, UsersController) as unknown[]).toEqual([
      SessionGuard,
      RolesGuard,
    ]);
  });

  it('listar delega en el servicio sin envolver el resultado', () => {
    servicio.listar.mockResolvedValue([]);

    void controlador.listar();

    expect(servicio.listar).toHaveBeenCalledWith();
  });
});

describe('SearchesController', () => {
  let servicio: jest.Mocked<Pick<SearchesService, 'sinResultados' | 'masBuscados' | 'porDia'>>;
  let controlador: SearchesController;

  beforeEach(() => {
    servicio = { sinResultados: jest.fn(), masBuscados: jest.fn(), porDia: jest.fn() };
    controlador = new SearchesController(servicio as unknown as SearchesService);
  });

  /**
   * La bitacora es informacion agregada de lo que busca todo el mundo, asi que
   * es de administradores. El `@Roles` esta a nivel de CLASE: `getAllAndOverride`
   * del guard lo lee, y por eso `RolesGuard` usa ese metodo y no `get`.
   */
  it('declara el rol de administrador a nivel de controlador', () => {
    expect(Reflect.getMetadata(ROLES_METADATA, SearchesController)).toEqual([UserRole.Admin]);
  });

  it('sinResultados pasa el limite validado al servicio', () => {
    void controlador.sinResultados({ limit: 20 });

    expect(servicio.sinResultados).toHaveBeenCalledWith(20);
  });

  it('masBuscados pasa el limite validado al servicio', () => {
    void controlador.masBuscados({ limit: 5 });

    expect(servicio.masBuscados).toHaveBeenCalledWith(5);
  });

  it('porDia pasa el numero de dias validado al servicio', () => {
    void controlador.porDia({ days: 30 });

    expect(servicio.porDia).toHaveBeenCalledWith(30);
  });
});

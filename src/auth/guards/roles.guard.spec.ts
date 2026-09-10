import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { UserRole } from '../../users/enums/user-role.enum';
import { RolesGuard } from './roles.guard';
import type { UsuarioAutenticado } from './session.guard';

type ReflectorMock = jest.Mocked<Pick<Reflector, 'getAllAndOverride'>>;

/**
 * Clase de relleno para `getHandler`/`getClass`. Tiene un miembro a proposito:
 * una clase vacia dispara `no-extraneous-class`, y aqui no hay decorador que
 * justifique la excepcion.
 */
class ControladorDePrueba {
  readonly nombre = 'ControladorDePrueba';
}

function crearContexto(usuario?: UsuarioAutenticado): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => ControladorDePrueba,
    switchToHttp: () => ({ getRequest: () => ({ usuario }) }),
  } as unknown as ExecutionContext;
}

const admin: UsuarioAutenticado = {
  id: 'usr_1',
  email: 'a@b.com',
  name: 'Ana',
  role: UserRole.Admin,
};
const cliente: UsuarioAutenticado = { ...admin, id: 'usr_2', role: UserRole.Client };

describe('RolesGuard', () => {
  let reflector: ReflectorMock;
  let guard: RolesGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  it('deja pasar cuando el endpoint no declara roles', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    expect(guard.canActivate(crearContexto(cliente))).toBe(true);
  });

  it('deja pasar cuando el endpoint declara una lista de roles vacia', () => {
    reflector.getAllAndOverride.mockReturnValue([]);

    expect(guard.canActivate(crearContexto(cliente))).toBe(true);
  });

  it('deja pasar al administrador en un endpoint que exige admin', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.Admin]);

    expect(guard.canActivate(crearContexto(admin))).toBe(true);
  });

  /**
   * Es la brecha del origen: el filtro `jwt` solo comprobaba que la sesion
   * existiera, y `role` viajaba en el token sin que nada lo consultara. Un
   * usuario de rol Client podia subir un Excel que reescribe la tabla de
   * aranceles.
   */
  it('rechaza al cliente en un endpoint que exige admin', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.Admin]);

    expect(() => guard.canActivate(crearContexto(cliente))).toThrow(ForbiddenException);
  });

  /**
   * Sin usuario en el request, SessionGuard no corrio antes. Es un error de
   * cableado, y el mensaje tiene que decirlo: un "sin permiso" generico manda a
   * revisar los roles en vez del orden de los guards.
   */
  it('rechaza citando la falta de SessionGuard cuando no hay usuario en la peticion', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.Admin]);

    expect(() => guard.canActivate(crearContexto(undefined))).toThrow(/SessionGuard/);
  });

  /**
   * `getAllAndOverride` y no `get`: permite declarar @Roles en el controlador
   * completo y afinarlo por metodo. Con `get(ROLES, handler)` el metadato del
   * controlador se ignora y un endpoint que se creia de administradores queda
   * abierto — sin que ningun test lo note.
   */
  it('consulta el metadato del metodo Y del controlador, en ese orden', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.Admin]);

    guard.canActivate(crearContexto(admin));

    const llamada = reflector.getAllAndOverride.mock.calls[0];
    expect(llamada?.[1]).toHaveLength(2);
  });
});

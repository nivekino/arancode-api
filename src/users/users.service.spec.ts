import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { UserRole } from './enums/user-role.enum';
import type { User } from './entities/user.entity';
import { UsersService } from './users.service';
import type { Auth } from '../auth/auth.config';

type RepositorioMock = jest.Mocked<Pick<Repository<User>, 'findOne' | 'find'>>;

/**
 * Fixture del usuario. Se declara con `satisfies User` y NO con `: User`.
 *
 * No es estilo: con la anotacion, el tipo declarado es la CLASE, y
 * `@typescript-eslint/no-misused-spread` marca cada `{ ...usuario }` porque
 * esparcir una instancia de clase pierde su prototipo. Con `satisfies` el tipo
 * sigue siendo el del objeto literal — se comprueba contra la entidad igual, y
 * el spread es legitimo.
 */
const usuario = {
  id: 'usr_1',
  name: 'John Doe',
  email: 'johndoe@example.com',
  emailVerified: true,
  image: null,
  username: 'johndoe',
  role: UserRole.Admin,
  banned: false,
  banReason: null,
  banExpires: null,
  createdAt: new Date('2025-10-08T18:02:49.000Z'),
  updatedAt: new Date('2025-10-08T18:02:49.000Z'),
} satisfies User;

describe('UsersService', () => {
  let repo: RepositorioMock;
  let servicio: UsersService;

  beforeEach(() => {
    repo = { findOne: jest.fn(), find: jest.fn() };
    // El segundo argumento es la instancia de better-auth. Estas pruebas solo
    // ejercitan la LECTURA, que no la toca: un objeto vacio deja claro que
    // ninguna ruta de aqui debe llamarla.
    servicio = new UsersService(repo as unknown as Repository<User>, {} as unknown as Auth);
  });

  describe('perfil', () => {
    it('devuelve solo los campos del contrato publico', async () => {
      repo.findOne.mockResolvedValue(usuario);

      const resultado = await servicio.perfil('usr_1');

      expect(resultado).toEqual({
        id: 'usr_1',
        name: 'John Doe',
        email: 'johndoe@example.com',
        username: 'johndoe',
        role: UserRole.Admin,
        emailVerified: true,
        createdAt: usuario.createdAt,
      });
    });

    /**
     * Devolver la fila completa menos una lista de campos sensibles hace que
     * una columna nueva salga por la API en cuanto se agregue. Aqui el mapeo
     * enumera lo que SALE, y esta prueba lo fija.
     */
    it('no expone banReason ni banExpires, que son datos internos de administracion', async () => {
      repo.findOne.mockResolvedValue({
        ...usuario,
        banned: true,
        banReason: 'Cuenta inactiva',
      });

      const resultado = await servicio.perfil('usr_1');

      expect(resultado).not.toHaveProperty('banReason');
      expect(resultado).not.toHaveProperty('banned');
    });

    it('pide a la base solo las columnas del contrato, no la entidad completa', async () => {
      repo.findOne.mockResolvedValue(usuario);

      await servicio.perfil('usr_1');

      // `select` como OBJETO por columna: en TypeORM 1.x un string[] ya no
      // compila, y traer la entidad completa haria que una columna sensible
      // nueva viajara desde la base aunque el mapeo no la publicara.
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: 'usr_1' },
        select: {
          id: true,
          name: true,
          email: true,
          username: true,
          role: true,
          emailVerified: true,
          createdAt: true,
        },
      });
    });

    it('lanza 404 cuando el usuario no existe', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(servicio.perfil('usr_999')).rejects.toThrow(NotFoundException);
    });
  });

  describe('listar', () => {
    it('devuelve el listado sin correos', async () => {
      repo.find.mockResolvedValue([usuario]);

      const resultado = await servicio.listar();

      expect(resultado).toEqual([
        {
          id: 'usr_1',
          name: 'John Doe',
          username: 'johndoe',
          role: UserRole.Admin,
          banned: false,
          createdAt: usuario.createdAt,
        },
      ]);
      expect(resultado[0]).not.toHaveProperty('email');
    });

    it('devuelve una lista vacia cuando no hay usuarios, sin lanzar', async () => {
      repo.find.mockResolvedValue([]);

      await expect(servicio.listar()).resolves.toEqual([]);
    });

    it('publica el estado de veto, que es lo que dice quien tiene acceso', async () => {
      repo.find.mockResolvedValue([{ ...usuario, banned: true }]);

      const resultado = await servicio.listar();

      expect(resultado[0]?.banned).toBe(true);
    });
  });
});

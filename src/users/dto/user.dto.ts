import { z } from 'zod';
import { UserRole } from '../enums/user-role.enum';

/**
 * Perfil del usuario autenticado. Es la respuesta de `GET /api/users/me`.
 *
 * El esquema declara lo que SALE, no lo que se quita. Devolver la fila completa
 * menos una lista de campos sensibles funciona hasta que se agrega una columna:
 * esa columna sale por la API sola, y ninguna prueba lo nota.
 */
export const perfilSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  username: z.string().nullable(),
  role: z.enum(UserRole),
  emailVerified: z.boolean(),
  createdAt: z.date(),
});
export type PerfilDto = z.infer<typeof perfilSchema>;

/**
 * Usuario en un listado de administracion. No lleva correo: un listado es para
 * saber quien tiene acceso, no para recolectar datos de contacto.
 */
export const usuarioEnListaSchema = z.object({
  id: z.string(),
  name: z.string(),
  username: z.string().nullable(),
  role: z.enum(UserRole),
  banned: z.boolean(),
  createdAt: z.date(),
});
export type UsuarioEnListaDto = z.infer<typeof usuarioEnListaSchema>;

/**
 * Alta de un usuario desde la aplicacion.
 *
 * `password` va en el cuerpo y NUNCA sale en ninguna respuesta ni en ningun log:
 * es la unica vez que viaja. El minimo de 8 coincide con `minPasswordLength` de
 * auth.config.ts a proposito — si los dos numeros se separan, el front acepta lo
 * que better-auth rechaza y el mensaje de error no dice cual es el minimo real.
 */
export const crearUsuarioSchema = z.object({
  name: z.string().trim().min(1, 'El nombre no puede ir vacio').max(120),
  email: z.email('Escribe un correo valido'),
  password: z.string().min(8, 'La contraseña necesita al menos 8 caracteres').max(128),
  /**
   * El rol se declara al crear. `z.enum(UserRole)` y no `z.string()`: el CHECK
   * ck_auth_user_role de la base solo acepta 'admin' o 'client', y cualquier
   * otro valor produce un 23514 que se lee como un error del motor.
   */
  role: z.enum(UserRole),
  /**
   * Nombre corto de presentacion. Opcional porque es UNICO en la base: dos altas
   * con el mismo username chocan, y un alta que falla por un campo de
   * presentacion es peor que un usuario sin el.
   */
  username: z.string().trim().min(1).max(60).nullable().optional(),
});
export type CrearUsuarioDto = z.infer<typeof crearUsuarioSchema>;

/**
 * Motivo del veto. Es opcional, pero se pide: un usuario vetado sin motivo
 * obliga a preguntar por que, y para entonces nadie se acuerda.
 */
export const vetarUsuarioSchema = z.object({
  banReason: z.string().trim().min(1).max(200).optional(),
});
export type VetarUsuarioDto = z.infer<typeof vetarUsuarioSchema>;

export const cambiarRolSchema = z.object({
  role: z.enum(UserRole),
});
export type CambiarRolDto = z.infer<typeof cambiarRolSchema>;

/**
 * Lo que devuelve un alta o un cambio de estado. Enumera lo que SALE: la
 * credencial recien creada no aparece aqui, y no puede aparecer por accidente
 * porque el esquema no la tiene.
 */
export const usuarioAdministradoSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  username: z.string().nullable(),
  role: z.enum(UserRole),
  banned: z.boolean(),
  banReason: z.string().nullable(),
});
export type UsuarioAdministradoDto = z.infer<typeof usuarioAdministradoSchema>;

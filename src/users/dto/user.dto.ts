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

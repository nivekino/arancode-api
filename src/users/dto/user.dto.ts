import { z } from 'zod';
import { UserRole } from '../enums/user-role.enum';

/**
 * Perfil del usuario autenticado. Es la respuesta de `GET /api/users/me`, que
 * porta `AuthController::me` del origen.
 *
 * El origen devolvia la fila completa de la tabla con un `unset($user['password'])`
 * a mano — y lo hacia en DOS lugares (el controlador y la funcion global
 * `user()` del helper). Una columna nueva con dato sensible habria salido por la
 * API en cuanto se agregara, porque el filtro era una lista de lo que se quita,
 * no de lo que se publica. Aqui el esquema declara lo que SALE.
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

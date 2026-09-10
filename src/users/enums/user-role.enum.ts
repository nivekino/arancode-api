/**
 * Rol del usuario. Porta la tabla `roles` del origen, que tenia exactamente dos
 * filas estaticas (Admin=1, Client=2) detras de una llave foranea: un JOIN por
 * consulta para leer una de dos cadenas.
 *
 * Los valores coinciden con el CHECK `ck_auth_user_role` de sql/001-esquema.sql.
 * Agregar un rol aqui sin agregarlo al CHECK produce un 23514 al guardar.
 */
export enum UserRole {
  Admin = 'admin',
  Client = 'client',
}

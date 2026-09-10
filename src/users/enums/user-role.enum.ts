/**
 * Rol del usuario. Son dos valores estaticos en una columna, y no una tabla
 * `roles` detras de una llave foranea: eso ultimo cuesta un JOIN por consulta
 * para leer una de dos cadenas.
 *
 * Los valores coinciden con el CHECK `ck_auth_user_role` de sql/001-esquema.sql.
 * Agregar un rol aqui sin agregarlo al CHECK produce un 23514 al guardar.
 */
export enum UserRole {
  Admin = 'admin',
  Client = 'client',
}

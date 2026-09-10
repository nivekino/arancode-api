/**
 * Sobre que columna se busco. Es una cadena y no un `int` (1/2/3) a proposito:
 * con un entero, el significado vive en el codigo del front y al leer la tabla no
 * hay forma de saber que era un 2.
 *
 * Los valores son las cadenas del tipo `search_scope` de PostgreSQL.
 */
export enum SearchScope {
  Code = 'code',
  Synonyms = 'synonyms',
  Description = 'description',
}

/**
 * Sobre que columna se busco. Porta `searches.type` del origen, que era un `int`
 * (1/2/3) cuyo significado vivia unicamente en el JavaScript del front
 * (`with_code` / `with_synonyms` / `with_description`): al leer la tabla no habia
 * forma de saber que era un 2.
 *
 * Los valores son las cadenas del tipo `search_scope` de PostgreSQL.
 */
export enum SearchScope {
  Code = 'code',
  Synonyms = 'synonyms',
  Description = 'description',
}

-- =============================================================================
-- arancode - Indices de busqueda por similitud
-- =============================================================================
-- Van en un archivo aparte de 001-esquema.sql por una razon operativa: construir
-- un indice GIN de trigramas sobre 11,340 descripciones tarda, y al CARGAR los
-- datos conviene que los indices NO existan todavia (cada INSERT los actualiza
-- uno por uno).
--
-- Orden recomendado en una base nueva:
--   1. sql/001-esquema.sql            tablas, llaves y restricciones
--   2. sql/salida/003-datos.sql       datos (los genera pnpm run db:convertir)
--   3. sql/002-indices-busqueda.sql   estos indices
--
-- Es idempotente: correrlo antes de los datos tambien funciona, solo mas lento.
-- =============================================================================

-- La busqueda del arancel es por SUBCADENA, no por prefijo ni por palabra
-- completa: el usuario escribe "cafe molido" y espera encontrar "Cafe molido sin
-- descafeinar". Un indice B-tree no sirve para ILIKE con comodin al inicio (solo
-- cubre prefijos), y la busqueda de texto completo de PostgreSQL tampoco:
-- tokeniza por palabra y no encuentra fragmentos. Los trigramas de pg_trgm si.
--
-- Todos los indices se construyen sobre arancode_normalizar(...) — la misma
-- funcion que la consulta debe aplicar al termino buscado. Si la consulta compara
-- contra la columna cruda, el indice NO se usa, y nadie lo nota: la respuesta
-- sigue siendo correcta, solo pasa a costar un recorrido completo de la tabla.

-- Descripcion del arancel, sin acentos y en minusculas.
CREATE INDEX IF NOT EXISTS idx_tariffs_desc_trgm
  ON tariffs USING gin (arancode_normalizar(description) gin_trgm_ops);

-- Sinonimos: es la columna con la que se busca de verdad.
CREATE INDEX IF NOT EXISTS idx_synonyms_desc_trgm
  ON synonyms USING gin (arancode_normalizar(description) gin_trgm_ops);

-- Codigo: permite buscar "0901" y encontrar 0901.21.00 sin anclar al inicio.
-- El code no lleva acentos, pero se normaliza igual para que la consulta use una
-- sola forma de comparacion en las tres columnas.
CREATE INDEX IF NOT EXISTS idx_tariffs_code_trgm
  ON tariffs USING gin (arancode_normalizar(code) gin_trgm_ops);

-- Estadisticas frescas: sin esto el planeador puede seguir prefiriendo el
-- recorrido completo justo despues de una carga masiva.
ANALYZE tariffs;
ANALYZE synonyms;

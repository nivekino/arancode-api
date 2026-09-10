# Análisis del origen — AranCode (CodeIgniter 4 + MySQL)

Inventario funcional del proyecto que se migra, y **los defectos que se encontraron al leerlo**. No es
una crítica del código anterior: es la lista de cosas que la migración tuvo que decidir, y la razón por
la que el destino no es una traducción línea por línea.

Cada hallazgo cita el archivo del origen y, cuando se pudo, **la evidencia en los datos del volcado**
(`raulzpxr_arancode.sql`, 11,306 aranceles). Los que no se pudieron medir se marcan como leídos del
código.

---

## 1. Qué era AranCode

Una aplicación de consulta y administración del **arancel aduanero**: un árbol de cinco niveles
(capítulo → partida → subpartida → arancel) con **sinónimos** — los términos comerciales con los que la
gente busca de verdad ("Café molido sin descafeinar" → `0901.21.00`).

| | |
|---|---|
| **Framework** | CodeIgniter 4 (PHP 8.1) |
| **Base** | MySQL / MyISAM, `utf8mb4` |
| **Autenticación** | JWT propio (`firebase/php-jwt`) + tabla `auth_tokens` |
| **Front** | Vistas PHP + jQuery + DevExtreme (TreeList, popups) + Tailwind 4 |
| **Excel** | `phpoffice/phpspreadsheet` |

### Inventario funcional

| Función | Origen | Estado en la migración |
|---|---|---|
| Login por `username` | `AuthController::login` | Migrado a better-auth, **por correo** (ver §4.1) |
| Cierre de sesión | `AuthController::logout` | `POST /api/auth/sign-out` (better-auth) |
| Perfil | `AuthController::me` | `GET /api/users/me` |
| Registro | `AuthController::register` | **Sin ruta en el origen**; ahora vía plugin `admin` |
| Listado de aranceles | `TariffsController::list` | `GET /api/tariffs`, **paginado** (ver §3.1) |
| Alta de arancel | `TariffsController::add` | `POST /api/tariffs` |
| Edición + sinónimos | `TariffsController::update` | `PUT /api/tariffs/:id`, **transaccional** (§3.4) |
| Borrado de arancel | *(no existía)* | `DELETE /api/tariffs/:id` (ver §2.1) |
| Alta de sinónimo | `TariffsController::add_synonym` | `POST /api/tariffs/:id/synonyms` |
| Importar aranceles | `TariffsController::import` | `POST /api/tariffs/import` (§2.3, §2.4) |
| Importar sinónimos | `TariffsController::import_synonyms` | `POST /api/tariffs/import/synonyms` (§2.2) |
| Bitácora de búsquedas | `SearchesController::search` | Efecto de la búsqueda real (§3.2) |
| Consultar la bitácora | *(no existía)* | `GET /api/searches/{missing,top,daily}` |
| Búsqueda | **en el navegador** | En PostgreSQL, con índices (§3.2) |

---

## 2. Defectos con consecuencia funcional

### 2.1 El botón de eliminar llamaba a una ruta que no existía

`app/Views/tariffs/index.js` declara `store.remove: (key) => query('tariffs/' + key, 'DELETE')`, y
`app/Config/Routes.php` **no declara ninguna ruta DELETE**. El botón de eliminar del árbol respondía un
404 de CodeIgniter.

*Leído en el código.* En el destino el endpoint existe, y su respuesta dice cuántos sinónimos cayeron y
cuántos aranceles hijos quedaron sin padre — porque borrar un capítulo deja cientos de aranceles
sueltos.

### 2.2 «Importar sinónimos» no insertaba sinónimos

`TariffsController::import_synonyms` construye filas con `'level' => 5` y la descripción del renglón, y
las inserta con `$TariffsModel->insertBatch($founds)` — es decir, **en la tabla `tariffs`**, no en
`synonyms`.

**Evidencia en los datos:** el volcado tiene **7,918 aranceles de nivel 5 con código de 11 dígitos** y
**158 relaciones padre-hijo de nivel 5 a nivel 5**. Un arancel no puede ser padre de otro de su mismo
nivel: esas 158 filas son textos de sinónimo guardados como aranceles.

Consecuencia práctica: parte del catálogo actual son sinónimos disfrazados de arancel. **La migración
los conserva tal cual** (son filas reales del origen) y su limpieza queda como trabajo pendiente,
registrado en `feature_list.json`.

### 2.3 `import` reasignaba la variable que estaba recorriendo

```php
foreach ($data as $row) {
    ...
    $data = [ 'code' => $code, ... ];   // <-- sobreescribe la colección completa
```

PHP copia el arreglo al entrar al `foreach`, así que el bucle **terminaba bien**; pero la respuesta
devolvía en `data` la última fila armada en vez del resumen de la importación. Quien subía un archivo
de 8,000 renglones recibía un objeto con un solo arancel y ninguna cuenta de lo importado.

### 2.4 La importación exigía encabezados en inglés, y fallaba en silencio

`array_map('strtolower', array_shift($rows))` y después `$row['code']`, `$row['description']`,
`$row['dai']`. Un archivo con **«Código»** y **«Descripción»** —como lo produce quien captura— daba
`null` en cada celda: los renglones se saltaban por `if (!$code) continue;` y la importación terminaba
con un 200 y cero filas insertadas.

### 2.5 `get_parent_id_by_code` no podía encontrar el padre de un arancel de nivel 5

Dos problemas en `app/Helpers/utils_helper.php`:

1. `preg_match('/^\d{9,10,11}$/', ...)` — ese cuantificador **no es válido** en PCRE. La rama del nivel
   5 nunca se cumplía.
2. Los códigos candidatos se armaban **sin puntos** (`'0101'` para el nivel 2), y lo almacenado es
   `'01.01'`: la comparación no casaba nunca.

El nivel 5 es **el 70% de la tabla** (7,936 de 11,306). Un alta manual de un arancel de nivel 5 quedaba
sin padre y desaparecía del árbol.

Además, esa función era una **segunda implementación** del mismo cálculo que ya hacían `identifyLevel` +
`getParentCodes` en el mismo archivo, y no coincidía con ellas: su tabla de niveles usaba
`/^\d{2,4}$/` para el nivel 2, que se solapa con el `/^\d{1,2}$/` del nivel 1.

En el destino el cálculo vive **solo** en `src/tariffs/tariff-code.ts`.

### 2.6 La adopción de descendientes podía cruzar capítulos

`TariffsController::add` buscaba hijos con `where('code LIKE', $prefix . '%')` sobre el código **con
puntos**, y en el nivel 1 el prefijo era el código desnudo (`'34'`). Ese patrón casa con `'34.01'`, pero
también con `'3401.10.00'` — que pertenece a otro capítulo. Dar de alta un capítulo podía adoptar
aranceles ajenos.

En el destino la comparación es sobre los **dígitos** (`replace(code, '.', '')`), que no tiene esa
ambigüedad.

### 2.7 `level` se aceptaba del cliente

`TariffsController::update` hacía `'level' => $this->request->getRawInputVar('level') ?: $tariff['level'] ?: $level`.
Se podía guardar un código de 11 dígitos declarado como nivel 1, y el árbol quedaba inconsistente sin
que nada fallara. En el destino el nivel **se deduce del código** y no se acepta del cliente.

### 2.8 El sinónimo existente se distinguía del nuevo por un campo de auditoría

`if (isset($synonym['created_at']) && !empty($synonym['created_at']))` decidía entre `update` e
`insert`. Si el front mandaba `created_at` en un alta, el backend intentaba actualizar un sinónimo con
`id_synonym` indefinido. En el destino la señal es el `id`.

---

## 3. Problemas de diseño

### 3.1 El listado ignoraba su propia paginación

`TariffsController::list` lee `take` y `skip`… y llama a `getTariffsWithSynonyms()` **sin pasarlos**.
Cada carga de la pantalla devolvía los 11,306 aranceles con sus sinónimos: unos **3 MB de JSON** para
pintar 99 capítulos.

### 3.2 La búsqueda ocurría en el navegador

`SearchesController::search` **solo guardaba el término** en la bitácora. La búsqueda de verdad la hacía
`app/Views/tariffs/index.js` con `Array.filter` sobre los 11,306 aranceles ya descargados, normalizando
acentos en JavaScript y con una función de singularización del español (`toSingularSpanish`) escrita a
mano.

Consecuencias: el catálogo completo viajaba al cliente en cada sesión; la búsqueda no funcionaba sin
haber cargado todo; y la bitácora no registraba **cuántos resultados** dio cada búsqueda — que es
justo el dato que dice qué sinónimo falta capturar.

### 3.3 Dos variantes del problema N+1, en el mismo archivo

`TariffsModel` tenía las dos:

- `getAllTariffs()` — una consulta de sinónimos **por arancel** (11,306 consultas).
- `getTariffsWithSynonyms()` — un `LEFT JOIN` que multiplica cada arancel por su número de sinónimos y
  después los reagrupa en PHP.

### 3.4 Sin transacciones

`TariffsController::update` hacía cuatro operaciones sueltas: el `UPDATE` del arancel, un `DELETE` de
los sinónimos ausentes, y un `UPDATE` o `INSERT` por cada sinónimo. Un fallo a la mitad dejaba el
arancel actualizado y sus sinónimos a medias, sin forma de saber dónde se cortó.

### 3.5 El motor MyISAM no aplica las llaves foráneas

El volcado declara `ADD KEY tariffs_parent_id_foreign (parent_id)` — un **índice**, no una restricción.
MyISAM acepta la sintaxis de llave foránea y no la aplica. La integridad del árbol dependía por completo
del código de la aplicación.

*Medido:* con el esquema nuevo (que sí las aplica) **no apareció ningún huérfano**: las 11,207
relaciones apuntan a filas existentes. La integridad estaba bien; simplemente nada la garantizaba.

---

## 4. Seguridad

### 4.1 No había autorización, solo autenticación

`Routes.php` protege el grupo `api` con el filtro `jwt`, que comprueba **que la sesión exista**. El
`role` viajaba en el token (`'role' => (int)$user['role_id']`) y **en ningún punto del código se
consultaba**.

Es decir: cualquier usuario autenticado —incluidos los de rol `Client`— podía dar de alta aranceles,
editarlos y **subir un Excel que reescribe la tabla**.

En el destino, todo endpoint de escritura declara `@Roles(UserRole.Admin)`, y hay pruebas que leen el
metadato real para detectar un endpoint al que se le olvide.

### 4.2 El `whodidit` estaba fijo en 1

Todas las escrituras usaban `'id_whodidit' => 1` / `'whodidit_id' => 1` con el comentario *"Puedes
ajustar estos valores según tu lógica de negocio"*. La columna de autoría existía y no registraba
autoría: los 11,306 aranceles del volcado están atribuidos al usuario 1.

### 4.3 El filtro emitía un token nuevo en cada petición

`JwtAuthFilter` decodificaba, validaba nueve condiciones, escribía `last_seen` (un `UPDATE` **por
petición**) y **emitía un token nuevo** que devolvía en la cabecera `X-New-Token` para que el front lo
reemplazara. Si el front no leía esa cabecera en alguna petición, el token se quedaba atrás y la sesión
moría antes de tiempo.

better-auth hace lo mismo con una cookie que el navegador renueva sin que el front participe.

### 4.4 La contraseña se quitaba a mano, en dos lugares

`unset($user['password'])` en `AuthController::me` **y** en la función global `user()` del helper. Era
una lista de lo que **se quita**, no de lo que se publica: una columna nueva con dato sensible habría
salido por la API en cuanto se agregara. En el destino el DTO enumera lo que **sale**.

### 4.5 `JsViewController` servía archivos del código fuente por HTTP

`GET /js/{modulo}/{archivo}.js` leía `APPPATH . "Views/{$modulo}/{$archivo}"` y devolvía su contenido.
Comprobaba `..` y la extensión `.js`, así que el agujero estaba contenido — pero era un lector de
archivos del servidor expuesto sin autenticación. No tiene equivalente en el destino: el front es una
aplicación aparte con su propio empaquetado.

---

## 5. Estado de los datos del volcado

Medido con `pnpm run db:convertir` sobre `raulzpxr_arancode.sql`:

| Tabla del origen | Filas | Migradas | Nota |
|---|---|---|---|
| `tariffs` | 11,306 | **11,306** | 1 con el código en blanco (§5.1) |
| `synonyms` | 3,054 | **2,839** | 215 duplicados exactos descartados (§5.2) |
| `users` | 8 | **8** | 1 inactivo → `banned` |
| `searches` | 354 | **354** | `results` entra en 0: el dato no existía |
| `auth_tokens` | 493 | — | Sesiones vivas sin equivalente |
| `migrations` | 8 | — | Bitácora del migrador de CodeIgniter |
| `roles` | 2 | — | Normalizado a `auth_user.role` |
| `status_catalog` | 2 | — | Normalizado a columnas booleanas |

### 5.1 Un arancel con el código en blanco

El arancel `8685` tiene `code = ''`, con descripción, padre, DAI, nivel y **4 sinónimos** intactos.
Fue editado el `2025-11-13 14:34:45`. Sus hermanos son `7307.21.00.000` y `7307.23.00.000`.

La migración **no lo descarta y no adivina el código**: entra con el marcador `SIN-CODIGO-8685`.
Descartarlo perdería también sus 4 sinónimos, y deducir el código de los hermanos sería inventar un dato
de negocio que nadie confirmó. Con el marcador la fila entra y el hueco se ve en la aplicación.

### 5.2 215 sinónimos duplicados

El origen no tenía restricción de unicidad sobre `(tariff_id, description)`. El esquema nuevo sí, y la
migración descarta los duplicados **exactos** reportando cada uno con su id. El caso más repetido tenía
6 copias del mismo término en el mismo arancel.

### 5.3 El árbol tiene huecos, y es correcto

De las 11,207 relaciones padre-hijo, **11,048 se deducen exactamente** del código del hijo. Los saltos
de nivel no son errores:

| Salto | Casos |
|---|---|
| nivel 1 → 2 | 1,022 |
| nivel 1 → 5 | 209 |
| nivel 2 → 3 | 1,949 |
| nivel 2 → 5 | 4,745 |
| nivel 3 → 5 | 2,733 |
| nivel 5 → 5 | **158** (§2.2) |

Hay aranceles de nivel 5 cuyo nivel 4 no está capturado: cuelgan del ancestro más cercano que exista.
Por eso `codigosAncestros` devuelve los candidatos **del más cercano al más lejano** y quien busca padre
se queda con el primero que encuentra.

### 5.4 Las fechas del origen no tienen zona

MyISAM con `datetime`: hora local sin zona. La migración las etiqueta **explícitamente como UTC** en vez
de dejar que PostgreSQL aplique el `TimeZone` de la sesión — sin la etiqueta, la misma carga produce
fechas distintas según la máquina que la corre. Si se confirma que el origen guardaba
`America/Mexico_City`, se cambia en `mysql-a-postgres.mjs` y se recarga: las fechas se desplazan 6
horas.

---

## 6. Lo que se conservó a propósito

No todo lo del origen se cambió. Estas decisiones se mantuvieron:

- **`code` guardado ya formateado con puntos.** Es la llave de negocio y así se lee en los documentos.
- **Los rangos de longitud de dos valores por nivel** (5 o 6 dígitos para subpartida, etc.). Parecen un
  descuido y no lo son: hay 1,038 subpartidas de 5 dígitos y 274 aranceles de 7 en los datos reales.
- **`level` como columna**, aunque sea derivable de la longitud del código: indexarla permite listar un
  nivel completo sin recorrer los 11,306 registros calculando longitudes.
- **El registro cerrado.** El origen tenía `register()` sin ruta que lo expusiera; las cuentas se creaban
  a mano. Se conserva esa postura (`disableSignUp: true`).
- **La limpieza de descripciones** (`strip_tags` + colapsar espacios): los archivos vienen de copiar y
  pegar de un navegador y traen etiquetas dentro de la celda.

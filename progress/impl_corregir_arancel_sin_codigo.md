# Feature #3 — `corregir_arancel_sin_codigo`

**Estado:** `blocked`, pero **el bloqueo cambió de naturaleza el 2026-09-17.**

- **Antes:** faltaba que el negocio confirmara el código arancelario. Era un bloqueo de decisión.
- **Ahora:** el código está identificado contra la nomenclatura del Sistema Armonizado (§1). Lo que
  falta es **ejecutar la captura contra la base real**, y en esta máquina no hay base.

Esta feature **no es trabajo de código**. Su entregable es que una fila de `tariffs` quede corregida.
Por eso no hay batería de Nivel A que escribir: no hay comportamiento nuevo que probar, sólo un dato
que capturar y verificar. Lo que sí hay es un procedimiento reversible y verificado paso a paso, que
es lo que este documento entrega.

---

## 1. El código: `7307.22.00.000`

**No es una deducción. Es la nomenclatura del Sistema Armonizado, que es un estándar publicado.**

La subpartida **7307.22** se titula literalmente *"Codos, curvas y manguitos, roscados"* — palabra por
palabra la descripción que la fila ya tiene guardada (`'- - Codos, curvas y manguitos, roscados'`).
Sus dos hermanos confirman que estamos en el bloque de subpartidas de acero inoxidable 7307.21–7307.29
de la partida 73.07 (accesorios de tubería de fundición, hierro o acero):

| Código | Título en el Sistema Armonizado | En la base |
|---|---|---|
| 7307.21 | Bridas | `7307.21.00.000` ✔ |
| **7307.22** | **Codos, curvas y manguitos, roscados** | **la fila que se corrige** |
| 7307.23 | Accesorios para soldar a tope | `7307.23.00.000` ✔ |
| 7307.29 | Los demás | — |

Los tramos finales `.00.000` se copian del patrón que los hermanos ya tienen en esta base.

> ⚠️ **Ratificación pendiente.** El código sale de un estándar internacional, no de una suposición,
> pero sigue siendo un dato de negocio del catálogo. **Kevin lo ratifica antes de ejecutar.** Si el
> catálogo de esta institución usara una apertura nacional distinta para esa subpartida, el valor
> cambia y el procedimiento de la §3 no.

**Fuentes consultadas:** las notas explicativas de la partida 73.07 del Sistema Armonizado y los
listados de clasificación de 7307.21 / 7307.22 / 7307.23. Ver la §6.

## 2. El nivel y el padre

- **Nivel 5.** `7307.22.00.000` son **11 dígitos**, y según `src/tariffs/tariff-code.ts` —única fuente
  de verdad de las reglas del código— el rango de 9 a 11 dígitos es `TariffLevel.ArancelNacional`. Es
  el mismo nivel que la fila ya tiene, pero se escribe explícito para no depender de que el valor
  actual sea correcto.
- **El padre NO se calcula por truncación a ciegas**, porque el árbol tiene huecos. Se toma **el padre
  que ya tienen sus dos hermanos, y sólo si los dos coinciden**. Si no coinciden, el procedimiento se
  detiene: eso sería una señal de que la rama tiene un problema distinto, y no se resuelve a la
  fuerza.

## 3. El procedimiento

Está en **`sql/003-corregir-arancel-8685.sql`**.

Ese archivo **queda fuera de git a propósito**: `.gitignore` aplica negación por defecto a `/sql/*.sql`
porque esos archivos pueden traer datos reales. Verificado con
`git check-ignore -v sql/003-corregir-arancel-8685.sql`. El procedimiento que describe está aquí, que
sí se versiona.

Cuatro bloques:

1. **Verificación previa — sólo lectura, no modifica nada.** Confirma que existe exactamente una fila
   `SIN-CODIGO-8685`; que los dos hermanos comparten `parent_id`; que **`7307.22.00.000` no existe ya**
   (`uq_tariffs_code` es UNIQUE y el `UPDATE` fallaría con 23505); que los sinónimos son 4; y que no
   hay **otras** filas con el prefijo `SIN-CODIGO` — el criterio 3 exige que no quede ninguna, no sólo
   que se arregle ésta.
2. **Corrección — una sola transacción.** Respalda la fila en `respaldo_arancel_8685`, verifica que el
   respaldo guardó exactamente una fila, deriva el padre de los hermanos con un `RAISE EXCEPTION` si
   no coinciden, aplica el `UPDATE`, y **afirma los invariantes dentro de la transacción**: 4 sinónimos
   apuntando a la fila y cero filas con el prefijo. Si un invariante falla, el `ROLLBACK` es automático
   y la base queda como estaba.
3. **Verificación posterior — sólo lectura.** Los tres hermanos con el mismo padre y nivel, los 4
   sinónimos con su texto, y el conteo de `SIN-CODIGO` en cero.
4. **Camino de vuelta.** Restaura desde el respaldo. Los sinónimos no se tocan en ningún momento
   —cuelgan del `id`, que no cambia—, así que no hay nada que restaurar de ellos.

**Sobre los índices:** el cambio toca **una** fila. Los índices GIN de trigramas
(`sql/002-indices-busqueda.sql`) se actualizan solos en el `UPDATE` y **no hace falta reconstruirlos**.

## 4. ENSAYADO contra una copia del catálogo real (2026-09-18)

Kevin señaló que el catálogo sí existe: `raulzpxr_arancode.sql`, el volcado MySQL del sistema
heredado. Se convirtieron **sólo** `tariffs` y `synonyms` a PostgreSQL, se cargaron en el contenedor
efímero de `compose.yaml` y **ahí se ejecutó el procedimiento completo**.

### Lo que confirmó el dato

| | Valor real |
|---|---|
| id | **8685** |
| code | `''` (vacío; el marcador `SIN-CODIGO-8685` lo pone la migración) |
| description | `- - Codos, curvas y manguitos, roscados` |
| parent_id | **793** → código `73.07`, nivel 2 |
| level | 5 · **dai 5.00** · 4 sinónimos |

Y lo que cierra el caso, que es evidencia del dato y no de la nomenclatura:

| id | código |
|---|---|
| 8684 | `7307.21.00.000` |
| **8685** | **← la fila sin código** |
| 8686 | `7307.23.00.000` |
| 8687 | `7307.29.00.000` |

**Los ids son consecutivos y `7307.22` no existe en ningún lugar del catálogo.** La fila ocupa
exactamente la posición del `.22`, con la descripción oficial del `.22`. Los tres hermanos comparten
además `dai = 5.00`.

### El procedimiento, ejecutado

Bloque 1 (lectura) → Bloque 2 (transacción con respaldo e invariantes) → Bloque 3 (verificación):
la fila quedó con `7307.22.00.000`, nivel 5, padre 793, **sus 4 sinónimos intactos** y **0 filas con
el prefijo `SIN-CODIGO`**. Después se probó el **Bloque 4**: la vuelta atrás desde
`respaldo_arancel_8685` devolvió `SIN-CODIGO-8685` con los 4 sinónimos, y se pudo reaplicar.

**Un ajuste respecto a lo previsto:** el padre **no cambia**. Los hermanos cuelgan de 793 y la fila ya
cuelga de 793, así que en la práctica sólo cambian `code` y `level`. La regla del script —tomar el
padre que comparten los hermanos— llega al mismo valor, pero conviene saberlo.

### Lo que sigue pendiente

**La corrida contra la base de PRODUCCIÓN.** El volcado es el MySQL heredado, no el PostgreSQL de
producción, y a esa base no hay acceso desde aquí. **Ninguna fila de producción ha sido tocada.** Lo
que cambia es el riesgo: el procedimiento ya se ejecutó completo, con su vuelta atrás, sobre el
catálogo real.

## 5. Qué falta, y en qué orden — **asignado a Kevin (kevinmm@kata-software.com)**

1. Ratificar `7307.22.00.000` (§1).
2. Levantar la base con el catálogo real, o conseguir acceso a una que lo tenga.
3. **Respaldo `pg_dump` verificado que restaura.** No basta con tomarlo.
4. Correr el **Bloque 1** y leer su salida. Si algo no cuadra, detenerse.
5. Correr el **Bloque 2** y luego el **Bloque 3**.
6. Ver el árbol correcto en la aplicación antes de retirar `respaldo_arancel_8685`.
7. Anotar el resultado aquí y pasar la feature a `in_review` para el `reviewer`.

**Criterios de `acceptance` y cómo se comprueba cada uno:**

| Criterio | Se comprueba con |
|---|---|
| El arancel queda con su código real, su nivel recalculado y su padre reasignado | Bloque 3.1 |
| Sus 4 sinónimos siguen apuntando a él | Bloque 3.2, contra el conteo del Bloque 1.4 |
| Ya no queda ninguna fila con el prefijo `SIN-CODIGO` | Bloque 3.3 |

## 6. Fuentes de la nomenclatura

- [Notas explicativas de la partida 73.07 — Sistema Armonizado](https://www.eaduana.com/sistema-armonizado/notas-explicativas/partidas/partida-7307)
- [HS Code 7307.22 — Threaded elbows, bends and sleeves](https://www.flexport.com/data/hs-code/730722-threaded-elbows-bends-and-sleeves/index.html)
- [HS Code 7307.23 — Butt welding fittings](https://www.flexport.com/data/hs-code/730723-butt-welding-fittings/)
- [Capítulo 73 — NALADISA (ALADI)](http://www2.aladi.org/naladisa02/73.pdf)

# CLAUDE.md — arancode-api

Guía de operación para Claude Code en este repositorio. Idioma de trabajo: **español de negocios
(México)**. Los datos de usuarios (credenciales, identidad, contacto) son **sensibles**: nunca expongas
hashes, secretos ni cadenas de conexión en logs, respuestas de API, documentación **ni archivos de
prueba** — un hash pegado en un spec queda en el historial de git. Todo el trabajo es local; no envíes
datos a servicios externos.

**Qué es:** la API de consulta y administración del **arancel aduanero** — un árbol de cinco niveles
(capítulo → partida → subpartida → arancel) con **sinónimos**, que son los términos comerciales con los
que la gente busca de verdad ("Café molido sin descafeinar" → `0901.21.00`). Migración de **AranCode**
(CodeIgniter 4 + MySQL/MyISAM).

**Stack vigente (2026-09-10):** Node **24 LTS** (`.nvmrc`), TypeScript **6.0.x**, NestJS **12.0.1**,
TypeORM **1.x** + PostgreSQL 17, **better-auth 1.7.4** (con su plugin `admin`), **zod 4** para todos los
contratos, `exceljs` para la importación, Winston, Jest 30 + ts-jest, ESLint 10 + typescript-eslint 8
(`strictTypeChecked`), Prettier 3 (`printWidth` 100, LF). Las versiones exactas viven en `package.json`;
los **techos del toolchain** (por qué TypeScript 6 y no 7, por qué los `overrides`, por qué no
`nestjs-zod` ni `nest-winston`) en `docs/verifications.md` §6.

NestJS 12 publica todos los `@nestjs/*` como ESM puro, y `better-auth` también lo es. El repositorio
sigue siendo **CommonJS** a propósito y los consume con el `require(esm)` nativo de Node: pasar a
`"type": "module"` rompería `emitDecoratorMetadata`, que es la base de la DI de NestJS y de TypeORM.
Jest arranca con `--experimental-vm-modules` por lo mismo.

## Patrón de trabajo: Leader → Planner → Implementer (TDD) → Reviewer

Este repo usa harness engineering: **estado persistente en disco + verificación ejecutable**, operado
por roles con autoridad separada. Tu rol depende del tamaño del cambio:

- **Feature sustancial (toca `src/`, `test/` o `sql/`):** actúa como **leader/orquestador**. Delega vía
  el Agent tool siguiendo el ciclo de abajo. Atajos: `/feature` (ciclo completo), `/design` (sólo diseño).
- **Cambio pequeño** (config, documentación, `docs/`, `progress/`, ajustes de una línea): edítalo
  **directo, sin delegar**.

### El ciclo

```
pending ─→ [planner si needs_design] ─→ (implementer fase RED) ─→ red
                                                                   │
                                              ⏸ PUERTA HUMANA: se aprueba la batería
                                                                   │
   done ←── [reviewer] ←── in_review ←── green ←── (implementer fase GREEN)
```

1. **`planner`** (Opus) — sólo si `needs_design: true`. Diseña el contrato, identifica el precedente de
   la casa a espejar, lista los acoplamientos y **propone la batería de tests** con su `red_modo`. No
   implementa.
2. **`implementer` fase RED** (Sonnet) — escribe **sólo los tests**, fija el `red_modo` (`nuevo`: la
   batería falla en disco; `caracterizacion`: el código ya existe y el rojo se demuestra por
   **mutación**), pega la evidencia en rojo en `progress/impl_<name>.md`, escribe el `tdd_contract` y
   deja el gate en `[OK]`. No toca código de producción.
3. **⏸ Puerta humana** — el usuario aprueba la batería. Es el único punto donde el ciclo se detiene solo.
4. **`implementer` fase GREEN** — código mínimo que pone la batería en verde, refactor con los tests en
   verde, gate en `[OK]` y **declaración del Nivel B**.
5. **`reviewer`** — veredicto contra `CHECKPOINTS.MD`. Sólo con **APROBADO** se marca `done`.

## Las tres reglas que sostienen el harness

1. **El estado vive en archivos, no en el contexto del modelo.** `feature_list.json` (backlog, reglas,
   baseline, piso de cobertura), `progress/current.md` (sesión activa), `progress/history.md`
   (cerrado). Una sesión nueva reconstruye dónde iba leyendo disco.
2. **"Hecho" se demuestra, no se declara.** Gate de **dos niveles**: Nivel A automático
   (`pnpm run harness:verify`: estructura + typecheck + lint + build + jest + cobertura, ejecutable y
   determinista) + Nivel B manual (lo que el script no puede probar: comportamiento contra PostgreSQL
   real). **El Nivel B no se sustituye, se declara.**
3. **La prueba se escribe antes del código y se demuestra en rojo.** Un test escrito después de que el
   código ya pasa no demuestra nada: pudo nacer verde por accidente, o probar el comportamiento que el
   código tiene en vez del que debería tener. El CHECK 3d exige la *Evidencia RED* por escrito y
   **creíble**. Toda feature nace con `tdd: true` (CHECK 3e); la única exención es la migración base
   (feature #1), declarada en `rules.tdd_exentas_legacy` con su motivo.

**El gate entiende la fase RED.** Con una feature en `red` (modo `nuevo`) tolera fallos de typecheck,
lint y jest **sólo** en los archivos del `tdd_contract`, y exige que al menos uno falle. Fuera de eso,
cualquier rojo es error.

## Protocolo de arranque

1. Lee `AGENTS.MD` (mapa de navegación / qué leer y cuándo).
2. Corre `pnpm run harness:verify`. Si falla, **detente y reporta** antes de avanzar.
3. Compara las advertencias de deuda contra el baseline vigente de `docs/verifications.md` sección 4.
   ⚠️ **No lo cites de memoria.** Más advertencias que el baseline = algo nuevo se introdujo.
4. Revisa `progress/current.md` y `feature_list.json`. Si hay una feature activa, **retómala**.

## Reglas anti-desincronización (las tres que más caro cuestan)

1. **Anti-"teléfono descompuesto".** Los subagentes **escriben sus hallazgos en archivos**
   (`progress/design_<name>.md`, `impl_<name>.md`, `review_<name>.md`, `explore_<tema>.md`) y devuelven
   al leader **solo una línea con la referencia**, nunca el contenido completo por chat. Para
   exploración usa el agente `Explore`, 2-3 en paralelo con consultas enfocadas.
2. **Cada criterio vive en un solo archivo.** La tabla de disparadores de diseño y los **20
   acoplamientos ocultos** están **sólo** en `.claude/agents/planner.md`; el baseline de advertencias y
   el piso de cobertura **sólo** en `docs/verifications.md` §4 (reflejados en `feature_list.json →
   rules`); las reglas del código arancelario **sólo** en `src/tariffs/tariff-code.ts`. Los demás
   documentos **apuntan sin repetir**.
3. **No cites números de memoria.** Baseline, piso de cobertura, costo de bcrypt, conteo de aranceles,
   número de features: léelos de su fuente. Un baseline obsoleto detiene al leader y hace que el
   reviewer rechace **con el repo en estado correcto**.

## Convenciones (resumen ejecutable)

- **DI nativa** por módulos: `@Injectable()`, `@Module()`, `@InjectRepository()`. El origen instanciaba
  `new UsersModel()` dentro de cada método, así que no había forma de sustituirlo en una prueba.
- **Estructura por features:** `src/<feature>/` con `*.module.ts`, `*.controller.ts`, `*.service.ts`,
  `dto/`, y cuando aplique `entities/` y `enums/`. Lo transversal en `src/common/`.
- **Contratos en zod, un solo esquema por contrato.** De ahí salen la validación
  (`ZodValidationPipe`), el tipo (`z.infer`) y la documentación de Swagger (`esquemaSwagger`). **No hay
  `ValidationPipe` global:** cada endpoint declara su pipe, o **acepta cualquier cuerpo** sin fallar.
- **Respuesta estándar** `{ statusCode, message, resource, isError }` vía interceptor +
  `HttpExceptionFilter` globales. **No armes el envoltorio en el controller:** se envuelve dos veces. El
  filtro además traduce los códigos de PostgreSQL (23505/23503/23514) a 409/409/400 con mensaje de
  negocio.
- **Prefijo `/api`**, Swagger en `/api/docs`. **No declares `@ApiBearerAuth`:** la autenticación es por
  **cookie de sesión**, y ese decorador pondría un botón *Authorize* que no autoriza nada. Las rutas de
  `/api/auth/*` las sirve better-auth y **no aparecen** en Swagger: no pasan por el enrutador de NestJS.
- **La entidad nunca sale por la API:** se mapea a DTO **enumerando lo que sale**, no quitando lo que no
  debe salir. Así una columna sensible nueva no se publica sola.
- **`synchronize: false` siempre.** El esquema lo define `sql/001-esquema.sql`. Un cambio se aplica con
  `pnpm run db:cargar -- --solo-esquema`.
- **TypeORM 1.x:** `select` como objeto por columna; `update`/`delete` con criterio vacío **lanzan**.
- **Pruebas:** mocks tipados (`jest.Mocked<Pick<Servicio, 'metodo'>>`), sin `any`, sin `.only`, un
  `expect` sobre el resultado en cada `it()`, sin `expect` condicionales. Lo vigila el linter.
- **Imports de tipos:** no conviertas a `import type` clases que NestJS inyecta o valida en runtime
  (`emitDecoratorMetadata`). Ver la nota de `tsconfig.json`.
- **Idioma de los identificadores:** orientados al framework y al contrato público en **inglés**
  (rutas, llaves de DTO, nombres de columna, clases, métodos públicos); comentarios, mensajes de
  negocio, textos de `it()` y helpers privados en **español de negocios (México)**. No es una mezcla
  accidental: es la convención del repo.

> Los **acoplamientos ocultos** del proyecto (los veinte modos de falla silenciosa: las columnas
> camelCase que better-auth consulta sola, los dos pools contra la misma base, el hash bcrypt heredado,
> el orden del middleware, la normalización de búsqueda que vive en dos lados, `eslint --fix` borrando
> código necesario…) están en [`.claude/agents/planner.md`](.claude/agents/planner.md). **Léelos antes
> de implementar**, aunque la feature no haya pasado por diseño.

## Reglas de negocio críticas (no romper)

- **Los usuarios migrados tienen que poder entrar.** Sus hashes son bcrypt de PHP (prefijo `2y`) y
  better-auth usa **scrypt** por omisión: lo que lo sostiene es
  `emailAndPassword.password.{hash,verify}` en `auth.config.ts` más `normalizarPrefijoBcrypt`. Si se
  rompe, el síntoma es *"contraseña incorrecta"* — **no un error**.
- **bcrypt costo 10** (`BCRYPT_SALT_ROUNDS`), el de `PASSWORD_DEFAULT` de PHP 8. Un solo lugar.
- **El nivel y el formato del código se DEDUCEN del código**, nunca se aceptan del cliente.
- **El orden de los ancestros es del más cercano al más lejano.** El árbol tiene huecos.
- **`code` es la llave de negocio y es única en la base.**
- **Todo endpoint de escritura exige rol de administrador.** El origen no comprobaba el rol en ningún
  punto: cualquier usuario autenticado podía subir un Excel que reescribe la tabla.
- **`banned` es lo que impide entrar**, y lo hace cumplir better-auth. Es donde se migró el `status_id`.

## Verificación

- `pnpm run harness:verify` — Nivel A completo: estructura + toolsets + trazabilidad + evidencia RED +
  build + typecheck + lint + jest + cobertura.
- `pnpm run harness:estructura` — sólo estructura, rápido y sin `node_modules`. **No cierra una
  feature:** el Nivel A queda incompleto.
- `pnpm run test:e2e:docker` — **Nivel B** contra el PostgreSQL 17 desechable de `compose.yaml`.
  ⚠️ **Nunca lo apuntes a una base con los datos migrados.**
- **Node 24 LTS es el piso** (`engines` + `.npmrc` con `engine-strict`; lo verifica el CHECK 2 como
  error). Node 26 entra a LTS el 2026-10-28.
- Detalle de cada check, baseline vigente, piso de cobertura, **bitácora de pruebas negativas** y techos
  del toolchain: **`docs/verifications.md`**.
- Hooks (`.claude/settings.json`): `eslint --fix` del archivo editado en `PostToolUse`; si se edita un
  archivo de `.claude/agents/` o `feature_list.json`, corre el gate estructural y **bloquea**;
  `harness:verify` al cerrar sesión.

## Reglas no negociables

- Una sola feature activa (`red` / `green` / `in_review`) a la vez.
- No marcar `done` sin gate de dos niveles cumplido y aprobación del reviewer.
- No saltar la puerta humana de la batería de tests.
- Documenta el progreso en el momento, no al final. Deja el repo limpio.

## Contexto histórico

La **migración base** (feature #1) se cerró el **2026-09-10**: dominio completo portado, better-auth en
lugar del JWT propio y de la tabla `auth_tokens`, esquema normalizado a PostgreSQL con índices de
trigramas, y los 11,306 aranceles del volcado convertidos. En el paso se corrigieron los defectos del
origen documentados en `docs/00-analisis-origen.md` — entre ellos una ruta que el front llamaba y no
existía, una importación que escribía en la tabla equivocada, un regex inválido que impedía encontrar el
padre del 70% de la tabla, y la **ausencia total de autorización por rol**.

Es la única feature con `tdd: false`: su código y sus 202 pruebas nacieron en la misma pasada, así que
no hay evidencia RED y no puede producirse retroactivamente. Su trazabilidad **sí** es verificable y el
CHECK 3c la comprueba en disco. Toda feature posterior nace con `tdd: true`.

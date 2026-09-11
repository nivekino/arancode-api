# Diseño — feature #4 `alta_de_usuarios_desde_la_aplicacion`

**Disparadores:** `D2` (contrato público nuevo), `D3` (toca autenticación y autorización), `D6`
(maneja correos y credenciales de personas).

---

## El problema

Las rutas del plugin `admin` de better-auth **ya existen y ya funcionan**:
`/api/auth/admin/create-user`, `ban-user`, `unban-user`, `set-role`. Lo que no existe es forma de
usarlas desde la aplicación, y el motivo es concreto:

> Las sirve el handler de better-auth montado como **middleware de Express** en `main.ts`. No pasan
> por el enrutador de NestJS, así que **no aparecen en `/api/docs`**.

Un contrato que no está escrito en ningún lado es un contrato que cada consumidor adivina. Hoy las
cuentas se crean a mano en la base, que es peor: quien las crea tiene que saber que hay que escribir
`auth_user` **y** `auth_account`, con el hash en el formato correcto.

---

## Decisión: una fachada delgada, no una reimplementación

Tres opciones; gana la primera:

| Opción | Por qué |
|---|---|
| **Endpoints propios que delegan en `auth.api.*`** ✅ | Se documentan en Swagger, se validan con zod, y la escritura la sigue haciendo better-auth. Cuesta ~80 líneas. |
| Que el front llame directo a `/api/auth/admin/*` | El contrato sigue sin estar en `/api/docs`, y el front tendría que conocer las rutas internas del plugin. Además el manejo de errores (correo repetido) quedaría en el front, repetido por cada consumidor. |
| Escribir los usuarios con el repositorio | **Rompe el producto.** Ver abajo. |

### ⚠️ La regla que no se puede romper

Un usuario creado con `repository.save()` queda **sin fila en `auth_account`**, o sea sin credencial.
Se crea sin ningún error, aparece en el listado, y **no puede iniciar sesión nunca**. El fallo no se
ve al crearlo: se ve cuando la persona intenta entrar, y para entonces nadie relaciona una cosa con
la otra.

Lo mismo con `banned`. Escribir la columna a mano marca la fila, pero quien **lo hace cumplir** al
iniciar sesión es el plugin. Una bandera que nadie comprueba en el punto de entrada no protege nada.

Por eso cada operación de escritura delega, y hay una prueba que verifica que el repositorio **no** se
usa para eso.

---

## Contrato

| Método | Ruta | Qué hace |
|---|---|---|
| `POST` | `/api/users` | Alta con credencial y rol |
| `POST` | `/api/users/:id/ban` | Veta, con motivo opcional |
| `DELETE` | `/api/users/:id/ban` | Reactiva |
| `PATCH` | `/api/users/:id/role` | Cambia el rol |

Todos con `@Roles(UserRole.Admin)` sobre `SessionGuard` + `RolesGuard`, **en ese orden**: con el orden
invertido, `RolesGuard` corre sin usuario en el request y no hay rol que comprobar.

**Doble barrera, a propósito.** `RolesGuard` comprueba el rol, y better-auth lo vuelve a comprobar por
su cuenta al recibir las cabeceras reenviadas. No es redundancia inútil: si alguien quitara el
`@Roles` de un endpoint, la segunda barrera sigue ahí.

---

## Detalles que costaron una decisión

1. **`username` se escribe DESPUÉS del alta.** Es `input: false` en la configuración de better-auth
   (para que nadie reclame el username de otro al registrarse), así que la librería no lo acepta en el
   cuerpo de `createUser`. Escribirlo aparte con el repositorio es seguro: es una columna de
   presentación, no toca la credencial. Y es **opcional** porque es UNIQUE: un alta que falla por un
   campo de presentación es peor que un usuario sin él.

2. **El rol se valida dos veces.** El esquema de zod lo valida en el borde, y `exigirRolConocido` lo
   vuelve a comprobar en el servicio para las llamadas que no pasan por el pipe. El CHECK
   `ck_auth_user_role` de la base solo acepta `admin` o `client`: cualquier otro valor llega a
   PostgreSQL y vuelve como un **23514**, que se lee como un error del motor y no como "ese rol no
   existe".

3. **El tipo de `role` de better-auth miente, y hay que castear.** El plugin declara
   `'user' | 'admin'` — **su** juego de roles por omisión. Los de este dominio se configuran en
   `auth.config.ts` (`defaultRole: 'client'`, `adminRoles: ['admin']`) y la librería los acepta en
   ejecución: su esquema de cuerpo es `z.string()`. El cast está comentado en los dos sitios donde
   aparece. La autoridad sobre qué rol es válido es el CHECK de la base.

4. **El correo repetido se traduce a 409.** Sin eso responde 500 y quien da de alta no sabe que el
   problema es el correo. Se detecta por mensaje **y** por código: con solo el código, un cambio de
   versión de la librería lo convierte en 500; con solo el mensaje, una traducción lo haría. Los dos
   fallan por separado, no a la vez.

5. **La respuesta enumera lo que SALE.** `usuarioAdministradoSchema` no tiene `password`, y el mapeo
   va campo por campo en vez de copiar el objeto que devuelve la librería: copiarlo haría salir por la
   API cualquier columna que una versión futura agregue. Hay una prueba que lo fija.

---

## D6 — datos sensibles

La contraseña viaja **una sola vez**, en el cuerpo de `POST /api/users`, sobre la misma conexión que
el resto de la API. No sale en la respuesta (el esquema no la tiene), no se registra (el
`WinstonLoggerService` nunca serializa objetos arbitrarios), y no aparece en la URL.

Queda **pendiente y anotado**: hoy el administrador inventa la contraseña inicial y tiene que
comunicársela a la persona por fuera. El flujo correcto es que la persona la establezca ella misma con
un enlace de un solo uso, y eso es la feature #5 (`restablecimiento_de_contrasena`), que está bloqueada
por no haber servicio de correo.

---

## Qué NO entra

- **Borrar usuarios.** `auth.api.removeUser` existe, pero borrar a quien creó aranceles deja la
  auditoría (`created_by`) apuntando a nadie. El veto cubre el caso real —"esta persona ya no
  trabaja aquí"— sin perder el rastro de quién capturó qué.
- **Cambiar la contraseña de otro.** `setUserPassword` permitiría a un administrador fijar la clave de
  cualquiera y entrar como esa persona, sin dejar rastro distinto de un inicio de sesión normal. Con
  restablecimiento por correo (feature #5) nadie necesita esa capacidad.
- **Impersonación.** El plugin la trae; no la queremos sin una bitácora que la registre.

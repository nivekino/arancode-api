# Implementación — feature #4 `alta_de_usuarios_desde_la_aplicacion`

**Modo RED:** `nuevo`. Ni el servicio ni el controlador tenían nada de esto.

**Puerta humana:** aprobada por el usuario el 2026-09-11 ("te doy go a todas"), tras la batería en
rojo.

---

## Batería

Un solo archivo, `src/users/users.admin.spec.ts`, con tres bloques: alta, veto/rol, y los metadatos
del controlador (roles y Swagger).

---

## Evidencia RED

Salida literal de Jest **antes** de escribir la implementación:

```
FAIL src/users/users.admin.spec.ts
  ● UsersService - alta de usuarios › crea al usuario con better-auth y no escribiendo la tabla
    TypeError: servicio.crear is not a function
  ● UsersService - alta de usuarios › reenvia las cabeceras de la peticion para que better-auth vea la sesion
    TypeError: servicio.crear is not a function
  ● UsersService - alta de usuarios › guarda el username despues del alta, porque better-auth no lo acepta
    TypeError: servicio.crear is not a function
  ● UsersService - alta de usuarios › traduce el correo repetido a un 409 con mensaje de negocio
    TypeError: servicio.crear is not a function
  ● UsersService - alta de usuarios › rechaza un rol que la base no acepta, antes de llamar a better-auth
    TypeError: servicio.crear is not a function
  ● UsersService - alta de usuarios › devuelve solo los campos del esquema, sin credencial
    TypeError: servicio.crear is not a function
  ● UsersService - veto y rol › veta con better-auth, que es quien lo hace cumplir al iniciar sesion
    TypeError: servicio.vetar is not a function
  ● UsersService - veto y rol › reactivar quita el veto por la misma via
    TypeError: servicio.reactivar is not a function
  ● UsersService - veto y rol › cambia el rol con better-auth y rechaza uno que la base no acepta
    TypeError: servicio.cambiarRol is not a function
  ● UsersController - administracion de usuarios › el endpoint crear exige rol de administrador
  ● UsersController - administracion de usuarios › el endpoint vetar exige rol de administrador
  ● UsersController - administracion de usuarios › el endpoint reactivar exige rol de administrador
  ● UsersController - administracion de usuarios › el endpoint cambiarRol exige rol de administrador
  ● UsersController - administracion de usuarios › cada endpoint de administracion declara su operacion en Swagger

Test Suites: 1 failed, 1 total
Tests:       14 failed, 1 passed, 15 total
```

El rojo es del tipo correcto: los métodos **no existen** y los decoradores **no están puestos**.

---

## Qué se escribió

**`src/users/dto/user.dto.ts`** — `crearUsuarioSchema`, `vetarUsuarioSchema`, `cambiarRolSchema` y
`usuarioAdministradoSchema`. El mínimo de contraseña es 8 para coincidir con `minPasswordLength` de
`auth.config.ts`: si los dos números se separan, el front acepta lo que better-auth rechaza.

**`src/users/users.service.ts`** — `crear`, `vetar`, `reactivar`, `cambiarRol`. Todas delegan en
`auth.api.*` reenviando las cabeceras con `fromNodeHeaders`. Más `exigirRolConocido`,
`conErroresTraducidos` y `aUsuarioAdministrado`.

**`src/users/users.controller.ts`** — los cuatro endpoints con `@Roles(Admin)`, `ZodValidationPipe` y
su documentación de Swagger.

---

## Dos cosas que encontró el typecheck, no yo

1. **El tipo de `role` del plugin `admin` es `'user' | 'admin'`** — su juego por omisión, no el de
   este dominio. Nuestros roles (`client` / `admin`) se configuran en `auth.config.ts` y la librería
   los acepta en ejecución (su esquema de cuerpo es `z.string()`). Se castea en los dos sitios donde
   aparece, con el comentario que explica por qué y quién manda de verdad: el CHECK
   `ck_auth_user_role` de la base.

2. **`users.service.spec.ts` construía `new UsersService(repo)`** con un solo argumento. Se le pasa
   un objeto vacío como segunda dependencia, con el comentario de que esas pruebas solo ejercitan la
   lectura y ninguna debe tocar better-auth.

---

## Verificación (Nivel A)

```
tsc --noEmit                 0 errores
eslint . --max-warnings=0    limpio
jest                         217/217 en 18 suites
cobertura                    84.8 / 83.95 / 74.55 / 66.33  (piso 80/80/71/62)
```

El piso **no se mueve**: la holgura es de 4.8 puntos en líneas y §4 pide ≥ 5 para subirlo.

---

## Nivel B — DECLARADO, no ejecutado

Estas pruebas son unitarias con better-auth simulado. Lo que **no** demuestran, y hay que comprobar
contra PostgreSQL real:

- **B8 — el usuario creado puede iniciar sesión de verdad.** Es el criterio 1 completo, y es lo que
  los mocks no pueden probar: que `auth_account` quedó con su credencial en el formato correcto.
- **B9 — el vetado deja de poder entrar de inmediato**, incluso con una sesión ya abierta. Es el
  criterio 2, y depende de que el plugin lo haga cumplir, no de nuestra columna.
- **B10 — un usuario de rol `client` recibe 403** en los cuatro endpoints. El criterio 3 está probado
  a nivel de metadatos (el decorador está puesto); falta la cadena real de Express.

Los tres quedan pendientes en el mismo sentido que los B1–B7 ya declarados. `[OK]` de este documento
significa "el Nivel A pasó", no "probado".

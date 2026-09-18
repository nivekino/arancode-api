import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { BETTER_AUTH, type Auth } from './auth/auth.config';
import { WinstonLoggerService } from './common/logger/winston-logger.service';
import type { EnvironmentVariables } from './config/env.validation';

/** Tope del cuerpo JSON. Los archivos van por multipart y no pasan por aqui. */
const LIMITE_CUERPO = '1mb';

function configurarSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('arancode API')
    .setDescription(
      'Consulta y administracion del arancel: capitulos, partidas, subpartidas y aranceles con ' +
        'sus sinonimos.\n\n' +
        '**Autenticacion por cookie de sesion**, no por cabecera Bearer. Las rutas de sesion ' +
        '(`/api/auth/sign-in/email`, `/api/auth/sign-out`, `/api/auth/get-session`, y las del ' +
        'plugin admin) las sirve better-auth y NO aparecen en este documento: no pasan por el ' +
        'enrutador de NestJS, asi que Swagger no puede verlas. Para probar desde aqui, inicia ' +
        'sesion primero con una peticion a `/api/auth/sign-in/email` (por ejemplo con curl o ' +
        'desde el front) y el navegador mandara la cookie en las peticiones de esta pagina.\n\n' +
        '**Restablecimiento de contrasena**, por lo mismo, tampoco aparece aqui: ' +
        '`POST /api/auth/request-password-reset` con `{ email }` y ' +
        '`POST /api/auth/reset-password` con `{ token, newPassword }`. Sus respuestas NO llevan ' +
        'el envoltorio estandar de esta API, y la del primer paso es identica exista o no el ' +
        'correo (proteccion contra enumeracion de usuarios). El contrato completo esta en el ' +
        'README.',
    )
    .setVersion('1.0')
    .build();

  // No se declara `addBearerAuth`: el boton *Authorize* de Swagger pondria una
  // cabecera Authorization que esta API no lee, y quien lo usara veria 401 con
  // el token puesto — un sintoma que apunta al lugar equivocado.
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);
}

async function bootstrap() {
  // `bodyParser: false` es la decision de arranque mas importante de este
  // archivo. Explicacion completa abajo, en el orden del middleware.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });

  app.useLogger(app.get(WinstonLoggerService));

  const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
  const auth = app.get<Auth>(BETTER_AUTH);

  // =========================================================================
  // Orden del middleware. Cada paso depende del anterior.
  // =========================================================================

  // 1. CORS primero, y con `credentials: true`.
  //
  //    Nunca `origin: '*'`. Con cookies de sesion un comodin NO es la opcion
  //    permisiva: el navegador rechaza `credentials: 'include'` contra
  //    `Access-Control-Allow-Origin: *`, asi que un comodin aqui seria un login
  //    que no funciona. La lista viene de CORS_ORIGINS.
  //
  //    Va antes que el handler de autenticacion porque el preflight OPTIONS de
  //    `/api/auth/sign-in/email` tiene que recibir las cabeceras de CORS; si el
  //    handler lo atiende primero, el navegador cancela la peticion real.
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
    // `Content-Disposition` NO esta entre las cabeceras que CORS expone por
    // omision. Sin esta linea, un front que descargue la exportacion con
    // `fetch(..., { credentials: 'include' })` no puede leer el nombre del
    // archivo y guarda un blob con nombre aleatorio. Es aditivo: no cambia
    // ningun endpoint existente.
    exposedHeaders: ['Content-Disposition'],
  });

  // 2. Cabeceras de seguridad.
  //
  //    `crossOriginResourcePolicy` en false porque el front vive en otro origen
  //    en desarrollo; el valor por omision (`same-origin`) bloquea las
  //    respuestas en el navegador.
  app.use(helmet({ crossOriginResourcePolicy: false }));

  // 3. El handler de better-auth, ANTES de cualquier parser de cuerpo.
  //
  //    Aqui esta el modo de falla que justifica `bodyParser: false`: better-auth
  //    recibe una `Request` web construida a partir del stream de la peticion de
  //    Node. Si un parser ya consumio ese stream, el handler tiene que
  //    reconstruir el cuerpo a partir de `req.body` re-serializandolo. La version
  //    actual de `better-call` sabe hacerlo (lo comprueba con `canReadRawBody` y
  //    cae a `JSON.stringify(req.body)`), asi que montarlo despues del parser
  //    tambien funcionaria hoy — por accidente, y dependiendo de un detalle
  //    interno de una dependencia transitiva. Montarlo antes no depende de nada.
  //
  //    El prefijo literal `/api/auth` coincide con el `basePath` de auth.config.ts.
  //    `app.use` monta en Express, que no conoce el prefijo global de NestJS: si
  //    aqui se pusiera solo `/auth`, las rutas de sesion quedarian fuera de `/api`
  //    y el front recibiria 404 en el login.
  app.use('/api/auth', toNodeHandler(auth));

  // 4. Los parsers, para todo lo demas.
  //
  //    Se registran a mano porque el paso 3 obligo a apagar los de NestJS. Sin
  //    esto, `@Body()` llega vacio en TODOS los endpoints y la validacion de zod
  //    responde 400 en cada alta.
  app.use(express.json({ limit: LIMITE_CUERPO }));
  app.use(express.urlencoded({ extended: true, limit: LIMITE_CUERPO }));

  // 5. Prefijo global y Swagger, ya sobre el enrutador de NestJS.
  app.setGlobalPrefix('api');
  configurarSwagger(app);

  // No hay `useGlobalPipes(new ValidationPipe(...))`: la validacion es por
  // endpoint con `ZodValidationPipe` y el esquema de su contrato. Un pipe global
  // de class-validator no tendria clases que validar — los DTOs de este repo son
  // esquemas de zod, no clases con decoradores.

  // Hooks de apagado: sin esto, `onModuleDestroy` solo corre con `app.close()`
  // (que es lo que hacen las pruebas) y NO con una senal del sistema. En un
  // contenedor eso significa que `docker stop` mata el proceso sin que
  // `AuthModule` cierre el pool de better-auth, dejando conexiones colgadas en
  // PostgreSQL hasta que expiran. Ver src/auth/auth.module.ts.
  app.enableShutdownHooks();

  await app.listen(config.get('PORT', { infer: true }));
}
void bootstrap();

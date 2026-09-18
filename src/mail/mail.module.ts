import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { opcionesDeTransporte, type ConfiguracionDeCorreo } from './mail.config';
import { MailService, type TransporteDeCorreo } from './mail.service';
import { MAIL_REMITENTE, MAIL_TRANSPORT } from './mail.tokens';
import type { EnvironmentVariables } from '../config/env.validation';

/**
 * Subconjunto de la configuracion que necesita el transporte.
 *
 * `ConfigService<EnvironmentVariables, true>` + `{ infer: true }`: un typo en el
 * nombre de una variable es error de compilacion, no un `undefined` en runtime.
 */
function leerConfigDeCorreo(
  config: ConfigService<EnvironmentVariables, true>,
): ConfiguracionDeCorreo {
  return {
    MAIL_HOST: config.get('MAIL_HOST', { infer: true }),
    MAIL_PORT: config.get('MAIL_PORT', { infer: true }),
    MAIL_SECURE: config.get('MAIL_SECURE', { infer: true }),
    MAIL_USER: config.get('MAIL_USER', { infer: true }),
    MAIL_PASSWORD: config.get('MAIL_PASSWORD', { infer: true }),
  };
}

/**
 * Remitente ya resuelto.
 *
 * La anotacion `string | undefined` es necesaria, no decorativa:
 * `ConfigService<EnvironmentVariables, true>` marca su `get` como "ya validado"
 * y **quita `undefined` del tipo** incluso en las variables opcionales. Sin la
 * anotacion, el `??` pareceria codigo muerto para el linter — y en ejecucion
 * seria el `undefined` que llega al encabezado `From` sin que nada falle.
 */
function remitente(config: ConfigService<EnvironmentVariables, true>): string {
  const desdeElEntorno: string | undefined = config.get('MAIL_FROM', { infer: true });
  return desdeElEntorno ?? '';
}

/**
 * Modulo de correo saliente. Provee el transporte SMTP, el remitente y
 * `MailService`, y **cierra el transporte al apagar**.
 *
 * No es `@Global()` a proposito: lo consume un solo modulo (`AuthModule`), y un
 * modulo global es una dependencia que nadie declara.
 *
 * El transporte se construye SIEMPRE, incluso sin bloque `MAIL_*`. No es un
 * descuido: `createTransport` no abre ningun socket —lo abre `sendMail`— y sin
 * correo configurado `sendResetPassword` ni siquiera se registra, asi que nadie
 * llega a llamarlo. La alternativa (un provider condicional) haria que
 * `MailService` fuera opcional en la inyeccion, y un `?` en una dependencia es
 * una rama que nadie prueba.
 */
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): TransporteDeCorreo =>
        createTransport(opcionesDeTransporte(leerConfigDeCorreo(config))),
    },
    {
      provide: MAIL_REMITENTE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): string => remitente(config),
    },
    MailService,
  ],
  exports: [MailService],
})
export class MailModule implements OnModuleDestroy {
  constructor(
    @Inject(MAIL_TRANSPORT)
    private readonly transporte: TransporteDeCorreo,
  ) {}

  /**
   * Cierra el transporte al apagar la aplicacion.
   *
   * Con `pool: false` no deberia haber conexiones vivas, pero el costo de
   * cerrarlo es cero y el de NO cerrarlo ya se pago una vez en este repositorio
   * con el pool de better-auth: la suite e2e terminaba con *"Jest did not exit
   * one second after the test run"*, y en un contenedor `docker stop` dejaba
   * conexiones colgadas. `main.ts` llama a `enableShutdownHooks()` para que esto
   * corra tambien con una senal del sistema.
   */
  onModuleDestroy(): void {
    this.transporte.close();
  }
}

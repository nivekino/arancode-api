import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { LoggerModule } from './common/logger/logger.module';
import { validateEnv, type EnvironmentVariables } from './config/env.validation';
import { SearchesModule } from './searches/searches.module';
import { TariffsModule } from './tariffs/tariffs.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule,
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        type: 'postgres' as const,
        host: config.get('DB_HOST', { infer: true }),
        port: config.get('DB_PORT', { infer: true }),
        username: config.get('DB_USER', { infer: true }),
        password: config.get('DB_PASS', { infer: true }),
        database: config.get('DB_NAME', { infer: true }),
        autoLoadEntities: true,
        /**
         * `synchronize` SIEMPRE apagado, incluso en desarrollo. Es la diferencia
         * mas importante de configuracion respecto al patron habitual de NestJS,
         * y tiene un motivo concreto de este proyecto:
         *
         *  1. El esquema lo define `sql/001-esquema.sql`, no las entidades. Ahi
         *     viven cosas que TypeORM no sabe generar: la funcion
         *     `arancode_normalizar`, los indices GIN de trigramas, las
         *     extensiones, y las tablas `auth_*` cuyos nombres de columna los
         *     dicta better-auth.
         *  2. Con `synchronize` activo, TypeORM compararia sus entidades contra
         *     ese esquema y "corregiria" las diferencias: renombraria columnas
         *     camelCase de better-auth y **borraria** las que no reconoce. Sobre
         *     una base con los 11,306 aranceles cargados, eso es perdida de
         *     datos en desarrollo, en silencio, al arrancar.
         *
         * Un cambio de esquema se hace editando sql/001-esquema.sql y
         * aplicandolo con `pnpm run db:cargar -- --solo-esquema`. Es un paso mas
         * que `synchronize: true`, y es el paso que evita que la aplicacion
         * modifique su propia base al arrancar.
         */
        synchronize: false,
        // Reintentos: el contenedor de la API puede arrancar antes que PostgreSQL
        // aunque compose declare `depends_on` con healthcheck.
        retryAttempts: 5,
        retryDelay: 5000,
      }),
    }),
    AuthModule,
    UsersModule,
    TariffsModule,
    SearchesModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}

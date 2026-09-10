# syntax=docker/dockerfile:1
#
# Imagen de la API para pruebas de Nivel B y despliegue. Dos etapas:
#   build   - instala todas las dependencias (pnpm install --frozen-lockfile),
#             compila con nest build y poda las devDependencies.
#   runtime - solo dist/ + node_modules de produccion, usuario sin privilegios.
#
# La version de Node es la MISMA que .nvmrc: .npmrc tiene engine-strict y
# package.json exige >=24.15.0, asi que una base distinta haria fallar la
# instalacion a proposito. Al mover el piso de Node (docs/verifications.md
# seccion 6.1) se cambia aqui tambien.
#
# La version de pnpm NO se repite aqui: corepack la toma del campo
# "packageManager" de package.json, que es su unica fuente.
#
# `bcrypt` trae un binario nativo. La imagen slim no incluye compilador: se
# resuelve con el binario precompilado que el paquete descarga en su script de
# instalacion. pnpm 10+ **no corre scripts de instalacion por omision**, asi que
# eso depende de que `bcrypt` siga en "pnpm.onlyBuiltDependencies" de
# package.json. Si se quita de esa lista, la imagen se construye sin error y la
# autenticacion falla en tiempo de EJECUCION.
#
# node_modules se copia entre etapas y pnpm usa enlaces simbolicos: funcionan
# porque son relativos y se copia el arbol completo, incluido node_modules/.pnpm
# donde viven los archivos reales. Copiar solo los enlaces de primer nivel
# dejaria una imagen con dependencias rotas.
#
# Seguridad de datos: la imagen NO contiene .env, logs, el volcado de datos ni
# secretos (ver .dockerignore). Toda la configuracion entra por variables de
# entorno en tiempo de ejecucion.

FROM node:24.21.0-bookworm-slim AS build
WORKDIR /app

RUN corepack enable pnpm

# ⚠️ `pnpm-workspace.yaml` NO es opcional aqui, aunque este repo no sea un
# monorepo: es donde viven los `overrides`, el `catalog` y `allowBuilds`. Sin el,
# `package.json` declara `"typescript": "catalog:"` y no hay catalogo que
# resolver, y los overrides del lockfile no coinciden con la configuracion — asi
# que `--frozen-lockfile` aborta el build. Medido el 2026-09-10: la primera
# version de este Dockerfile lo omitia.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN pnpm run build && pnpm prune --prod

FROM node:24.21.0-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

# winston escribe en ./logs (rotacion diaria): el usuario `node` debe poder crearlo.
RUN mkdir -p /app/logs && chown -R node:node /app
USER node

EXPOSE 3000

# Sin curl en la imagen slim: el healthcheck usa fetch() de Node contra GET /api/.
# Ese endpoint comprueba tambien la conexion a PostgreSQL, asi que un contenedor
# "sano" es uno que de verdad puede consultar.
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]

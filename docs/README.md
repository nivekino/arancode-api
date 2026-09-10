# Documentación de arancode-api

| Documento | Contenido |
|---|---|
| [`00-analisis-origen.md`](00-analisis-origen.md) | Qué era AranCode (CodeIgniter 4 + MySQL): inventario funcional, y **los defectos que se encontraron al leerlo**, cada uno con su evidencia en los datos del volcado. Es lo que se lee antes de replicar lógica heredada. |
| [`01-plan-migracion.md`](01-plan-migracion.md) | Mapeo de arquitectura AranCode → NestJS, **mapeo columna por columna** del esquema, estructura destino, contrato de la API, y el trabajo que quedó pendiente con su motivo. |
| [`verifications.md`](verifications.md) | **El gate de dos niveles del harness:** catálogo de checks (incluido el comportamiento en fase RED), línea base de advertencias y piso de cobertura vigentes (única fuente de verdad), **bitácora de pruebas negativas** y techos del toolchain. No es documentación de la migración: es la definición operativa de "verificado". |

## Qué NO está aquí

- **Los acoplamientos ocultos del proyecto** (los veinte modos de falla silenciosa) viven en
  [`../.claude/agents/planner.md`](../.claude/agents/planner.md), que es su única fuente de verdad.
- **Las reglas del código arancelario** (nivel, formato, ancestros) viven en el código, en
  `src/tariffs/tariff-code.ts`, con su justificación y la evidencia medida contra los 11,306 aranceles.
- **El baseline y el piso de cobertura** se citan solo desde `verifications.md` §4. No los repitas en
  otro documento: una lista repetida en cinco lados se desalinea, y cuando se desalinea el paso deja de
  accionarse aun estando documentado en los cinco.

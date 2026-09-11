# Documentación de arancode-api

| Documento | Contenido |
|---|---|
| [`verifications.md`](verifications.md) | **El gate de dos niveles del harness:** catálogo de checks (incluido el comportamiento en fase RED), línea base de advertencias y piso de cobertura vigentes (única fuente de verdad), **bitácora de pruebas negativas** y techos del toolchain. Es la definición operativa de "verificado". |

## Qué NO está aquí

- **Los acoplamientos ocultos del proyecto** (los veinte modos de falla silenciosa) viven en
  [`../.claude/agents/planner.md`](../.claude/agents/planner.md), que es su única fuente de verdad.
- **Las reglas del código arancelario** (nivel, formato, ancestros) viven en el código, en
  `src/tariffs/tariff-code.ts`, con su justificación y la evidencia medida contra los 11,306 aranceles.
- **El baseline y el piso de cobertura** se citan solo desde `verifications.md` §4. No los repitas en
  otro documento: una lista repetida en cinco lados se desalinea, y cuando se desalinea el paso deja de
  accionarse aun estando documentado en los cinco.

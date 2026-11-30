# ADR 0010 - Edición TOML por rangos

- Estado propuesto
- Fecha 2026-11-30
- Issue #9

## Contexto

ADR-007 requiere editar `config.toml` sin reescribirlo. El riesgo R1 incluye rutas citadas, subtablas MCP, comentarios junto a tablas ajenas y listas de skills con `[[skills.config]]`.

## Decisión

Usar `smol-toml` 1.9.1 para leer, validar y serializar valores nuevos. Usar `toml-eslint-parser` 0.12.0 para localizar cabeceras, claves y valores. Aplicar cada edición sobre esos rangos de texto y volver a validar con `smol-toml`.

## Alternativas consideradas

Se probaron la API `patch(original, objeto)` y la edición por rangos sobre las dos fixtures ficticias de `packages/config-io/test/fixtures/`. En ambas se añadió y eliminó el servidor `x` con un mapa `env`, se añadió y eliminó una skill y se cambió `trust_level` bajo una ruta citada. Se comparó el texto byte a byte y se volvió a parsear cada salida con `smol-toml`.

| Medición | `@decimalturn/toml-patch` 3.3.4 | Edición por rangos |
|---|---|---|
| Inserción del MCP y vuelta a los bytes originales | 2/2. La API creó una asignación con tabla en línea. | 2/2. Creó las cabeceras explícitas del servidor y de `env`. |
| Añadir y quitar una skill con identidad exacta | 1/2. En `withComments` eliminó el comentario de `[features]` y añadió una línea en blanco. | 2/2, con y sin salto de línea final. |
| Cambio limitado al valor bajo la ruta citada | 2/2 | 2/2 |
| Salidas válidas con `smol-toml` | 10/10 | 10/10 |

`toml-patch` es MIT, no tiene dependencias de ejecución y su publicación del 27 de noviembre de 2026 ocupa 214 342 bytes descomprimidos en npm. La API asigna comentarios a las entradas y puede retirarlos al borrar elementos. En `withComments` se repitió la prueba con `inlineTableStart` en 0, 2, 3, 4 y 99. En todos esos casos faltaron las cabeceras MCP explícitas y se reprodujo la pérdida del comentario. [Paquete npm](https://www.npmjs.com/package/@decimalturn/toml-patch) · [Reglas de asociación de comentarios](https://github.com/DecimalTurn/toml-patch/blob/v3.3.4/docs/Comment-Ownership.md)

El parser de rangos 0.12.0 es MIT y ocupa 131 511 bytes descomprimidos. Se publicó el 10 de enero de 2026. Su versión 1.0.3 se publicó el 16 de enero y exige al menos Node 22.13 en la línea 22. La versión 0.12.0 admite el mínimo de Node 22.12 que fija el repositorio. Su única dependencia de ejecución, `eslint-visitor-keys` 3.4.3, es Apache-2.0 y ocupa 32 278 bytes. La validación común con `smol-toml` añade 140 039 bytes, con licencia BSD-3-Clause y sin dependencias de ejecución. npm publicó la versión 1.9.1 el 9 de octubre de 2026. [Parser de rangos](https://www.npmjs.com/package/toml-eslint-parser) · [eslint-visitor-keys](https://www.npmjs.com/package/eslint-visitor-keys) · [smol-toml](https://www.npmjs.com/package/smol-toml)

## Consecuencias

Un segmento de ruta representa una clave literal. La edición conserva las líneas ajenas a los rangos que modifica. Al añadir una entrada al final sin salto de línea, el editor puede retirar el separador al borrar esa entrada y recuperar el texto original. Las dos operaciones sobre listas se aplican a declaraciones `[[…]]`. Una declaración en línea del mismo valor produce un diagnóstico.

El equipo mantiene la selección de rangos y las reglas de inserción. Los tests golden y de ida y vuelta cubren la preservación. Si una operación falla, se devuelve un diagnóstico sin texto parcial ni fragmentos de la configuración.

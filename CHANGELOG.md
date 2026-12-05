# Registro de cambios

Este proyecto sigue el formato [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y usa [versionado semántico](https://semver.org/lang/es/).

## [0.1.0] - 2026-12-05

### Añadido

- Panel local para detectar Claude Code y Codex y consultar sus skills y servidores MCP de usuario.
- Catálogo de skills con estado por harness. Permite instalar desde un directorio local o GitHub, activar y desactivar por separado, desinstalar y actualizar las skills gestionadas de GitHub.
- Gestión de servidores MCP por stdio y HTTP. Permite listar, crear, editar, importar y eliminar servidores y elegir en qué harnesses se activan.
- Revisión de cambios por fichero con secretos enmascarados, confirmación antes de escribir y copias de seguridad con restauración. Las ediciones conservan el formato y las claves ajenas en JSON y TOML.
- Paquete npm `harness-panel` con el servidor y la interfaz web. La opción `--home <directorio>` inicia Agent Hub con un HOME aislado.

[0.1.0]: https://github.com/nahuelcostac/agent-hub/releases/tag/v0.1.0

# Seminario Diocesano San José de Matamoros-Reynosa

[Sitio oficial](https://seminariomr.org/) · [Portal Escolar](https://seminariomr.org/portal/) · [Índice de documentación](docs/README.md)

El sitio público presenta la historia del Seminario, las etapas de formación, el equipo formador y el boletín. El Portal Escolar reúne las herramientas de seminaristas, profesores y Control Escolar.

## Guías por tarea

| Quiero… | Guía |
| --- | --- |
| Consultar materias o completar un expediente | [Mis materias](docs/mis-materias.md) · [Expediente personal](docs/expediente-personal.md) |
| Preparar una clase o publicar notas | [Aula virtual](docs/aula-virtual.md) · [Captura de calificaciones](docs/capturar-calificaciones.md) |
| Organizar grupos e inscripciones | [Etapas y grupos](docs/grupos-en-etapas.md) · [Inscripciones](docs/clases-e-inscripciones.md) |
| Emitir o reimprimir documentos | [Boletas](docs/boletas-semestrales.md) · [Kardex](docs/kardex.md) · [Boletas por grupo](docs/control-escolar-finales-y-zip.md) |
| Publicar una edición del boletín | [Permisos, publicación y recuperación de ediciones](docs/boletin.md) |

## Estructura del repositorio

| Ubicación | Contenido |
| --- | --- |
| Raíz | Página pública, estilos, navegación, enlace al boletín y configuración del dominio |
| [images/](images/) y [fonts/](fonts/) | Fotografías, escudos y tipografía del sitio |
| [portal/](portal/) | Acceso, paneles y herramientas escolares |
| [supabase/](supabase/) | Migraciones, funciones, plantillas y pruebas de la base de datos |
| [scripts/](scripts/) y [tests/](tests/) | Utilidades de mantenimiento y pruebas del portal |
| [docs/](docs/README.md) | Manuales por tema e instrucciones históricas |

## Publicación y datos

GitHub Pages publica la raíz de `main` en [seminariomr.org](https://seminariomr.org/). La página y el portal usan HTML, CSS y JavaScript. El catálogo de [portadas de los cursos](docs/portadas-cursos.md) se genera por separado.

Los cambios en GitHub **no ejecutan las migraciones de Supabase**. Antes de aplicar una actualización, revisa la [guía de la base de datos](supabase/README.md) y confirma qué migraciones están instaladas.

Mantén fuera del repositorio las claves secretas, las contraseñas y los documentos personales o académicos reales. Para las pruebas utiliza datos ficticios.

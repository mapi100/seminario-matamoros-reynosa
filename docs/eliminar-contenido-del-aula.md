# Eliminar anuncios, contenidos y tareas

Profesores asignados y Control Escolar pueden eliminar anuncios, unidades, contenidos y tareas desde cada curso. Antes de publicar esta versión del portal, ejecuta una vez en Supabase → SQL Editor la [migración de eliminación](../supabase/migrations/20261223000000_learning_delete.sql) completa. Instalarla no borra registros.

- Una tarea con entregas, archivos de alumnos, calificaciones, exenciones o incluida en los criterios de evaluación no se puede eliminar: solo ocultar.
- Lo que se crea se publica al guardar. Lo que antes era borrador aparece como «Oculto» y solo se muestra al pulsar **Mostrar**.
- Todos los tipos de actividad admiten entrega, excepto Examen. Las actividades existentes conservan su forma de entrega mientras no cambien de tipo.
- Los archivos de un contenido eliminado se retiran del almacenamiento; si algo falla, quedan en la limpieza pendiente de Control Escolar.

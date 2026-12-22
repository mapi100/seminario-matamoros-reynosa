# Archivo y respaldos por ciclo escolar

[Manuales](README.md) · [Abrir el panel](https://seminariomr.org/portal/panel.html#respaldos)

Control Escolar puede descargar una copia de consulta de un ciclo. Descargarla o verificarla conserva los semestres y las calificaciones en el portal. **El ZIP no permite restaurar Supabase.** Mantén por separado los respaldos técnicos de la base de datos, los archivos y la configuración. Evita borrar periodos para liberar espacio.

## Activación en un portal actualizado

El administrador abre SQL Editor en el proyecto del Seminario, pega la [migración de archivo académico](../supabase/migrations/20261222000000_academic_archive.sql) completa y pulsa **Run** una vez. Después recarga el portal. Esta función no requiere una Edge Function ni claves adicionales.

La consulta comprueba que la cuenta tenga el rol de Control Escolar activo. La nueva política de lectura permite a ese personal descargar materiales y entregas registrados en el aula, incluso de cursos cerrados y de inscripciones dadas de baja. Los permisos sobre documentos personales siguen igual.

## Preparar y verificar una copia

1. En **Archivo y respaldos**, elige **Preparar archivo** para un ciclo finalizado o **Ver avance** para un corte parcial. Se agrupan los periodos que comienzan entre agosto y julio. La fecha de fin del ciclo no garantiza que ya se hayan publicado todas las calificaciones.
2. Revisa las cantidades y el peso de los adjuntos. El ZIP también ocupará espacio por los informes, el inventario y el visor. Pulsa **Descargar ZIP** y mantén la página abierta. Para ciclos grandes usa una computadora con espacio libre y conexión estable.
3. Pulsa **Verificar respaldo** y elige el ZIP original descargado, sin volver a comprimirlo. El navegador lo compara localmente con su inventario. Guarda el informe en un lugar seguro y separado. La marca de verificación de la pantalla es temporal.
4. Extrae toda la carpeta y abre **ABRIR-ARCHIVO.html** en un navegador. Conserva juntos los archivos. Comprueba que puedas consultar un historial, un PDF emitido y algún adjunto si los hay. Los enlaces externos requieren conexión.
5. Conserva dos copias en unidades cifradas separadas. El ZIP y los archivos extraídos **no están cifrados** y se pueden consultar sin iniciar sesión. Evita carpetas públicas o compartidas. Abre únicamente copias de procedencia conocida.

Si falla la descarga o la verificación, conserva los originales, comprueba la sesión, el espacio disponible y los adjuntos, y vuelve a descargar. La verificación revisa la integridad de cada archivo mediante SHA-256 frente al inventario interno. No certifica el origen, la integridad del inventario frente a sustituciones intencionadas ni la coincidencia con cambios posteriores en el portal.

## Qué incluye

- Directorios académicos, asignaciones docentes, avisos publicados y datos del ciclo en JSON.
- Inscripciones, incluidas las bajas, y calificaciones publicadas en CSV. Una nota pendiente no equivale a cero. Abre los CSV como UTF-8 con separador de coma.
- Boletas ya emitidas y extractos de los kardex emitidos con materias del ciclo. Los extractos son de consulta. La descarga no genera folios nuevos.
- Temas, tareas, entregas y sus adjuntos registrados. Se incluyen también materiales y tareas sin publicar. Se excluyen los borradores de calificaciones, expedientes personales y credenciales.

## Límites y comprobaciones técnicas

Las cifras estiman el tamaño de la base del proyecto y la suma de tamaños registrados en Storage. Las referencias de 500 MB y 1 GB pueden diferir del consumo facturable de la organización. Consulta **Usage** en Supabase. Descargar adjuntos consume transferencia. La consulta y las descargas de archivos ocurren en momentos distintos. Conviene evitar ediciones simultáneas.

El navegador arma el ZIP sin compresión, con un máximo de 20 000 archivos de contenido, 128 MiB por archivo y menos de 2 GiB de registros locales. El tiempo de consulta, el tamaño de respuesta y la memoria disponible pueden imponer límites menores.

Pruebas locales con datos ficticios desde la raíz del repositorio

```sh
python3 -B supabase/tests/run_archive_local.py
python3 -B tests/portal_archive.py
python3 -B tests/portal_workspace.py
```

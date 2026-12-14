# Boletín del seminario

## Dar o retirar acceso

En **Personas**, busca la cuenta activa del seminarista, abre **Permisos del boletín**, cambia **Responsable del boletín** y pulsa **Guardar cambios**. El seminarista debe actualizar el portal para ver la pestaña. El permiso es individual y puede haber varios responsables. Al cambiar de encargado, desactiva también el permiso anterior.

Control Escolar administra el permiso. El servidor comprueba que quien publica tenga una cuenta de seminarista activa y el permiso vigente. Retirar el permiso bloquea nuevas publicaciones de inmediato. Desactivar la cuenta o cambiar su rol elimina el permiso, sin afectar las ediciones.

## Publicar

1. En **Boletín**, confirma el mes y el año. Se usa la fecha de Matamoros.
2. Pega el enlace de la edición, con el formato `https://heyzine.com/flip-book/identificador.html`. Se conserva el identificador y se abre la página 1.
3. Usa **Vista previa** para comprobar que se abre el ejemplar correcto y que es público.
4. Pulsa **Publicar boletín** y confirma. El botón de la portada se actualiza al abrir o volver a la página pública.

Si publicas otro enlace del mismo mes, verás una advertencia. El historial conserva la versión anterior. Usa **Ver** para comprobar el ejemplar y **Restaurar** para volver a publicarlo. Si otro responsable se adelanta, consulta la publicación actual antes de volver a intentarlo.

Cada edición debe tener su propio enlace en Heyzine. El historial guarda enlaces, no copias de los PDF. Si sobrescribes o eliminas un ejemplar en Heyzine, restaurar su enlace no recuperará el contenido perdido.

## Instalación

Ejecuta `supabase/migrations/20261214000000_bulletins.sql` antes de publicar el portal. La migración conserva el enlace que estaba en la portada como «Edición inicial». La consulta anónima solo devuelve el identificador vigente. Si falla al cargar, queda disponible el enlace original de la portada.

Pruebas locales con cuentas ficticias y PostgreSQL desechable

```sh
python3 supabase/tests/run_bulletins_local.py
python3 tests/portal_bulletins.py
```

# Última conexión

El portal muestra cuándo fue la última vez que cada persona lo usó. Un punto verde y **En línea** indican que tiene el portal abierto y con actividad reciente.

## Quién ve qué

| Cuenta | Dónde | Detalle |
|---|---|---|
| Control Escolar | **Personas** y Participantes | Día y hora, por ejemplo «ayer, 9:15 p.m.» |
| Profesor | Participantes de sus cursos | Aproximado, por ejemplo «hace 2 h» o «ayer» |
| Seminarista | Participantes de sus cursos, incluido el docente | Aproximado |

**Sin registro** significa que la persona no ha entrado desde que se instaló esta función. No quiere decir que nunca haya entrado.

## Qué se guarda

Una sola fecha por cuenta. Cada visita reemplaza la anterior, sin historial, páginas visitadas ni tiempo de uso. La fecha se elimina junto con la cuenta.

El portal avisa al abrirse y cada minuto mientras la página está visible. Tras cinco minutos sin mover el puntero, tocar, desplazarse o escribir deja de avisar. **En línea** dura hasta dos minutos y medio después del último aviso, también al cerrar sesión.

## Instalación y permisos

Ejecuta `supabase/migrations/20261229000000_last_seen.sql` antes de publicar los archivos. Es repetible. Crea la tabla privada `profile_last_seen` y tres funciones, y no modifica calificaciones, inscripciones ni expedientes. Sin la migración, las listas se ven como antes.

- Nadie lee ni escribe la tabla directamente. Cada cuenta activa solo registra su propia conexión y no puede enviar la fecha.
- El servidor redacta el texto. Los profesores y seminaristas no reciben la hora exacta.
- Una baja del curso retira el acceso. El directorio para seminaristas omite los identificadores.

## Verificación local

- `python3 -B tests/portal_last_seen.py` usa Chromium y una API simulada.
- `python3 -B supabase/tests/run_last_seen_local.py` usa PostgreSQL desechable en Docker y cuentas ficticias.

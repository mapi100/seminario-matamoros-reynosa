# Contraseñas y recuperación de acceso

El portal pide al menos **8 caracteres y un número** para las contraseñas nuevas
en activación, cambio personal y restablecimiento. El inicio de sesión sigue
aceptando las contraseñas actuales. Publicar el código no cambia ninguna cuenta.
La configuración de Supabase Auth sigue rigiendo las llamadas directas a su API
y puede imponer requisitos adicionales.

## Si la persona conoce su contraseña

En **Mi perfil → Cambiar mi contraseña**, el seminarista o profesor escribe su
contraseña actual y confirma la nueva. La comprobación de la anterior utiliza
una sesión de Auth separada en memoria que se cierra tras verificarla.

## Si la olvidó

**¿Olvidaste tu contraseña?** indica que hay que contactar a Control Escolar.
No solicita correo ni genera enlaces.

1. Verifica la identidad de la persona por un medio institucional de confianza.
2. En **Control Escolar → Personas**, comprueba nombre y cuenta y pulsa
   **Restablecer contraseña**. Solo se admiten seminaristas y profesores activos.
3. Escribe y confirma una contraseña nueva y exclusiva de esta cuenta.
   Marca la verificación de identidad y confirma el restablecimiento.
4. Entrégala en privado. Es definitiva. Recomienda que la persona la cambie
   después desde su perfil para que solo ella la conozca.

Las cuentas de Control Escolar deben acudir al administrador de Supabase Auth.
Ante un resultado incierto, comprueba el acceso antes de repetir la operación.

## Activar el restablecimiento en Supabase

El acceso y el cambio personal funcionan sin la función administrativa.
Para habilitar el restablecimiento en Personas, abre **Supabase → Edge Functions**,
crea una función llamada **reset-password** y reemplaza el contenido de
`index.ts` por el [archivo completo](../supabase/functions/reset-password/index.ts).
Publica la función con **Deploy**. Si utilizas la CLI desde el repositorio, ejecuta
`supabase functions deploy reset-password --project-ref <referencia-del-proyecto>`.
La configuración del repositorio delega la verificación del token a la función,
que consulta a Auth y comprueba ambos perfiles en cada solicitud.

Supabase proporciona `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en el servidor.
Nunca copies claves privadas al navegador ni a GitHub. El origen predeterminado
es `https://seminariomr.org`. Si se definió `PORTAL_ORIGIN`, debe coincidir
con el origen del portal, sin barra final. No requiere migraciones ni SMTP.

Comprueba con una cuenta de prueba que al abrir el diálogo se habiliten los
campos y que solo al confirmar se cambie la contraseña. Los registros de la
función guardan los identificadores del operador y del destinatario y el
resultado. La retención depende del plan de Supabase. No registres el cuerpo
de las solicitudes.

Pruebas locales con servicios simulados en Node 24 y Chromium con Playwright

- `node tests/password_reset.mjs`
- `python3 tests/portal_passwords.py`
- `python3 tests/portal_workspace.py`
- `python3 tests/portal_local_access_theme.py`

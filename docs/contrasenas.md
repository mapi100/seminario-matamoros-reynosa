# Contraseñas y recuperación de acceso

El portal pide al menos **8 caracteres y un número** para las contraseñas nuevas
en activación, cambio personal y restablecimiento. El inicio de sesión sigue
aceptando las contraseñas actuales. Publicar el código no cambia ninguna cuenta.
La configuración de Supabase Auth sigue rigiendo las llamadas directas a su API
y puede imponer requisitos adicionales.

## Si la persona conoce su contraseña

En **Mi perfil → Cambiar mi contraseña**, cada persona (también Control Escolar) escribe su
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

Control Escolar no puede cambiar la contraseña de otra cuenta de Control Escolar.
Quien olvide la suya debe acudir al administrador de Supabase Auth.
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

Si la función ya existe, abre **reset-password → Code**, sustituye todo
el contenido de `index.ts` y pulsa **Deploy updates**. No hace falta crear
otra función ni cambiar la opción de JWT para diagnosticar un error 503.

La función usa la sesión del operador y la clave pública del proyecto para
verificar la identidad, consultar el perfil y llamar a `portal_people_by_role`,
la misma consulta de Personas. La clave administrativa se usa únicamente para
la solicitud final de cambio en Auth. La función busca las claves predeterminadas
en `SUPABASE_PUBLISHABLE_KEYS` y `SUPABASE_SECRET_KEYS` o las variables anteriores
`SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` junto con `SUPABASE_URL`.
Nunca copies claves privadas al navegador ni a GitHub. El origen predeterminado
es `https://seminariomr.org`. Si se definió `PORTAL_ORIGIN`, debe coincidir
con el origen del portal, sin barra final. No requiere migraciones ni SMTP.

Comprueba con una cuenta de prueba que al abrir el diálogo se habiliten los
campos y que solo al confirmar se cambie la contraseña. Los registros de la
función guardan los identificadores del operador y del destinatario y el
resultado. La retención depende del plan de Supabase. No registres el cuerpo
de las solicitudes.

## Diagnóstico

Al abrir **Restablecer contraseña**, basta con comprobar que aparezcan los
campos y pulsar **Cancelar**. Esta verificación no guarda cambios. Si falla,
busca estos códigos en **Logs** de la función. El campo `upstream`, si aparece,
indica el estado HTTP del servicio consultado.

| Código | Paso que falló |
| --- | --- |
| RP_CONFIG | Variables de servidor |
| RP_AUTH | Consulta de la sesión a Supabase Auth |
| RP_PROFILE | Consulta del perfil del operador |
| RP_PEOPLE | Consulta de Personas por rol |
| RP_SAVE | Resultado del cambio sin confirmar. Comprueba el acceso antes de repetirlo. |

## Pruebas locales con servicios simulados en Node 24 y Chromium con Playwright

- `node tests/password_reset.mjs`
- `python3 tests/portal_passwords.py`
- `python3 tests/portal_workspace.py`
- `python3 tests/portal_local_access_theme.py`

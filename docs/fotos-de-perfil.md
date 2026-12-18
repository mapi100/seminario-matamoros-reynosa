# Fotos de perfil

En **Mi perfil**, la cámara abre el editor. El usuario elige una foto, ajusta el círculo con arrastre, flechas, zoom o dos dedos y puede girar la imagen. Guardar reemplaza la foto anterior. Eliminar devuelve las iniciales, con un color estable por cuenta. Control Escolar puede retirar una foto en **Personas** y solo puede subir la suya.

## Visibilidad

- Cada cuenta activa y Control Escolar pueden ver el retrato correspondiente.
- En Participantes, los integrantes autorizados del curso ven nombres y miniaturas. El directorio para seminaristas omite los identificadores, correos y calificaciones.
- El autor aparece con los anuncios que el usuario puede consultar. Los profesores obtienen las fotos de su lista mediante la inscripción y el permiso del curso.
- Calificaciones por grupo, boletas y kardex quedan sin fotos.

## Preparación y costos

La migración `supabase/migrations/20261219000000_profile_photos.sql` debe preceder a la publicación de los archivos del portal. Crea una tabla privada con RLS y tres funciones para usuarios autenticados. No requiere bucket. En caso de retirar la interfaz, se puede volver a la versión anterior del portal y conservar la tabla.

El editor admite archivos de hasta 25 MiB y 64 megapíxeles, según la memoria disponible. Procesa JPG, PNG, WebP, AVIF cuando el navegador lo decodifica y HEIC/HEIF compatible con el navegador o el decodificador local. El original permanece en el dispositivo. El lienzo produce dos WebP sin los metadatos del original. El servidor comprueba tamaño, contenedor y encabezado VP8, sin decodificar los píxeles.

El retrato de 400 × 400 ocupa hasta 100 kB y la miniatura de 96 × 96 hasta 10 kB. Cien cuentas con foto ocuparían como máximo 11 MB de imágenes más la sobrecarga de PostgreSQL. El transporte en base64 agrega aproximadamente un tercio al tráfico. Las listas consultan miniaturas y el portal conserva resultados en memoria durante 60 segundos. Una vista ya abierta puede mantener la foto anterior hasta que se vuelva a cargar.

## Verificación local

- `python3 -B tests/portal_avatars.py` usa Chromium y una API simulada. Las variables opcionales `HEIC_SAMPLE` y `AVIF_SAMPLE` aceptan rutas a archivos de prueba.
- `python3 -B supabase/tests/run_profile_photos_local.py` usa PostgreSQL desechable en Docker y cuentas ficticias. Comprueba permisos, baja de inscripción, tamaños, retiro y conservación de notas.

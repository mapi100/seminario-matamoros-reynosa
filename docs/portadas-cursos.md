# Portadas de los cursos

GitHub Pages publica la raíz de `main`. El portal elige automáticamente una portada de las que figuran en el [catálogo](../portal/course-images.js). **Subir una foto a GitHub por sí solo no la incorpora al catálogo.** El repositorio no tiene un flujo de GitHub Actions que lo regenere al publicar.

## Agregar, renombrar o quitar una foto

1. Trabaja en una copia local del repositorio. Agrega la foto pública a [images/](../images/) o a una subcarpeta. Antes de quitar o renombrar una foto, comprueba si se usa también en la portada pública, el acceso al portal u otra pantalla.
2. Desde la raíz del repositorio, con un entorno virtual de Python activo, instala las dependencias del generador si aún no las tienes. Regenera el catálogo y revisa los cambios.

   ```sh
   python -m pip install -r scripts/requirements-images.txt
   python scripts/generate_course_images.py
   git diff -- portal/course-images.js portal/course-thumbs
   git status --short
   ```

3. Revisa la lista de imágenes omitidas. Si cambió el catálogo, actualiza el valor de `?v=` en la referencia a `course-images.js` de [portal/panel.html](../portal/panel.html) para que los navegadores soliciten la nueva versión.
4. Incluye las imágenes, la carpeta `portal/course-thumbs/` y los archivos modificados en la misma actualización. Después de integrarla en `main`, espera a que GitHub Pages termine de publicar y comprueba el portal.

Si solo quieres revisar qué fotos entrarían en el catálogo, usa la opción `--output` con una ruta de prueba fuera del repositorio. El [generador](../scripts/generate_course_images.py) escribe el catálogo, crea las copias chicas en una carpeta `course-thumbs` junto a él y conserva los originales.

## Copias chicas para las tarjetas

Las tarjetas de los cursos usan una copia WebP ligera de la misma foto, con el mismo encuadre. Dentro del curso se usa la foto original. El generador crea las copias en `portal/course-thumbs/` y elimina las que ya no corresponden a ninguna foto, así que no se debe guardar nada más en esa carpeta. Si una entrada del catálogo no tiene copia, la tarjeta usa la original.

La bienvenida de los seminaristas usa en celular `portal/seminario-altura-movil.webp`, una copia de `images/seminario_altura.jpg`. Está fuera de `images/` para que no entre al catálogo. Si se reemplaza la foto original, hay que rehacer esta copia.

## Qué imágenes se incluyen

- Se admiten JPG, JPEG, PNG, WebP, AVIF y GIF que pueda leer la instalación de Pillow. El lado más corto debe medir al menos 64 píxeles.
- Se excluyen archivos ocultos, enlaces simbólicos, imágenes dañadas, transparentes por completo o de un solo color.
- Se reservan los prefijos `escudo`, `logo`, `favicon` y `apple-touch-icon`, y las carpetas `logos`, `escudos`, `icons`, `iconos` y `favicons`.
- Se excluyen las fotos del edificio del Seminario que figuran en `NOT_COVERS`. Se siguen usando en otras pantallas.
- Se excluyen los archivos de `REPEATED`, que son otra copia de una pintura ya incluida. Si subes dos versiones de la misma pintura, agrega una ahí.
- Los nombres pueden incluir espacios y acentos. El generador codifica la ruta y admite ajustes de encuadre mediante `FOCAL_POINTS`.

## Cómo se elige la portada

El [selector de portadas](../portal/course-colors.js) usa el código de la materia y el periodo. La misma clase mantiene su imagen al recargar la página. Una misma persona no ve la misma portada en dos de sus cursos: si dos clases prefieren la misma foto, una la conserva y la otra toma su siguiente opción libre. Por eso una clase puede mostrar portadas distintas a personas distintas. Con más cursos que fotos, solo se evita repetir dentro del mismo periodo mientras alcancen.

Las imágenes se recortan para ocupar el espacio disponible sin deformarse. El color de la clase sirve de respaldo.

## Comprobaciones locales

Desde la raíz del repositorio, con Python y Node.js disponibles, ejecuta las pruebas del generador y del reparto de imágenes.

```sh
python -m unittest discover -s tests -p 'test_course_images.py'
node tests/course_images.mjs
```

El [script de preparación del sitio](../scripts/build_static_site.py) genera una copia local con un catálogo nuevo. GitHub Pages no lo ejecuta con la configuración actual. Esa copia omite la carpeta `fonts/` de la portada pública, por lo que no es una réplica completa del sitio publicado.

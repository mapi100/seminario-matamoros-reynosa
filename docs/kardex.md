# Kárdex de Control Escolar

El kárdex es una hoja carta por seminarista y por etapa: Curso Introductorio,
Filosofía o Teología. Se emite cada junio y reúne **todos los semestres ya
cursados de esa etapa**. Los semestres en curso o futuros no aparecen ni cuentan
en el promedio.

Solo lo usan perfiles **activos de Control Escolar**. PostgreSQL comprueba el
acceso en cada consulta, aunque alguien llame a las funciones sin la pantalla.

## Instalación

1. En Supabase → **SQL Editor**, ejecuta una vez y completa la
   [migración del kárdex por etapa](../supabase/migrations/20261224000000_kardex_stage_certificate.sql).
2. Después publica los archivos del portal.

Publicar en GitHub no ejecuta SQL. Si el portal se publica antes, la pantalla
avisa que falta la instalación y las boletas siguen disponibles. La migración se
puede repetir. No modifica calificaciones, borradores, inscripciones, boletas ni
kardex emitidos; solo actualiza el nombre del Secretario General si conserva el
valor inicial «Pbro. Martín Nicolás Hinojosa Torres».

## Emitir un kárdex

1. Abre **Boletas y kardex → Por seminarista** y busca por nombre, matrícula o
   CURP. También puedes filtrar por etapa. Cada fila indica si está listo.
2. Pulsa **Ver kárdex**. Revisa la hoja y usa **Completar** en lo que falte.
3. Elige la **marca de agua**: encendida para hoja blanca o PDF; apagada si la
   hoja ya trae el fondo impreso.
4. Pulsa **Emitir kárdex** y luego **Imprimir o guardar PDF**. Usa tamaño carta,
   escala 100 % y sin encabezados del navegador.

La fecha del documento es la de hoy; se cambia en **Más opciones**. El óvalo queda
vacío para pegar la fotografía. La firma se pone a mano: el portal solo escribe el
nombre y cargo del Secretario General, que se configura en **Configuración →
Datos del plantel**.

## Datos necesarios

| Dato | De dónde sale |
| --- | --- |
| Matrícula, nacimiento e ingreso | Datos del seminarista |
| Parroquia y ciudad | Expediente personal |
| Años de cada etapa | Etapas y semestres, más los años anteriores al portal |
| Calificaciones | Finales publicadas, más los semestres anteriores al portal |

En **Años de cada etapa** se escriben solo los años que no están en el portal, por
ejemplo `2019-2022`. Los ciclos del portal se suman solos y empiezan en agosto.
Marca **No la cursó** para omitir una etapa.

Los semestres previos al portal se capturan en **Calificaciones → Capturar**. Se
guardan en una tabla distinta (`kardex_prior_records`) y nunca se mezclan con las
calificaciones oficiales. Las materias de un semestre ya capturado se ofrecen para
el siguiente seminarista, sin copiar notas.

**Frecuencias y materias AC** guarda, una vez por materia, las horas por semana
(FREC.) y si se acredita sin número. Una frecuencia vacía no impide emitir.

## Cómo se calculan las notas

- Solo se leen **finales publicadas**. Las notas de tareas y los borradores no se usan.
- La escala es de 0 a 100, sin decimales, con el mismo redondeo de la boleta.
- Si la ordinaria no aprobó y el extraordinario sí, aparece el extraordinario.
- Una materia repetida aparece una vez, con su intento más reciente.
- **AC** aparece cuando la materia se acredita sin número y la final es aprobatoria.
- El promedio es la media simple de las notas mostradas, con dos decimales. AC no cuenta.
- Una final sin publicar impide emitir; nunca se toma como cero.
- Si el redondeo convierte una reprobada en aprobada (69.6 → 70), se pide revisarla.

## Folios y reimpresión

Cada emisión guarda una copia fija con folio interno `KDX-año-consecutivo`. Una
corrección posterior no cambia las copias anteriores. Si se pierde la respuesta,
**Comprobar / reintentar emisión** repite la misma solicitud y no duplica el folio.

Los documentos emitidos con el formato anterior aparecen como **formato anterior**
y conservan su contenido, firmas y diseño. **Ver** permite descargar cualquier
copia en CSV.

## Verificación local

Todas las pruebas usan datos ficticios y no acceden al proyecto real:

```bash
python3 supabase/tests/run_kardex_stage_local.py
python3 supabase/tests/run_kardex_local.py
python3 supabase/tests/run_kardex_signatures_local.py
python3 tests/portal_kardex.py
```

Las tres primeras requieren Docker. La primera compara las tablas académicas antes
y después de instalar, consultar, completar y emitir. La cuarta requiere Chromium,
Playwright y Poppler (`pdftotext`, `pdfinfo`); con `PORTAL_TEST_ARTIFACTS` conserva
capturas y PDF.

Las fuentes de `portal/fonts/` son Source Sans 3 y Open Sans, con licencia OFL.

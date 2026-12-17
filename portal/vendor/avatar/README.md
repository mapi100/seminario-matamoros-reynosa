# Bibliotecas opcionales del editor

El portal sirve estos módulos localmente. Cada uno se importa solo si el navegador requiere ayuda para decodificar HEIC o codificar WebP.

- [heic-to 1.6.7](https://registry.npmjs.org/heic-to/-/heic-to-1.6.7.tgz) incluye el código fuente en `src/`. El archivo `heic-to.js` corresponde a `dist/csp/heic-to.min.js` sin cambios. Véanse `LICENSE-heic-to.txt` y `COPYING`.
- [@jsquash/webp 1.5.0](https://registry.npmjs.org/@jsquash/webp/-/webp-1.5.0.tgz) aporta `meta.js` y los archivos `webp_enc.js` y `webp_enc.wasm` de `codec/enc/`. Se quitaron dos espacios de una línea en blanco de `webp_enc.js`. Véanse `LICENSE` y `LICENSE.codec.md`.

#!/usr/bin/env python3
"""Genera el catálogo público desde los archivos de images/, sin modificar fotos."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.parse import quote, unquote
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

ROOT = Path(__file__).resolve().parents[1]
EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'}
RESERVED_PREFIXES = ('escudo', 'logo', 'favicon', 'apple-touch-icon')
RESERVED_FOLDERS = {'logos', 'escudos', 'icons', 'iconos', 'favicons'}
# Fotos del edificio: se usan en otras pantallas, pero no como portada de clase.
NOT_COVERS = {'seminario_altura.jpg', 'seminario_completo.jpg'}
# Otros archivos de una pintura que ya está en el catálogo (se conserva uno por pintura).
REPEATED = {'fray.png', 'jesus_discipulos-100kb.jpg', 'jesus_discipulos-100kb.webp'}
# Copias chicas para las tarjetas. La carpeta es generada: no guardar nada más ahí.
THUMB_FOLDER = 'course-thumbs'
THUMB_WIDTH = 720
THUMB_RATIO = 1.7
# Estos encuadres son opcionales: cualquier fotografía nueva entra al catálogo
# aunque su nombre no aparezca aquí.
FOCAL_POINTS = {
    'blessed_sacrament.jpg': '50% 36%',
    'blessed_sacrament_angels.jpg': '50% 15%',
    'christ_pantocrator_sinai.jpg': '50% 30%',
    'council_trent.jpg': '50% 36%',
    'cuatro_evangelistas.jpg': '50% 26%',
    'cura_ars_jesus.jpg': '50% 40%',
    'cura_ars_painting.jpg': '50% 11%',
    'espiritu_santo_oleo.jpg': '50% 22%',
    'holy_trinity_rublev.jpg': '50% 26%',
    'jesus_cordero_2_icon.jpg': '50% 24%',
    'jesus_cordero_icon.jpg': '50% 35%',
    'jesus_misericordia_oleo.jpg': '50% 9%',
    'jesus_orthodox.jpg': '50% 41%',
    'jesus_y_maria.jpg': '50% 40%',
    'juan_diego_maria.jpg': '50% 19%',
    'juan_diego_maria_close.jpg': '50% 26%',
    'last_supper.jpg': '50% 15%',
    'llamado_san_pedro.jpg': '50% 33%',
    'llamado_san_pedro_mejor.jpg': '50% 20%',
    'maria_oleo.jpg': '50% 15%',
    'moises_mandamientos.jpg': '50% 24%',
    'road_emmaus_painting.jpg': '50% 42%',
    'sagrado_corazon_1.jpg': '50% 50%',
    'san_jeronimo_estudio.jpg': '50% 18%',
    'san_jose_jesus.jpg': '50% 30%',
    'san_jose_jesus_painting.jpg': '50% 42%',
    'san_pablo_escribiendo.jpg': '50% 20%',
    'santa_teresa_avila.jpg': '50% 27%',
    'santo_tomas.jpg': '50% 40%',
    'santo_tomas_doctor.jpg': '50% 12%',
    'school_athens_raphael.jpg': '50% 60%',
    'st_augustine.jpg': '50% 18%',
    'st_rita.jpg': '50% 20%',
    'transfiguration_christ.jpg': '50% 10%',
}


def catalogue(root: Path) -> tuple[list[dict[str, str]], list[tuple[str, str]]]:
    images = root / 'images'
    found: list[dict[str, str]] = []
    skipped: list[tuple[str, str]] = []
    for path in sorted(images.rglob('*'), key=lambda p: p.as_posix()):
        relative = path.relative_to(root).as_posix()
        if not path.is_file() or path.is_symlink() or path.suffix.lower() not in EXTENSIONS:
            continue
        parts = path.relative_to(images).parts
        if any(part.startswith('.') for part in parts):
            continue
        if path.stem.casefold().startswith(RESERVED_PREFIXES) or any(p.casefold() in RESERVED_FOLDERS for p in parts[:-1]):
            skipped.append((relative, 'escudo, logotipo o icono'))
            continue
        if path.name.casefold() in NOT_COVERS:
            skipped.append((relative, 'foto del edificio'))
            continue
        if path.name.casefold() in REPEATED:
            skipped.append((relative, 'misma pintura que otra portada'))
            continue
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', Image.DecompressionBombWarning)
                with Image.open(path) as im:
                    im.verify()
                with Image.open(path) as im:
                    preview = ImageOps.exif_transpose(im)
                    width, height = preview.size
                    if min(width, height) < 64:
                        skipped.append((relative, 'imagen demasiado pequeña'))
                        continue
                    preview.thumbnail((160, 160))
                    rgba = preview.convert('RGBA')
                    if rgba.getchannel('A').getbbox() is None:
                        skipped.append((relative, 'imagen completamente transparente'))
                        continue
                    opaque = Image.new('RGBA', rgba.size, 'white')
                    opaque.alpha_composite(rgba)
                    if all(low == high for low, high in opaque.convert('RGB').getextrema()):
                        skipped.append((relative, 'imagen de un solo color'))
                        continue
            position = FOCAL_POINTS.get(path.name.casefold(), '50% 30%' if height > width else '50% 50%')
            found.append({'src': quote(relative, safe='/'), 'position': position})
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
            skipped.append((relative, f'archivo de imagen no utilizable ({type(error).__name__})'))
    return found, skipped


def thumbnail(path: Path, position: str) -> bytes:
    # Recorta solo el alto sobrante. Al aplicar el mismo porcentaje de encuadre a
    # la copia, la tarjeta muestra exactamente la misma zona que con la original.
    with Image.open(path) as im:
        rgba = ImageOps.exif_transpose(im).convert('RGBA')
    picture = Image.new('RGBA', rgba.size, 'white')
    picture.alpha_composite(rgba)
    picture = picture.convert('RGB')
    height = min(picture.height, round(picture.width / THUMB_RATIO))
    top = round((picture.height - height) * float(position.split()[1].rstrip('%')) / 100)
    picture = picture.crop((0, top, picture.width, top + height))
    if picture.width > THUMB_WIDTH:
        picture = picture.resize((THUMB_WIDTH, round(height * THUMB_WIDTH / picture.width)), Image.Resampling.LANCZOS)
    result = io.BytesIO()
    picture.save(result, 'WEBP', quality=74, method=6)
    return result.getvalue()


def write_thumbnails(root: Path, folder: Path, entries: list[dict[str, str]]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    wanted = set()
    for entry in entries:
        path = root / unquote(entry['src'])
        data = thumbnail(path, entry['position'])
        # El nombre cambia con el contenido, así el navegador nunca usa una copia vieja.
        stem = re.sub(r'[^a-z0-9]+', '-', path.stem.casefold()).strip('-')[:40] or 'foto'
        name = f'{stem}-{hashlib.sha256(entry["src"].encode() + data).hexdigest()[:10]}.webp'
        (folder / name).write_bytes(data)
        wanted.add(name)
        entry['thumb'] = f'portal/{THUMB_FOLDER}/{name}'
    for old in folder.glob('*.webp'):
        if old.name not in wanted:
            old.unlink()


def generate(root: Path = ROOT, output: Path | None = None) -> list[dict[str, str]]:
    output = output or root / 'portal' / 'course-images.js'
    entries, skipped = catalogue(root)
    output.parent.mkdir(parents=True, exist_ok=True)
    write_thumbnails(root, output.parent / THUMB_FOLDER, entries)
    data = json.dumps(entries, ensure_ascii=True, indent=2)
    output.write_text('// Generado desde images/. No editar a mano.\n"use strict";\n'
                      'window.PortalCourseImages = Object.freeze(' + data + ');\n', encoding='utf-8')
    print(f'Catálogo: {len(entries)} portadas disponibles.')
    for name, reason in skipped:
        print(f'Omitida: {name}: {reason}')
    return entries


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    generate(output=args.output)

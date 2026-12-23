// Reparto reproducible, cambios incrementales y rutas locales. Sin red ni DOM real.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import vm from 'node:vm';

const runtime = readFileSync(new URL('../portal/course-colors.js', import.meta.url), 'utf8');
const generated = readFileSync(new URL('../portal/course-images.js', import.meta.url), 'utf8');
const load = entries => {
    const sandbox = { window: {}, document: { currentScript: { src: 'https://example.invalid/seminario/portal/course-colors.js' } }, URL };
    vm.createContext(sandbox);
    vm.runInContext(generated, sandbox);
    if (entries) sandbox.window.PortalCourseImages = entries;
    vm.runInContext(runtime, sandbox);
    return sandbox.window;
};
const select = (api, code, period = 'Ago-Dic 2026') => {
    const values = new Map();
    api.PortalCourseColors.apply({ style: { setProperty: (key, value) => values.set(key, value), removeProperty: key => values.delete(key) } }, code, period);
    return Object.fromEntries(values);
};
const current = load();
assert.ok(current.PortalCourseImages.length > 0);
const entries = Array.from(current.PortalCourseImages);
const reordered = load([...entries].reverse());
const nextPhoto = { src: 'images/fotografia-agregada-en-el-futuro.jpg', position: '50% 50%' };
const expanded = load([...entries, nextPhoto]);
const chosen = new Set();
let adopted = 0, preserved = 0, differentPeriods = 0;
for (let i = 0; i < 2000; i++) {
    const key = 'MATERIA-' + i;
    const before = select(current, key);
    assert.deepEqual(before, select(current, key));
    assert.deepEqual(before, select(reordered, key));
    const after = select(expanded, key);
    if (after['--course-image'] !== before['--course-image']) {
        assert.ok(after['--course-image'].endsWith('/fotografia-agregada-en-el-futuro.jpg")'));
        adopted++;
    } else preserved++;
    if (before['--course-image'] !== select(current, key, 'Ene-Jun 2027')['--course-image']) differentPeriods++;
    chosen.add(before['--course-image']);
}
assert.ok(adopted > 0 && preserved > 0);
assert.ok(differentPeriods > 1000);
assert.equal(chosen.size, entries.length);
console.log(`PASS 2000 clases: reparto estable; ${adopted} adoptan una foto nueva y ${preserved} conservan su portada.`);

const safe = load([{ src: 'images/foto%20Jos%C3%A9%20%231.jpg', position: '50% 30%' },
    { src: 'https://evil.invalid/a.jpg', position: '50% 50%' },
    { src: 'images/../outside.jpg', position: '50% 50%' },
    { src: 'images/a.jpg?query=1', position: '50% 50%' },
    { src: 'images/%2e%2e/outside.jpg', position: '50% 50%' }]);
assert.ok(select(safe, 'MATERIA')['--course-image'].includes('foto%20Jos%C3%A9%20%231.jpg'));
for (const { thumb } of entries) {
    assert.ok(thumb.startsWith('portal/course-thumbs/'));
    assert.ok(statSync(new URL('../' + thumb, import.meta.url)).size < 100 * 1024);
}
// La copia corresponde siempre a la misma foto; sin copia válida se usa la original.
for (let i = 0; i < 500; i++) {
    const css = select(current, 'MATERIA-' + i);
    const entry = entries.find(item => css['--course-image'].endsWith('/' + item.src + '")'));
    assert.ok(css['--course-thumb'].endsWith('/' + entry.thumb + '")'));
}
for (const thumb of [undefined, 'https://evil.invalid/a.webp', 'images/a.webp', 'portal/course-thumbs/../a.webp']) {
    const css = select(load([{ src: 'images/a.jpg', position: '50% 50%', thumb }]), 'MATERIA');
    assert.equal(css['--course-thumb'], css['--course-image']);
}
console.log('PASS copias chicas: misma foto que la original y respaldo cuando falta la copia.');
const empty = select(load([]), 'MATERIA');
assert.ok(empty['--course-color']);
assert.equal(empty['--course-image'], undefined);
console.log('PASS nombres especiales, rutas de imágenes locales y color de respaldo sin catálogo.');

const list = (api, group, courses) => {
    const elements = courses.map(() => { const values = new Map(); return { values, isConnected: true, style: { setProperty: (k, v) => values.set(k, v), removeProperty: k => values.delete(k) } }; });
    api.PortalCourseColors.applyList(group, courses.map(([code, period], i) => ({ element: elements[i], code, period })));
    return elements.map(element => element.values.get('--course-image'));
};
let moved = 0, total = 0;
for (let person = 0; person < 400; person++) {
    const courses = Array.from({ length: 1 + person % entries.length }, (_, i) => ['P' + person + '-' + i, i % 2 ? 'Ago-Dic 2026' : 'Ene-Jun 2027']);
    const api = load(), images = list(api, 'student', courses);
    assert.equal(new Set(images).size, courses.length);
    // Mismo reparto en otra visita y en cualquier orden; el curso abierto coincide con su tarjeta.
    assert.deepEqual(list(load(), 'student', [...courses].reverse()).reverse(), images);
    courses.forEach(([code, period], i) => assert.equal(select(api, code, period)['--course-image'], images[i]));
    if (courses.length === 9) courses.forEach(([code, period], i) => { total++; if (select(current, code, period)['--course-image'] !== images[i]) moved++; });
    // Mostrar más cursos no cambia los que ya se veían.
    const half = load(), first = courses.slice(0, Math.ceil(courses.length / 2)), shown = list(half, 'student', first);
    const all = list(half, 'student', courses);
    assert.deepEqual(all.slice(0, first.length), shown);
    assert.equal(new Set(all).size, courses.length);
}
const many = Array.from({ length: 90 }, (_, i) => ['X' + i, 'Periodo ' + i % 6]);
const manyImages = list(load(), 'student', many);
for (let p = 0; p < 6; p++) assert.equal(new Set(manyImages.filter((_, i) => i % 6 === p)).size, 15);
assert.ok(list(load(), 'teacher', Array.from({ length: 60 }, (_, i) => ['Y' + i, 'Uno'])).every(Boolean));
assert.deepEqual(list(load([]), 'student', [['A', 'B'], ['C', 'B']]), [undefined, undefined]);
const pair = [];
for (let i = 0; pair.length < 2; i++) if (select(current, 'Z' + i)['--course-image'] === select(current, 'Z0')['--course-image']) pair.push(['Z' + i, 'Ago-Dic 2026']);
const open = pair.map(([code, period]) => {
    const api = load(), values = new Map();
    api.PortalCourseColors.apply({ isConnected: true, style: { setProperty: (k, v) => values.set(k, v), removeProperty() {} } }, code, period);
    const images = list(api, 'student', pair);
    return [values.get('--course-image'), images[pair.findIndex(item => item[0] === code)]];
});
for (const [bannerImage, cardImage] of open) assert.equal(bannerImage, cardImage);
console.log(`PASS sin portadas repetidas por persona; con 9 cursos cambian ${moved} de ${total}.`);

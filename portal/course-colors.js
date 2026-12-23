(function () {
    "use strict";
    const palette = ["#286a87", "#5868a0", "#326f63", "#9b6539", "#824c74", "#586c83"];
    const siteBase = new URL("../", document.currentScript.src);
    const imageBase = new URL("images/", siteBase);
    const thumbBase = new URL("portal/course-thumbs/", siteBase);
    function localUrl(path, base) {
        try {
            const url = new URL(path, siteBase);
            return url.origin === siteBase.origin && url.href.startsWith(base.href) && !url.search && !url.hash ? url.href : null;
        } catch { return null; }
    }
    const covers = (Array.isArray(window.PortalCourseImages) ? window.PortalCourseImages : []).flatMap(entry => {
        if (!entry || typeof entry.src !== "string" || !entry.src.startsWith("images/")) return [];
        const url = localUrl(entry.src, imageBase);
        if (!url) return [];
        const position = /^\d{1,3}% \d{1,3}%$/.test(entry.position) ? entry.position : "50% 50%";
        // Sin copia chica, la tarjeta usa la fotografía original.
        const thumb = typeof entry.thumb === "string" && localUrl(entry.thumb, thumbBase) || url;
        return [{ id: entry.src, url, thumb, position }];
    });
    function hash(value) {
        let result = 2166136261;
        for (const char of value) result = Math.imul(result ^ char.codePointAt(0), 16777619);
        result = Math.imul(result ^ result >>> 16, 0x85ebca6b);
        result = Math.imul(result ^ result >>> 13, 0xc2b2ae35);
        return (result ^ result >>> 16) >>> 0;
    }
    const clean = value => String(value).trim().normalize("NFC");
    const courseKey = (code, period) => JSON.stringify([clean(code || "curso"), clean(period)]);
    // Orden de preferencia reproducible de cada clase: no depende del orden de
    // la lista ni cambia en cada recarga. La primera es su portada habitual.
    const rankings = new Map();
    function ranking(key) {
        if (!rankings.has(key)) {
            rankings.set(key, covers.map(cover => ({ cover, score: hash(key + "\u001f" + cover.id) }))
                .sort((a, b) => b.score - a.score || (a.cover.id < b.cover.id ? -1 : 1)));
        }
        return rankings.get(key);
    }
    // Portadas ya repartidas entre los cursos de la persona, por lista.
    const groups = new Map();
    let banner = null;
    function coverFor(key) {
        for (const chosen of groups.values()) if (chosen.has(key)) return chosen.get(key);
        return ranking(key)[0]?.cover;
    }
    function paint(element, key) {
        element.style.setProperty("--course-color", palette[hash(key) % palette.length]);
        const selected = coverFor(key);
        if (!selected) {
            element.style.removeProperty("--course-image");
            element.style.removeProperty("--course-thumb");
            element.style.removeProperty("--course-image-position");
            return;
        }
        element.style.setProperty("--course-image", 'url("' + selected.url + '")');
        element.style.setProperty("--course-thumb", 'url("' + selected.thumb + '")');
        element.style.setProperty("--course-image-position", selected.position);
    }
    function distribute(keys, previous) {
        // Al mostrar más cursos, los que ya estaban en pantalla no cambian.
        const chosen = previous && [...previous.keys()].every(key => keys.includes(key)) ? new Map(previous) : new Map();
        const taken = new Set(chosen.values());
        const pending = keys.filter(key => !chosen.has(key)).sort();
        // Si dos clases prefieren la misma portada, la conserva la de mayor
        // puntuación y la otra pasa a su siguiente opción libre.
        const holders = new Map(), next = new Map(), leftover = [], queue = [...pending];
        while (queue.length) {
            const key = queue.shift(), options = ranking(key);
            let position = next.get(key) || 0;
            while (position < options.length && taken.has(options[position].cover)) position++;
            if (position >= options.length) { leftover.push(key); continue; }
            next.set(key, position + 1);
            const { cover, score } = options[position], holder = holders.get(cover);
            if (!holder || score > holder.score) {
                holders.set(cover, { key, score });
                if (holder) queue.push(holder.key);
            } else queue.push(key);
        }
        for (const [cover, holder] of holders) chosen.set(holder.key, cover);
        // Con más clases que portadas, se evita repetir dentro del mismo periodo.
        const periodOf = key => JSON.parse(key)[1];
        for (const key of leftover.sort()) {
            const used = new Set([...chosen].filter(([other]) => periodOf(other) === periodOf(key)).map(([, cover]) => cover));
            const options = ranking(key);
            const option = options.find(item => !used.has(item.cover)) || options[0];
            if (option) chosen.set(key, option.cover);
        }
        return chosen;
    }
    function apply(element, code, period = "") {
        if (!element) return;
        banner = { element, key: courseKey(code, period) };
        paint(element, banner.key);
    }
    function applyList(name, items) {
        // La lista se vacía un momento al actualizar; se conserva el reparto.
        if (!items.length) return;
        const entries = items.map(item => ({ element: item.element, key: courseKey(item.code, item.period || "") }));
        const keys = [...new Set(entries.map(entry => entry.key))];
        const previous = groups.get(name);
        if (!previous || previous.size !== keys.length || keys.some(key => !previous.has(key))) {
            groups.set(name, distribute(keys, previous));
            // El curso abierto usa la misma portada que su tarjeta.
            if (banner?.element.isConnected) paint(banner.element, banner.key);
        }
        for (const entry of entries) paint(entry.element, entry.key);
    }
    window.PortalCourseColors = Object.freeze({ apply, applyList });
})();

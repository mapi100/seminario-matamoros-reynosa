(function () {
    "use strict";
    // Hoja carta del kárdex. Solo dibuja los datos recibidos: no consulta ni guarda nada.
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const WIDTH = 816, HEIGHT = 1056;
    const ORDINALS = ["PRIMER", "SEGUNDO", "TERCER", "CUARTO", "QUINTO", "SEXTO", "SÉPTIMO", "OCTAVO"];
    const ROMAN = ["I", "II", "III", "IV"];
    // Alto de renglón y letra en puntos. Se reducen solo si una etapa tiene más materias.
    const STAGES = {
        introductorio: { heading: "Curso Introductorio", row: 21, font: 9 },
        filosofia: { heading: "Instituto de Filosofía", area: "FILOSOFÍA", row: 12.6, font: 7.9 },
        teologia: { heading: "Instituto de Teología", area: "TEOLOGÍA", row: 9.4, font: 6.8 }
    };
    const FACES = ['400 14px "Kardex Cuerpo"', '600 14px "Kardex Cuerpo"', 'italic 700 14px "Kardex Cuerpo"', '700 20px "Kardex Titulo"'];
    const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    const UNITS = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
    const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];

    function el(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined && text !== null) node.textContent = String(text);
        if (className) node.className = className;
        return node;
    }
    function words(value) {
        if (value < 30) return UNITS[value];
        return TENS[Math.floor(value / 10)] + (value % 10 ? " y " + UNITS[value % 10] : "");
    }
    function dateWords(value) {
        const match = /^(20\d\d)-(\d\d)-(\d\d)$/.exec(value || "");
        if (!match) return null;
        const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
        if (month < 1 || month > 12 || day < 1 || day > new Date(year, month, 0).getDate()) return null;
        const days = day === 1 ? "al primer día" : "a los " + words(day).replace(/veintiuno$/, "veintiún").replace(/uno$/, "un") + " días";
        return days + " del mes de " + MONTHS[month - 1] + " de " + ("dos mil " + words(year - 2000)).trim();
    }
    function valid(d) {
        const text = value => typeof value === "string";
        return d?.version === 2 && uuid.test(d.student?.id) && text(d.student.full_name)
            && text(d.institution?.name) && text(d.institution.issue_place) && text(d.institution.secretary_general_name)
            && (d.stage === null || Object.hasOwn(STAGES, d.stage?.code) && text(d.stage.name) && Number.isInteger(d.stage.semesters))
            && Array.isArray(d.years) && d.years.every(y => text(y.name) && Array.isArray(y.years) && y.years.every(text))
            && Array.isArray(d.semesters) && d.semesters.length <= 8 && d.semesters.every((s, i) => s.semester === i + 1
                && Array.isArray(s.rows) && s.rows.length <= 200 && s.rows.every(r => text(r.name)
                    && (r.mark === null || /^(?:AC|100|[1-9]?\d)$/.test(r.mark))
                    && (r.frequency === null || Number.isFinite(r.frequency))))
            && Number.isInteger(d.stats?.completed) && d.stats.completed === d.semesters.length
            && (d.stats.average === null || Number.isFinite(d.stats.average) && d.stats.average >= 0 && d.stats.average <= 100);
    }

    // La aclaración entre paréntesis va en letra más pequeña, como en el formato original.
    function subject(name) {
        const line = el("span", null, "ks-fit");
        for (const part of name.split(/(\([^)]*\))/)) if (part) line.append(part[0] === "(" ? el("small", part) : part);
        return line;
    }
    function fitted(tag, text, className) {
        const box = el(tag, null, className);
        box.append(el("span", text, "ks-fit"));
        return box;
    }
    function datum(label, value) {
        const line = el("p", label + " ");
        line.append(el("b", value || ""));
        return line;
    }
    function semesterTable(stage, semester, count) {
        const table = el("table"), widths = el("colgroup"), head = el("thead"), title = el("tr"), columns = el("tr"), body = el("tbody");
        for (const name of ["", "ks-frequency", "ks-mark"]) widths.append(el("col", null, name));
        const year = stage.area ? ROMAN[Math.floor((semester.semester - 1) / 2)] + " DE " + stage.area : "CURSO INTRODUCTORIO";
        const heading = fitted("th", year + " • " + ORDINALS[semester.semester - 1] + " SEMESTRE");
        heading.colSpan = 3; heading.scope = "colgroup"; title.className = "ks-title"; title.append(heading);
        columns.className = "ks-columns";
        for (const label of ["ASIGNATURA", "FREC.", "CAL."]) { const cell = el("th", label); cell.scope = "col"; columns.append(cell); }
        head.append(title, columns);
        for (let i = 0; i < count; i++) {
            const row = semester.rows[i], line = el("tr"), name = el("td");
            if (row) name.append(subject(row.name));
            line.append(name, el("td", row?.frequency ?? ""), el("td", row?.mark ?? ""));
            body.append(line);
        }
        table.append(widths, head, body);
        return table;
    }
    function watermark() {
        const layer = el("div", null, "ks-watermark"), text = "SEMINARIO DE MATAMOROS-REYNOSA\u00a0 ".repeat(9);
        layer.setAttribute("aria-hidden", "true");
        for (let i = 0; i < 104; i++) layer.append(el("div", text));
        return layer;
    }
    function render(data, options = {}) {
        const stage = STAGES[data.stage?.code], student = data.student, sheet = el("article", null, "kardex-sheet");
        sheet.setAttribute("aria-label", "Kárdex de " + student.full_name);
        if (options.watermark) sheet.append(watermark());
        const crest = el("img", null, "ks-crest");
        crest.src = "../images/escudo_seminario_nuevo-Photoroom.png"; crest.alt = "Escudo del Seminario";
        const heading = el("div", null, "ks-heading");
        heading.append(fitted("p", data.institution.name, "ks-school"), el("p", "Secretaría General"), el("p", stage?.heading || ""));
        const name = el("p", [student.title, student.full_name].filter(Boolean).join(" "), "ks-name"), details = el("div", null, "ks-data");
        details.append(
            datum("Fecha de nacimiento:", student.birth_date ? student.birth_date.split("-").reverse().join("/") : ""),
            datum("Ingreso:", student.entered_on?.slice(0, 4)), datum("Matrícula:", student.student_number),
            datum("Parroquia:", student.parish), datum("Ciudad:", student.city), el("p", "Etapas:", "ks-stages"));
        for (const item of data.years) {
            const line = el("p", item.name + ":");
            line.append(el("br"), el("b", item.years.join(", ") || "\u00a0"));
            details.append(line);
        }
        sheet.append(crest, heading, el("div", null, "ks-photo"), name, details);

        const grid = el("div", null, "ks-grid"), semesters = data.semesters, counts = [];
        for (let i = 0; i < semesters.length; i += 2) counts.push(Math.max(1, semesters[i].rows.length, semesters[i + 1]?.rows.length || 0));
        if (stage) {
            // 544 pt entre el encabezado y la leyenda; se descuentan promedio y separaciones.
            const lines = counts.reduce((total, count) => total + count + 2, 0);
            const row = Math.min(stage.row, (518 - counts.length * 5) / Math.max(1, lines));
            const font = Math.min(stage.font, stage.font * row / stage.row);
            grid.style.setProperty("--ks-row", row.toFixed(2) + "pt");
            grid.style.setProperty("--ks-font", font.toFixed(2) + "pt");
            grid.style.setProperty("--ks-title", Math.min(font + 0.5, 7.9).toFixed(2) + "pt");
            grid.style.setProperty("--ks-column", Math.min(font, 7).toFixed(2) + "pt");
            grid.style.setProperty("--ks-average", Math.max(font, 7.6).toFixed(2) + "pt");
            semesters.forEach((semester, i) => grid.append(semesterTable(stage, semester, counts[Math.floor(i / 2)])));
        }
        if (semesters.length) {
            const average = el("p", "Promedio General", "ks-average");
            average.append(el("span", data.stats.average === null ? "" : data.stats.average.toFixed(2)));
            grid.append(average);
        }
        const place = data.institution.issue_place.trim().replace(/[\s.,]+$/, ""), when = dateWords(options.date || data.document_date);
        const signature = el("div", null, "ks-signature");
        signature.append(fitted("p", data.institution.secretary_general_name), el("p", "Secretario General"));
        sheet.append(grid, fitted("p", "Se expide el presente certificado de estudios original, en " + place + ", " + (when || "________") + ".", "ks-issued"), signature);
        return sheet;
    }
    // Un nombre largo se reduce para caber en su renglón; nunca se corta.
    function fit(sheet) {
        for (const line of sheet.querySelectorAll(".ks-fit")) {
            line.style.fontSize = "";
            const box = line.parentElement, style = getComputedStyle(box);
            const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            if (room > 0 && line.offsetWidth > room) line.style.fontSize = Math.max(35, Math.floor(room / line.offsetWidth * 985) / 10) + "%";
        }
    }
    async function ready() {
        try { await Promise.all(FACES.map(face => document.fonts.load(face, "Áñº"))); } catch { /* Sin la fuente se usa la del sistema. */ }
    }
    function preview(target, data, options) {
        const frame = el("div", null, "kardex-sheet-frame"), sheet = render(data, options);
        frame.append(sheet); target.replaceChildren(frame);
        const scale = () => {
            const ratio = frame.clientWidth / WIDTH;
            if (ratio > 0) { sheet.style.transform = "scale(" + ratio + ")"; frame.style.height = HEIGHT * ratio + "px"; fit(sheet); }
        };
        new ResizeObserver(scale).observe(frame);
        scale(); void ready().then(() => { if (frame.isConnected) scale(); });
    }
    // Se mide fuera de pantalla porque el contenedor de impresión permanece oculto.
    async function printable(data, options) {
        await ready();
        const holder = el("div", null, "kardex-sheet-measure"), sheet = render(data, options);
        holder.append(sheet); document.body.append(holder);
        try { fit(sheet); await sheet.querySelector("img").decode().catch(() => {}); }
        finally { sheet.remove(); holder.remove(); }
        return sheet;
    }
    window.PortalKardexSheet = Object.freeze({ valid, preview, printable, dateWords });
}());

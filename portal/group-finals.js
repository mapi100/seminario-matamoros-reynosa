(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const periodSelect = $("groupFinalPeriod");
    const groupSelect = $("groupFinalGroup");
    const failedFilter = $("failedGradesStatus");
    const scroll = $("groupFinalTable");
    const draftValues = new Map();
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const groupCode = /^(CI-[12]|[1-3]F-[1-6]|[1-4]T-[1-8])$/;
    const scale = window.PortalGradeScale;
    const extras = window.PortalExtraordinaryGrades;
    const minimum = scale.minimum * 10;
    let access, catalog, model, controller, dialog, detail, downloadUrl;
    const isFailedView = () => access?.view === "failed";
    const readRpc = () => isFailedView() ? "portal_failed_final_grades_read" : "portal_group_final_grades_read";
    let generation = 0, editing = false, busy = false, saving = false;

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function button(label, run, primary = false) {
        const b = node("button", label, "back-link" + (primary ? " control-create" : ""));
        b.type = "button";
        b.addEventListener("click", run);
        return b;
    }

    function status(text, type = "") {
        const target = $("groupFinalStatus");
        target.textContent = text;
        target.className = "control-message" + (type ? " " + type : "");
    }

    function errorText(error) {
        if (["PGRST202", "42883", "42P01"].includes(error?.code)) {
            return isFailedView() ? "Falta instalar la actualización de Reprobados en Supabase."
                : "Falta instalar la actualización de calificaciones por grupo en Supabase.";
        }
        if (["22023", "PT409"].includes(error?.code) && typeof error.message === "string") {
            return window.PortalTerms.seminarian(error.message);
        }
        return "No se confirmó la operación. Actualiza el grupo para comprobar las notas.";
    }

    async function rpc(name, args) {
        const current = new AbortController();
        controller = current;
        const timeout = window.setTimeout(() => current.abort(), 25000);
        try {
            const r = await window.PortalAuth.getClient().rpc(name, args).retry(false).abortSignal(current.signal);
            if (r.error) throw { ...r.error, status: r.status };
            return r.data;
        } finally {
            window.clearTimeout(timeout);
            if (controller === current) controller = undefined;
        }
    }

    function closeDialog() {
        if (dialog) {
            dialog.close();
            dialog.remove();
            dialog = undefined;
        }
    }

    function clearSheet() {
        closeDetail();
        model = undefined;
        editing = false;
        draftValues.clear();
        $("groupFinalSummary").replaceChildren();
        $("groupFinalNotice").hidden = true;
        $("groupFinalNotice").textContent = "";
        scroll.replaceChildren();
        scroll.hidden = true;
    }

    function leave() {
        generation++;
        access = undefined;
        controller?.abort();
        closeDialog();
        if (downloadUrl) URL.revokeObjectURL(downloadUrl);
        downloadUrl = undefined;
        catalog = undefined;
        busy = saving = false;
        clearSheet();
        periodSelect.replaceChildren();
        groupSelect.replaceChildren();
        failedFilter.value = "";
        status("");
        sync();
    }

    function checkAccess(error) {
        if (error?.code !== "42501" && ![401, 403].includes(error?.status)) return false;
        const onDenied = access?.onDenied;
        leave();
        onDenied?.(error);
        return true;
    }

    function snapshotModel(snapshot, period, group) {
        if (snapshot?.period_id !== period || snapshot.group_code !== group || !/^[a-f0-9]{32}$/.test(snapshot.token) ||
            !Array.isArray(snapshot.students) || snapshot.students.length > 500 ||
            !Array.isArray(snapshot.courses) || snapshot.courses.length > 100 ||
            snapshot.students.length * snapshot.courses.length > 10000 ||
            !Array.isArray(snapshot.cells) || snapshot.cells.length > snapshot.students.length * snapshot.courses.length ||
            !Number.isSafeInteger(snapshot.outside_count) || snapshot.outside_count < 0) {
            throw new Error("Grupo de calificaciones inválido");
        }

        const students = new Map();
        for (const student of snapshot.students) {
            if (!uuid.test(student.id) || students.has(student.id) || typeof student.name !== "string" ||
                typeof student.editable !== "boolean" ||
                (student.student_number !== null && typeof student.student_number !== "string")) throw new Error("Seminarista inválido");
            students.set(student.id, { ...student, cells: new Map() });
        }
        const courses = new Map();
        for (const course of snapshot.courses) {
            if (!uuid.test(course.id) || courses.has(course.id) || typeof course.name !== "string" ||
                typeof course.active !== "boolean") throw new Error("Materia inválida");
            courses.set(course.id, { ...course, scores: [] });
        }
        const cellIndex = new Map();
        for (const cell of snapshot.cells) {
            const student = students.get(cell.student_id);
            const course = courses.get(cell.course_id);
            if (!uuid.test(cell.enrollment_id) || cellIndex.has(cell.enrollment_id) || !student || !course ||
                student.cells.has(course.id) || (cell.score !== null && !scale.valid(cell.score)) ||
                cell.editable !== (student.editable && course.active) || typeof cell.requires_reason !== "boolean") {
                throw new Error("Calificación inválida");
            }
            if (Object.hasOwn(cell, "observation") && (typeof cell.observation !== "string" ||
                cell.observation.length > 2000 || !extras.scoreValid(cell.extra_score) ||
                (cell.extra_score !== null && !extras.eligible(cell.score)))) {
                throw new Error("Observación o extraordinario inválido");
            }
            student.cells.set(course.id, cell);
            cellIndex.set(cell.enrollment_id, { cell, student, course });
            course.scores.push(cell.score);
        }

        const rows = Array.from(students.values());
        for (const student of rows) {
            const scores = Array.from(student.cells.values(), cell => cell.score);
            student.average = scores.includes(null) || scores.length === 0 ? null : average(scores);
        }
        const complete = rows.map(student => student.average).filter(value => value !== null);
        const notes = Array.from(cellIndex.values(), row => row.cell.score);
        return {
            snapshot, students: rows, courses: Array.from(courses.values()), cells: cellIndex,
            average: complete.length ? average(complete.map(n => Math.round(n * 10))) : null,
            stats: counts(notes)
        };
    }

    function average(scores) {
        return scores.length ? Math.round(scores.reduce((sum, score) => sum + Math.round(score), 0) / scores.length) / 10 : null;
    }

    function counts(scores) {
        const published = scores.filter(score => score !== null);
        const passed = published.filter(score => score >= minimum).length;
        return {
            average: average(published), published: published.length, passed,
            failed: published.length - passed, pending: scores.length - published.length
        };
    }

    function parseCatalog(data, requestedPeriod, requestedGroup) {
        if (!data || !Array.isArray(data.periods) || !Array.isArray(data.groups) ||
            data.periods.some(p => !uuid.test(p.id) || typeof p.name !== "string") ||
            data.groups.some(g => !groupCode.test(g.code) || typeof g.stage !== "string") ||
            new Set(data.periods.map(p => p.id)).size !== data.periods.length ||
            new Set(data.groups.map(g => g.code)).size !== data.groups.length ||
            (data.period_id === null ? data.periods.length > 0 : !data.periods.some(p => p.id === data.period_id)) ||
            (requestedPeriod && data.period_id !== requestedPeriod) ||
            (requestedGroup && data.snapshot?.group_code !== requestedGroup)) throw new Error("Periodo inválido");
        if (!data.snapshot) {
            if (data.groups.length > 0) throw new Error("Falta seleccionar un grupo");
            return null;
        }
        if (!data.groups.some(g => g.code === data.snapshot.group_code)) throw new Error("Grupo inválido");
        return snapshotModel(data.snapshot, data.period_id, data.snapshot.group_code);
    }

    function failedModel(snapshot, period) {
        if (!snapshot || snapshot.period_id !== period || !/^[a-f0-9]{32}$/.test(snapshot.token) ||
            !Array.isArray(snapshot.cells)) throw new Error("Lista de reprobados inválida");
        const cells = new Map();
        for (const cell of snapshot.cells) {
            if (!cell || !uuid.test(cell.enrollment_id) || cells.has(cell.enrollment_id) ||
                !uuid.test(cell.student_id) || typeof cell.student_name !== "string" ||
                (cell.student_number !== null && typeof cell.student_number !== "string") ||
                (cell.course_id !== null && !uuid.test(cell.course_id)) || typeof cell.subject_name !== "string" ||
                (cell.group_code !== null && !groupCode.test(cell.group_code)) ||
                typeof cell.editable !== "boolean" || (cell.editable && !cell.course_id) ||
                !extras.eligible(cell.score) || !extras.scoreValid(cell.extra_score) ||
                typeof cell.observation !== "string" || cell.observation.length > 2000) {
                throw new Error("Final reprobada inválida");
            }
            cells.set(cell.enrollment_id, {
                cell: { ...cell, requires_reason: true },
                student: { id: cell.student_id, name: cell.student_name, student_number: cell.student_number },
                course: { id: cell.course_id, name: cell.subject_name }
            });
        }
        return { snapshot, cells };
    }

    function parseRead(data, period, group) {
        if (!isFailedView()) return parseCatalog(data, period, group);
        if (!Array.isArray(data?.periods) || data.periods.some(p => !uuid.test(p.id) || typeof p.name !== "string") ||
            (period && data.period_id !== period) ||
            (data.period_id === null ? data.periods.length > 0 : !data.periods.some(p => p.id === data.period_id))) {
            throw new Error("Periodo inválido");
        }
        return failedModel(data.snapshot, data.period_id);
    }

    function visibleFailures() {
        const selectedGroup = groupSelect.value;
        const filter = failedFilter.value;
        return [...(model?.cells.values() ?? [])].filter(({ cell }) => {
            if (selectedGroup && selectedGroup !== (cell.group_code ?? "unassigned")) return false;
            return !filter || (cell.extra_score >= minimum) === (filter === "accredited");
        });
    }

    function formatScore(value) {
        if (value === null) return "Pendiente";
        // No mostrar como aprobatoria una histórica inferior a 7 que redondea a 7.0.
        return value < minimum && Math.round(value) >= minimum
            ? (value / 10).toFixed(3).replace(/0$/, "") : scale.format(value);
    }

    function formatAverage(value) {
        return value === null ? "—" : value.toFixed(1);
    }

    function updateSelects() {
        const periods = catalog?.periods ?? [];
        const groups = catalog?.groups ?? [];
        const previousGroup = groupSelect.value;
        periodSelect.replaceChildren(...(periods.length
            ? periods.map(p => new Option(p.name, p.id)) : [new Option("Sin periodos", "")]));
        periodSelect.value = catalog?.period_id ?? "";
        if (isFailedView()) {
            const codes = new Set([...(model?.cells.values() ?? [])].map(({ cell }) => cell.group_code ?? "unassigned"));
            if (previousGroup) codes.add(previousGroup);
            const options = [...codes].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
            groupSelect.replaceChildren(new Option("Todos los grupos", ""), ...options.map(code =>
                new Option(code === "unassigned" ? "Sin grupo" : code, code)));
            groupSelect.value = previousGroup;
            return;
        }
        groupSelect.replaceChildren(...(groups.length
            ? groups.map(g => new Option(g.code + " · " + g.stage, g.code)) : [new Option("Sin grupos", "")]));
        groupSelect.value = model?.snapshot.group_code ?? groupSelect.options[0].value;
    }

    function canLeave() {
        return !saving && (draftValues.size === 0 || window.confirm("Hay notas sin publicar. ¿Deseas descartar esos cambios?"))
            && canDiscardDetail();
    }

    function detailChanged() {
        if (!detail?.cell.editable) return false;
        return $("groupFinalDetailNote").value !== detail.cell.observation ||
            Boolean(detail.input && (!detail.input.validity.valid || detail.input.value !== detail.original));
    }

    function canDiscardDetail() {
        return !detailChanged() || window.confirm("Hay cambios sin guardar en esta observación o extraordinario. ¿Deseas descartarlos?");
    }

    function closeDetail(focus = false) {
        if (detail) {
            detail.trigger.setAttribute("aria-expanded", "false");
            detail.trigger.closest("td").classList.remove("group-grade-detail-selected");
            if (focus) detail.trigger.focus();
        }
        detail = undefined;
        $("groupFinalDetail").hidden = true;
        $("groupFinalDetailNote").value = "";
        $("groupFinalDetailInput").replaceChildren();
        $("groupFinalDetailStatus").textContent = "";
    }

    function syncDetail() {
        if (!detail) return;
        const { input, cell, blocked } = detail;
        const locked = busy || blocked || !cell.editable;
        $("groupFinalDetailSave").disabled = locked || !detailChanged();
        $("groupFinalDetailSave").hidden = !cell.editable;
        $("groupFinalDetailNote").readOnly = locked;
        $("groupFinalDetailClose").disabled = busy;
        if (input) {
            input.disabled = locked;
            $("groupFinalDetailHint").textContent = input.valueAsNumber > scale.minimum
                ? "Se registrará 7.0" : "Máximo en boleta 7.0";
        }
    }

    function showDetail(cell, student, course, trigger) {
        if (busy || !canDiscardDetail()) return;
        const toggle = trigger === detail?.trigger;
        closeDetail(toggle);
        if (toggle) { sync(); return; }

        const eligible = extras.eligible(cell.score);
        const input = eligible ? extras.number("Extraordinario", cell.extra_score) : null;
        detail = { cell, trigger, input, original: input?.value };
        trigger.setAttribute("aria-expanded", "true");
        trigger.closest("td").classList.add("group-grade-detail-selected");
        $("groupFinalDetailTitle").textContent = eligible ? "Extraordinario y observaciones" : "Observaciones de la materia";
        $("groupFinalDetailTarget").textContent = student.name + " · " + course.name;
        $("groupFinalDetailOrdinary").textContent = formatScore(cell.score);
        $("groupFinalDetailOrdinary").classList.toggle("ordinary-grade-failed", eligible);
        $("groupFinalDetailNote").value = cell.observation;
        $("groupFinalDetailExtra").hidden = !eligible;
        if (input) {
            input.setAttribute("aria-describedby", "groupFinalDetailHint");
            $("groupFinalDetailInput").append(input);
            input.addEventListener("input", sync);
        }
        $("groupFinalDetail").hidden = false;
        sync();
        $("groupFinalDetailTitle").tabIndex = -1;
        $("groupFinalDetailTitle").focus({ preventScroll: true });
        $("groupFinalDetail").scrollIntoView({ block: "nearest" });
    }

    async function saveDetail() {
        if (!detailChanged() || busy || detail.blocked) return;
        const { cell, input } = detail;
        const note = $("groupFinalDetailNote").value.trim();
        const scope = selectedScope();
        const version = generation;
        const outcome = $("groupFinalDetailStatus");
        let score;
        try {
            score = input ? extras.value(input) : null;
        } catch (error) {
            outcome.className = "control-message error";
            outcome.textContent = error.message;
            input.focus();
            return;
        }
        busy = saving = true;
        sync();
        outcome.className = "control-message";
        outcome.textContent = "Guardando cambios…";
        try {
            const result = await rpc(isFailedView() ? "portal_failed_final_detail_save" : "portal_group_final_detail_save", {
                ...scope, p_token: model.snapshot.token, p_enrollment: cell.enrollment_id,
                p_extra_score: score, p_observation: note
            });
            if (generation !== version) return;
            const updated = isFailedView() ? failedModel(result.snapshot, scope.p_period)
                : snapshotModel(result.snapshot, scope.p_period, scope.p_group);
            const savedCell = updated.cells.get(cell.enrollment_id)?.cell;
            if (result.saved !== true || savedCell?.extra_score !== extras.registeredScore(score) ||
                savedCell.observation !== note || savedCell.score !== cell.score) throw new Error("Guardado sin confirmar");
            model = updated;
            draw();
            $("group-detail-" + cell.enrollment_id)?.focus({ preventScroll: true });
            status("Cambios guardados.", "success");
        } catch (error) {
            if (version !== generation || checkAccess(error)) return;
            detail.blocked = !["22023"].includes(error?.code);
            outcome.className = "control-message error";
            outcome.textContent = errorText(error);
        } finally {
            if (version === generation) {
                busy = saving = false;
                sync();
            }
        }
    }

    function selectedScope() {
        const p_period = periodSelect.value || null;
        return isFailedView() ? { p_period } : { p_period, p_group: groupSelect.value || null };
    }

    async function load(period = null, group = null) {
        if (!access || busy) return;
        const version = generation;
        busy = true;
        clearSheet();
        status("Cargando calificaciones finales…");
        sync();
        try {
            const args = isFailedView() ? { p_period: period } : { p_period: period, p_group: group };
            const data = await rpc(readRpc(), args);
            if (version !== generation) return;
            model = parseRead(data, period, group);
            catalog = data;
            updateSelects();
            draw();
            status(model && data.period_id ? "" : (data.period_id ? "Este periodo todavía no tiene grupos con seminaristas o materias." : "Todavía no hay periodos académicos."));
        } catch (error) {
            if (version !== generation || checkAccess(error)) return;
            if (!catalog && ["PGRST202", "42883", "42P01"].includes(error?.code)) access.onUnavailable?.();
            if (version === generation) {
                updateSelects();
                status(errorText(error), "error");
            }
        } finally {
            if (version === generation) {
                busy = false;
                sync();
            }
        }
    }

    function readChanges() {
        const changes = [];
        let invalid = false;
        for (const [id, value] of draftValues) {
            const item = model.cells.get(id);
            try {
                const score = draftScore(value, item.cell.score);
                if (score !== item.cell.score) changes.push({ ...item, score });
            } catch {
                invalid = true;
            }
        }
        return { changes, invalid };
    }

    function draftScore(value, previous) {
        return value === "" ? null : scale.toWire(value.replace(",", "."), previous);
    }

    function sync() {
        const group = model?.snapshot.group_code;
        periodSelect.disabled = busy || !catalog?.periods.length;
        $("groupFinalRefresh").disabled = busy;
        if (isFailedView()) {
            const entries = visibleFailures();
            groupSelect.disabled = busy || editing || detailChanged() || !model;
            failedFilter.disabled = groupSelect.disabled;
            $("groupFinalExcel").disabled = busy || editing || detailChanged() || !entries.length;
            $("groupFinalEdit").disabled = busy || editing || detailChanged() || !entries.some(({ cell }) => cell.editable);
        } else {
            groupSelect.disabled = busy || !catalog?.groups.length;
            $("groupFinalExcel").disabled = busy || editing || detailChanged() || !group || !model.students.length;
            $("groupFinalEdit").disabled = busy || editing || detailChanged() || !group || ![...model.cells.values()].some(({ cell }) => cell.editable);
        }
        $("groupFinalEdit").setAttribute("aria-pressed", String(editing));
        $("groupFinalEdit").textContent = editing ? "Editando finales" : "Editar finales";
        $("groupFinalReviewBar").hidden = !editing;
        $("groupFinalCancel").disabled = busy;
        const { changes, invalid } = readChanges();
        $("groupFinalDraftStatus").textContent = invalid ? "Corrige las notas marcadas. Usa valores de 0 a 10 con un decimal."
            : changes.length > 500 ? "Publica un máximo de 500 notas por vez."
            : changes.length ? changes.length + (changes.length === 1 ? " cambio sin publicar" : " cambios sin publicar")
            : "Captura una nota o borra el número para dejarla pendiente.";
        $("groupFinalReview").disabled = busy || !changes.length || changes.length > 500 || invalid;
        syncDetail();
    }

    function headingCell(text, scope) {
        const th = node("th", text);
        th.scope = scope;
        return th;
    }

    function editCell(td, cell, student, course) {
        const editor = node("span", null, "group-grade-editor");
        const input = node("input", null, "group-grade-input");
        input.type = "text";
        input.inputMode = "decimal";
        input.maxLength = 5;
        input.autocomplete = "off";
        input.spellcheck = false;
        input.placeholder = "Pendiente";
        input.setAttribute("aria-label", "Final de " + student.name + " en " + course.name);
        const original = cell.score === null ? "" : formatScore(cell.score);
        input.value = original;
        function changed() {
            let marked = false;
            let invalid = false;
            const text = input.value.trim();
            draftValues.delete(cell.enrollment_id);
            if (text !== original) {
                try { marked = draftScore(text, cell.score) !== cell.score; }
                catch { invalid = true; }
                if (marked || invalid) draftValues.set(cell.enrollment_id, text);
            }
            td.classList.toggle("group-grade-changed", marked);
            td.classList.toggle("group-grade-failed", !marked && !invalid && cell.score !== null && cell.score < minimum);
            input.setAttribute("aria-invalid", String(invalid));
            sync();
        }
        input.addEventListener("input", changed);
        input.addEventListener("blur", () => { if (!input.value.trim()) input.value = ""; });
        td.classList.add("group-grade-editable");
        td.classList.toggle("group-grade-failed", cell.score !== null && cell.score < minimum);
        editor.append(input);
        td.replaceChildren(editor);
    }

    function failedState(cell) {
        if (cell.extra_score === null) return { label: "Sin extraordinario", tone: "pending" };
        return cell.extra_score >= minimum
            ? { label: "Acreditada en extra", tone: "passed" }
            : { label: "Extra no acreditado", tone: "failed" };
    }

    function drawFailed() {
        const rows = visibleFailures();
        $("groupFinalSummary").replaceChildren(...[
            [new Set(rows.map(({ student }) => student.id)).size, "Seminaristas"],
            [rows.length, "Materias reprobadas"],
            [rows.filter(({ cell }) => cell.extra_score < minimum).length, "Aún no acreditadas"]
        ].map(([value, label]) => {
            const box = node("div");
            box.append(node("strong", value), node("span", label));
            return box;
        }));
        $("groupFinalNotice").textContent = rows.length ? "" : "No hay materias reprobadas para estos filtros.";
        $("groupFinalNotice").hidden = Boolean(rows.length);
        scroll.replaceChildren();
        scroll.hidden = !rows.length;
        if (!rows.length) return;

        const table = node("table", null, "failed-grades-table");
        const head = table.createTHead().insertRow();
        for (const label of ["Seminarista", "Grupo", "Materia", "Final ordinaria", "Extraordinario", "Estado"]) {
            head.append(headingCell(label, "col"));
        }
        const body = table.createTBody();
        for (const { cell, student, course } of rows) {
            const row = body.insertRow();
            const name = headingCell(student.name, "row");
            if (student.student_number || !cell.editable) {
                name.append(node("small", [student.student_number, cell.editable ? "" : "Solo lectura"].filter(Boolean).join(" · ")));
            }
            row.append(name, node("td", cell.group_code ?? "Sin grupo"), node("td", course.name));

            const ordinary = row.insertCell();
            if (editing && cell.editable) editCell(ordinary, cell, student, course);
            else ordinary.append(node("span", formatScore(cell.score), "ordinary-grade-failed"));

            const extra = row.insertCell();
            extra.append(node("span", cell.extra_score === null ? "—" : scale.format(cell.extra_score)));
            if (!editing) {
                const trigger = button(cell.editable ? "Editar" : "Ver", () => showDetail(cell, student, course, trigger));
                trigger.id = "group-detail-" + cell.enrollment_id;
                trigger.classList.add("failed-extra-action");
                trigger.setAttribute("aria-expanded", "false");
                trigger.setAttribute("aria-controls", "groupFinalDetail");
                trigger.setAttribute("aria-label", (cell.editable ? "Editar" : "Ver") + " extraordinario de " +
                    student.name + " en " + course.name);
                extra.append(trigger);
            }

            const result = failedState(cell);
            row.insertCell().append(node("span", result.label, "failed-status " + result.tone));
        }
        scroll.append(table);
    }

    function failedWorkbook(periodName) {
        const rows = [
            ["Materias reprobadas", periodName, groupSelect.selectedOptions[0].text, failedFilter.selectedOptions[0].text],
            ["Seminarista", "Matrícula", "Grupo", "Materia", "Final ordinaria", "Extraordinario", "Estado", "Observación"]
        ];
        for (const { cell, student, course } of visibleFailures()) {
            rows.push([student.name, student.student_number, cell.group_code ?? "Sin grupo", course.name,
                decimal(cell.score / 10, true), cell.extra_score === null ? null : decimal(cell.extra_score / 10, cell.extra_score < minimum),
                failedState(cell).label, cell.observation || null]);
        }
        return window.PortalGradeWorkbook.create([{ name: "Reprobados", rows, headingRow: 2, freezeColumns: 1,
            widths: [32, 16, 14, 34, 18, 18, 24, 54], wrapColumn: 7 }]);
    }

    function draw() {
        if (!model) return;
        closeDetail();
        if (isFailedView()) { drawFailed(); return; }
        const summary = $("groupFinalSummary");
        const notices = [];
        if (model.snapshot.outside_count > 0) {
            notices.push("Hay " + model.snapshot.outside_count + " inscripciones fuera de este grupo. Consúltalas en Por seminarista.");
        }
        if (model.students.some(s => !s.editable) || model.courses.some(c => !c.active)) {
            notices.push("Las cuentas y materias inactivas se muestran solo para consulta.");
        }
        if (Array.from(model.cells.values()).some(({ cell }) => cell.score !== null && cell.score < minimum && Math.round(cell.score) >= minimum)) {
            notices.push("Una nota histórica cercana a 7.0 se muestra con su precisión guardada.");
        }
        if (!model.students.length || !model.courses.length) {
            notices.push(!model.students.length ? "Todavía no hay seminaristas asignados a este grupo." : "Todavía no hay materias asignadas a este grupo.");
        }
        $("groupFinalNotice").textContent = notices.join(" ");
        $("groupFinalNotice").hidden = notices.length === 0;
        summary.replaceChildren(...[
            ["Seminaristas", model.students.length],
            ["Promedio grupal", formatAverage(model.average)],
            ["Notas pendientes", model.stats.pending]
        ].map(([label, value]) => {
            const box = node("div");
            box.append(node("span", label), node("strong", value));
            return box;
        }));
        if (!model.students.length) {
            scroll.hidden = true;
            return;
        }

        const table = node("table", null, "group-finals-table");
        table.style.minWidth = (269 + 94 * model.courses.length) + "px";
        const columns = node("colgroup");
        for (let i = 0; i < model.courses.length + 2; i++) columns.append(node("col"));
        table.append(columns);
        const head = table.createTHead().insertRow();
        head.append(headingCell("Seminarista", "col"));
        for (const course of model.courses) {
            const th = headingCell(course.name, "col");
            if (!course.active) th.append(node("small", "Inactiva"));
            head.append(th);
        }
        head.append(headingCell("Promedio", "col"));
        const body = table.createTBody();
        for (const student of model.students) {
            const row = body.insertRow();
            const name = headingCell(student.name, "row");
            if (student.student_number || !student.editable) name.append(node("small",
                [student.student_number, student.editable ? "" : "Solo lectura"].filter(Boolean).join(" · ")));
            row.append(name);
            for (const course of model.courses) {
                const td = row.insertCell();
                const cell = student.cells.get(course.id);
                if (!cell) {
                    td.className = "group-grade-none";
                    td.textContent = "—";
                    td.title = "Sin inscripción activa";
                } else if (editing && cell.editable) {
                    editCell(td, cell, student, course);
                } else if (cell.score === null) {
                    td.className = "group-grade-pending";
                    td.append(node("span", "Pendiente"));
                } else {
                    td.classList.toggle("group-grade-failed", cell.score < minimum);
                    td.textContent = formatScore(cell.score);
                }
                if (cell && !editing && Object.hasOwn(cell, "observation")) {
                    const trigger = button("", () => showDetail(cell, student, course, trigger));
                    trigger.id = "group-detail-" + cell.enrollment_id;
                    trigger.className = "group-grade-detail-toggle";
                    trigger.dataset.noted = String(Boolean(cell.observation) || cell.extra_score !== null);
                    trigger.setAttribute("aria-expanded", "false");
                    trigger.setAttribute("aria-controls", "groupFinalDetail");
                    trigger.setAttribute("aria-label", "Ver observaciones de " + student.name + " en " + course.name);
                    trigger.title = "Ver observaciones";
                    if (cell.extra_score !== null) trigger.title += " · Extra " + scale.format(cell.extra_score);
                    trigger.append(node("span", null, "group-grade-detail-icon"));
                    td.append(trigger);
                }
            }
            row.insertCell().textContent = formatAverage(student.average);
        }
        scroll.replaceChildren(table);
        scroll.hidden = false;
    }

    function setEditing(value) {
        draftValues.clear();
        editing = value;
        status("");
        draw();
        sync();
        if (value) scroll.querySelector("input")?.focus();
    }

    function review() {
        const { changes, invalid } = readChanges();
        if (!editing || invalid || changes.length < 1 || changes.length > 500 || busy || dialog) return;
        const version = generation;
        const snapshot = model.snapshot;
        const d = node("dialog", null, "learning-dialog group-finals-dialog");
        dialog = d;
        const title = node("h2", "Confirmar calificaciones finales");
        title.id = "groupFinalConfirmTitle";
        d.setAttribute("aria-labelledby", title.id);
        const list = node("ul", null, "group-finals-changes");
        for (const { student, course, cell, score } of changes) {
            const li = node("li");
            li.append(node("strong", student.name), node("span", " · " + course.name + " · " + formatScore(cell.score) + " → " + formatScore(score)));
            list.append(li);
        }
        const hasPending = changes.some(({ score }) => score === null);
        const needsReason = changes.some(({ cell, score }) => score !== null && cell.requires_reason);
        const reasonLabel = node("label", needsReason ? "Motivo de la captura o corrección" : "Motivo (opcional)", "group-finals-reason");
        const reason = node("textarea");
        reason.maxLength = 1000;
        reason.rows = 2;
        reason.autocomplete = "off";
        if (needsReason) {
            reason.required = true;
            reason.minLength = 10;
            reason.placeholder = "Escribe al menos 10 caracteres.";
        }
        reasonLabel.append(reason);
        const confirmed = node("input");
        confirmed.type = "checkbox";
        const confirmLabel = node("label", null, "school-confirm");
        confirmLabel.append(confirmed, node("span", "He revisado estas notas y confirmo su publicación."));
        const notice = node("p", "", "control-message");
        notice.setAttribute("role", "status");
        const actions = node("div", null, "group-finals-actions");
        let needsRefresh = false;
        const cancel = button("Volver", dismiss);
        const submitText = hasPending
            ? changes.length === 1 ? "Confirmar cambio" : "Confirmar cambios"
            : "Publicar " + changes.length + (changes.length === 1 ? " final" : " finales");
        const submit = button(submitText, () => void publish(), true);
        function syncDialog() {
            submit.disabled = busy || needsRefresh || (!hasPending && !confirmed.checked) ||
                (needsReason && reason.value.trim().length < 10);
            confirmed.disabled = reason.disabled = busy || needsRefresh;
            cancel.disabled = busy;
        }
        function dismiss() {
            if (busy) return;
            closeDialog();
            if (needsRefresh) void load(snapshot.period_id, snapshot.group_code);
            else $("groupFinalReview").focus();
        }
        confirmed.addEventListener("change", syncDialog);
        reason.addEventListener("input", syncDialog);
        const periodName = catalog.periods.find(p => p.id === snapshot.period_id).name;
        actions.append(cancel, submit);
        d.append(title, node("p", isFailedView() ? periodName : snapshot.group_code + " · " + periodName), list);
        if (!hasPending || needsReason) d.append(reasonLabel);
        if (!hasPending) d.append(confirmLabel);
        d.append(notice, actions);
        d.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
        document.body.append(d);
        syncDialog();
        d.showModal();

        async function publish() {
            if (version !== generation || busy || submit.disabled) return;
            busy = saving = true;
            sync();
            syncDialog();
            notice.className = "control-message";
            notice.textContent = "Guardando cambios en las calificaciones finales…";
            try {
                const result = await rpc(isFailedView() ? "portal_failed_final_grades_save" : "portal_group_final_grades_save", {
                    ...selectedScope(), p_token: snapshot.token,
                    p_items: changes.map(({ cell, score }) => ({ enrollment_id: cell.enrollment_id, score })),
                    p_reason: reason.value.trim(), p_confirmed: true
                });
                if (version !== generation || d !== dialog) return;
                if (result?.saved !== true || result.changed !== changes.length) throw new Error("Publicación sin confirmar");
                const updated = isFailedView() ? failedModel(result.snapshot, snapshot.period_id)
                    : snapshotModel(result.snapshot, snapshot.period_id, snapshot.group_code);
                if (changes.some(({ cell, score }) => {
                    const saved = updated.cells.get(cell.enrollment_id)?.cell;
                    if (isFailedView() && (score === null || score >= minimum)) return Boolean(saved);
                    return saved?.score !== score;
                })) {
                    throw new Error("Calificación publicada sin confirmar");
                }
                model = updated;
                if (isFailedView()) updateSelects();
                closeDialog();
                setEditing(false);
                const savedText = hasPending
                    ? "Cambios guardados en las calificaciones finales."
                    : changes.length === 1 ? "Calificación final publicada." : "Calificaciones finales publicadas.";
                status(savedText, "success");
            } catch (error) {
                if (version !== generation || checkAccess(error)) return;
                needsRefresh = true;
                cancel.textContent = "Cerrar y actualizar";
                notice.className = "control-message error";
                notice.textContent = errorText(error);
            } finally {
                if (version === generation) {
                    busy = saving = false;
                    sync();
                    if (d === dialog) syncDialog();
                    else $("groupFinalEdit").focus();
                }
            }
        }
    }

    function decimal(value, failed = false) {
        return value === null ? "Pendiente" : { decimal: value, failed };
    }

    function workbook(periodName) {
        const group = model.snapshot.group_code;
        const gradeRows = [
            ["Calificaciones finales", periodName, group],
            ["Escala", 10, "Mínima aprobatoria", decimal(scale.minimum)],
            ["Seminarista", "Matrícula", ...model.courses.map(c => c.name), "Promedio semestral"]
        ];
        for (const student of model.students) {
            const grades = model.courses.map(course => {
                const cell = student.cells.get(course.id);
                return cell ? decimal(cell.score === null ? null : Number(formatScore(cell.score)), cell.score !== null && cell.score < minimum) : "Sin inscripción";
            });
            gradeRows.push([student.name, student.student_number, ...grades, decimal(student.average)]);
        }
        const summary = [
            ["Estadísticas de finales", periodName, group],
            ["Seminaristas", model.students.length],
            ["Promedio grupal", decimal(model.average)],
            ["Publicadas", model.stats.published],
            ["Aprobadas", model.stats.passed],
            ["Reprobadas", model.stats.failed],
            ["Pendientes", model.stats.pending],
            ["El promedio grupal usa los promedios semestrales completos."],
            [],
            ["Materia", "Promedio", "Publicadas", "Aprobadas", "Reprobadas", "Pendientes"]
        ];
        for (const course of model.courses) {
            const stats = counts(course.scores);
            summary.push([course.name, decimal(stats.average), stats.published, stats.passed, stats.failed, stats.pending]);
        }
        const sheets = [
            { name: "Calificaciones", rows: gradeRows, headingRow: 3, freezeColumns: 2, widths: [36, 18, ...model.courses.map(() => 24), 20] },
            { name: "Estadísticas", rows: summary, headingRow: 10, widths: [46, 18, 14, 14, 14, 14] }
        ];
        if (Array.from(model.cells.values()).some(({ cell }) => Object.hasOwn(cell, "observation"))) {
            const rows = [
                ["Extraordinarios y observaciones", periodName, group],
                ["Seminarista", "Matrícula", "Materia", "Ordinaria", "Extraordinario", "Observación"]
            ];
            for (const student of model.students) {
                for (const course of model.courses) {
                    const cell = student.cells.get(course.id);
                    if (!cell?.observation && cell?.extra_score == null) continue;
                    const score = cell.score === null ? null : Number(formatScore(cell.score));
                    rows.push([student.name, student.student_number, course.name, decimal(score, extras.eligible(cell.score)),
                        cell.extra_score === null ? null : decimal(cell.extra_score / 10, cell.extra_score < minimum),
                        cell.observation]);
                }
            }
            sheets.push({ name: "Extraordinarios y observaciones", rows, headingRow: 2, freezeColumns: 1,
                widths: [36, 18, 36, 14, 17, 70], wrapColumn: 5 });
        }
        return window.PortalGradeWorkbook.create(sheets);
    }

    async function exportExcel() {
        if (!model || editing || busy || detailChanged()) return;
        const version = generation;
        const scope = selectedScope();
        busy = true;
        sync();
        status("Preparando el Excel con las finales publicadas…");
        try {
            const data = await rpc(readRpc(), scope);
            if (version !== generation) return;
            model = parseRead(data, scope.p_period, scope.p_group);
            catalog = data;
            updateSelects();
            draw();
            if (isFailedView() ? !visibleFailures().length : !model.students.length) {
                status(isFailedView() ? "No hay finales reprobadas para exportar." : "Este grupo todavía no tiene seminaristas para exportar.");
                return;
            }
            const period = catalog.periods.find(p => p.id === scope.p_period).name;
            const filename = (isFailedView() ? period : scope.p_group + "_" + period).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_-]+/gi, "_");
            const file = isFailedView() ? failedWorkbook(period) : workbook(period);
            if (downloadUrl) URL.revokeObjectURL(downloadUrl);
            const url = URL.createObjectURL(file);
            downloadUrl = url;
            const a = node("a");
            a.href = url;
            a.download = (isFailedView() ? "Reprobados_" : "Calificaciones_") + filename + ".xlsx";
            document.body.append(a);
            a.click();
            a.remove();
            window.setTimeout(() => {
                if (downloadUrl === url) {
                    URL.revokeObjectURL(url);
                    downloadUrl = undefined;
                }
            }, 3000);
            status(isFailedView() ? "Excel preparado con los resultados filtrados." : "Excel preparado con las notas publicadas y las estadísticas del grupo.", "success");
        } catch (error) {
            if (version === generation && !checkAccess(error)) status(errorText(error), "error");
        } finally {
            if (version === generation) {
                busy = false;
                sync();
            }
        }
    }

    periodSelect.addEventListener("change", () => {
        if (!canLeave()) { updateSelects(); return; }
        if (isFailedView()) groupSelect.value = "";
        void load(periodSelect.value);
    });
    groupSelect.addEventListener("change", () => {
        if (isFailedView()) { draw(); sync(); return; }
        if (canLeave()) void load(periodSelect.value, groupSelect.value);
        else updateSelects();
    });
    failedFilter.addEventListener("change", () => { draw(); sync(); });
    $("groupFinalRefresh").addEventListener("click", () => {
        if (canLeave()) {
            const scope = selectedScope();
            void load(scope.p_period, scope.p_group);
        }
    });
    $("groupFinalEdit").addEventListener("click", () => setEditing(true));
    $("groupFinalCancel").addEventListener("click", () => { if (canLeave()) setEditing(false); });
    $("groupFinalReview").addEventListener("click", review);
    $("groupFinalExcel").addEventListener("click", () => void exportExcel());
    $("groupFinalDetailNote").addEventListener("input", sync);
    $("groupFinalDetailForm").addEventListener("submit", event => { event.preventDefault(); void saveDetail(); });
    $("groupFinalDetailClose").addEventListener("click", () => {
        if (canDiscardDetail()) { closeDetail(true); sync(); }
    });
    window.addEventListener("beforeunload", event => {
        if (saving || draftValues.size > 0 || detailChanged()) {
            event.preventDefault();
            event.returnValue = "";
        }
    });

    window.PortalGroupFinals = Object.freeze({
        open(options) {
            leave();
            access = options;
            $("failedGradesIntro").hidden = $("failedGradesFilter").hidden = !isFailedView();
            $("groupFinalGrades").setAttribute("aria-label", isFailedView() ? "Materias reprobadas" : "Calificaciones finales por grupo");
            void load(options.period);
        },
        period() { return catalog?.period_id ?? null; },
        leave,
        canLeave
    });
}());

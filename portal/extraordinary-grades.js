(function () {
    "use strict";

    const scale = window.PortalGradeScale;
    const ceiling = scale.minimum * 10;
    const tokenPattern = /^[a-f0-9]{32}$/;
    const eligible = score => scale.valid(score) && score < ceiling;
    const registeredScore = score => score === null ? null : Math.min(score, ceiling);
    const scoreValid = score => score === null || Number.isInteger(score) && score >= 0 && score <= ceiling;

    function number(label, score) {
        const input = document.createElement("input");
        input.type = "number";
        input.min = "0";
        input.max = "10";
        input.step = "0.1";
        input.inputMode = "decimal";
        input.autocomplete = "off";
        input.value = score === null ? "" : scale.format(score);
        input.placeholder = "—";
        input.setAttribute("aria-label", label);
        return input;
    }

    function value(input) {
        if (!input.validity.valid) throw new Error("Escribe una calificación de 0 a 10 con un decimal.");
        return input.value === "" ? null : scale.toWire(input.value);
    }

    function course(ctx, students, onChange = () => {}) {
        const fields = [];
        let refreshNeeded = false;
        const changed = field => field.input.value !==
            (field.student.extra_score === null ? "" : scale.format(field.student.extra_score)) ||
            !field.input.validity.valid;
        const canEdit = student => eligible(student.final_score) && tokenPattern.test(student.extra_token) &&
            scoreValid(student.extra_score);
        const available = students.some(student => Object.hasOwn(student, "extra_token"));
        function addCell(row, ordinary, student) {
            if (!available) return;
            const cell = row.insertCell();
            cell.className = "course-extraordinary-cell";
            ordinary.classList.toggle("ordinary-grade-failed", eligible(student.final_score));
            if (!canEdit(student)) {
                cell.textContent = "—";
                return;
            }

            const input = number("Nota del examen extraordinario de " + student.name, student.extra_score);
            const hint = document.createElement("small");
            hint.id = "extraordinary-" + student.enrollment_id;
            hint.setAttribute("aria-live", "polite");
            input.setAttribute("aria-describedby", hint.id);
            fields.push({ student, input });
            cell.append(input, hint);
            input.addEventListener("input", () => {
                try {
                    const score = value(input);
                    hint.textContent = score > ceiling ? "Se registrará " + scale.format(ceiling) : "";
                } catch {
                    hint.textContent = "Escribe una nota de 0 a 10.";
                }
                onChange();
            });
        }

        function addActions(after, actions) {
            if (!fields.length) return;
            const help = document.createElement("p");
            help.className = "learning-meta";
            help.textContent = "La boleta registra un máximo de 7.0 en Extra.";
            const button = document.createElement("button");
            button.type = "button";
            button.className = "back-link course-extraordinary-save";
            button.textContent = "Guardar extraordinarios";
            const status = document.createElement("p");
            status.className = "learning-status";
            status.setAttribute("role", "status");
            after.after(help);
            actions.append(button);
            actions.after(status);
            let saving = false;
            const sync = () => { button.disabled = saving || refreshNeeded || !fields.some(changed); };
            for (const { input } of fields) input.addEventListener("input", sync);
            sync();

            button.addEventListener("click", async () => {
                if (saving || button.disabled) return;
                const selected = fields.filter(changed);
                if (selected.some(({ input }) => !input.reportValidity())) return;
                let items;
                try {
                    items = selected.map(({ input, student }) => ({
                        enrollment_id: student.enrollment_id, score: value(input), token: student.extra_token
                    }));
                } catch (error) {
                    status.className = "learning-status error";
                    status.textContent = error.message;
                    return;
                }
                saving = true;
                sync();
                for (const { input } of fields) input.disabled = true;
                status.className = "learning-status";
                status.textContent = "Guardando extraordinarios…";
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 25000);
                try {
                    const result = await window.PortalAuth.getClient().rpc("portal_course_extraordinary_save", {
                        p_course: ctx.courseId, p_items: items
                    }).retry(false).abortSignal(controller.signal);
                    if (!button.isConnected) return;
                    if (result.error) throw { ...result.error, status: result.status };
                    const rows = result.data?.items;
                    if (result.data?.saved !== true || !Array.isArray(rows) || rows.length !== items.length ||
                        items.some((item, index) => rows[index]?.enrollment_id !== item.enrollment_id ||
                            rows[index].score !== registeredScore(item.score) || !tokenPattern.test(rows[index].token))) {
                        throw new Error("Guardado sin confirmar");
                    }
                    selected.forEach(({ student, input }, index) => {
                        Object.assign(student, { extra_score: rows[index].score, extra_token: rows[index].token });
                        input.value = student.extra_score === null ? "" : scale.format(student.extra_score);
                        input.dispatchEvent(new Event("input"));
                    });
                    status.className = "learning-status success";
                    status.textContent = "Extraordinarios guardados.";
                } catch (error) {
                    if (!button.isConnected || ctx.onUnauthorized(error)) return;
                    refreshNeeded = error?.code !== "22023";
                    status.className = "learning-status error";
                    status.textContent = refreshNeeded ? "Actualiza el libro para comprobar los extraordinarios antes de seguir."
                        : window.PortalTerms.seminarian(error.message);
                } finally {
                    clearTimeout(timeout);
                    saving = false;
                    for (const { input } of fields) input.disabled = refreshNeeded;
                    sync();
                }
            });
        }

        function pending() {
            return refreshNeeded ? [] : fields.filter(changed).map(({ student, input }) => [student.enrollment_id, input]);
        }
        function restore(id, text) {
            const input = fields.find(field => field.student.enrollment_id === id)?.input;
            if (!input) return;
            input.value = text;
            input.dispatchEvent(new Event("input"));
        }

        return { available, hasEligible: students.some(canEdit), addCell, addActions, pending, restore };
    }

    window.PortalExtraordinaryGrades = Object.freeze({ eligible, scoreValid, registeredScore, value, number, course });
}());

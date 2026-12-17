(function () {
    "use strict";

    const section = document.getElementById("teachingSection");
    const position = document.createComment("Cursos docentes");
    section.before(position);
    const link = document.getElementById("teachingLink");
    const status = document.getElementById("teachingStatus");
    const list = document.getElementById("teachingList");
    const retry = document.getElementById("teachingRetry");
    const more = document.getElementById("teachingMore");
    const roster = document.getElementById("rosterSection");
    const rosterTitle = document.getElementById("rosterTitle");
    const rosterPeriod = document.getElementById("rosterPeriod");
    const rosterStatus = document.getElementById("rosterStatus");
    const rosterList = document.getElementById("rosterList");
    const rosterRetry = document.getElementById("rosterRetry");
    const rosterMore = document.getElementById("rosterMore");
    const pageSize = 20;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let version = 0;
    let rosterVersion = 0;
    let controller;
    let rosterController;
    let loading = false;
    let rosterLoading = false;
    let offset = 0;
    let rosterOffset = 0;
    let activeCourse;
    let activeButton;
    let recheckAccess;
    let professorId;
    const shownStudents = new Set();

    function clearRoster() {
        rosterVersion += 1;
        window.PortalGradeEditor?.clear();
        rosterController?.abort();
        rosterController = undefined;
        rosterLoading = false;
        rosterOffset = 0;
        activeCourse = undefined;
        activeButton = undefined;
        shownStudents.clear();
        roster.hidden = true;
        roster.setAttribute("aria-busy", "false");
        rosterTitle.textContent = "";
        rosterPeriod.textContent = "";
        rosterStatus.textContent = "";
        rosterStatus.className = "teaching-status";
        rosterList.replaceChildren();
        rosterRetry.hidden = true;
        rosterMore.hidden = true;
        for (const button of list.querySelectorAll(".teaching-open")) {
            button.setAttribute("aria-expanded", "false");
        }
    }

    function clear() {
        version += 1;
        controller?.abort();
        controller = undefined;
        loading = false;
        offset = 0;
        recheckAccess = undefined;
        professorId = undefined;
        clearRoster();
        position.after(section);
        section.dataset.screen = "inicio materias-asignadas";
        document.getElementById("teacherHeading").textContent = "Mis cursos";
        document.getElementById("teachingIntro").textContent = "Organiza los contenidos, las tareas y el seguimiento de tus seminaristas.";
        section.hidden = true;
        document.getElementById("teacherCount").textContent = "";
        link.hidden = true;
        section.setAttribute("aria-busy", "false");
        list.replaceChildren();
        status.textContent = "";
        status.className = "teaching-status";
        retry.hidden = true;
        more.hidden = true;
    }

    function courseCard(course) {
        if (
            !course || typeof course.id !== "string" || !uuid.test(course.id) ||
            !course.subjects || !course.academic_periods ||
            ![course.subjects.code, course.subjects.name, course.academic_periods.name]
                .every(value => typeof value === "string" && value.trim())
        ) throw new Error("Asignación incompleta");

        const item = document.createElement("li");
        item.className = "teaching-card";
        for (const [tag, className, text] of [
            ["span", "teaching-code", course.subjects.code],
            ["h3", "teaching-name", course.subjects.name],
            ["p", "teaching-period", course.academic_periods.name]
        ]) {
            const element = document.createElement(tag);
            element.className = className;
            element.textContent = text;
            item.append(element);
            if (className === "teaching-code") window.PortalCourseGroups?.bind(element, course.subjects.code, course.academic_periods.name);
        }
        const button = document.createElement("button");
        button.type = "button";
        if (document.body.dataset.portalRole === "professor") {
            const meta = document.createElement("div");
            meta.className = "teaching-meta";
            meta.append(item.querySelector(".teaching-code"), item.querySelector(".teaching-period"));
            item.prepend(meta);
        }
        button.className = "back-link teaching-open";
        button.textContent = "Ver seminaristas";
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", "rosterSection");
        button.setAttribute("aria-label", "Ver seminaristas de " + course.subjects.name + ", " + course.academic_periods.name);
        button.addEventListener("click", function () {
            if (section.hidden) return;
            clearRoster();
            activeCourse = course;
            activeButton = button;
            button.setAttribute("aria-expanded", "true");
            rosterTitle.textContent = "Seminaristas de " + course.subjects.name;
            rosterPeriod.textContent = course.academic_periods.name;
            roster.hidden = false;
            void loadRoster();
            roster.scrollIntoView({ block: "nearest" });
        });
        const enter = document.createElement("button");
        enter.type = "button";
        enter.className = "course-enter";
        enter.textContent = "Entrar al curso";
        enter.setAttribute("aria-label", "Entrar al curso " + course.subjects.name + ", " + course.academic_periods.name);
        enter.addEventListener("click", function () {
            if (section.hidden) return;
            if (window.PortalLearning) window.PortalLearning.openByCard({ code: course.subjects.code, period: course.academic_periods.name });
            else status.textContent = "El aula no está disponible. Recarga la página para reintentar.";
        });
        item.append(enter, button);
        return item;
    }

    async function loadCourses() {
        if (loading || section.hidden) return;
        const operation = version;
        controller = new AbortController();
        loading = true;
        section.setAttribute("aria-busy", "true");
        more.disabled = true;
        retry.hidden = true;
        status.className = "teaching-status";
        status.textContent = offset ? "Cargando más materias…" : "Cargando tus materias asignadas…";
        try {
            const { data, error } = await window.PortalAuth.getClient()
                .from("teaching_assignments")
                .select("id, subjects(code, name), academic_periods(name, starts_on, ends_on)")
                // La consulta personal también debe filtrar al titular cuando
                // la cuenta tiene acceso administrativo a otras materias.
                .eq("professor_id", professorId)
                .eq("active", true)
                .order("created_at", { ascending: false })
                .order("id", { ascending: true })
                .range(offset, offset + pageSize)
                .abortSignal(controller.signal);
            if (operation !== version || section.hidden) return;
            if (error) throw error;
            if (!Array.isArray(data)) throw new Error("Respuesta de asignaciones inválida");
            const cards = data.slice(0, pageSize).map(courseCard);
            list.append(...cards);
            offset += cards.length;
            more.hidden = data.length <= pageSize;
            if (offset && document.body.dataset.portalRole === "professor") status.textContent = "";
            else status.textContent = offset
                ? offset + (offset === 1 ? " materia asignada mostrada." : " materias asignadas mostradas.")
                : "Todavía no tienes materias asignadas.";
        } catch {
            if (operation !== version || section.hidden) return;
            // Un error puede significar que cambiaron las asignaciones; retirar
            // también el listado de seminaristas que hubiera quedado abierto.
            clearRoster();
            status.className = "teaching-status error";
            status.textContent = "No fue posible consultar tus materias asignadas. Comprueba tu conexión y vuelve a intentarlo.";
            retry.hidden = false;
            more.hidden = true;
        } finally {
            if (operation === version) {
                loading = false;
                section.setAttribute("aria-busy", "false");
                more.disabled = false;
            }
        }
    }

    async function loadRoster() {
        if (rosterLoading || section.hidden || roster.hidden || !activeCourse) return;
        const operation = ++rosterVersion;
        const sessionVersion = version;
        rosterController = new AbortController();
        rosterLoading = true;
        roster.setAttribute("aria-busy", "true");
        rosterMore.disabled = true;
        rosterRetry.hidden = true;
        rosterStatus.className = "teaching-status";
        rosterStatus.textContent = rosterOffset ? "Cargando más seminaristas…" : "Cargando seminaristas…";
        try {
            // RPC de solo lectura: PostgreSQL vuelve a comprobar que el profesor
            // está activo y tiene esta materia y periodo asignados.
            const { data, error } = await window.PortalAuth.getClient()
                .rpc("get_teaching_roster", {
                    p_assignment_id: activeCourse.id,
                    p_offset: rosterOffset,
                    p_limit: pageSize + 1
                })
                .abortSignal(rosterController.signal);
            if (operation !== rosterVersion || sessionVersion !== version || roster.hidden) return;
            if (error) throw error;
            if (!Array.isArray(data)) throw new Error("Respuesta de seminaristas inválida");
            const students = data.slice(0, pageSize);
            const pageIds = new Set();
            const items = students.map(student => {
                if (
                    !student || typeof student.enrollment_id !== "string" || !uuid.test(student.enrollment_id) ||
                    typeof student.student_name !== "string" || !student.student_name.trim() ||
                    shownStudents.has(student.enrollment_id) || pageIds.has(student.enrollment_id)
                ) throw new Error("Seminarista inválido");
                pageIds.add(student.enrollment_id);
                const item = document.createElement("li");
                item.className = "roster-row";
                const name = document.createElement("span");
                name.className = "roster-student";
                name.textContent = student.student_name;
                window.PortalAvatars?.bind(name,student.enrollment_id,"enrollment");
                const button = document.createElement("button");
                button.type = "button";
                button.className = "back-link grade-open";
                button.textContent = "Calificar";
                const selectedCourse = activeCourse;
                button.setAttribute("aria-label", "Calificar al grupo de " + selectedCourse.subjects.name + " desde " + student.student_name);
                button.addEventListener("click", async function () {
                    if (section.hidden || roster.hidden || activeCourse !== selectedCourse) return;
                    const opened = await window.PortalLearning?.openByCard({
                        code: selectedCourse.subjects.code,
                        period: selectedCourse.academic_periods.name
                    }, "finales");
                    if (!opened && activeCourse === selectedCourse && !roster.hidden) {
                        rosterStatus.textContent = "No fue posible abrir las finales de esta materia. Actualiza tus cursos y vuelve a intentarlo.";
                    }
                });
                item.append(name, button);
                return item;
            });
            rosterList.append(...items);
            for (const id of pageIds) shownStudents.add(id);
            rosterOffset += items.length;
            rosterMore.hidden = data.length <= pageSize;
            if (rosterOffset && document.body.dataset.portalRole === "professor") {
                rosterStatus.textContent = rosterOffset + (rosterOffset === 1 ? " seminarista" : " seminaristas");
            } else rosterStatus.textContent = rosterOffset
                ? rosterOffset + (rosterOffset === 1 ? " seminarista mostrado." : " seminaristas mostrados.")
                : "No hay seminaristas activos inscritos en esta materia y periodo.";
        } catch {
            if (operation !== rosterVersion || sessionVersion !== version || roster.hidden) return;
            window.PortalGradeEditor?.clear();
            rosterList.replaceChildren();
            shownStudents.clear();
            rosterOffset = 0;
            rosterStatus.className = "teaching-status error";
            rosterStatus.textContent = "No fue posible consultar la lista de seminaristas. Actualiza tus materias y vuelve a abrir la lista.";
            rosterRetry.hidden = false;
            rosterMore.hidden = true;
        } finally {
            if (operation === rosterVersion && sessionVersion === version) {
                rosterLoading = false;
                roster.setAttribute("aria-busy", "false");
                rosterMore.disabled = false;
            }
        }
    }

    function show(verifyAccess, profile) {
        clear();
        if (!profile || !uuid.test(profile.id || "") || !["professor", "control_escolar"].includes(profile.role)) return;
        recheckAccess = verifyAccess;
        professorId = profile.id;
        link.textContent = profile.role === "professor" ? "Mis cursos" : "Ver mis cursos";
        document.getElementById("teacherSearch").placeholder = profile.role === "professor" ? "Buscar materia" : "Escribe el nombre o código";
        if (profile.role === "control_escolar") {
            // Debajo del directorio general, en el mismo orden visual y de teclado.
            document.getElementById("classDirectory").after(section);
            section.dataset.screen = "materias-asignadas";
            document.getElementById("teacherHeading").textContent = "Mis cursos como profesor";
            document.getElementById("teachingIntro").textContent = "Estas son las materias que impartes. Entra para agregar materiales, capturar calificaciones o consultar a tus seminaristas.";
        }
        section.hidden = false;
        link.hidden = false;
        void loadCourses();
    }

    retry.addEventListener("click", function () {
        if (!loading && recheckAccess) void recheckAccess();
    });
    more.addEventListener("click", function () { void loadCourses(); });
    rosterRetry.addEventListener("click", function () {
        if (!rosterLoading && recheckAccess) void recheckAccess();
    });
    rosterMore.addEventListener("click", function () { void loadRoster(); });
    document.getElementById("rosterClose").addEventListener("click", function () {
        const button = activeButton;
        clearRoster();
        if (button?.isConnected) button.focus();
    });

    window.PortalTeaching = Object.freeze({ clear, show });
})();

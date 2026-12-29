(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tabs = { inicio: "Inicio del curso", programa: "Programa", contenido: "Contenido", tareas: "Tareas", anuncios: "Anuncios", calificaciones: "Calificaciones", finales: "Calificación final", "mis-notas": "Mis calificaciones", participantes: "Participantes", calendario: "Calendario" };
    const dateTime = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" });
    const shortDate = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short" });
    const number = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });
    let active = false, profile, recheck, generation = 0, courseVersion = 0, dashboardVersion = 0;
    let dashboard, dashboardPromise, course, courseId, tab = "inicio", routeKey, gradebook, pageOffset = 0;
    let modal, modalToken = 0, modalBusy = false, modalUncertain = false, returnFocus;
    let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const controllers = new Set();
    const openUnits = new Set();
    const closedUnits = new Set();
    const pendingWrites = new Set();

    function node(tag, value, className) {
        const element = document.createElement(tag);
        if (value !== undefined && value !== null) element.textContent = String(value);
        if (className) element.className = className;
        return element;
    }
    function button(label, action, className = "learning-button") {
        const element = node("button", label, className);
        element.type = "button";
        element.addEventListener("click", action);
        return element;
    }
    function link(label, href, className) {
        const element = node("a", label, className);
        element.href = href;
        return element;
    }
    function safeURL(value) {
        if (typeof value !== "string" || !value.trim()) return null;
        try {
            const url = new URL(value);
            return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
        } catch { return null; }
    }
    function external(label, value) {
        const href = safeURL(value);
        if (!href) return null;
        const element = link(label, href, "learning-text-link");
        element.target = "_blank";
        element.rel = "noopener noreferrer";
        return element;
    }
    function date(value, compact = false) {
        if (!value || !Number.isFinite(Date.parse(value))) return "Sin fecha límite";
        return (compact ? shortDate : dateTime).format(new Date(value));
    }
    function score(value) { return typeof value === "number" && Number.isFinite(value) ? window.PortalGradeScale.format(value) + " / 10" : "Sin publicar"; }
    function paragraph(value, className = "learning-prose") { return node("p", value || "", className); }
    function empty(target, message) { target.append(node("p", message, "learning-empty")); }
    function note(value, kind = "", target = $("learningStatus")) {
        if (!target) return;
        target.textContent = value;
        target.className = "learning-status" + (kind ? " " + kind : "");
    }
    function badge(value, kind = "") { return node("span", value, "learning-badge " + kind); }
    function canManage() { return Boolean(course?.can_manage && ["professor", "control_escolar"].includes(profile?.role)); }
    function coursePath(id, section = "inicio", item) { return "#curso/" + id + "/" + section + (item ? "/" + item : ""); }
    function staff() { return ["professor", "control_escolar"].includes(profile?.role); }
    function readError(error) {
        return ["PGRST202", "42883", "42P01"].includes(error?.code)
            ? "El aula virtual todavía necesita instalarse en la base de datos. Contacta al responsable del portal."
            : "No fue posible consultar el aula. Comprueba tu conexión y vuelve a intentar.";
    }
    function unauthorized(error) {
        if (error?.code !== "42501" && ![401, 403].includes(error?.status)) return false;
        const verify = recheck;
        clear();
        location.hash = "inicio";
        if (verify) void verify();
        return true;
    }
    async function request(resource, id = null, offset = 0, limit = 30) {
        const controller = new AbortController();
        controllers.add(controller);
        try {
            const response = await window.PortalAuth.getClient().rpc("portal_learning_read", { p_resource: resource, p_course: id, p_offset: offset, p_limit: limit }).abortSignal(controller.signal);
            if (response.error) throw { ...response.error, status: response.status };
            if (!response.data || typeof response.data !== "object" || Array.isArray(response.data)) throw new Error("Respuesta de aula inválida");
            return response.data;
        } finally { controllers.delete(controller); }
    }
    async function write(action, id, data) {
        const response = await window.PortalAuth.getClient().rpc("portal_learning_write", { p_action: action, p_course: id, p_data: data }).retry(false);
        if (response.error) throw { ...response.error, status: response.status };
        if (response.data?.saved !== true || !uuid.test(response.data.id)) throw new Error("El servidor no confirmó el cambio");
        return response.data;
    }
    function validCollection(value, max = 500) { return Array.isArray(value) && value.length <= max; }
    function validCourse(value) { return value && uuid.test(value.id) && [value.code, value.name, value.period_name].every(item => typeof item === "string" && item.length < 400); }
    function clear() {
        window.PortalWeightedGrades?.clear();
        window.PortalSchoolFinals?.clear();
        active = false; profile = undefined; recheck = undefined;
        generation++; courseVersion++; dashboardVersion++; routeKey = undefined;
        for (const controller of controllers) controller.abort();
        controllers.clear(); dashboard = undefined; dashboardPromise = undefined; course = undefined; courseId = undefined; gradebook = undefined; pageOffset = 0;
        pendingWrites.clear(); openUnits.clear(); closedUnits.clear();
        closeModal(true);
        window.PortalLearningFiles?.clear();
        window.PortalContentFiles?.clear();
        for (const id of ["learningAnnouncements", "learningWork", "learningCalendar", "learningRoot"]) {
            const target = $(id); if (target) target.replaceChildren();
        }
        if ($("learningRoot")) $("learningRoot").hidden = true;
        if ($("learningSidebar")) $("learningSidebar").hidden = true;
    }
    function widgetHeader(target, title, action) {
        const heading = node("div", undefined, "learning-widget-heading");
        heading.append(node("h2", title));
        if (action) heading.append(action);
        target.append(heading);
    }
    function announcementCard(item, edit, targetCourse = courseId) {
        const article = node("article", undefined, "learning-announcement");
        const heading = node("div", undefined, "learning-row-heading");
        heading.append(node("h3", item.title));
        if (item.pinned) heading.append(badge("Fijado", "pinned"));
        if (item.published === false) heading.append(badge("Oculto", "draft"));
        article.append(heading);
        window.PortalAvatars?.author(article,item.id);
        const details = [item.course_name || (item.course_id === null ? "Comunidad del Seminario" : ""), item.published_at ? date(item.published_at) : ""].filter(Boolean).join(" · ");
        if (details) article.append(paragraph(details, "learning-meta"));
        article.append(paragraph(item.body));
        if (item.course_id && !edit) article.append(link("Ir al curso", coursePath(item.course_id, "anuncios"), "learning-text-link"));
        if (edit) {
            const actions = node("div", undefined, "learning-actions");
            if (item.published === false) actions.append(button("Mostrar anuncio", event => void setPublished(event.currentTarget, "announcement_save", item, true, targetCourse), "learning-button secondary"));
            actions.append(button("Editar anuncio", () => announcementDialog(item, targetCourse), "learning-button secondary"), button("Eliminar anuncio", () => void deleteDialog("announcement", item, targetCourse), "learning-button secondary"));
            article.append(actions);
        }
        return article;
    }
    function renderAnnouncements(target, items, compact = false) {
        if (!items.length) return empty(target, profile.role === "professor" ? "Sin anuncios" : compact && ["student", "control_escolar"].includes(profile.role) ? "Sin anuncios." : "Aquí aparecerán los anuncios publicados para tu comunidad y tus cursos.");
        for (const item of items.slice(0, compact ? 5 : 100)) target.append(announcementCard(item, !compact && canManage()));
        if (compact && items.length > 5) target.append(paragraph("Abre cada curso para consultar todos sus anuncios.", "learning-meta"));
    }
    function workCard(item) {
        const row = node("li", undefined, "learning-work-item");
        const submitted = Boolean(item.submitted_at) || ["submitted", "delivered", "graded", "entregada"].includes(item.status);
        const late = !submitted && item.due_at && Date.parse(item.due_at) < Date.now();
        row.append(node("span", submitted ? "✓" : "▤", "learning-work-icon"));
        const content = node("div");
        content.append(link(item.title, coursePath(item.course_id, "tareas", item.id), "learning-work-title"));
        content.append(paragraph(item.course_name || "", "learning-meta"));
        content.append(paragraph((submitted ? "Entregada · " : late ? (profile.role === "professor" ? "Vencida · " : "Fecha vencida · ") : "Entrega · ") + date(item.due_at), "learning-meta" + (late ? " overdue" : "")));
        row.append(content);
        return row;
    }
    function calendarEntries(data = dashboard) {
        if (!data) return [];
        const events = (data.events || []).map(item => ({ ...item, at: item.starts_at, section: "calendario" }));
        const tasks = (data.work || []).filter(item => item.due_at).map(item => ({ ...item, at: item.due_at, section: "tareas", assignment: item.id }));
        return [...events, ...tasks].filter(item => Number.isFinite(Date.parse(item.at)));
    }
    function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
    function renderCalendar(target, entries, month = calendarMonth) {
        const calendar = node("div", undefined, "learning-calendar");
        const heading = node("div", undefined, "learning-calendar-heading");
        const prev = button("‹", () => { calendarMonth = new Date(month.getFullYear(), month.getMonth() - 1, 1); target.replaceChildren(); renderCalendar(target, entries, calendarMonth); }, "learning-calendar-arrow");
        prev.setAttribute("aria-label", "Mes anterior");
        const next = button("›", () => { calendarMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1); target.replaceChildren(); renderCalendar(target, entries, calendarMonth); }, "learning-calendar-arrow");
        next.setAttribute("aria-label", "Mes siguiente");
        let monthLabel = new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric" }).format(month);
        if (profile.role === "control_escolar") monthLabel = monthLabel[0].toUpperCase() + monthLabel.slice(1);
        heading.append(prev, node("h3", profile.role === "professor" ? monthLabel.replace(" de ", " ") : monthLabel), next);
        calendar.append(heading);
        const grid = node("div", undefined, "learning-calendar-grid");
        for (const day of ["L", "M", "M", "J", "V", "S", "D"]) grid.append(node("span", day, "learning-calendar-weekday"));
        const first = new Date(month.getFullYear(), month.getMonth(), 1), count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        for (let index = 0; index < (first.getDay() + 6) % 7; index++) grid.append(node("span"));
        for (let day = 1; day <= count; day++) {
            const when = new Date(month.getFullYear(), month.getMonth(), day), matches = entries.filter(item => sameDay(new Date(item.at), when));
            const cell = button(String(day), () => calendarDay(when, matches), "learning-calendar-day" + (sameDay(when, new Date()) ? " today" : "") + (matches.length ? " has-events" : ""));
            cell.setAttribute("aria-label", new Intl.DateTimeFormat("es-MX", { dateStyle: "full" }).format(when) + (matches.length ? ": " + matches.length + " actividades" : ": sin actividades"));
            grid.append(cell);
        }
        calendar.append(grid);
        target.append(calendar);
    }
    function calendarDay(when, entries) {
        const content = node("div");
        if (!entries.length) empty(content, "No hay actividades registradas para este día.");
        for (const entry of entries) {
            const item = node("article", undefined, "learning-event");
            item.append(node("h3", entry.title), paragraph(date(entry.at), "learning-meta"));
            if (entry.course_name) item.append(paragraph(entry.course_name, "learning-meta"));
            if (entry.body) item.append(paragraph(entry.body));
            if (entry.course_id) item.append(link(entry.assignment ? "Abrir tarea" : "Ir al curso", coursePath(entry.course_id, entry.section, entry.assignment), "learning-text-link"));
            content.append(item);
        }
        readOnlyDialog(new Intl.DateTimeFormat("es-MX", { dateStyle: "full" }).format(when), content);
    }
    function workTitle() {
        if (profile.role === "professor") return dashboard ? "Pendientes (" + dashboard.work.length + ")" : "Pendientes";
        return profile.role === "student" ? "Próximas entregas" : "Trabajo pendiente";
    }
    function renderDashboard() {
        if (!active || !dashboard) return;
        const announcements = $("learningAnnouncements"), work = $("learningWork"), calendar = $("learningCalendar");
        if (announcements) {
            announcements.replaceChildren();
            widgetHeader(announcements, "Anuncios", profile.role === "control_escolar" ? button("Nuevo anuncio", () => announcementDialog({}, null), "learning-button compact") : null);
            const institutional = profile.role === "control_escolar" && validCollection(dashboard.institutional_announcements, 200) ? dashboard.institutional_announcements : [];
            if (institutional.length) {
                announcements.append(paragraph("Anuncios institucionales", "learning-meta"));
                for (const item of institutional) announcements.append(announcementCard(item, true, null));
            }
            const institutionalIds = new Set(institutional.map(item => item.id));
            const community = dashboard.announcements.filter(item => !institutionalIds.has(item.id));
            if (community.length || !institutional.length) renderAnnouncements(announcements, community, true);
        }
        if (work) {
            work.replaceChildren(); widgetHeader(work, workTitle());
            if (dashboard.work.length) { const list = node("ul", undefined, "learning-work-list"); list.append(...dashboard.work.slice(0, 20).map(workCard)); work.append(list); }
            else empty(work, profile.role === "professor" ? "Sin pendientes" : profile.role === "student" ? "No tienes tareas pendientes." : "Sin entregas pendientes.");
        }
        if (calendar) {
            calendar.replaceChildren(); widgetHeader(calendar, "Calendario");
            const calendarBody = node("div"); calendar.append(calendarBody); renderCalendar(calendarBody, calendarEntries());
        }
        if ($("learningSidebar")) $("learningSidebar").hidden = false;
    }
    async function loadDashboard() {
        const operation = ++dashboardVersion, current = generation;
        try {
            const data = await request("dashboard", null, 0, 100);
            if (!active || operation !== dashboardVersion || current !== generation) return;
            if (!validCollection(data.courses, 100) || !data.courses.every(validCourse) || !validCollection(data.announcements) || !validCollection(data.work) || !validCollection(data.events)) throw new Error("Dashboard inválido");
            dashboard = data; renderDashboard();
        } catch (error) {
            if (!active || operation !== dashboardVersion || current !== generation || unauthorized(error)) return;
            for (const [id, title] of [["learningAnnouncements", "Anuncios"], ["learningWork", workTitle()], ["learningCalendar", "Calendario"]]) {
                const target = $(id); if (target) { target.replaceChildren(); widgetHeader(target, title); empty(target, readError(error)); }
            }
            const retry = $("learningAnnouncements"); if (retry) retry.append(button("Reintentar", () => { dashboardPromise = loadDashboard(); }, "learning-button secondary"));
            if ($("learningSidebar")) $("learningSidebar").hidden = false;
        }
    }
    function skeleton() {
        const root = $("learningRoot");
        if (!root) return null;
        root.hidden = false;
        root.replaceChildren();
        const back = link("← Todos mis cursos", profile?.role === "control_escolar" ? "#materias-asignadas" : "#inicio", "learning-back");
        const banner = node("header", undefined, "learning-course-banner");
        const bannerInfo = node("div");
        const code = node("p", "Aula virtual", "learning-course-code"); code.id = "learningCourseCode";
        const title = node("h1", "Cargando curso…"); title.id = "learningCourseTitle";
        const period = node("p", "", "learning-course-period"); period.id = "learningCoursePeriod";
        bannerInfo.append(code, title, period); banner.append(bannerInfo);
        const navigation = node("nav", undefined, "learning-course-nav"); navigation.id = "learningCourseNav"; navigation.setAttribute("aria-label", "Herramientas del curso");
        const status = node("p", "Consultando tu curso…", "learning-status"); status.id = "learningStatus"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
        const content = node("div", undefined, "learning-course-content"); content.id = "learningContent";
        const top = node("div", undefined, "learning-course-topbar"); top.append(back, button("Actualizar curso", () => {
            if (window.PortalUnsavedGrades) window.PortalUnsavedGrades.leave(() => navigate(true), "actualizar");
            else navigate(true);
        }, "learning-button secondary compact learning-refresh"));
        root.append(top, navigation, banner, status, content);
        return root;
    }
    function courseHeading() {
        $("learningRoot").dataset.learningTab = tab;
        $("learningRoot").toggleAttribute("data-staff", canManage());
        window.PortalCourseColors?.apply($("learningRoot"), course.course.code, course.course.period_name);
        $("learningCourseTitle").textContent = course.course.name;
        if (window.PortalCourseGroups) window.PortalCourseGroups.bind($("learningCourseCode"), course.course.code, course.course.period_name);
        else $("learningCourseCode").textContent = "Curso";
        $("learningCoursePeriod").textContent = course.course.period_name;
        window.PortalWorkspace?.setCourseTitle?.(course.course.name, course.course.period_name);
        const banner = $("learningRoot").querySelector(".learning-course-banner");
        banner.querySelector(".course-final-button")?.remove();
        if (tab === "inicio" && canManage()) {
            banner.append(link("Capturar finales", coursePath(courseId, "finales"), "course-final-button"));
        }
        $("courseFinalEntry")?.remove();
        if (tab === "calificaciones" && canManage()) {
            const entry = node("section", undefined, "course-final-entry");
            entry.id = "courseFinalEntry";
            const description = node("div");
            description.append(node("strong", "Calificación final directa"), node("p", "Puedes publicar la final aunque falten notas por categoría."));
            entry.append(description, link("Capturar finales", coursePath(courseId, "finales"), "course-final-button"));
            $("learningContent").before(entry);
        }
        const nav = $("learningCourseNav"); nav.replaceChildren();
        for (const key of Object.keys(tabs)) {
            if (key === "finales" && !canManage()) continue;
            if (key === "participantes" && !canManage() && !window.PortalAvatars) continue;
            if (key === "mis-notas" && profile.role !== "student" || key === "calificaciones" && !canManage()) continue;
            const item = link(tabs[key], coursePath(courseId, key));
            if (key === tab) item.setAttribute("aria-current", "page");
            nav.append(item);
        }
        const current = nav.querySelector("[aria-current=page]");
        if (canManage() && current) nav.scrollLeft += current.getBoundingClientRect().left - nav.getBoundingClientRect().left - 90;
        document.title = course.course.name + " | Portal del Seminario";
    }
    function toolbar(target, heading, actions = []) {
        const row = node("div", undefined, "learning-section-heading"); row.append(node("h2", heading));
        if (actions.length) { const controls = node("div", undefined, "learning-actions"); controls.append(...actions); row.append(controls); }
        target.append(row);
    }
    function moduleCard(module) {
        const card = link("", coursePath(courseId, "contenido", module.id), "learning-module-card");
        const picture = node("span", undefined, "learning-module-picture"); picture.setAttribute("aria-hidden", "true");
        const info = node("div", undefined, "learning-module-info");
        info.append(node("h3", module.title));
        if (profile.role === "student") {
            const done = module.topics.filter(item => item.completed).length;
            const progress = document.createElement("progress"); progress.max = module.topics.length || 1; progress.value = done; progress.setAttribute("aria-label", "Progreso de " + module.title);
            info.append(progress, paragraph(done + " / " + module.topics.length + " temas completados", "learning-meta"));
        } else info.append(paragraph(module.topics.length + " temas" + (module.published === false ? " · Oculta" : ""), "learning-meta"));
        card.append(picture, info); return card;
    }
    function renderHome(target) {
        if (window.PortalCourseInstructors) {
            const instructors = window.PortalCourseInstructors.render(course.instructors);
            instructors.id = "learningCourseInstructors";
            target.append(instructors);
            window.PortalAvatars?.teachers(instructors,courseId);
        }
        const grid = node("div", undefined, "learning-course-columns");
        const left = node("div", undefined, "learning-course-primary"), right = node("aside", undefined, "learning-course-secondary");
        const modules = node("section", undefined, "learning-card");
        toolbar(modules, "Contenido del curso", canManage() ? [button("Nueva unidad", () => moduleDialog())] : []);
        const cards = node("div", undefined, "learning-module-grid");
        if (course.modules.length) cards.append(...course.modules.map(moduleCard)); else empty(cards, canManage() ? "Organiza el contenido de tu curso en unidades y temas." : "Tu profesor publicará aquí las unidades y materiales del curso.");
        modules.append(cards); left.append(modules);
        const shortcuts = node("section", undefined, "learning-card"); toolbar(shortcuts, "Accesos del curso");
        const links = node("div", undefined, "learning-quick-links");
        for (const [label, section] of [["Programa del curso", "programa"], ["Tareas y entregas", "tareas"], [profile.role === "student" ? "Mis calificaciones" : "Libro de calificaciones", profile.role === "student" ? "mis-notas" : "calificaciones"], ["Calendario", "calendario"]]) links.append(link(label + " →", coursePath(courseId, section)));
        if (canManage()) links.append(link("Capturar finales →", coursePath(courseId, "finales"), "course-final-shortcut"));
        shortcuts.append(links); left.append(shortcuts);
        const announcements = node("section", undefined, "learning-card"); toolbar(announcements, "Anuncios", canManage() ? [button("Nuevo anuncio", () => announcementDialog())] : []); renderAnnouncements(announcements, course.announcements.slice(0, 4)); right.append(announcements);
        const work = node("section", undefined, "learning-card"); toolbar(work, "Próximas entregas");
        const assignments = course.assignments.filter(item => item.due_at && (!item.submission || staff())).slice().sort((a,b) => Date.parse(a.due_at)-Date.parse(b.due_at));
        if (!assignments.length) empty(work, "No hay entregas pendientes con fecha límite.");
        else { const list = node("ul", undefined, "learning-work-list"); list.append(...assignments.slice(0, 8).map(item => workCard({ ...item, course_id: courseId, course_name: course.course.name, submitted_at: item.submission?.submitted_at }))); work.append(list); }
        right.append(work); grid.append(left, right); target.append(grid);
    }
    function renderSyllabus(target) {
        toolbar(target, "Programa del curso", canManage() ? [button("Editar programa", () => syllabusDialog())] : []);
        const article = node("article", undefined, "learning-card");
        if (course.course.syllabus) article.append(paragraph(course.course.syllabus));
        else empty(article, canManage() ? "Agrega los objetivos, contenidos, criterios de evaluación y recursos de tu curso." : "El profesor todavía no ha publicado el programa del curso.");
        target.append(article);
    }
    // Pantallas de quien administra el curso. El alumnado conserva las suyas.
    const icons = {
        plus: "M12 5v14M5 12h14", edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
        trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5", file: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
        link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
        text: "M5 6h14M5 11h14M5 16h9", down: "M6 9l6 6 6-6",
        eye: "M2 12c3-5 6-7 10-7s7 2 10 7c-3 5-6 7-10 7s-7-2-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"
    };
    function icon(name) {
        const space = "http://www.w3.org/2000/svg", image = document.createElementNS(space, "svg"), path = document.createElementNS(space, "path");
        image.setAttribute("viewBox", "0 0 24 24"); image.setAttribute("aria-hidden", "true"); path.setAttribute("d", icons[name]); image.append(path); return image;
    }
    function staffButton(label, name, kind, action, about) {
        const element = button("", action, "staff-btn " + kind);
        if (name) element.append(icon(name));
        element.append(node("span", label)); element.setAttribute("aria-label", about ? label + ": " + about : label); return element;
    }
    function staffHeading(target, title, text, ...actions) {
        const row = node("div", undefined, "staff-head"), info = node("div"); info.append(node("h2", title));
        if (text) info.append(node("p", text));
        const controls = node("div", undefined, "staff-acts"); controls.append(...actions); row.append(info, controls); target.append(row);
    }
    function pill(text, kind = "") { return node("span", text, "staff-pill " + kind); }
    function many(count, one, several) { return count + " " + (count === 1 ? one : several); }
    // Lo que ya existía sin publicar no se publica solo: se muestra como oculto.
    function showButton(action, row, about) { return staffButton("Mostrar", "eye", "quiet", event => void setPublished(event.currentTarget, action, row, true), about); }
    function publishData(action, row, published) {
        const keys = { announcement_save: ["title", "body", "pinned"], module_save: ["title", "position"], topic_save: ["module_id", "title", "body", "url", "position"],
            assignment_save: ["title", "instructions", "due_at", "allow_late"] }[action];
        const data = { id: row.id, revision: row.revision || 0, published };
        for (const key of keys) if (row[key] !== undefined && row[key] !== null) data[key] = row[key];
        return data;
    }
    async function setPublished(control, action, row, published, id = courseId) {
        if (!active || control.disabled || (id === null ? profile?.role !== "control_escolar" : !canManage())) return;
        const current = generation; control.disabled = true;
        try {
            await write(action, id, publishData(action, row, published));
            if (!active || current !== generation) return;
            closeModal(true); if (id === null) { dashboardPromise = loadDashboard(); return; }
            if (courseId === id) { await refreshCourse(); if (active && current === generation) note(published ? "Ya es visible para los seminaristas." : "Quedó oculta. Sus entregas y calificaciones se conservan.", "success"); }
        } catch (error) {
            if (!active || current !== generation || unauthorized(error)) return;
            control.disabled = false; note(writeError(error), "error", $("learningDialogMessage") || $("learningStatus"));
        }
    }
    function topicKind(topic) { return topic.files?.length ? "file" : topic.url ? "link" : "text"; }
    function renderStaffModules(target, selectedItem) {
        const unit = course.modules.find(module => module.topics.some(topic => topic.id === selectedItem));
        if (unit) return renderStaffTopic(target, unit, unit.topics.find(topic => topic.id === selectedItem));
        staffHeading(target, "Contenido del curso", "Organiza tu materia en unidades y agrega lecturas, archivos o enlaces.", staffButton("Nueva unidad", "plus", "", () => moduleDialog()));
        if (!course.modules.length) { const card = node("section", undefined, "staff-card"); card.append(node("p", "Todavía no hay unidades. Crea la primera para agregar tus materiales.", "staff-none first")); target.append(card); }
        for (const module of course.modules) {
            const card = node("section", undefined, "staff-card staff-unit"), heading = node("div", undefined, "staff-unit-head"), body = node("div");
            card.id = "staff-unit-" + module.id; body.id = "staff-unit-body-" + module.id;
            const toggle = button("", () => { const open = body.hidden; body.hidden = !open; card.dataset.open = String(open); toggle.setAttribute("aria-expanded", String(open)); if (open) closedUnits.delete(module.id); else closedUnits.add(module.id); }, "staff-toggle");
            const chevron = node("span", undefined, "staff-chev"); chevron.append(icon("down"));
            const info = node("span", undefined, "staff-main"), title = node("h3", module.title), details = node("span", undefined, "staff-sub");
            details.append(node("span", many(module.topics.length, "contenido", "contenidos"))); if (module.published === false) details.append(pill("Oculta", "wait"));
            info.append(title, details); toggle.append(chevron, info);
            if (module.id === selectedItem) closedUnits.delete(module.id);
            body.hidden = closedUnits.has(module.id); card.dataset.open = String(!body.hidden);
            toggle.setAttribute("aria-expanded", String(!body.hidden)); toggle.setAttribute("aria-controls", body.id);
            const actions = node("div", undefined, "staff-acts");
            actions.append(staffButton("Agregar contenido", "plus", "line", () => topicDialog({}, module)));
            if (module.published === false) actions.append(showButton("module_save", module, module.title));
            actions.append(staffButton("Editar", "edit", "quiet", () => moduleDialog(module), module.title), staffButton("Eliminar", "trash", "quiet red", () => void deleteDialog("module", module), module.title));
            heading.append(toggle, actions); card.append(heading);
            if (!module.topics.length) body.append(node("p", "Esta unidad está vacía. Agrega una lectura, un archivo o un enlace.", "staff-none"));
            else {
                const list = node("ul", undefined, "staff-rows");
                for (const topic of module.topics) {
                    const row = node("li", undefined, "staff-row"), tile = node("span", undefined, "staff-tile"), content = node("div", undefined, "staff-main"), meta = node("p", undefined, "staff-sub");
                    tile.append(icon(topicKind(topic)));
                    meta.append(node("span", topic.files?.length ? many(topic.files.length, "archivo", "archivos") : topic.url ? "Enlace" : "Texto")); if (topic.published === false) meta.append(pill("Oculto", "wait"));
                    content.append(link(topic.title, coursePath(courseId, "contenido", topic.id), "staff-link"), meta);
                    const controls = node("div", undefined, "staff-acts");
                    if (topic.published === false) controls.append(showButton("topic_save", { ...topic, module_id: module.id }, topic.title));
                    controls.append(staffButton("Editar", "edit", "quiet", () => topicDialog(topic, module), topic.title), staffButton("Eliminar", "trash", "quiet red", () => void deleteDialog("topic", topic), topic.title));
                    row.append(tile, content, controls); list.append(row);
                }
                body.append(list);
            }
            card.append(body); target.append(card);
        }
        if (selectedItem) $("staff-unit-" + selectedItem)?.scrollIntoView({ block: "nearest" });
    }
    function renderStaffTopic(target, module, topic) {
        target.append(link("← Contenido del curso", coursePath(courseId, "contenido"), "staff-back"));
        const actions = [staffButton("Editar", "edit", "line", () => topicDialog(topic, module), topic.title), staffButton("Eliminar", "trash", "line red", () => void deleteDialog("topic", topic), topic.title)];
        if (topic.published === false) actions.unshift(showButton("topic_save", { ...topic, module_id: module.id }, topic.title));
        staffHeading(target, topic.title, module.title + (topic.published === false ? " · Oculto" : ""), ...actions);
        const card = node("article", undefined, "staff-card staff-topic");
        if (topic.body) card.append(node("p", topic.body, "staff-text"));
        const resource = external("Abrir enlace ↗", topic.url); if (resource) { resource.className = "staff-link"; const row = node("p"); row.append(resource); card.append(row); }
        if (Array.isArray(topic.files) && topic.files.length) { const files = node("div"); card.append(files); target.append(card); window.PortalContentFiles?.render(files, { courseId, topicId: topic.id, items: topic.files, edit: false, preview: true }); }
        if (!topic.body && !resource && !topic.files?.length) card.append(node("p", "Este contenido todavía no tiene texto, enlaces ni archivos.", "staff-text"));
        target.append(card);
    }
    function renderStaffAnnouncements(target) {
        staffHeading(target, "Anuncios", "Tus seminaristas los ven al entrar a su portal.", staffButton("Nuevo anuncio", "plus", "", () => announcementDialog()));
        if (!course.announcements.length) { const card = node("section", undefined, "staff-card"); card.append(node("p", "Todavía no hay anuncios en este curso.", "staff-none first")); target.append(card); }
        for (const item of course.announcements) {
            const card = node("article", undefined, "staff-card staff-ann"), details = node("p", undefined, "staff-sub"), content = node("div", undefined, "staff-main");
            details.append(node("span", item.published === false ? "Los seminaristas no lo ven" : "Publicado el " + date(item.published_at)));
            if (item.pinned) details.append(pill("Fijado al inicio", "pin")); if (item.published === false) details.append(pill("Oculto", "wait"));
            content.append(node("h3", item.title), details); window.PortalAvatars?.author(content, item.id); content.append(node("p", item.body, "staff-text"));
            const actions = node("div", undefined, "staff-ann-foot");
            if (item.published === false) actions.append(showButton("announcement_save", item, item.title));
            actions.append(staffButton("Editar", "edit", "quiet", () => announcementDialog(item), item.title), staffButton("Eliminar", "trash", "quiet red", () => void deleteDialog("announcement", item), item.title));
            card.append(content, actions); target.append(card);
        }
    }
    const activityTypes = [["tasks", "Tarea"], ["exams", "Examen"], ["projects", "Proyecto"], ["participation", "Participación"], ["practice", "Práctica sin valor"]];
    function activityName(item) { return (activityTypes.find(([value]) => value === item.grading_category) || activityTypes[0])[1]; }
    function isPast(item) { return Boolean(item.due_at) && Date.parse(item.due_at) < Date.now(); }
    function staffTaskPill(item) {
        if (item.published === false) return pill("Oculta", "wait");
        if (item.requires_submission === false) return pill("Sin entrega");
        if (!isPast(item)) return pill("Abierta", "ok");
        return item.allow_late === false ? pill("Cerrada") : pill("Acepta entregas tardías", "wait");
    }
    function renderStaffTasks(target) {
        staffHeading(target, "Tareas", "Crea actividades y revisa sus fechas de entrega.", link("Calificaciones y ponderaciones", coursePath(courseId, "calificaciones"), "staff-btn line"), staffButton("Nueva tarea", "plus", "", () => assignmentDialog()));
        if (!course.assignments.length) { const card = node("section", undefined, "staff-card"); card.append(node("p", "Todavía no hay tareas. Crea la primera y pon su fecha de entrega.", "staff-none first")); target.append(card); return; }
        const when = item => item.due_at ? Date.parse(item.due_at) : Infinity;
        const next = course.assignments.filter(item => !isPast(item)).sort((a, b) => when(a) === when(b) ? 0 : when(a) - when(b)), past = course.assignments.filter(isPast).sort((a, b) => when(b) - when(a));
        for (const [title, items] of [["Próximas", next], ["Con fecha vencida", past]]) {
            if (!items.length) continue;
            const card = node("section", undefined, "staff-card");
            for (const item of items) {
                const row = node("article", undefined, "staff-task"), day = node("div", undefined, "staff-day"), info = node("div", undefined, "staff-main"), details = node("p", undefined, "staff-sub");
                if (item.due_at) { const value = new Date(item.due_at); day.append(node("b", value.getDate()), node("span", new Intl.DateTimeFormat("es-MX", { month: "short" }).format(value))); }
                else day.append(node("span", "Sin fecha"));
                day.setAttribute("aria-hidden", "true");
                details.append(node("span", activityName(item) + " · " + date(item.due_at)), staffTaskPill(item));
                info.append(link(item.title, coursePath(courseId, "tareas", item.id), "staff-link"), details);
                const actions = node("div", undefined, "staff-acts");
                if (item.published === false) actions.append(showButton("assignment_save", item, item.title));
                else actions.append(staffButton("Ver", "file", "quiet", () => { location.hash = coursePath(courseId, "tareas", item.id); }, item.title));
                actions.append(staffButton("Editar", "edit", "quiet", () => assignmentDialog(item), item.title), staffButton("Eliminar", "trash", "quiet red", () => void deleteDialog("assignment", item), item.title));
                row.append(day, info, actions); card.append(row);
            }
            target.append(node("h3", title, "staff-group"), card);
        }
    }
    function renderStaffAssignment(target, assignment) {
        target.append(link("← Todas las tareas", coursePath(courseId, "tareas"), "staff-back"));
        const actions = [staffButton("Editar", "edit", "line", () => assignmentDialog(assignment), assignment.title), staffButton("Eliminar", "trash", "line red", () => void deleteDialog("assignment", assignment), assignment.title)];
        if (assignment.published === false) actions.unshift(showButton("assignment_save", assignment, assignment.title));
        staffHeading(target, assignment.title, activityName(assignment) + " · " + date(assignment.due_at), ...actions);
        const card = node("article", undefined, "staff-card staff-topic"); card.append(staffTaskPill(assignment), node("h3", "Instrucciones", "staff-group"), node("p", assignment.instructions || "No se han agregado instrucciones.", "staff-text"), link("Evaluar entregas", coursePath(courseId, "calificaciones"), "staff-btn"));
        target.append(card);
    }
    async function removeRow(kind, id, row, token) {
        const response = await window.PortalAuth.getClient().rpc("portal_learning_delete", { p_kind: kind, p_course: id, p_id: row.id, p_token: token }).retry(false);
        if (response.error) throw { ...response.error, status: response.status };
        const value = response.data;
        if (value?.id !== row.id || (token ? value.deleted !== true || !Array.isArray(value.paths) : typeof value.blocked !== "boolean" || !/^[0-9a-f]{32}$/.test(value.token || ""))) throw new Error("El servidor no confirmó la eliminación");
        return value;
    }
    async function cleanFiles(paths) {
        // Solo rutas que el servidor puso en la cola. Si falla, Control Escolar puede completarlo.
        try {
            const client = window.PortalAuth.getClient();
            for (let start = 0; start < paths.length; start += 100) await client.storage.from("portal-content").remove(paths.slice(start, start + 100));
            await client.rpc("portal_learning_cleanup_ack").retry(false);
        } catch { /* La cola conserva lo pendiente. */ }
    }
    function deleteError(error) {
        if (["PGRST202", "42883"].includes(error?.code)) return "La opción de eliminar todavía no está activada en la base de datos.";
        if (error?.code === "PT409") return "Algo cambió mientras revisabas. Recarga la página y vuelve a intentarlo.";
        if (error?.code === "22023" && typeof error.message === "string" && error.message.length <= 300) return error.message.replace("Actualiza el curso", "Recarga la página");
        return "No se pudo confirmar. Recarga la página antes de volver a intentarlo.";
    }
    async function deleteDialog(kind, row, targetCourse = courseId) {
        if (targetCourse === null ? profile?.role !== "control_escolar" : !canManage()) return;
        const names = { announcement: "este anuncio", module: "esta unidad", topic: "este contenido", assignment: "esta tarea" }, current = generation;
        const dialog = openDialog("¿Eliminar " + names[kind] + "?", () => {}); modal.classList.add("staff-dialog"); modal.setAttribute("role", "alertdialog");
        const body = node("div", undefined, "staff-del"), cancel = staffButton("Cancelar", "", "line", () => closeModal());
        const confirm = staffButton("Eliminar", "trash", "redfill", () => void remove()); confirm.disabled = true;
        body.append(node("p", "Revisando «" + row.title + "»…")); dialog.fields.append(body); dialog.actions.replaceChildren(cancel, confirm); dialog.open(); cancel.focus();
        const live = () => active && current === generation && dialog.token === modalToken;
        let token;
        try {
            const info = await removeRow(kind, targetCourse, row, null); if (!live()) return;
            if (info.blocked) {
                $("learningDialogTitle").textContent = "Esta tarea no se puede eliminar";
                body.replaceChildren(node("p", "«" + row.title + "» ya tiene entregas o calificaciones, o forma parte de los criterios de evaluación. Para no perder el trabajo de tus seminaristas, el portal no permite borrarla."));
                cancel.lastChild.textContent = "Cerrar"; cancel.setAttribute("aria-label", "Cerrar");
                if (row.published === false) { body.append(node("p", "Ya está oculta: los seminaristas no la ven.", "safe")); confirm.remove(); }
                else { body.append(node("p", "Puedes ocultarla: dejarán de verla y sus entregas y calificaciones se conservan.", "safe")); confirm.replaceWith(staffButton("Ocultar tarea", "eye", "", event => void setPublished(event.currentTarget, "assignment_save", row, false))); }
                return;
            }
            token = info.token; body.replaceChildren(node("p", "Se eliminará «" + info.title + "»" + (kind === "module" && info.topics ? " con todo lo que contiene:" : ".")));
            const list = node("ul");
            if (kind === "module" && info.topics) list.append(node("li", many(info.topics, "contenido", "contenidos")));
            if (info.files) list.append(node("li", many(info.files, "archivo adjunto", "archivos adjuntos")));
            if (list.children.length) body.append(list);
            body.append(node("p", "No se puede deshacer.", "warn")); confirm.disabled = false;
        } catch (error) { if (live() && !unauthorized(error)) { body.replaceChildren(node("p", "«" + row.title + "» no se ha eliminado.")); note(deleteError(error), "error", dialog.message); } }
        async function remove() {
            if (!live() || modalBusy || !token || confirm.disabled) return;
            modalBusy = true; confirm.disabled = cancel.disabled = true; note("Eliminando…", "", dialog.message);
            try {
                const result = await removeRow(kind, targetCourse, row, token);
                if (result.paths.length) await cleanFiles(result.paths);
                if (!live()) return;
                modalBusy = false; closeModal(true);
                if (targetCourse === null) { dashboardPromise = loadDashboard(); return; }
                if (courseId !== targetCourse) return;
                const section = { announcement: "anuncios", module: "contenido", topic: "contenido", assignment: "tareas" }[kind];
                if (location.hash.endsWith("/" + row.id)) { routeKey = targetCourse + "/" + section + "/"; tab = section; history.replaceState(null, "", coursePath(targetCourse, section)); }
                await refreshCourse(); if (active && current === generation) note("Se eliminó «" + row.title + "».", "success");
            } catch (error) {
                if (!live() || unauthorized(error)) return;
                modalBusy = false; cancel.disabled = false; note(deleteError(error), "error", dialog.message);
            }
        }
    }
    function staffForm(dialog, kind, name, row, targetCourse = courseId) {
        modal.classList.add("staff-dialog");
        const cancel = dialog.actions.lastChild; dialog.submit.className = "staff-btn"; cancel.className = "staff-btn line"; dialog.actions.replaceChildren(cancel, dialog.submit);
        if (row.id) dialog.actions.prepend(staffButton("Eliminar " + name, "trash", "quiet red first", () => { if (!modalBusy) void deleteDialog(kind, row, targetCourse); }));
        const switches = dialog.fields.querySelectorAll(".learning-checkbox");
        if (switches.length) { const group = node("div", undefined, "staff-switches"); group.append(...switches); dialog.fields.append(group); }
    }
    // Al crear se publica siempre; al editar se respeta si estaba oculto.
    function withPublished(row, data) { return { ...data, published: row.id ? row.published !== false : true }; }
    function renderModules(target, selectedItem) {
        if (canManage()) return renderStaffModules(target, selectedItem);
        if (!course.modules.length) {
            toolbar(target, "Contenido", canManage() ? [button("Nueva unidad", () => moduleDialog())] : []);
            return empty(target, "Este curso todavía no tiene unidades publicadas.");
        }
        const entries = course.modules.flatMap(module => module.topics.map(topic => ({module, topic})));
        const selected = selectedItem ? entries.find(entry => entry.topic.id === selectedItem) : entries[0];
        const unit = selected?.module || course.modules.find(module => module.id === selectedItem) || (!selectedItem ? course.modules[0] : null);
        const layout = node("div", undefined, "learning-reader-layout");
        const outline = node("details", undefined, "learning-outline"); outline.open = !matchMedia("(max-width:760px)").matches;
        const outlineTitle = node("summary", "Unidades y temas", "learning-outline-title");
        const outlineBody = node("div", undefined, "learning-outline-body");
        const search = node("input"); search.type = "search"; search.placeholder = "Buscar títulos y descripciones"; search.setAttribute("aria-label", "Buscar en el contenido del curso");
        const resultStatus = paragraph("", "learning-meta"); resultStatus.setAttribute("role", "status");
        const tree = node("nav", undefined, "learning-outline-tree"); tree.setAttribute("aria-label", "Contenido del curso");
        outlineBody.append(search, resultStatus, tree);
        if (canManage()) outlineBody.append(button("Nueva unidad", () => moduleDialog(), "learning-button secondary"));
        outline.append(outlineTitle, outlineBody);
        function normalized(value) { return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es"); }
        function drawOutline() {
            const query = normalized(search.value.trim()); tree.replaceChildren(); let matches = 0;
            for (const module of course.modules) {
                const allTopics = !query || normalized(module.title).includes(query);
                const topics = module.topics.filter(topic => allTopics || normalized(topic.title + " " + (topic.body || "")).includes(query));
                if (query && !allTopics && !topics.length) continue;
                matches += topics.length;
                const group = node("details", undefined, "learning-outline-unit");
                group.open = Boolean(query) || unit?.id === module.id || openUnits.has(module.id);
                group.addEventListener("toggle", () => {
                    if (group.isConnected && !query) { if (group.open) openUnits.add(module.id); else openUnits.delete(module.id); }
                });
                const title = node("summary"); title.append(node("span", module.title));
                if (module.published === false) title.append(badge("Borrador", "draft"));
                const count = profile.role === "student" ? module.topics.filter(topic => topic.completed).length + " / " + module.topics.length + " completados" : module.topics.length + " temas";
                title.append(node("small", count)); group.append(title);
                group.append(link("Ver unidad", coursePath(courseId, "contenido", module.id), "learning-outline-overview"));
                for (const topic of topics) {
                    const item = link("", coursePath(courseId, "contenido", topic.id), "learning-outline-topic");
                    item.append(node("span", "▤", "learning-topic-icon"));
                    const text = node("span"); text.append(node("span", topic.title));
                    if (topic.completed) text.append(node("small", "✓ Completado"));
                    if (topic.published === false) text.append(node("small", "Borrador"));
                    item.append(text); if (selected?.topic.id === topic.id) item.setAttribute("aria-current", "page"); group.append(item);
                }
                tree.append(group);
            }
            resultStatus.textContent = query ? matches + " temas encontrados" : "";
            if (!tree.children.length) empty(tree, "No hay contenido que coincida con tu búsqueda.");
        }
        search.addEventListener("input", drawOutline); drawOutline();
        const reader = node("article", undefined, "learning-reader"); reader.setAttribute("aria-label", "Lector de contenido");
        const readerBar = node("div", undefined, "learning-reader-toolbar");
        readerBar.append(paragraph(unit?.title || "Contenido del curso", "learning-reader-breadcrumb"));
        const arrows = node("div", undefined, "learning-reader-arrows");
        const index = selected ? entries.indexOf(selected) : -1;
        for (const [label, symbol, destination] of [["Tema anterior", "‹", index > 0 ? entries[index - 1] : null], ["Tema siguiente", "›", index >= 0 ? entries[index + 1] : null]]) {
            const arrow = button(symbol, () => { if (destination) location.hash = coursePath(courseId, "contenido", destination.topic.id); }, "learning-reader-arrow");
            arrow.setAttribute("aria-label", label); arrow.disabled = !destination; arrows.append(arrow);
        }
        readerBar.append(arrows); reader.append(readerBar);
        const body = node("div", undefined, "learning-reader-body");
        if (!unit) {
            body.append(node("h2", "Contenido no disponible")); empty(body, "El contenido solicitado no está disponible en este curso. Elige otro tema del índice.");
        } else if (!selected) {
            toolbar(body, unit.title, canManage() ? [button("Editar unidad", () => moduleDialog(unit), "learning-button secondary"), button("Agregar contenido", () => topicDialog({}, unit))] : []);
            if (unit.published === false) body.append(badge("Unidad en borrador", "draft"));
            if (!unit.topics.length) empty(body, canManage() ? "Agrega un tema, una lectura o un enlace a esta unidad." : "Todavía no hay temas publicados en esta unidad.");
            const list = node("ul", undefined, "learning-unit-topics");
            for (const topic of unit.topics) { const row = node("li"); row.append(link(topic.title, coursePath(courseId, "contenido", topic.id), "learning-text-link")); list.append(row); }
            body.append(list);
        } else {
            const topic = selected.topic;
            toolbar(body, topic.title, canManage() ? [button("Editar contenido", () => topicDialog(topic, unit), "learning-button secondary"), button("Agregar contenido", () => topicDialog({}, unit)), button("Editar unidad", () => moduleDialog(unit), "learning-button secondary")] : []);
            if (topic.published === false) body.append(badge("Borrador", "draft"));
            if (topic.body) body.append(paragraph(topic.body));
            const resource = external("Abrir recurso ↗", topic.url); if (resource) body.append(resource);
            if (Array.isArray(topic.files) && topic.files.length) {
                const files = node("div"); body.append(files);
                window.PortalContentFiles?.render(files, {courseId,topicId:topic.id,items:topic.files,edit:false,preview:true});
            }
            if (!topic.body && !resource && !topic.files?.length) empty(body, "Este tema todavía no tiene texto, enlaces ni archivos adjuntos.");
            if (profile.role === "student") {
                const complete = node("input"); complete.type = "checkbox"; complete.checked = Boolean(topic.completed); complete.id = "learning-complete-" + topic.id;
                const label = node("label", "Marcar como completado", "learning-complete-label"); label.htmlFor = complete.id; label.prepend(complete);
                complete.addEventListener("change", async () => {
                    const current = generation, view = courseVersion, value = complete.checked; complete.disabled = true;
                    try {
                        await write("topic_complete", courseId, {topic_id:topic.id,completed:value});
                        if (active && current === generation && view === courseVersion) { topic.completed = value; drawOutline(); note(value ? "Tema marcado como completado." : "Tema pendiente de completar.", "success"); }
                    } catch (error) { if (active && current === generation && view === courseVersion && !unauthorized(error)) { complete.checked = !value; note(writeError(error), "error"); } }
                    finally { if (active && current === generation && view === courseVersion) complete.disabled = false; }
                }); body.append(label);
            }
        }
        reader.append(body); layout.append(outline, reader); target.append(layout);
    }
    function taskStatus(item) {
        if (item.published === false) return ["Borrador", "draft"];
        if (item.requires_submission === false) return ["Evaluación del profesor", "pending"];
        if (item.submission) return [item.submission.late ? "Entregada fuera de plazo" : "Entregada", "done"];
        if (item.due_at && Date.parse(item.due_at) < Date.now()) return [item.allow_late ? "Entrega pendiente · fuera de plazo" : "Entrega cerrada", "late"];
        return ["Pendiente", "pending"];
    }
    function renderTasks(target, selected) {
        if (selected) {
            const assignment = course.assignments.find(item => item.id === selected);
            if (assignment) return renderAssignment(target, assignment);
            note("La tarea solicitada no está disponible en este curso.", "error");
        }
        if (canManage()) return renderStaffTasks(target);
        toolbar(target, "Tareas", canManage() ? [button("Nueva tarea", () => assignmentDialog()), link("Calificaciones y ponderaciones", coursePath(courseId, "calificaciones"), "learning-button secondary")] : [link("Ver mis promedios", coursePath(courseId, "mis-notas"), "learning-button secondary")]);
        if (!course.assignments.length) return empty(target, canManage() ? "Crea la primera tarea y establece su fecha de entrega." : "Tu profesor todavía no ha publicado tareas.");
        const list = node("div", undefined, "learning-assignment-list");
        for (const assignment of course.assignments) {
            const card = node("article", undefined, "learning-card learning-assignment-card");
            card.append(node("span", "▤", "learning-assignment-icon"));
            const content = node("div"); content.append(link(assignment.title, coursePath(courseId, "tareas", assignment.id), "learning-assignment-title"), paragraph("Entrega: " + date(assignment.due_at), "learning-meta"));
            const state = taskStatus(assignment); content.append(badge(state[0], state[1]));
            if (typeof assignment.published_score === "number") content.append(paragraph("Calificación: " + score(assignment.published_score), "learning-meta"));
            const actions = node("div", undefined, "learning-actions"); actions.append(link("Abrir tarea", coursePath(courseId, "tareas", assignment.id), "learning-button secondary"));
            if (canManage()) actions.append(button("Editar tarea", () => assignmentDialog(assignment), "learning-button secondary"));
            card.append(content, actions); list.append(card);
        }
        target.append(list);
    }
    function renderAssignment(target, assignment) {
        if (canManage()) return renderStaffAssignment(target, assignment);
        target.append(link("← Todas las tareas", coursePath(courseId, "tareas"), "learning-back"));
        toolbar(target, assignment.title, canManage() ? [button("Editar tarea", () => assignmentDialog(assignment)), link("Evaluar entregas", coursePath(courseId, "calificaciones"), "learning-button secondary")] : []);
        const article = node("article", undefined, "learning-card");
        const status = taskStatus(assignment); article.append(badge(status[0], status[1]), paragraph("Fecha de entrega: " + date(assignment.due_at), "learning-deadline"));
        if (assignment.due_at) article.append(paragraph(assignment.allow_late ? "Se permiten entregas fuera de plazo; quedarán registradas como tardías." : "La entrega se cierra al llegar la fecha límite.", "learning-meta"));
        article.append(node("h3", "Instrucciones"));
        if (assignment.instructions) article.append(paragraph(assignment.instructions)); else empty(article, "No se han agregado instrucciones adicionales.");
        target.append(article);
        if (profile.role === "student") {
            if (assignment.requires_submission !== false) {
            const delivery = node("section", undefined, "learning-card"); toolbar(delivery, "Tu entrega");
            if (assignment.submission) {
                delivery.append(paragraph("Última entrega: " + date(assignment.submission.submitted_at), "learning-meta"));
                if (assignment.submission.body) delivery.append(paragraph(assignment.submission.body));
                const submittedLink = external("Abrir enlace entregado ↗", assignment.submission.url); if (submittedLink) delivery.append(submittedLink);
            } else empty(delivery, "Todavía no has enviado tu trabajo.");
            const closed = assignment.due_at && Date.parse(assignment.due_at) < Date.now() && !assignment.allow_late;
            if (!closed) delivery.append(button(assignment.submission ? "Actualizar entrega" : "Entregar tarea", () => submissionDialog(assignment)));
            else delivery.append(paragraph("El plazo de entrega ha finalizado. Contacta a tu profesor si necesitas ayuda.", "learning-meta"));
            const files = node("div", undefined, "learning-files-area"); delivery.append(files);
            window.PortalLearningFiles?.render(files, { courseId, assignmentId: assignment.id, canManage: false });
            target.append(delivery);
            } else target.append(paragraph("Esta actividad se evalúa directamente por el profesor. No necesitas entregar archivos en el portal.", "learning-meta"));
            if (typeof assignment.published_score === "number" || assignment.published_feedback) {
                const feedback = node("section", undefined, "learning-card"); toolbar(feedback, "Evaluación publicada"); feedback.append(paragraph(score(assignment.published_score), "learning-score-large"));
                if (assignment.published_feedback) feedback.append(paragraph(assignment.published_feedback)); target.append(feedback);
            }
        } else if (canManage()) target.append(paragraph("Abre el libro de calificaciones para revisar las entregas de cada seminarista, guardar borradores y publicar resultados.", "learning-meta"));
    }
    function renderCourseAnnouncements(target) {
        if (canManage()) return renderStaffAnnouncements(target);
        toolbar(target, "Anuncios del curso", canManage() ? [button("Nuevo anuncio", () => announcementDialog())] : []);
        const wrapper = node("section", undefined, "learning-card"); renderAnnouncements(wrapper, course.announcements); target.append(wrapper);
    }
    function weightedContext() { return { courseId, canManage: canManage(), onUnauthorized: unauthorized, refresh: refreshCourse, newAssignment: category => assignmentDialog({ grading_category: category }) }; }
    function renderOwnGrades(target) {
        if (window.PortalWeightedGrades) { void window.PortalWeightedGrades.render(target, weightedContext()); return; }
        toolbar(target, "Mis calificaciones");
        const final = node("section", undefined, "learning-final-grade"); final.append(node("h3", "Calificación final publicada"), paragraph(score(course.course.final_score), "learning-score-large")); target.append(final);
        const card = node("section", undefined, "learning-card");
        card.append(paragraph("Aquí aparecen únicamente las evaluaciones que tu profesor ha publicado.", "learning-meta"));
        if (!course.assignments.length) empty(card, "Todavía no hay actividades publicadas en este curso.");
        else {
            const table = node("table", undefined, "learning-grades-table"); const head = node("thead"), headRow = node("tr");
            for (const heading of ["Actividad", "Estado de entrega", "Calificación", "Comentarios"]) headRow.append(node("th", heading)); head.append(headRow); table.append(head);
            const body = node("tbody");
            for (const assignment of course.assignments) {
                const row = node("tr"), title = node("th"); title.scope = "row"; title.append(link(assignment.title, coursePath(courseId, "tareas", assignment.id), "learning-text-link"));
                row.append(title, node("td", assignment.submission ? "Entregada" : "Sin entrega"), node("td", score(assignment.published_score)), node("td", assignment.published_feedback || "—")); body.append(row);
            }
            table.append(body); const scroll = node("div", undefined, "learning-table-scroll"); scroll.append(table); card.append(scroll);
        }
        target.append(card);
    }
    function renderCourseCalendar(target) {
        toolbar(target, "Calendario del curso", canManage() ? [button("Nuevo evento", () => eventDialog())] : []);
        const data = { events: course.events.map(item => ({ ...item, course_id: courseId, course_name: course.course.name })), work: course.assignments.map(item => ({ ...item, course_id: courseId, course_name: course.course.name })) };
        const grid = node("div", undefined, "learning-calendar-layout");
        const calendar = node("section", undefined, "learning-card"); renderCalendar(calendar, calendarEntries(data)); grid.append(calendar);
        const list = node("section", undefined, "learning-card"); toolbar(list, "Fechas y actividades");
        const entries = calendarEntries(data).sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
        if (!entries.length) empty(list, "Este curso todavía no tiene fechas registradas.");
        for (const entry of entries) {
            const article = node("article", undefined, "learning-event"); article.append(node("h3", entry.title), paragraph(date(entry.at), "learning-meta"));
            if (entry.body) article.append(paragraph(entry.body));
            if (entry.assignment) article.append(link("Abrir tarea", coursePath(courseId, "tareas", entry.id), "learning-text-link"));
            else if (canManage()) article.append(button("Editar evento", () => eventDialog(entry), "learning-button secondary"));
            list.append(article);
        }
        grid.append(list); target.append(grid);
    }
    function pagination(target, offset, hasMore, action) {
        const row = node("div", undefined, "learning-pagination");
        if (offset) row.append(button("Anterior", () => action(Math.max(0, offset - 30)), "learning-button secondary"));
        row.append(paragraph("Seminaristas " + (offset + 1) + "–" + (offset + (gradebook?.students?.length || 30)), "learning-meta"));
        if (hasMore) row.append(button("Siguiente", () => action(offset + 30), "learning-button secondary")); target.append(row);
    }
    async function renderParticipants(target, offset = 0) {
        const directory = profile.role === "student";
        toolbar(target, directory ? "Participantes" : "Lista de seminaristas");
        if (directory && !window.PortalAvatars) {
            note("No se pudo cargar la lista. Actualiza la página.");
            return;
        }
        if (directory) {
            const teachers = window.PortalCourseInstructors.render(course.instructors);
            target.append(teachers);
            const id = courseId;
            window.PortalAvatars.teachers(teachers, id, entries => window.PortalLastSeen?.course(id, true, 0, entries));
        }
        const operation = courseVersion, current = generation, id = courseId;
        const list = node("ul", undefined, "learning-participants"); target.append(list); note("Consultando seminaristas…");
        try {
            const data = directory ? await window.PortalAvatars.course(id,false,offset) : await request("participants", id, offset, 30);
            if (!active || current !== generation || operation !== courseVersion || tab !== "participantes") return;
            if (!validCollection(data.items, 30)) throw new Error("Lista inválida");
            if (!data.items.length) empty(list, "Todavía no hay seminaristas activos inscritos en esta clase.");
            for (const item of data.items) {
                const li=node("li",item.name);
                if (directory) window.PortalAvatars.participant(li,item);
                else window.PortalAvatars?.bind(li,item.enrollment_id,"enrollment");
                list.append(li);
                if (!directory) window.PortalLastSeen?.enrollment(li, item.enrollment_id);
            }
            if (directory) window.PortalLastSeen?.course(id, false, offset, data.items.map((item, index) => ({ host: list.children[index], name: item.name })));
            note("");
            const nav = node("div", undefined, "learning-pagination");
            if (offset) nav.append(button("Anterior", () => { target.replaceChildren(); void renderParticipants(target, Math.max(0, offset - 30)); }, "learning-button secondary"));
            if (data.has_more) nav.append(button("Siguiente", () => { target.replaceChildren(); void renderParticipants(target, offset + 30); }, "learning-button secondary"));
            target.append(nav);
        } catch (error) { if (active && current === generation && operation === courseVersion && !unauthorized(error)) note(readError(error), "error"); }
    }
    function gradeRecord(student, assignment) { return student.grades.find(item => item.assignment_id === assignment.id) || { assignment_id: assignment.id, revision: 0, score: null, feedback: "" }; }
    async function renderGradebook(target, offset = 0) {
        if (window.PortalWeightedGrades) { void window.PortalWeightedGrades.render(target, weightedContext(), offset); return; }
        const operation = courseVersion, current = generation, id = courseId;
        pageOffset = offset; toolbar(target, "Libro de calificaciones"); note("Consultando calificaciones…");
        try {
            const data = await request("gradebook", id, offset, 30);
            if (!active || current !== generation || operation !== courseVersion || tab !== "calificaciones") return;
            if (!validCollection(data.assignments, 100) || !validCollection(data.students, 30) || !data.students.every(item => uuid.test(item.enrollment_id) && validCollection(item.grades, 100))) throw new Error("Libro inválido");
            gradebook = data; note(""); drawGradebook(target, data, offset);
        } catch (error) {
            if (!active || current !== generation || operation !== courseVersion || unauthorized(error)) return;
            note(readError(error), "error"); target.append(button("Reintentar", () => { target.replaceChildren(); void renderGradebook(target, offset); }, "learning-button secondary"));
        }
    }
    function drawGradebook(target, data, offset) {
        target.append(paragraph("Guarda las notas como borrador y publícalas cuando estén listas. Las notas de actividades no reemplazan automáticamente la calificación final del curso.", "learning-meta"));
        if (!data.assignments.length) { empty(target, "Crea una tarea para agregar una columna a este libro de calificaciones."); return; }
        if (!data.students.length) { empty(target, "Control Escolar todavía no ha inscrito seminaristas activos en esta clase."); return; }
        const actions = node("div", undefined, "learning-grade-actions");
        const saveAll = button("Guardar borradores", () => void saveGrid(false)); saveAll.id = "learningGradeSave";
        const publishAll = button("Publicar calificaciones", () => void saveGrid(true), "learning-button secondary"); publishAll.id = "learningGradePublish";
        const exportButton = button("Descargar en Excel", exportGradebook, "learning-button secondary");
        actions.append(saveAll, publishAll, exportButton); target.append(actions);
        const wrapper = node("div", undefined, "learning-gradebook-scroll"); wrapper.tabIndex = 0; wrapper.setAttribute("aria-label", "Libro de calificaciones; desplázate horizontalmente para ver las tareas");
        const table = node("table", undefined, "learning-gradebook"); table.id = "learningGradebook";
        const head = node("thead"), labels = node("tr"); labels.append(node("th", "Seminarista"), node("th", "Final publicada"));
        for (const assignment of data.assignments) labels.append(node("th", assignment.title)); head.append(labels); table.append(head);
        const body = node("tbody");
        for (const student of data.students) {
            const row = node("tr"), name = node("th", student.name); name.scope = "row"; row.append(name, node("td", score(student.final_score)));
            for (const assignment of data.assignments) {
                const grade = gradeRecord(student, assignment), cell = node("td", undefined, "learning-grade-cell");
                const input = document.createElement("input"); input.type = "number"; input.min = "0"; input.max = "10"; input.step = "0.1"; input.inputMode = "decimal";
                input.value = window.PortalGradeScale.format(grade.score);
                input.dataset.enrollment = student.enrollment_id; input.dataset.assignment = assignment.id; input.dataset.original = input.value;
                input.setAttribute("aria-label", "Calificación de " + student.name + ": " + assignment.title);
                input.addEventListener("input", () => { cell.classList.toggle("is-dirty", input.value !== input.dataset.original); });
                const field = node("div", undefined, "learning-score-input"); field.append(input, node("span", "/ 10"));
                cell.append(field, paragraph(typeof grade.published_score === "number" ? "Publicada: " + score(grade.published_score) : "Sin publicar", "learning-grade-published"));
                if (grade.submitted_at) cell.append(paragraph("Entregada " + date(grade.submitted_at, true), "learning-meta"));
                cell.append(button("Revisar entrega", () => gradeDialog(student, assignment, grade), "learning-review-button"));
                cell.lastChild.setAttribute("aria-label", "Revisar entrega de " + student.name + ": " + assignment.title);
                row.append(cell);
            }
            body.append(row);
        }
        table.append(body); wrapper.append(table); target.append(wrapper);
        if (offset || data.has_more) pagination(target, offset, data.has_more, value => { target.replaceChildren(); void renderGradebook(target, value); });
    }
    function exportGradebook() {
        if (!active || !canManage() || !gradebook) return;
        const escape = value => {
            let text = value === null || value === undefined ? "" : String(value);
            if (/^[\s\u0000-\u0020\u200B-\u200D\uFEFF]*[=+\-@]/u.test(text)) text = "'" + text;
            return '"' + text.replaceAll('"', '""') + '"';
        };
        const heading = ["Seminarista", "Calificación final publicada"];
        for (const assignment of gradebook.assignments) heading.push(assignment.title + " (borrador)", assignment.title + " (publicada)");
        const rows = [heading];
        for (const student of gradebook.students) {
            const row = [student.name, student.final_score];
            for (const assignment of gradebook.assignments) {
                const grade = gradeRecord(student, assignment);
                row.push(grade.score, grade.published_score);
            }
            rows.push(row);
        }
        const csv = "\uFEFF" + rows.map(row => row.map(escape).join(",")).join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const download = document.createElement("a"); download.href = url; download.download = "calificaciones-" + course.course.code.replace(/[^a-zA-Z0-9_-]/g, "_") + "-seminaristas-mostrados.csv";
        document.body.append(download); download.click(); download.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
        note("Archivo exportado con los " + gradebook.students.length + " seminaristas mostrados en esta página.", "success");
    }
    async function saveGrid(publish) {
        if (!active || !canManage() || !gradebook || pendingWrites.has("grid")) return;
        const inputs = [...$("learningGradebook").querySelectorAll("input[data-assignment]")];
        const selected = inputs.filter(input => input.value !== input.dataset.original || publish && input.value !== "");
        if (!selected.length) { note("No hay calificaciones nuevas para guardar."); return; }
        for (const input of selected) {
            if (input.value === "" || !input.reportValidity()) { input.focus(); note("Escribe una calificación de 0 a 10 con un decimal. Los campos vacíos se conservan sin calificar.", "error"); return; }
        }
        const current = generation, operation = courseVersion, id = courseId;
        pendingWrites.add("grid");
        const controls = [...$("learningContent").querySelectorAll("button,input")]; controls.forEach(element => element.disabled = true);
        let savedCount = 0, publishedCount = 0;
        note(publish ? "Guardando y publicando calificaciones…" : "Guardando borradores…");
        try {
            for (const input of selected) {
                if (!active || current !== generation || operation !== courseVersion) return;
                const student = gradebook.students.find(item => item.enrollment_id === input.dataset.enrollment);
                const assignment = gradebook.assignments.find(item => item.id === input.dataset.assignment);
                const grade = gradeRecord(student, assignment);
                const response = await write("grade_save", id, { assignment_id: assignment.id, enrollment_id: student.enrollment_id, score: window.PortalGradeScale.toWire(input.value, grade.score), feedback: grade.feedback || "", revision: grade.revision || 0 });
                savedCount++;
                const revision = Number.isInteger(response.revision) ? response.revision : (grade.revision || 0) + 1;
                if (publish) { await write("grade_publish", id, { assignment_id: assignment.id, enrollment_id: student.enrollment_id, revision }); publishedCount++; }
            }
            if (!active || current !== generation || operation !== courseVersion) return;
            const target = $("learningContent"); target.replaceChildren(); await renderGradebook(target, pageOffset);
            if (active && current === generation && operation === courseVersion) note(publish ? savedCount + " borradores guardados y " + publishedCount + " calificaciones publicadas." : savedCount + " borradores guardados.", "success");
            dashboardPromise = loadDashboard();
        } catch (error) {
            if (!active || current !== generation || operation !== courseVersion || unauthorized(error)) return;
            note(savedCount + " borradores guardados y " + publishedCount + " calificaciones publicadas. " + writeError(error) + " Recarga la página antes de repetir el cambio.", "error");
            return;
        } finally { pendingWrites.delete("grid"); }
    }
    function renderTab(selectedItem) {
        window.PortalWeightedGrades?.clear();
        window.PortalSchoolFinals?.clear();
        if (!active || !course || !$("learningContent")) return;
        window.PortalLearningFiles?.clear();
        window.PortalContentFiles?.clear();
        const target = $("learningContent"); target.replaceChildren(); note(""); courseHeading();
        if (tab === "inicio") renderHome(target);
        else if (tab === "programa") renderSyllabus(target);
        else if (tab === "contenido") renderModules(target, selectedItem);
        else if (tab === "tareas") renderTasks(target, selectedItem);
        else if (tab === "anuncios") renderCourseAnnouncements(target);
        else if (tab === "mis-notas") renderOwnGrades(target);
        else if (tab === "calendario") renderCourseCalendar(target);
        else if (tab === "participantes") void renderParticipants(target);
        else if (tab === "finales" && canManage()) void window.PortalSchoolFinals?.render(target, {courseId, onUnauthorized: unauthorized});
        else if (tab === "calificaciones" && canManage()) void renderGradebook(target, pageOffset);
    }
    async function loadCourse(id, selectedTab, selectedItem) {
        const operation = ++courseVersion, current = generation;
        const changedCourse = courseId !== id;
        courseId = id; course = undefined; gradebook = undefined; pageOffset = 0; if (changedCourse) { openUnits.clear(); closedUnits.clear(); }
        skeleton();
        try {
            const data = await request("course", id, 0, 100);
            if (!active || current !== generation || operation !== courseVersion || courseId !== id) return;
            if (!validCourse(data.course) || data.course.id !== id || !validCollection(data.announcements, 200) || !validCollection(data.modules, 100) || !data.modules.every(item => validCollection(item.topics, 500)) || !validCollection(data.assignments, 100) || !validCollection(data.events, 200)) throw new Error("Curso inválido");
            course = data; tab = selectedTab;
            if (tab === "finales" && !canManage()) { location.hash = coursePath(id, profile.role === "student" ? "mis-notas" : "calificaciones"); return; }
            if (profile.role === "student" && tab === "calificaciones") { location.hash = coursePath(id, "mis-notas"); return; }
            if (profile.role !== "student" && tab === "mis-notas") { location.hash = coursePath(id, "calificaciones"); return; }
            renderTab(selectedItem);
        } catch (error) {
            if (!active || current !== generation || operation !== courseVersion || unauthorized(error)) return;
            note(readError(error), "error");
            $("learningContent")?.append(button("Reintentar", () => void loadCourse(id, selectedTab, selectedItem), "learning-button secondary"));
        }
    }
    function navigate(force = false) {
        if (!active) return;
        const pieces = location.hash.slice(1).split("/");
        if (pieces[0] !== "curso") {
            window.PortalWeightedGrades?.clear();
            window.PortalSchoolFinals?.clear();
            courseVersion++; routeKey = undefined; course = undefined; courseId = undefined; gradebook = undefined; closeModal(true); window.PortalLearningFiles?.clear(); window.PortalContentFiles?.clear();
            if ($("learningRoot")) { $("learningRoot").hidden = true; $("learningRoot").replaceChildren(); }
            return;
        }
        const id = pieces[1], selectedTab = Object.hasOwn(tabs, pieces[2]) ? pieces[2] : "inicio", item = uuid.test(pieces[3] || "") ? pieces[3] : undefined;
        if (!uuid.test(id || "")) { location.hash = "inicio"; return; }
        const key = id + "/" + selectedTab + "/" + (item || "");
        if (!force && routeKey === key) return;
        closeModal(true); pendingWrites.clear(); routeKey = key;
        if ($("learningRoot")) $("learningRoot").hidden = false;
        if (!force && courseId === id && course) {
            courseVersion++; tab = selectedTab;
            if (tab === "finales" && !canManage()) { location.hash = coursePath(id, profile.role === "student" ? "mis-notas" : "calificaciones"); return; }
            if (profile.role === "student" && tab === "calificaciones") { location.hash = coursePath(id, "mis-notas"); return; }
            if (profile.role !== "student" && tab === "mis-notas") { location.hash = coursePath(id, "calificaciones"); return; }
            renderTab(item);
        } else void loadCourse(id, selectedTab, item);
    }
    async function refreshCourse() {
        const pieces = location.hash.slice(1).split("/");
        if (pieces[0] === "curso" && uuid.test(pieces[1] || "")) await loadCourse(pieces[1], Object.hasOwn(tabs, pieces[2]) ? pieces[2] : "inicio", pieces[3]);
        dashboardPromise = loadDashboard();
    }
    function show(value, callback) {
        clear(); profile = value; recheck = callback; active = true;
        if ($("learningSidebar")) $("learningSidebar").hidden = false;
        for (const [id, title] of [["learningAnnouncements", "Anuncios"], ["learningWork", workTitle()], ["learningCalendar", "Calendario"]]) {
            const target = $(id); if (target) { target.replaceChildren(); widgetHeader(target, title); empty(target, "Consultando…"); }
        }
        dashboardPromise = loadDashboard(); navigate();
    }
    async function openByCard({ code, period }, section = "inicio") {
        if (!active) return;
        const current = generation;
        if (dashboardPromise) await dashboardPromise;
        if (!active || current !== generation) return;
        let match = dashboard?.courses.find(item => item.code === code && item.period_name === period);
        let offset = dashboard?.courses.length || 0, hasMore = dashboard?.has_more_courses;
        try {
            for (let pages = 0; !match && hasMore && pages < 20; pages++) {
                const data = await request("dashboard", null, offset, 100);
                if (!active || current !== generation) return;
                if (!validCollection(data.courses, 100) || !data.courses.every(validCourse)) throw new Error("Cursos inválidos");
                dashboard.courses.push(...data.courses); offset += data.courses.length; hasMore = data.has_more_courses; dashboard.has_more_courses = hasMore;
                match = data.courses.find(item => item.code === code && item.period_name === period);
                if (!data.courses.length) break;
            }
            if (match) { location.hash = coursePath(match.id, section); return true; }
            const target = $("learningAnnouncements"); if (target) { target.replaceChildren(); widgetHeader(target, "Aula virtual"); empty(target, "No fue posible abrir esta clase. Actualiza tus cursos o contacta a Control Escolar."); target.append(button("Actualizar cursos", () => { dashboardPromise = loadDashboard(); }, "learning-button secondary")); }
        } catch (error) { if (active && current === generation && !unauthorized(error)) { const target = $("learningAnnouncements"); if (target) { target.replaceChildren(); widgetHeader(target, "Aula virtual"); empty(target, readError(error)); } } }
    }
    function closeModal(force = false) {
        if (modalBusy && !force) return;
        modalToken++; modalBusy = false; modalUncertain = false;
        if (modal) { window.PortalLearningFiles?.clear(modal); window.PortalContentFiles?.clear(modal); if (modal.open) modal.close(); modal.remove(); modal = undefined; }
        if (!force && returnFocus?.isConnected) returnFocus.focus(); returnFocus = undefined;
    }
    function openDialog(title, onSubmit, submitLabel = "Guardar") {
        closeModal(true); returnFocus = document.activeElement;
        modal = node("dialog", undefined, "learning-dialog"); modal.id = "learningDialog"; modal.setAttribute("aria-labelledby", "learningDialogTitle");
        const heading = node("div", undefined, "learning-dialog-heading"); const label = node("h2", title); label.id = "learningDialogTitle";
        const close = button("×", () => closeModal(), "learning-dialog-close"); close.setAttribute("aria-label", "Cerrar formulario"); heading.append(label, close);
        const form = node("form"); form.id = "learningForm"; form.method = "post";
        const fields = node("div", undefined, "learning-fields"); fields.id = "learningFields";
        const message = node("p", "", "learning-status"); message.id = "learningDialogMessage"; message.setAttribute("role", "status"); message.setAttribute("aria-live", "polite");
        const actions = node("div", undefined, "learning-dialog-actions");
        const submit = node("button", submitLabel, "learning-button"); submit.id = "learningSave"; submit.type = "submit";
        const cancel = button("Cancelar", () => closeModal(), "learning-button secondary"); actions.append(submit, cancel);
        form.append(fields, message, actions); modal.append(heading, form); document.body.append(modal);
        const token = modalToken;
        form.addEventListener("submit", event => { event.preventDefault(); if (!modalBusy && !modalUncertain && form.reportValidity() && token === modalToken) void onSubmit(form, token); });
        modal.addEventListener("cancel", event => { event.preventDefault(); closeModal(); });
        return { fields, form, actions, submit, message, token, open() { modal.showModal(); fields.querySelector("input:not([type=hidden]),textarea,select")?.focus(); } };
    }
    function field(target, name, label, options = {}) {
        const group = node("div", undefined, "learning-field");
        const input = document.createElement(options.textarea ? "textarea" : "input"); input.id = "learning-field-" + name; input.name = name;
        const caption = node("label", label); caption.htmlFor = input.id;
        if (!options.textarea) input.type = options.type || "text";
        input.required = Boolean(options.required); input.autocomplete = "off";
        if (options.type === "checkbox") input.checked = Boolean(options.value);
        else input.value = options.value === undefined || options.value === null ? "" : String(options.value);
        if (options.textarea) { input.rows = options.rows || 6; input.maxLength = options.max || 20000; }
        else if (!["checkbox", "number", "datetime-local"].includes(options.type)) input.maxLength = options.max || (name === "url" ? 2000 : 160);
        if (options.type === "number") { input.min = String(options.min ?? 0); input.max = String(options.max ?? 10000); input.step = String(options.step ?? 1); }
        if (options.type === "checkbox") { group.classList.add("learning-checkbox"); group.append(input, caption); } else group.append(caption, input);
        if (options.help) group.append(paragraph(options.help, "learning-meta")); target.append(group); return input;
    }
    function values(form) {
        const result = {};
        for (const input of form.querySelectorAll("input[name],textarea[name],select[name]")) result[input.name] = input.type === "checkbox" ? input.checked : input.type === "number" ? input.value === "" ? null : Number(input.value) : input.value.trim();
        return result;
    }
    function editData(row, data) { return row.id ? { ...data, id: row.id, revision: row.revision || 0 } : data; }
    function writeError(error) {
        if (error?.code === "PT409" || error?.code === "23505") return "El registro cambió o ya existe. Recarga la página antes de continuar.";
        if (error?.code === "22023") return typeof error.message === "string" && error.message.length <= 300 ? window.PortalTerms.seminarian(error.message) : "Revisa los datos del formulario.";
        return "No se pudo confirmar el cambio. Recarga la página antes de volver a intentarlo.";
    }
    async function submitModal(action, id, data, token, after) {
        if (!active || modalBusy || modalUncertain || token !== modalToken) return;
        const current = generation; modalBusy = true; $("learningSave").disabled = true; $("learningForm").setAttribute("aria-busy", "true"); note("Guardando…", "", $("learningDialogMessage"));
        try {
            const result = await write(action, id, data);
            if (!active || current !== generation || token !== modalToken) return;
            modalBusy = false; closeModal();
            if (after) await after(result); else if (id === null) {
                dashboardPromise = loadDashboard(); await dashboardPromise;
                if (active && current === generation && $("learningAnnouncements")) $("learningAnnouncements").prepend(paragraph("Anuncio institucional guardado.", "learning-status success"));
            } else await refreshCourse();
            if (active && current === generation) note(action === "submit" ? "Tu entrega quedó guardada." : "Cambios guardados.", "success");
        } catch (error) {
            if (!active || current !== generation || token !== modalToken || unauthorized(error)) return;
            modalUncertain = !["22023", "PT409", "23505"].includes(error?.code); note(writeError(error), "error", $("learningDialogMessage"));
        } finally {
            if (token === modalToken && modal) { modalBusy = false; $("learningSave").disabled = modalUncertain; $("learningForm").setAttribute("aria-busy", "false"); }
        }
    }
    function announcementDialog(row = {}, targetCourse = courseId) {
        if (targetCourse === null ? profile?.role !== "control_escolar" : !canManage()) return;
        const dialog = openDialog(row.id ? "Editar anuncio" : targetCourse === null ? "Nuevo anuncio institucional" : "Nuevo anuncio", (form, token) => submitModal("announcement_save", targetCourse, editData(row, withPublished(row, values(form))), token));
        field(dialog.fields, "title", "Título", { required: true, value: row.title });
        field(dialog.fields, "body", "Mensaje del anuncio", { required: true, textarea: true, value: row.body });
        field(dialog.fields, "pinned", "Fijar al inicio", { type: "checkbox", value: row.pinned, help: "Se muestra arriba de los demás anuncios." });
        staffForm(dialog, "announcement", "anuncio", row, targetCourse); dialog.open();
    }
    function syllabusDialog() {
        if (!canManage()) return;
        const dialog = openDialog("Editar programa", (form, token) => submitModal("syllabus_save", courseId, values(form), token));
        field(dialog.fields, "body", "Programa, objetivos y criterios de evaluación", { textarea: true, rows: 12, value: course.course.syllabus }); dialog.open();
    }
    function moduleDialog(row = {}) {
        if (!canManage()) return;
        const targetCourse = courseId, current = generation;
        const dialog = openDialog(row.id ? "Editar unidad" : "Nueva unidad", (form, token) => submitModal("module_save", targetCourse, editData(row, withPublished(row, values(form))), token, async result => {
            await refreshCourse();
            if (!row.id && active && current === generation && courseId === targetCourse) location.hash = coursePath(targetCourse, "contenido", result.id);
        }));
        field(dialog.fields, "title", "Nombre de la unidad", { required: true, value: row.title });
        field(dialog.fields, "position", "Orden", { type: "number", required: true, value: row.position ?? course.modules.length + 1, max: 10000 });
        staffForm(dialog, "module", "unidad", row); dialog.open();
    }
    function topicDialog(row = {}, module) {
        if (!canManage()) return;
        const targetCourse = courseId, current = generation;
        let savedTopic;
        const dialog = openDialog(row.id ? "Editar contenido" : "Agregar contenido", async (form, token) => {
            if (!files) { note("No se pudo cargar la opción de archivos. Recarga el portal.", "error", dialog.message); return; }
            if (!files.validate()) return;
            const data = withPublished(row, values(form));
            if (data.url && !safeURL(data.url)) { note("Introduce un enlace completo que comience con https:// o http://.", "error", dialog.message); return; }
            modalBusy = true; dialog.submit.disabled = true; form.setAttribute("aria-busy", "true");
            note(savedTopic ? "Reintentando los archivos pendientes…" : "Guardando contenido…", "", dialog.message);
            try {
                if (!savedTopic) {
                    savedTopic = await write("topic_save", targetCourse, editData(row, {...data,module_id:module.id}));
                    if (!active || current !== generation || token !== modalToken) return;
                    // Después de confirmar el tema, los reintentos solo suben archivos.
                    for (const input of form.querySelectorAll("input[name],textarea[name]")) input.disabled = true;
                }
                await files.uploadTo(savedTopic.id);
                if (!active || current !== generation || token !== modalToken) return;
                closedUnits.delete(module.id); modalBusy = false; closeModal(); await refreshCourse();
                if (active && current === generation) note("Contenido y archivos guardados.", "success");
            } catch (error) {
                if (!active || current !== generation || token !== modalToken || (error?.source !== "storage" && unauthorized(error))) return;
                if (savedTopic) {
                    dialog.submit.textContent = "Reintentar subida";
                    note("El tema quedó guardado. No se completó la subida de todos los archivos. Pulsa Reintentar subida para continuar sin duplicar el tema. También puedes cerrar y revisar sus archivos más tarde.", "error", dialog.message);
                } else { modalUncertain = !["22023","PT409","23505"].includes(error?.code); note(writeError(error), "error", dialog.message); }
            } finally { if (token === modalToken && modal) { modalBusy = false; dialog.submit.disabled = modalUncertain; form.setAttribute("aria-busy", "false"); } }
        });
        field(dialog.fields, "title", "Título del tema", {required:true,value:row.title});
        field(dialog.fields, "body", "Contenido o indicaciones", {textarea:true,value:row.body});
        field(dialog.fields, "url", "Enlace al recurso (opcional)", {type:"url",value:row.url});
        const area = node("div"); dialog.fields.append(area);
        const files = window.PortalContentFiles?.render(area, {courseId:targetCourse,topicId:row.id,items:row.files || [],edit:true});
        field(dialog.fields, "position", "Orden", {type:"number",required:true,value:row.position ?? module.topics.length + 1,max:10000});
        staffForm(dialog, "topic", "contenido", row); dialog.open();
    }
    function localDate(value) {
        if (!value || !Number.isFinite(Date.parse(value))) return "";
        const when = new Date(value); return new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    }
    function assignmentDialog(row = {}) {
        if (!canManage()) return;
        const type = row.grading_category || "tasks";
        // Solo Examen se califica sin entrega. Una actividad existente conserva su forma de entrega mientras no cambie de tipo.
        const needsWork = () => row.id && select.value === type ? row.requires_submission !== false : select.value !== "exams";
        const dialog = openDialog(row.id ? "Editar tarea" : "Nueva tarea", (form, token) => {
            const data = withPublished(row, values(form)); data.due_at = data.due_at ? new Date(data.due_at).toISOString() : null; data.requires_submission = needsWork();
            return submitModal("assignment_save", courseId, editData(row, data), token);
        });
        field(dialog.fields, "title", "Título", { required: true, value: row.title });
        field(dialog.fields, "instructions", "Instrucciones", { textarea: true, value: row.instructions });
        const pair = node("div", undefined, "staff-two"), group = node("div", undefined, "learning-field"), label = node("label", "Tipo de actividad"), select = node("select");
        select.id = "learning-field-grading_category"; select.name = "grading_category"; label.htmlFor = select.id;
        for (const [value, caption] of activityTypes) { const option = node("option", caption); option.value = value; select.append(option); }
        select.value = type; group.append(label, select); pair.append(group); dialog.fields.append(pair);
        field(pair, "due_at", "Fecha de entrega", { type: "datetime-local", value: localDate(row.due_at), help: "Se utiliza la zona horaria de tu dispositivo." });
        field(dialog.fields, "allow_late", "Aceptar entregas tardías", { type: "checkbox", value: row.allow_late !== false, help: "Quedan marcadas como tardías." });
        staffForm(dialog, "assignment", "tarea", row);
        const late = dialog.fields.querySelector(".staff-switches"), sync = () => { late.hidden = !needsWork(); }; select.addEventListener("change", sync); sync(); dialog.open();
    }
    function submissionDialog(assignment) {
        if (profile?.role !== "student") return;
        const dialog = openDialog(assignment.submission ? "Actualizar entrega" : "Entregar tarea", (form, token) => {
            const data = values(form);
            if (data.url && !safeURL(data.url)) { note("Introduce un enlace completo que comience con https:// o http://.", "error", $("learningDialogMessage")); return; }
            return submitModal("submit", courseId, { ...data, assignment_id: assignment.id }, token);
        }, "Enviar entrega");
        field(dialog.fields, "body", "Tu trabajo", { textarea: true, rows: 8, value: assignment.submission?.body });
        field(dialog.fields, "url", "Enlace de tu trabajo", { type: "url", value: assignment.submission?.url });
        dialog.fields.append(paragraph("Puedes escribir tu respuesta, compartir un enlace o utilizar los adjuntos de la tarea. El profesor verá tu última entrega.", "learning-meta")); dialog.open();
    }
    function eventDialog(row = {}) {
        if (!canManage()) return;
        const dialog = openDialog(row.id ? "Editar evento" : "Nuevo evento", (form, token) => {
            const data = values(form); data.starts_at = new Date(data.starts_at).toISOString(); data.ends_at = data.ends_at ? new Date(data.ends_at).toISOString() : null;
            if (data.ends_at && Date.parse(data.ends_at) < Date.parse(data.starts_at)) { note("La fecha de fin debe ser posterior al inicio.", "error", $("learningDialogMessage")); return; }
            return submitModal("event_save", courseId, editData(row, data), token);
        });
        field(dialog.fields, "title", "Nombre del evento", { required: true, value: row.title });
        field(dialog.fields, "body", "Descripción", { textarea: true, value: row.body });
        field(dialog.fields, "starts_at", "Inicio", { type: "datetime-local", required: true, value: localDate(row.starts_at), help: "Se utiliza la zona horaria de tu dispositivo." });
        field(dialog.fields, "ends_at", "Fin", { type: "datetime-local", value: localDate(row.ends_at) }); dialog.open();
    }
    function readOnlyDialog(title, content) {
        const dialog = openDialog(title, () => {}); dialog.fields.append(content); dialog.submit.hidden = true;
        dialog.actions.lastChild.textContent = "Cerrar"; dialog.open();
    }
    function gradeDialog(student, assignment, grade) {
        if (!canManage()) return;
        let revision = grade.revision || 0;
        const saveGrade = async (form, token, publish) => {
            const data = values(form), current = generation, id = courseId;
            if (modalBusy || modalUncertain || token !== modalToken) return;
            modalBusy = true; $("learningSave").disabled = true; publishButton.disabled = true; note("Guardando evaluación…", "", $("learningDialogMessage"));
            try {
                const result = await write("grade_save", id, { assignment_id: assignment.id, enrollment_id: student.enrollment_id, score: window.PortalGradeScale.toWire(data.score, grade.score), feedback: data.feedback, revision });
                revision = Number.isInteger(result.revision) ? result.revision : revision + 1;
                if (publish) await write("grade_publish", id, { assignment_id: assignment.id, enrollment_id: student.enrollment_id, revision });
                if (!active || current !== generation || token !== modalToken) return;
                modalBusy = false; closeModal();
                const target = $("learningContent"); target.replaceChildren(); await renderGradebook(target, pageOffset); note(publish ? "Evaluación publicada. El seminarista ya puede consultarla." : "Borrador guardado. El seminarista sigue viendo la última evaluación publicada.", "success");
                dashboardPromise = loadDashboard();
            } catch (error) {
                if (!active || current !== generation || token !== modalToken || unauthorized(error)) return;
                modalUncertain = !["22023", "PT409", "23505"].includes(error?.code); note(writeError(error), "error", $("learningDialogMessage"));
            } finally { if (modal && token === modalToken) { modalBusy = false; $("learningSave").disabled = modalUncertain; publishButton.disabled = modalUncertain; } }
        };
        const dialog = openDialog("Evaluar: " + student.name, (form, token) => saveGrade(form, token, false), "Guardar borrador");
        dialog.fields.append(node("h3", assignment.title));
        if (grade.submitted_at) dialog.fields.append(paragraph("Entregada: " + date(grade.submitted_at), "learning-meta")); else empty(dialog.fields, "El seminarista todavía no tiene una entrega registrada. Puedes registrar una calificación si corresponde.");
        if (grade.body) dialog.fields.append(paragraph(grade.body));
        const resource = external("Abrir trabajo entregado ↗", grade.url); if (resource) dialog.fields.append(resource);
        const files = node("div", undefined, "learning-files-area"); dialog.fields.append(files);
        window.PortalLearningFiles?.render(files, { courseId, assignmentId: assignment.id, canManage: true, enrollmentId: student.enrollment_id });
        field(dialog.fields, "score", "Calificación", { type: "number", required: true, min: 0, max: 10, step: 0.1, value: window.PortalGradeScale.format(grade.score) });
        field(dialog.fields, "feedback", "Comentarios para el seminarista", { textarea: true, rows: 5, max: 4000, value: grade.feedback });
        dialog.fields.append(paragraph("Última calificación publicada: " + score(grade.published_score), "learning-meta"));
        const publishButton = button("Publicar evaluación", () => { if (dialog.form.reportValidity()) void saveGrade(dialog.form, dialog.token, true); }, "learning-button secondary"); dialog.actions.insertBefore(publishButton, dialog.actions.lastChild);
        if (typeof grade.published_score === "number") {
            const hide = button("Retirar publicación", () => void submitModal("grade_unpublish", courseId, { assignment_id: assignment.id, enrollment_id: student.enrollment_id, revision }, dialog.token, async () => { const target = $("learningContent"); target.replaceChildren(); await renderGradebook(target, pageOffset); }), "learning-button danger"); dialog.actions.insertBefore(hide, dialog.actions.lastChild);
        }
        dialog.open();
    }

    window.addEventListener("portal-academic-deleted", () => {
        if (active) { dashboardPromise = loadDashboard(); navigate(true); }
    });
    window.addEventListener("portal-learning-files-changed", event => {
        if (active && courseId && event.detail?.courseId === courseId && !modal?.open) void refreshCourse();
        else if (active) dashboardPromise = loadDashboard();
    });
    window.PortalLearning = Object.freeze({ show, clear, navigate, openByCard });
})();

(() => {
    "use strict";
    const $ = id => document.getElementById(id);
    const nav = document.querySelector('[data-route="boletin"]');
    const panel = $("bulletinPanel"), admin = $("bulletinPermissions");
    const months = "Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre".split(" ");
    const zone = "America/Matamoros";
    const dateFormat = new Intl.DateTimeFormat("es-MX", { dateStyle: "long", timeZone: zone });
    let session = 0, view = 0, userId, draft;

    async function rpc(name, args = {}) {
        const { data, error } = await window.PortalAuth.getClient().rpc(name, args).retry(false);
        if (error) throw error;
        return data;
    }
    function closePermissions() {
        admin.hidden = true;
        admin.replaceChildren();
        $("workspaceBreadcrumb").textContent = "Mi campus / Personas";
    }
    function reset() {
        view++;
        panel.onpointerdown = null;
        panel.replaceChildren();
        admin.hidden = true;
        admin.replaceChildren();
    }
    function clear() {
        session++;
        nav.hidden = true;
        reset();
    }
    async function show({ role, id }) {
        userId = id;
        if (draft?.userId !== id || role !== "student") draft = undefined;
        const token = ++session;
        nav.hidden = true;
        if (role !== "student") return;
        try {
            const allowed = await rpc("portal_bulletin_can_edit");
            if (token !== session) return;
            if (allowed !== true) { draft = undefined; return; }
            nav.hidden = false;
            if (location.hash === "#boletin") window.PortalWorkspace.navigate();
        } catch { /* El acceso a los cursos es independiente del boletín. */ }
    }
    async function permissions(row) {
        reset();
        const token = view;
        admin.hidden = false;
        $("workspaceBreadcrumb").textContent = "Mi campus / Personas / Editar permisos";
        window.scrollTo(0, 0);
        admin.innerHTML = `
          <h1>Editar permisos</h1>
          <div class="dashboard-card bulletin-row">
            <span class="bulletin-avatar"></span>
            <div class="bulletin-grow"><strong id="editorName"></strong><div>Seminarista</div></div>
            <span class="bulletin-badge">Cuenta activa</span>
          </div>
          <div class="dashboard-card">
            <h2>Permisos adicionales</h2>
            <label class="bulletin-toggle">
              <span class="bulletin-grow"><strong>Responsable del boletín</strong><br>Puede publicar y restaurar ediciones en la página pública del seminario.</span>
              <span id="editorState"></span>
              <input type="checkbox" role="switch" aria-label="Responsable del boletín" disabled>
            </label>
            <p>Conserva su perfil de seminarista. Este permiso no da acceso a Control Escolar.</p>
            <p role="status">Consultando permiso…</p>
            <div class="bulletin-row bulletin-divider">
              <button type="button" class="bulletin-link bulletin-grow">← Volver a Personas</button>
              <button type="button" class="back-link">Cancelar</button>
              <button type="button" class="back-link control-create" disabled>Guardar cambios</button>
            </div>
          </div>`;
        admin.querySelector(".bulletin-avatar").textContent = row.full_name.trim().split(/\s+/).slice(0,2).map(w => w[0]).join("").toUpperCase();
        $("editorName").textContent = row.full_name;
        const [back, cancel, save] = admin.querySelectorAll("button");
        const toggle = admin.querySelector("input"), status = admin.querySelector('[role="status"]');
        let original;
        function update() {
            $("editorState").textContent = toggle.checked ? "Activado" : "Desactivado";
            save.disabled = toggle.checked === original;
        }
        back.onclick = cancel.onclick = () => { view++; closePermissions(); };
        toggle.onchange = () => { update(); status.textContent = ""; };
        async function sync(write) {
            toggle.disabled = save.disabled = true;
            back.disabled = cancel.disabled = write;
            if (write) status.textContent = "Guardando…";
            try {
                const result = await rpc("portal_bulletin_permission", {
                    p_student: row.id, p_enabled: write ? toggle.checked : null
                });
                if (token !== view) return;
                if (typeof result !== "boolean") throw Error();
                original = toggle.checked = result;
                toggle.disabled = false;
                update();
                status.textContent = write ? "Permiso guardado. El seminarista verá el cambio al actualizar el portal." : "";
            } catch {
                status.textContent = "No se pudo confirmar el permiso. Vuelve a Personas y consulta la cuenta.";
            } finally {
                back.disabled = cancel.disabled = false;
            }
        }
        save.onclick = () => sync(true);
        await sync(false);
    }

    function bookURL(id) {
        if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{6,64}$/.test(id)) throw Error();
        return "https://heyzine.com/flip-book/" + id + ".html#page/1";
    }
    function title(item) {
        if (!item.edition) return "Edición inicial";
        const [year, month] = item.edition.split("-");
        return months[Number(month)-1] + " " + year;
    }
    function navigate(route) {
        reset();
        if (route === "boletin") load();
    }
    async function load() {
        const token = ++view;
        panel.textContent = "Consultando boletín…";
        try {
            const data = await rpc("portal_bulletins_read");
            if (token === view) render(data);
        } catch (error) {
            if (token !== view) return;
            panel.textContent = error.code === "42501" ? "Ya no tienes permiso para publicar." : "No se pudo consultar el boletín. ";
            if (error.code === "42501") nav.hidden = true;
            else {
                const retry = document.createElement("button");
                retry.textContent = "Reintentar";
                retry.onclick = load;
                panel.append(retry);
            }
        }
    }

    function render(data, notice = "") {
        const token = view;
        const current = data.items.find(item => item.id === data.current);
        const today = new Intl.DateTimeFormat("es-MX", { year: "numeric", month: "numeric", timeZone: zone }).formatToParts(new Date());
        const part = type => Number(today.find(p => p.type === type).value);
        panel.innerHTML = `
          <h1>Boletín del seminario</h1>
          <div class="dashboard-card bulletin-row">
            <span class="bulletin-avatar"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20"/></svg></span>
            <div class="bulletin-grow">Boletín en la página pública<br><strong id="currentEdition"></strong></div>
            <span class="bulletin-badge">Publicado</span>
            <a class="back-link" target="_blank" rel="noopener noreferrer">Ver boletín ↗</a>
          </div>
          <form class="dashboard-card">
            <h2>Publicar nueva edición</h2>
            <p>Confirma el mes y el año de la edición, pega el enlace y revisa la vista previa.</p>
            <div class="bulletin-fields">
              <div class="bulletin-picker">
                <label for="editionMonth">Mes de edición</label>
                <button type="button" id="editionMonth" aria-expanded="false" aria-controls="monthOptions"></button>
                <div id="monthOptions" hidden></div>
              </div>
              <label>Año<select id="editionYear"></select></label>
              <label>Enlace de Heyzine<input id="editionUrl" type="url" placeholder="Pega aquí el enlace de Heyzine" required></label>
            </div>
            <div class="bulletin-row bulletin-end">
              <button type="button" id="previewEdition" class="back-link">Vista previa ↗</button>
              <button class="back-link control-create">Publicar boletín</button>
            </div>
            <div role="status" tabindex="-1"></div>
          </form>
          <div class="dashboard-card" id="bulletinHistory"><h2>Historial de ediciones</h2></div>`;
        $("currentEdition").textContent = title(current);
        panel.querySelector("a").href = bookURL(current.book_id);
        const status = panel.querySelector('[role="status"]');
        status.textContent = notice;
        const year = $("editionYear"), month = $("editionMonth"), options = $("monthOptions"), url = $("editionUrl");
        for (let y = Math.min(2100, part("year")+1); y >= 2000; y--) year.add(new Option(y, y));
        year.value = part("year");
        function expand(open) {
            options.hidden = !open;
            month.setAttribute("aria-expanded", String(open));
        }
        function choose(i) {
            month.value = String(i+1).padStart(2, "0");
            month.textContent = months[i];
            [...options.children].forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
            expand(false);
        }
        months.forEach((name, i) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = name;
            button.onclick = () => { choose(i); remember(); month.focus(); };
            options.append(button);
        });
        choose(part("month")-1);
        // Al volver de Heyzine el portal vuelve a validar la sesión y reconstruye la vista.
        // El borrador nunca sale de esta pestaña y solo se repone para el mismo editor.
        if (draft?.userId === userId && draft?.revision === data.revision) {
            choose(Number(draft.month)-1);
            year.value = draft.year;
            url.value = draft.url;
        }
        draft = undefined;
        panel.querySelector("form").oninput = remember;
        function remember() {
            draft = { userId, revision: data.revision, month: month.value, year: year.value, url: url.value };
        }
        month.onclick = () => expand(options.hidden);
        month.parentElement.onkeydown = event => {
            if (event.key === "Escape") { expand(false); month.focus(); }
        };
        month.parentElement.onfocusout = event => {
            if (event.relatedTarget && !month.parentElement.contains(event.relatedTarget)) expand(false);
        };
        panel.onpointerdown = event => {
            if (!month.parentElement.contains(event.target)) expand(false);
        };

        let saving = false;
        async function publish(args, question) {
            if (saving || !confirm(question)) return;
            saving = true;
            const buttons = panel.querySelectorAll("button,input,select");
            buttons.forEach(b => b.disabled = true);
            status.textContent = "Publicando…";
            status.focus();
            try {
                const result = await rpc("portal_bulletins_publish", { p_revision: data.revision, ...args });
                if (token !== view) return;
                render(result, "Boletín publicado. El enlace público se actualiza al abrir la página.");
                window.scrollTo(0, 0);
            } catch (error) {
                if (token !== view) return;
                if (error.code === "42501") {
                    nav.hidden = true;
                    panel.textContent = "Ya no tienes permiso para publicar.";
                    return;
                }
                status.textContent = error.code === "PT409" ? "La edición cambió mientras trabajabas. " : "No se pudo confirmar la publicación. ";
                const refresh = document.createElement("button");
                refresh.className = "bulletin-link";
                refresh.textContent = "Consultar publicación actual";
                refresh.onclick = load;
                status.append(refresh);
            }
        }
        function book() {
            const match = /^https:\/\/heyzine\.com\/flip-book\/([a-zA-Z0-9_-]{6,64})\.html(?:[?#].*)?$/.exec(url.value.trim());
            url.setCustomValidity(match ? "" : "Usa el enlace de Heyzine con el formato https://heyzine.com/flip-book/ejemplo.html");
            url.reportValidity();
            return match?.[1];
        }
        url.oninput = () => url.setCustomValidity("");
        $("previewEdition").onclick = () => {
            const id = book();
            if (id) {
                remember();
                window.open(bookURL(id), "_blank", "noopener,noreferrer");
            }
        };
        panel.querySelector("form").onsubmit = event => {
            event.preventDefault();
            const id = book();
            if (!id) return;
            const edition = year.value + "-" + month.value + "-01";
            const exists = data.items.some(item => item.edition === edition);
            const warning = exists ? "Ya hay una edición de ese mes. Se conservará en el historial. " : "";
            publish({ p_edition: edition, p_book_id: id }, warning + "¿Publicar " + title({edition}) + " en la página del seminario?");
        };
        const history = $("bulletinHistory");
        for (const item of data.items) {
            if (item.id === current.id) continue;
            const row = document.createElement("div");
            row.className = "bulletin-row bulletin-divider";
            row.innerHTML = `<b></b><span class="bulletin-grow"></span>
                <a target="_blank" rel="noopener noreferrer" class="bulletin-link">Ver ↗</a>
                <button type="button" class="back-link">Restaurar</button>`;
            row.querySelector("b").textContent = title(item);
            row.querySelector("span").textContent = item.published_at ? "Publicado el " + dateFormat.format(new Date(item.published_at)) : "Anterior al historial";
            row.querySelector("a").href = bookURL(item.book_id);
            row.querySelector("button").onclick = () => publish({ p_restore: item.id }, "¿Volver a publicar «" + title(item) + "»? La edición actual quedará en el historial.");
            history.append(row);
        }
        if (data.items.length === 1) history.append("Aquí aparecerán las ediciones anteriores.");
    }
    window.PortalBulletins = Object.freeze({ clear, show, navigate, permissions });
})();

(function () {
    "use strict";
    // Calificaciones escritas que todavía no se guardan. Este archivo solo avisa y
    // las recuerda en memoria: nunca escribe en el servidor ni en el navegador.
    let editor, kept, user, dialog, pendingGo;

    const pending = () => editor ? editor.count() : 0;

    function closeDialog() {
        pendingGo = undefined;
        if (!dialog) return;
        dialog.close();
        dialog.remove();
        dialog = undefined;
    }

    /* value: { key, count(), typed(), restore(values), title(), detail(), save?, discard, offset? } */
    function open(value) {
        closeDialog();
        editor = { ...value, hash: location.hash };
        if (kept?.key === value.key) {
            const { values } = kept;
            kept = undefined;
            value.restore(values);
        }
        return editor;
    }
    function release(value) {
        if (!value || editor !== value) return;
        editor = undefined;
        closeDialog();
    }
    // Conserva lo escrito mientras se vuelve a leer el curso o a verificar el acceso.
    function keep() {
        if (pending()) kept = { key: editor.key, offset: editor.offset, values: editor.typed() };
    }
    function discard() {
        kept = editor = undefined;
        closeDialog();
    }
    function show(profile) {
        const next = profile.id + "/" + profile.role;
        if (user !== next) kept = undefined;
        user = next;
    }

    function leave(go, verb = "salir") {
        if (!pending()) { go(); return; }
        pendingGo = go;
        if (dialog) return;
        const current = editor;
        const element = (tag, text, className) => {
            const node = document.createElement(tag);
            if (text) node.textContent = text;
            if (className) node.className = className;
            return node;
        };
        const d = dialog = element("dialog", "", "learning-dialog category-dialog unsaved-dialog");
        const title = element("h2", current.title());
        title.id = "unsavedDialogTitle";
        d.setAttribute("aria-labelledby", title.id);
        const status = element("p", "", "learning-status");
        status.setAttribute("role", "status");
        const actions = element("div", "", "category-actions");
        let saving = false;
        const button = (label, action, primary) => {
            const node = element("button", label, "learning-button" + (primary ? "" : " secondary"));
            node.type = "button";
            node.addEventListener("click", action);
            actions.append(node);
            return node;
        };
        const proceed = () => {
            const next = pendingGo;
            release(current);
            next?.();
        };
        const save = current.save?.();
        if (save) {
            button("Guardar y " + verb, async () => {
                if (saving) return;
                saving = true;
                for (const node of actions.children) node.disabled = true;
                status.className = "learning-status";
                status.textContent = "Guardando…";
                try {
                    const saved = await save();
                    if (dialog !== d) return;
                    if (saved) proceed();
                    else closeDialog();
                } catch (error) {
                    if (dialog !== d) return;
                    status.className = "learning-status error";
                    status.textContent = error.message;
                } finally {
                    saving = false;
                    for (const node of actions.children) node.disabled = false;
                }
            }, true);
        }
        button("Seguir aquí", closeDialog, !save);
        button(verb[0].toUpperCase() + verb.slice(1) + " " + current.discard, proceed);
        d.addEventListener("cancel", event => {
            event.preventDefault();
            if (!saving) closeDialog();
        });
        d.append(title, element("p", current.detail()), status, actions);
        document.body.append(d);
        d.showModal();
        actions.firstElementChild.focus();
    }

    // El enlace ya cambió la dirección: se regresa a la clase y se pregunta primero.
    function blocksNavigation() {
        if (!pending() || location.hash === editor.hash) return false;
        const destination = location.hash;
        history.replaceState(null, "", editor.hash);
        leave(() => { location.hash = destination; });
        return true;
    }

    window.addEventListener("beforeunload", event => {
        if (!pending()) return;
        event.preventDefault();
        event.returnValue = "";
    });

    window.PortalUnsavedGrades = Object.freeze({
        open, release, keep, discard, show, leave, blocksNavigation,
        keptOffset: key => kept?.key === key ? kept.offset : undefined
    });
}());

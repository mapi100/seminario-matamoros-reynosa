(function () {
    "use strict";
    const auth = window.PortalAuth;
    const eligible = person => person?.active && ["student", "professor"].includes(person.role);
    // Cada quien cambia la suya. Entre cuentas de Control Escolar no hay restablecimiento.
    const ownEligible = person => eligible(person) || person?.active && person.role === "control_escolar";
    const advice = "Usa al menos 8 caracteres y un número.";
    const uncertain = "No se pudo confirmar el cambio. Comprueba el acceso antes de volver a intentarlo.";
    let profile, dialog;

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(label, action, className) {
        const node = element("button", label, className);
        node.type = "button";
        node.addEventListener("click", action);
        return node;
    }

    function accessButton(title, person) {
        const node = button(title, () => openDialog(title, person), "back-link password-access");
        node.setAttribute("aria-haspopup", "dialog");
        node.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v4"/></svg>');
        return node;
    }

    const own = accessButton("Cambiar mi contraseña");
    own.hidden = true;
    document.getElementById("mi-perfil").append(own);

    function field(form, id, caption, current = false) {
        const label = element("label", caption);
        label.htmlFor = id;
        const box = element("div", "", "pwd-input");
        const input = element("input");
        input.id = id;
        input.type = "password";
        input.autocomplete = current ? "current-password" : "new-password";
        input.required = true;
        if (!current) {
            input.maxLength = 128;
            input.minLength = 8;
            input.pattern = "(?=.*[0-9]).{8,}";
            input.title = advice;
        }
        const eye = button("", () => {
            const visible = input.type === "password";
            input.type = visible ? "text" : "password";
            eye.setAttribute("aria-pressed", String(visible));
        });
        eye.setAttribute("aria-label", "Mostrar " + caption.toLowerCase());
        eye.setAttribute("aria-controls", id);
        eye.setAttribute("aria-pressed", "false");
        eye.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M3 3l18 18"/></svg>';
        box.append(input, eye);
        form.append(label, box);
        return input;
    }

    function identity(person) {
        const card = element("div", "", "pwd-person");
        const info = element("div");
        const initials = person.full_name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");
        info.append(element("strong", person.full_name),
            element("small", auth.roleLabels[person.role] + (person.email ? " · " + person.email : "")));
        card.append(element("span", initials.toUpperCase()), info);
        return card;
    }

    async function adminRequest(person, password) {
        const body = {action: "check", target: person.id, revision: person.management_revision, role: person.role, search: person.full_name};
        if (password !== undefined) Object.assign(body, {action: "reset", verified: true, password});
        const {data, error} = await auth.getClient().functions.invoke("reset-password", {body});
        if (data?.ok === true && !error) return "";
        const status = error?.context?.status;
        if (status === 503) {
            const detail = await error.context.json().catch(() => null);
            const messages = {
                RP_CONFIG: "Falta configurar las claves del servidor.",
                RP_AUTH: "Supabase no pudo verificar la sesión.",
                RP_PROFILE: "No se pudo consultar tu perfil de Control Escolar.",
                RP_PEOPLE: "No se pudo consultar el directorio de Personas."
            };
            if (detail && Object.hasOwn(messages, detail.code)) return messages[detail.code] + " (" + detail.code + ")";
        }
        if (status === 409) return "La cuenta cambió. Actualiza la lista de personas.";
        if (status === 401) return "No se pudo validar la sesión. Vuelve a iniciar sesión.";
        if (status === 403) return "No tienes permiso para restablecer esta contraseña.";
        if (status === 422) return "Elige otra contraseña que cumpla los requisitos de seguridad.";
        if (status === 429) return "Demasiados intentos. Espera unos minutos.";
        return password === undefined || status === 404
            ? "El restablecimiento no está disponible. Pide al administrador que revise la función en Supabase."
            : uncertain;
    }

    async function changeOwn(id, current, password, active) {
        const {url, publishableKey} = window.PORTAL_SUPABASE_CONFIG;
        const client = auth.getClient();
        const {data: {session}} = await client.auth.getSession();
        if (!session) return "Vuelve a iniciar sesión.";
        const {data: {user}} = await client.auth.getUser(session.access_token);
        if (!user?.email || user.id !== id || !active()) return "Vuelve a iniciar sesión.";

        // Check the old password without replacing the portal session, even when
        // Auth does not enforce current_password at the project level.
        const verifier = window.supabase.createClient(url, publishableKey, {
            auth: {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false,
                storageKey:"seminario-password-check"}
        });
        const {data, error} = await verifier.auth.signInWithPassword({email:user.email, password:current});
        if (error?.status === 429) return "Demasiados intentos. Espera unos minutos.";
        if (error) return error.code === "invalid_credentials" ? "La contraseña actual es incorrecta." :
            "No se pudo verificar tu contraseña actual.";
        await verifier.auth.signOut({scope:"local"});
        if (data.user?.id !== id || !active()) return "Vuelve a iniciar sesión.";

        // Bind the write to the same verified token, even if another tab changes accounts.
        const result = await fetch(url + "/auth/v1/user", {
            method:"PUT", headers:{apikey:publishableKey, Authorization:"Bearer " + session.access_token,
                "Content-Type":"application/json"},
            body:JSON.stringify({password, current_password:current}), signal:AbortSignal.timeout(15000)
        });
        if (result.status === 429) return "Demasiados intentos. Espera unos minutos.";
        if ([400,422].includes(result.status)) return "Revisa tu contraseña actual y elige una nueva que cumpla los requisitos.";
        if (result.status === 401) return "Vuelve a iniciar sesión.";
        return result.ok && (await result.json()).id === id ? "" : uncertain;
    }

    async function openDialog(title, person) {
        const actor = profile;
        if (dialog || !actor || (person ? actor.role !== "control_escolar" : !ownEligible(actor))) return;
        const view = dialog = element("dialog", "", "pwd");
        const active = () => dialog === view && view.open && profile === actor;
        const heading = element("h2", title);
        heading.id = "pwdTitle";
        view.setAttribute("aria-labelledby", heading.id);
        const note = element("p", "", "pwd-note");
        note.setAttribute("role", "status");
        const form = element("form");
        form.method = "post";
        if (person) form.autocomplete = "off";
        const cancel = button("Cancelar", () => view.close());
        const save = element("button", person ? title : "Guardar cambios", "pwd-save");
        save.type = "submit";
        const actions = element("div", "", "pwd-actions");
        actions.append(cancel, save);
        view.append(heading);
        if (person) view.append(identity(person));
        const current = person ? null : field(form, "pwdCurrent", "Contraseña actual", true);
        const password = field(form, "pwdNew", "Nueva contraseña");
        const tip = element("small", advice);
        tip.id = "pwdAdvice";
        password.setAttribute("aria-describedby", tip.id);
        form.append(tip);
        const repeat = field(form, "pwdRepeat", "Confirmar nueva contraseña");
        const verified = element("input");
        if (person) {
            password.autocomplete = repeat.autocomplete = "off";
            verified.type = "checkbox";
            verified.required = true;
            const check = element("label", "", "pwd-check");
            check.append(verified, "Verifiqué la identidad del " + auth.roleLabels[person.role].toLowerCase() + ".");
            form.append(check, element("small", "Se reemplazará la contraseña anterior. Entrega la nueva en privado."));
        }
        form.append(note, actions);
        view.append(form);
        let busy = false;
        view.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
        view.addEventListener("close", () => {
            form.reset();
            view.remove();
            if (dialog === view) dialog = null;
        });
        form.addEventListener("input", () => { if (!busy) note.textContent = ""; });
        form.addEventListener("submit", async event => {
            event.preventDefault();
            if (busy || !active() || !form.reportValidity()) return;
            if (password.value !== repeat.value) {
                note.textContent = "Las contraseñas no coinciden.";
                repeat.focus();
                return;
            }
            if (current && current.value === password.value) {
                note.textContent = "Elige una contraseña distinta de la actual.";
                password.focus();
                return;
            }
            busy = true;
            form.querySelectorAll("input,button").forEach(node => node.disabled = true);
            note.textContent = "Guardando…";
            let message;
            try {
                const result = await auth.checkAccess();
                if (!active()) return;
                if (result.status !== "authorized" || result.profile.id !== actor.id || result.profile.role !== actor.role) {
                    message = "Vuelve a iniciar sesión.";
                } else {
                    message = person ? await adminRequest(person, password.value)
                        : await changeOwn(actor.id, current.value, password.value, active);
                }
            } catch { message = uncertain; }
            if (!active()) return;
            busy = false;
            form.reset();
            if (!message || message === uncertain) {
                note.textContent = message || (person ? "Contraseña restablecida. Entrégala en privado." : "Tu contraseña se actualizó.");
                if (!message) note.classList.add("pwd-success");
                const close = button("Cerrar", () => view.close());
                form.replaceChildren(note, close);
                close.focus();
            } else {
                note.textContent = message;
                form.querySelectorAll("input,button").forEach(node => node.disabled = false);
                form.querySelectorAll('[aria-pressed="true"]').forEach(node => node.click());
                (current || password).focus();
            }
        });
        document.body.append(view);
        if (person) {
            // Do not ask for credentials until the deployed function confirms access.
            const status = element("p", "Verificando permisos…");
            const close = button("Cerrar", () => view.close());
            form.hidden = true;
            view.append(status, close);
            view.showModal();
            const message = await adminRequest(person).catch(() => "No se pudo verificar el acceso.");
            if (!active()) return;
            if (message) { status.textContent = message; return; }
            status.remove();
            close.remove();
            form.hidden = false;
            password.focus();
        } else view.showModal();
    }

    function dismiss() {
        dialog?.querySelector("form")?.reset();
        dialog?.close();
        dialog = null;
    }
    window.addEventListener("hashchange", dismiss);
    window.PortalPasswords = Object.freeze({
        show(person) { profile = person; own.hidden = !ownEligible(person); },
        clear() { profile = null; own.hidden = true; dismiss(); },
        addReset(container, person) {
            if (profile?.role === "control_escolar" && eligible(person) && person.id !== profile.id) {
                container.append(accessButton("Restablecer contraseña", person));
            }
        }
    });
})();

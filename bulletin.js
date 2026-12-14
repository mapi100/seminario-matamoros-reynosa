// El enlace original sigue disponible sin JavaScript o sin conexión al catálogo.
(() => {
    "use strict";
    const link = document.querySelector(".nav-boletin");
    const config = window.PORTAL_SUPABASE_CONFIG;
    if (!link || !config) return;

    let request = 0;
    async function refresh() {
        if (document.visibilityState === "hidden") return;
        const token = ++request;
        try {
            const response = await fetch(config.url + "/rest/v1/rpc/portal_bulletin_current", {
                method: "POST", credentials: "omit", cache: "no-store",
                headers: { apikey: config.publishableKey, "Content-Type": "application/json" },
                body: "{}"
            });
            if (!response.ok) return;
            const id = await response.json();
            if (token === request && typeof id === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(id)) {
                link.href = "https://heyzine.com/flip-book/" + id + ".html#page/1";
            }
        } catch { /* Mantener el último enlace disponible. */ }
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
})();

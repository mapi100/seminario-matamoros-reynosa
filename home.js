// Sin JavaScript los enlaces y la historia siguen disponibles completos.
(() => {
    const menu = document.querySelector(".menu-toggle");
    const nav = document.getElementById("main-nav");
    const historyToggle = document.querySelector(".history-toggle");
    const historyBox = document.querySelector(".seminary-history");
    const mobile = window.matchMedia("(max-width: 760px)");

    function closeMenu() {
        menu.setAttribute("aria-expanded", "false");
    }

    menu.hidden = false;
    menu.addEventListener("click", () => {
        menu.setAttribute("aria-expanded", menu.getAttribute("aria-expanded") !== "true");
    });
    document.addEventListener("click", event => {
        if (!menu.contains(event.target)) closeMenu();
    });
    document.addEventListener("focusin", event => {
        if (!menu.contains(event.target) && !nav.contains(event.target)) closeMenu();
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
            closeMenu();
            menu.focus();
        }
    });
    window.matchMedia("(max-width: 1100px)").addEventListener("change", closeMenu);

    function adaptHistory() {
        historyToggle.hidden = !mobile.matches;
        historyBox.tabIndex = mobile.matches ? -1 : 0;
    }

    historyToggle.addEventListener("click", () => {
        const expand = historyToggle.getAttribute("aria-expanded") !== "true";
        historyToggle.setAttribute("aria-expanded", expand);
        historyToggle.textContent = expand ? "Mostrar menos" : "Leer la historia completa";
    });
    mobile.addEventListener("change", adaptHistory);
    adaptHistory();
})();

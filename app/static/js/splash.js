const bootScreen = document.getElementById("boot-screen");
const appContent = [...document.querySelectorAll("header, main, footer, #gesture-panel, #picture-dialog")];
const bootStartedAt = performance.now();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const minimumDisplayMs = reducedMotion ? 250 : 1900;
let bootFinished = false;

appContent.forEach((element) => { element.inert = true; });

function finishBootScreen() {
    if (bootFinished || !bootScreen) return;
    bootFinished = true;
    const remaining = Math.max(0, minimumDisplayMs - (performance.now() - bootStartedAt));

    window.setTimeout(() => {
        bootScreen.classList.add("is-leaving");
        window.setTimeout(() => {
            bootScreen.remove();
            appContent.forEach((element) => { element.inert = false; });
            document.body.classList.remove("is-loading");
        }, reducedMotion ? 80 : 850);
    }, remaining);
}

window.addEventListener("nasa-app-ready", finishBootScreen, { once: true });
window.setTimeout(finishBootScreen, 7000);

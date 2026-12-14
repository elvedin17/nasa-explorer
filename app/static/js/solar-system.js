const PLANETS = {
    mercury: { order: "01", name: "Mercury", kind: "Terrestrial planet", position: "1st planet from the Sun", description: "The smallest planet, Mercury orbits closest to the Sun." },
    venus: { order: "02", name: "Venus", kind: "Terrestrial planet", position: "2nd planet from the Sun", description: "Its dense atmosphere makes Venus the hottest planetary surface in the solar system." },
    earth: { order: "03", name: "Earth", kind: "Terrestrial planet", position: "3rd planet from the Sun", description: "Our home and the only known world with life." },
    mars: { order: "04", name: "Mars", kind: "Terrestrial planet", position: "4th planet from the Sun", description: "The Red Planet preserves signs of a watery past." },
    jupiter: { order: "05", name: "Jupiter", kind: "Gas giant", position: "5th planet from the Sun", description: "The largest planet in the solar system, with immense storms in its atmosphere." },
    saturn: { order: "06", name: "Saturn", kind: "Gas giant", position: "6th planet from the Sun", description: "A gas giant surrounded by a vast system of icy and rocky rings." },
    uranus: { order: "07", name: "Uranus", kind: "Ice giant", position: "7th planet from the Sun", description: "Its highly tilted axis makes Uranus rotate almost on its side." },
    neptune: { order: "08", name: "Neptune", kind: "Ice giant", position: "8th planet from the Sun", description: "The most distant planet is a blue ice giant with a dynamic atmosphere." },
};

const PLANET_KEYS = Object.keys(PLANETS);
const planetButtons = [...document.querySelectorAll("button[data-planet]")];
const detail = document.getElementById("planet-detail");
const heldPlanet = document.getElementById("held-planet");
const solarToggle = document.getElementById("solar-hand-toggle");
const solarStatus = document.getElementById("solar-hand-status");
const solarSection = document.getElementById("solar-system");
const solarLayout = document.querySelector(".solar-layout");
const cameraPanel = document.getElementById("gesture-panel");
let currentPlanet = "earth";
let solarModeRequested = false;
let holderHand = "Left";
let transferPending = false;
let transferHand = null;
const handPose = {
    Left: { stable: null, candidate: null, since: 0 },
    Right: { stable: null, candidate: null, since: 0 },
};

function setSolarStatus(message) {
    if (solarStatus && solarStatus.textContent !== message) solarStatus.textContent = message;
}

function selectPlanet(key) {
    const planet = PLANETS[key];
    if (!planet || !detail) return;

    currentPlanet = key;
    detail.dataset.planet = key;
    document.getElementById("planet-order").innerHTML = `${planet.order} <i>/ 08</i>`;
    document.getElementById("planet-kind").textContent = planet.kind;
    document.getElementById("planet-name").textContent = planet.name;
    document.getElementById("planet-description").textContent = planet.description;
    document.getElementById("planet-position").textContent = planet.position;
    heldPlanet.dataset.planet = key;
    heldPlanet.querySelector(".held-planet-label").textContent = planet.name.toLocaleUpperCase("en-US");

    for (const button of planetButtons) {
        const selected = button.dataset.planet === key;
        button.setAttribute("aria-pressed", String(selected));
        button.classList.toggle("is-selected", selected);
    }
}

function selectNextPlanet() {
    const nextIndex = (PLANET_KEYS.indexOf(currentPlanet) + 1) % PLANET_KEYS.length;
    selectPlanet(PLANET_KEYS[nextIndex]);
}

function resetHandPoses() {
    for (const pose of Object.values(handPose)) {
        pose.stable = null;
        pose.candidate = null;
        pose.since = 0;
    }
    holderHand = "Left";
    transferPending = false;
    transferHand = null;
    heldPlanet.classList.remove("is-dissolving", "is-arriving");
    heldPlanet.hidden = true;
}

function dockCameraBesideSystem() {
    solarLayout.classList.add("solar-ar-layout");
    cameraPanel.classList.add("solar-camera-docked");
    solarLayout.append(cameraPanel);
    solarSection.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
    });
}

function restoreCameraPanel() {
    cameraPanel.classList.remove("solar-camera-docked");
    document.body.append(cameraPanel);
    solarLayout.classList.remove("solar-ar-layout");
}

function requestSolarMode() {
    if (solarModeRequested) {
        solarToggle.disabled = true;
        solarToggle.textContent = "STOPPING CAMERA …";
        window.dispatchEvent(new CustomEvent("nasa-solar-control-stop"));
        return;
    }
    solarModeRequested = true;
    resetHandPoses();
    solarToggle.disabled = true;
    solarToggle.textContent = "STARTING CAMERA …";
    solarToggle.setAttribute("aria-pressed", "true");
    setSolarStatus("Starting the camera and hand tracking …");
    dockCameraBesideSystem();
    window.dispatchEvent(new CustomEvent("nasa-solar-control-request"));
}

function finishSolarMode(message = "Camera controls stopped.") {
    solarModeRequested = false;
    solarToggle.disabled = false;
    solarToggle.textContent = "HOLD A PLANET IN YOUR HAND";
    solarToggle.setAttribute("aria-pressed", "false");
    resetHandPoses();
    restoreCameraPanel();
    setSolarStatus(message);
}

function findHands(detailData) {
    const result = {};
    const landmarks = detailData?.landmarks || [];
    const handedness = detailData?.handedness || [];
    for (let index = 0; index < landmarks.length; index += 1) {
        const label = handedness[index]?.[0]?.categoryName;
        const score = handedness[index]?.[0]?.score ?? 1;
        if ((label === "Left" || label === "Right") && score >= 0.55) result[label] = landmarks[index];
    }
    return result;
}

function classifyHandPose(landmarks) {
    const wrist = landmarks[0];
    const fingers = [[8, 6], [12, 10], [16, 14], [20, 18]];
    let extended = 0;
    for (const [tipIndex, jointIndex] of fingers) {
        const tip = landmarks[tipIndex];
        const joint = landmarks[jointIndex];
        const tipDistance = Math.hypot(tip.x - wrist.x, tip.y - wrist.y);
        const jointDistance = Math.hypot(joint.x - wrist.x, joint.y - wrist.y);
        if (tipDistance > jointDistance * 1.12) extended += 1;
    }
    if (extended >= 3) return "open";
    if (extended <= 1) return "closed";
    return "neutral";
}

function handPalmCenter(landmarks) {
    const palm = [0, 5, 9, 13, 17].map((index) => landmarks[index]);
    const center = palm.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
    center.x /= palm.length;
    center.y /= palm.length;
    return center;
}

function positionHeldPlanet(landmarks) {
    if (!landmarks) {
        heldPlanet.hidden = true;
        return;
    }
    const center = handPalmCenter(landmarks);
    const handWidth = Math.hypot(landmarks[5].x - landmarks[17].x, landmarks[5].y - landmarks[17].y);
    const size = Math.max(50, Math.min(92, handWidth * 320 * 2.7));
    heldPlanet.style.left = `${(1 - center.x) * 100}%`;
    heldPlanet.style.top = `${center.y * 100}%`;
    heldPlanet.style.setProperty("--held-size", `${size}px`);
    heldPlanet.hidden = false;
}

function transferPlanet(toHand) {
    selectNextPlanet();
    holderHand = toHand;
    transferPending = false;
    transferHand = null;
    heldPlanet.classList.remove("is-dissolving");
    heldPlanet.classList.add("is-arriving");
    setTimeout(() => heldPlanet.classList.remove("is-arriving"), 760);
    setSolarStatus(`${PLANETS[currentPlanet].name} is now in your ${toHand === "Left" ? "left" : "right"} hand · close and reopen your free hand to switch.`);
}

function onStablePose(handName, previous, next) {
    if (handName === holderHand) return;
    if (next === "closed" && previous === "open" && !transferPending) {
        transferPending = true;
        transferHand = handName;
        heldPlanet.classList.remove("is-arriving");
        heldPlanet.classList.add("is-dissolving");
        setSolarStatus(`${PLANETS[currentPlanet].name} is dissolving · open your ${handName === "Left" ? "left" : "right"} hand to move the next planet.`);
        return;
    }
    if (next === "open" && previous === "closed" && transferPending && transferHand === handName) {
        transferPlanet(handName);
    }
}

function updateStablePose(handName, rawPose, now) {
    const state = handPose[handName];
    if (rawPose === "neutral") {
        state.candidate = null;
        state.since = 0;
        return;
    }
    if (rawPose !== state.candidate) {
        state.candidate = rawPose;
        state.since = now;
        return;
    }
    if (now - state.since < 150 || state.stable === rawPose) return;
    const previous = state.stable;
    state.stable = rawPose;
    onStablePose(handName, previous, rawPose);
}

function handleSolarHandFrame(event) {
    if (!solarModeRequested) return;
    const hands = findHands(event.detail);
    const holder = hands[holderHand];
    const freeHandName = holderHand === "Left" ? "Right" : "Left";
    const freeHand = hands[freeHandName];

    if (holder && freeHand) {
        updateStablePose(freeHandName, classifyHandPose(freeHand), performance.now());
        positionHeldPlanet(hands[holderHand]);
        if (!transferPending) {
            setSolarStatus(`Planet in your ${holderHand === "Left" ? "left" : "right"} hand · close and reopen your free hand.`);
        } else {
            setSolarStatus(`Planet is dissolving · open your ${freeHandName === "Left" ? "left" : "right"} hand.`);
        }
        return;
    }

    if (holder) positionHeldPlanet(holder);
    else heldPlanet.hidden = true;
    if (transferPending) {
        setSolarStatus(`Planet is dissolving · show and open your ${transferHand === "Left" ? "left" : "right"} hand.`);
    } else if (!holder) {
        setSolarStatus(`Show your ${holderHand === "Left" ? "left" : "right"} hand in the camera to hold the planet.`);
    } else {
        setSolarStatus(`Show your ${freeHandName === "Left" ? "left" : "right"} hand too, and open it first.`);
    }
}

for (const button of planetButtons) {
    button.addEventListener("click", () => selectPlanet(button.dataset.planet));
}
solarToggle.addEventListener("click", requestSolarMode);
window.addEventListener("nasa-solar-hand-frame", handleSolarHandFrame);
window.addEventListener("nasa-solar-control-started", () => {
    if (!solarModeRequested) return;
    solarToggle.disabled = false;
    solarToggle.textContent = "STOP PLANET HAND MODE";
    solarToggle.setAttribute("aria-pressed", "true");
    setSolarStatus("Your left hand holds the planet · first open your right hand, then make a fist and open it again.");
});
window.addEventListener("nasa-solar-control-stopped", () => finishSolarMode("Camera controls stopped."));
window.addEventListener("nasa-solar-control-failed", (event) => finishSolarMode(event.detail?.message || "Could not start the camera or hand tracking."));
window.addEventListener("nasa-solar-camera-status", (event) => {
    if (solarModeRequested && ["loading", "error"].includes(event.detail?.phase)) setSolarStatus(event.detail.message);
});

selectPlanet("earth");

const startButton = document.getElementById("gesture-toggle");
const stopButton = document.getElementById("gesture-stop");
const panel = document.getElementById("gesture-panel");
const video = document.getElementById("gesture-video");
const canvas = document.getElementById("gesture-canvas");
const context = canvas.getContext("2d", { alpha: true });
const guide = document.getElementById("gesture-guide");
const status = document.getElementById("gesture-status");
const progress = document.getElementById("gesture-progress");
const progressBar = progress.parentElement;
const helpText = panel.querySelector("small");

const CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15],
    [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];
const INDEX_BONES = new Set(["0-5", "5-6", "6-7", "7-8"]);
const WORKER_FRAME_WIDTH = 320;
const WORKER_FRAME_HEIGHT = 240;
const FRAME_INTERVAL_MS = 40;
const CALIBRATION_MS = 450;
const START_DISTANCE = 0.065;
const SWIPE_DISTANCE = 0.19;
const RETURN_DISTANCE = 0.09;
const REARM_STABILITY_DISTANCE = 0.025;
const REARM_DWELL_MS = 350;

let stream = null;
let worker = null;
let workerReady = false;
let framePending = false;
let frameLoop = 0;
let lastVideoTime = -1;
let lastFrameAt = 0;
let starting = false;
let stopRequested = false;
let handLostAt = null;
let pointing = false;
let gesturePhase = "searching";
let phaseAnchor = null;
let neutralAnchor = null;
let neutralSince = 0;
let rearmSince = null;
let rearmAnchor = null;
let swipeStartedAt = 0;
let swipeDirection = null;
let filteredPoint = null;
let lastRawPoint = null;
let lastFilterTime = 0;
let filterVelocity = { x: 0, y: 0 };
let solarControlMode = false;

function setGestureStatus(message, phase = gesturePhase, value = 0) {
    gesturePhase = phase;
    if (status.textContent !== message) status.textContent = message;
    status.dataset.phase = phase;
    progress.style.width = `${Math.max(0, Math.min(100, value))}%`;
    progressBar.setAttribute("aria-valuenow", String(Math.round(value)));
    if (solarControlMode) {
        window.dispatchEvent(new CustomEvent("nasa-solar-camera-status", { detail: { message, phase } }));
    }
}

function emitGesture(gesture, message) {
    window.dispatchEvent(new CustomEvent("nasa-hand-gesture", { detail: { gesture } }));
    setGestureStatus(message, "return", 35);
}

function resetGestureState() {
    pointing = false;
    gesturePhase = "searching";
    phaseAnchor = null;
    neutralAnchor = null;
    neutralSince = 0;
    rearmSince = null;
    rearmAnchor = null;
    swipeStartedAt = 0;
    swipeDirection = null;
    filteredPoint = null;
    lastRawPoint = null;
    lastFilterTime = 0;
    filterVelocity = { x: 0, y: 0 };
    setGestureStatus("Place your left hand inside the marked area …", "searching", 0);
}

function clearCamera() {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
}

function indexExtension(landmarks) {
    const base = landmarks[5];
    const joint = landmarks[6];
    const tip = landmarks[8];
    const baseToTip = Math.hypot(tip.x - base.x, tip.y - base.y);
    const baseToJoint = Math.hypot(joint.x - base.x, joint.y - base.y);
    return baseToTip / Math.max(baseToJoint, 0.001);
}

function drawHand(landmarks, point) {
    if (canvas.width !== WORKER_FRAME_WIDTH || canvas.height !== WORKER_FRAME_HEIGHT) {
        canvas.width = WORKER_FRAME_WIDTH;
        canvas.height = WORKER_FRAME_HEIGHT;
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.shadowBlur = 0;

    for (const [from, to] of CONNECTIONS) {
        const active = INDEX_BONES.has(`${from}-${to}`);
        context.beginPath();
        context.moveTo(landmarks[from].x * canvas.width, landmarks[from].y * canvas.height);
        context.lineTo(landmarks[to].x * canvas.width, landmarks[to].y * canvas.height);
        context.strokeStyle = active ? "rgba(131, 240, 226, .98)" : "rgba(172, 181, 255, .64)";
        context.lineWidth = active ? 3 : 2;
        context.stroke();
    }
    for (let index = 0; index < landmarks.length; index += 1) {
        const landmark = landmarks[index];
        context.beginPath();
        context.arc(landmark.x * canvas.width, landmark.y * canvas.height, index === 8 ? 4 : 2.2, 0, Math.PI * 2);
        context.fillStyle = index === 8 ? "#ffffff" : "#83f0e2";
        context.fill();
    }

    // The preview and overlay are mirrored. Convert the filtered preview position back to camera space.
    context.beginPath();
    context.arc((1 - point.x) * canvas.width, point.y * canvas.height, 12, 0, Math.PI * 2);
    context.strokeStyle = "#83f0e2";
    context.lineWidth = 2.5;
    context.shadowColor = "#83f0e2";
    context.shadowBlur = 10;
    context.stroke();
    context.shadowBlur = 0;
}

function smoothIndexPoint(landmark, now) {
    const raw = { x: 1 - landmark.x, y: landmark.y };
    if (!filteredPoint) {
        filteredPoint = raw;
        lastRawPoint = raw;
        lastFilterTime = now;
        return filteredPoint;
    }

    const dt = Math.max(0.016, Math.min(0.2, (now - lastFilterTime) / 1000));
    lastFilterTime = now;
    const minCutoff = 1.5;
    const beta = 0.28;
    const derivativeCutoff = 1.0;
    const alpha = (cutoff) => {
        const tau = 1 / (2 * Math.PI * cutoff);
        return 1 / (1 + tau / dt);
    };

    for (const axis of ["x", "y"]) {
        const velocity = (raw[axis] - lastRawPoint[axis]) / dt;
        filterVelocity[axis] += alpha(derivativeCutoff) * (velocity - filterVelocity[axis]);
        const cutoff = minCutoff + beta * Math.abs(filterVelocity[axis]);
        filteredPoint[axis] += alpha(cutoff) * (raw[axis] - filteredPoint[axis]);
    }
    lastRawPoint = raw;
    return filteredPoint;
}

function calibratePoint(point, now) {
    if (gesturePhase !== "calibrating") {
        neutralAnchor = { ...point };
        neutralSince = now;
        setGestureStatus("Hold your finger still briefly to calibrate …", "calibrating", 0);
        return;
    }

    const movement = Math.hypot(point.x - neutralAnchor.x, point.y - neutralAnchor.y);
    if (movement > 0.045) {
        neutralAnchor = { ...point };
        neutralSince = now;
    }
    const progressValue = ((now - neutralSince) / CALIBRATION_MS) * 100;
    if (progressValue >= 100) {
        phaseAnchor = { ...point };
        rearmSince = null;
        setGestureStatus("Ready · swipe clearly in one direction", "ready", 100);
    } else {
        setGestureStatus("Calibrating your starting position …", "calibrating", progressValue);
    }
}

function handleReadyPoint(point, now) {
    const dx = point.x - phaseAnchor.x;
    const dy = point.y - phaseAnchor.y;
    const distance = Math.hypot(dx, dy);

    if (gesturePhase === "return") {
        if (distance <= RETURN_DISTANCE) {
            if (!rearmAnchor || Math.hypot(point.x - rearmAnchor.x, point.y - rearmAnchor.y) > REARM_STABILITY_DISTANCE) {
                rearmAnchor = { ...point };
                rearmSince = now;
            }
            const value = 35 + ((now - rearmSince) / REARM_DWELL_MS) * 65;
            if (now - rearmSince >= REARM_DWELL_MS) {
                phaseAnchor = { ...point };
                rearmSince = null;
                rearmAnchor = null;
                setGestureStatus("Ready for the next swipe", "ready", 100);
            } else {
                setGestureStatus("Return to the starting position …", "return", value);
            }
        } else {
            rearmSince = null;
            rearmAnchor = null;
            setGestureStatus("Swipe detected · return to the starting position first", "return", 25);
        }
        return;
    }

    if (gesturePhase === "tracking") {
        if (now - swipeStartedAt > 1400) {
            phaseAnchor = { ...point };
            swipeDirection = null;
            setGestureStatus("No clear swipe · starting position reset", "ready", 100);
            return;
        }
        if (distance < 0.045) {
            swipeDirection = null;
            setGestureStatus("Ready · swipe clearly in one direction", "ready", 100);
            return;
        }

        if (!swipeDirection) {
            if (Math.abs(dx) > Math.abs(dy) * 1.4) swipeDirection = dx < 0 ? "left" : "right";
            else if (Math.abs(dy) > Math.abs(dx) * 1.4) swipeDirection = dy < 0 ? "up" : "down";
        }

        const signedDistance = {
            left: -dx,
            right: dx,
            up: -dy,
            down: dy,
        }[swipeDirection] || 0;
        const trackingProgress = Math.min(100, 45 + (Math.max(0, signedDistance) / SWIPE_DISTANCE) * 55);
        if (signedDistance >= SWIPE_DISTANCE) {
            if (swipeDirection === "left" || swipeDirection === "right") {
                emitGesture(swipeDirection, "Image changed · return to the starting position");
            } else if (swipeDirection === "down") {
                emitGesture("favorite", "Favorite toggled · return to the starting position");
            } else {
                emitGesture("toggle-explanation", "Explanation toggled · return to the starting position");
            }
        } else {
            const directionLabel = { left: "left", right: "right", up: "up", down: "down" }[swipeDirection];
            setGestureStatus(
                directionLabel ? `Swipe ${directionLabel} · keep moving in the same direction` : "Swipe detected · hold a clear direction",
                "tracking",
                trackingProgress,
            );
        }
        return;
    }

    if (distance >= START_DISTANCE) {
        gesturePhase = "tracking";
        swipeStartedAt = now;
        swipeDirection = null;
        setGestureStatus("Swipe detected · keep moving in the same direction", "tracking", 45);
    } else {
        // Tiny idle drift follows the hand slowly; it cannot build up into a swipe.
        phaseAnchor.x += dx * 0.035;
        phaseAnchor.y += dy * 0.035;
    }
}

function findLeftHand(result) {
    for (let index = 0; index < (result.landmarks || []).length; index += 1) {
        const handedness = result.handedness?.[index]?.[0];
        // Use MediaPipe's direct label so this follows the user's physical left hand.
        if (handedness?.categoryName === "Left" && handedness.score >= 0.6) {
            return result.landmarks[index];
        }
    }
    return null;
}

function handleDetection(result, now) {
    const hand = findLeftHand(result);
    if (!hand) {
        if (handLostAt === null) handLostAt = now;
        if (now - handLostAt > 280) {
            resetGestureState();
            context.clearRect(0, 0, canvas.width, canvas.height);
            guide.hidden = false;
            setGestureStatus(result.landmarks?.length
                ? "Show your left hand inside the marked area …"
                : "Place your left hand inside the marked area …", "searching", 0);
        }
        return;
    }

    handLostAt = null;
    guide.hidden = true;
    const extension = indexExtension(hand);
    if (pointing ? extension < 1.12 : extension < 1.25) {
        pointing = false;
        gesturePhase = "pointing";
        phaseAnchor = null;
        neutralAnchor = null;
        filteredPoint = null;
        lastRawPoint = null;
        setGestureStatus("Extend only your index finger …", "pointing", 0);
        drawHand(hand, { x: 1 - hand[8].x, y: hand[8].y });
        return;
    }

    pointing = true;
    const point = smoothIndexPoint(hand[8], now);
    drawHand(hand, point);
    if (gesturePhase === "searching" || gesturePhase === "pointing") {
        gesturePhase = "calibrating";
        neutralAnchor = { ...point };
        neutralSince = now;
        setGestureStatus("Hold your finger still briefly to calibrate …", "calibrating", 0);
        return;
    }
    if (gesturePhase === "calibrating") {
        calibratePoint(point, now);
        return;
    }
    handleReadyPoint(point, now);
}

function drawSolarHands(landmarks, handedness) {
    if (canvas.width !== WORKER_FRAME_WIDTH || canvas.height !== WORKER_FRAME_HEIGHT) {
        canvas.width = WORKER_FRAME_WIDTH;
        canvas.height = WORKER_FRAME_HEIGHT;
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.lineCap = "round";
    context.lineJoin = "round";
    for (let handIndex = 0; handIndex < landmarks.length; handIndex += 1) {
        const hand = landmarks[handIndex];
        const isLeft = handedness?.[handIndex]?.[0]?.categoryName === "Left";
        const color = isLeft ? "rgba(131,240,226,.95)" : "rgba(169,162,255,.92)";
        context.strokeStyle = color;
        context.fillStyle = color;
        context.shadowColor = color;
        context.shadowBlur = 7;
        context.lineWidth = 2.4;
        for (const [from, to] of CONNECTIONS) {
            context.beginPath();
            context.moveTo(hand[from].x * canvas.width, hand[from].y * canvas.height);
            context.lineTo(hand[to].x * canvas.width, hand[to].y * canvas.height);
            context.stroke();
        }
        for (let index = 0; index < hand.length; index += 1) {
            context.beginPath();
            context.arc(hand[index].x * canvas.width, hand[index].y * canvas.height, index === 0 ? 3.2 : 2, 0, Math.PI * 2);
            context.fill();
        }
    }
    context.shadowBlur = 0;
}

function handleSolarDetection(result) {
    const hands = result.landmarks || [];
    const handedness = result.handedness || [];
    drawSolarHands(hands, handedness);
    guide.hidden = hands.length > 0;
    window.dispatchEvent(new CustomEvent("nasa-solar-hand-frame", {
        detail: { landmarks: hands, handedness },
    }));
}

function handleWorkerMessage({ data }) {
    if (data.type === "ready") {
        workerReady = true;
        startButton.disabled = false;
        startButton.textContent = "HAND CONTROL ACTIVE";
        setGestureStatus(solarControlMode
            ? `Ready · ${data.delegate} tracking · show both hands`
            : `Ready · ${data.delegate} tracking · show your left hand`, "searching", 0);
        window.dispatchEvent(new CustomEvent("nasa-hand-control-started", {
            detail: { mode: solarControlMode ? "solar" : "browse" },
        }));
        if (solarControlMode) window.dispatchEvent(new CustomEvent("nasa-solar-control-started"));
        frameLoop = requestAnimationFrame(processFrame);
    } else if (data.type === "result") {
        framePending = false;
        if (solarControlMode) handleSolarDetection(data);
        else handleDetection(data, performance.now());
    } else if (data.type === "error") {
        handleWorkerFailure(`Tracking error: ${data.message}`);
    }
}

async function processFrame() {
    if (stopRequested || !stream) return;
    frameLoop = requestAnimationFrame(processFrame);
    const now = performance.now();
    if (!workerReady || framePending || video.readyState < 2 || video.currentTime === lastVideoTime || now - lastFrameAt < FRAME_INTERVAL_MS) return;

    lastVideoTime = video.currentTime;
    lastFrameAt = now;
    framePending = true;
    try {
        const bitmap = await createImageBitmap(video, {
            resizeWidth: WORKER_FRAME_WIDTH,
            resizeHeight: WORKER_FRAME_HEIGHT,
            resizeQuality: "low",
        });
        if (!worker || stopRequested) {
            bitmap.close();
            framePending = false;
            return;
        }
        worker.postMessage({ type: "frame", bitmap, timestamp: Math.round(now) }, [bitmap]);
    } catch (error) {
        framePending = false;
        handleWorkerFailure(`Could not process camera frame: ${error.message}`);
    }
}

function handleWorkerFailure(message) {
    const failedInSolarMode = solarControlMode;
    solarControlMode = false;
    workerReady = false;
    framePending = false;
    cancelAnimationFrame(frameLoop);
    frameLoop = 0;
    clearCamera();
    worker?.terminate();
    worker = null;
    startButton.disabled = false;
    startButton.textContent = "TRY AGAIN";
    setGestureStatus(message, "error", 0);
    if (failedInSolarMode) window.dispatchEvent(new CustomEvent("nasa-solar-control-failed", { detail: { message } }));
}

function stopHandControl() {
    const stoppedSolarMode = solarControlMode;
    solarControlMode = false;
    stopRequested = true;
    cancelAnimationFrame(frameLoop);
    frameLoop = 0;
    framePending = false;
    workerReady = false;
    if (worker) {
        worker.postMessage({ type: "close" });
        worker = null;
    }
    clearCamera();
    resetGestureState();
    context.clearRect(0, 0, canvas.width, canvas.height);
    guide.hidden = false;
    panel.hidden = true;
    startButton.disabled = false;
    startButton.textContent = "START HAND CONTROL";
    if (stoppedSolarMode) window.dispatchEvent(new CustomEvent("nasa-solar-control-stopped"));
}

async function startHandControl() {
    if (starting || stream) return;
    starting = true;
    stopRequested = false;
    startButton.disabled = true;
    panel.hidden = false;
    helpText.textContent = solarControlMode
        ? "One hand holds the planet · close your free hand into a fist, then open it to switch."
        : "Left hand · Index finger: ← / → image · ↓ favorite · ↑ explanation. Each swipe counts once; return to the starting position before the next.";
    guide.hidden = false;
    resetGestureState();
    setGestureStatus("Requesting camera access …", "loading", 0);

    try {
        if (!navigator.mediaDevices?.getUserMedia || typeof Worker === "undefined" || typeof createImageBitmap !== "function") {
            throw new Error("Your browser does not support worker-based hand tracking. Update Edge and open NASA Explorer at http://127.0.0.1:8000.");
        }
        stream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: "user",
                width: { ideal: 640, max: 640 },
                height: { ideal: 480, max: 480 },
                frameRate: { ideal: 30, max: 30 },
            },
            audio: false,
        });
        if (stopRequested) {
            clearCamera();
            return;
        }
        video.srcObject = stream;
        await video.play();
        setGestureStatus("Starting MediaPipe in the background …", "loading", 0);

        worker = new Worker(new URL("./gesture-worker.js", import.meta.url));
        worker.addEventListener("message", handleWorkerMessage);
        worker.addEventListener("error", (event) => handleWorkerFailure(event.message || "The tracking worker stopped unexpectedly."));
        worker.postMessage({ type: "init" });
    } catch (error) {
        const failedInSolarMode = solarControlMode;
        solarControlMode = false;
        clearCamera();
        if (stopRequested) return;
        const message = error.name === "NotAllowedError"
            ? "Camera access denied. Allow camera access in your browser."
            : error.message || "Could not start hand tracking.";
        setGestureStatus(message, "error", 0);
        startButton.disabled = false;
        startButton.textContent = "TRY AGAIN";
        if (failedInSolarMode) window.dispatchEvent(new CustomEvent("nasa-solar-control-failed", { detail: { message } }));
    } finally {
        starting = false;
        if (stopRequested) {
            panel.hidden = true;
            startButton.disabled = false;
            startButton.textContent = "START HAND CONTROL";
        }
    }
}

startButton.addEventListener("click", startHandControl);
stopButton.addEventListener("click", stopHandControl);
window.addEventListener("pagehide", stopHandControl);
window.addEventListener("nasa-solar-control-request", () => {
    solarControlMode = true;
    panel.hidden = false;
    helpText.textContent = "One hand holds the planet · close your free hand into a fist, then open it to switch.";
    if (workerReady && stream) window.dispatchEvent(new CustomEvent("nasa-solar-control-started"));
    else if (!starting) startHandControl();
});
window.addEventListener("nasa-solar-control-stop", stopHandControl);

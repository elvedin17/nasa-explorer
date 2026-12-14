// MediaPipe's classic worker bundle exposes its API through the Vision global.
// Keeping the JS and WASM URLs pinned to the same release avoids loader mismatches.
// MediaPipe publishes the classic worker bundle in this release line.
const VISION_VERSION = "0.10.36-rc.20260613";
const VISION_BUNDLE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/vision_bundle.js`;
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;
importScripts(VISION_BUNDLE_URL);

const { FilesetResolver, HandLandmarker } = self.Vision;
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

let landmarker = null;

async function initialize() {
    const vision = await FilesetResolver.forVisionTasks(WASM_URL);
    const workerCanvas = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1);
    const options = {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
        ...(workerCanvas ? { canvas: workerCanvas } : {}),
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.65,
    };

    try {
        landmarker = await HandLandmarker.createFromOptions(vision, options);
        self.postMessage({ type: "ready", delegate: "GPU" });
    } catch (gpuError) {
        options.baseOptions.delegate = "CPU";
        try {
            landmarker = await HandLandmarker.createFromOptions(vision, options);
            self.postMessage({ type: "ready", delegate: "CPU" });
        } catch (error) {
            self.postMessage({ type: "error", message: error.message || gpuError.message });
        }
    }
}

function detect(bitmap, timestamp) {
    if (!landmarker) {
        bitmap.close();
        return;
    }
    try {
        const result = landmarker.detectForVideo(bitmap, timestamp);
        bitmap.close();
        self.postMessage({
            type: "result",
            timestamp,
            landmarks: result.landmarks.map((hand) => hand.map(({ x, y, z }) => ({ x, y, z }))),
            handedness: result.handedness.map((hand) => hand.map(({ categoryName, score, index }) => ({ categoryName, score, index }))),
        });
    } catch (error) {
        bitmap.close();
        self.postMessage({ type: "error", message: error.message || "Handerkennung fehlgeschlagen." });
    }
}

self.onmessage = ({ data }) => {
    if (data.type === "init") initialize();
    if (data.type === "frame") detect(data.bitmap, data.timestamp);
    if (data.type === "close") {
        landmarker?.close();
        landmarker = null;
        self.close();
    }
};

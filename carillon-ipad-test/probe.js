const delayKey = "carillon-probe-delay-v1";
const logKey = "carillon-probe-log-v1";
const get = id => document.getElementById(id);
let receiver, audio, log = [], releaseLock, wake, active = false, busy = false, generation = 0;
let storageUsable = true, scheduledStarted = false;

function read(key) {
    try { return localStorage.getItem(key); } catch { storageUsable = false; return null; }
}
function write(key, value) {
    try { localStorage.setItem(key, value); } catch { storageUsable = false; }
}
function record(event, detail = {}) {
    log.unshift({ at: new Date().toISOString(), event, ...detail });
    log = log.slice(0, 160);
    write(logKey, JSON.stringify(log));
    get("log").replaceChildren(...log.slice(0, 20).map(entry => {
        const row = document.createElement("li");
        row.textContent = new Date(entry.at).toLocaleTimeString() + " · " + entry.event;
        return row;
    }));
    if (!storageUsable) get("storage").textContent = "Local preferences or log could not be saved. Export before leaving.";
}
function unlock() { releaseLock?.(); releaseLock = undefined; }
async function lock() {
    if (!navigator.locks?.request) throw Error("This browser cannot guarantee a single controller. Arm is unavailable.");
    return new Promise((resolve, reject) => {
        navigator.locks.request("carillon-probe:" + new URL(".", document.baseURI).pathname, { ifAvailable: true }, held => {
            if (!held) { resolve(false); return; }
            return new Promise(release => { releaseLock = release; resolve(true); });
        }).catch(reject);
    });
}
async function acquireWake(stamp) {
    try {
        wake = await navigator.wakeLock.request("screen");
        if (stamp !== generation || !active) { await wake.release(); return; }
        get("wake").textContent = "Screen wake lock active. Keep the page visible.";
        wake.addEventListener("release", () => { get("wake").textContent = "Screen wake lock released. Keep the device awake."; });
    } catch { get("wake").textContent = "Screen wake lock unavailable. Keep the device awake manually."; }
}
function reset() {
    generation++;
    active = false;
    scheduledStarted = false;
    audio.pause();
    if (audio.readyState) audio.currentTime = 0;
    unlock();
    wake?.release().catch(() => {});
    wake = undefined;
}
export async function cancel(reason) {
    reset();
    record(reason);
    await receiver.invokeMethodAsync("Disarm", reason);
}

async function activate(arm) {
    if (busy || active || document.hidden) return;
    const seconds = Number(get("delay").value);
    if (arm && (!Number.isInteger(seconds) || seconds < 5 || seconds > 43200)) {
        await cancel("Enter a whole number from 5 to 43,200 seconds.");
        return;
    }
    busy = true;
    const stamp = ++generation;
    try {
        // Request play in the original click, before any asynchronous lock or .NET call.
        // This short audible preview is deliberate. A scheduled event still requires the lock.
        audio.currentTime = 0;
        await audio.play();
        if (stamp !== generation || document.hidden) return;
        record(arm ? "Arm preview started" : "Manual test started");
        if (!arm) return;
        if (!await lock()) throw Error("Another window already owns the controller.");
        if (stamp !== generation || document.hidden) { unlock(); return; }
        active = true;
        write(delayKey, String(seconds));
        await receiver.invokeMethodAsync("Arm", seconds);
        record("Armed", { seconds });
        void acquireWake(stamp);
    } catch (error) {
        if (stamp === generation) await cancel("Cannot arm or play: " + error.message);
    } finally { busy = false; }
}

export async function playDue(due, requestedLag) {
    if (!active || document.hidden || !releaseLock) throw Error("The controller is no longer armed.");
    const stamp = generation;
    audio.currentTime = 0;
    try {
        await audio.play();
        if (stamp !== generation || document.hidden) throw Error("Playback interrupted.");
        scheduledStarted = true;
        record("Scheduled playback started", { due: new Date(due).toISOString(), requestedLagMs: requestedLag, startLagMs: Date.now()-due });
        // Keep exclusive ownership until the clip ends, or until Stop.
    } catch (error) {
        if (stamp === generation) {
            record("Scheduled playback failed", { reason: error.message });
            reset();
        }
        throw error;
    }
}

async function checkOffline() {
    if (!navigator.serviceWorker?.controller) return;
    const channel = new MessageChannel();
    channel.port1.onmessage = ({ data }) => {
        get("offline").textContent = data.ready ? "Offline cache ready. Verify by reloading with the network off." : "Offline cache not ready. Use a Release publish.";
        channel.port1.close();
    };
    navigator.serviceWorker.controller.postMessage("check-cache", [channel.port2]);
}
async function checkStorage() {
    try {
        const root = await navigator.storage.getDirectory();
        const name = "carillon-probe-" + crypto.randomUUID();
        const file = await root.getFileHandle(name, { create: true });
        try {
            const writer = await file.createWritable();
            await writer.write("probe-v1");
            await writer.close();
            if (await (await file.getFile()).text() !== "probe-v1") throw Error("round trip");
        } finally { await root.removeEntry(name); }
        get("storage").textContent = "Browser file storage: small write/read passed. Large libraries and SQLite are not tested.";
    } catch {
        get("storage").textContent = "Browser file storage: small write/read did not pass. The sound test can still run.";
    }
}

export function initialize(dotnet) {
    receiver = dotnet;
    audio = get("sample");
    const storedDelay = read(delayKey);
    if (storedDelay !== null) get("delay").value = storedDelay;
    try { log = JSON.parse(read(logKey) || "[]"); if (!Array.isArray(log)) log = []; } catch { log = []; }
    get("arm").onclick = () => activate(true);
    get("test").onclick = () => activate(false);
    get("stop").onclick = () => cancel("Stopped. Not armed.");
    get("export").onclick = () => {
        const data = { userAgent: navigator.userAgent, standalone: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true, events: log };
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "carillon-probe-log.json";
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    audio.addEventListener("ended", () => {
        // The Arm preview also ends while armed. Do not release its scheduled controller.
        if (active && scheduledStarted) {
            active = false;
            scheduledStarted = false;
            unlock();
            wake?.release().catch(() => {});
            wake = undefined;
            record("Scheduled playback ended");
            void receiver.invokeMethodAsync("Disarm", "Test complete. Not armed.");
        }
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden && (active || busy || !audio.paused)) void cancel("Page hidden. Test canceled. Arm again.");
    });
    addEventListener("pagehide", reset);
    navigator.serviceWorker?.addEventListener("controllerchange", checkOffline);
    record("Opened. Not armed.");
    for (const id of ["test", "arm", "stop", "export"]) get(id).disabled = false;
    get("offline").textContent = "Offline cache not yet confirmed. Use a Release publish and allow it to finish loading.";
    void checkOffline();
    void checkStorage();
}

// Serves the coder-labs/android-studio module's dashboard apps.
//
// The Android Emulator app shows an emulator that runs in the workspace. It
// boots the module's AVD headless, or attaches to one that Android Studio
// already started, and talks to it over the emulator's gRPC API: frames come
// from streamScreenshot, and clicks and keys go to sendTouch and sendKey. The
// page polls for the latest frame, so a slow connection drops frames instead
// of queueing them.
//
// The Android Studio app opens the IDE on the workspace's desktop and sends
// the browser to the desktop app.
"use strict";

const fs = require("node:fs");
const http = require("node:http");
const http2 = require("node:http2");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");

const config = {
  port: Number(process.env.LAUNCHER_PORT),
  moduleDir: process.env.MODULE_DIR,
  sdkDir: process.env.ANDROID_HOME,
  avdName: process.env.AVD_NAME,
  emulatorEnabled: process.env.EMULATOR === "true",
  gpu: process.env.EMULATOR_GPU || "swiftshader_indirect",
  extraArgs: (process.env.EMULATOR_ARGS || "").split(/\s+/).filter(Boolean),
  frameHeight: Number(process.env.FRAME_SIZE || 1280),
  desktopApp: process.env.DESKTOP_APP || "",
  bootTimeoutMs: Number(process.env.BOOT_TIMEOUT_SECONDS || 300) * 1000,
};
const emulatorBin = path.join(config.sdkDir, "emulator", "emulator");
const adbBin = path.join(config.sdkDir, "platform-tools", "adb");
const logDir = path.join(config.moduleDir, "logs");

const log = (...args) => console.log(new Date().toISOString(), ...args);

// ---------------------------------------------------------------------------
// Protobuf: just enough to build and read the few emulator messages used here.

const varint = (value) => {
  const bytes = [];
  let n = BigInt(value);
  if (n < 0n) n += 1n << 64n;
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (n > 0n);
  return Buffer.from(bytes);
};

// Each field is [number, value]: a number is a varint, a Buffer or string is
// length-delimited, and an array is a nested message.
const encode = (fields) =>
  Buffer.concat(
    fields.flatMap(([field, value]) => {
      if (typeof value === "number" || typeof value === "boolean") {
        return [varint((field << 3) | 0), varint(Number(value))];
      }
      const bytes = Array.isArray(value)
        ? encode(value)
        : Buffer.from(value, typeof value === "string" ? "utf8" : undefined);
      return [varint((field << 3) | 2), varint(bytes.length), bytes];
    }),
  );

// Returns a map of field number to the list of its values: numbers for
// varints, Buffers for length-delimited fields.
const decode = (buf) => {
  const fields = new Map();
  let i = 0;
  const readVarint = () => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      const byte = buf[i++];
      result |= BigInt(byte & 0x7f) << shift;
      if (!(byte & 0x80)) return result;
      shift += 7n;
    }
  };
  while (i < buf.length) {
    const key = Number(readVarint());
    const field = key >> 3;
    let value;
    switch (key & 7) {
      case 0:
        value = Number(readVarint());
        break;
      case 1:
        value = buf.subarray(i, i + 8);
        i += 8;
        break;
      case 2: {
        const length = Number(readVarint());
        value = buf.subarray(i, i + length);
        i += length;
        break;
      }
      case 5:
        value = buf.subarray(i, i + 4);
        i += 4;
        break;
      default:
        throw new Error(`unsupported protobuf wire type ${key & 7}`);
    }
    if (!fields.has(field)) fields.set(field, []);
    fields.get(field).push(value);
  }
  return fields;
};
const first = (fields, field, fallback) => fields.get(field)?.[0] ?? fallback;

// ---------------------------------------------------------------------------
// gRPC over HTTP/2 cleartext, the transport the emulator serves on localhost.

const frame = (message) => {
  const header = Buffer.alloc(5);
  header.writeUInt32BE(message.length, 1);
  return Buffer.concat([header, message]);
};

class Emulator {
  constructor({ grpcPort, token, pid, serial }) {
    this.grpcPort = grpcPort;
    this.token = token;
    this.pid = pid;
    this.serial = serial;
    this.session = http2.connect(`http://127.0.0.1:${grpcPort}`);
    this.session.on("error", (err) => log(`gRPC connection: ${err.message}`));
  }

  close() {
    this.session.close();
  }

  // Calls a method and calls onMessage for each response message. Resolves
  // when the call ends, and rejects on a gRPC error.
  call(method, message, onMessage, signal) {
    return new Promise((resolve, reject) => {
      const headers = {
        ":method": "POST",
        ":path": `/android.emulation.control.EmulatorController/${method}`,
        "content-type": "application/grpc",
        te: "trailers",
      };
      if (this.token) headers.authorization = `Bearer ${this.token}`;
      let stream;
      try {
        stream = this.session.request(headers, { signal });
      } catch (err) {
        return reject(err);
      }
      let pending = Buffer.alloc(0);
      let status = null;
      let statusMessage = "";
      const readStatus = (h) => {
        if (h["grpc-status"] !== undefined) {
          status = Number(h["grpc-status"]);
          statusMessage = decodeURIComponent(h["grpc-message"] || "");
        }
      };
      stream.on("response", readStatus);
      stream.on("trailers", readStatus);
      stream.on("data", (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 5) {
          const length = pending.readUInt32BE(1);
          if (pending.length < 5 + length) break;
          onMessage?.(decode(pending.subarray(5, 5 + length)));
          pending = pending.subarray(5 + length);
        }
      });
      stream.on("error", reject);
      stream.on("close", () => {
        if (status === 0 || status === null) resolve();
        else
          reject(
            new Error(`${method}: gRPC status ${status} ${statusMessage}`),
          );
      });
      stream.end(frame(message));
    });
  }

  async unary(method, message = Buffer.alloc(0)) {
    let result = new Map();
    await this.call(method, message, (m) => (result = m));
    return result;
  }

  async booted() {
    const status = await this.unary("getStatus");
    return Boolean(first(status, 3, 0));
  }

  // ImageFormat: format = PNG (0). The emulator scales only when both width
  // and height are set, and keeps the display's aspect ratio within them.
  streamScreenshots(width, height, onImage, signal) {
    const request = encode([
      [1, 0],
      [3, width],
      [4, height],
    ]);
    return this.call(
      "streamScreenshot",
      request,
      (image) => {
        const format = decode(first(image, 1, Buffer.alloc(0)));
        onImage({
          png: first(image, 4, Buffer.alloc(0)),
          width: first(format, 3, 0),
          height: first(format, 4, 0),
          seq: first(image, 5, 0),
        });
      },
      signal,
    );
  }

  // TouchEvent with one Touch. Pressure 0 lifts the finger.
  touch(x, y, pressure) {
    return this.unary(
      "sendTouch",
      encode([
        [
          1,
          [
            [1, x],
            [2, y],
            [3, 0],
            [4, pressure],
          ],
        ],
      ]),
    );
  }

  // KeyboardEvent: eventType keypress (2) sends a key down and up. Named keys
  // use the W3C key values, such as "Enter", "GoBack" and "GoHome".
  key(key) {
    return this.unary(
      "sendKey",
      encode([
        [2, 2],
        [4, key],
      ]),
    );
  }

  text(text) {
    return this.unary(
      "sendKey",
      encode([
        [2, 2],
        [5, text],
      ]),
    );
  }
}

// ---------------------------------------------------------------------------
// Finding a running emulator of the AVD, whoever started it.

// The emulator writes a discovery file for each running instance.
const discoveryDirs = () =>
  [
    process.env.XDG_RUNTIME_DIR &&
      path.join(process.env.XDG_RUNTIME_DIR, "avd", "running"),
    path.join(
      os.tmpdir(),
      `android-${os.userInfo().username}`,
      "avd",
      "running",
    ),
    path.join(
      process.env.ANDROID_USER_HOME || path.join(os.homedir(), ".android"),
      "avd",
      "running",
    ),
  ].filter(Boolean);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const findRunning = () => {
  for (const dir of discoveryDirs()) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const match = /^pid_(\d+)\.ini$/.exec(name);
      if (!match) continue;
      const pid = Number(match[1]);
      if (!alive(pid)) continue;
      const values = {};
      try {
        for (const line of fs
          .readFileSync(path.join(dir, name), "utf8")
          .split("\n")) {
          const at = line.indexOf("=");
          if (at > 0)
            values[line.slice(0, at).trim()] = line.slice(at + 1).trim();
        }
      } catch {
        continue;
      }
      if (values["avd.name"] !== config.avdName || !values["grpc.port"])
        continue;
      return {
        pid,
        grpcPort: Number(values["grpc.port"]),
        token: values["grpc.token"] || "",
        avdDir: values["avd.dir"] || "",
        serial: values["port.serial"]
          ? `emulator-${values["port.serial"]}`
          : "",
      };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------
// Emulator lifecycle.

// One of:
//   { status: "idle", stopped? }
//   { status: "booting", startedAt, child? }
//   { status: "ready", width, height }
//   { status: "stopping" }
//   { status: "error", error, details }
let state = { status: "idle" };
let emulator = null;
let startedHere = null;

const kvmProblem = () => {
  try {
    fs.accessSync("/dev/kvm", fs.constants.R_OK | fs.constants.W_OK);
    return null;
  } catch {
    return fs.existsSync("/dev/kvm")
      ? "The workspace user cannot open /dev/kvm. Add the user to the device's group (usually kvm) in the image."
      : "The workspace has no /dev/kvm, so the emulator cannot run. Give the workspace the host's /dev/kvm, for example with a devices block on the docker_container.";
  }
};

const tailFile = (file, lines = 20) => {
  try {
    return fs
      .readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .slice(-lines)
      .join("\n");
  } catch {
    return "";
  }
};

// Touches use the display's own pixels, which the AVD's config.ini records.
const displaySize = (avdDir) => {
  const values = {};
  try {
    for (const line of fs
      .readFileSync(path.join(avdDir, "config.ini"), "utf8")
      .split("\n")) {
      const at = line.indexOf("=");
      if (at > 0) values[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  } catch {}
  return {
    width: Number(values["hw.lcd.width"]) || 1080,
    height: Number(values["hw.lcd.height"]) || 1920,
  };
};

const attach = async (found) => {
  emulator?.close();
  emulator = new Emulator(found);
  return { booted: await emulator.booted(), ...displaySize(found.avdDir) };
};

// Attaches to an emulator of the AVD that is already running, for example one
// that Android Studio started, so both show the same device.
const refresh = async () => {
  if (state.status === "booting" || state.status === "stopping") return;
  const found = findRunning();
  if (!found) {
    if (state.status === "ready") {
      log("the emulator exited");
      emulator?.close();
      emulator = null;
      stopStream();
      state = { status: "idle", stopped: true };
    }
    return;
  }
  if (state.status === "ready" && emulator?.pid === found.pid) return;
  try {
    const { booted, width, height } = await attach(found);
    if (booted) {
      log(`attached to emulator pid ${found.pid}`);
      state = { status: "ready", width, height };
    }
  } catch (err) {
    log(`could not attach to emulator pid ${found.pid}: ${err.message}`);
  }
};

const start = async () => {
  const problem = kvmProblem();
  if (problem) {
    state = { status: "error", error: problem };
    return;
  }
  const session = { status: "booting", startedAt: new Date().toISOString() };
  state = session;
  const logFile = path.join(logDir, "emulator.log");
  fs.mkdirSync(logDir, { recursive: true });
  const out = fs.openSync(logFile, "w");
  const args = [
    "-avd",
    config.avdName,
    "-no-window",
    "-no-audio",
    "-no-boot-anim",
    "-gpu",
    config.gpu,
    "-grpc-use-token",
    ...config.extraArgs,
  ];
  log(`starting ${emulatorBin} ${args.join(" ")}`);
  const child = spawn(emulatorBin, args, {
    detached: true,
    stdio: ["ignore", out, out],
    env: process.env,
  });
  fs.closeSync(out);
  child.unref();
  session.child = child;
  startedHere = child.pid;
  let exited = false;
  child.on("exit", (code) => {
    exited = true;
    if (startedHere === child.pid) startedHere = null;
    log(`emulator exited with ${code}`);
    if (state === session) {
      state = {
        status: "error",
        error: "The emulator exited while it was booting.",
        details: tailFile(logFile),
      };
    }
  });

  const deadline = Date.now() + config.bootTimeoutMs;
  while (Date.now() < deadline && state === session && !exited) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const found = findRunning();
    if (!found) continue;
    try {
      const { booted, width, height } = await attach(found);
      if (booted && state === session) {
        log(`emulator pid ${found.pid} booted`);
        state = { status: "ready", width, height };
        return;
      }
    } catch {
      // The gRPC server starts before the guest boots.
    }
  }
  if (state === session) {
    state = {
      status: "error",
      error: `The emulator did not boot within ${config.bootTimeoutMs / 1000} seconds.`,
      details: tailFile(logFile),
    };
  }
};

const stop = async () => {
  const found = findRunning();
  state = { status: "stopping" };
  stopStream();
  if (found?.serial && fs.existsSync(adbBin)) {
    await new Promise((resolve) =>
      execFile(
        adbBin,
        ["-s", found.serial, "emu", "kill"],
        { timeout: 15000 },
        () => resolve(),
      ),
    );
  }
  const pid = found?.pid || startedHere;
  const deadline = Date.now() + 20000;
  while (pid && alive(pid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (pid && alive(pid)) process.kill(pid, "SIGKILL");
  emulator?.close();
  emulator = null;
  state = { status: "idle", stopped: true };
};

// ---------------------------------------------------------------------------
// Frames. The stream runs while a page asks for frames, and keeps only the
// newest one.

let latest = null;
let streamAbort = null;
let lastFrameRequest = 0;
const waiting = new Set();

// The next stream may show another emulator, so its first frame must not be
// the old one.
const stopStream = () => {
  streamAbort?.abort();
  streamAbort = null;
  latest = null;
};

const ensureStream = () => {
  if (streamAbort || state.status !== "ready" || !emulator) return;
  const abort = new AbortController();
  streamAbort = abort;
  // Fits the frame in a frameHeight square, so landscape devices scale too.
  const scale = Math.min(
    1,
    config.frameHeight / Math.max(state.width, state.height),
  );
  emulator
    .streamScreenshots(
      Math.round(state.width * scale),
      Math.round(state.height * scale),
      (image) => {
        if (!image.png.length) return;
        latest = image;
        for (const resolve of waiting) resolve();
        waiting.clear();
      },
      abort.signal,
    )
    .catch((err) => {
      if (!abort.signal.aborted) log(`frame stream ended: ${err.message}`);
    })
    .finally(() => {
      if (streamAbort === abort) streamAbort = null;
    });
};

// Stops streaming, which costs the emulator CPU, when no page asked for a
// frame recently.
setInterval(() => {
  if (streamAbort && Date.now() - lastFrameRequest > 15000) stopStream();
}, 5000);

const nextFrame = (after) =>
  new Promise((resolve) => {
    if (latest && latest.seq !== after) return resolve(latest);
    const done = () => resolve(latest);
    waiting.add(done);
    setTimeout(() => {
      waiting.delete(done);
      resolve(latest);
    }, 10000);
  });

// ---------------------------------------------------------------------------
// Android Studio on the desktop.

const openStudio = () =>
  new Promise((resolve) => {
    const out = fs.openSync(path.join(logDir, "studio.log"), "a");
    const child = spawn(
      path.join(config.moduleDir, "bin", "studio-desktop"),
      [],
      {
        detached: true,
        stdio: ["ignore", out, out],
      },
    );
    fs.closeSync(out);
    child.unref();
    resolve();
  });

// ---------------------------------------------------------------------------
// HTTP.

const sendJSON = (res, status, value) => {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(value));
};

const readJSON = (req) =>
  new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 65536) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        resolve(null);
      }
    });
  });

const publicState = () => ({
  status: state.status,
  startedAt: state.startedAt,
  width: state.width,
  height: state.height,
  error: state.error,
  details: state.details,
  stopped: state.stopped,
  avd: config.avdName,
});

const handleAPI = async (req, res, url) => {
  // Input reaches the device, so only this page may use the API. Other apps
  // of the same Coder user are "same-site".
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite && fetchSite !== "same-origin") {
    return sendJSON(res, 403, { error: "cross-origin request" });
  }
  if (req.method === "GET" && url.pathname === "/api/state") {
    await refresh();
    return sendJSON(res, 200, publicState());
  }
  if (req.method === "GET" && url.pathname === "/api/frame") {
    if (state.status !== "ready") return sendJSON(res, 409, publicState());
    lastFrameRequest = Date.now();
    ensureStream();
    const image = await nextFrame(Number(url.searchParams.get("after")));
    if (!image) {
      res.writeHead(204, { "cache-control": "no-store" });
      return res.end();
    }
    res.writeHead(200, {
      "content-type": "image/png",
      "cache-control": "no-store",
      "x-frame-seq": String(image.seq),
    });
    return res.end(image.png);
  }
  if (req.method !== "POST")
    return sendJSON(res, 405, { error: "method not allowed" });
  // Cross-site forms cannot send JSON without a CORS preflight.
  if (!String(req.headers["content-type"]).startsWith("application/json")) {
    return sendJSON(res, 415, { error: "expected application/json" });
  }
  const body = await readJSON(req);
  if (!body) return sendJSON(res, 400, { error: "invalid JSON" });

  switch (url.pathname) {
    case "/api/start":
      if (state.status === "idle" || state.status === "error") {
        start().catch((err) => {
          log(`start failed: ${err}`);
          state = {
            status: "error",
            error: "The launcher failed to start the emulator.",
            details: String(err),
          };
        });
      }
      return sendJSON(res, 202, publicState());
    case "/api/stop":
      await stop();
      return sendJSON(res, 200, publicState());
    case "/api/input": {
      if (state.status !== "ready" || !emulator)
        return sendJSON(res, 409, publicState());
      try {
        if (body.type === "touch") {
          const x = Math.round(
            Math.min(Math.max(Number(body.x), 0), 1) * (state.width - 1),
          );
          const y = Math.round(
            Math.min(Math.max(Number(body.y), 0), 1) * (state.height - 1),
          );
          await emulator.touch(x, y, body.down ? 1024 : 0);
        } else if (body.type === "key" && typeof body.key === "string") {
          await emulator.key(body.key.slice(0, 32));
        } else if (body.type === "text" && typeof body.text === "string") {
          await emulator.text(body.text.slice(0, 1024));
        } else {
          return sendJSON(res, 400, { error: "unknown input" });
        }
      } catch (err) {
        return sendJSON(res, 502, { error: err.message });
      }
      res.writeHead(204);
      return res.end();
    }
  }
  return sendJSON(res, 404, { error: "not found" });
};

const securityHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  // Framing would let another page click on the device with the owner's
  // cookies.
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
};

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return sendJSON(res, 400, { error: "invalid URL" });
  }
  if (url.pathname === "/healthz") return sendJSON(res, 200, { ok: true });
  if (url.pathname.startsWith("/api/")) {
    return handleAPI(req, res, url).catch((err) =>
      sendJSON(res, 500, { error: String(err) }),
    );
  }
  if (url.pathname === "/studio" && config.desktopApp) {
    openStudio();
    res.writeHead(200, securityHeaders);
    return res.end(studioPage);
  }
  if (url.pathname === "/" && config.emulatorEnabled) {
    res.writeHead(200, securityHeaders);
    return res.end(emulatorPage);
  }
  return sendJSON(res, 404, { error: "not found" });
});

// The browser knows the app's public URL and the workspace does not, so the
// desktop app's address is worked out there. It is next to this one:
// android-studio--ws--user.example.com or /@user/ws/apps/android-studio/.
const studioPage = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Opening Android Studio</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-content: center; text-align: center;
         font: 16px/1.5 system-ui, sans-serif; background: #1e1f22; color: #dfe1e5; }
  p { color: #9da0a8; margin: 0; }
</style>
<h1>Opening Android Studio</h1>
<p>The IDE opens on the workspace's desktop.</p>
<script>
  const desktop = ${JSON.stringify(config.desktopApp)};
  const url = new URL(location.href);
  if (url.hostname.startsWith("android-studio--")) {
    url.hostname = url.hostname.replace(/^android-studio--/, desktop + "--");
    setTimeout(() => location.replace(url.origin + "/"), 1500);
  } else if (url.pathname.includes("/apps/android-studio")) {
    setTimeout(() => location.replace(url.pathname.replace(/\\/apps\\/android-studio.*$/, "/apps/" + desktop + "/")), 1500);
  }
</script>
</html>
`;

const emulatorPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Android Emulator</title>
<style>
  :root { color-scheme: dark; font-family: system-ui, sans-serif; }
  body { margin: 0; height: 100vh; display: flex; flex-direction: column; background: #0f1012; color: #e6e7ea; }
  header { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid #26282c; }
  header h1 { font-size: 15px; margin: 0; font-weight: 600; }
  #status { color: #9a9ca3; font-size: 13px; flex: 1; }
  button { background: #1f2024; color: inherit; border: 1px solid #35373c; border-radius: 6px; padding: 5px 10px; font-size: 13px; cursor: pointer; }
  button:hover { background: #2a2b30; }
  button:disabled { opacity: 0.5; cursor: default; }
  main { flex: 1; display: flex; align-items: center; justify-content: center; gap: 14px; min-height: 0; padding: 12px; }
  #device { display: none; height: 100%; flex-direction: row; align-items: center; gap: 12px; }
  canvas { max-height: 100%; max-width: 100%; border-radius: 18px; background: #000; touch-action: none; outline: none; box-shadow: 0 0 0 8px #1b1c1f, 0 0 0 9px #33353a; }
  canvas:focus { box-shadow: 0 0 0 8px #1b1c1f, 0 0 0 9px #3ddc84; }
  #nav { display: flex; flex-direction: column; gap: 8px; }
  #nav button { width: 44px; height: 44px; font-size: 18px; padding: 0; }
  .message { max-width: 640px; padding: 24px; text-align: center; line-height: 1.5; }
  pre { text-align: left; white-space: pre-wrap; background: #17181b; padding: 12px; border-radius: 6px; font-size: 12px; max-height: 40vh; overflow: auto; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<header>
  <h1>Android Emulator</h1>
  <span id="status"></span>
  <button id="stop" class="hidden">Stop</button>
</header>
<main>
  <div id="message" class="message"></div>
  <div id="device">
    <canvas id="screen" tabindex="0" aria-label="Emulator screen. Click to focus, then type to send keys."></canvas>
    <div id="nav">
      <button title="Back" data-key="GoBack" aria-label="Back">&#9664;</button>
      <button title="Home" data-key="GoHome" aria-label="Home">&#9679;</button>
      <button title="Recent apps" data-key="AppSwitch" aria-label="Recent apps">&#9632;</button>
      <button title="Volume up" data-key="AudioVolumeUp" aria-label="Volume up">+</button>
      <button title="Volume down" data-key="AudioVolumeDown" aria-label="Volume down">&minus;</button>
      <button title="Power" data-key="Power" aria-label="Power">&#9211;</button>
    </div>
  </div>
</main>
<script>
  const $ = (id) => document.getElementById(id);
  const canvas = $("screen");
  const ctx = canvas.getContext("2d");
  let state = null;
  let streaming = false;
  let timer = null;

  const post = (action, body = {}) =>
    fetch("api/" + action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  const showMessage = (html) => {
    $("device").style.display = "none";
    $("message").classList.remove("hidden");
    $("message").innerHTML = html;
  };

  const render = (next) => {
    state = next;
    clearTimeout(timer);
    $("stop").classList.toggle("hidden", !["ready", "booting"].includes(state.status));
    if (state.status === "ready") {
      $("status").textContent = state.avd + " is running in this workspace.";
      $("message").classList.add("hidden");
      $("device").style.display = "flex";
      if (!streaming) stream();
      timer = setTimeout(refresh, 10000);
      return;
    }
    streaming = false;
    if (state.status === "booting") {
      const seconds = Math.round((Date.now() - Date.parse(state.startedAt)) / 1000);
      $("status").textContent = "Booting...";
      showMessage("<p>Booting " + escape(state.avd) + ". A cold boot takes a minute or two; later boots resume from a snapshot.</p><p>" + seconds + "s</p>");
      timer = setTimeout(refresh, 2000);
    } else if (state.status === "stopping") {
      $("status").textContent = "Stopping...";
      showMessage("<p>Stopping the emulator.</p>");
      timer = setTimeout(refresh, 2000);
    } else if (state.status === "error") {
      $("status").textContent = "Could not start";
      showMessage("<p>" + escape(state.error) + "</p>" + (state.details ? "<pre>" + escape(state.details) + "</pre>" : "") + '<p><button onclick="begin()">Try again</button></p>');
    } else {
      $("status").textContent = state.stopped ? "Stopped" : "";
      showMessage('<p><button onclick="begin()">Start ' + escape(state.avd) + "</button></p>");
      timer = setTimeout(refresh, 10000);
    }
  };

  const refresh = () => fetch("api/state").then((r) => r.json()).then(render).catch(() => (timer = setTimeout(refresh, 5000)));
  const begin = () => post("start").then((r) => r.json()).then(render);
  $("stop").onclick = () => { $("stop").disabled = true; post("stop").then((r) => r.json()).then(render).finally(() => ($("stop").disabled = false)); };

  // One frame request at a time: the launcher answers with the newest frame,
  // so frames the connection cannot keep up with are skipped.
  const stream = async () => {
    streaming = true;
    let seq = -1;
    while (streaming) {
      try {
        const response = await fetch("api/frame?after=" + seq);
        if (response.status === 409) { refresh(); break; }
        if (response.status !== 200) continue;
        seq = Number(response.headers.get("x-frame-seq"));
        const bitmap = await createImageBitmap(await response.blob());
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  };

  // Touch input. Moves are coalesced so at most one is in flight.
  let down = false;
  let moveBusy = false;
  let pendingMove = null;
  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };
  const sendMove = async () => {
    if (moveBusy || !pendingMove) return;
    moveBusy = true;
    const move = pendingMove;
    pendingMove = null;
    await post("input", move).catch(() => {});
    moveBusy = false;
    sendMove();
  };
  canvas.addEventListener("pointerdown", (event) => {
    canvas.focus();
    canvas.setPointerCapture(event.pointerId);
    down = true;
    post("input", { type: "touch", down: true, ...point(event) });
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!down) return;
    pendingMove = { type: "touch", down: true, ...point(event) };
    sendMove();
  });
  const lift = (event) => {
    if (!down) return;
    down = false;
    pendingMove = null;
    post("input", { type: "touch", down: false, ...point(event) });
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);

  // Keys: printable characters go as text, the rest by their key name.
  const named = new Set(["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);
  canvas.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.length === 1) post("input", { type: "text", text: event.key });
    else if (named.has(event.key)) post("input", { type: "key", key: event.key });
    else return;
    event.preventDefault();
  });
  canvas.addEventListener("paste", (event) => {
    const text = event.clipboardData.getData("text");
    if (text) post("input", { type: "text", text });
    event.preventDefault();
  });
  for (const button of document.querySelectorAll("#nav button")) {
    button.onclick = () => post("input", { type: "key", key: button.dataset.key });
  }

  refresh();
</script>
</body>
</html>
`;

module.exports = { Emulator, encode, decode, findRunning };

if (require.main === module) {
  server.listen(config.port, "127.0.0.1", () => {
    log(
      `launcher listening on 127.0.0.1:${config.port} for AVD ${config.avdName}`,
    );
    if (process.env.START_EMULATOR === "true" && config.emulatorEnabled) {
      refresh().then(() => {
        if (state.status === "idle") start();
      });
    }
  });
}

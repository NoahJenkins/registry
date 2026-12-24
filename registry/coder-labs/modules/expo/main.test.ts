import {
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import path from "path";
import {
  execContainer,
  readFileContainer,
  removeContainer,
  runContainer,
  runTerraformApply,
  runTerraformInit,
  type TerraformState,
  writeExecutable,
} from "~test";

const moduleDir = path.resolve(import.meta.dir);
const home = "/home/coder";
const projectDir = `${home}/app`;
const scriptBinDir = "/tmp/coder-script-bin";
const helper = `${home}/.coder-modules/coder-labs/expo/bin/coder-expo`;
const installLog = `${home}/.coder-modules/coder-labs/expo/logs/install.log`;
const proxyURI = "https://{{port}}--main--ws--alice.apps.example.com";
const appURL = "https://expo--main--ws--alice.apps.example.com";

const scriptsByName = (state: TerraformState): Record<string, string> => {
  const scripts: Record<string, string> = {};
  for (const resource of state.resources) {
    if (resource.type !== "coder_script") continue;
    for (const instance of resource.instances) {
      const attrs = instance.attributes as Record<string, string>;
      scripts[attrs.display_name] = attrs.script;
    }
  }
  return scripts;
};

let cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  const pending = cleanups.reverse();
  cleanups = [];
  for (const cleanup of pending) {
    await cleanup().catch((err) => console.error("cleanup failed:", err));
  }
});

// npm stub: reports a root-owned global prefix and fakes the eas-cli install,
// so the tests need no network access.
const npmStub = `#!/usr/bin/env bash
echo "$*" >> /tmp/npm-calls
if [ "$1 $2 $3" = "config get prefix" ]; then echo /usr/local; exit 0; fi
prefix=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--prefix" ]; then prefix="$2"; fi
  shift
done
mkdir -p "$prefix/bin"
printf '#!/bin/sh\\necho "eas-cli/0.0.0-test"\\n' > "$prefix/bin/eas"
chmod +x "$prefix/bin/eas"
`;

// curl stub: serves a minimal expo/skills archive built in the container.
const curlStub = `#!/usr/bin/env bash
echo "$*" >> /tmp/curl-calls
cat /tmp/skills.tar.gz
`;

const buildSkillsArchive = [
  "set -e",
  "root=/tmp/skills-src/skills-main/plugins/expo/skills",
  'mkdir -p "$root/eas-simulator/references"',
  `printf -- '---\\nname: eas-simulator\\n---\\n' > "$root/eas-simulator/SKILL.md"`,
  'echo ref > "$root/eas-simulator/references/commands.md"',
  "tar -czf /tmp/skills.tar.gz -C /tmp/skills-src skills-main",
].join("\n");

const setup = async (vars: Record<string, string> = {}) => {
  // Newer coder providers fail without a template version, for example when
  // the tests run in a Coder workspace.
  const state = await runTerraformApply(
    moduleDir,
    { agent_id: "foo", workdir: projectDir, ...vars },
    { CODER_WORKSPACE_TEMPLATE_VERSION: "v1" },
  );
  const scripts = scriptsByName(state);
  const id = await runContainer("codercom/enterprise-node:latest");
  cleanups.push(() => removeContainer(id));

  await writeExecutable({
    containerId: id,
    filePath: "/usr/bin/coder",
    content: "#!/bin/bash\nexit 0\n",
  });
  await writeExecutable({
    containerId: id,
    filePath: "/usr/local/bin/npm",
    content: npmStub,
  });
  await writeExecutable({
    containerId: id,
    filePath: "/usr/local/bin/curl",
    content: curlStub,
  });
  await execContainer(id, ["bash", "-c", buildSkillsArchive]);
  return { id, scripts };
};

const run = (id: string, command: string, env: Record<string, string> = {}) =>
  execContainer(
    id,
    ["bash", "-c", command],
    Object.entries({ CODER_SCRIPT_BIN_DIR: scriptBinDir, ...env }).flatMap(
      ([key, value]) => ["--env", `${key}=${value}`],
    ),
  );

// The install script carries the launcher and the other scripts, so it is
// over Linux's 128 KB limit for one argument: write it in pieces.
const writeLargeExecutable = async (
  id: string,
  filePath: string,
  content: string,
) => {
  const encoded = Buffer.from(content).toString("base64");
  await execContainer(id, ["rm", "-f", `${filePath}.b64`]);
  for (let i = 0; i < encoded.length; i += 60000) {
    await execContainer(id, [
      "sh",
      "-c",
      `printf '%s' '${encoded.slice(i, i + 60000)}' >> '${filePath}.b64'`,
    ]);
  }
  const resp = await execContainer(id, [
    "sh",
    "-c",
    `base64 -d '${filePath}.b64' > '${filePath}' && chmod +x '${filePath}' && rm '${filePath}.b64'`,
  ]);
  expect(resp.exitCode).toBe(0);
};

const install = async (id: string, scripts: Record<string, string>) => {
  await writeLargeExecutable(
    id,
    "/tmp/install.sh",
    scripts["Expo: Install Script"],
  );
  const resp = await run(id, "/tmp/install.sh");
  if (resp.exitCode !== 0) {
    console.log(resp.stdout, resp.stderr);
  }
  expect(resp.exitCode).toBe(0);
  return readFileContainer(id, installLog);
};

// A stand-in for Metro: answers /status and serves a manifest whose bundle
// URL uses the given origin.
const startFakeMetro = async (id: string, origin: string, port = 8081) => {
  const server = `
    require("http").createServer((req, res) => {
      if (req.url === "/status") return res.end("packager-status:running");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ launchAsset: { url: "${origin}/index.bundle?platform=ios" } }));
    }).listen(${port});
  `;
  await execContainer(id, [
    "bash",
    "-c",
    `nohup node -e '${server}' > /tmp/fake-metro.log 2>&1 &`,
  ]);
  for (let i = 0; i < 50; i++) {
    const resp = await run(id, `${helper} status`);
    if (resp.exitCode === 0) return;
    await Bun.sleep(100);
  }
  throw new Error("fake Metro did not start");
};

const launcherState = `${home}/.coder-modules/coder-labs/expo/simulators/ios.json`;

// Installs the module with an eas stub and runs the simulator launcher with a
// fake Metro. The stub keeps a file per live session in /tmp/live, with the
// session's tags, and lists only sessions with every tag asked for. Like eas,
// its start stops the session it created on SIGINT, after a second of cleanup,
// and exits at once on a second SIGINT. Files in /tmp make it fail: start-delay
// makes a start wait for SIGINT, start-fails creates a session and then fails
// without reporting it, stop-fails fails stops, and stop-fails-in-launcher
// fails stops while the launcher runs.
const startLauncher = async (
  id: string,
  scripts: Record<string, string>,
  live: string[] = [],
  launcherEnv = "PLATFORMS=ios",
) => {
  await install(id, scripts);
  // Sessions in `live` were left by the launcher, so they have its tags.
  await execContainer(id, [
    "bash",
    "-c",
    `mkdir -p ${projectDir} /tmp/live && echo '{}' > ${projectDir}/package.json && cd /tmp/live && for s in ${live.join(" ")}; do printf 'coder\\ncoder-workspace-ws-1-main\\ncoder-launcher\\n' > "$s"; done`,
  ]);
  await writeExecutable({
    containerId: id,
    filePath: `${home}/.coder-modules/coder-labs/expo/npm-global/bin/eas`,
    content: `#!/usr/bin/env bash
echo "$*" >> /tmp/eas-calls
tags=()
prev=""
for arg in "$@"; do
  [ "$prev" = "--tag" ] && tags+=("$arg")
  prev="$arg"
done
case "$1" in
  simulator:start)
    n=$(( $(cat /tmp/start-count 2> /dev/null || echo 0) + 1 ))
    echo "$n" > /tmp/start-count
    id="sess-$n"
    printf '%s\\n' "\${tags[@]}" > "/tmp/live/$id"
    # Like eas, a start writes the session's connection to the project.
    printf "EAS_SIMULATOR_SESSION_ID='%s'\\nAGENT_DEVICE_DAEMON_BASE_URL='https://daemon.example.com/%s'\\n" "$id" "$id" > .env.eas-simulator
    if [ -e /tmp/start-fails ]; then echo "lost response" >&2; exit 1; fi
    if [ -e /tmp/start-delay ]; then
      signals=0
      trap 'signals=$((signals + 1))' INT
      until [ "$signals" -gt 0 ]; do sleep 0.1; done
      for _ in $(seq 10); do
        sleep 0.1
        if [ "$signals" -gt 1 ]; then echo "forced exit" >> /tmp/eas-calls; exit 130; fi
      done
      rm -f "/tmp/live/$id"
      echo "start cancelled" >> /tmp/eas-calls
      exit 130
    fi
    echo "{\\"id\\":\\"$id\\",\\"remoteConfig\\":{\\"previewApiUrl\\":\\"https://preview.example.com/$id\\"}}" ;;
  simulator:stop)
    if [ -e /tmp/stop-fails ]; then echo "network error" >&2; exit 1; fi
    if [ -e /tmp/stop-fails-in-launcher ] && pgrep -f 'simulator-launcher[.]js$' > /dev/null; then
      echo "network error" >&2; exit 1
    fi
    rm -f "/tmp/live/$3" ;;
  simulator:list)
    ids=()
    for f in /tmp/live/*; do
      [ -e "$f" ] || continue
      ok=1
      for t in "\${tags[@]}"; do grep -qxF "$t" "$f" || ok=0; done
      [ "$ok" = 1 ] && ids+=("$(basename "$f")")
    done
    printf '{"sessions":[%s]}' "$(printf '%s\\n' "\${ids[@]}" | sed '/^$/d; s/.*/{"id":"&"}/' | paste -sd,)" ;;
esac
`,
  });
  await startFakeMetro(id, "http://127.0.0.1:8081");
  const env = {
    CODER_WORKSPACE_ID: "ws-1",
    CODER_WORKSPACE_AGENT_NAME: "main",
    VSCODE_PROXY_URI: proxyURI,
  };
  // A short timeout and monitor interval keep the tests fast. The module
  // allows a timeout of 2 minutes or more.
  await run(
    id,
    `LAUNCHER_PORT=19080 PROJECT_DIR=${projectDir} MODULE_DIR=${home}/.coder-modules/coder-labs/expo ${launcherEnv} UNVIEWED_TIMEOUT_MINUTES=0.05 MONITOR_INTERVAL_SECONDS=1 setsid nohup node ${home}/.coder-modules/coder-labs/expo/simulator-launcher.js > /tmp/launcher.log 2>&1 &`,
    env,
  );
  // curl is stubbed in these containers, so requests go through Node.
  const request = (path: string, init: RequestInit = {}) =>
    run(
      id,
      `node -e 'fetch("http://127.0.0.1:19080" + process.argv[1], JSON.parse(process.argv[2])).then(async (r) => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); }, () => process.exit(2))' '${path}' '${JSON.stringify(init)}'`,
    );
  const calls = () => readFileContainer(id, "/tmp/eas-calls");
  const liveSessions = async () =>
    (await run(id, "ls /tmp/live")).stdout.split("\n").filter(Boolean);
  const waitFor = async (check: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return;
      await Bun.sleep(200);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const session = async () =>
    JSON.parse((await request("/api/session?platform=ios")).stdout);
  await waitFor(
    async () => (await request("/healthz")).exitCode === 0,
    "the launcher",
  );
  return {
    request,
    calls,
    session,
    liveSessions,
    waitFor,
    post: (action: string) =>
      request(`/api/${action}?platform=ios`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ origin: "https://ios.example.com" }),
      }),
    waitForCall: (call: string) =>
      waitFor(async () => (await calls()).includes(call), call),
    waitForSession: (status: string) =>
      waitFor(async () => (await session()).status === status, status),
    waitForNoLiveSessions: () =>
      waitFor(
        async () => (await liveSessions()).length === 0,
        "no live sessions",
      ),
    stopWorkspace: async () => {
      await writeExecutable({
        containerId: id,
        filePath: "/tmp/stop.sh",
        content: scripts["Expo: Stop Simulators"],
      });
      return run(id, "/tmp/stop.sh", env);
    },
  };
};

setDefaultTimeout(90 * 1000);

describe("expo", () => {
  beforeAll(async () => {
    await runTerraformInit(moduleDir);
  });

  test("install-sets-up-helper-eas-and-skills", async () => {
    const { id, scripts } = await setup();
    await execContainer(id, ["bash", "-c", `git init -q ${projectDir}`]);
    const log = await install(id, scripts);

    expect(log).toContain(`Installed ${helper}`);
    expect(log).toContain("EAS CLI version: eas-cli/0.0.0-test");
    expect(log).toContain("Installed Expo skill 'eas-simulator'");

    const npmCalls = await readFileContainer(id, "/tmp/npm-calls");
    expect(npmCalls).toContain(
      `install --global --no-fund --no-audit --prefix ${home}/.coder-modules/coder-labs/expo/npm-global eas-cli@28.5.0`,
    );
    const curlCalls = await readFileContainer(id, "/tmp/curl-calls");
    expect(curlCalls.trim()).toBe(
      "-fsSL https://codeload.github.com/expo/skills/tar.gz/759923e0f388dbdab41d014a47fbf87a74bf6621",
    );

    const links = await run(
      id,
      `readlink ${scriptBinDir}/coder-expo ${scriptBinDir}/eas`,
    );
    // eas on PATH is the wrapper, which runs the pinned eas-cli.
    expect(links.stdout.trim().split("\n")).toEqual([
      helper,
      `${home}/.coder-modules/coder-labs/expo/bin/eas`,
    ]);
    const version = await run(id, `${scriptBinDir}/eas --version`);
    expect(version.stdout.trim()).toBe("eas-cli/0.0.0-test");

    // Every skill in the archive, plus the coder-expo skill.
    expect(log).toContain("Installed 2 Expo skills.");
    for (const dir of [".coder/skills", ".claude/skills", ".agents/skills"]) {
      const skill = await run(
        id,
        `test -f ${home}/${dir}/eas-simulator/SKILL.md && test -f ${home}/${dir}/eas-simulator/references/commands.md && test ! -L ${home}/${dir}/eas-simulator && grep -q 'name: coder-expo' ${home}/${dir}/coder-expo/SKILL.md`,
      );
      expect(skill.exitCode).toBe(0);
    }

    // The session token file stays out of every repository.
    const global = await readFileContainer(id, `${home}/.config/git/ignore`);
    expect(global.trim()).toBe(".env.eas-simulator");
    expect(log).toContain("EXPO_TOKEN is not set.");
    expect(log).toContain("coder secret create expo-token --env EXPO_TOKEN");

    const exclude = await readFileContainer(
      id,
      `${projectDir}/.git/info/exclude`,
    );
    expect(exclude).toContain(".env.eas-simulator");
  });

  test("install-skips-optional-steps", async () => {
    const { id, scripts } = await setup({
      install_eas_cli: "false",
      agent_skills: "[]",
    });
    const log = await install(id, scripts);
    expect(log).toContain("Skipping EAS CLI installation.");
    expect(log).not.toContain("Installed Expo skill");
    const calls = await run(
      id,
      "test -e /tmp/npm-calls || test -e /tmp/curl-calls",
    );
    expect(calls.exitCode).not.toBe(0);
  });

  test("install-uses-mirrors", async () => {
    const mirror = "https://mirror.example.com/expo-skills.tar.gz";
    const { id, scripts } = await setup({
      npm_registry: "https://npm.example.com/",
      eas_cli_version: "18.5.0",
      agent_skills_archive_url: mirror,
    });
    const log = await install(id, scripts);
    expect(log).toContain("Installed Expo skill 'eas-simulator'");
    const npmCalls = await readFileContainer(id, "/tmp/npm-calls");
    expect(npmCalls).toContain("--registry https://npm.example.com/ --prefix");
    expect(npmCalls).toContain("eas-cli@18.5.0");
    const curlCalls = await readFileContainer(id, "/tmp/curl-calls");
    expect(curlCalls.trim()).toBe(`-fsSL ${mirror}`);
  });

  test("install-warns-on-unknown-skill", async () => {
    const { id, scripts } = await setup({
      agent_skills: '["not-a-skill"]',
    });
    const log = await install(id, scripts);
    expect(log).toContain(
      "WARNING: skill 'not-a-skill' was not found in https://codeload.github.com/expo/skills/tar.gz/759923e0f388dbdab41d014a47fbf87a74bf6621",
    );
  });

  test("helper-builds-coder-app-urls", async () => {
    const { id, scripts } = await setup();
    await install(id, scripts);
    const env = { VSCODE_PROXY_URI: proxyURI };

    const url = await run(id, `${helper} url`, env);
    expect(url.exitCode).toBe(0);
    expect(url.stdout.trim()).toBe(appURL);

    const expoGo = await run(id, `${helper} expo-go-url`, env);
    expect(expoGo.stdout.trim()).toBe(
      "exps://expo--main--ws--alice.apps.example.com",
    );

    const devClient = await run(id, `${helper} dev-client-url myapp`, env);
    expect(devClient.stdout.trim()).toBe(
      `myapp://expo-development-client/?url=${encodeURIComponent(appURL)}`,
    );

    const exports = await run(id, `${helper} env`, env);
    expect(exports.stdout.trim()).toBe(
      `export EXPO_PACKAGER_PROXY_URL='${appURL}'`,
    );
  });

  test("helper-requires-wildcard-access-url", async () => {
    const { id, scripts } = await setup();
    await install(id, scripts);
    const resp = await run(id, `unset VSCODE_PROXY_URI; ${helper} url`);
    expect(resp.exitCode).not.toBe(0);
    expect(resp.stderr).toContain("needs a wildcard access URL");
  });

  test("helper-reports-running-metro-url", async () => {
    const { id, scripts } = await setup({ metro_connection: "tunnel" });
    await install(id, scripts);

    const stopped = await run(id, `${helper} url`);
    expect(stopped.exitCode).not.toBe(0);
    expect(stopped.stderr).toContain("Metro is not running");

    await startFakeMetro(id, "https://abc-anonymous-8081.exp.direct");
    const url = await run(id, `${helper} url`);
    expect(url.stdout.trim()).toBe("https://abc-anonymous-8081.exp.direct");
  });

  test("helper-start-runs-expo-for-a-project-created-later", async () => {
    const { id, scripts } = await setup();
    await install(id, scripts);
    // The project, with its own git repository, appears after install.
    await execContainer(id, [
      "bash",
      "-c",
      `git init -q ${projectDir} && echo '{}' > ${projectDir}/package.json`,
    ]);
    await writeExecutable({
      containerId: id,
      filePath: "/usr/local/bin/npx",
      content: `#!/usr/bin/env bash
echo "pwd=$PWD args=$* proxy=$EXPO_PACKAGER_PROXY_URL" > /tmp/npx-call
`,
    });

    const resp = await run(id, `${helper} start --clear`, {
      VSCODE_PROXY_URI: proxyURI,
    });
    expect(resp.exitCode).toBe(0);
    const call = await readFileContainer(id, "/tmp/npx-call");
    expect(call.trim()).toBe(
      `pwd=${projectDir} args=expo start --port 8081 --clear proxy=${appURL}`,
    );
    const exclude = await readFileContainer(
      id,
      `${projectDir}/.git/info/exclude`,
    );
    expect(exclude).toContain(".env.eas-simulator");

    // A project inside a larger repository uses the repository's exclude file.
    await run(
      id,
      `git init -q /tmp/mono && printf secrets.txt > /tmp/mono/.git/info/exclude && mkdir -p /tmp/mono/apps/mobile && ${helper} exclude-env /tmp/mono/apps/mobile`,
    );
    // The existing rule, which had no trailing newline, stays intact.
    expect(
      (await readFileContainer(id, "/tmp/mono/.git/info/exclude")).split("\n"),
    ).toEqual(["secrets.txt", ".env.eas-simulator", ""]);
  });

  test("connect-starts-metro-in-the-background-and-shows-qr", async () => {
    const { id, scripts } = await setup();
    await install(id, scripts);
    const env = { VSCODE_PROXY_URI: proxyURI };
    // A project whose Expo CLI resolves toqr to a stub that returns a 3x3
    // code, so the rendered QR code is predictable.
    await execContainer(id, [
      "bash",
      "-c",
      [
        `mkdir -p ${projectDir} && cd ${projectDir}`,
        "echo '{}' > package.json",
        "mkdir -p node_modules/expo node_modules/@expo/cli node_modules/toqr",
        `echo '{"name":"expo"}' > node_modules/expo/package.json`,
        `echo '{"name":"@expo/cli"}' > node_modules/@expo/cli/package.json`,
        `echo 'exports.toQR = () => Uint8Array.from([1,0,1,0,1,0,1,0,1]);' > node_modules/toqr/index.js`,
      ].join(" && "),
    ]);
    // npx stub: records the call, then serves like Metro on the Coder app URL.
    await writeExecutable({
      containerId: id,
      filePath: "/usr/local/bin/npx",
      content: `#!/usr/bin/env bash
echo "args=$*" > /tmp/npx-call
echo "iOS Bundled"
exec node -e 'require("http").createServer((req, res) => {
  if (req.url === "/status") return res.end("packager-status:running");
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ launchAsset: { url: "${appURL}/index.bundle?platform=ios" } }));
}).listen(8081)'
`,
    });

    // Without Metro, connect starts it in the background, then shows the QR
    // code and follows the log until the terminal closes.
    const shown = await run(id, `timeout 10 ${helper} connect`, env);
    expect(shown.exitCode).toBe(124);
    expect(shown.stdout).toContain("Starting it in the background");
    expect(shown.stdout).toContain(
      [
        "▄▄▄▄▄",
        "█▄▀▄█",
        "█▄█▄█",
        "exps://expo--main--ws--alice.apps.example.com",
      ].join("\n"),
    );
    expect(shown.stdout).toContain("iOS Bundled");
    const call = await readFileContainer(id, "/tmp/npx-call");
    expect(call.trim()).toBe("args=expo start --port 8081");

    // Closing the terminal leaves Metro running.
    expect((await run(id, `${helper} status`)).exitCode).toBe(0);
  });

  test("simulator-launcher-starts-a-session-for-a-reachable-metro", async () => {
    const { id, scripts } = await setup({
      simulators: '["ios"]',
      metro_connection: "local",
    });
    await install(id, scripts);
    await execContainer(id, [
      "bash",
      "-c",
      `mkdir -p ${projectDir} && echo '{}' > ${projectDir}/package.json`,
    ]);
    // eas stub, in place of the one install put under npm-global: records
    // calls and returns a started session.
    await writeExecutable({
      containerId: id,
      filePath: `${home}/.coder-modules/coder-labs/expo/npm-global/bin/eas`,
      content: `#!/usr/bin/env bash
echo "$*" >> /tmp/eas-calls
if [ "$1" = "simulator:start" ]; then
  echo '{"id":"sess-1","deviceRunSessionUrl":"https://expo.dev/s/sess-1","remoteConfig":{"previewApiUrl":"https://preview.example.com/?token=t"}}'
fi
`,
    });
    await writeExecutable({
      containerId: id,
      filePath: "/tmp/start.sh",
      content: scripts["Expo: Start Script"],
    });
    expect((await run(id, "/tmp/start.sh")).exitCode).toBe(0);

    const origin = "https://ios--main--ws--alice.apps.example.com";
    // curl is stubbed in these containers, so requests go through Node.
    const request = (path: string, init: RequestInit = {}) =>
      run(
        id,
        `node -e 'fetch("http://127.0.0.1:19080" + process.argv[1], JSON.parse(process.argv[2])).then(async (r) => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); }, () => process.exit(2))' '${path}' '${JSON.stringify(init)}'`,
      );
    const post = (action: string, contentType = "application/json") =>
      request(`/api/${action}?platform=ios`, {
        method: "POST",
        headers: { "content-type": contentType },
        body: JSON.stringify({ origin }),
      });
    const waitForSession = async (status: string) => {
      for (let i = 0; i < 50; i++) {
        const resp = await request("/api/session?platform=ios");
        if (resp.exitCode === 0 && resp.stdout.includes(`"${status}"`)) {
          return JSON.parse(resp.stdout);
        }
        await Bun.sleep(200);
      }
      throw new Error(`session never reached ${status}`);
    };
    for (let i = 0; i < 50; i++) {
      if ((await request("/healthz")).exitCode === 0) break;
      await Bun.sleep(200);
    }

    // Requests that a cross-site form could send are refused.
    expect((await post("start", "text/plain")).stdout).toContain(
      "expected application/json",
    );

    // Expo embeds the preview only in https pages, so an http page explains.
    await request("/api/start?platform=ios", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ origin: "http://ios--ws--alice.example.com" }),
    });
    const insecure = await waitForSession("error");
    expect(insecure.error).toContain("HTTPS wildcard access URL");

    // Without Metro, the page explains instead of spending simulator minutes.
    await post("start");
    for (let i = 0; i < 50; i++) {
      const resp = await request("/api/session?platform=ios");
      if (resp.stdout.includes("Metro is not running")) break;
      await Bun.sleep(200);
    }
    expect((await request("/api/session?platform=ios")).stdout).toContain(
      "Metro is not running",
    );

    await startFakeMetro(id, "http://127.0.0.1:8081");
    await post("start");
    const ready = await waitForSession("ready");
    expect(ready.previewUrl).toBe("https://preview.example.com/?token=t");
    const calls = await readFileContainer(id, "/tmp/eas-calls");
    expect(calls).toContain(
      `simulator:start --platform ios --expo-go --open-url exp://127.0.0.1:8081 --frame-ancestor ${origin}`,
    );
    expect(calls).toContain(
      "--max-duration-minutes 30 --max-idle-time-minutes 10",
    );
  });

  test("simulator-sessions-stop-when-nobody-uses-them", async () => {
    const { id, scripts } = await setup({ simulators: '["ios"]' });
    // orphan-1 was left running when a lost state file forgot it.
    const launcher = await startLauncher(id, scripts, ["orphan-1"]);

    // On startup, the launcher stops sessions of this agent it does not track.
    await launcher.waitForCall("simulator:stop --id orphan-1");
    expect(await launcher.calls()).toContain(
      "simulator:list --json --limit 50 --tag coder-workspace-ws-1-main --tag coder-launcher",
    );

    // A session that no page asks about is stopped.
    await launcher.post("start");
    await launcher.waitForCall("simulator:start");
    expect(await launcher.calls()).toContain(
      "--tag coder --tag coder-workspace-ws-1-main --tag coder-launcher",
    );
    await launcher.waitForCall("simulator:stop --id sess-1");
    expect(await launcher.session()).toMatchObject({
      status: "idle",
      unviewed: true,
    });

    // When the launcher cannot stop its sessions as the workspace stops,
    // stop-all stops the tracked and untracked ones itself.
    await run(
      id,
      "touch /tmp/stop-fails-in-launcher && printf 'coder-workspace-ws-1-main\\ncoder-launcher\\n' > /tmp/live/orphan-2",
    );
    await launcher.post("start");
    await launcher.waitForSession("ready");
    expect((await launcher.stopWorkspace()).exitCode).toBe(0);
    expect(await launcher.liveSessions()).toEqual([]);
    expect((await run(id, `test -e ${launcherState}`)).exitCode).toBe(1);
  });

  test("simulator-launcher-leaves-no-session-running", async () => {
    const { id, scripts } = await setup({ simulators: '["ios"]' });
    const launcher = await startLauncher(id, scripts);

    // Other apps of the same Coder user are same-site, not same-origin.
    const crossSite = await launcher.request("/api/session?platform=ios", {
      headers: { "sec-fetch-site": "same-site" },
    });
    expect(crossSite.stdout).toContain("cross-origin request");

    // Stopping a session that is still starting cancels the start, once, so
    // eas stops the session it created.
    await run(id, "touch /tmp/start-delay");
    await launcher.post("start");
    await launcher.waitForCall("simulator:start");
    expect((await launcher.post("stop")).stdout).toContain('"stopping"');
    await launcher.post("stop");
    await launcher.waitForSession("idle");
    expect(await launcher.calls()).not.toContain("forced exit");
    expect(await launcher.liveSessions()).toEqual([]);

    // A stop that EAS does not confirm keeps the session, so it can be retried.
    await run(id, "rm /tmp/start-delay");
    await launcher.post("start");
    await launcher.waitForSession("ready");
    await run(id, "touch /tmp/stop-fails");
    const failed = JSON.parse((await launcher.post("stop")).stdout);
    expect(failed).toMatchObject({
      status: "ready",
      stopError: "network error",
    });
    expect((await run(id, `test -e ${launcherState}`)).exitCode).toBe(0);
    await run(id, "rm /tmp/stop-fails");
    expect((await launcher.post("stop")).stdout).toContain('"idle"');
    expect((await run(id, `test -e ${launcherState}`)).exitCode).toBe(1);

    // A start that fails after it created a session leads to a sweep.
    await run(id, "touch /tmp/start-fails");
    await launcher.post("start");
    await launcher.waitForSession("error");
    await launcher.waitForNoLiveSessions();
    await run(id, "rm /tmp/start-fails");

    // Stopping the workspace cancels a start in progress.
    await run(id, "touch /tmp/start-delay");
    await launcher.post("start");
    await launcher.waitFor(
      async () => (await launcher.liveSessions()).length === 1,
      "the session to be created",
    );
    expect((await launcher.stopWorkspace()).exitCode).toBe(0);
    expect(await launcher.liveSessions()).toEqual([]);
    expect((await run(id, "pgrep -f simulator-launcher.js")).exitCode).toBe(1);
  });

  test("start-script-waits-for-dependencies", async () => {
    const { id, scripts } = await setup({ start_metro: "true" });
    await install(id, scripts);
    await execContainer(id, [
      "bash",
      "-c",
      `mkdir -p ${projectDir} && echo '{}' > ${projectDir}/package.json`,
    ]);
    await writeExecutable({
      containerId: id,
      filePath: "/tmp/start.sh",
      content: scripts["Expo: Start Script"],
    });
    await writeExecutable({
      containerId: id,
      filePath: "/usr/local/bin/npx",
      content: `#!/usr/bin/env bash
exec node -e 'require("http").createServer((req, res) => res.end("packager-status:running")).listen(8081)'
`,
    });
    const startLog = `${home}/.coder-modules/coder-labs/expo/logs/start.log`;

    // Dependencies that never appear: the script gives up and says why.
    const env = { VSCODE_PROXY_URI: proxyURI };
    const resp = await run(id, "/tmp/start.sh", {
      ...env,
      METRO_WAIT_SECONDS: "5",
    });
    expect(resp.exitCode).toBe(0);
    expect(await readFileContainer(id, startLog)).toContain(
      "expo is not installed",
    );

    // Dependencies that a template installs after the agent starts: Metro
    // starts once they are there.
    await run(
      id,
      `setsid nohup bash -c 'sleep 3 && mkdir -p ${projectDir}/node_modules/expo' > /dev/null 2>&1 < /dev/null &`,
    );
    expect(
      (await run(id, "/tmp/start.sh", { ...env, METRO_WAIT_SECONDS: "60" }))
        .exitCode,
    ).toBe(0);
    expect(await readFileContainer(id, startLog)).toContain(
      "Metro is running.",
    );
  });

  test("simulator-autostart-shares-one-session", async () => {
    const { id, scripts } = await setup({
      simulators: '["ios"]',
      start_metro: "true",
      simulator_autostart: '["ios"]',
    });
    const stateDir = `${home}/.coder-modules/coder-labs/expo/simulators`;
    const launcher = await startLauncher(
      id,
      scripts,
      [],
      "PLATFORMS=ios BUTTONS=ios AUTOSTART=ios",
    );

    // The session starts once Metro answers, with no page open, and the
    // button's page may embed it.
    await launcher.waitForSession("ready");
    expect((await launcher.session()).autostart).toBe(true);
    expect(await launcher.calls()).toContain(
      "--frame-ancestor https://ios--main--ws--alice.apps.example.com",
    );

    // Its connection is kept per platform, and agents can point another
    // folder at it. The preview URL, which controls the device, is not printed.
    expect(await readFileContainer(id, `${stateDir}/ios.env`)).toContain(
      "EAS_SIMULATOR_SESSION_ID='sess-1'",
    );
    const listed = await run(id, `${helper} session`);
    expect(listed.stdout).toContain("ios\tsess-1\t");
    expect(listed.stdout).toContain("autostart");
    expect(listed.stdout).not.toContain("preview.example.com");
    await run(id, "mkdir -p /tmp/other && echo '{}' > /tmp/other/package.json");
    expect((await run(id, `${helper} use ios /tmp/other`)).stdout).toContain(
      "now uses the ios session sess-1",
    );
    expect(
      await readFileContainer(id, "/tmp/other/.env.eas-simulator"),
    ).toContain(
      "AGENT_DEVICE_DAEMON_BASE_URL='https://daemon.example.com/sess-1'",
    );

    // The button shows the same session instead of starting another one, and
    // the unviewed timeout (3 s here) leaves it running for background jobs.
    await launcher.post("start");
    await Bun.sleep(5000);
    expect((await launcher.session()).status).toBe("ready");
    expect(await launcher.liveSessions()).toEqual(["sess-1"]);

    // An agent that starts its own is told about the shared one.
    const env = {
      CODER_WORKSPACE_ID: "ws-1",
      CODER_WORKSPACE_AGENT_NAME: "main",
      PATH: `${scriptBinDir}:/usr/local/bin:/usr/bin:/bin`,
    };
    const second = await run(
      id,
      `cd /tmp/other && eas simulator:start --platform ios --json`,
      env,
    );
    expect(second.stderr).toContain(
      "already runs a ios session for background jobs",
    );

    // The workspace stop ends both, and the saved connection goes too.
    expect((await launcher.stopWorkspace()).exitCode).toBe(0);
    expect(await launcher.liveSessions()).toEqual([]);
    expect((await run(id, `test -e ${stateDir}/ios.env`)).exitCode).not.toBe(0);
  });

  test("workspace-stop-stops-agent-sessions", async () => {
    const { id, scripts } = await setup({ simulators: '["ios"]' });
    const launcher = await startLauncher(id, scripts);
    const env = {
      CODER_WORKSPACE_ID: "ws-1",
      CODER_WORKSPACE_AGENT_NAME: "main",
      PATH: `${scriptBinDir}:/usr/local/bin:/usr/bin:/bin`,
    };

    // An agent's session, started with the eas on PATH, gets the workspace's
    // limits and tag.
    const started = await run(
      id,
      `cd ${projectDir} && eas simulator:start --platform android --json`,
      env,
    );
    expect(started.exitCode).toBe(0);
    const calls = await launcher.calls();
    expect(calls).toContain(
      `simulator:start --platform android --json --tag coder-workspace-ws-1-main --import ${home}/.coder-modules/coder-labs/expo/simulator-start.json`,
    );
    expect(
      JSON.parse(
        await readFileContainer(
          id,
          `${home}/.coder-modules/coder-labs/expo/simulator-start.json`,
        ),
      ),
    ).toEqual({
      version: 1,
      start: { "max-duration-minutes": 30, "max-idle-time-minutes": 10 },
    });

    // A session started another way has no tag, but eas wrote its ID to the
    // project's session file.
    await run(
      id,
      `touch /tmp/live/untagged-1 && printf 'EAS_SIMULATOR_SESSION_ID=untagged-1\\n' > ${projectDir}/.env.eas-simulator`,
    );

    // The launcher's monitor leaves sessions it did not start alone.
    await Bun.sleep(3000);
    expect((await launcher.liveSessions()).sort()).toEqual([
      "sess-1",
      "untagged-1",
    ]);

    // Stopping the workspace stops them all.
    expect((await launcher.stopWorkspace()).exitCode).toBe(0);
    expect(await launcher.liveSessions()).toEqual([]);
  });
});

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
const root = "/home/coder/.coder-modules/coder-labs/godot";
const scriptBinDir = "/tmp/coder-script-bin";
const templatesDir = "/home/coder/.local/share/godot/export_templates";
const projectDir = "/home/coder/my game";

setDefaultTimeout(120_000);

let cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  const pending = cleanups.reverse();
  cleanups = [];
  for (const cleanup of pending) {
    await cleanup().catch((err) => console.error("cleanup failed:", err));
  }
});

// Builds a mirror laid out like Godot's GitHub releases, with a stand-in for
// the Godot binary that prints a version and records how it was started, then
// serves it on a free port. The scripts download from it with the real curl
// and check the real checksums.
const mirror = `
import hashlib, http.server, os, platform, threading, time, zipfile

root = "/tmp/mirror/4.8-stable"
os.makedirs(root)
arch = "arm64" if platform.machine() in ("aarch64", "arm64") else "x86_64"

def godot(version):
    return f"""#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo {version}.official.0123abcd; exit 0; fi
case "$*" in *check.tscn) cat /tmp/check-output; exit 0 ;; *--import) exit 0 ;; esac
while [ $# -gt 0 ]; do
  if [ "$1" = "--export-release" ]; then
    echo "<title>$2</title>" > "$3"
    head -c 100000 /dev/zero > "$(dirname "$3")/index.wasm"
    exit 0
  fi
  ARGS+=("$1"); shift
done
printf '%s\\\\n' "DISPLAY=$DISPLAY" "XAUTHORITY=$XAUTHORITY" "PULSE=$PULSE_SERVER,$PULSE_RUNTIME_PATH" "PRELOAD=$LD_PRELOAD" "\${{ARGS[@]}}" > /tmp/godot-started
echo started >> /tmp/godot-starts
[ ! -e /tmp/godot-stays-open ] || sleep 600
"""

def archive(name, files):
    with zipfile.ZipFile(f"{root}/{name}", "w") as z:
        for path, content in files.items():
            z.writestr(path, content)

archive(f"Godot_v4.8-stable_linux.{arch}.zip", {
    f"Godot_v4.8-stable_linux.{arch}": godot("4.8.stable"),
})
mono = f"Godot_v4.8-stable_mono_linux_{arch}"
archive(f"{mono}.zip", {
    f"{mono}/Godot_v4.8-stable_mono_linux.{arch}": godot("4.8.stable.mono"),
    f"{mono}/GodotSharp/Api/GodotSharp.dll": "dll",
})
archive("Godot_v4.8-stable_export_templates.tpz", {
    "templates/version.txt": "4.8.stable",
    "templates/web_release.zip": "web",
    "templates/linux_release.x86_64": "linux",
    "templates/macos.zip": "macos",
})
archive("Godot_v4.8-stable_mono_export_templates.tpz", {
    "templates/version.txt": "4.8.stable.mono",
    "templates/web_release.zip": "web",
})
with open(f"{root}/SHA512-SUMS.txt", "w") as sums:
    for name in sorted(os.listdir(root)):
        if name != "SHA512-SUMS.txt":
            digest = hashlib.sha512(open(f"{root}/{name}", "rb").read()).hexdigest()
            sums.write(f"{digest}  {name}\\n")

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory="/tmp/mirror")
    def do_GET(self):
        while os.path.exists("/tmp/mirror-stalls") and not os.path.exists("/tmp/mirror-resumes"):
            time.sleep(0.2)
        super().do_GET()
    def log_message(self, format, *args):
        with open("/tmp/mirror-requests", "a") as log:
            log.write(self.path + "\\n")

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
with open("/tmp/mirror-port.tmp", "w") as f:
    f.write(str(server.server_address[1]))
os.rename("/tmp/mirror-port.tmp", "/tmp/mirror-port")
server.serve_forever()
`;

const run = (id: string, command: string, env: Record<string, string> = {}) =>
  execContainer(
    id,
    ["bash", "-c", command],
    Object.entries({ CODER_SCRIPT_BIN_DIR: scriptBinDir, ...env }).flatMap(
      ([key, value]) => ["--env", `${key}=${value}`],
    ),
  );

const waitFor = async (id: string, condition: string) => {
  const resp = await run(
    id,
    `for _ in $(seq 1 150); do if ${condition}; then exit 0; fi; sleep 0.2; done; exit 1`,
  );
  if (resp.exitCode !== 0) {
    throw new Error(`timed out waiting for: ${condition}`);
  }
};

const scriptNamed = (state: TerraformState, name: string): string => {
  for (const resource of state.resources) {
    if (resource.type !== "coder_script") continue;
    for (const instance of resource.instances) {
      const attrs = instance.attributes as Record<string, string>;
      if (attrs.display_name === name) return attrs.script;
    }
  }
  throw new Error(`no coder_script named ${name}`);
};

const setup = async (vars: Record<string, unknown> = {}) => {
  const id = await runContainer("codercom/enterprise-base:ubuntu");
  cleanups.push(() => removeContainer(id));
  await writeExecutable({
    containerId: id,
    filePath: "/usr/bin/coder",
    content: "#!/bin/bash\nexit 0\n",
  });
  await writeExecutable({
    containerId: id,
    filePath: "/tmp/mirror.py",
    content: mirror,
  });
  await run(id, "nohup python3 /tmp/mirror.py > /tmp/mirror.log 2>&1 &");
  await waitFor(id, "[ -f /tmp/mirror-port ]");
  const port = (await readFileContainer(id, "/tmp/mirror-port")).trim();

  const state = await runTerraformApply(moduleDir, {
    agent_id: "foo",
    release_url: `http://127.0.0.1:${port}`,
    ...vars,
  } as Record<string, string>);

  const runScript = async (name: string, env: Record<string, string> = {}) => {
    await writeExecutable({
      containerId: id,
      filePath: "/tmp/script.sh",
      content: scriptNamed(state, `Godot: ${name} Script`),
    });
    return run(id, "/tmp/script.sh", env);
  };
  return { id, runScript };
};

const waitForTemplates = (id: string) =>
  waitFor(
    id,
    `grep -q "Installed export templates" ${root}/logs/export-templates.log`,
  );

const expectSuccess = (resp: {
  exitCode: number;
  stdout: string;
  stderr: string;
}) => {
  if (resp.exitCode !== 0) console.log(resp.stdout, resp.stderr);
  expect(resp.exitCode).toBe(0);
};

// Starts a process whose environment looks like a desktop session's, with an
// X socket for its display and credentials in a per-session directory.
const startDesktop = async (id: string) => {
  const session = `
import os, socket, time
os.makedirs("/tmp/.X11-unix", exist_ok=True)
s = socket.socket(socket.AF_UNIX)
s.bind("/tmp/.X11-unix/X42")
s.listen()
time.sleep(3600)
`;
  await writeExecutable({
    containerId: id,
    filePath: "/tmp/session.py",
    content: session,
  });
  await run(id, "nohup python3 /tmp/session.py > /tmp/session.log 2>&1 &", {
    DISPLAY: ":42.0",
    XAUTHORITY: "/tmp/session-x/Xauthority",
    PULSE_SERVER: "unix:/tmp/session-x/pulse",
    SELKIES_SESSION_ID: "x",
  });
  await waitFor(id, "[ -S /tmp/.X11-unix/X42 ]");
};

beforeAll(async () => {
  await runTerraformInit(moduleDir);
});

describe("godot", () => {
  test("installs a verified build once and puts godot on PATH", async () => {
    const { id, runScript } = await setup();
    expectSuccess(await runScript("Install"));
    const version = await run(id, `${scriptBinDir}/godot --version`);
    expect(version.stdout).toStartWith("4.8.stable.official");

    const before = await readFileContainer(id, "/tmp/mirror-requests");
    const again = await runScript("Install");
    expectSuccess(again);
    expect(again.stdout).toContain("already installed");
    expect(await readFileContainer(id, "/tmp/mirror-requests")).toBe(before);
  });

  test("refuses a download that does not match its checksum", async () => {
    const { id, runScript } = await setup();
    await run(
      id,
      "for f in /tmp/mirror/4.8-stable/*_linux.*.zip; do echo tampered >> $f; done",
    );
    const resp = await runScript("Install");
    expect(resp.exitCode).not.toBe(0);
    expect(resp.stdout).toContain("does not match its published SHA-512");
    const left = await run(id, `ls ${root}/versions ${root}/bin/godot`);
    expect(left.exitCode).not.toBe(0);
  });

  test("installs the .NET build with its assemblies and templates", async () => {
    const { id, runScript } = await setup({
      dotnet: true,
      editor: "none",
      export_platforms: '["web"]',
    });
    const resp = await runScript("Install");
    expectSuccess(resp);
    expect(resp.stdout).toContain("the .NET SDK (dotnet) was not found");
    // Godot loads GodotSharp from the directory of its own binary.
    const assemblies = await run(
      id,
      `cat "$(dirname "$(readlink -f ${scriptBinDir}/godot)")/GodotSharp/Api/GodotSharp.dll"`,
    );
    expect(assemblies.stdout).toBe("dll");
    expectSuccess(await runScript("Start"));
    await waitForTemplates(id);
    expect(
      await readFileContainer(
        id,
        `${templatesDir}/4.8.stable.mono/version.txt`,
      ),
    ).toBe("4.8.stable.mono");
  });

  test("uses the image's Godot and matches templates to its version", async () => {
    const { id, runScript } = await setup({
      install_godot: false,
      godot_version: "4.7-stable",
      editor: "none",
      export_platforms: '["web"]',
    });
    const missing = await runScript("Install");
    expect(missing.exitCode).not.toBe(0);
    expect(missing.stdout).toContain("neither godot nor godot4 is on PATH");

    await writeExecutable({
      containerId: id,
      filePath: "/usr/local/bin/godot4",
      content: "#!/bin/bash\necho 4.8.stable.custom_build.0123abcd\n",
    });
    expectSuccess(await runScript("Install"));
    expect(
      (await run(id, `readlink -f ${scriptBinDir}/godot`)).stdout.trim(),
    ).toBe("/usr/local/bin/godot4");
    expectSuccess(await runScript("Start"));
    await waitForTemplates(id);
    expect(
      await readFileContainer(id, `${templatesDir}/4.8.stable/version.txt`),
    ).toBe("4.8.stable");
  });

  test("keeps only the export templates of the chosen platforms", async () => {
    const { id, runScript } = await setup({
      editor: "none",
      export_platforms: '["web"]',
    });
    expectSuccess(await runScript("Install"));
    expectSuccess(await runScript("Start"));
    await waitForTemplates(id);
    const list = async () =>
      (await run(id, `ls ${templatesDir}/4.8.stable`)).stdout
        .trim()
        .split("\n");
    expect(await list()).toEqual(["version.txt", "web_release.zip"]);

    // Adding a platform later completes the set.
    const more = await runTerraformApply(moduleDir, {
      agent_id: "foo",
      release_url: `http://127.0.0.1:${(await readFileContainer(id, "/tmp/mirror-port")).trim()}`,
      editor: "none",
      export_platforms: '["web","linux"]',
    });
    for (const name of ["Install", "Start"]) {
      await writeExecutable({
        containerId: id,
        filePath: "/tmp/more.sh",
        content: scriptNamed(more, `Godot: ${name} Script`),
      });
      expectSuccess(await run(id, "/tmp/more.sh"));
    }
    await waitForTemplates(id);
    expect(await list()).toEqual([
      "linux_release.x86_64",
      "version.txt",
      "web_release.zip",
    ]);
  });

  test("the start script does not wait for the export templates", async () => {
    const { id, runScript } = await setup({
      editor: "none",
      playtest: true,
      playtest_port: "16016",
    });
    expectSuccess(await runScript("Install"));
    await run(id, "touch /tmp/mirror-stalls");
    expectSuccess(await runScript("Start"));
    await waitFor(id, "curl -fsS http://127.0.0.1:16016/healthz");
    expect((await run(id, `ls ${templatesDir}`)).exitCode).not.toBe(0);
    await run(id, "touch /tmp/mirror-resumes");
    await waitForTemplates(id);
  });

  test("applies each editor setting once", async () => {
    const { id, runScript } = await setup({
      editor_settings: JSON.stringify({
        "interface/theme/color_preset": "Light",
        "text_editor/external/use_external_editor": true,
      }),
    });
    const file = "/home/coder/.config/godot/editor_settings-4.8.tres";
    // What Godot leaves behind: every setting, also those at their default.
    const previous =
      '[gd_resource type="EditorSettings" format=3]\n\n[resource]\n' +
      'interface/theme/color_preset = "Default"\n' +
      "interface/editor/display_scale = 2\n";
    await run(
      id,
      `mkdir -p ~/.config/godot && printf '%s' "$PREVIOUS" > ~/.config/godot/editor_settings-4.7.tres`,
      { PREVIOUS: previous },
    );
    expectSuccess(await runScript("Install"));
    expect(await readFileContainer(id, file)).toBe(
      previous.replace("Default", "Light") +
        "text_editor/external/use_external_editor = true\n",
    );

    await run(id, `sed -i s/Light/Black/ ${file}`);
    expectSuccess(await runScript("Install"));
    expect(await readFileContainer(id, file)).toContain(
      'interface/theme/color_preset = "Black"',
    );
  });

  test("the Godot button opens the editor once and points at the desktop", async () => {
    const { id, runScript } = await setup({
      desktop_app: "selkies",
      launcher_port: "16015",
      open_timeout: "1",
    });
    expectSuccess(await runScript("Install"));
    expectSuccess(await runScript("Start"));
    // Nothing opened at startup, because there was no desktop yet.
    await waitFor(id, `grep -q "No desktop" ${root}/logs/editor.log`);
    await run(id, "touch /tmp/godot-stays-open");
    await startDesktop(id);

    const click = () => run(id, "curl -fsS http://127.0.0.1:16015/");
    expect((await click()).stdout).toContain('const desktop = "selkies"');
    await waitFor(id, "[ -s /tmp/godot-starts ]");
    await click();
    await waitFor(id, `grep -q "already open" ${root}/logs/editor.log`);
    expect(await readFileContainer(id, "/tmp/godot-starts")).toBe("started\n");
  });

  test("godot-check fails on broken scripts and on unfinished checks", async () => {
    const { id, runScript } = await setup({
      editor: "none",
      project_dir: "~/my game",
    });
    expectSuccess(await runScript("Install"));
    await run(
      id,
      `mkdir -p "${projectDir}" && touch "${projectDir}/project.godot"`,
    );
    // Godot itself exits with status 0 in all of these cases.
    const check = (output: string) =>
      run(
        id,
        `printf '%s' "$OUTPUT" > /tmp/check-output; ${scriptBinDir}/godot-check`,
        { OUTPUT: output },
      );
    const good = await check("GODOT-CHECK done 3\n");
    expectSuccess(good);
    expect(good.stdout).toContain("All 3 scripts compile.");

    const bad = await check(
      "SCRIPT ERROR: Parse Error\n  at: x\nGODOT-CHECK broken res://x.gd\nGODOT-CHECK done 3\n",
    );
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr).toContain("SCRIPT ERROR: Parse Error");
    expect(bad.stderr).toContain("res://x.gd");

    expect((await check("an autoload quit the game\n")).exitCode).toBe(1);
  });

  test("publishes a web build to the Playtest app", async () => {
    const { id, runScript } = await setup({
      editor: "none",
      playtest: true,
      playtest_port: "16016",
      project_dir: "~/my game",
    });
    expectSuccess(await runScript("Install"));
    expectSuccess(await runScript("Start"));
    const get = (args = "") =>
      run(id, `curl -sS ${args} http://127.0.0.1:16016/index.html`);
    await waitFor(id, "curl -fsS http://127.0.0.1:16016/healthz");
    expect((await get()).stdout).toContain("Nothing to play yet");

    await run(
      id,
      `mkdir -p "${projectDir}" && touch "${projectDir}/project.godot"`,
    );
    const publish = (args = "") =>
      run(id, `${scriptBinDir}/godot-playtest ${args}`, {
        VSCODE_PROXY_URI: "https://{{port}}--ws--alice.example.com",
      });
    const refused = await publish();
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("no Web export preset");

    const published = await publish("--add-preset");
    expectSuccess(published);
    expect(published.stdout).toContain(
      "https://playtest--ws--alice.example.com/",
    );
    const page = await get("-i");
    expect(page.stdout).toContain("<title>Web</title>");
    expect(page.stdout).toContain("Cross-Origin-Embedder-Policy: require-corp");

    const wasm = await run(
      id,
      `curl -sS --compressed -D /dev/stderr http://127.0.0.1:16016/index.wasm | wc -c`,
    );
    expect(wasm.stdout.trim()).toBe("100000");
    expect(wasm.stderr).toContain("Content-Encoding: gzip");

    // The preset is there now, and only the newest build is kept.
    expectSuccess(await publish());
    const builds = await run(id, `ls -d ${root}/playtest/build.*`);
    expect(builds.stdout.trim().split("\n")).toHaveLength(1);
    expect((await get()).stdout).toContain("<title>Web</title>");

    const outside = await run(
      id,
      "curl -s -o /dev/null -w '%{http_code}' --path-as-is http://127.0.0.1:16016/../../bin/godot-playtest",
    );
    expect(outside.stdout).toBe("404");
  });

  test("opens the project on the desktop once its clone finishes", async () => {
    const { id, runScript } = await setup({
      // The form in which the git-clone module outputs its directory.
      project_dir: "~/my game",
      editor_args: JSON.stringify(["--rendering-method", "gl_compatibility"]),
    });
    expectSuccess(await runScript("Install"));
    // The start script returns before there is a desktop or a project.
    // The image's own sound settings must not reach the session.
    expectSuccess(
      await runScript("Start", {
        PULSE_SERVER: "unix:/image/pulse",
        PULSE_RUNTIME_PATH: "/image",
      }),
    );
    await run(
      id,
      `mkdir -p "${projectDir}/.git" && touch "${projectDir}/.git/index.lock" "${projectDir}/project.godot"`,
    );
    // Selkies passes gamepads on through this library. Any library will do.
    const interposer = "/usr/lib/selkies_input_interposer.so";
    expectSuccess(
      await run(
        id,
        `cp "$(ldconfig -p | awk '/libm.so.6/ { print $NF; exit }')" /tmp/lib.so && sudo cp /tmp/lib.so ${interposer}`,
      ),
    );
    await startDesktop(id);
    await run(id, "sleep 5");
    expect((await run(id, "ls /tmp/godot-started")).exitCode).not.toBe(0);

    await run(id, `rm "${projectDir}/.git/index.lock"`);
    await waitFor(id, "[ -s /tmp/godot-started ]");
    expect(
      (await readFileContainer(id, "/tmp/godot-started")).trim().split("\n"),
    ).toEqual([
      "DISPLAY=:42.0",
      "XAUTHORITY=/tmp/session-x/Xauthority",
      "PULSE=unix:/tmp/session-x/pulse,",
      `PRELOAD=${interposer}`,
      "--editor",
      "--path",
      projectDir,
      "--rendering-method",
      "gl_compatibility",
    ]);
  });

  test("opens the Project Manager when the project never appears", async () => {
    const { id, runScript } = await setup({
      project_dir: projectDir,
      open_timeout: "5",
    });
    expectSuccess(await runScript("Install"));
    await startDesktop(id);
    expectSuccess(await runScript("Start"));
    await waitFor(id, "[ -s /tmp/godot-started ]");
    expect(await readFileContainer(id, "/tmp/godot-started")).toContain(
      "--project-manager",
    );
  });

  test("gives up without failing when there is no desktop", async () => {
    const { id, runScript } = await setup({ open_timeout: "1" });
    expectSuccess(await runScript("Install"));
    expectSuccess(await runScript("Start"));
    const log = `${root}/logs/editor.log`;
    await waitFor(id, `grep -q "No desktop started" ${log}`);
    expect((await run(id, "ls /tmp/godot-started")).exitCode).not.toBe(0);
  });
});

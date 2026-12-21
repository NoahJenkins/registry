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
import hashlib, http.server, os, platform, stat, threading, zipfile

root = "/tmp/mirror/4.8-stable"
os.makedirs(root)
arch = "arm64" if platform.machine() in ("aarch64", "arm64") else "x86_64"

def godot(version):
    return f"""#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo {version}.official.0123abcd; exit 0; fi
printf '%s\\\\n' "DISPLAY=$DISPLAY" "XAUTHORITY=$XAUTHORITY" "$@" > /tmp/godot-started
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
archive("Godot_v4.8-stable_export_templates.tpz", {"templates/version.txt": "4.8.stable"})
archive("Godot_v4.8-stable_mono_export_templates.tpz", {"templates/version.txt": "4.8.stable.mono"})
with open(f"{root}/SHA512-SUMS.txt", "w") as sums:
    for name in sorted(os.listdir(root)):
        if name != "SHA512-SUMS.txt":
            digest = hashlib.sha512(open(f"{root}/{name}", "rb").read()).hexdigest()
            sums.write(f"{digest}  {name}\\n")

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory="/tmp/mirror")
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
      install_export_templates: true,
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
      install_export_templates: true,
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
    expect(
      await readFileContainer(id, `${templatesDir}/4.8.stable/version.txt`),
    ).toBe("4.8.stable");
  });

  test("opens the project on the desktop once its clone finishes", async () => {
    const { id, runScript } = await setup({
      // The form in which the git-clone module outputs its directory.
      project_dir: "~/my game",
      editor_args: JSON.stringify(["--rendering-method", "gl_compatibility"]),
    });
    expectSuccess(await runScript("Install"));
    // The start script returns before there is a desktop or a project.
    expectSuccess(await runScript("Start"));
    await run(
      id,
      `mkdir -p "${projectDir}/.git" && touch "${projectDir}/.git/index.lock" "${projectDir}/project.godot"`,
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
      "--editor",
      "--path",
      projectDir,
      "--rendering-method",
      "gl_compatibility",
    ]);
  });

  test("opens the Project Manager when the project never appears", async () => {
    const { id, runScript } = await setup({ project_dir: projectDir });
    expectSuccess(await runScript("Install"));
    await startDesktop(id);
    expectSuccess(await runScript("Start", { GODOT_DESKTOP_TIMEOUT: "5" }));
    await waitFor(id, "[ -s /tmp/godot-started ]");
    expect(await readFileContainer(id, "/tmp/godot-started")).toContain(
      "--project-manager",
    );
  });

  test("gives up without failing when there is no desktop", async () => {
    const { id, runScript } = await setup();
    expectSuccess(await runScript("Install"));
    expectSuccess(await runScript("Start", { GODOT_DESKTOP_TIMEOUT: "1" }));
    const log = `${root}/logs/editor.log`;
    await waitFor(id, `grep -q "No desktop started" ${log}`);
    expect((await run(id, "ls /tmp/godot-started")).exitCode).not.toBe(0);
  });
});

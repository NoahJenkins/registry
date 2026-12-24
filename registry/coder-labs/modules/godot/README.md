---
display_name: Godot
description: Install the Godot game engine and open its editor on the workspace's desktop
icon: ../../../../.icons/godot.svg
verified: false
tags: [ide, gamedev, godot, desktop]
---

# Godot

Develop [Godot](https://godotengine.org) games in a Coder workspace. The module installs a pinned Godot release, puts `godot` on `PATH` for terminals, CI, and AI agents, and opens the editor on the workspace's desktop, which a desktop module such as [Selkies](https://registry.coder.com/modules/selkies-project/selkies) streams to the browser.

```tf
module "selkies" {
  count               = data.coder_workspace.me.start_count
  source              = "registry.coder.com/selkies-project/selkies/coder"
  version             = "1.0.1"
  agent_id            = coder_agent.main.id
  desktop_environment = "xfce"
}

module "godot" {
  count       = data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder-labs/godot/coder"
  version     = "1.0.0"
  agent_id    = coder_agent.main.id
  desktop_app = "selkies"
  project_dir = "~/my-game"
}
```

`desktop_app` adds a **Godot** button to the dashboard. It opens the editor if it is closed, then goes to the desktop. Its value is the slug of the desktop's app: `selkies`, or `kasm-vnc` for KasmVNC. If you set `subdomain = false` on the desktop module, set it here too. The button opens a browser tab, because the editor does not fit in the small window that Coder opens apps in by default; `open_in = "slim-window"` changes that.

To start from a complete workspace, use the [Godot on Docker](https://registry.coder.com/templates/coder-labs/docker-godot) template.

![The Godot editor running a game in a Coder workspace](../../.images/godot-editor.png)

## Prerequisites

- `curl`, and one of `unzip`, `python3`, or `bsdtar`. Godot is installed in the home directory, without `sudo`.
- `python3` for the Godot and Playtest apps, and a [wildcard access URL](https://coder.com/docs/admin/networking/wildcard-access-url) for the Playtest app.
- For the editor, a desktop in the image, as [`codercom/example-desktop`](https://hub.docker.com/r/codercom/example-desktop) has, and a module that streams it, such as Selkies or [KasmVNC](https://registry.coder.com/modules/coder/kasmvnc). Selkies needs the Coder deployment to use HTTPS; see [TLS and reverse proxies](https://coder.com/docs/admin/setup#tls--reverse-proxy).
- 4 GB of memory for the workspace. For a small project, the editor takes about 1 GB, and exporting the game while it is open takes almost as much again.
- OpenGL 3.3 or Vulkan drivers, as in Godot's [system requirements](https://docs.godotengine.org/en/stable/about/system_requirements.html). The Selkies and KasmVNC packages bring Mesa's software drivers with them, although KasmVNC's are for OpenGL only: without `mesa-vulkan-drivers`, Godot shows projects that use the Forward+ or Mobile renderer in the Compatibility renderer. If the editor does not start, install `libgl1`, `libegl1`, and `mesa-vulkan-drivers` (Debian and Ubuntu) in the image.

Selkies also streams sound, and passes gamepads on to the game. KasmVNC has no sound.

The module takes no credentials. The desktop module's app decides who can open the editor, through Coder's own login, and only the workspace's owner can use the Godot button.

> [!TIP]
> Install system packages in the image rather than in `pre_install_script`. Startup scripts run in parallel, and an `apt-get update` in one can break a package install in another, such as the desktop module's.

## Opening a Project

The editor opens `project_dir` as soon as the desktop is up and the directory has a `project.godot`, so a repository that is still being cloned when the workspace starts is fine. Without `project_dir`, or when no project appears within `open_timeout` seconds (five minutes by default), Godot's Project Manager opens instead. Raise `open_timeout` for repositories that take longer to clone. Godot is also in the desktop's application menu.

```tf
module "git-clone" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder/git-clone/coder"
  version  = "2.0.6"
  agent_id = coder_agent.main.id
  url      = "https://github.com/example/my-game"
}

module "godot" {
  count       = data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder-labs/godot/coder"
  version     = "1.0.0"
  agent_id    = coder_agent.main.id
  project_dir = module.git-clone[0].repo_dir
}
```

## Workspaces Without a GPU

Godot falls back to rendering on the CPU. That is enough for 2D games, and for editing small 3D scenes. Playing 3D games needs a GPU: on a 12-core laptop, Godot's simplest 3D demo runs at about 15 frames per second without one, and a small platformer at 6.

The Compatibility renderer is the lightest, and `editor_args` selects it for the editor without changing the project. Games started from the editor still use the renderer in the project's settings:

```tf
module "godot" {
  count       = data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder-labs/godot/coder"
  version     = "1.0.0"
  agent_id    = coder_agent.main.id
  editor_args = ["--rendering-method", "gl_compatibility"]
}
```

## Playtest Links

With `playtest = true`, the dashboard gets two more apps. **Publish Playtest** exports the game for the web, and offers to add a Web export preset to the project if it has none. **Playtest** serves the newest build, which other people can play when `playtest_share` lets them in: `owner` (the default), `authenticated` for everyone with a Coder account, or `public`.

```tf
module "godot" {
  count          = data.coder_workspace.me.start_count
  source         = "registry.coder.com/coder-labs/godot/coder"
  version        = "1.0.0"
  agent_id       = coder_agent.main.id
  desktop_app    = "selkies"
  project_dir    = "~/my-game"
  playtest       = true
  playtest_share = "authenticated"
}
```

The first build has to wait until the export templates are downloaded, a few minutes after the first start. In a terminal, `godot-playtest` does the same and prints the link. Builds are served from the workspace, so they can be played only while it runs. Godot cannot export C# projects for the web.

## VS Code, Cursor, and Other Editors

`editor = "headless"` runs Godot without a window or a desktop, to give other editors its GDScript completion, errors, and debugger. In VS Code and Cursor, install the [godot-tools](https://github.com/godotengine/godot-vscode-plugin) extension, which connects to it without further settings:

```tf
module "code-server" {
  count      = data.coder_workspace.me.start_count
  source     = "registry.coder.com/coder/code-server/coder"
  version    = "1.6.0"
  agent_id   = coder_agent.main.id
  folder     = "/home/coder/my-game"
  extensions = ["geequlim.godot-tools"]
}

module "godot" {
  count       = data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder-labs/godot/coder"
  version     = "1.0.0"
  agent_id    = coder_agent.main.id
  editor      = "headless"
  project_dir = "~/my-game"
}
```

The extension starts once the user trusts the folder. Godot listens on ports 6005 (language server) and 6006 (debugger) of the workspace's loopback interface, and takes about 600 MB of memory for a small project. The editor on the desktop serves the same ports while a project is open.

## Command Line Builds and AI Agents

With `editor = "none"`, the workspace needs no desktop. `export_platforms` installs the [export templates](https://docs.godotengine.org/en/stable/tutorials/export/exporting_projects.html#export-templates) that `godot` needs to build the game: `web`, `linux`, `windows`, `macos`, `android`, `ios`, or `visionos`. They come in one download of more than 1 GB, of which only the chosen platforms are kept. It runs in the background after the first start, so exporting works a few minutes later than the editor does.

```tf
module "godot" {
  count            = data.coder_workspace.me.start_count
  source           = "registry.coder.com/coder-labs/godot/coder"
  version          = "1.0.0"
  agent_id         = coder_agent.main.id
  editor           = "none"
  export_platforms = ["linux", "windows"]
}
```

```bash
godot-check ~/my-game
mkdir -p ~/build
godot --headless --path ~/my-game --export-release "Linux" ~/build/my-game.x86_64
```

`godot-check` imports the project and fails if a script does not compile. Godot does not create the output directory, and would import a build inside the project as assets. The preset name is one from the project's `export_presets.cfg`.
Exporting for Android also needs OpenJDK 17 and the Android SDK packages that Godot's [Android guide](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_android.html) lists, in exactly those versions. Install them in the image, and tell Godot where they are:

```tf
module "godot" {
  count            = data.coder_workspace.me.start_count
  source           = "registry.coder.com/coder-labs/godot/coder"
  version          = "1.0.0"
  agent_id         = coder_agent.main.id
  editor           = "none"
  export_platforms = ["android"]
  editor_settings = {
    "export/android/java_sdk_path"    = "/usr/lib/jvm/java-17-openjdk-amd64"
    "export/android/android_sdk_path" = "/opt/android-sdk"
  }
}
```

The module installs a `godot` skill that teaches AI agents these commands, and how to take screenshots of the game. It goes to `~/.coder/skills`, `~/.claude/skills`, and `~/.agents/skills`, where Coder Agents, Claude Code, and Codex look for skills. `agent_skill = false` leaves it out.

## Editor Settings

`editor_settings` takes any of Godot's [editor settings](https://docs.godotengine.org/en/stable/classes/class_editorsettings.html) that are a string, a number, or a boolean. Each value is applied once, and again when it changes in the template, so users can change it in the editor and keep their choice.

```tf
module "godot" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder-labs/godot/coder"
  version  = "1.0.0"
  agent_id = coder_agent.main.id
  editor_settings = {
    "interface/theme/color_preset"          = "Light"
    "interface/editor/fonts/code_font_size" = 16
  }
}
```

## C# Projects

`dotnet = true` installs the .NET build of Godot. The image needs the [.NET SDK](https://learn.microsoft.com/dotnet/core/install/linux).

```tf
module "godot" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder-labs/godot/coder"
  version  = "1.0.0"
  agent_id = coder_agent.main.id
  dotnet   = true
}
```

## Godot Versions

Opening a project in a newer Godot can upgrade its files, so the version is pinned and only changes when the template does. Pre-releases are published in a separate repository:

```tf
module "godot" {
  count         = data.coder_workspace.me.start_count
  source        = "registry.coder.com/coder-labs/godot/coder"
  version       = "1.0.0"
  agent_id      = coder_agent.main.id
  godot_version = "4.8-rc3"
  release_url   = "https://github.com/godotengine/godot-builds/releases/download"
}
```

## Restricted Networks

`release_url` points the downloads at an internal mirror, which needs the same files at the same paths as GitHub:

```tf
module "godot" {
  count       = data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder-labs/godot/coder"
  version     = "1.0.0"
  agent_id    = coder_agent.main.id
  release_url = "https://artifacts.example.com/godot"
}
```

With `install_godot = false`, the module downloads nothing and uses the `godot` or `godot4` in the image:

```tf
module "godot" {
  count         = data.coder_workspace.me.start_count
  source        = "registry.coder.com/coder-labs/godot/coder"
  version       = "1.0.0"
  agent_id      = coder_agent.main.id
  install_godot = false
}
```

At install, the module contacts only `release_url`, and only when a version is not installed yet. By default that is `github.com`, which redirects to `release-assets.githubusercontent.com`:

- `<release_url>/<version>/SHA512-SUMS.txt`, which every download is checked against.
- `<release_url>/<version>/Godot_v<version>_linux.<arch>.zip`, or `Godot_v<version>_mono_linux_<arch>.zip` for .NET.
- `<release_url>/<version>/Godot_v<version>_export_templates.tpz`, or its `_mono_` counterpart, when `export_platforms` or `playtest` needs them.

At runtime, the module contacts nothing, and Godot starts in offline mode. The dashboard loads Godot's icon from `cdn.simpleicons.org` in the user's browser; set `icon` to use another. A user who switches the editor to online mode lets it reach `godotengine.org` for update checks and `store.godotengine.org` for the Asset Store. C# builds restore packages from `api.nuget.org`, unless the image configures another NuGet source.

## Troubleshooting

The logs are in `~/.coder-modules/coder-labs/godot/logs/`:

- `install.log` for the download, and `start.log`.
- `editor.log` for the editor's own output, including why it did not open.
- `export-templates.log` for the download of the export templates, if a game does not export.
- `server.log` for the Godot and Playtest apps. They use ports 6015 and 6016, which `launcher_port` and `playtest_port` change.
- `playtest.log` for the last export that Publish Playtest ran.

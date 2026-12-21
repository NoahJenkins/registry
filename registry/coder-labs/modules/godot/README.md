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
  project_dir = "/home/coder/my-game"
}
```

![The Godot editor running a game in a Coder workspace](../../.images/godot-editor.png)

## Prerequisites

- `curl`, and one of `unzip`, `python3`, or `bsdtar`. Godot is installed in the home directory, without `sudo`.
- For the editor, a desktop in the image, as [`codercom/example-desktop`](https://hub.docker.com/r/codercom/example-desktop) has, and a module that streams it, such as Selkies or [KasmVNC](https://registry.coder.com/modules/coder/kasmvnc). Selkies needs the Coder deployment to use HTTPS.
- OpenGL 3.3 or Vulkan drivers. The Selkies and KasmVNC packages bring Mesa's software drivers with them. If the editor does not start, install `libgl1`, `libegl1`, and `mesa-vulkan-drivers` (Debian and Ubuntu) in the image.

> [!TIP]
> Install system packages in the image rather than in `pre_install_script`. Startup scripts run in parallel, and an `apt-get update` in one can break a package install in another, such as the desktop module's.

## Opening a Project

The editor opens `project_dir` as soon as the desktop is up and the directory has a `project.godot`, so a repository that is still being cloned when the workspace starts is fine. Without `project_dir`, or when no project appears within five minutes, Godot's Project Manager opens instead. Godot is also in the desktop's application menu.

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

Godot falls back to rendering on the CPU. That is enough for 2D and simple 3D scenes. The Compatibility renderer is the lightest, and `editor_args` selects it for the editor without changing the project:

```tf
module "godot" {
  count       = data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder-labs/godot/coder"
  version     = "1.0.0"
  agent_id    = coder_agent.main.id
  editor_args = ["--rendering-method", "gl_compatibility"]
}
```

## Headless Builds and AI Agents

With `open_editor = false`, the workspace needs no desktop. Export templates let `godot` build the game from the command line; they are a download of more than 1 GB, and take about 2 GB in the home directory.

```tf
module "godot" {
  count                    = data.coder_workspace.me.start_count
  source                   = "registry.coder.com/coder-labs/godot/coder"
  version                  = "1.0.0"
  agent_id                 = coder_agent.main.id
  open_editor              = false
  install_export_templates = true
}
```

```bash
godot --headless --path ~/my-game --import
godot --headless --path ~/my-game --export-release "Web" build/index.html
```

The preset name is one from the project's `export_presets.cfg`. Exporting for Android also needs a JDK and the Android SDK; see [Exporting for Android](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_android.html).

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

Otherwise it contacts only `release_url`, which is `github.com` by default and redirects to `release-assets.githubusercontent.com`, and only when a version is not installed yet:

- `<release_url>/<version>/SHA512-SUMS.txt`, which every download is checked against.
- `<release_url>/<version>/Godot_v<version>_linux.<arch>.zip`, or `Godot_v<version>_mono_linux_<arch>.zip` for .NET.
- `<release_url>/<version>/Godot_v<version>_export_templates.tpz`, or its `_mono_` counterpart, with `install_export_templates = true`.

A mirror needs the same files at the same paths. The editor itself goes online only for its Asset Store and update checks, and C# builds restore packages from NuGet.

## Troubleshooting

The logs are in `~/.coder-modules/coder-labs/godot/logs/`: `install.log` for the download, `start.log`, and `editor.log` for the editor's own output, including why it did not open.

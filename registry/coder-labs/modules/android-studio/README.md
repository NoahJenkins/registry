---
display_name: Android Studio
description: Install Android Studio, the Android SDK, and an emulator that runs in the workspace and streams to the browser.
icon: ../../../../.icons/android-studio.svg
verified: false
tags: [android, mobile, ide, emulator, kotlin]
---

# Android Studio

Develop Android apps in a Coder workspace, with the emulator running in the workspace itself rather than in a cloud service.
The module installs the [Android CLI](https://developer.android.com/tools/agents/android-cli), the Android SDK, an Android Virtual Device (AVD), and [Android Studio](https://developer.android.com/studio).
Its **Android Emulator** button boots the AVD headless and shows it in the browser, where you can click, swipe, and type on it.
Its **Android Studio** button opens the IDE on the workspace's desktop, which a desktop module such as [Selkies](https://registry.coder.com/modules/selkies-project/selkies) streams to the browser.

![The Android Emulator app showing an AVD that runs in the workspace](../../.images/android-emulator.png)

```tf
module "android-studio" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder-labs/android-studio/coder"
  version  = "0.1.0"
  agent_id = coder_agent.main.id
}
```

Prerequisites:

- `/dev/kvm` in the workspace, readable and writable by the workspace user. The emulator does not run without hardware virtualization.
  See [Giving the workspace KVM](#giving-the-workspace-kvm).
- Node.js 18 or later for the Android Emulator and Android Studio apps.
- `curl` and `tar`. Everything installs into the home directory, without `sudo`.
- About 6 GB of disk for the SDK and the system image, and 1.5 GB more for Android Studio.
  A persistent home directory keeps them across restarts. The module skips anything that is already installed.
- For the IDE: a desktop in the image, such as [`codercom/example-desktop`](https://hub.docker.com/r/codercom/example-desktop) has, and a desktop module.

## Android Studio on the Desktop

Android Studio is a desktop application, and it does not support JetBrains Gateway or Toolbox remote development.
The module runs it on the workspace's desktop.
Set `desktop_app` to the slug of the desktop module's app, and the dashboard gets an **Android Studio** button that opens the IDE, then goes to the desktop.

```tf
module "selkies" {
  count               = data.coder_workspace.me.start_count
  source              = "registry.coder.com/selkies-project/selkies/coder"
  version             = "1.0.1"
  agent_id            = coder_agent.main.id
  desktop_environment = "xfce"
}

module "android-studio" {
  count         = data.coder_workspace.me.start_count
  source        = "registry.coder.com/coder-labs/android-studio/coder"
  version       = "0.1.0"
  agent_id      = coder_agent.main.id
  desktop_app   = "selkies"
  project_dir   = "/home/coder/my-app"
  open_on_start = true
}
```

Use `kasm-vnc` for the [KasmVNC module](https://registry.coder.com/modules/coder/kasmvnc).
If you set `subdomain = false` on the desktop module, set it here too.

Android Studio uses the module's SDK, and its first-run wizard, which would download a second SDK, is turned off.
The Device Manager lists the module's AVD. When you run an app from Android Studio, it installs on the same emulator that the **Android Emulator** button shows.

## The Android Emulator

The **Android Emulator** button opens a page that boots the AVD and shows its screen.
The emulator runs headless in the workspace, and the page talks to it through the emulator's local [gRPC API](https://android.googlesource.com/platform/external/qemu/+/refs/heads/emu-master-dev/android/android-grpc/docs/), the same API that Android Studio's embedded emulator uses.
No device or screen data leaves the workspace except through the Coder app.

- Click and drag on the screen to tap and swipe. Click it, then type, to send keys; pasting sends text.
- The buttons next to the screen are Back, Home, Recent apps, volume, and power.
- **Stop** shuts the emulator down and saves a quick-boot snapshot. The first boot takes about a minute; later boots resume from the snapshot in about 15 seconds.
- If Android Studio, `adb`, or an AI agent already started the AVD, the page shows that emulator instead of starting another.

The page polls the launcher for the newest frame, so a slow connection drops frames instead of falling behind.
Frames are PNG images at up to 1280 pixels, which suits app development more than games or video.

The AVD defaults to a 1080 by 2400 phone with the API 35 Google APIs image:

```tf
module "android-studio" {
  count              = data.coder_workspace.me.start_count
  source             = "registry.coder.com/coder-labs/android-studio/coder"
  version            = "0.1.0"
  agent_id           = coder_agent.main.id
  emulator_api_level = 36
  emulator_image     = "google_apis_playstore"
  emulator_device    = "medium_tablet"
  start_emulator     = true
}
```

`start_emulator` boots the AVD when the workspace starts, so it is ready for Gradle's `connectedAndroidTest` and AI agents.
The emulator renders on the CPU with SwiftShader. Set `emulator_gpu = "host"` on workspaces with a GPU and working drivers.
On arm64 workspaces the module installs the `arm64-v8a` image.

### Giving the workspace KVM

On a Docker template, pass the host's `/dev/kvm` to the container and let the workspace user open it:

```tf
resource "docker_container" "workspace" {
  # ...
  devices {
    host_path = "/dev/kvm"
  }
  group_add = ["kvm"]
  # Lets the stop script shut the emulator down cleanly and save its snapshot.
  destroy_grace_seconds = 60
}
```

If the `kvm` group's ID on the host differs from the image's, use the numeric ID from `stat -c %g /dev/kvm` on the host.
On Kubernetes, use a device plugin that exposes `/dev/kvm`, or a privileged pod on nodes that have it.
Nested virtualization must be enabled when the nodes are themselves VMs.

## SDK Only

Without the emulator or the IDE, the module installs the Android CLI and the SDK, for CI-style builds and AI agents.
An explicit `sdk_dir` is also exported as `ANDROID_HOME` for Gradle:

```tf
module "android-studio" {
  count                  = data.coder_workspace.me.start_count
  source                 = "registry.coder.com/coder-labs/android-studio/coder"
  version                = "0.1.0"
  agent_id               = coder_agent.main.id
  emulator               = false
  install_android_studio = false
  sdk_dir                = "/home/coder/Android/Sdk"
  sdk_packages           = ["platforms/android-36", "build-tools/36.0.0"]
}
```

## AI Agents

`android`, `adb`, and `emulator` are on `PATH` for terminals and agents.
The module runs `android init`, which installs the Android CLI's `android-cli` skill for Claude Code and agents that read `~/.agents/skills`, and copies it to `~/.coder/skills` for Coder Agents.
Set `agent_skill = false` to skip it.

## Troubleshooting

Logs are in `~/.coder-modules/coder-labs/android-studio/logs`:

- `install.log`: downloads and the AVD.
- `launcher.log`: the Android Studio and Android Emulator apps.
- `emulator.log`: the last emulator the launcher started.
- `studio.log` and `studio-ide.log`: opening Android Studio, and its output.

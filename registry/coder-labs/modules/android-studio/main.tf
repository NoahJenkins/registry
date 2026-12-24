terraform {
  required_version = ">= 1.0"

  required_providers {
    coder = {
      source  = "coder/coder"
      version = ">= 2.12"
    }
  }
}

variable "agent_id" {
  type        = string
  description = "The ID of a Coder agent."
}

variable "icon" {
  type        = string
  description = "Icon for the Android Studio app and the module's scripts."
  default     = "/icon/android-studio.svg"
}

variable "install_android_studio" {
  type        = bool
  description = "Whether to download and unpack Android Studio. Set to false when the image already has it in `android_studio_dir`, or when you only want the SDK and the emulator."
  default     = true
}

variable "android_studio_url" {
  type        = string
  description = "URL of the Android Studio Linux .tar.gz to install. Pin a release from https://developer.android.com/studio/archive, or point it at an internal mirror."
  default     = "https://edgedl.me.gvt1.com/android/studio/ide-zips/2026.2.3.6/android-studio-rabbit3-linux.tar.gz"
}

variable "android_studio_dir" {
  type        = string
  description = "Directory that holds Android Studio, with `bin/studio` inside it. Defaults to `~/.coder-modules/coder-labs/android-studio/android-studio`."
  default     = ""
}

variable "android_cli_url" {
  type        = string
  description = "URL of the Android CLI (`android`) binary for the workspace's architecture. `{arch}` is replaced with `linux_x86_64` or `linux_arm64`. The module installs the SDK and creates the AVD with it."
  default     = "https://dl.google.com/android/cli/latest/{arch}/android"
}

variable "sdk_dir" {
  type        = string
  description = "Absolute path of the Android SDK. When set, the module also exports it as ANDROID_HOME. Defaults to `~/Android/Sdk`, where Android Studio looks first."
  default     = ""

  validation {
    condition     = var.sdk_dir == "" || startswith(var.sdk_dir, "/")
    error_message = "sdk_dir must be an absolute path."
  }
}

variable "sdk_packages" {
  type        = list(string)
  description = "Extra SDK packages to install with `android sdk install`, for example 'platforms/android-36' or 'build-tools/36.0.0'. platform-tools, and the emulator and its system image when `emulator` is true, are always installed. Gradle downloads the platforms a project needs on its first build."
  default     = []
}

variable "emulator" {
  type        = bool
  description = "Whether to install the Android Emulator, create an AVD, and add an Android Emulator button that shows the device in the browser. The workspace needs /dev/kvm."
  default     = true
}

variable "emulator_api_level" {
  type        = number
  description = "Android API level of the AVD's system image."
  default     = 35
}

variable "emulator_image" {
  type        = string
  description = "System image variant of the AVD: 'google_apis', 'google_apis_playstore', 'default' (AOSP), or another variant from `android sdk list --all`. The ABI follows the workspace's architecture."
  default     = "google_apis"

  validation {
    condition     = can(regex("^[a-z0-9_]+$", var.emulator_image))
    error_message = "emulator_image must be a system image variant such as 'google_apis'."
  }
}

variable "emulator_device" {
  type        = string
  description = "Screen of the AVD: 'small_phone' (720x1280), 'medium_phone' (1080x2400) or 'medium_tablet' (2560x1600)."
  default     = "medium_phone"

  validation {
    condition     = contains(["small_phone", "medium_phone", "medium_tablet"], var.emulator_device)
    error_message = "emulator_device must be one of 'small_phone', 'medium_phone' or 'medium_tablet'."
  }
}

variable "avd_name" {
  type        = string
  description = "Name of the AVD the module creates and the Android Emulator button boots. Android Studio lists it in the Device Manager."
  default     = "coder"

  validation {
    condition     = can(regex("^[A-Za-z0-9._-]+$", var.avd_name))
    error_message = "avd_name may contain only letters, digits, '.', '_' and '-'."
  }
}

variable "emulator_gpu" {
  type        = string
  description = "Emulator GPU mode. 'swiftshader_indirect' renders on the CPU and works everywhere. 'host' uses the workspace's GPU, which needs working OpenGL or Vulkan drivers."
  default     = "swiftshader_indirect"

  validation {
    condition     = contains(["swiftshader_indirect", "host", "guest", "auto"], var.emulator_gpu)
    error_message = "emulator_gpu must be one of 'swiftshader_indirect', 'host', 'guest' or 'auto'."
  }
}

variable "emulator_args" {
  type        = list(string)
  description = "Extra arguments for the emulator when the Android Emulator button boots it, for example ['-memory', '4096']."
  default     = []
}

variable "start_emulator" {
  type        = bool
  description = "Whether to boot the AVD in the background when the workspace starts, so it is ready for Android Studio, Gradle and AI agents."
  default     = false
}

variable "launcher_port" {
  type        = number
  description = "Port of the local launcher that serves the Android Studio and Android Emulator apps."
  default     = 19090

  validation {
    condition     = var.launcher_port >= 1 && var.launcher_port <= 65535
    error_message = "launcher_port must be between 1 and 65535."
  }
}

variable "desktop_app" {
  type        = string
  description = "Slug of the desktop app that streams the workspace's desktop, such as 'selkies' or 'kasm-vnc'. When set, an Android Studio button opens the IDE on the desktop and then goes there. Leave empty to skip the button."
  default     = ""
}

variable "project_dir" {
  type        = string
  description = "Android project that Android Studio opens. When unset, or when the directory does not exist, Android Studio shows its Welcome screen."
  default     = ""
}

variable "open_on_start" {
  type        = bool
  description = "Whether to open Android Studio on the desktop when the workspace starts. Requires desktop_app."
  default     = false
}

variable "agent_skill" {
  type        = bool
  description = "Whether to run `android init`, which installs the Android CLI's agent skill for the AI agents it detects in the workspace."
  default     = true
}

variable "subdomain" {
  type        = bool
  description = "Whether the apps use a subdomain. Set to false when the deployment has no wildcard access URL, and set the same value on the desktop module."
  default     = true
}

variable "order" {
  type        = number
  description = "The order determines the position of the module's apps in the UI presentation. The lowest order is shown first and apps with equal order are sorted by name (ascending order)."
  default     = null
}

variable "group" {
  type        = string
  description = "The name of a group that the module's apps belong to."
  default     = null
}

variable "pre_install_script" {
  type        = string
  description = "Custom script to run before the module's install script."
  default     = null
}

variable "post_install_script" {
  type        = string
  description = "Custom script to run after the module's install script."
  default     = null
}

locals {
  module_dir_name = ".coder-modules/coder-labs/android-studio"
  module_dir      = "$HOME/${local.module_dir_name}"
  has_studio_app  = var.desktop_app != ""
  has_launcher    = var.emulator || local.has_studio_app

  studio_desktop_script = templatefile("${path.module}/scripts/studio-desktop.sh.tftpl", {
    ARG_STUDIO_DIR  = base64encode(var.android_studio_dir)
    ARG_PROJECT_DIR = base64encode(var.project_dir)
    ARG_SDK_DIR     = base64encode(var.sdk_dir)
  })

  install_script = templatefile("${path.module}/scripts/install.sh.tftpl", {
    ARG_INSTALL_STUDIO = tostring(var.install_android_studio)
    ARG_STUDIO_URL     = base64encode(var.android_studio_url)
    ARG_STUDIO_DIR     = base64encode(var.android_studio_dir)
    ARG_CLI_URL        = base64encode(var.android_cli_url)
    ARG_SDK_DIR        = base64encode(var.sdk_dir)
    ARG_SDK_PACKAGES   = join(" ", [for p in var.sdk_packages : base64encode(p)])
    ARG_EMULATOR       = tostring(var.emulator)
    ARG_API_LEVEL      = tostring(var.emulator_api_level)
    ARG_IMAGE          = var.emulator_image
    ARG_DEVICE         = var.emulator_device
    ARG_AVD_NAME       = var.avd_name
    ARG_AGENT_SKILL    = tostring(var.agent_skill)
    ARG_LAUNCHER       = local.has_launcher ? filebase64("${path.module}/scripts/emulator-launcher.js") : ""
    ARG_STUDIO_DESKTOP = base64encode(local.studio_desktop_script)
  })

  start_script = templatefile("${path.module}/scripts/start.sh.tftpl", {
    ARG_SDK_DIR        = base64encode(var.sdk_dir)
    ARG_LAUNCHER_PORT  = tostring(var.launcher_port)
    ARG_EMULATOR       = tostring(var.emulator)
    ARG_START_EMULATOR = tostring(var.start_emulator)
    ARG_AVD_NAME       = var.avd_name
    ARG_GPU            = var.emulator_gpu
    ARG_EMULATOR_ARGS  = join(" ", [for a in var.emulator_args : base64encode(a)])
    ARG_DESKTOP_APP    = var.desktop_app
    ARG_OPEN_ON_START  = tostring(var.open_on_start && local.has_studio_app)
  })
}

# Gradle and the Android CLI read ANDROID_HOME. Without sdk_dir the SDK is in
# ~/Android/Sdk, which Android Studio finds on its own, and coder_env cannot
# expand $HOME.
resource "coder_env" "android_home" {
  count    = var.sdk_dir != "" ? 1 : 0
  agent_id = var.agent_id
  name     = "ANDROID_HOME"
  value    = var.sdk_dir
}

module "coder_utils" {
  source  = "registry.coder.com/coder/coder-utils/coder"
  version = "0.0.3"

  agent_id            = var.agent_id
  module_directory    = local.module_dir
  display_name_prefix = "Android Studio"
  icon                = var.icon
  pre_install_script  = var.pre_install_script
  install_script      = local.install_script
  post_install_script = var.post_install_script
  start_script        = local.has_launcher || var.open_on_start ? local.start_script : null
}

# Opens Android Studio on the desktop, then sends the browser to the desktop
# app. The slug is part of the URL that the launcher page rewrites.
resource "coder_app" "android_studio" {
  count        = local.has_studio_app ? 1 : 0
  agent_id     = var.agent_id
  slug         = "android-studio"
  display_name = "Android Studio"
  icon         = var.icon
  url          = "http://localhost:${var.launcher_port}/studio"
  subdomain    = var.subdomain
  share        = "owner"
  order        = var.order
  group        = var.group

  healthcheck {
    url       = "http://localhost:${var.launcher_port}/healthz"
    interval  = 5
    threshold = 120
  }
}

# Shows the workspace's emulator in the browser. The page controls the
# device, so only the workspace owner can open it.
resource "coder_app" "emulator" {
  count        = var.emulator ? 1 : 0
  agent_id     = var.agent_id
  slug         = "android-emulator"
  display_name = "Android Emulator"
  icon         = "https://cdn.simpleicons.org/android/3DDC84"
  url          = "http://localhost:${var.launcher_port}/"
  subdomain    = var.subdomain
  share        = "owner"
  order        = var.order
  group        = var.group

  healthcheck {
    url       = "http://localhost:${var.launcher_port}/healthz"
    interval  = 5
    threshold = 120
  }
}

# The emulator saves a quick-boot snapshot when it exits cleanly, so stop it
# with the workspace. Stop scripts only run when the template gives the
# workspace a grace period to shut down.
resource "coder_script" "stop_emulator" {
  count = var.emulator ? 1 : 0

  agent_id           = var.agent_id
  display_name       = "Android Studio: Stop Emulator"
  icon               = var.icon
  run_on_stop        = true
  start_blocks_login = false
  timeout            = 60
  script             = <<-EOT
    #!/usr/bin/env bash
    curl -fsS -X POST -H 'content-type: application/json' -d '{}' \
      "http://127.0.0.1:${var.launcher_port}/api/stop" > /dev/null 2>&1 || true
  EOT
}

output "scripts" {
  description = "Ordered list of coder exp sync names for the coder_script resources this module creates, in run order (pre_install, install, post_install, start). Scripts that were not configured are absent from the list."
  value       = module.coder_utils.scripts
}

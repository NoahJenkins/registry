terraform {
  required_version = ">= 1.0"

  required_providers {
    coder = {
      source  = "coder/coder"
      version = ">= 2.13"
    }
  }
}

variable "agent_id" {
  description = "The ID of a Coder agent."
  type        = string
}

variable "icon" {
  description = "The icon of the module's scripts and of the Godot app."
  type        = string
  default     = "https://cdn.simpleicons.org/godotengine/478CBF"
}

variable "install_godot" {
  description = "Whether to download Godot. Set to false to use the `godot` or `godot4` already on PATH in the image."
  type        = bool
  default     = true
}

variable "godot_version" {
  description = "The Godot release to install, as its release tag, for example '4.8-stable'. Pinned so that a workspace restart never upgrades a project."
  type        = string
  default     = "4.8-stable"

  validation {
    condition     = can(regex("^4\\.[0-9]+(\\.[0-9]+)?-[a-z]+[0-9]*$", var.godot_version))
    error_message = "godot_version must be a Godot 4 release tag such as '4.8-stable' or '4.9-beta1'."
  }
}

variable "dotnet" {
  description = "Whether to install the .NET build of Godot, for C# projects. The image needs the .NET SDK."
  type        = bool
  default     = false
}

variable "export_platforms" {
  description = "Platforms to install Godot's export templates for, which exporting a project requires: web, linux, windows, macos, android, ios, or visionos. Godot publishes them as one download of more than 1 GB, of which only these platforms are kept. The editor opens without waiting for it."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for p in var.export_platforms : contains(["web", "linux", "windows", "macos", "android", "ios", "visionos"], p)])
    error_message = "export_platforms can contain web, linux, windows, macos, android, ios, and visionos."
  }
}

variable "release_url" {
  description = "Where Godot is downloaded from, laid out like GitHub releases (<release_url>/<version>/<file>). Point it at an internal mirror, or at https://github.com/godotengine/godot-builds/releases/download for pre-releases."
  type        = string
  default     = "https://github.com/godotengine/godot/releases/download"

  validation {
    condition     = can(regex("^https?://[^\\s'\"]+[^/\\s'\"]$", var.release_url))
    error_message = "release_url must be an http(s) URL without quotes or a trailing slash."
  }
}

variable "editor" {
  description = "How to run the Godot editor when the workspace starts. 'desktop' opens it on the workspace's desktop. 'headless' runs it without a window, to serve GDScript completion and debugging to other editors. 'none' does not run it."
  type        = string
  default     = "desktop"

  validation {
    condition     = contains(["desktop", "headless", "none"], var.editor)
    error_message = "editor must be one of 'desktop', 'headless', or 'none'."
  }
}

variable "desktop_app" {
  description = "The slug of the coder_app that shows the workspace's desktop: 'selkies' for the Selkies module, 'kasm-vnc' for KasmVNC. When set, a Godot button on the dashboard opens the editor, if it is closed, and goes to that app. Requires python3."
  type        = string
  default     = null

  validation {
    condition     = var.desktop_app == null || can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?$", var.desktop_app))
    error_message = "desktop_app must be an app slug such as 'selkies'."
  }
}

variable "project_dir" {
  description = "Path of the Godot project (the directory with project.godot) to open in the editor, starting with / or ~/. When unset, the editor opens Godot's Project Manager."
  type        = string
  default     = null

  validation {
    condition     = var.project_dir == null || can(regex("^($|/|~/)", var.project_dir))
    error_message = "project_dir must start with / or ~/."
  }
}

variable "open_timeout" {
  description = "How many seconds to wait for the desktop and the project after the workspace starts. Raise it for repositories that take longer to clone."
  type        = number
  default     = 300

  validation {
    condition     = var.open_timeout >= 1 && floor(var.open_timeout) == var.open_timeout
    error_message = "open_timeout must be a whole number of seconds, at least 1."
  }
}

variable "editor_args" {
  description = "Extra command line arguments for the editor, for example [\"--rendering-method\", \"gl_compatibility\"]."
  type        = list(string)
  default     = []
}

variable "editor_settings" {
  description = "Godot editor settings, as a map of setting names to strings, numbers, or booleans, for example { \"interface/theme/color_preset\" = \"Light\" }. Each value is applied once, and again when it changes here, so users can change it in the editor."
  type        = any
  default     = {}

  validation {
    condition = can(keys(var.editor_settings)) && alltrue([
      for name, value in var.editor_settings : can(regex("^[A-Za-z0-9_./-]+$", name)) && can(tostring(value)) && value != null
    ])
    error_message = "editor_settings must map setting names to strings, numbers, or booleans."
  }
}

variable "playtest" {
  description = "Whether to add a Playtest app that serves the game in the browser, and a button that publishes a new build to it. Installs the web export templates. Requires python3 and a wildcard access URL."
  type        = bool
  default     = false
}

variable "playtest_share" {
  description = "Who can play the build in the Playtest app: 'owner', 'authenticated', or 'public'."
  type        = string
  default     = "owner"

  validation {
    condition     = contains(["owner", "authenticated", "public"], var.playtest_share)
    error_message = "playtest_share must be one of 'owner', 'authenticated', or 'public'."
  }
}

variable "agent_skill" {
  description = "Whether to install a skill that teaches AI agents in the workspace (Coder Agents, Claude Code, Codex, and others) to check, run, and export Godot projects."
  type        = bool
  default     = true
}

variable "launcher_port" {
  description = "The loopback port behind the Godot button."
  type        = number
  default     = 6015

  validation {
    condition     = var.launcher_port >= 1 && var.launcher_port <= 65535 && floor(var.launcher_port) == var.launcher_port
    error_message = "launcher_port must be a whole number between 1 and 65535."
  }
}

variable "playtest_port" {
  description = "The loopback port behind the Playtest app."
  type        = number
  default     = 6016

  validation {
    condition     = var.playtest_port >= 1 && var.playtest_port <= 65535 && floor(var.playtest_port) == var.playtest_port
    error_message = "playtest_port must be a whole number between 1 and 65535."
  }
}

variable "subdomain" {
  description = "Whether the Godot button uses a subdomain. Set it to the same value as the desktop module's."
  type        = bool
  default     = true
}

variable "open_in" {
  description = "Where the Godot and Playtest apps open: 'tab', or 'slim-window' for a small window without navigation controls. The editor needs at least 1024 pixels of width, which is more than that window has at first."
  type        = string
  default     = "tab"

  validation {
    condition     = contains(["tab", "slim-window"], var.open_in)
    error_message = "open_in must be 'tab' or 'slim-window'."
  }
}

variable "order" {
  description = "The order determines the position of the module's apps in the UI presentation. The lowest order is shown first and apps with equal order are sorted by name (ascending order)."
  type        = number
  default     = null
}

variable "group" {
  description = "The name of a group that the module's apps belong to."
  type        = string
  default     = null
}

variable "pre_install_script" {
  description = "Custom script to run before Godot is installed, for example to install graphics libraries."
  type        = string
  default     = null
}

variable "post_install_script" {
  description = "Custom script to run after Godot is installed, and before the editor opens and the export templates are downloaded."
  type        = string
  default     = null
}

locals {
  module_directory = "$HOME/.coder-modules/coder-labs/godot"
  playtest_slug    = "playtest"
  project_dir      = base64encode(var.project_dir != null ? trimsuffix(var.project_dir, "/") : "")
  has_launcher     = var.desktop_app != null && var.editor == "desktop"
  export_platforms = distinct(concat(var.export_platforms, var.playtest ? ["web"] : []))

  desktop_script = templatefile("${path.module}/scripts/godot-desktop.sh.tftpl", {
    ARG_EDITOR      = var.editor
    ARG_PROJECT_DIR = local.project_dir
    ARG_EDITOR_ARGS = join(" ", [for arg in var.editor_args : base64encode(arg)])
  })

  check_script = templatefile("${path.module}/scripts/godot-check.sh.tftpl", {
    ARG_PROJECT_DIR = local.project_dir
  })

  playtest_script = templatefile("${path.module}/scripts/godot-playtest.sh.tftpl", {
    ARG_PROJECT_DIR   = local.project_dir
    ARG_PLAYTEST_SLUG = local.playtest_slug
  })

  install_script = templatefile("${path.module}/scripts/install.sh.tftpl", {
    ARG_INSTALL_GODOT    = tostring(var.install_godot)
    ARG_VERSION          = var.godot_version
    ARG_DOTNET           = tostring(var.dotnet)
    ARG_EXPORT_PLATFORMS = join(" ", local.export_platforms)
    ARG_RELEASE_URL      = var.release_url
    ARG_PLAYTEST         = tostring(var.playtest)
    ARG_AGENT_SKILL      = tostring(var.agent_skill)
    # Strings, numbers, and booleans are written the same way in JSON as in
    # Godot's resource files.
    ARG_EDITOR_SETTINGS = base64encode(join("\n", [for name, value in var.editor_settings : "${name} = ${jsonencode(value)}"]))
    ARG_DESKTOP_SCRIPT  = base64encode(local.desktop_script)
    ARG_CHECK_SCRIPT    = base64encode(local.check_script)
    ARG_CHECK_GD        = filebase64("${path.module}/scripts/check.gd")
    ARG_CHECK_SCENE     = filebase64("${path.module}/scripts/check.tscn")
    ARG_PLAYTEST_SCRIPT = base64encode(local.playtest_script)
    ARG_SERVER          = filebase64("${path.module}/scripts/server.py")
    ARG_SKILL           = filebase64("${path.module}/scripts/SKILL.md")
  })

  start_script = templatefile("${path.module}/scripts/start.sh.tftpl", {
    ARG_EDITOR           = var.editor
    ARG_OPEN_TIMEOUT     = tostring(var.open_timeout)
    ARG_EXPORT_TEMPLATES = tostring(length(local.export_platforms) > 0)
    ARG_SERVER_ARGS = join(" ", concat(
      local.has_launcher ? ["--launcher-port", tostring(var.launcher_port), "--desktop-app", var.desktop_app] : [],
      var.playtest ? ["--playtest-port", tostring(var.playtest_port)] : [],
    ))
  })
}

module "coder_utils" {
  source  = "registry.coder.com/coder/coder-utils/coder"
  version = "0.0.3"

  agent_id            = var.agent_id
  module_directory    = local.module_directory
  display_name_prefix = "Godot"
  icon                = var.icon
  pre_install_script  = var.pre_install_script
  install_script      = local.install_script
  post_install_script = var.post_install_script
  start_script        = var.editor != "none" || length(local.export_platforms) > 0 ? local.start_script : null
}

resource "coder_app" "godot" {
  count        = local.has_launcher ? 1 : 0
  agent_id     = var.agent_id
  slug         = "godot"
  display_name = "Godot"
  icon         = var.icon
  url          = "http://localhost:${var.launcher_port}"
  subdomain    = var.subdomain
  open_in      = var.open_in
  share        = "owner"
  order        = var.order
  group        = var.group

  healthcheck {
    url       = "http://localhost:${var.launcher_port}/healthz"
    interval  = 5
    threshold = 120
  }
}

# The game is arbitrary code, so it always gets an origin of its own rather
# than a path on the dashboard's.
resource "coder_app" "playtest" {
  count        = var.playtest ? 1 : 0
  agent_id     = var.agent_id
  slug         = local.playtest_slug
  display_name = "Playtest"
  icon         = "/emojis/1f3ae.png"
  url          = "http://localhost:${var.playtest_port}"
  subdomain    = true
  open_in      = var.open_in
  share        = var.playtest_share
  order        = var.order
  group        = var.group

  healthcheck {
    url       = "http://localhost:${var.playtest_port}/healthz"
    interval  = 5
    threshold = 120
  }
}

resource "coder_app" "publish_playtest" {
  count        = var.playtest ? 1 : 0
  agent_id     = var.agent_id
  slug         = "publish-playtest"
  display_name = "Publish Playtest"
  icon         = "/emojis/1f680.png"
  command      = "bash -c '\"$HOME/.coder-modules/coder-labs/godot/bin/godot-playtest\"; read -r -p \"Press Enter to close.\"'"
  share        = "owner"
  order        = var.order
  group        = var.group
}

output "scripts" {
  description = "Ordered list of coder exp sync names for the scripts this module runs (pre_install, install, post_install, start). Scripts that were not configured are absent from the list."
  value       = module.coder_utils.scripts
}

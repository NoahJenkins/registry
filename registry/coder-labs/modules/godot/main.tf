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
  description = "The icon to use for the module's scripts."
  type        = string
  default     = "/icon/godot.svg"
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

variable "install_export_templates" {
  description = "Whether to install Godot's export templates, which exporting a project requires. This is a download of more than 1 GB."
  type        = bool
  default     = false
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

variable "open_editor" {
  description = "Whether to open the Godot editor on the workspace's desktop when the workspace starts. Set to false for workspaces without a desktop."
  type        = bool
  default     = true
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

variable "pre_install_script" {
  description = "Custom script to run before Godot is installed, for example to install graphics libraries."
  type        = string
  default     = null
}

variable "post_install_script" {
  description = "Custom script to run after Godot is installed and before the editor opens."
  type        = string
  default     = null
}

locals {
  module_directory = "$HOME/.coder-modules/coder-labs/godot"

  install_script = templatefile("${path.module}/scripts/install.sh.tftpl", {
    ARG_INSTALL_GODOT            = tostring(var.install_godot)
    ARG_VERSION                  = var.godot_version
    ARG_DOTNET                   = tostring(var.dotnet)
    ARG_INSTALL_EXPORT_TEMPLATES = tostring(var.install_export_templates)
    ARG_RELEASE_URL              = var.release_url
  })

  start_script = templatefile("${path.module}/scripts/start.sh.tftpl", {
    ARG_PROJECT_DIR  = base64encode(var.project_dir != null ? trimsuffix(var.project_dir, "/") : "")
    ARG_OPEN_TIMEOUT = tostring(var.open_timeout)
    ARG_EDITOR_ARGS  = join(" ", [for arg in var.editor_args : base64encode(arg)])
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
  start_script        = var.open_editor ? local.start_script : null
}

output "scripts" {
  description = "Ordered list of coder exp sync names for the scripts this module runs (pre_install, install, post_install, start). Scripts that were not configured are absent from the list."
  value       = module.coder_utils.scripts
}

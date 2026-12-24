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

variable "workdir" {
  type        = string
  description = "Path to the Expo project in the workspace. `coder-expo start` and the Metro autostart run here, and the stop script looks for simulator sessions under it. When unset, `coder-expo` uses the directory it is run from."
  default     = null
}

variable "icon" {
  type        = string
  description = "Icon for the Expo button and the module's scripts."
  # cdn.simpleicons.org answers 403 to some clients (headless browsers, proxies), so use the same
  # simple-icons mark from jsdelivr, drawn light or dark by Coder's theme.
  default = "https://cdn.jsdelivr.net/npm/simple-icons@v13/icons/expo.svg?monochrome"
}

variable "expo_token" {
  type        = string
  description = "Expo access token, exported to the workspace as EXPO_TOKEN so `eas` and Expo Simulators work without a browser login. Usually a robot user's token. Create one at https://expo.dev/settings/access-tokens. Leave empty to have each developer use their own Coder user secret instead."
  default     = ""
  sensitive   = true
}

variable "token_source" {
  type        = string
  description = "Where EXPO_TOKEN comes from. 'template': expo_token, the same for every workspace. 'user_secret': each developer's Coder user secret with the EXPO_TOKEN environment target. 'auto': 'template' when expo_token is set, otherwise 'user_secret'. A developer's user secret always wins over the template token."
  default     = "auto"

  validation {
    condition     = contains(["auto", "template", "user_secret"], var.token_source)
    error_message = "token_source must be one of 'auto', 'template' or 'user_secret'."
  }

  validation {
    condition     = var.token_source != "template" || nonsensitive(var.expo_token != "")
    error_message = "token_source = \"template\" needs expo_token."
  }
}

variable "user_secret_name" {
  type        = string
  description = "Name of the Coder user secret that the install log tells developers to create when EXPO_TOKEN is missing."
  default     = "expo-token"

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]*$", var.user_secret_name))
    error_message = "user_secret_name must be lowercase letters, digits and hyphens."
  }
}

variable "install_eas_cli" {
  type        = bool
  description = "Whether to install EAS CLI (`eas`) globally with npm. Requires Node.js and npm in the image. When false, the module wraps the `eas` already on PATH."
  default     = true
}

variable "eas_cli_version" {
  type        = string
  description = "Version of the eas-cli npm package to install. Expo Simulators commands change often, so the default is pinned; raise it on purpose. 'latest' installs whatever npm has today."
  default     = "28.5.0"

  validation {
    condition     = var.eas_cli_version == "latest" || can(regex("^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.-]+)?$", var.eas_cli_version))
    error_message = "eas_cli_version must be an exact version such as '28.5.0', or 'latest'."
  }
}

variable "npm_registry" {
  type        = string
  description = "npm registry URL to install eas-cli from, for example an internal mirror. Leave empty to use the npm configuration in the image."
  default     = ""
}

variable "metro_port" {
  type        = number
  description = "Port the Metro dev server listens on."
  default     = 8081

  validation {
    condition     = var.metro_port >= 1 && var.metro_port <= 65535
    error_message = "metro_port must be between 1 and 65535."
  }
}

variable "metro_connection" {
  type        = string
  description = "How devices reach Metro. 'coder' serves Metro through the workspace's Coder app URL (requires a wildcard access URL). 'tunnel' uses Expo's tunnel (`expo start --tunnel`), which needs an Expo login. 'local' leaves Metro on localhost for port forwarding. 'local-egress' (experimental, Expo must enable it for the account) keeps Metro on localhost and lets Expo Simulators sessions reach it through eas-cli's reverse tunnel."
  default     = "coder"

  validation {
    condition     = contains(["coder", "tunnel", "local", "local-egress"], var.metro_connection)
    error_message = "metro_connection must be one of 'coder', 'tunnel', 'local' or 'local-egress'."
  }
}

variable "egress_allow" {
  type        = list(string)
  description = "More host:port destinations that a local egress session may reach, for example an API server in the workspace ('localhost:3000'). Metro's port is always allowed. Only used with metro_connection = 'local-egress'."
  default     = []

  validation {
    condition     = alltrue([for d in var.egress_allow : can(regex("^[A-Za-z0-9.-]+:[0-9]+$", d))])
    error_message = "Each egress_allow entry must be host:port, for example 'localhost:3000'."
  }
}

variable "share" {
  type        = string
  description = "Sharing level of the Metro app. Expo Go on a phone and cloud simulators fetch the bundle without a Coder session, so they need 'public'. 'owner' and 'authenticated' still allow the web preview in a browser."
  default     = "owner"

  validation {
    condition     = contains(["owner", "authenticated", "public"], var.share)
    error_message = "share must be one of 'owner', 'authenticated' or 'public'."
  }
}

variable "start_metro" {
  type        = bool
  description = "Whether to start Metro in the background when the workspace starts. The start script waits up to 5 minutes for the project in `workdir` and its dependencies."
  default     = false
}

variable "simulators" {
  type        = list(string)
  description = "Platforms that get a dashboard button which opens an Expo Simulators cloud device with the app loaded in Expo Go: 'ios', 'android', or both. Requires an HTTPS wildcard access URL, an EAS plan with Expo Simulators, an Expo token, a project linked to EAS, and a Metro URL that devices can reach (share = 'public' or metro_connection = 'tunnel')."
  default     = []

  validation {
    condition     = alltrue([for p in var.simulators : contains(["ios", "android"], p)])
    error_message = "simulators entries must be 'ios' or 'android'."
  }
}

variable "simulator_autostart" {
  type        = list(string)
  description = "Platforms whose Expo Simulators session starts by itself when the workspace starts, once Metro is ready, for background jobs such as an agent that checks a pull request: 'ios', 'android', or both. The session gets the duration and idle limits and the workspace tag, its connection is saved to `.env.eas-simulator` in `workdir` (where `eas simulator:exec` reads it), the platform's button shows the same session, and the stop script ends it. Requires start_metro = true and workdir."
  default     = []

  validation {
    condition     = alltrue([for p in var.simulator_autostart : contains(["ios", "android"], p)])
    error_message = "simulator_autostart entries must be 'ios' or 'android'."
  }

  validation {
    condition     = length(var.simulator_autostart) == 0 || (var.start_metro && var.workdir != null)
    error_message = "simulator_autostart needs start_metro = true and workdir: the session loads the app in workdir from Metro."
  }
}

variable "simulator_port" {
  type        = number
  description = "Port of the local launcher that serves the simulator apps."
  default     = 19080

  validation {
    condition     = var.simulator_port >= 1 && var.simulator_port <= 65535
    error_message = "simulator_port must be between 1 and 65535."
  }
}

variable "simulator_max_duration_minutes" {
  type        = number
  description = "Stop a simulator session after this many minutes. Applies to the buttons' sessions and, as a default, to every `eas simulator:start` in the workspace. Capped by the EAS plan's maximum session length."
  default     = 30

  validation {
    condition     = var.simulator_max_duration_minutes >= 1
    error_message = "simulator_max_duration_minutes must be at least 1."
  }
}

variable "simulator_max_idle_minutes" {
  type        = number
  description = "Stop a simulator session after this many minutes without activity, as Expo Simulators measures it. Applies to the buttons' sessions and, as a default, to every `eas simulator:start` in the workspace."
  default     = 10

  validation {
    condition     = var.simulator_max_idle_minutes >= 1
    error_message = "simulator_max_idle_minutes must be at least 1."
  }
}

variable "simulator_unviewed_timeout_minutes" {
  type        = number
  description = "Stop a button's simulator session after no simulator page has been open for this many minutes, for example after its tab was closed. Set to 0 to keep sessions running until their idle or duration limit."
  default     = 2

  validation {
    condition     = var.simulator_unviewed_timeout_minutes == 0 || var.simulator_unviewed_timeout_minutes >= 2
    error_message = "simulator_unviewed_timeout_minutes must be 0 or at least 2, because browsers slow the page's checks in background tabs to once a minute."
  }
}

variable "stop_sessions_on_stop" {
  type        = bool
  description = "Whether a stop script ends this workspace's Expo Simulators sessions when the workspace stops: the buttons' sessions, every session with the workspace tag, and the sessions in `.env.eas-simulator` files under `workdir` (for example from `npx eas-cli`)."
  default     = true
}

variable "agent_skills" {
  type        = list(string)
  description = "Skills from https://github.com/expo/skills to install for AI agents in the workspace (Coder Agents, Claude Code, Codex and other agents that read ~/.agents/skills), plus a `coder-expo` skill about this workspace. ['all'] installs every skill in the archive. Set to [] to skip."
  default     = ["all"]

  validation {
    condition     = alltrue([for s in var.agent_skills : can(regex("^[a-z0-9][a-z0-9-]*$", s))])
    error_message = "agent_skills entries must be skill directory names such as 'eas-simulator', or 'all'."
  }
}

variable "agent_skills_archive_url" {
  type        = string
  description = "URL of a .tar.gz archive of the https://github.com/expo/skills repository to install skills from. The default is pinned to a commit, so every workspace gets the same skills; point it at a newer commit or an internal mirror on purpose."
  default     = "https://codeload.github.com/expo/skills/tar.gz/759923e0f388dbdab41d014a47fbf87a74bf6621"
}

variable "gitignore_global" {
  type        = bool
  description = "Whether to add `.env.eas-simulator`, which holds a token that controls the device, to the user's global Git ignore file, so it stays out of every repository in the workspace, not only `workdir`."
  default     = true
}

variable "mcp_url" {
  type        = string
  description = "The Expo MCP server, for the `mcp_config`, `codex_mcp_toml` and `coder_agents_mcp_server` outputs."
  default     = "https://mcp.expo.dev/mcp"

  validation {
    condition     = can(regex("^https://[^\\s'\"]+$", var.mcp_url))
    error_message = "mcp_url must be an https:// URL."
  }
}

variable "mcp_auth" {
  type        = string
  description = "How agent CLIs sign in to the Expo MCP server. 'oauth': each developer signs in from the agent. 'expo_token' (experimental): sends EXPO_TOKEN as a bearer token."
  default     = "oauth"

  validation {
    condition     = contains(["oauth", "expo_token"], var.mcp_auth)
    error_message = "mcp_auth must be 'oauth' or 'expo_token'."
  }
}

variable "write_mcp_json" {
  type        = bool
  description = "Whether to add the Expo MCP server to `.mcp.json` in `workdir`, where Claude Code (project scope) and Coder Agents read it. The module merges it into a file that exists."
  default     = false
}

variable "connect_app" {
  type        = bool
  description = "Whether to add the \"Expo\" dashboard button, a terminal with the Metro URL, QR codes for Expo Go and development builds, and the Metro log. `coder-expo connect` shows the same in any terminal."
  default     = true
}

variable "metro_app" {
  type        = bool
  description = "Whether to add the hidden \"Expo Metro\" app that serves Metro on the workspace's Coder app URL. Required for metro_connection = 'coder'; the other connections do not use it."
  default     = true

  validation {
    condition     = var.metro_app || var.metro_connection != "coder"
    error_message = "metro_connection = \"coder\" needs metro_app = true: devices load the app through that app's URL."
  }
}

variable "order" {
  type        = number
  description = "The order determines the position of the Expo app in the UI presentation. The lowest order is shown first and apps with equal order are sorted by name (ascending order)."
  default     = null
}

variable "group" {
  type        = string
  description = "The name of a group that the Expo app belongs to."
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

data "coder_workspace" "me" {}
data "coder_workspace_owner" "me" {}

locals {
  # The Coder app slug also names the app's subdomain, which `coder-expo`
  # rebuilds from VSCODE_PROXY_URI at runtime.
  app_slug        = "expo"
  workdir         = var.workdir != null ? trimsuffix(var.workdir, "/") : ""
  module_dir_name = ".coder-modules/coder-labs/expo"

  # Only whether a token is set, never the token, so this is not sensitive.
  token_source = var.token_source == "auto" ? (nonsensitive(var.expo_token != "") ? "template" : "user_secret") : var.token_source

  egress_allow = distinct(concat(["localhost:${var.metro_port}"], var.egress_allow))

  # `eas simulator:start --import` reads these defaults. The `eas` wrapper adds
  # them to every start in the workspace, including an agent's; flags win.
  session_config = {
    version = 1
    start = merge(concat(
      [{
        "max-duration-minutes"  = var.simulator_max_duration_minutes
        "max-idle-time-minutes" = var.simulator_max_idle_minutes
      }],
      var.metro_connection == "local-egress" ? [{ egress = "local", "egress-allow" = local.egress_allow }] : [],
    )...)
  }

  mcp_server = merge(concat(
    [{ type = "http", url = var.mcp_url }],
    var.mcp_auth == "expo_token" ? [{ headers = { Authorization = "Bearer $${EXPO_TOKEN}" } }] : [],
  )...)
  mcp_config = jsonencode({ mcpServers = { expo = local.mcp_server } })
  codex_mcp_toml = join("\n", concat(
    ["[mcp_servers.expo]", "url = \"${var.mcp_url}\""],
    var.mcp_auth == "expo_token" ? ["bearer_token_env_var = \"EXPO_TOKEN\""] : [],
  ))

  helper_script = templatefile("${path.module}/scripts/coder-expo.sh.tftpl", {
    ARG_PORT       = tostring(var.metro_port)
    ARG_SLUG       = local.app_slug
    ARG_CONNECTION = var.metro_connection
    ARG_WORKDIR    = local.workdir != "" ? base64encode(local.workdir) : ""
  })

  eas_wrapper = templatefile("${path.module}/scripts/eas-wrapper.sh.tftpl", {
    ARG_CONNECTION = var.metro_connection
  })

  coder_skill = templatefile("${path.module}/scripts/coder-expo-skill.md.tftpl", {
    CONNECTION   = var.metro_connection
    METRO_PORT   = tostring(var.metro_port)
    MAX_DURATION = tostring(var.simulator_max_duration_minutes)
    MAX_IDLE     = tostring(var.simulator_max_idle_minutes)
    SIMULATORS   = join(", ", [for p in local.simulators : local.simulator_apps[p].name])
    AUTOSTART    = join(" ", local.autostart)
    WORKDIR      = local.workdir
    STOP_ON_STOP = var.stop_sessions_on_stop
    EGRESS_ALLOW = join(", ", local.egress_allow)
  })

  install_script = templatefile("${path.module}/scripts/install.sh.tftpl", {
    ARG_INSTALL_EAS_CLI    = tostring(var.install_eas_cli)
    ARG_EAS_CLI_VERSION    = base64encode(var.eas_cli_version)
    ARG_WORKDIR            = local.workdir != "" ? base64encode(local.workdir) : ""
    ARG_AGENT_SKILLS       = join(" ", var.agent_skills)
    ARG_SKILLS_ARCHIVE     = base64encode(var.agent_skills_archive_url)
    ARG_NPM_REGISTRY       = base64encode(var.npm_registry)
    ARG_HELPER_SCRIPT      = base64encode(local.helper_script)
    ARG_EAS_WRAPPER        = base64encode(local.eas_wrapper)
    ARG_SESSION_CONFIG     = base64encode(jsonencode(local.session_config))
    ARG_CODER_SKILL        = base64encode(local.coder_skill)
    ARG_LAUNCHER_SCRIPT    = filebase64("${path.module}/scripts/simulator-launcher.js")
    ARG_TOKEN_SOURCE       = local.token_source
    ARG_USER_SECRET_NAME   = var.user_secret_name
    ARG_GITIGNORE_GLOBAL   = tostring(var.gitignore_global)
    ARG_WRITE_MCP_JSON     = tostring(var.write_mcp_json)
    ARG_MCP_CONFIG         = base64encode(local.mcp_config)
    ARG_CONNECTION         = var.metro_connection
    ARG_SIMULATOR_DURATION = tostring(var.simulator_max_duration_minutes)
  })

  start_script = templatefile("${path.module}/scripts/start.sh.tftpl", {
    ARG_WORKDIR                = local.workdir != "" ? base64encode(local.workdir) : ""
    ARG_START_METRO            = tostring(var.start_metro)
    ARG_SIMULATORS             = join(" ", local.simulators)
    ARG_SIMULATOR_AUTOSTART    = join(" ", local.autostart)
    ARG_SIMULATOR_SLUGS        = join(" ", [for p in local.simulators : local.simulator_apps[p].slug])
    ARG_SIMULATOR_PORT         = tostring(var.simulator_port)
    ARG_SIMULATOR_MAX_DURATION = tostring(var.simulator_max_duration_minutes)
    ARG_SIMULATOR_MAX_IDLE     = tostring(var.simulator_max_idle_minutes)
    ARG_SIMULATOR_UNVIEWED     = tostring(var.simulator_unviewed_timeout_minutes)
  })

  stop_script = templatefile("${path.module}/scripts/stop.sh.tftpl", {
    ARG_WORKDIR    = local.workdir != "" ? base64encode(local.workdir) : ""
    ARG_SIMULATORS = join(" ", local.launcher_platforms)
  })

  simulators = distinct(var.simulators)
  autostart  = distinct(var.simulator_autostart)
  # The launcher runs the buttons' sessions and the autostart sessions.
  launcher_platforms = distinct(concat(local.simulators, local.autostart))
  # Short slugs: a subdomain app's host label is <slug>--<agent>--<workspace>--<owner>
  # (some deployments add a suffix), and DNS allows 63 characters in a label.
  simulator_apps = {
    ios     = { slug = "ios", name = "iOS Simulator", icon = "/icon/apple.svg" }
    android = { slug = "android", name = "Android Simulator", icon = "/icon/android-studio.svg" }
  }
  # The shortest host label a simulator button can get on this deployment.
  simulator_host_labels = {
    for p in local.simulators : p => "${local.simulator_apps[p].slug}--${data.coder_workspace.me.name}--${data.coder_workspace_owner.me.name}"
  }
}

resource "coder_env" "expo_token" {
  count    = local.token_source == "template" ? 1 : 0
  agent_id = var.agent_id
  name     = "EXPO_TOKEN"
  value    = var.expo_token
}

# Expo CLI uses tunnel v2 from SDK 58. Before that, only this variable turns it
# on, and the old ngrok tunnel fails for robot users.
resource "coder_env" "tunnel_v2" {
  count    = var.metro_connection == "tunnel" ? 1 : 0
  agent_id = var.agent_id
  name     = "EXPO_UNSTABLE_TUNNEL_V2"
  value    = "1"
}

# Devices load the app through this app's URL. It is hidden because Metro
# answers browsers with its raw manifest; people use the "connect" app.
resource "coder_app" "metro" {
  count = var.metro_app ? 1 : 0

  # No display_name or icon: Coder ignores them on a hidden app, and the
  # provider warns when they are set.
  agent_id  = var.agent_id
  slug      = local.app_slug
  url       = "http://localhost:${var.metro_port}"
  subdomain = true
  share     = var.share
  hidden    = true

  # Without autostart, Metro is often not running, and a failing healthcheck
  # would mark the whole workspace unhealthy.
  dynamic "healthcheck" {
    for_each = var.start_metro ? [1] : []
    content {
      url       = "http://localhost:${var.metro_port}/status"
      interval  = 10
      threshold = 60
    }
  }
}

# Opens a terminal that shows QR codes for Expo Go and development builds and
# follows the Metro log. Starts Metro in the background when it is not running.
resource "coder_app" "connect" {
  count = var.connect_app ? 1 : 0

  agent_id     = var.agent_id
  slug         = "${local.app_slug}-connect"
  display_name = "Expo"
  icon         = var.icon
  command      = "$HOME/${local.module_dir_name}/bin/coder-expo connect"
  order        = var.order
  group        = var.group
}

# Each button opens the launcher page, which starts an Expo Simulators session
# and embeds its live preview. The preview controls the device, so only the
# workspace owner can open these apps.
resource "coder_app" "simulator" {
  for_each = toset(local.simulators)

  agent_id     = var.agent_id
  slug         = local.simulator_apps[each.key].slug
  display_name = local.simulator_apps[each.key].name
  icon         = local.simulator_apps[each.key].icon
  url          = "http://127.0.0.1:${var.simulator_port}/?platform=${each.key}"
  subdomain    = true
  share        = "owner"
  order        = var.order
  group        = var.group

  lifecycle {
    precondition {
      condition     = local.workdir != ""
      error_message = "simulators requires workdir, the Expo project the simulators load."
    }
  }
}

# A warning, not an error: a long name breaks only the simulator buttons, not
# the workspace. The start script checks the real host names again.
check "simulator_host_labels" {
  assert {
    condition     = alltrue([for label in values(local.simulator_host_labels) : length(label) <= 63])
    error_message = "A simulator button's host name label (<slug>--<workspace>--<owner>) is longer than 63 characters, so browsers cannot open it. Use a shorter workspace or user name."
  }
}

module "coder_utils" {
  source  = "registry.coder.com/coder/coder-utils/coder"
  version = "0.0.3"

  agent_id            = var.agent_id
  module_directory    = "$HOME/${local.module_dir_name}"
  display_name_prefix = "Expo"
  icon                = var.icon
  pre_install_script  = var.pre_install_script
  install_script      = local.install_script
  post_install_script = var.post_install_script
  start_script        = var.start_metro || length(local.launcher_platforms) > 0 ? local.start_script : null
}

# Simulator sessions bill until they stop, so end them with the workspace: the
# buttons' sessions and the ones agents start. Stop scripts only run when the
# template gives the workspace a grace period to shut down, such as
# destroy_grace_seconds on a docker_container.
resource "coder_script" "stop_simulators" {
  count = var.stop_sessions_on_stop ? 1 : 0

  agent_id           = var.agent_id
  display_name       = "Expo: Stop Simulators"
  icon               = var.icon
  run_on_stop        = true
  start_blocks_login = false
  timeout            = 120
  script             = local.stop_script
}

output "scripts" {
  description = "Ordered list of coder exp sync names for the coder_script resources this module creates, in run order (pre_install, install, post_install, start). Scripts that were not configured are absent from the list."
  value       = module.coder_utils.scripts
}

output "app_id" {
  description = "ID of the hidden Metro coder_app that devices load the app through, or null when metro_app = false."
  value       = var.metro_app ? coder_app.metro[0].id : null
}

output "token_source" {
  description = "Where EXPO_TOKEN comes from: 'template' or 'user_secret'."
  value       = local.token_source
}

output "session_config" {
  description = "The default `eas simulator:start` settings that the `eas` wrapper adds to every session in the workspace."
  value       = local.session_config
}

output "mcp_server_url" {
  description = "The Expo MCP server URL."
  value       = var.mcp_url
}

output "mcp_config" {
  description = "The Expo MCP server as JSON in the mcpServers format, for the `mcp` input of the claude-code module and other agent modules."
  value       = local.mcp_config
}

output "codex_mcp_toml" {
  description = "The Expo MCP server as Codex config.toml, for the `mcp` input of the codex module."
  value       = local.codex_mcp_toml
}

output "coder_agents_mcp_server" {
  description = "What a Coder admin adds as an organization MCP server for Coder Agents (the body of POST /api/v2/organizations/{organization}/mcp-servers). Each developer then signs in to Expo once in Coder."
  value = {
    display_name               = "Expo"
    slug                       = "expo"
    description                = "Expo docs, builds, workflows, and Expo Simulators."
    icon_url                   = var.icon
    url                        = var.mcp_url
    transport                  = "streamable_http"
    auth_type                  = "oauth2"
    oauth2_client_registration = "dynamic"
    availability               = "default_off"
    enabled                    = true
  }
}

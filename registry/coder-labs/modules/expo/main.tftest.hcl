# The coder provider reads the workspace from CODER_WORKSPACE_* variables, and
# newer versions fail without CODER_WORKSPACE_TEMPLATE_VERSION, so the tests do
# not depend on the environment.
override_data {
  target = data.coder_workspace.me
  values = {
    id                 = "0fd1b2c3-0000-4000-8000-000000000001"
    name               = "myws"
    access_url         = "https://coder.example.com"
    template_version   = "v1"
    template_name      = "test"
    start_count        = 1
    transition         = "start"
    workspace_owner_id = "0fd1b2c3-0000-4000-8000-000000000002"
  }
}

override_data {
  target = data.coder_workspace_owner.me
  values = {
    id   = "0fd1b2c3-0000-4000-8000-000000000002"
    name = "alice"
  }
}

override_data {
  target = module.coder_utils.data.coder_workspace.me
  values = {
    id               = "0fd1b2c3-0000-4000-8000-000000000001"
    name             = "myws"
    template_version = "v1"
    start_count      = 1
    transition       = "start"
  }
}

override_data {
  target = module.coder_utils.data.coder_workspace_owner.me
  values = {
    id   = "0fd1b2c3-0000-4000-8000-000000000002"
    name = "alice"
  }
}

run "defaults" {
  command = plan

  variables {
    agent_id = "test-agent"
  }

  assert {
    condition     = coder_app.metro[0].url == "http://localhost:8081"
    error_message = "the Metro app should point at the default Metro port"
  }

  assert {
    condition     = coder_app.metro[0].hidden == true
    error_message = "Metro answers browsers with its raw manifest, so its app should be hidden"
  }

  assert {
    condition     = coder_app.connect[0].command == "$HOME/.coder-modules/coder-labs/expo/bin/coder-expo connect"
    error_message = "the Expo button should open a terminal that runs coder-expo connect"
  }

  assert {
    condition     = coder_app.metro[0].subdomain == true
    error_message = "Metro serves from the root path, so the app must use a subdomain"
  }

  assert {
    condition     = coder_app.metro[0].share == "owner"
    error_message = "the Metro app should be private by default"
  }

  assert {
    condition     = length(coder_app.metro[0].healthcheck) == 0
    error_message = "no healthcheck without start_metro, so a stopped Metro does not mark the workspace unhealthy"
  }

  assert {
    condition     = length(coder_app.connect[0].icon) <= 256
    error_message = "Coder stores app icons in a varchar(256) column, so longer icons fail the workspace build"
  }

  assert {
    condition     = length(coder_env.expo_token) == 0
    error_message = "EXPO_TOKEN should not be set without expo_token"
  }

  assert {
    condition     = coder_script.stop_simulators[0].run_on_stop
    error_message = "agents start sessions too, so the stop script runs even without simulator buttons"
  }

  assert {
    condition     = !strcontains(local.install_script, "ARG_LAUNCHER_SCRIPT=''")
    error_message = "the launcher's stop-all stops sessions on workspace stop, so it is always installed"
  }

  assert {
    condition     = strcontains(local.install_script, base64encode("28.5.0")) && strcontains(local.install_script, base64encode("https://codeload.github.com/expo/skills/tar.gz/759923e0f388dbdab41d014a47fbf87a74bf6621"))
    error_message = "eas-cli and the skills archive should be pinned by default"
  }

  assert {
    condition     = local.session_config.start["max-duration-minutes"] == 30 && local.session_config.start["max-idle-time-minutes"] == 10 && !contains(keys(local.session_config.start), "egress")
    error_message = "every eas simulator:start should get the default duration and idle limits"
  }

  assert {
    condition     = local.token_source == "user_secret"
    error_message = "without expo_token, each developer brings a user secret"
  }

  assert {
    condition     = length(coder_env.tunnel_v2) == 0
    error_message = "tunnel v2 is only for the tunnel connection"
  }

  assert {
    condition     = local.module_dir_name == ".coder-modules/coder-labs/expo"
    error_message = "module data should live under .coder-modules/coder-labs/expo"
  }

  assert {
    condition     = strcontains(local.helper_script, "CONNECTION='coder'") && strcontains(local.helper_script, "METRO_PORT='8081'")
    error_message = "the helper should default to the coder connection on port 8081"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_AGENT_SKILLS='all'")
    error_message = "every Expo skill should be installed by default"
  }
}

run "metro_options" {
  command = plan

  variables {
    agent_id         = "test-agent"
    workdir          = "/home/coder/app/"
    metro_port       = 19000
    metro_connection = "tunnel"
    share            = "public"
    start_metro      = true
    agent_skills     = ["eas-simulator", "expo-dev-client"]
  }

  assert {
    condition     = coder_app.metro[0].url == "http://localhost:19000"
    error_message = "the Metro app should follow metro_port"
  }

  assert {
    condition     = coder_app.metro[0].share == "public"
    error_message = "the Metro app should use the share level"
  }

  assert {
    condition     = one([for hc in coder_app.metro[0].healthcheck : hc.url]) == "http://localhost:19000/status"
    error_message = "start_metro should add a healthcheck on Metro's status endpoint"
  }

  assert {
    condition     = local.workdir == "/home/coder/app"
    error_message = "the trailing slash should be trimmed from workdir"
  }

  assert {
    condition     = strcontains(local.helper_script, "CONNECTION='tunnel'") && strcontains(local.helper_script, base64encode("/home/coder/app"))
    error_message = "the helper should receive the connection and workdir"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_AGENT_SKILLS='eas-simulator expo-dev-client'")
    error_message = "every requested skill should reach the install script"
  }

  assert {
    condition     = coder_env.tunnel_v2[0].name == "EXPO_UNSTABLE_TUNNEL_V2"
    error_message = "the tunnel connection should turn on tunnel v2"
  }

  assert {
    condition     = strcontains(local.coder_skill, "Expo's tunnel")
    error_message = "the coder-expo skill should describe the tunnel connection"
  }
}

run "simulator_buttons" {
  command = plan

  variables {
    agent_id   = "test-agent"
    workdir    = "/home/coder/app"
    simulators = ["ios", "android"]
  }

  assert {
    condition     = coder_app.simulator["ios"].url == "http://127.0.0.1:19080/?platform=ios" && coder_app.simulator["android"].url == "http://127.0.0.1:19080/?platform=android"
    error_message = "each simulator app should open the launcher for its platform"
  }

  assert {
    condition     = coder_app.simulator["ios"].slug == "ios" && coder_app.simulator["android"].slug == "android"
    error_message = "short slugs keep the subdomain host label under DNS's 63 characters"
  }

  assert {
    condition     = local.simulator_host_labels["android"] == "android--myws--alice"
    error_message = "the host label check should use the workspace and owner names"
  }

  assert {
    condition     = coder_app.simulator["ios"].share == "owner" && coder_app.simulator["android"].share == "owner"
    error_message = "the simulator preview controls the device, so its apps must stay private"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_SIMULATORS='ios android'") && strcontains(local.start_script, "ARG_START_METRO='false'")
    error_message = "the start script should start the launcher without Metro"
  }

  assert {
    condition     = !strcontains(local.install_script, "ARG_LAUNCHER_SCRIPT=''")
    error_message = "the launcher should be installed when simulators are set"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_SIMULATOR_UNVIEWED='2'")
    error_message = "the launcher should stop sessions no page has shown for 2 minutes by default"
  }

  assert {
    condition     = coder_script.stop_simulators[0].run_on_stop && strcontains(coder_script.stop_simulators[0].script, "ARG_SIMULATORS='ios android'")
    error_message = "the workspace should stop its simulator sessions when it stops"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_SIMULATOR_SLUGS='ios android'")
    error_message = "the start script should check the real host labels of the buttons"
  }

  assert {
    condition     = strcontains(local.coder_skill, "iOS Simulator, Android Simulator buttons")
    error_message = "the coder-expo skill should name the workspace's simulator buttons"
  }
}

run "warns_on_long_host_labels" {
  command = plan

  variables {
    agent_id   = "test-agent"
    workdir    = "/home/coder/app"
    simulators = ["android"]
  }

  override_data {
    target = data.coder_workspace.me
    values = {
      id               = "0fd1b2c3-0000-4000-8000-000000000001"
      name             = "a-very-long-workspace-name-for-tests"
      template_version = "v1"
      start_count      = 1
    }
  }

  override_data {
    target = data.coder_workspace_owner.me
    values = {
      id   = "0fd1b2c3-0000-4000-8000-000000000002"
      name = "a-very-long-user-name-for-tests"
    }
  }

  expect_failures = [check.simulator_host_labels]
}

run "template_token" {
  command = plan

  variables {
    agent_id   = "test-agent"
    expo_token = "expo-test-token-123"
  }

  assert {
    condition     = local.token_source == "template" && output.token_source == "template"
    error_message = "auto should pick the template token when expo_token is set"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_TOKEN_SOURCE='template'")
    error_message = "the install log should say where the token comes from"
  }
}

run "user_secret_ignores_template_token" {
  command = plan

  variables {
    agent_id     = "test-agent"
    expo_token   = "expo-test-token-123"
    token_source = "user_secret"
  }

  assert {
    condition     = length(coder_env.expo_token) == 0
    error_message = "with token_source = user_secret, the template token must not be set"
  }
}

run "template_token_required" {
  command = plan

  variables {
    agent_id     = "test-agent"
    token_source = "template"
  }

  expect_failures = [var.token_source]
}

run "local_egress" {
  command = plan

  variables {
    agent_id         = "test-agent"
    workdir          = "/home/coder/app"
    metro_connection = "local-egress"
    egress_allow     = ["localhost:3000"]
  }

  assert {
    condition     = local.session_config.start.egress == "local" && jsonencode(local.session_config.start["egress-allow"]) == jsonencode(["localhost:8081", "localhost:3000"])
    error_message = "local egress sessions should reach Metro and the extra destinations"
  }

  assert {
    condition     = strcontains(local.eas_wrapper, "CONNECTION='local-egress'")
    error_message = "the eas wrapper should start the egress client for local egress"
  }
}

run "mcp_with_expo_token" {
  command = plan

  variables {
    agent_id = "test-agent"
    mcp_auth = "expo_token"
  }

  assert {
    condition     = jsondecode(output.mcp_config).mcpServers.expo.headers.Authorization == "Bearer $${EXPO_TOKEN}"
    error_message = "mcp_auth = expo_token should send EXPO_TOKEN as a bearer token"
  }

  assert {
    condition     = strcontains(output.codex_mcp_toml, "bearer_token_env_var = \"EXPO_TOKEN\"")
    error_message = "the Codex config should read EXPO_TOKEN"
  }

  assert {
    condition     = output.coder_agents_mcp_server.url == "https://mcp.expo.dev/mcp"
    error_message = "the Coder Agents MCP server should point at Expo MCP"
  }
}

run "simulator_autostart" {
  command = plan

  variables {
    agent_id            = "test-agent"
    workdir             = "/home/coder/app"
    start_metro         = true
    simulator_autostart = ["ios"]
  }

  assert {
    condition     = length(coder_app.simulator) == 0
    error_message = "autostart alone should add no simulator button"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_SIMULATOR_AUTOSTART='ios'") && strcontains(local.start_script, "ARG_SIMULATORS=''")
    error_message = "the start script should start the launcher for the autostart session without buttons"
  }

  assert {
    condition     = !strcontains(local.install_script, "ARG_LAUNCHER_SCRIPT=''")
    error_message = "the launcher should be installed for autostart"
  }

  assert {
    condition     = strcontains(coder_script.stop_simulators[0].script, "ARG_SIMULATORS='ios'")
    error_message = "the stop script should stop the autostart session"
  }

  assert {
    condition     = strcontains(local.coder_skill, "A session started with the workspace") && strcontains(local.coder_skill, "coder-expo use <platform>")
    error_message = "the coder-expo skill should tell agents to use the autostart session"
  }
}

run "simulator_autostart_with_buttons" {
  command = plan

  variables {
    agent_id            = "test-agent"
    workdir             = "/home/coder/app"
    start_metro         = true
    simulators          = ["ios", "android"]
    simulator_autostart = ["android", "ios"]
  }

  assert {
    condition     = strcontains(coder_script.stop_simulators[0].script, "ARG_SIMULATORS='ios android'")
    error_message = "a platform with a button and autostart should be stopped once"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_SIMULATOR_AUTOSTART='android ios'")
    error_message = "autostart should keep the given order"
  }
}

run "simulator_autostart_requires_metro" {
  command = plan

  variables {
    agent_id            = "test-agent"
    workdir             = "/home/coder/app"
    simulator_autostart = ["ios"]
  }

  expect_failures = [var.simulator_autostart]
}

run "rejects_unknown_autostart" {
  command = plan

  variables {
    agent_id            = "test-agent"
    workdir             = "/home/coder/app"
    start_metro         = true
    simulator_autostart = ["windows"]
  }

  expect_failures = [var.simulator_autostart]
}

run "apps_off" {
  command = plan

  variables {
    agent_id         = "test-agent"
    metro_connection = "tunnel"
    connect_app      = false
    metro_app        = false
  }

  assert {
    condition     = length(coder_app.connect) == 0 && length(coder_app.metro) == 0
    error_message = "connect_app and metro_app = false should leave out both apps"
  }

  assert {
    condition     = output.app_id == null
    error_message = "app_id should be null without the Metro app"
  }
}

run "coder_connection_needs_metro_app" {
  command = plan

  variables {
    agent_id         = "test-agent"
    metro_connection = "coder"
    metro_app        = false
  }

  expect_failures = [var.metro_app]
}

run "stop_script_off" {
  command = plan

  variables {
    agent_id              = "test-agent"
    stop_sessions_on_stop = false
  }

  assert {
    condition     = length(coder_script.stop_simulators) == 0
    error_message = "stop_sessions_on_stop = false should leave out the stop script"
  }
}

run "rejects_unpinned_eas_cli" {
  command = plan

  variables {
    agent_id        = "test-agent"
    eas_cli_version = "^28"
  }

  expect_failures = [var.eas_cli_version]
}

run "rejects_short_unviewed_timeout" {
  command = plan

  variables {
    agent_id                           = "test-agent"
    workdir                            = "/home/coder/app"
    simulators                         = ["ios"]
    simulator_unviewed_timeout_minutes = 1
  }

  expect_failures = [var.simulator_unviewed_timeout_minutes]
}

run "simulators_require_workdir" {
  command = plan

  variables {
    agent_id   = "test-agent"
    simulators = ["ios"]
  }

  expect_failures = [coder_app.simulator]
}

run "rejects_unknown_simulator" {
  command = plan

  variables {
    agent_id   = "test-agent"
    workdir    = "/home/coder/app"
    simulators = ["windows"]
  }

  expect_failures = [var.simulators]
}

run "expo_token_stays_out_of_scripts" {
  command = plan

  variables {
    agent_id   = "test-agent"
    expo_token = "expo-test-token-123"
  }

  assert {
    condition     = coder_env.expo_token[0].name == "EXPO_TOKEN"
    error_message = "expo_token should be exported as EXPO_TOKEN"
  }

  assert {
    condition     = !strcontains(local.install_script, "expo-test-token-123") && !strcontains(local.install_script, base64encode("expo-test-token-123"))
    error_message = "expo_token must not be rendered into the install script"
  }
}

run "custom_icon" {
  command = plan

  variables {
    agent_id = "test-agent"
    icon     = "/icon/apple.svg"
  }

  assert {
    condition     = coder_app.connect[0].icon == "/icon/apple.svg"
    error_message = "icon should override the default"
  }
}

run "rejects_unknown_connection" {
  command = plan

  variables {
    agent_id         = "test-agent"
    metro_connection = "lan"
  }

  expect_failures = [var.metro_connection]
}

run "rejects_unsafe_skill_names" {
  command = plan

  variables {
    agent_id     = "test-agent"
    agent_skills = ["../etc"]
  }

  expect_failures = [var.agent_skills]
}

run "defaults" {
  command = plan

  variables {
    agent_id = "test-agent"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_VERSION='4.8-stable'") && strcontains(local.install_script, "ARG_DOTNET='false'")
    error_message = "the pinned standard build should be installed by default"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_EXPORT_PLATFORMS=''")
    error_message = "the export templates are a large download, so they should be opt-in"
  }

  assert {
    condition     = output.scripts == ["coder-labs-godot-install_script", "coder-labs-godot-start_script"]
    error_message = "the editor should open after the install script by default"
  }

  assert {
    condition     = length(coder_app.godot) + length(coder_app.playtest) + length(coder_app.publish_playtest) == 0
    error_message = "the module should not guess the desktop app or add a playtest by default"
  }
}

run "without_editor" {
  command = plan

  variables {
    agent_id = "test-agent"
    editor   = "none"
  }

  assert {
    condition     = output.scripts == ["coder-labs-godot-install_script"]
    error_message = "editor = none should not create a start script"
  }
}

run "launcher" {
  command = plan

  variables {
    agent_id    = "test-agent"
    desktop_app = "selkies"
  }

  assert {
    condition     = coder_app.godot[0].url == "http://localhost:6015" && coder_app.godot[0].share == "owner"
    error_message = "the Godot button starts a process, so only the owner should have it"
  }

  assert {
    condition     = coder_app.godot[0].open_in == "tab"
    error_message = "the editor does not fit in Coder's default 900 pixel wide window"
  }

  assert {
    condition     = strcontains(local.start_script, "SERVER_ARGS=(--launcher-port 6015 --desktop-app selkies)")
    error_message = "the server should redirect to the desktop app"
  }
}

run "launcher_needs_a_desktop_editor" {
  command = plan

  variables {
    agent_id    = "test-agent"
    desktop_app = "selkies"
    editor      = "headless"
  }

  assert {
    condition     = length(coder_app.godot) == 0
    error_message = "there is no editor window to open in headless mode"
  }
}

run "playtest" {
  command = plan

  variables {
    agent_id         = "test-agent"
    editor           = "none"
    export_platforms = ["linux"]
    playtest         = true
    playtest_share   = "authenticated"
  }

  assert {
    condition     = coder_app.playtest[0].share == "authenticated" && coder_app.playtest[0].subdomain
    error_message = "the Playtest app should be shareable, on its own origin"
  }

  assert {
    condition     = coder_app.publish_playtest[0].share == "owner"
    error_message = "sharing the game should not share the button that publishes it"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_EXPORT_PLATFORMS='linux web'")
    error_message = "a playtest needs the web export templates"
  }

  assert {
    condition     = strcontains(local.start_script, "SERVER_ARGS=(--playtest-port 6016)")
    error_message = "the Playtest app needs its server even without an editor"
  }
}

run "export_templates_without_editor" {
  command = plan

  variables {
    agent_id         = "test-agent"
    editor           = "none"
    export_platforms = ["linux"]
  }

  assert {
    condition     = output.scripts == ["coder-labs-godot-install_script", "coder-labs-godot-start_script"]
    error_message = "the start script installs the export templates, so they need one"
  }
}

run "rejects_nested_editor_settings" {
  command = plan

  variables {
    agent_id        = "test-agent"
    editor_settings = { "interface/theme" = { color_preset = "Light" } }
  }

  expect_failures = [var.editor_settings]
}

run "rejects_unknown_export_platform" {
  command = plan

  variables {
    agent_id         = "test-agent"
    export_platforms = ["switch"]
  }

  expect_failures = [var.export_platforms]
}

run "accepts_patch_and_prerelease_versions" {
  command = plan

  variables {
    agent_id      = "test-agent"
    godot_version = "4.9.1-rc2"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_VERSION='4.9.1-rc2'")
    error_message = "release tags with a patch version and a pre-release number should be accepted"
  }
}

run "rejects_version_without_channel" {
  command = plan

  variables {
    agent_id      = "test-agent"
    godot_version = "4.8"
  }

  expect_failures = [var.godot_version]
}

run "rejects_relative_project_dir" {
  command = plan

  variables {
    agent_id    = "test-agent"
    project_dir = "game"
  }

  expect_failures = [var.project_dir]
}

run "rejects_zero_open_timeout" {
  command = plan

  variables {
    agent_id     = "test-agent"
    open_timeout = 0
  }

  expect_failures = [var.open_timeout]
}

run "rejects_release_url_with_trailing_slash" {
  command = plan

  variables {
    agent_id    = "test-agent"
    release_url = "https://mirror.example.com/godot/"
  }

  expect_failures = [var.release_url]
}

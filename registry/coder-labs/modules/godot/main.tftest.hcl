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
    condition     = strcontains(local.install_script, "ARG_INSTALL_EXPORT_TEMPLATES='false'")
    error_message = "the export templates are a large download, so they should be opt-in"
  }

  assert {
    condition     = output.scripts == ["coder-labs-godot-install_script", "coder-labs-godot-start_script"]
    error_message = "the editor should open after the install script by default"
  }
}

run "headless" {
  command = plan

  variables {
    agent_id    = "test-agent"
    open_editor = false
  }

  assert {
    condition     = output.scripts == ["coder-labs-godot-install_script"]
    error_message = "open_editor = false should not create a start script"
  }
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

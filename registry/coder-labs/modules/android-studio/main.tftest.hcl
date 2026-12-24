run "defaults" {
  command = plan

  variables {
    agent_id = "test-agent"
  }

  assert {
    condition     = length(coder_app.emulator) == 1 && coder_app.emulator[0].url == "http://localhost:19090/"
    error_message = "the Android Emulator app should point at the launcher"
  }

  assert {
    condition     = coder_app.emulator[0].share == "owner"
    error_message = "the emulator page controls the device, so only the owner may open it"
  }

  assert {
    condition     = length(coder_app.android_studio) == 0
    error_message = "without desktop_app there is no desktop to open Android Studio on"
  }

  assert {
    condition     = length(coder_env.android_home) == 0
    error_message = "ANDROID_HOME is only exported for an explicit sdk_dir"
  }

  assert {
    condition     = length(coder_script.stop_emulator) == 1
    error_message = "the emulator should be stopped with the workspace"
  }

  assert {
    condition     = strcontains(local.install_script, "ARG_API_LEVEL='35'") && strcontains(local.install_script, "ARG_IMAGE='google_apis'")
    error_message = "the AVD should default to the API 35 Google APIs image"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_START_EMULATOR='false'")
    error_message = "the emulator should not boot with the workspace by default"
  }
}

run "studio_on_desktop" {
  command = plan

  variables {
    agent_id      = "test-agent"
    desktop_app   = "selkies"
    project_dir   = "/home/coder/app"
    open_on_start = true
  }

  assert {
    condition     = coder_app.android_studio[0].url == "http://localhost:19090/studio"
    error_message = "the Android Studio app should open the launcher's studio page"
  }

  assert {
    condition     = coder_app.android_studio[0].share == "owner"
    error_message = "only the owner may open the IDE"
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_DESKTOP_APP='selkies'") && strcontains(local.start_script, "ARG_OPEN_ON_START='true'")
    error_message = "the start script should open Android Studio on the selkies desktop"
  }

  assert {
    condition     = strcontains(local.studio_desktop_script, base64encode("/home/coder/app"))
    error_message = "studio-desktop should open project_dir"
  }
}

run "sdk_only" {
  command = plan

  variables {
    agent_id               = "test-agent"
    emulator               = false
    install_android_studio = false
    sdk_dir                = "/opt/android-sdk"
  }

  assert {
    condition     = length(coder_app.emulator) == 0 && length(coder_script.stop_emulator) == 0
    error_message = "emulator = false should add no emulator app or stop script"
  }

  assert {
    condition     = coder_env.android_home[0].value == "/opt/android-sdk"
    error_message = "an explicit sdk_dir should be exported as ANDROID_HOME"
  }

  assert {
    condition     = local.has_launcher == false
    error_message = "without the emulator or a desktop there is nothing for the launcher to serve"
  }
}

run "open_on_start_needs_desktop" {
  command = plan

  variables {
    agent_id      = "test-agent"
    open_on_start = true
  }

  assert {
    condition     = strcontains(local.start_script, "ARG_OPEN_ON_START='false'")
    error_message = "open_on_start has no effect without desktop_app"
  }
}

run "relative_sdk_dir_rejected" {
  command = plan

  variables {
    agent_id = "test-agent"
    sdk_dir  = "Android/Sdk"
  }

  expect_failures = [var.sdk_dir]
}

run "unknown_device_rejected" {
  command = plan

  variables {
    agent_id        = "test-agent"
    emulator_device = "pixel_9"
  }

  expect_failures = [var.emulator_device]
}

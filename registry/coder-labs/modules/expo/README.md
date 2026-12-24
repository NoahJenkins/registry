---
display_name: Expo
description: Run Expo's Metro dev server in a workspace and test the app on phones, the web, and Expo Simulators cloud devices.
icon: ../../../../.icons/expo.svg
verified: false
tags: [expo, react-native, mobile, ios, android, eas]
---

# Expo

Develop [Expo](https://expo.dev) and React Native apps in a Coder workspace.
The module serves Metro through a Coder app URL, so Expo Go on a phone, a development build, or an [Expo Simulators](https://docs.expo.dev/eas/simulators/introduction/) cloud iOS Simulator or Android Emulator can load the app from the workspace.
It also installs a pinned [EAS CLI](https://docs.expo.dev/eas/cli/), the `coder-expo` helper, and Expo's agent skills, so AI agents in the workspace can drive a cloud simulator, with the same session limits as the buttons, and stops every session of the workspace when the workspace stops.

![A cloud iOS Simulator running an Expo app from a Coder workspace](../../.images/expo-simulator.png)

```tf
module "expo" {
  source   = "registry.coder.com/coder-labs/expo/coder"
  version  = "0.1.0"
  agent_id = coder_agent.main.id
  workdir  = "/home/coder/app"
}
```

Prerequisites:

- Node.js and npm in the workspace image.
- A [wildcard access URL](https://coder.com/docs/admin/setup#wildcard-access-url) on the deployment for the default `coder` connection. Without one, use the `tunnel` connection.
- For the [simulator buttons](#simulator-buttons): an **HTTPS** wildcard access URL. Expo Simulators lets only `https` pages embed the live device (plain `http` works for `localhost` only), so the buttons do not work on an `http://*.example.com` deployment.
- For [Expo Simulators](#expo-simulators) only: a paid [EAS plan](https://expo.dev/pricing), an [Expo access token](https://docs.expo.dev/accounts/programmatic-access/), and a project linked to EAS with [`eas init`](https://docs.expo.dev/eas/cli/#eas-init).

## How devices reach Metro

Metro runs inside the workspace, but a phone or a cloud simulator fetches the JavaScript bundle over the internet.
`metro_connection` picks the route:

- `coder` (default) points Expo at the module's Coder app URL, for example `https://expo--main--myws--alice.coder.example.com`.
  This requires a [wildcard access URL](https://coder.com/docs/admin/setup#wildcard-access-url).
  Traffic stays on your Coder deployment, and the app's `share` level controls who can load the bundle.
- `tunnel` uses Expo's tunnel (`expo start --tunnel`). In Expo SDK 58 and later, this needs an Expo login or `EXPO_TOKEN`.
  The tunnel URL is public and unauthenticated while it runs.
- `local` leaves Metro on `localhost`. Use it with `coder port-forward` and a simulator on your own computer.
- `local-egress` (experimental, Expo must enable it for your account) leaves Metro on `localhost`, and Expo Simulators sessions reach it through eas-cli's reverse tunnel, with no public URL. Every `eas simulator:start` in the workspace gets `--egress local --egress-allow localhost:<metro_port>` (plus `egress_allow`), and the module runs the egress client in the background for non-interactive starts.

Expo Go and cloud simulators fetch the bundle without a Coder session, so they need `share = "public"` with the `coder` connection.
With `owner` or `authenticated`, only browsers signed in to Coder can open the app URL, which is enough for the web preview.

```tf
module "expo" {
  source      = "registry.coder.com/coder-labs/expo/coder"
  version     = "0.1.0"
  agent_id    = coder_agent.main.id
  workdir     = "/home/coder/app"
  share       = "public"
  start_metro = true
}
```

> [!WARNING]
> A public Metro URL is easy to guess: it is `expo--<agent>--<workspace>--<owner>.<your wildcard domain>`, so anyone who knows a user and workspace name can open it. It exposes the whole Metro dev server, not only the JavaScript bundle: source maps with your source code, and Metro's debugging endpoints (the inspector proxy and the `/message` socket), which can control the app.
> Use `share = "public"` only for projects without secrets in the bundle or the workspace, and see [Sandbox agents](https://coder.com/docs/templates/extending-templates/sandbox-agents) to isolate a workspace's network access and secrets.
> For cloud simulators, prefer `metro_connection = "tunnel"`: Expo's tunnel host is random and only exists while Metro runs. `local-egress` needs no public URL at all.

To keep Metro private and load the app in a simulator on your own computer, use the `local` connection and forward Metro's port with `coder port-forward <workspace> --tcp 8081`:

```tf
module "expo" {
  source           = "registry.coder.com/coder-labs/expo/coder"
  version          = "0.1.0"
  agent_id         = coder_agent.main.id
  workdir          = "/home/coder/app"
  metro_connection = "local"
}
```

The **Expo** button on the workspace page opens a terminal that runs `coder-expo connect`:

- When Metro is not running, it starts Metro in the background first, so Metro keeps running when you close the terminal.
- Then it shows QR codes for Expo Go and, if the project uses `expo-dev-client`, for development builds, and follows the Metro log.

With `start_metro = true`, Metro starts in the background when the workspace starts, and its log is at `~/.coder-modules/coder-labs/expo/logs/metro.log`. The start script waits up to 5 minutes for the project's `package.json` and for `expo` in `node_modules`, so a template can clone the project and install its dependencies after the agent starts. After that, install the dependencies and run `coder-expo start-background`.
Devices load the app through a hidden Coder app with the slug `expo`, because Metro answers browsers with its raw manifest.

On a deployment without a wildcard access URL, or when devices can't reach your Coder deployment, use Expo's tunnel and give the workspace an Expo token:

```tf
module "expo" {
  source           = "registry.coder.com/coder-labs/expo/coder"
  version          = "0.1.0"
  agent_id         = coder_agent.main.id
  workdir          = "/home/coder/app"
  metro_connection = "tunnel"
  expo_token       = var.expo_token
}
```

## The coder-expo helper

`coder-expo` wraps `npx expo start` with the right port and connection, and prints the URLs that clients need:

```sh
coder-expo start            # start Metro for the configured connection
coder-expo start-background # start Metro in the background, log in ~/.coder-modules/coder-labs/expo/logs
coder-expo connect          # show QR codes for devices and follow the Metro log
coder-expo url              # https://expo--main--myws--alice.coder.example.com
coder-expo expo-go-url      # exps://expo--main--myws--alice.coder.example.com
coder-expo dev-client-url   # myapp://expo-development-client/?url=https%3A%2F%2Fexpo--...
eval "$(coder-expo env)"    # export EXPO_PACKAGER_PROXY_URL for your own expo commands
coder-expo tag              # coder-workspace-<workspace id>-<agent>, the tag on this workspace's sessions
```

## Expo Simulators

[Expo Simulators](https://expo.dev/services/simulators) runs iOS Simulators and Android Emulators in Expo's cloud and streams them to a browser, so you can test iOS apps from a Linux workspace.
It requires a paid EAS plan.

Pass an [Expo access token](https://expo.dev/settings/access-tokens) so `eas` works without a browser login:

```tf
variable "expo_token" {
  type      = string
  sensitive = true
}

module "expo" {
  source     = "registry.coder.com/coder-labs/expo/coder"
  version    = "0.1.0"
  agent_id   = coder_agent.main.id
  workdir    = "/home/coder/app"
  expo_token = var.expo_token
}
```

You can also leave `expo_token` empty, so that each developer stores their own token as a [user secret](https://coder.com/docs/workspaces/user-secrets) with the `EXPO_TOKEN` environment variable (`coder secret create expo-token --env EXPO_TOKEN`). A user secret always wins over the template's token. `token_source` makes the choice explicit: `template`, `user_secret`, or `auto` (the default: `template` when `expo_token` is set).

The install log says where `EXPO_TOKEN` came from and runs `eas whoami`, so a missing or rejected token shows there, not when a session fails. The token itself is never printed.

### Simulator buttons

Set `simulators` to add **iOS Simulator** and **Android Simulator** buttons to the workspace page:

![The Expo, iOS Simulator, and Android Simulator buttons on the workspace page](../../.images/expo-workspace-apps.png)

```tf
module "expo" {
  source      = "registry.coder.com/coder-labs/expo/coder"
  version     = "0.1.0"
  agent_id    = coder_agent.main.id
  workdir     = "/home/coder/app"
  share       = "public"
  start_metro = true
  expo_token  = var.expo_token
  simulators  = ["ios", "android"]
}
```

The buttons need an HTTPS wildcard access URL: the page embeds Expo's live preview, which only `https` pages may embed. On an `http` deployment the page says so instead of starting a session.

A button starts an Expo Simulators session, opens the project in Expo Go, and shows the live device in the page.
Opening the button again returns to the running session.
The page has **Stop** and **Restart** controls. Reloading the page never starts a new session.

Sessions use the EAS plan's simulator minutes until they stop, so the module stops a session when:

- No simulator page has been open for `simulator_unviewed_timeout_minutes` (2), for example after you close its tab. A page in a background tab still counts as open.
- The workspace stops. This stops every session of the workspace, not only the buttons' sessions (see [Sessions agents start](#sessions-agents-start)). Stop scripts only run when the template gives the workspace time to shut down, for example `destroy_grace_seconds = 180` on a `docker_container` or `termination_grace_period_seconds` on a Kubernetes pod. Without it, sessions run until one of the other limits.
- Expo Simulators sees no activity for `simulator_max_idle_minutes` (10), or the session reaches `simulator_max_duration_minutes` (30).

The module tags each session with the workspace ID and agent name, and the buttons' sessions also with `coder-launcher`. When the workspace starts, it stops the buttons' sessions it no longer tracks, such as sessions left running after the home directory was reset. It leaves sessions that agents started alone.

Before it starts a session, the page checks that Metro is running and that devices can reach it without signing in to Coder, and explains what to change when they can't.
The project in `workdir` must be linked to an EAS project. Run `eas init` once to add `extra.eas.projectId` to the app config.
The buttons are always private to the workspace owner, because the embedded preview controls the device. Users the workspace is [shared](https://coder.com/docs/user-guides/shared-workspaces) with may reach owner apps, so sharing a workspace also lets them control its devices and start billed sessions.

`connect_app = false` leaves out the **Expo** button (`coder-expo connect` shows the same in any terminal), and `metro_app = false` leaves out the hidden **Expo Metro** app, which only the `coder` connection uses.

The buttons' slugs are `ios` and `android`. A subdomain app's host name is `<slug>--<agent>--<workspace>--<owner>` (some deployments add a suffix), and DNS allows 63 characters in it, so very long workspace and user names break the buttons. The plan shows a warning, and the start log names the host when it is too long.

### Sessions agents start

`eas` on `PATH` is a small wrapper around the pinned eas-cli. On every `eas simulator:start` in the workspace, including an agent's, it adds the workspace tag and the session limits (`simulator_max_duration_minutes`, `simulator_max_idle_minutes`) through `--import`; flags you pass win.
When the workspace stops, the stop script stops every running session with the workspace tag, and the sessions in `.env.eas-simulator` files under `workdir`, which also catches sessions started with `npx eas-cli` (those get no tag and no limits). Set `stop_sessions_on_stop = false` to leave sessions running.

### Sessions for background jobs

Set `simulator_autostart` to start a session when the workspace starts, with no one clicking a button: for an agent or a job that checks a change on a device, such as a pull request check.

```tf
module "expo" {
  source              = "registry.coder.com/coder-labs/expo/coder"
  version             = "0.1.0"
  agent_id            = coder_agent.main.id
  workdir             = "/home/coder/app"
  metro_connection    = "tunnel"
  start_metro         = true
  expo_token          = var.expo_token
  simulator_autostart = ["ios"]
}
```

Once Metro answers, the launcher starts one session per platform, with the app in Expo Go, the workspace tag, and the duration and idle limits. The start log says when it is ready:

```text
Expo Simulators: the ios session <id> started with the workspace for background jobs. Agents use it from /home/coder/app with eas simulator:exec (or 'coder-expo use ios' in another folder).
```

- eas writes the session's connection to `.env.eas-simulator` in `workdir`, so `eas simulator:exec` there drives that session. `coder-expo session` prints each session's platform, ID, and expo.dev page; `coder-expo use ios` points another folder at it.
- The `coder-expo` skill tells agents to use it instead of starting another one, and the `eas` wrapper says so when an agent starts a second session on that platform.
- When `simulators` has a button for the platform, the button shows the same session.
- It is not stopped for being unviewed: it runs until its idle or duration limit, until an agent stops it, or until the workspace stops.

`simulator_autostart` needs `start_metro = true` and `workdir`. A template can make it a parameter, so a person's workspace starts no session until they click a button, and a workspace for a background check starts one by itself.

### From the command line

For a project without custom native code, open it in Expo Go on a cloud iOS Simulator:

```sh
eas simulator:start --platform ios --expo-go \
  --open-url "$(coder-expo expo-go-url)" --max-duration-minutes 30
```

To load a development build instead, open the dev client link. `BUILD_ID` is the ID of an iOS simulator build with `developmentClient: true`:

```sh
eas simulator:start --platform ios --build-id "$BUILD_ID" \
  --open-url "$(coder-expo dev-client-url)"
```

The simulator runs in Expo's cloud, so it must reach Metro over the internet.
With the `coder` connection, that requires `share = "public"` and a Coder deployment that is reachable from the internet.
Otherwise, use the `tunnel` connection.

## AI agents

The module installs every skill from [expo/skills](https://github.com/expo/skills), with `eas-simulator`, for Coder Agents (`~/.coder/skills`), Claude Code (`~/.claude/skills`), and agents that read `~/.agents/skills`.
It adds a `coder-expo` skill that tells agents how this workspace is set up: the buttons, the `eas` wrapper and its limits, the Metro connection, and what stops a session.
With the skills, an agent can start a session, drive the app, and return screenshots.
Set `agent_skills` to a list of skill names to install fewer, or to `[]` to skip them.

The Expo MCP server goes to agents through outputs: `mcp_config` for the `mcp` input of the claude-code module, `codex_mcp_toml` for Codex, and `coder_agents_mcp_server`, the body an admin sends to `POST /api/v2/organizations/{organization}/mcp-servers` for Coder Agents. `write_mcp_json = true` adds it to `.mcp.json` in `workdir`.

```tf
module "claude_code" {
  source   = "registry.coder.com/coder/claude-code/coder"
  version  = "5.5.3"
  agent_id = coder_agent.main.id
  workdir  = "/home/coder/app"
  mcp      = module.expo.mcp_config
}
```

### Developing with Claude Code

With the claude-code module, the skills, and the Expo MCP server, Claude Code works on the app while it runs on a cloud device. Give Claude Code a dashboard button, as the claude-code README shows, and set `mcp_auth = "expo_token"` (experimental) so the Expo MCP server uses `EXPO_TOKEN` and asks no one to sign in:

```tf
module "claude_code" {
  source            = "registry.coder.com/coder/claude-code/coder"
  version           = "5.5.3"
  agent_id          = coder_agent.main.id
  workdir           = "/home/coder/app"
  enable_ai_gateway = true
  mcp               = module.expo.mcp_config
}

resource "coder_app" "claude" {
  agent_id     = coder_agent.main.id
  slug         = "claude"
  display_name = "Claude Code"
  icon         = "/icon/claude.svg"
  open_in      = "slim-window"
  command      = "cd /home/coder/app && exec $HOME/.local/bin/claude --permission-mode acceptEdits"
}
```

Open **iOS Simulator**, then **Claude Code**, and ask for a change ("make the title say Hello from Coder"). Claude Code edits the project in `workdir`, Metro sees the file change, and Fast Refresh updates the app on the cloud device. Metro runs in watch mode (the module never sets `CI=1`); Fast Refresh to Expo Go works over Expo's tunnel.

### Background verification of pull requests

A workspace with `simulator_autostart` is a place where an agent checks a change on a device with no person present:

1. The template has a parameter or a preset that sets `simulator_autostart = ["ios"]`.
2. An agent gets a workspace from it: [Coder Agents](https://coder.com/docs/coder-agents) (Coder Tasks was deprecated in v2.34 and is gone in v2.40), from the dashboard's **Agents** page or `POST /api/v2/chats`; or a CI job with `coder create` and `claude -p`.
3. The prompt says which branch to check and what to look for. The session is ready when the agent is; the agent checks out the branch in `workdir`, Metro reloads the app, and the agent takes screenshots with `eas simulator:exec npx --yes agent-device@latest screenshot`.
4. The agent stops the session (`eas simulator:stop`), and Expo adds the session's screen recording to its expo.dev page, which goes into the report. Stopping the workspace stops the session too.

The defaults are pinned: `eas_cli_version = "28.5.0"` and the skills archive at an `expo/skills` commit, so workspaces built on different days get the same tools, and an upstream change reaches them only when you raise the pins.

The `eas` CLI writes the session token to `.env.eas-simulator` in the project, so the module adds that file to the repository's `.git/info/exclude`, and to the user's global Git ignore file for projects elsewhere (`gitignore_global`).

## Restricted networks

The module runs as the workspace user and needs no root access.
When npm's global prefix isn't writable, it installs EAS CLI under `~/.coder-modules/coder-labs/expo/npm-global` and links `eas` onto the agent's `PATH`.

The module and the tools it starts contact these endpoints:

- At install: the npm registry for `eas-cli` (`registry.npmjs.org`, or `npm_registry`), `codeload.github.com` for the skills archive (or `agent_skills_archive_url`), and `api.expo.dev` for the token check.
- At runtime: `npx expo start` may fetch the `expo` package from npm when the project has none installed, `eas` calls `api.expo.dev`, and the `tunnel` connection uses Expo's tunnel service.
- For Expo Simulators: `eas` calls `api.expo.dev` to start and stop sessions, and the browser streams the device from `*.simulator.exposession.com`.
- For agents: `mcp.expo.dev` when they use the Expo MCP server.

For an air-gapped deployment, bake EAS CLI into the image and set `install_eas_cli = false`, set `agent_skills = []` or point `agent_skills_archive_url` at an internal copy, and use the `coder` or `local` connection.
Expo Simulators and Expo's tunnel need internet access.

```tf
module "expo" {
  source                   = "registry.coder.com/coder-labs/expo/coder"
  version                  = "0.1.0"
  agent_id                 = coder_agent.main.id
  workdir                  = "/home/coder/app"
  install_eas_cli          = false
  agent_skills_archive_url = "https://artifacts.example.com/expo/skills-main.tar.gz"
}
```

## Troubleshooting

Install and start logs are in `~/.coder-modules/coder-labs/expo/logs/`.

- `coder-expo url` fails with "needs a wildcard access URL": the deployment has no wildcard access URL. Set one, or use `metro_connection = "tunnel"`.
- Expo Go can't load the app: set `share = "public"`, and check that the phone can reach your Coder deployment.
- A simulator page says the page is served over `http`: the deployment needs an HTTPS wildcard access URL.
- A simulator button opens a blank page: the host name may be longer than 63 characters. Check the start log for a warning, and use a shorter workspace or user name.
- "Expo did not accept EXPO_TOKEN" in the install log: the token is wrong or expired, or the workspace cannot reach `api.expo.dev`.

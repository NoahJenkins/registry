---
display_name: Godot on Docker
description: Develop Godot games in the browser, with a streamed desktop, playtest links, and optional GPU
icon: ../../../../.icons/godot.svg
verified: false
tags: [docker, container, godot, gamedev, desktop, gpu]
---

# Godot on Docker

Provision Docker containers as [Coder workspaces](https://coder.com/docs/workspaces) for making games with [Godot](https://godotengine.org). The workspace clones a Git repository and opens the project in the Godot editor, on a desktop that [Selkies](https://registry.coder.com/modules/selkies-project/selkies) streams to the browser.

![The Godot editor running a game in a Coder workspace](../../.images/godot-editor.png)

The dashboard shows these buttons:

- **Godot** opens the editor, and reopens it if you closed it.
- **Publish Playtest** exports the game for the web. The first time, it offers to add a Web export preset to the project.
- **Playtest** opens the latest published build. Send its address to other people to let them play.

AI agents in the workspace get a skill for checking, running, and exporting Godot projects. See the [Godot module](https://registry.coder.com/modules/coder-labs/godot) for the details.

## Prerequisites

- Coder needs access to a Docker socket, as for the [Docker Containers](https://registry.coder.com/templates/coder/docker) template.
- The Coder deployment needs [HTTPS](https://coder.com/docs/admin/setup#tls--reverse-proxy), which the desktop stream requires, and a [wildcard access URL](https://coder.com/docs/admin/networking/wildcard-access-url), which the Playtest app requires. A deployment at `http://localhost` works for a trial, with `CODER_WILDCARD_ACCESS_URL=*.localhost:3000`.
- About 4 GB of memory for each running workspace.
- A workspace on an NVIDIA GPU needs the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) v1.20.1 or higher on the Docker host, with its `nvidia` runtime registered with Docker (`sudo nvidia-ctk runtime configure --runtime=docker`).

Without a GPU, Godot renders on the CPU. That is enough for 2D games, and for editing small 3D scenes, but 3D games run slowly.

## Private Repositories

Set up [external authentication](https://coder.com/docs/admin/external-auth) for your Git provider, and add a `coder_external_auth` data source to the template, so that the clone can use the user's own access.

## Architecture

This template provisions the following resources:

- Docker container from `ghcr.io/selkies-project/selkies/desktop:latest-ubuntu26.04` (ephemeral)
- Docker volume (persistent on `/home/ubuntu`)

When the workspace restarts, anything outside the home directory is reset to the image. Godot, its export templates, and published builds are in the home directory, and take about 300 MB.

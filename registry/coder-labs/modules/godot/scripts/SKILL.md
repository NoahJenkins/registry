---
name: godot
description: Work on Godot 4 game projects in this workspace from the command line. Use when asked to create, change, run, test, debug, screenshot, export, or publish a Godot game, or when the project has a project.godot file.
---

# Godot in this workspace

`godot` is on PATH. Always pass `--path <project>`, the directory with `project.godot`. Add `--headless` unless you need pixels.

## Check your work

After you add or change scripts, scenes, or assets, run:

```bash
godot-check "$PROJECT"
```

It imports the project, compiles every script outside `addons/`, prints the errors, and exits with a non-zero status if there are any. Use it instead of `godot --import`, which does not report broken scripts, and `godot --check-only`, which rejects scripts that use autoloads.

Run the game for a fixed number of frames and read its errors:

```bash
godot --headless --path "$PROJECT" --quit-after 300
```

Godot exits with status 0 even after script errors, so search the output for `SCRIPT ERROR`. If the project has GUT (`addons/gut`) or gdUnit4 (`addons/gdUnit4`), run its tests with that addon's command line runner.

## See the game

`godot-desktop <arguments>` runs Godot on the workspace's desktop, which the user can watch in the browser. It fails if the workspace has no desktop. To look at the game yourself, write frames as PNG files, then open the last one:

```bash
mkdir -p /tmp/frames
godot-desktop --path "$PROJECT" --write-movie /tmp/frames/f.png --fixed-fps 10 --quit-after 30
```

`godot-desktop` without arguments opens the editor for the user.

## Export and publish

Exports use a preset from `export_presets.cfg` and need export templates for the platform. Create the output directory first, outside the project:

```bash
mkdir -p ~/build
godot --headless --path "$PROJECT" --export-release "Linux" ~/build/game.x86_64
```

If the export says `No export template found`, the workspace may still be downloading the templates: read `~/.coder-modules/coder-labs/godot/logs/export-templates.log`.

If the `godot-playtest` command exists, it exports the project for the web, publishes it to the workspace's Playtest app, and prints the link. Players see the new build when they reload. Publish only when the user asks for it: other people may have the link.

## Edit files safely

- The editor may be open on the same project. It reloads files changed on disk, but the user can have unsaved changes, so ask before you edit a scene they are working on.
- Do not edit `.godot/`; it is a generated cache. Commit `.import` and `.uid` files.
- In `.tscn` and `.tres` files, keep `uid=` values and resource ids as they are.
- Do not open the project with another Godot version. That can upgrade its files.

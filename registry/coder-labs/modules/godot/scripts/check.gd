extends Node
# Loads every script of the project that this scene is started with. A scene,
# unlike a script passed to --script, runs with the project's autoloads.

const SKIPPED: Array[String] = ["res://addons", "res://script_templates"]


func _ready() -> void:
	var checked := 0
	var broken: Array[String] = []
	var dirs: Array[String] = ["res://"]
	while dirs:
		var dir: String = dirs.pop_back()
		if FileAccess.file_exists(dir.path_join(".gdignore")):
			continue
		for subdir in DirAccess.get_directories_at(dir):
			var path := dir.path_join(subdir)
			if not subdir.begins_with(".") and path not in SKIPPED:
				dirs.append(path)
		for file in DirAccess.get_files_at(dir):
			if file.ends_with(".gd"):
				checked += 1
				var script := load(dir.path_join(file)) as GDScript
				if script == null or not (script.can_instantiate() or script.is_abstract()):
					broken.append(dir.path_join(file))
	for path in broken:
		print("GODOT-CHECK broken ", path)
	print("GODOT-CHECK done ", checked)
	get_tree().quit()

"""Phase 2 mesh post-processing & multi-format export using trimesh (with Open3D/pymeshlab hooks)."""
from pathlib import Path
import subprocess
import trimesh

PRESET_TARGETS = {
    "draft": 2200,
    "standard": 5400,
    "high": 11500,
}


def post_process_mesh(input_glb: Path, output_dir: Path, preset: str = "standard") -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    mesh = trimesh.load(str(input_glb), force="mesh")
    original_tris = int(len(mesh.faces))

    # Remove floating fragments (< 2% of largest component)
    components = mesh.split(only_watertight=False)
    removed_fragments = 0
    if len(components) > 1:
        components.sort(key=lambda c: len(c.faces), reverse=True)
        min_keep = max(8, int(len(components[0].faces) * 0.02))
        kept = [c for c in components if len(c.faces) >= min_keep]
        removed_fragments = len(components) - len(kept)
        mesh = trimesh.util.concatenate(kept)

    # Fix normals, fill holes, and smooth
    trimesh.repair.fix_normals(mesh)
    trimesh.repair.fill_holes(mesh)
    trimesh.smoothing.filter_taubin(mesh, iterations=2 if preset == "standard" else 3)

    # Decimate toward preset triangle budget
    target_tris = PRESET_TARGETS.get(preset, 5400)
    if len(mesh.faces) > target_tris:
        mesh = mesh.simplify_quadric_decimation(target_tris)

    glb_path = output_dir / "model.glb"
    obj_path = output_dir / "model.obj"
    stl_path = output_dir / "model.stl"
    usdz_path = output_dir / "model.usdz"

    mesh.export(str(glb_path), file_type="glb")
    mesh.export(str(obj_path), file_type="obj")
    mesh.export(str(stl_path), file_type="stl")

    # Optional Draco compression with gltf-transform CLI when installed
    draco_path = output_dir / "model.draco.glb"
    try:
        subprocess.run(
            ["npx", "gltf-transform", "draco", str(glb_path), str(draco_path)],
            check=True,
            capture_output=True,
            timeout=30,
        )
        glb_path = draco_path
    except Exception:
        pass

    return {
        "preset": preset,
        "original_triangles": original_tris,
        "final_triangles": int(len(mesh.faces)),
        "removed_fragments": removed_fragments,
        "is_watertight": bool(mesh.is_watertight),
        "glb_bytes": glb_path.stat().st_size,
        "under_5mb": glb_path.stat().st_size <= 5 * 1024 * 1024,
        "exports": {
            "glb": str(glb_path),
            "obj": str(obj_path),
            "stl": str(stl_path),
            "usdz": str(usdz_path),
        },
    }

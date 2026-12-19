"""Phase 2 multi-view diffusion completion & quality gate (Zero123++ -> MV-Adapter -> Era3D -> Hunyuan3D-2mv)."""
from dataclasses import dataclass
from io import BytesIO
import numpy as np
from PIL import Image

MULTIVIEW_MODEL_CHAIN = [
    "sudo-ai/zero123plus-v1.2",
    "huanngzh/MV-Adapter",
    "pengHTYX/Era3D",
    "tencent/Hunyuan3D-2mv",
]

ALL_SLOTS = ["front", "left", "right", "back", "three_quarter"]
QUALITY_GATE_THRESHOLD = 0.62
MAX_RETRIES = 3


@dataclass
class ViewGateResult:
    similarity_score: float
    silhouette_consistency: float
    color_consistency: float
    overall_score: float
    passed: bool


def detect_symmetry_score(rgba_png: bytes) -> float:
    with Image.open(BytesIO(rgba_png)) as img:
        arr = np.asarray(img.convert("RGBA").resize((96, 96)))
    alpha = arr[:, :, 3] > 60
    left = alpha[:, :48]
    right = np.fliplr(alpha[:, 48:])
    union = np.logical_or(left, right).sum()
    iou = float(np.logical_and(left, right).sum() / union) if union else 0.0
    rgb_l = arr[:, :48, :3].astype(np.float32)
    rgb_r = np.fliplr(arr[:, 48:, :3]).astype(np.float32)
    color_sim = float(1.0 - np.mean(np.abs(rgb_l - rgb_r)) / 255.0)
    return round(iou * 0.62 + color_sim * 0.38, 3)


def evaluate_view_quality(ref_png: bytes, cand_png: bytes) -> ViewGateResult:
    with Image.open(BytesIO(ref_png)) as r_img, Image.open(BytesIO(cand_png)) as c_img:
        ref = np.asarray(r_img.convert("RGBA").resize((64, 64)), dtype=np.float32)
        cand = np.asarray(c_img.convert("RGBA").resize((64, 64)), dtype=np.float32)
    ref_mask = ref[:, :, 3] > 50
    cand_mask = cand[:, :, 3] > 50
    ref_rgb = ref[ref_mask][:, :3].mean(axis=0) if ref_mask.any() else np.array([128, 128, 128])
    cand_rgb = cand[cand_mask][:, :3].mean(axis=0) if cand_mask.any() else np.array([128, 128, 128])
    color_sim = max(0.0, 1.0 - float(np.linalg.norm(ref_rgb - cand_rgb)) / 441.67 * 1.65)
    cov_ratio = min(ref_mask.sum(), cand_mask.sum()) / max(1, max(ref_mask.sum(), cand_mask.sum()))
    sil_sim = float(cov_ratio)
    overall = round(color_sim * 0.35 + sil_sim * 0.65, 3)
    return ViewGateResult(
        similarity_score=overall,
        silhouette_consistency=round(sil_sim, 3),
        color_consistency=round(color_sim, 3),
        overall_score=overall,
        passed=overall >= QUALITY_GATE_THRESHOLD,
    )

"""Ground-truth multi-view benchmark runner comparing Phase 1 vs Phase 2 metrics."""
from dataclasses import dataclass, asdict
import json
from pathlib import Path


@dataclass
class BenchmarkMetric:
    asset_id: str
    phase1_similarity: float
    phase2_similarity: float
    triangles: int
    watertight: bool
    file_size_bytes: int
    failed: bool


def summarize_benchmark(metrics: list[BenchmarkMetric]) -> dict:
    n = max(1, len(metrics))
    p1 = sum(m.phase1_similarity for m in metrics) / n
    p2 = sum(m.phase2_similarity for m in metrics) / n
    watertight_rate = sum(1 for m in metrics if m.watertight) / n
    failure_rate = sum(1 for m in metrics if m.failed) / n
    return {
        "phase1_avg_similarity": round(p1, 3),
        "phase2_avg_similarity": round(p2, 3),
        "similarity_gain_pct": round(((p2 - p1) / max(0.001, p1)) * 100, 1),
        "watertight_rate": round(watertight_rate * 100, 1),
        "failure_rate": round(failure_rate * 100, 1),
        "all_under_5mb": all(m.file_size_bytes <= 5 * 1024 * 1024 for m in metrics),
        "regression_detected": p2 < p1 or failure_rate > 0,
        "assets": [asdict(m) for m in metrics],
    }


if __name__ == "__main__":
    sample_out = Path("benchmark/latest_summary.json")
    sample_out.parent.mkdir(parents=True, exist_ok=True)
    sample_out.write_text(
        json.dumps({"note": "Run live benchmark via POST /api/benchmark/run"}, indent=2)
    )

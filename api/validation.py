from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import numpy as np
from PIL import Image, UnidentifiedImageError

ALLOWED_MIME_TYPES = {"image/png", "image/jpeg", "image/webp"}
ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
MIN_VALID_DIMENSION = 64
LOW_RESOLUTION_THRESHOLD = 512
VERY_LOW_RESOLUTION_THRESHOLD = 256
BLUR_VARIANCE_THRESHOLD = 90.0


@dataclass
class ValidationErrorResult:
    error_code: str
    message: str
    http_status: int = 400


@dataclass
class ValidationWarning:
    code: str
    message: str


@dataclass
class ImageInspection:
    width: int
    height: int
    fmt: str
    size_bytes: int
    sharpness_score: float
    warnings: list[ValidationWarning]


def detect_magic_format(data: bytes) -> str | None:
    if len(data) < 12:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def compute_laplacian_variance(gray: np.ndarray) -> float:
    if gray.ndim != 2 or gray.shape[0] < 3 or gray.shape[1] < 3:
        return 0.0
    g = gray.astype(np.float32)
    lap = (
        g[:-2, 1:-1]
        + g[2:, 1:-1]
        + g[1:-1, :-2]
        + g[1:-1, 2:]
        - 4.0 * g[1:-1, 1:-1]
    )
    return round(float(np.var(lap)), 2)


def validate_upload(
    filename: str,
    content_type: str,
    data: bytes,
    max_bytes: int,
) -> tuple[ImageInspection | None, ValidationErrorResult | None]:
    if not data:
        return None, ValidationErrorResult("INVALID_FILE", "The uploaded file is empty.")

    if len(data) > max_bytes:
        actual_mb = len(data) / (1024 * 1024)
        max_mb = max_bytes / (1024 * 1024)
        return None, ValidationErrorResult(
            "FILE_TOO_LARGE",
            f"File is {actual_mb:.1f} MB, which exceeds the {max_mb:.0f} MB limit.",
            http_status=413,
        )

    ext = Path(filename or "").suffix.lower()
    mime = (content_type or "").lower().strip()
    if mime not in ALLOWED_MIME_TYPES and ext not in ALLOWED_EXTENSIONS:
        return None, ValidationErrorResult(
            "INVALID_FILE",
            f"Unsupported file type ({ext or mime or 'unknown'}). Upload PNG, JPEG, or WebP.",
        )

    fmt = detect_magic_format(data)
    if fmt is None:
        return None, ValidationErrorResult(
            "INVALID_FILE",
            "Invalid or corrupted image header. Upload a valid PNG, JPEG, or WebP image.",
        )

    try:
        with Image.open(BytesIO(data)) as img:
            img.verify()
        with Image.open(BytesIO(data)) as img:
            width, height = img.size
            gray_img = img.convert("L")
            gray_img.thumbnail((256, 256))
            sharpness = compute_laplacian_variance(np.asarray(gray_img))
    except (UnidentifiedImageError, OSError, ValueError):
        return None, ValidationErrorResult(
            "INVALID_FILE",
            "Unable to decode image contents. Please upload an uncorrupted image.",
        )

    if width < MIN_VALID_DIMENSION or height < MIN_VALID_DIMENSION:
        return None, ValidationErrorResult(
            "INVALID_FILE",
            f"Image dimensions ({width}x{height}) are too small. Minimum is {MIN_VALID_DIMENSION}x{MIN_VALID_DIMENSION}px.",
        )

    warnings: list[ValidationWarning] = []
    min_side = min(width, height)
    if min_side < VERY_LOW_RESOLUTION_THRESHOLD:
        warnings.append(
            ValidationWarning(
                code="VERY_LOW_RESOLUTION",
                message=f"Low resolution ({width}x{height}px). Prefer at least 512x512px.",
            )
        )
    elif min_side < LOW_RESOLUTION_THRESHOLD:
        warnings.append(
            ValidationWarning(
                code="LOW_RESOLUTION",
                message=f"Moderate resolution ({width}x{height}px). 512px or wider gives crisper meshes.",
            )
        )

    if 0 < sharpness < BLUR_VARIANCE_THRESHOLD:
        warnings.append(
            ValidationWarning(
                code="BLURRY_IMAGE",
                message=f"Soft or blurry image detected (sharpness {sharpness:.0f}).",
            )
        )

    return (
        ImageInspection(
            width=width,
            height=height,
            fmt=fmt,
            size_bytes=len(data),
            sharpness_score=sharpness,
            warnings=warnings,
        ),
        None,
    )

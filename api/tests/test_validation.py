from io import BytesIO
from PIL import Image, ImageFilter
from api.validation import validate_upload


def _make_png(width: int = 512, height: int = 512, blur: bool = False) -> bytes:
    img = Image.new("RGB", (width, height), (235, 238, 242))
    # Draw sharp high-contrast geometric subject
    for x in range(width // 4, (width * 3) // 4):
        for y in range(height // 4, (height * 3) // 4):
            if (x // 24 + y // 24) % 2 == 0:
                img.putpixel((x, y), (25, 30, 45))
            else:
                img.putpixel((x, y), (185, 110, 60))
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(radius=9))
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_rejects_invalid_extension():
    _, err = validate_upload("malware.exe", "application/octet-stream", b"MZ\x90\x00" * 10, 10_000_000)
    assert err is not None
    assert err.error_code == "INVALID_FILE"


def test_rejects_spoofed_png_header():
    _, err = validate_upload("fake.png", "image/png", b"not actually a png file", 10_000_000)
    assert err is not None
    assert err.error_code == "INVALID_FILE"


def test_rejects_oversized_file():
    png = _make_png(128, 128)
    _, err = validate_upload("big.png", "image/png", png, max_bytes=100)
    assert err is not None
    assert err.error_code == "FILE_TOO_LARGE"
    assert err.http_status == 413


def test_warns_low_resolution_and_blur():
    png = _make_png(200, 200, blur=True)
    inspection, err = validate_upload("small_blurry.png", "image/png", png, 10_000_000)
    assert err is None
    assert inspection is not None
    codes = {w.code for w in inspection.warnings}
    assert "VERY_LOW_RESOLUTION" in codes
    assert "BLURRY_IMAGE" in codes

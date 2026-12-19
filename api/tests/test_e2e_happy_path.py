from io import BytesIO
import time
from unittest.mock import patch
from fastapi.testclient import TestClient
from PIL import Image
from api.main import create_app

FAKE_GLB = b"glTF\x02\x00\x00\x00\x14\x00\x00\x00\x00\x00\x00\x00JSON"


def _make_sample_png() -> bytes:
    img = Image.new("RGB", (512, 512), (240, 240, 245))
    for x in range(160, 352):
        for y in range(120, 400):
            img.putpixel((x, y), (40, 75, 130))
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_e2e_happy_path_mocked_model():
    def mock_model(_space: str, _cutout: bytes, _token: str | None) -> bytes:
        return FAKE_GLB

    with patch("api.queue_manager.remove_background", side_effect=lambda data: data):
        app = create_app(model_caller=mock_model)
        client = TestClient(app)
        png = _make_sample_png()

        resp = client.post(
            "/jobs",
            files={"image": ("sample.png", png, "image/png")},
            headers={"x-user-id": "test_user_1"},
        )
        assert resp.status_code == 202
        job_id = resp.json()["jobId"]

        final = None
        for _ in range(40):
            poll = client.get(f"/jobs/{job_id}")
            assert poll.status_code == 200
            data = poll.json()
            if data["status"] in ("done", "failed"):
                final = data
                break
            time.sleep(0.05)

        assert final is not None
        assert final["status"] == "done"
        assert final["progress"] == 100
        assert final["bg_removed_url"] is not None
        assert final["result_url"] is not None
        glb_resp = client.get(final["result_url"])
        assert glb_resp.status_code == 200
        assert glb_resp.content[:4] == b"glTF"

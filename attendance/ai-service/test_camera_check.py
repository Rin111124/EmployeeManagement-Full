import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import numpy as np
from fastapi import HTTPException

import camera_check


@patch("builtins.print", new=lambda *args, **kwargs: None)
class CameraCheckTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.engine = SimpleNamespace(LIVENESS_ENABLED=True, _pad_session=object(),
                                      _extract_face_and_liveness=AsyncMock())
        self.frame = np.zeros((100, 100, 3), dtype=np.uint8)

    async def test_exit_or_missing_pad_does_not_open_camera(self):
        with patch.object(camera_check.cv2, "VideoCapture") as camera, patch("builtins.input", return_value="q"):
            await camera_check.trials(self.engine, 0, "live", 1)
            self.engine._pad_session = None
            with self.assertRaises(RuntimeError):
                await camera_check.trials(self.engine, 0, "live", 1)
            camera.assert_not_called()

    async def test_counts_invalid_separately_and_releases_camera(self):
        self.engine._extract_face_and_liveness.side_effect = [
            (None, {"method": "rgb-pad-model", "is_live": live}, None, None)
            for live in (True, False)
        ] + [HTTPException(422, "quality")]
        camera = Mock()
        camera.read.return_value = True, self.frame
        with patch.object(camera_check.cv2, "VideoCapture", return_value=camera), patch("builtins.input", return_value=""):
            counts = await camera_check.trials(self.engine, 0, "print", 3)
        self.assertEqual(counts, {"accepted": 1, "rejected": 1, "invalid": 1})
        self.assertEqual(camera.release.call_count, 3)
        for call in self.engine._extract_face_and_liveness.call_args_list:
            self.assertTrue(call.args[0].file.closed)

    async def test_capture_and_inference_errors_are_not_successful_rejections(self):
        camera = Mock()
        camera.read.return_value = False, None
        with patch.object(camera_check.cv2, "VideoCapture", return_value=camera):
            with self.assertRaises(RuntimeError):
                camera_check.capture(0)
        camera.release.assert_called_once()
        self.engine._extract_face_and_liveness.side_effect = HTTPException(503, "unavailable")
        with self.assertRaises(HTTPException):
            await camera_check.evaluate(self.engine, self.frame)

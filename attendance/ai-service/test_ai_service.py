import os
import io
import unittest
from fastapi.testclient import TestClient
import main
from main import app, MAX_IMAGE_BYTES

api_key = os.environ.get("AI_API_KEY", getattr(main, "_AI_API_KEY", ""))
client = TestClient(app, headers={"x-api-key": api_key} if api_key else None)

class TestAIService(unittest.TestCase):
    def test_root_health_check(self):
        response = client.get("/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["status"], "operational")
        self.assertIn("InsightFace", data["model"])

    def test_compute_match_empty_candidates(self):
        payload = {
            "query_embedding": [0.0] * 512,
            "candidates": [],
            "threshold": 0.82
        }
        response = client.post("/compute-match", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertFalse(data["success"])
        self.assertIn("No candidates", data["message"])

    def test_compute_match_invalid_query_dimension(self):
        payload = {
            "query_embedding": [0.0] * 128,  # invalid dimension (must be 512)
            "candidates": [{"id": "emp-1", "embedding": [0.0] * 512}],
            "threshold": 0.82
        }
        response = client.post("/compute-match", json=payload)
        self.assertEqual(response.status_code, 400)
        self.assertIn("512 values", response.json()["detail"])

    def test_compute_match_malformed_candidate(self):
        payload = {
            "query_embedding": [0.1] * 512,
            "candidates": [{"id": "emp-1"}],  # missing embedding
            "threshold": 0.82
        }
        response = client.post("/compute-match", json=payload)
        self.assertEqual(response.status_code, 400)

    def test_compute_match_exact_vector_match(self):
        # Normalized unit vector
        unit_vec = [1.0 / (512 ** 0.5)] * 512
        payload = {
            "query_embedding": unit_vec,
            "candidates": [
                {"id": "emp-wrong", "embedding": [-v for v in unit_vec]},
                {"id": "emp-target", "embedding": unit_vec},
            ],
            "threshold": 0.80
        }
        response = client.post("/compute-match", json=payload)
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertTrue(data["success"])
        self.assertTrue(data["match_found"])
        self.assertEqual(data["match"]["id"], "emp-target")
        self.assertAlmostEqual(data["match"]["score"], 1.0, places=4)

    def test_extract_features_unsupported_extension(self):
        files = {
            "file": ("malicious.exe", io.BytesIO(b"executable content"), "application/octet-stream")
        }
        response = client.post("/extract-features", files=files)
        self.assertEqual(response.status_code, 415)

    def test_extract_features_empty_file(self):
        files = {
            "file": ("empty.jpg", io.BytesIO(b""), "image/jpeg")
        }
        response = client.post("/extract-features", files=files)
        self.assertEqual(response.status_code, 400)

    def test_extract_features_corrupt_image(self):
        files = {
            "file": ("corrupt.jpg", io.BytesIO(b"not an image"), "image/jpeg")
        }
        response = client.post("/extract-features", files=files)
        self.assertEqual(response.status_code, 422)

    def test_extract_features_oversized_file(self):
        # Oversized fake JPEG payload
        oversized = io.BytesIO(b"X" * (MAX_IMAGE_BYTES + 1024))
        files = {
            "file": ("huge.jpg", oversized, "image/jpeg")
        }
        response = client.post("/extract-features", files=files)
        self.assertEqual(response.status_code, 413)

    def test_health_diagnostic_endpoint(self):
        response = client.get("/health")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("status", data)
        self.assertEqual(data["service"], "attendance-ai-engine")
        self.assertIn("face_engine", data)
        self.assertEqual(data["face_engine"]["status"], "ready")
        self.assertIn("liveness_pad", data)
        self.assertTrue(data["liveness_pad"]["enabled"])

    def test_liveness_heuristic_texture_eval(self):
        import numpy as np
        import main
        from main import evaluate_face_liveness

        class MockFace:
            def __init__(self):
                self.bbox = [20, 20, 120, 120]
                self.det_score = 0.95

        # Test heuristic when PAD model session is bypassed
        old_session = main._pad_session
        try:
            main._pad_session = None
            img = np.random.randint(80, 180, (150, 150, 3), dtype=np.uint8)
            result = evaluate_face_liveness(img, MockFace())
            self.assertIn("is_live", result)
            self.assertIn("score", result)
            self.assertGreaterEqual(result["score"], 0.60)
            self.assertEqual(result["method"], "heuristic-texture-color")
        finally:
            main._pad_session = old_session

    def test_liveness_onnx_pad_model_inference(self):
        import numpy as np
        import main
        from main import evaluate_face_liveness

        class MockFace:
            def __init__(self):
                self.bbox = [20, 20, 120, 120]
                self.det_score = 0.95

        if main._pad_session is not None:
            # 1. Flat screen / uniform display attack must be detected and rejected
            flat_img = np.full((150, 150, 3), 128, dtype=np.uint8)
            result = evaluate_face_liveness(flat_img, MockFace())
            self.assertFalse(result["is_live"])
            self.assertLess(result["score"], 0.50)
            self.assertEqual(result["method"], "rgb-pad-model")
            self.assertIn("details", result)
            self.assertIn("p_replay", result["details"])

            # 2. Mock genuine face response from ONNX session
            class MockSession:
                def get_inputs(self):
                    class Inp:
                        name = "input"
                        shape = [1, 3, 80, 80]
                    return [Inp()]
                def run(self, _, __):
                    # Logits where index 1 (live) has highest value
                    return [np.array([[-2.0, 3.5, -1.5]], dtype=np.float32)]

            old_sess = main._pad_session
            try:
                main._pad_session = MockSession()
                test_img = np.random.randint(80, 180, (150, 150, 3), dtype=np.uint8)
                mock_res = evaluate_face_liveness(test_img, MockFace())
                self.assertTrue(mock_res["is_live"])
                self.assertGreaterEqual(mock_res["score"], 0.70)
                self.assertGreaterEqual(mock_res["details"]["p_live"], 0.90)
            finally:
                main._pad_session = old_sess

    def test_liveness_screen_recapture_or_blur_spoof(self):
        import numpy as np
        from main import evaluate_face_liveness

        class MockFace:
            def __init__(self):
                self.bbox = [10, 10, 90, 90]
                self.det_score = 0.40

        # Uniform flat image (flat display re-photograph / low variance)
        img = np.full((120, 120, 3), 128, dtype=np.uint8)
        result = evaluate_face_liveness(img, MockFace())
        self.assertFalse(result["is_live"])
        self.assertLess(result["score"], 0.50)

    def test_liveness_invalid_tiny_crop(self):
        import numpy as np
        from main import evaluate_face_liveness

        class MockFace:
            def __init__(self):
                self.bbox = [5, 5, 15, 15] # 10x10 < 20x20
                self.det_score = 0.50

        img = np.zeros((50, 50, 3), dtype=np.uint8)
        result = evaluate_face_liveness(img, MockFace())
        self.assertFalse(result["is_live"])
        self.assertEqual(result["method"], "invalid-crop")

    def test_liveness_disabled_returns_true(self):
        import numpy as np
        import main
        from main import evaluate_face_liveness

        class MockFace:
            def __init__(self):
                self.bbox = [20, 20, 120, 120]
                self.det_score = 0.95

        old_enabled = main.LIVENESS_ENABLED
        try:
            main.LIVENESS_ENABLED = False
            img = np.zeros((150, 150, 3), dtype=np.uint8)
            result = evaluate_face_liveness(img, MockFace())
            self.assertTrue(result["is_live"])
            self.assertEqual(result["score"], 1.0)
            self.assertEqual(result["method"], "disabled")
        finally:
            main.LIVENESS_ENABLED = old_enabled

    def test_extract_features_multiframe_mismatch(self):
        # Corrupt/invalid secondary image produces 422
        files = {
            "file": ("frame1.jpg", io.BytesIO(b"not-an-image"), "image/jpeg"),
            "secondary_file": ("frame2.jpg", io.BytesIO(b"not-an-image-2"), "image/jpeg")
        }
        response = client.post("/extract-features", files=files)
        self.assertEqual(response.status_code, 422)

    def test_illumination_diagnostics(self):
        import numpy as np
        from main import evaluate_face_liveness

        class MockFace:
            def __init__(self):
                self.bbox = [20, 20, 100, 100]
                self.det_score = 0.90

        # Dark image -> is_low_light should be True
        dark_img = np.full((120, 120, 3), 25, dtype=np.uint8)
        res_dark = evaluate_face_liveness(dark_img, MockFace())
        self.assertIn("details", res_dark)
        self.assertTrue(res_dark["details"]["lighting"]["is_low_light"])
        self.assertFalse(res_dark["details"]["lighting"]["is_glare"])

        # Bright image -> is_glare should be True
        glare_img = np.full((120, 120, 3), 240, dtype=np.uint8)
        res_glare = evaluate_face_liveness(glare_img, MockFace())
        self.assertTrue(res_glare["details"]["lighting"]["is_glare"])

    def test_head_pose_and_distance_estimation(self):
        import numpy as np
        from main import evaluate_face_liveness, _calculate_face_yaw_pitch

        class MockFaceWithLandmarks:
            def __init__(self):
                self.bbox = [50, 50, 150, 150]
                self.det_score = 0.92
                # 5 landmarks: right eye, left eye, nose, right mouth, left mouth
                self.kps = np.array([
                    [75.0, 80.0],
                    [125.0, 80.0],
                    [100.0, 110.0],
                    [80.0, 135.0],
                    [120.0, 135.0]
                ], dtype=np.float32)

        test_img = np.full((250, 250, 3), 130, dtype=np.uint8)
        res = evaluate_face_liveness(test_img, MockFaceWithLandmarks())
        self.assertIn("pose", res["details"])
        pose = res["details"]["pose"]
        self.assertEqual(pose["distance"], "optimal")
        self.assertAlmostEqual(pose["yaw_deg"], 0.0, delta=2.0)
        self.assertAlmostEqual(pose["roll_deg"], 0.0, delta=2.0)

    def test_active_action_verification(self):
        import numpy as np
        from main import _verify_active_challenge

        class MockFaceTurn1:
            def __init__(self):
                self.kps = np.array([[80.0, 80.0], [120.0, 80.0], [100.0, 100.0], [85.0, 120.0], [115.0, 120.0]])

        class MockFaceTurn2:
            def __init__(self):
                # Nose shifted right (indicating head turn)
                self.kps = np.array([[80.0, 80.0], [120.0, 80.0], [112.0, 100.0], [85.0, 120.0], [115.0, 120.0]])

        dummy_img = np.zeros((150, 150, 3), dtype=np.uint8)
        ver, metric, reason = _verify_active_challenge(MockFaceTurn1(), dummy_img, MockFaceTurn2(), dummy_img, "turn_left")
        self.assertTrue(ver)
        self.assertGreaterEqual(abs(metric), 7.0)

        # Nodding
        class MockFaceNod2:
            def __init__(self):
                # Nose moved downwards (nod)
                self.kps = np.array([[80.0, 80.0], [120.0, 80.0], [100.0, 115.0], [85.0, 120.0], [115.0, 120.0]])

        ver_nod, metric_nod, reason_nod = _verify_active_challenge(MockFaceTurn1(), dummy_img, MockFaceNod2(), dummy_img, "nod")
        self.assertTrue(ver_nod)
        self.assertGreaterEqual(abs(metric_nod), 5.0)

    def test_ai_rate_limiter_ip_and_global_bounds(self):
        import asyncio
        import time
        from fastapi import HTTPException
        import main

        class MockClient:
            def __init__(self, host):
                self.host = host

        class MockReq:
            def __init__(self, host="127.0.0.1"):
                self.client = MockClient(host)

        # Backup state
        orig_requests = main.AI_RATE_LIMIT_REQUESTS
        orig_global = main.AI_GLOBAL_RATE_LIMIT_REQUESTS
        orig_max_entries = main.AI_RATE_LIMIT_MAX_ENTRIES
        main._request_history.clear()
        main._global_request_history.clear()

        try:
            main.AI_RATE_LIMIT_REQUESTS = 3
            main.AI_GLOBAL_RATE_LIMIT_REQUESTS = 5
            req = MockReq("192.168.1.100")

            # 3 requests succeed
            asyncio.run(main._check_rate_limit(req, "dev-1"))
            asyncio.run(main._check_rate_limit(req, "dev-1"))
            asyncio.run(main._check_rate_limit(req, "dev-1"))

            # 4th request from same IP with different device ID must be blocked (anti-spoofing)
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(main._check_rate_limit(req, "dev-spoofed-random"))
            self.assertEqual(ctx.exception.status_code, 429)
            self.assertIn("Rate limit exceeded for IP", ctx.exception.detail)

            # Different IP can still request until global limit (5) is reached
            req2 = MockReq("192.168.1.101")
            asyncio.run(main._check_rate_limit(req2, "dev-2"))
            asyncio.run(main._check_rate_limit(req2, "dev-2"))

            # Now total global = 5. Next request from any IP must hit global limit
            req3 = MockReq("192.168.1.102")
            with self.assertRaises(HTTPException) as ctx_global:
                asyncio.run(main._check_rate_limit(req3, "dev-3"))
            self.assertEqual(ctx_global.exception.status_code, 429)
            self.assertIn("Global AI inference rate limit exceeded", ctx_global.exception.detail)

            # Test dictionary bounds pruning
            main.AI_RATE_LIMIT_MAX_ENTRIES = 2
            main._prune_expired_history(time.time(), time.time() - 3600)
            self.assertLessEqual(len(main._request_history), 2)
        finally:
            main.AI_RATE_LIMIT_REQUESTS = orig_requests
            main.AI_GLOBAL_RATE_LIMIT_REQUESTS = orig_global
            main.AI_RATE_LIMIT_MAX_ENTRIES = orig_max_entries
            main._request_history.clear()
            main._global_request_history.clear()

if __name__ == "__main__":
    unittest.main()



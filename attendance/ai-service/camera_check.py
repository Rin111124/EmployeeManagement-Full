"""Local, operator-triggered PAD trials. No HTTP calls, image files or attendance events."""

import argparse
import asyncio
import io
import time
from pathlib import Path

import cv2
from fastapi import HTTPException, UploadFile
from starlette.datastructures import Headers


def check_model(engine):
    if not engine.LIVENESS_ENABLED or engine._pad_session is None:
        raise RuntimeError("Cần mô hình ONNX PAD đang hoạt động để thử camera.")


async def evaluate(engine, frame):
    check_model(engine)
    ok, jpeg = cv2.imencode(".jpg", frame)
    if not ok:
        raise RuntimeError("Không mã hóa được khung hình.")
    with io.BytesIO(jpeg.tobytes()) as buffer:
        upload = UploadFile(file=buffer, filename="trial.jpg",
                            headers=Headers({"content-type": "image/jpeg"}))
        # Use the same face, quality and liveness checks as /extract-features.
        # No identity comparison, signed evidence or attendance API is needed.
        try:
            _, pad, _, _ = await engine._extract_face_and_liveness(upload)
        except HTTPException as error:
            if error.status_code != 422:
                raise
            return "invalid"
    if pad.get("method") != "rgb-pad-model":
        raise RuntimeError("Mô hình PAD chưa sẵn sàng.")
    return "accepted" if pad["is_live"] else "rejected"


def capture(index):
    camera = cv2.VideoCapture(index)
    try:
        if not camera.isOpened():
            raise RuntimeError("Không mở được camera. Kiểm tra quyền camera và chỉ số thiết bị.")
        # Discard the first few frames while the camera adjusts exposure.
        for _ in range(6):
            ok, frame = camera.read()
            if not ok or frame is None:
                raise RuntimeError("Không đọc được hình ảnh từ camera.")
        return frame
    finally:
        camera.release()


async def trials(engine, index, scenario, count):
    check_model(engine)
    results = {"accepted": 0, "rejected": 0, "invalid": 0}
    for number in range(1, count + 1):
        answer = input(f"Lượt {number}/{count} ({scenario}). Enter để chụp, q để dừng > ")
        if answer.strip():
            break
        start = time.monotonic()
        outcome = await evaluate(engine, capture(index))
        results[outcome] += 1
        print(f"{outcome} · {time.monotonic() - start:.2f} s")
    valid = results["accepted"] + results["rejected"]
    errors = results["rejected" if scenario == "live" else "accepted"]
    print(f"{scenario} · {valid} lượt hợp lệ · {results['invalid']} lượt không đủ chất lượng")
    if valid:
        print(f"{errors}/{valid} lượt phân loại sai ({errors / valid:.1%})")
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera", type=int, help="Chỉ số camera cục bộ, thường là 0")
    parser.add_argument("--scenario", choices=("live", "print", "replay"), default="live")
    parser.add_argument("--count", type=int, default=1)
    args = parser.parse_args()
    if (args.camera is not None and args.camera < 0) or not 1 <= args.count <= 100:
        parser.error("Cần chỉ số camera không âm và 1–100 lượt thử.")
    # FaceAnalysis may download missing assets during initialization.
    if not (Path.home() / ".insightface" / "models" / "buffalo_l").is_dir():
        raise RuntimeError("Hãy cài bộ mô hình buffalo_l cục bộ trước khi thử.")
    import main as engine
    check_model(engine)
    print(f"ONNX PAD sẵn sàng · ngưỡng {engine.LIVENESS_THRESHOLD}")
    if args.camera is None:
        print("Đã kiểm tra mô hình. Camera vẫn tắt.")
        return
    print("Chỉ thử khi người tham gia đồng ý. Không lưu ảnh hoặc tạo lượt chấm công.")
    asyncio.run(trials(engine, args.camera, args.scenario, args.count))


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print("Đã dừng.")
    except (RuntimeError, HTTPException) as error:
        raise SystemExit(str(error)) from error

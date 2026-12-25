import sys, base64, traceback
import cv2, numpy as np
from pathlib import Path
sys.path.insert(0, ".")
from app.services.captcha_solver.isolate import isolate_foreground
from app.services.captcha_solver import solve

img = cv2.imread("sample_captcha.png")
if img is None:
    print("ERROR: sample_captcha.png not found or unreadable")
    raise SystemExit(1)
print("input shape:", img.shape)

try:
    clean, crop, bbox = isolate_foreground(img)
    print("isolate OK, crop shape:", crop.shape, "bbox:", bbox)
    cv2.imwrite("debug_crop.png", crop)
    print("wrote debug_crop.png")
except Exception:
    traceback.print_exc()

b64 = base64.b64encode(Path("sample_captcha.png").read_bytes()).decode()
try:
    print("solve() ->", solve(b64))
except Exception:
    traceback.print_exc()

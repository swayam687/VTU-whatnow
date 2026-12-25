from __future__ import annotations

import base64
import logging
from pathlib import Path
from typing import Tuple

import cv2
import numpy as np
import torch

from . import config as _cfg
from . import isolate as _isolate
from . import model as _model

logger = logging.getLogger(__name__)

MODEL_PATH = Path(__file__).resolve().parent / "crnn_v1.pt"
ALPHABET = _cfg.ALPHABET
BLANK_IDX = 0


_MODEL = None


def _get_model():
    global _MODEL
    if _MODEL is None:
        m = _model.CRNN(num_classes=len(ALPHABET) + 1)
        try:
            state = torch.load(MODEL_PATH, map_location="cpu", weights_only=True)
        except Exception:
            state = torch.load(MODEL_PATH, map_location="cpu")
        if isinstance(state, dict) and "state_dict" in state:
            state = state["state_dict"]
        m.load_state_dict(state)
        m.eval()
        _MODEL = m
        logger.info("CRNN loaded from %s", MODEL_PATH)
    return _MODEL


def _decode_b64(b64: str) -> np.ndarray:
    if b64.startswith("data:"):
        b64 = b64.split(",", 1)[1]
    arr = np.frombuffer(base64.b64decode(b64), np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode captcha image")
    return img


def _greedy_decode(logits: torch.Tensor) -> Tuple[str, float]:
    # logits: (1, T, C)
    probs = logits.softmax(-1)[0]  # (T, C)
    preds = probs.argmax(-1).tolist()
    maxp = probs.max(-1).values.tolist()

    chars, confs, prev = [], [], BLANK_IDX
    for p, c in zip(preds, maxp):
        if p != BLANK_IDX and p != prev:
            if 1 <= p <= len(ALPHABET):
                chars.append(ALPHABET[p - 1])
                confs.append(c)
        prev = p

    text = "".join(chars)
    conf = sum(confs) / len(confs) if confs else 0.0
    return text, float(conf)


def solve(captcha_b64: str) -> Tuple[str, float]:
    """base64 PNG -> (predicted_text, mean_confidence)."""
    img_bgr = _decode_b64(captcha_b64)

    try:
        clean, crop, bbox = _isolate.isolate_foreground(img_bgr)
    except Exception:
        logger.exception("isolate_foreground failed")
        return "", 0.0

    # crop is a 2D uint8 mask: foreground=255, background=0
    resized = cv2.resize(crop, (256, 48), interpolation=cv2.INTER_AREA)
    tensor = torch.from_numpy(resized.astype(np.float32) / 255.0)
    tensor = tensor.unsqueeze(0).unsqueeze(0)  # (1, 1, 48, 256)

    with torch.no_grad():
        logits = _get_model()(tensor)

    return _greedy_decode(logits)

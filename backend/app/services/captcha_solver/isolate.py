import cv2
import numpy as np
from .config import (
    SAT_MAX, DARK_MAX, DIST_THRESH, DILATE_RADIUS,
    MIN_COMPONENT_HEIGHT, MIN_COMPONENT_AREA,
)

def _attempt(img_bgr, scale, dark_max, sat_max, dist_thresh, dilate_r, min_h, min_area):
    if scale != 1.0:
        img = cv2.resize(img_bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    else:
        img = img_bgr

    b, g, r = cv2.split(img.astype(np.int16))
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    sat = maxc - minc
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # Strict candidate for cores
    cand = ((gray < dark_max) & (sat < sat_max)).astype(np.uint8) * 255
    if cv2.countNonZero(cand) == 0:
        return None

    # Distance transform to keep thick foreground cores, drop thin background
    dist = cv2.distanceTransform(cand, cv2.DIST_L2, 5)
    core = (dist >= dist_thresh).astype(np.uint8) * 255
    if cv2.countNonZero(core) == 0:
        return None

    # Reconstruct strokes around thick cores
    k = cv2.getStructuringElement(
        cv2.MORPH_ELLIPSE, (dilate_r * 2 + 1, dilate_r * 2 + 1)
    )
    rec = cv2.dilate(core, k)

    # Relaxed candidate to avoid clipping anti-aliased edges / breaking strokes
    cand_relax = ((gray < dark_max + 45) & (sat < sat_max + 25)).astype(np.uint8) * 255
    fg = cv2.bitwise_and(rec, cand_relax)

    n, labels, stats, _ = cv2.connectedComponentsWithStats(fg)
    clean = np.zeros_like(fg)
    kept = 0
    for i in range(1, n):
        h = stats[i, cv2.CC_STAT_HEIGHT]
        area = stats[i, cv2.CC_STAT_AREA]
        if h >= min_h and area >= min_area:
            clean[labels == i] = 255
            kept += 1

    if kept == 0:
        return None

    ys, xs = np.where(clean > 0)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = clean[y0:y1, x0:x1]
    aspect = crop.shape[1] / float(max(1, crop.shape[0]))
    ink = int(cv2.countNonZero(clean))
    return clean, crop, (x0, y0, x1, y1), kept, aspect, ink

def isolate_foreground(img_bgr):
    # Real VTU images are ~160x75. Upscale 3x -> ~480x225 before morphology.
    attempts = [
        # scale, dark_max, sat_max, dist_thresh, dilate_r, min_h, min_area
        (3.0, 145, 45, 2.2, 4, 45, 100),
        (3.0, 155, 55, 2.0, 4, 35, 70),
        (3.0, 165, 65, 1.8, 3, 28, 50),
        (2.0, 165, 65, 1.6, 3, 22, 40),
    ]

    best = None
    best_score = -1.0

    for args in attempts:
        res = _attempt(img_bgr, *args)
        if res is None:
            continue
        clean, crop, bbox, kept, aspect, ink = res

        # Score favors 3.0–5.5 aspect ratio (6 chars), more components, more ink
        aspect_score = 1.0 - min(abs(aspect - 4.2) / 2.0, 1.0)
        score = aspect_score + 0.15 * min(kept, 6) + ink / 5e5
        if score > best_score:
            best_score = score
            best = (clean, crop, bbox)

    if best is not None:
        return best

    # Fallback Otsu on inverted gray
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    gray = cv2.resize(gray, None, fx=3.0, fy=3.0, interpolation=cv2.INTER_CUBIC)
    _, th = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(th)
    clean = np.zeros_like(th)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_HEIGHT] >= 30 and stats[i, cv2.CC_STAT_AREA] >= 50:
            clean[labels == i] = 255
    ys, xs = np.where(clean > 0)
    if len(xs) == 0:
        raise RuntimeError("No foreground found.")
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    return clean, clean[y0:y1, x0:x1], (x0, y0, x1, y1)

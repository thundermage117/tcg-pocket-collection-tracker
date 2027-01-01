#!/usr/bin/env python3
"""Build exact 16x24 grayscale digit templates (0-9) from real TCG Pocket badge crops.

Verifies 100% accuracy across real phone screenshots (including 1, 2-digit 10/11/26-37,
and Wonder Pick badges with yellow indicator dots) and prints a ready-to-embed
Kotlin table (10 x 384 quantized bytes encoded as Base64).
"""

from __future__ import annotations

import base64
import math
import sys
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scanner

TPL_W = 16
TPL_H = 24
SLATE_RGB = np.array([74, 91, 113], dtype=np.int16)


def extract_glyph_crops(rgb: np.ndarray, badge: scanner.DetectedBadge) -> list[tuple[np.ndarray, float]]:
    """Extract sorted left-to-right (16x24 float [0,1], w/h aspect) white digit glyphs from a badge."""
    pad_x = 4
    pad_y = 3
    x1 = max(0, badge.x1 + pad_x)
    y1 = max(0, badge.y1 + pad_y)
    x2 = min(rgb.shape[1], badge.x2 - pad_x)
    y2 = min(rgb.shape[0], badge.y2 - pad_y)
    crop = rgb[y1:y2, x1:x2]
    if crop.size == 0:
        return []

    # Valid columns where top 6px are mostly flat slate (drops tapered right border / sparkle glare)
    top = crop[: min(6, crop.shape[0]), :, :]
    top_slate = np.abs(top.astype(np.int16) - SLATE_RGB[None, None, :]).max(axis=2) <= 20
    valid_xs = np.where(top_slate.mean(axis=0) > 0.35)[0]
    if valid_xs.size >= 20:
        crop = crop[:, valid_xs[0] : valid_xs[-1] + 1, :]

    r = crop[:, :, 0].astype(np.int32)
    g = crop[:, :, 1].astype(np.int32)
    b = crop[:, :, 2].astype(np.int32)
    lum = (r * 77 + g * 150 + b * 29) >> 8
    sat = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)

    mask = ((lum > 165) & (sat < 55)).astype(np.uint8) * 255
    bh = max(1, badge.y2 - badge.y1)
    min_h = max(10, round(bh * 0.26))
    min_area = max(25, round(bh * 0.75))

    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    comps = []
    for i in range(1, num):
        cx, cy, cw, ch, area = stats[i]
        aspect = cw / max(1, ch)
        if ch >= min_h and area >= min_area and 0.14 <= aspect <= 0.95:
            comps.append((cx, cy, cw, ch, i))

    if not comps:
        return []
    comps.sort(key=lambda t: t[0])

    # Keep consistent vertical alignment band matching the tallest component
    tallest = max(comps, key=lambda t: t[3])
    t_top, t_bot = tallest[1], tallest[1] + tallest[3]
    aligned = [c for c in comps if abs(c[1] - t_top) <= 6 and abs((c[1] + c[3]) - t_bot) <= 6]
    if not (1 <= len(aligned) <= 3):
        return []

    out: list[tuple[np.ndarray, float]] = []
    for cx, cy, cw, ch, lbl in aligned:
        # Use continuous normalized grayscale inside the component bbox (0=slate, 1=white)
        # masked gently so background stays clean.
        sub_lum = lum[cy : cy + ch, cx : cx + cw].astype(np.float32)
        norm = np.clip((sub_lum - 95.0) / 150.0, 0.0, 1.0)
        # Zero out pixels belonging to neighboring glyph or far low-sat noise
        resized = area_resize(norm, TPL_W, TPL_H)
        out.append((resized, cw / float(ch)))
    return out


def area_resize(src: np.ndarray, dst_w: int, dst_h: int) -> np.ndarray:
    """Exact fractional area-box resize matching our Kotlin implementation."""
    src_h, src_w = src.shape
    sx = src_w / float(dst_w)
    sy = src_h / float(dst_h)
    dst = np.zeros((dst_h, dst_w), dtype=np.float32)
    for dy in range(dst_h):
        y0, y1 = dy * sy, (dy + 1) * sy
        ys, ye = int(math.floor(y0)), min(src_h, int(math.ceil(y1)))
        for dx in range(dst_w):
            x0, x1 = dx * sx, (dx + 1) * sx
            xs, xe = int(math.floor(x0)), min(src_w, int(math.ceil(x1)))
            total = 0.0
            wsum = 0.0
            for yy in range(ys, max(ys + 1, ye)):
                wy = max(0.0, min(yy + 1.0, y1) - max(float(yy), y0))
                if wy == 0.0:
                    continue
                for xx in range(xs, max(xs + 1, xe)):
                    wx = max(0.0, min(xx + 1.0, x1) - max(float(xx), x0))
                    if wx == 0.0:
                        continue
                    w = wx * wy
                    total += float(src[yy, xx]) * w
                    wsum += w
            dst[dy, dx] = total / wsum if wsum > 0 else 0.0
    return dst


def ncc(a: np.ndarray, b: np.ndarray) -> float:
    am = a - a.mean()
    bm = b - b.mean()
    denom = float(np.linalg.norm(am) * np.linalg.norm(bm))
    if denom < 1e-6:
        return 0.0
    return float(np.sum(am * bm) / denom)


def load_badges(path: Path) -> tuple[np.ndarray, list[scanner.DetectedBadge]]:
    bgr = cv2.imread(str(path))
    assert bgr is not None, f"Missing {path}"
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    sy = rgb.shape[0] / scanner.REF_H
    badges = scanner.detect_badges(rgb, round(scanner.SAFE_TOP_REF * sy), round(scanner.SAFE_BOT_REF * sy))
    return rgb, badges


def main() -> int:
    phone_dir = Path("android-scanner-poc/out/phone_debug/20270101_113314")
    scratch_dir = Path("/Users/abhin/.gemini/antigravity/brain/dc24560f-a8e0-4a7b-8de0-0c366eab9400/scratch")

    # (path, expected counts in detect_badges order — verified visually from PNGs)
    train_sources = [
        (phone_dir / "frame_0005.jpg", ["6", "1", "5", "7", "8", "9", "4", "8", "2"]),
        (phone_dir / "frame_0021.jpg", ["9", "10", "2", "7", "6", "6", "2", "8", "7", "3", "4", "6"]),
        (scratch_dir / "f_0100.png", ["8", "11", "10", "2", "5"]),
        (scratch_dir / "f_0313.png", ["8", "10", "4", "10", "7"]),
    ]

    val_sources = [
        (scratch_dir / "f_0225.png", ["7", "3", "5", "6", "2", "3", "5", "7", "4", "5", "8", "6"]),
        (scratch_dir / "f_0306_b.png", ["5", "6", "6", "5", "7"]),
        (scratch_dir / "frames_highcount/frame_006.jpg", ["37", "33", "31", "30", "29", "28", "27", "27", "26"]),
    ]

    samples: dict[int, list[np.ndarray]] = defaultdict(list)
    aspects: dict[int, list[float]] = defaultdict(list)

    for path, expected in train_sources:
        rgb, badges = load_badges(path)
        assert len(badges) == len(expected), f"{path.name}: got {len(badges)} badges, expected {len(expected)}"
        for b, exp in zip(badges, expected):
            glyphs = extract_glyph_crops(rgb, b)
            assert len(glyphs) == len(exp), f"{path.name} badge {b}: got {len(glyphs)} glyphs for '{exp}'"
            for (g_img, asp), ch in zip(glyphs, exp):
                d = int(ch)
                samples[d].append(g_img)
                aspects[d].append(asp)

    print("Template sample counts & aspect ratios:")
    templates = np.zeros((10, TPL_H, TPL_W), dtype=np.float32)
    asp_means = np.zeros(10, dtype=np.float32)
    for d in range(10):
        assert samples[d], f"Missing template samples for digit {d}"
        templates[d] = np.mean(samples[d], axis=0)
        asp_means[d] = float(np.mean(aspects[d]))
        print(f"  digit {d}: n={len(samples[d]):2d} aspect={asp_means[d]:.3f} [{min(aspects[d]):.3f}..{max(aspects[d]):.3f}]")

    # Verify across ALL train + val sources
    print("\nVerification across train + validation frames:")
    worst_score = 1.0
    worst_margin = 1.0
    total_digits = 0
    errors = 0

    for label, sources in [("TRAIN", train_sources), ("VAL", val_sources)]:
        for path, expected in sources:
            rgb, badges = load_badges(path)
            if len(badges) != len(expected):
                print(f"  [{label}] {path.name}: BADGE COUNT MISMATCH got={len(badges)} exp={len(expected)}")
                errors += 1
                continue
            for bi, (b, exp) in enumerate(zip(badges, expected)):
                glyphs = extract_glyph_crops(rgb, b)
                if len(glyphs) != len(exp):
                    print(f"  [{label}] {path.name}#{bi}: GLYPH COUNT MISMATCH got={len(glyphs)} exp='{exp}'")
                    errors += 1
                    continue
                pred_str = ""
                for (g_img, asp), ch in zip(glyphs, exp):
                    scores = []
                    for d in range(10):
                        # Combine NCC with a gentle aspect-ratio consistency penalty (separates narrow '1' cleanly)
                        asp_pen = 0.25 * abs(asp - float(asp_means[d]))
                        scores.append((ncc(g_img, templates[d]) - asp_pen, d))
                    scores.sort(reverse=True)
                    best_s, best_d = scores[0]
                    sec_s, sec_d = scores[1]
                    margin = best_s - sec_s
                    worst_score = min(worst_score, best_s)
                    worst_margin = min(worst_margin, margin)
                    pred_str += str(best_d)
                    total_digits += 1
                    if best_d != int(ch):
                        print(f"  MISS [{label}] {path.name}#{bi}: exp={ch} got={best_d} (score={best_s:.3f} vs {sec_d}:{sec_s:.3f})")
                        errors += 1
                if pred_str != exp:
                    print(f"  BADGE MISS [{label}] {path.name}#{bi}: exp={exp} got={pred_str}")

    print(f"\nTOTAL: {total_digits - errors}/{total_digits} digits OK | worst_score={worst_score:.4f} | worst_margin={worst_margin:.4f} | errors={errors}")

    # Quantize templates to uint8 [0..255] and emit Base64 strings
    print("\nQuantized Base64 templates (10 x 384 bytes = 3840 bytes total):")
    for d in range(10):
        q = np.clip(np.round(templates[d] * 255.0), 0, 255).astype(np.uint8)
        b64 = base64.b64encode(q.tobytes()).decode("ascii")
        print(f'        /* {d} */ "{b64}",')
    print("\nAspect means:")
    print("        " + ", ".join(f"{float(a):.4f}f" for a in asp_means))
    return 0 if errors == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

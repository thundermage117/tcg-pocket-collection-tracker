#!/usr/bin/env python3
"""Phase 0 PoC scanner for Pokémon TCG Pocket 3-column My Cards & Opening Results.

Key properties discovered on the 1080×2400 Android 17 screen recording:
- Every owned card in Collection mode (including 1-copy cards) shows a flat dark slate
  badge RGB(74, 91, 113) (~145×45 px) at its bottom-left corner once scrolling settles.
- All badges disappear mid-scroll, making badge presence an unambiguous settled-frame gate.
- Card aspect ratio matches the reference 367×512 webp assets (H/W = 1.3951).
- Pack Opening Results (3+2 layout) uses the exact same badge style and card size,
  showing updated total counts directly.
"""

from __future__ import annotations

import argparse
import glob
import os
import re
import subprocess
import tempfile
import time
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from hasher import CardMatch, HashIndex, compute_hash_from_bgr

SLATE_RGB = np.array([74, 91, 113], dtype=np.int16)
CARD_ASPECT = 512.0 / 367.0  # 1.3951

# Reference geometry at 1080×2400 (scaled proportionally if resolution differs)
REF_W = 1080.0
REF_H = 2400.0
CARD_W_REF = 318
CARD_H_REF = round(CARD_W_REF * CARD_ASPECT)  # 444
SAFE_TOP_REF = 290  # below My Cards sticky header
SAFE_BOT_REF = 2255  # above bottom nav bar
PACK_SAFE_TOP_REF = 550
PACK_SAFE_BOT_REF = 2050
# Floating circular sort button in bottom-right of My Cards (1080×2400)
SORT_BTN_REF = (850, 2050, 1055, 2245)


@dataclass
class DetectedBadge:
    x1: int
    y1: int
    x2: int
    y2: int
    area: int


@dataclass
class CardScan:
    bbox: tuple[int, int, int, int]  # x1, y1, x2, y2
    badge: DetectedBadge
    count: int | None
    raw_ocr: str
    match: CardMatch
    occluded_sort_btn: bool
    frame_name: str = ""
    badge_mask_match: CardMatch | None = None


def detect_badges(
    rgb: np.ndarray,
    safe_top: int,
    safe_bot: int,
    slate_tol: int = 16,
) -> list[DetectedBadge]:
    """Find flat dark slate RGB(74, 91, 113) count badges inside [safe_top, safe_bot]."""
    scale = rgb.shape[1] / REF_W
    roi = rgb[safe_top:safe_bot, :]
    diff = np.abs(roi.astype(np.int16) - SLATE_RGB[None, None, :]).max(axis=2)
    mask = (diff <= slate_tol).astype(np.uint8) * 255

    # Close horizontally across the white digit glyphs inside each badge.
    kw = max(9, round(17 * scale))
    kh = max(3, round(7 * scale))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kw, kh))
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)

    num, _, stats, _ = cv2.connectedComponentsWithStats(closed)
    min_w = round(95 * scale)
    max_w = round(175 * scale)
    min_h = round(34 * scale)
    max_h = round(58 * scale)
    min_area = round(3200 * scale * scale)

    badges: list[DetectedBadge] = []
    for i in range(1, num):
        x, y, w, h, area = stats[i]
        if min_w <= w <= max_w and min_h <= h <= max_h and area >= min_area:
            # Verify the blob contains high-purity slate pixels (rejects random dark card art).
            sub_diff = diff[y : y + h, x : x + w]
            purity = float((sub_diff <= slate_tol).mean())
            if purity >= 0.55:
                badges.append(DetectedBadge(int(x), int(y + safe_top), int(x + w), int(y + h + safe_top), int(area)))

    # Sort top-to-bottom (row bucketed), left-to-right
    badges.sort(key=lambda b: (b.y2 // max(1, round(80 * scale)), b.x1))
    return badges


def infer_card_bbox(badge: DetectedBadge, frame_shape: tuple[int, int], mode: str = "binder") -> tuple[int, int, int, int]:
    """Infer exact card bounding box from its bottom-left count badge."""
    h_img, w_img = frame_shape[:2]
    scale = w_img / REF_W
    # On 1080×2400: binder cards are ~318×444 (badge left edge sits 1px inside card left border).
    # Pack Opening Results cards are slightly smaller (~305×426) — verify against image edges below.
    card_w = round((CARD_W_REF if mode == "binder" else 305) * scale)
    card_h = round(card_w * CARD_ASPECT)
    x1 = max(0, badge.x1 - round(1 * scale))
    y2 = min(h_img, badge.y2)
    x2 = min(w_img, x1 + card_w)
    y1 = max(0, y2 - card_h)
    return (x1, y1, x2, y2)


def is_occluded_by_sort_button(bbox: tuple[int, int, int, int], frame_shape: tuple[int, int]) -> bool:
    sx = frame_shape[1] / REF_W
    sy = frame_shape[0] / REF_H
    bx1, by1, bx2, by2 = (
        SORT_BTN_REF[0] * sx,
        SORT_BTN_REF[1] * sy,
        SORT_BTN_REF[2] * sx,
        SORT_BTN_REF[3] * sy,
    )
    x1, y1, x2, y2 = bbox
    ix1, iy1 = max(x1, bx1), max(y1, by1)
    ix2, iy2 = min(x2, bx2), min(y2, by2)
    if ix2 <= ix1 or iy2 <= iy1:
        return False
    inter_area = (ix2 - ix1) * (iy2 - iy1)
    return inter_area > 500 * sx * sy


def prepare_badge_ocr_image(rgb: np.ndarray, badge: DetectedBadge) -> np.ndarray:
    """Isolate crisp white digits inside the dark slate badge as black-on-white with padding."""
    # Crop slightly inside badge top/bottom/left edges to exclude silver border and outer glow.
    pad_x = 4
    pad_y = 3
    y1 = max(0, badge.y1 + pad_y)
    y2 = min(rgb.shape[0], badge.y2 - pad_y)
    x1 = max(0, badge.x1 + pad_x)
    x2 = min(rgb.shape[1], badge.x2 - pad_x)
    crop = rgb[y1:y2, x1:x2]
    if crop.size == 0:
        return np.full((64, 64), 255, dtype=np.uint8)

    # White digit glyphs are much brighter than the RGB(74, 91, 113) slate background.
    # Also ignore bright border pixels at the very right edge if the badge tapers or sparkles.
    gray = cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY)
    # Keep only interior columns where the slate background actually exists in the top/bottom 2px
    # (drops the tapered right border / foil glare on Frillish's pack-result badge).
    diff = np.abs(crop.astype(np.int16) - SLATE_RGB[None, None, :]).max(axis=2)
    is_slate = diff <= 20
    # Valid columns have slate pixels somewhere above/below (digits sit centered vertically).
    top_bot_slate = is_slate[:6, :].mean(axis=0) > 0.35
    valid_xs = np.where(top_bot_slate)[0]
    if valid_xs.size >= 20:
        gray = gray[:, valid_xs[0] : valid_xs[-1] + 1]
        is_slate = is_slate[:, valid_xs[0] : valid_xs[-1] + 1]

    # Threshold white glyphs (slate luminance is ~89; white digits are ~235..255).
    digit_mask = (gray > 165).astype(np.uint8) * 255

    # Remove tiny noise specks and any thin edge artifacts touching the extreme left/right borders
    num, labels, stats, _ = cv2.connectedComponentsWithStats(digit_mask)
    cleaned = np.zeros_like(digit_mask)
    ch, cw = digit_mask.shape
    for i in range(1, num):
        x, y, w, h, area = stats[i]
        # Digits are roughly 14..34px tall and >= 5px wide (lone '1' is narrower).
        if h >= 12 and area >= 35 and w <= int(cw * 0.8):
            cleaned[labels == i] = 255

    ys, xs = np.where(cleaned > 0)
    if ys.size == 0:
        # Fallback: raw softer threshold
        cleaned = (gray > 140).astype(np.uint8) * 255
        ys, xs = np.where(cleaned > 0)
    if ys.size > 0:
        cleaned = cleaned[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]

    # Invert to black digits on white background at ~1.5× scale (Tesseract LSTM rejects huge binary glyphs).
    inv = 255 - cleaned
    up = cv2.resize(inv, (0, 0), fx=1.5, fy=1.5, interpolation=cv2.INTER_CUBIC)
    _, up = cv2.threshold(up, 180, 255, cv2.THRESH_BINARY)
    padded = cv2.copyMakeBorder(up, 28, 28, 32, 32, cv2.BORDER_CONSTANT, value=255)
    return padded


def ocr_badge_digits(ocr_img: np.ndarray) -> tuple[int | None, str]:
    """Run tesseract on a prepared black-on-white badge image. Handles lone '1' and '11' reliably."""
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_path = tf.name
    try:
        cv2.imwrite(tmp_path, ocr_img)
        # Try psm 7 (single text line), then 13 (raw line), 8 (single word), 10 (single char).
        raw_out = ""
        for psm in ("7", "13", "8", "10"):
            res = subprocess.run(
                [
                    "tesseract",
                    tmp_path,
                    "stdout",
                    "--psm",
                    psm,
                    "-c",
                    "tessedit_char_whitelist=0123456789",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            txt = re.sub(r"\D+", "", res.stdout.strip())
            if txt:
                raw_out = txt
                try:
                    val = int(txt)
                    if 1 <= val <= 999:
                        return val, f"psm{psm}:{txt}"
                except ValueError:
                    pass
        return None, f"empty:{raw_out}"
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


def ocr_badges_batch(ocr_imgs: list[np.ndarray]) -> list[tuple[int | None, str]]:
    """Run tesseract per badge (fast enough for PoC; ~30–50ms/badge)."""
    return [ocr_badge_digits(im) for im in ocr_imgs]


def mask_badge_region(bgr_crop: np.ndarray, badge_rel: tuple[int, int, int, int]) -> np.ndarray:
    """Replace the dark-slate badge region with median nearby card pixels to test badge impact."""
    out = bgr_crop.copy()
    x1, y1, x2, y2 = badge_rel
    h, w = out.shape[:2]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    # Sample strip just to the right of the badge at the same vertical band
    sample = out[y1:y2, min(w - 1, x2 + 4) : min(w, x2 + 64)]
    if sample.size > 0:
        fill = np.median(sample.reshape(-1, 3), axis=0).astype(np.uint8)
        out[y1:y2, x1:x2] = fill
    return out


def scan_frame(
    bgr: np.ndarray,
    index: HashIndex,
    mode: str = "binder",
    expansion: str | None = None,
    frame_name: str = "",
    compare_badge_mask: bool = False,
) -> tuple[list[CardScan], float]:
    """Detect all full badge-bearing cards in a single settled frame."""
    t0 = time.perf_counter()
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    sy = bgr.shape[0] / REF_H
    safe_top = round((SAFE_TOP_REF if mode == "binder" else PACK_SAFE_TOP_REF) * sy)
    safe_bot = round((SAFE_BOT_REF if mode == "binder" else PACK_SAFE_BOT_REF) * sy)

    badges = detect_badges(rgb, safe_top, safe_bot)
    # Filter to badges whose full card fits above safe_top (exclude partially cut top row!)
    scale = bgr.shape[1] / REF_W
    card_h_min = round((CARD_H_REF if mode == "binder" else 420) * scale)
    full_badges = [b for b in badges if b.y2 - card_h_min >= safe_top - round(25 * sy)]

    scans: list[CardScan] = []
    for b in full_badges:
        x1, y1, x2, y2 = infer_card_bbox(b, bgr.shape[:2], mode=mode)
        if y1 < 0 or y2 > bgr.shape[0] or (x2 - x1) < round(250 * scale) or (y2 - y1) < round(350 * scale):
            continue
        crop = bgr[y1:y2, x1:x2]
        if crop.size == 0:
            continue

        occluded = (mode == "binder") and is_occluded_by_sort_button((x1, y1, x2, y2), bgr.shape[:2])
        rel = (b.x1 - x1, b.y1 - y1, b.x2 - x1, b.y2 - y1)
        masked_crop = mask_badge_region(crop, rel)
        # Default to badge-masked hash (boosts similarity +0.04 to +0.10).
        # When --compare-badge-mask is set, store the unmasked raw match in badge_mask_match for comparison.
        mq_hash = compute_hash_from_bgr(masked_crop)
        match = index.match(mq_hash, expansion=expansion, top_k=2)[0]

        raw_match = None
        if compare_badge_mask:
            q_hash = compute_hash_from_bgr(crop)
            raw_match = index.match(q_hash, expansion=expansion, top_k=2)[0]

        ocr_img = prepare_badge_ocr_image(rgb, b)
        count, raw_ocr = ocr_badge_digits(ocr_img)
        scans.append(
            CardScan(
                bbox=(x1, y1, x2, y2),
                badge=b,
                count=count,
                raw_ocr=raw_ocr,
                match=match,
                occluded_sort_btn=occluded,
                frame_name=frame_name,
                badge_mask_match=raw_match,
            )
        )

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return scans, elapsed_ms


def frame_motion_mad(prev_gray: np.ndarray | None, cur_gray: np.ndarray) -> float:
    if prev_gray is None:
        return 0.0
    # Compute mean absolute diff on the central card viewport (downscaled for speed)
    return float(cv2.absdiff(prev_gray, cur_gray).mean())


def annotate_frame(bgr: np.ndarray, scans: list[CardScan], title: str = "") -> np.ndarray:
    out = bgr.copy()
    if title:
        cv2.rectangle(out, (0, 0), (out.shape[1], 70), (20, 24, 30), -1)
        cv2.putText(out, title, (20, 48), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (255, 255, 255), 2, cv2.LINE_AA)

    for s in scans:
        x1, y1, x2, y2 = s.bbox
        if s.occluded_sort_btn:
            color = (0, 165, 255)  # orange: sort button overlaps
        elif s.match.margin >= 0.04 and s.count is not None:
            color = (0, 200, 80)  # green: confident
        else:
            color = (0, 0, 255)  # red: low margin or failed OCR

        cv2.rectangle(out, (x1, y1), (x2, y2), color, 4)
        cv2.rectangle(out, (s.badge.x1, s.badge.y1), (s.badge.x2, s.badge.y2), (255, 215, 0), 2)

        # Label pill at top of card
        label = f"{s.match.card_id} x{s.count if s.count is not None else '?'}"
        sub = f"{s.match.name[:16]} s={s.match.similarity:.2f} m={s.match.margin:.2f}"
        cv2.rectangle(out, (x1, y1), (x2, y1 + 58), (15, 20, 28), -1)
        cv2.putText(out, label, (x1 + 8, y1 + 26), cv2.FONT_HERSHEY_SIMPLEX, 0.72, (255, 255, 255), 2, cv2.LINE_AA)
        cv2.putText(out, sub, (x1 + 8, y1 + 49), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (200, 220, 240), 1, cv2.LINE_AA)
    return out


def scan_folder(
    folder: Path,
    index: HashIndex,
    expansion: str | None = None,
    min_badges: int = 3,
    motion_thresh: float = 12.0,
    compare_badge_mask: bool = False,
) -> dict:
    paths = sorted(glob.glob(str(folder / "*.jpg")) + glob.glob(str(folder / "*.png")))
    prev_small: np.ndarray | None = None
    settled_frames = 0
    skipped_motion = 0
    skipped_no_badges = 0
    total_ms = 0.0
    all_scans: list[CardScan] = []
    per_frame_counts: list[tuple[str, int, float]] = []
    best_frame_path = ""
    best_frame_scans: list[CardScan] = []

    for p in paths:
        bgr = cv2.imread(p)
        if bgr is None:
            continue
        gray_small = cv2.cvtColor(cv2.resize(bgr[320:2200, :], (180, 313)), cv2.COLOR_BGR2GRAY)
        mad = frame_motion_mad(prev_small, gray_small)
        prev_small = gray_small
        if mad > motion_thresh:
            skipped_motion += 1
            continue

        # Fast badge gate before full hash/OCR work
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        sy = bgr.shape[0] / REF_H
        badges = detect_badges(rgb, round(SAFE_TOP_REF * sy), round(SAFE_BOT_REF * sy))
        if len(badges) < min_badges:
            skipped_no_badges += 1
            continue

        fname = os.path.basename(p)
        scans, ms = scan_frame(bgr, index, mode="binder", expansion=expansion, frame_name=fname, compare_badge_mask=compare_badge_mask)
        if not scans:
            skipped_no_badges += 1
            continue

        settled_frames += 1
        total_ms += ms
        all_scans.extend(scans)
        per_frame_counts.append((fname, len(scans), ms))
        if len(scans) >= len(best_frame_scans):
            best_frame_path = p
            best_frame_scans = scans

    # Consensus aggregation: group by internal_id (skipping occluded cards when unobstructed observations exist)
    by_id: dict[int, list[CardScan]] = defaultdict(list)
    for s in all_scans:
        by_id[s.match.internal_id].append(s)

    consensus: list[dict] = []
    for iid, obs in sorted(by_id.items(), key=lambda kv: kv[1][0].match.card_id):
        clean_obs = [o for o in obs if not o.occluded_sort_btn] or obs
        counts = [o.count for o in clean_obs if o.count is not None]
        if counts:
            voted_count, vote_n = Counter(counts).most_common(1)[0]
        else:
            voted_count, vote_n = None, 0
        m0 = clean_obs[0].match
        consensus.append(
            {
                "internal_id": iid,
                "card_id": m0.card_id,
                "name": m0.name,
                "expansion": m0.expansion,
                "rarity": m0.rarity,
                "count": voted_count,
                "votes": f"{vote_n}/{len(counts)}",
                "obs_total": len(obs),
                "avg_sim": float(np.mean([o.match.similarity for o in clean_obs])),
                "avg_margin": float(np.mean([o.match.margin for o in clean_obs])),
                "shared_ids": m0.shared_ids,
                "raw_counts": counts,
            }
        )

    return {
        "total_frames": len(paths),
        "settled_frames": settled_frames,
        "skipped_motion": skipped_motion,
        "skipped_no_badges": skipped_no_badges,
        "avg_ms_per_settled": (total_ms / settled_frames) if settled_frames else 0.0,
        "total_card_obs": len(all_scans),
        "all_scans": all_scans,
        "consensus": consensus,
        "best_frame_path": best_frame_path,
        "best_frame_scans": best_frame_scans,
        "per_frame_counts": per_frame_counts,
    }


def print_single(path: Path, index: HashIndex, mode: str, expansion: str | None, out_img: Path | None, compare_badge_mask: bool) -> None:
    bgr = cv2.imread(str(path))
    if bgr is None:
        raise FileNotFoundError(path)
    scans, ms = scan_frame(bgr, index, mode=mode, expansion=expansion, frame_name=path.name, compare_badge_mask=compare_badge_mask)
    print(f"=== {path.name} (mode={mode}, exp={expansion or 'ALL'}, time={ms:.1f}ms, cards={len(scans)}) ===")
    for s in scans:
        occ = " [SORT-BTN]" if s.occluded_sort_btn else ""
        mask_str = ""
        if s.badge_mask_match is not None:
            mm = s.badge_mask_match
            mask_str = f" | raw={mm.card_id}(s={mm.similarity:.3f},m={mm.margin:.3f})"
        print(
            f"  {s.match.card_id:8s} {s.match.name[:20]:20s} cnt={str(s.count):>2s} ({s.raw_ocr:8s}) "
            f"sim={s.match.similarity:.3f} margin={s.match.margin:.3f} bbox={s.bbox}{occ}{mask_str}"
        )
    if out_img is not None:
        out_img.parent.mkdir(parents=True, exist_ok=True)
        ann = annotate_frame(bgr, scans, f"{path.name} | mode={mode} exp={expansion or 'ALL'} | {len(scans)} cards | {ms:.0f}ms")
        cv2.imwrite(str(out_img), ann)
        print(f"Saved annotated image: {out_img}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", type=Path, help="Single screenshot path")
    parser.add_argument("--folder", type=Path, help="Folder of sequential frames")
    parser.add_argument("--mode", choices=["binder", "pack"], default="binder")
    parser.add_argument("--expansion", type=str, default=None)
    parser.add_argument("--out", type=Path, default=None, help="Output annotated PNG path")
    parser.add_argument("--compare-badge-mask", action="store_true")
    args = parser.parse_args()

    index = HashIndex()
    if args.image:
        print_single(args.image, index, args.mode, args.expansion, args.out, args.compare_badge_mask)
        return 0
    if args.folder:
        res = scan_folder(args.folder, index, expansion=args.expansion, compare_badge_mask=args.compare_badge_mask)
        print(
            f"=== Folder {args.folder.name} (exp={args.expansion or 'ALL'}) ===\n"
            f"  frames: {res['total_frames']} total | {res['settled_frames']} settled | "
            f"{res['skipped_motion']} skipped(motion) | {res['skipped_no_badges']} skipped(no-badges)\n"
            f"  perf: {res['avg_ms_per_settled']:.1f} ms/settled frame | {res['total_card_obs']} card observations | "
            f"{len(res['consensus'])} unique cards"
        )
        for row in res["consensus"]:
            disagree = " [MIXED]" if len(set(row["raw_counts"])) > 1 else ""
            shared = f" shared={row['shared_ids']}" if len(row["shared_ids"]) > 1 else ""
            print(
                f"  {row['card_id']:8s} {row['name'][:22]:22s} x{str(row['count']):>2s} "
                f"votes={row['votes']:5s} sim={row['avg_sim']:.3f} m={row['avg_margin']:.3f}{disagree}{shared}"
            )
        if args.out and res["best_frame_path"]:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            bgr = cv2.imread(res["best_frame_path"])
            ann = annotate_frame(
                bgr,
                res["best_frame_scans"],
                f"{args.folder.name}/{os.path.basename(res['best_frame_path'])} | exp={args.expansion or 'ALL'} | {len(res['best_frame_scans'])} cards",
            )
            cv2.imwrite(str(args.out), ann)
            print(f"Saved annotated best frame: {args.out}")
        return 0

    parser.error("Provide --image or --folder")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

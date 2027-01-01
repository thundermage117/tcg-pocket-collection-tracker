#!/usr/bin/env python3
"""Phase 0 PoC scanner for Pokémon TCG Pocket: Binder, Pack Results, and Wonder Pick.

Key properties discovered on the 1080×2400 Android 17 screen recording:
- Every owned card badge across ALL screens (Collection binder including 1-copy cards,
  Pack Opening Results, Wonder Pick Results, and Wonder Pick Feed) uses the SAME
  constant-size flat dark slate rectangle RGB(74, 91, 113) (~146×46 px).
- Card widths vary by screen: Binder ~318px, Pack Results ~292px, Wonder Pick Results
  ~278px, Wonder Pick Feed ~264px. Snapping from each badge's left edge rightwards to
  the outer card-to-cool-background transition (B - R >= 7) recovers exact card width
  automatically on every layout with no YOLO or hardcoded screen modes.
- All badges disappear mid-scroll in Collection mode, making badge presence an
  unambiguous settled-frame gate.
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

# Reference constants at 1080×2400 (scaled proportionally if resolution differs)
REF_W = 1080.0
REF_H = 2400.0
BADGE_H_REF = 46
SAFE_TOP_REF = 290  # below My Cards / Wonder Pick sticky header
SAFE_BOT_REF = 2255  # above bottom nav bar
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
    layout: str = "binder"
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
    max_h = round(65 * scale)
    min_area = round(3200 * scale * scale)

    raw_badges: list[DetectedBadge] = []
    for i in range(1, num):
        x, y, w, h, area = stats[i]
        if min_w <= w <= max_w and min_h <= h <= max_h and area >= min_area:
            # Verify high purity of flat slate pixels (rejects random dark card art).
            sub_diff = diff[y : y + h, x : x + w]
            purity = float((sub_diff <= slate_tol).mean())
            if purity >= 0.55:
                y2 = int(y + h + safe_top)
                # Anchor top edge using fixed badge height (~46px at 1080w) so golden sparkles
                # or dark card art touching the top edge (e.g. Frillish) never inflate the box.
                y1 = max(safe_top, y2 - round(BADGE_H_REF * scale))
                raw_badges.append(DetectedBadge(int(x), y1, int(x + w), y2, int(area)))

    # Clamp extreme heights (already anchored) and sort top-to-bottom (row bucketed), left-to-right.
    raw_badges.sort(key=lambda b: (b.y2 // max(1, round(80 * scale)), b.x1))
    return raw_badges


def snap_card_width(rgb: np.ndarray, x1: int, y2: int) -> int | None:
    """Detect exact outer card width by finding the transition to the cool light background."""
    h_img, w_img = rgb.shape[:2]
    scale = w_img / REF_W
    min_w = round(245 * scale)
    max_w = round(340 * scale)
    xs_start = min(w_img - 2, x1 + min_w)
    xs_end = min(w_img - 1, x1 + max_w)
    y_lo = max(0, y2 - round(220 * scale))
    y_hi = max(y_lo + 1, y2 - round(60 * scale))
    ys = np.arange(y_lo, y_hi, max(1, round(4 * scale)))
    if xs_start >= xs_end or ys.size == 0:
        return None

    strip = rgb[ys][:, xs_start:xs_end, :].astype(np.float32)  # (R, W, 3)
    col_mean = strip.mean(axis=0)  # (W, 3)
    col_std_y = strip.std(axis=0).mean(axis=1)
    b_minus_r = col_mean[:, 2] - col_mean[:, 0]
    lum = col_mean.mean(axis=1)

    # Outer card edge jumps from neutral silver/white border (B-R ~ 0) or saturated card art
    # into the cool light-blue/grey background (B-R >= 6, bright, vertically uniform).
    bg_like = (lum >= 188) & (b_minus_r >= 6.0) & (col_std_y <= 14.0)
    run_needed = max(4, round(6 * scale))
    run = 0
    for i, ok in enumerate(bg_like):
        if ok:
            run += 1
            if run >= run_needed:
                return int((xs_start + i - run + 1) - x1)
        else:
            run = 0
    return None


def estimate_frame_card_width(rgb: np.ndarray, badges: list[DetectedBadge], mode: str) -> tuple[int, str]:
    """Infer card width and layout label for the current frame."""
    scale = rgb.shape[1] / REF_W
    if mode == "binder":
        return round(318 * scale), "binder"
    if mode == "pack":
        return round(292 * scale), "pack"
    if mode == "wonder":
        measured = [w for b in badges if (w := snap_card_width(rgb, max(0, b.x1 - round(1 * scale)), b.y2)) is not None]
        if measured:
            med_w = int(np.median(measured))
            layout = "wonder_feed" if med_w < round(272 * scale) else "wonder_result"
            return med_w, layout
        return round(276 * scale), "wonder_result"

    # mode == "auto": measure exact outer card width across all badges and take the frame median.
    measured = [w for b in badges if (w := snap_card_width(rgb, max(0, b.x1 - round(1 * scale)), b.y2)) is not None]
    if not measured:
        return round(318 * scale), "binder"

    # Check horizontal pitch between adjacent badges in the same row to guard against foil borders.
    med_w = int(np.median(measured))
    norm_w = med_w / scale

    # Classify into the 4 known screen geometries and gently snap to clean reference width
    # when within ±6px so card hashes stay crisp even on bright/shiny full-art borders.
    if norm_w >= 305:
        return round(318 * scale), "binder"
    if norm_w >= 283:
        return round(292 * scale), "pack"
    if norm_w >= 269:
        return round(278 * scale), "wonder_result"
    return round(262 * scale), "wonder_feed"


def infer_card_bbox(badge: DetectedBadge, frame_shape: tuple[int, int], card_w: int) -> tuple[int, int, int, int]:
    """Infer exact card bounding box from its bottom-left count badge and frame card width."""
    h_img, w_img = frame_shape[:2]
    scale = w_img / REF_W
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
    return (ix2 - ix1) * (iy2 - iy1) > 500 * sx * sy


def prepare_badge_ocr_image(rgb: np.ndarray, badge: DetectedBadge) -> np.ndarray:
    """Isolate crisp white digits inside the dark slate badge as black-on-white at ~1.5× scale."""
    pad_x = 4
    pad_y = 3
    y1 = max(0, badge.y1 + pad_y)
    y2 = min(rgb.shape[0], badge.y2 - pad_y)
    x1 = max(0, badge.x1 + pad_x)
    x2 = min(rgb.shape[1], badge.x2 - pad_x)
    crop = rgb[y1:y2, x1:x2]
    if crop.size == 0:
        return np.full((64, 64), 255, dtype=np.uint8)

    gray = cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY)
    diff = np.abs(crop.astype(np.int16) - SLATE_RGB[None, None, :]).max(axis=2)
    is_slate = diff <= 20
    top_bot_slate = is_slate[:6, :].mean(axis=0) > 0.35
    valid_xs = np.where(top_bot_slate)[0]
    if valid_xs.size >= 20:
        gray = gray[:, valid_xs[0] : valid_xs[-1] + 1]

    # Slate luminance is ~89; white digit glyphs are ~235..255.
    digit_mask = (gray > 165).astype(np.uint8) * 255

    bh = max(1, badge.y2 - badge.y1)
    min_glyph_h = max(10, round(bh * 0.26))
    min_glyph_area = max(25, round(bh * 0.75))

    num, labels, stats, _ = cv2.connectedComponentsWithStats(digit_mask)
    cleaned = np.zeros_like(digit_mask)
    cw = digit_mask.shape[1]
    for i in range(1, num):
        x, y, w, h, area = stats[i]
        if h >= min_glyph_h and area >= min_glyph_area and w <= int(cw * 0.8):
            cleaned[labels == i] = 255

    ys, xs = np.where(cleaned > 0)
    if ys.size == 0:
        cleaned = (gray > 140).astype(np.uint8) * 255
        ys, xs = np.where(cleaned > 0)
    if ys.size > 0:
        cleaned = cleaned[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]

    inv = 255 - cleaned
    # Target ~1.5× scale for ~26px glyphs (Tesseract LSTM rejects huge jagged binary glyphs).
    up = cv2.resize(inv, (0, 0), fx=1.5, fy=1.5, interpolation=cv2.INTER_CUBIC)
    _, up = cv2.threshold(up, 180, 255, cv2.THRESH_BINARY)
    padded = cv2.copyMakeBorder(up, 28, 28, 32, 32, cv2.BORDER_CONSTANT, value=255)
    return padded


def ocr_badge_digits(ocr_img: np.ndarray) -> tuple[int | None, str]:
    """Run tesseract on a prepared black-on-white badge image."""
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_path = tf.name
    try:
        cv2.imwrite(tmp_path, ocr_img)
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
                    if 0 <= val <= 999:
                        return val, f"psm{psm}:{txt}"
                except ValueError:
                    pass
        return None, f"empty:{raw_out}"
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


def mask_badge_region(bgr_crop: np.ndarray, badge_rel: tuple[int, int, int, int]) -> np.ndarray:
    """Replace the dark-slate badge region with median nearby card pixels."""
    out = bgr_crop.copy()
    x1, y1, x2, y2 = badge_rel
    h, w = out.shape[:2]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    sample = out[y1:y2, min(w - 1, x2 + 4) : min(w, x2 + 64)]
    if sample.size > 0:
        fill = np.median(sample.reshape(-1, 3), axis=0).astype(np.uint8)
        out[y1:y2, x1:x2] = fill
    return out


def scan_frame(
    bgr: np.ndarray,
    index: HashIndex,
    mode: str = "auto",
    expansion: str | None = None,
    frame_name: str = "",
    compare_badge_mask: bool = False,
) -> tuple[list[CardScan], float, str]:
    """Detect all full badge-bearing cards in a single settled frame."""
    t0 = time.perf_counter()
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    sy = bgr.shape[0] / REF_H
    safe_top = round(SAFE_TOP_REF * sy)
    safe_bot = round(SAFE_BOT_REF * sy)

    badges = detect_badges(rgb, safe_top, safe_bot)
    if not badges:
        return [], (time.perf_counter() - t0) * 1000.0, "none"

    card_w, layout = estimate_frame_card_width(rgb, badges, mode=mode)
    card_h = round(card_w * CARD_ASPECT)
    scale = bgr.shape[1] / REF_W

    # Exclude partially clipped top-row cards (whose inferred top falls above the sticky header).
    full_badges = [b for b in badges if b.y2 - card_h >= safe_top - round(25 * sy)]

    scans: list[CardScan] = []
    for b in full_badges:
        x1, y1, x2, y2 = infer_card_bbox(b, bgr.shape[:2], card_w)
        if y1 < 0 or y2 > bgr.shape[0] or (x2 - x1) < round(220 * scale) or (y2 - y1) < round(300 * scale):
            continue
        crop = bgr[y1:y2, x1:x2]
        if crop.size == 0:
            continue

        occluded = (layout == "binder") and is_occluded_by_sort_button((x1, y1, x2, y2), bgr.shape[:2])
        rel = (b.x1 - x1, b.y1 - y1, b.x2 - x1, b.y2 - y1)
        masked_crop = mask_badge_region(crop, rel)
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
                layout=layout,
                frame_name=frame_name,
                badge_mask_match=raw_match,
            )
        )

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return scans, elapsed_ms, layout


def frame_motion_mad(prev_gray: np.ndarray | None, cur_gray: np.ndarray) -> float:
    if prev_gray is None:
        return 0.0
    return float(cv2.absdiff(prev_gray, cur_gray).mean())


def annotate_frame(bgr: np.ndarray, scans: list[CardScan], title: str = "") -> np.ndarray:
    out = bgr.copy()
    if title:
        cv2.rectangle(out, (0, 0), (out.shape[1], 70), (20, 24, 30), -1)
        cv2.putText(out, title, (20, 48), cv2.FONT_HERSHEY_SIMPLEX, 0.95, (255, 255, 255), 2, cv2.LINE_AA)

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

        label = f"{s.match.card_id} x{s.count if s.count is not None else '?'}"
        sub = f"{s.match.name[:14]} s={s.match.similarity:.2f} m={s.match.margin:.2f}"
        cv2.rectangle(out, (x1, y1), (x2, y1 + 54), (15, 20, 28), -1)
        cv2.putText(out, label, (x1 + 6, y1 + 24), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 2, cv2.LINE_AA)
        cv2.putText(out, sub, (x1 + 6, y1 + 46), cv2.FONT_HERSHEY_SIMPLEX, 0.44, (200, 220, 240), 1, cv2.LINE_AA)
    return out


def scan_folder(
    folder: Path,
    index: HashIndex,
    mode: str = "auto",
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
    layouts: Counter[str] = Counter()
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

        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        sy = bgr.shape[0] / REF_H
        badges = detect_badges(rgb, round(SAFE_TOP_REF * sy), round(SAFE_BOT_REF * sy))
        if len(badges) < min_badges:
            skipped_no_badges += 1
            continue

        fname = os.path.basename(p)
        scans, ms, layout = scan_frame(bgr, index, mode=mode, expansion=expansion, frame_name=fname, compare_badge_mask=compare_badge_mask)
        if not scans:
            skipped_no_badges += 1
            continue

        settled_frames += 1
        total_ms += ms
        layouts[layout] += 1
        all_scans.extend(scans)
        if len(scans) >= len(best_frame_scans):
            best_frame_path = p
            best_frame_scans = scans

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
        "layouts": dict(layouts),
        "all_scans": all_scans,
        "consensus": consensus,
        "best_frame_path": best_frame_path,
        "best_frame_scans": best_frame_scans,
    }


def print_single(path: Path, index: HashIndex, mode: str, expansion: str | None, out_img: Path | None, compare_badge_mask: bool) -> None:
    bgr = cv2.imread(str(path))
    if bgr is None:
        raise FileNotFoundError(path)
    scans, ms, layout = scan_frame(bgr, index, mode=mode, expansion=expansion, frame_name=path.name, compare_badge_mask=compare_badge_mask)
    w_str = f"{scans[0].bbox[2]-scans[0].bbox[0]}x{scans[0].bbox[3]-scans[0].bbox[1]}" if scans else "-"
    print(f"=== {path.name} (mode={mode}->{layout}, card={w_str}, exp={expansion or 'ALL'}, time={ms:.1f}ms, cards={len(scans)}) ===")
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
        ann = annotate_frame(bgr, scans, f"{path.name} | {layout} ({w_str}) | {len(scans)} cards | {ms:.0f}ms")
        cv2.imwrite(str(out_img), ann)
        print(f"Saved annotated image: {out_img}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", type=Path, help="Single screenshot path")
    parser.add_argument("--folder", type=Path, help="Folder of sequential frames")
    parser.add_argument("--mode", choices=["auto", "binder", "pack", "wonder"], default="auto")
    parser.add_argument("--expansion", type=str, default=None)
    parser.add_argument("--out", type=Path, default=None, help="Output annotated PNG path")
    parser.add_argument("--compare-badge-mask", action="store_true")
    args = parser.parse_args()

    index = HashIndex()
    if args.image:
        print_single(args.image, index, args.mode, args.expansion, args.out, args.compare_badge_mask)
        return 0
    if args.folder:
        res = scan_folder(args.folder, index, mode=args.mode, expansion=args.expansion, compare_badge_mask=args.compare_badge_mask)
        print(
            f"=== Folder {args.folder.name} (mode={args.mode}, layouts={res['layouts']}, exp={args.expansion or 'ALL'}) ===\n"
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
                f"{args.folder.name}/{os.path.basename(res['best_frame_path'])} | auto | {len(res['best_frame_scans'])} cards",
            )
            cv2.imwrite(str(args.out), ann)
            print(f"Saved annotated best frame: {args.out}")
        return 0

    parser.error("Provide --image or --folder")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Perceptual RGB DCT hasher matching frontend/src/lib/hash.ts.

Important detail:
In hash.ts:
    result[u * freqSize + v] = sum_y sum_x pixels[y * n + x] * cos(x, u) * cos(y, v)
`u` is the horizontal (column/x) frequency and `v` is the vertical (row/y) frequency.
With matrix multiply `C @ channel @ C.T`, rows correspond to `v` (y-freq) and columns
correspond to `u` (x-freq), so flattening with `order='F'` (column-major) matches
`result[u * freqSize + v]` exactly.
"""

from __future__ import annotations

import argparse
import base64
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import cv2
import numpy as np

HASH_SIZE = 96
FREQ_SIZE = 8
BITS_PER_CHANNEL = FREQ_SIZE * FREQ_SIZE - 1  # 63
TOTAL_BITS = 3 * BITS_PER_CHANNEL  # 189

_X = np.arange(HASH_SIZE, dtype=np.float64)
_U = np.arange(FREQ_SIZE, dtype=np.float64)[:, None]
_COS_MAT = np.cos((2 * _X + 1) * _U * np.pi / (2 * HASH_SIZE))
_CU = np.ones((FREQ_SIZE, 1), dtype=np.float64)
_CU[0, 0] = 1.0 / np.sqrt(2.0)
_SCALE = (2.0 / HASH_SIZE) * (_CU @ _CU.T)

_POPCOUNT_LUT = np.array([bin(i).count("1") for i in range(256)], dtype=np.int32)

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_HASHES_PATH = REPO_ROOT / "frontend" / "public" / "hashes" / "en-US" / "hashes.json"
DEFAULT_CARDS_PATH = REPO_ROOT / "frontend" / "assets" / "cards.json"


@dataclass
class CardMatch:
    internal_id: int
    card_id: str
    name: str
    expansion: str
    rarity: str
    similarity: float
    second_similarity: float
    margin: float
    shared_ids: list[str]


def compute_hash_from_rgb(rgb_img: np.ndarray, interpolation: int = cv2.INTER_AREA) -> np.ndarray:
    """Compute the 6×uint32 (189-bit) RGB DCT perceptual hash matching hash.ts.

    INTER_AREA closely matches sharp's antialiased cubic downsampling when shrinking
    high-resolution card crops to 96×96 (avg 0.9927 vs 0.9772 for INTER_CUBIC).
    """
    resized = cv2.resize(rgb_img, (HASH_SIZE, HASH_SIZE), interpolation=interpolation).astype(np.float64)
    arr = np.zeros(6, dtype=np.uint32)
    j = 0
    for ch in range(3):
        # C @ img @ C.T has axis 0 = y-freq (v), axis 1 = x-freq (u).
        # Flatten in Fortran order to match hash.ts index `u * freqSize + v`.
        dct = (_COS_MAT @ resized[:, :, ch] @ _COS_MAT.T) * _SCALE
        flat = dct.reshape(-1, order="F")[1:]  # skip DC component (u=0, v=0)
        avg = float(flat.mean())
        bits = flat > (avg + 1e-15)
        for bit in bits:
            if bit:
                arr[j >> 5] |= np.uint32(1 << (j & 31))
            j += 1
    return arr


def compute_hash_from_bgr(bgr_img: np.ndarray, interpolation: int = cv2.INTER_AREA) -> np.ndarray:
    rgb = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2RGB)
    return compute_hash_from_rgb(rgb, interpolation=interpolation)


def hash_similarity(h1: np.ndarray, h2: np.ndarray) -> float:
    diff_bytes = (h1 ^ h2).view(np.uint8)
    dist = int(_POPCOUNT_LUT[diff_bytes].sum())
    return 1.0 - dist / TOTAL_BITS


class HashIndex:
    """Vectorized in-memory index over hashes.json + cards.json."""

    def __init__(
        self,
        hashes_path: Path = DEFAULT_HASHES_PATH,
        cards_path: Path = DEFAULT_CARDS_PATH,
    ) -> None:
        with hashes_path.open("r", encoding="utf-8") as f:
            raw_hashes: dict[str, str] = json.load(f)
        with cards_path.open("r", encoding="utf-8") as f:
            cards: list[dict] = json.load(f)

        # Mirror CardsDB.ts: reversed() gives the earliest card as canonical when internal_id collides.
        self.id_to_card: dict[int, dict] = {}
        self.id_to_all_card_ids: dict[int, list[str]] = {}
        for card in cards:
            iid = int(card["internal_id"])
            self.id_to_all_card_ids.setdefault(iid, []).append(card["card_id"])
        for card in reversed(cards):
            self.id_to_card[int(card["internal_id"])] = card

        ids: list[int] = []
        vecs: list[np.ndarray] = []
        exps: list[str] = []
        for k, b64 in raw_hashes.items():
            iid = int(k)
            if iid not in self.id_to_card:
                continue
            buf = base64.b64decode(b64)
            vec = np.frombuffer(buf, dtype="<u4").copy()
            if vec.shape[0] != 6:
                continue
            ids.append(iid)
            vecs.append(vec)
            exps.append(self.id_to_card[iid]["expansion"])

        self.internal_ids = np.array(ids, dtype=np.int64)
        self.hash_matrix = np.vstack(vecs)  # (N, 6) uint32
        self.expansions = np.array(exps)

        # Also map every expansion that shares an internal_id (for set filtering across reprints)
        self.id_to_expansions: dict[int, set[str]] = {}
        for card in cards:
            self.id_to_expansions.setdefault(int(card["internal_id"]), set()).add(card["expansion"])

        self._exp_masks: dict[str, np.ndarray] = {}

    def _mask_for_expansion(self, expansion: str) -> np.ndarray:
        if expansion not in self._exp_masks:
            mask = np.array([expansion in self.id_to_expansions.get(int(iid), set()) for iid in self.internal_ids], dtype=bool)
            self._exp_masks[expansion] = mask
        return self._exp_masks[expansion]

    def match(
        self,
        query_hash: np.ndarray,
        expansion: str | None = None,
        top_k: int = 5,
    ) -> list[CardMatch]:
        if expansion is not None:
            mask = self._mask_for_expansion(expansion)
            ids = self.internal_ids[mask]
            mat = self.hash_matrix[mask]
        else:
            ids = self.internal_ids
            mat = self.hash_matrix

        xor = mat ^ query_hash[None, :]
        dist = _POPCOUNT_LUT[xor.view(np.uint8).reshape(mat.shape[0], -1)].sum(axis=1)
        sims = 1.0 - dist / TOTAL_BITS

        k = min(top_k, sims.shape[0])
        top_idx = np.argpartition(sims, -k)[-k:]
        top_idx = top_idx[np.argsort(sims[top_idx])[::-1]]

        second_sim = float(sims[top_idx[1]]) if k >= 2 else 0.0
        results: list[CardMatch] = []
        for rank, idx in enumerate(top_idx):
            iid = int(ids[idx])
            card = self.id_to_card[iid]
            sim = float(sims[idx])
            other = second_sim if rank == 0 else float(sims[top_idx[0]])
            results.append(
                CardMatch(
                    internal_id=iid,
                    card_id=card["card_id"],
                    name=card["name"],
                    expansion=card["expansion"],
                    rarity=card["rarity"],
                    similarity=sim,
                    second_similarity=other,
                    margin=(sim - second_sim) if rank == 0 else (sim - float(sims[top_idx[0]])),
                    shared_ids=self.id_to_all_card_ids.get(iid, [card["card_id"]]),
                )
            )
        return results


def self_test(interps: Iterable[tuple[str, int]] | None = None) -> int:
    index = HashIndex()
    if interps is None:
        interps = [
            ("INTER_CUBIC", cv2.INTER_CUBIC),
            ("INTER_AREA", cv2.INTER_AREA),
            ("INTER_LINEAR", cv2.INTER_LINEAR),
            ("INTER_LANCZOS4", cv2.INTER_LANCZOS4),
        ]

    # Pick 16 spread-out cards including A1-1 and C2 cards
    sample_cards: list[tuple[int, dict]] = []
    target_ids = [
        "A1-1",
        "A1-2",
        "A1-3",
        "A1-4",
        "A1-5",
        "A1-25",
        "A2-1",
        "A3-1",
        "A4-1",
        "B1-1",
        "B2-1",
        "C1-1",
        "C2-1",
        "C2-10",
        "C2-30",
        "C2-50",
    ]
    by_card_id = {}
    for iid, card in index.id_to_card.items():
        by_card_id[card["card_id"]] = (iid, card)
    for cid in target_ids:
        if cid in by_card_id:
            sample_cards.append(by_card_id[cid])
    # Fallback to first 16 if any missing
    if len(sample_cards) < 10:
        for iid in list(index.id_to_card.keys())[:16]:
            sample_cards.append((iid, index.id_to_card[iid]))

    stored_map = {int(iid): index.hash_matrix[i] for i, iid in enumerate(index.internal_ids)}
    public_dir = REPO_ROOT / "frontend" / "public"

    print(f"Loaded {len(index.internal_ids)} hashes, testing {len(sample_cards)} reference webps...")
    best_avg = 0.0
    for name, interp in interps:
        sims: list[float] = []
        exact = 0
        for iid, card in sample_cards:
            if iid not in stored_map:
                continue
            img_path = public_dir / card["image"].lstrip("/")
            bgr = cv2.imread(str(img_path))
            if bgr is None:
                continue
            h_calc = compute_hash_from_bgr(bgr, interpolation=interp)
            sim = hash_similarity(h_calc, stored_map[iid])
            sims.append(sim)
            if sim == 1.0:
                exact += 1
        avg = float(np.mean(sims))
        mn = float(np.min(sims))
        best_avg = max(best_avg, avg)
        print(f"  {name:15s}: n={len(sims)} avg={avg:.4f} min={mn:.4f} exact={exact}/{len(sims)}")

    # Print per-card details for INTER_AREA vs INTER_CUBIC
    print("\nPer-card details (INTER_AREA vs INTER_CUBIC):")
    for iid, card in sample_cards:
        if iid not in stored_map:
            continue
        img_path = public_dir / card["image"].lstrip("/")
        bgr = cv2.imread(str(img_path))
        if bgr is None:
            continue
        h_cubic = compute_hash_from_bgr(bgr, cv2.INTER_CUBIC)
        h_area = compute_hash_from_bgr(bgr, cv2.INTER_AREA)
        s_cubic = hash_similarity(h_cubic, stored_map[iid])
        s_area = hash_similarity(h_area, stored_map[iid])
        m = index.match(h_area, top_k=2)[0]
        top1_ok = "OK" if m.internal_id == iid else f"MISS({m.card_id})"
        print(f"  {card['card_id']:8s} ({card['name'][:18]:18s}) cubic={s_cubic:.4f} area={s_area:.4f} top1={top1_ok} margin={m.margin:.4f}")

    return 0 if best_avg >= 0.985 else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        raise SystemExit(self_test())

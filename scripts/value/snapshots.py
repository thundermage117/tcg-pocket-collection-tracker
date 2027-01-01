"""Snapshot cache folder: data/latest/ holds the most recent eleet.json and rankings/lv{N}.json."""
import pathlib

DATA_DIR = pathlib.Path(__file__).resolve().parent / 'data'
LATEST = DATA_DIR / 'latest'
LEGACY_DIR = DATA_DIR / 'snapshots'


def today():
    """Always reuse a single data/latest/ folder so raw API dumps never pile up."""
    return LATEST


def latest():
    """Return data/latest/, falling back to the newest legacy dated snapshot if present."""
    if LATEST.is_dir():
        return LATEST
    if LEGACY_DIR.is_dir():
        dirs = sorted(d for d in LEGACY_DIR.iterdir() if d.is_dir())
        if dirs:
            return dirs[-1]
    raise SystemExit(f'No snapshot in {LATEST}; run without --offline')

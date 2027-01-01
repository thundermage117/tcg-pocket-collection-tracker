"""Snapshot cache (data/latest/, gitignored) and compact history archive (history/YYYY-MM-DD.csv.gz)."""
import csv
import gzip
import io
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from packs import PACKS, TWO_STAR_LEVEL

DATA_DIR = pathlib.Path(__file__).resolve().parent / 'data'
LATEST = DATA_DIR / 'latest'
HISTORY_DIR = pathlib.Path(__file__).resolve().parent / 'history'
CSV_COLUMNS = ['card_id', 'lv', 'demand', 'supply', 'wish', 'offers', 'elo', 'rank', 'votes']


def today():
    """Always reuse a single data/latest/ folder so raw API dumps never pile up."""
    return LATEST


def history_path(date_str: str) -> pathlib.Path:
    return HISTORY_DIR / f'{date_str}.csv.gz'


def latest_history() -> pathlib.Path:
    """Return the newest YYYY-MM-DD.csv.gz file in history/."""
    if HISTORY_DIR.is_dir():
        files = sorted(HISTORY_DIR.glob('*.csv.gz'))
        if files:
            return files[-1]
    raise SystemExit(f'No history archives in {HISTORY_DIR}; run without --offline')


def write_history(date_str: str, levels: dict[int, list[dict]], eleet: dict[str, dict]) -> pathlib.Path:
    """Write a lossless, deterministic gzipped CSV archive for the given date."""
    by_cid: dict[str, dict] = {}
    for level, items in levels.items():
        for i in items:
            cid = f"{PACKS[i['PackId']]}-{i['CardNumber']}"
            rec = by_cid.setdefault(cid, {})
            rec['lv'] = level
            rec['demand'] = i['DemandCount']
            rec['supply'] = i['SupplyCount']
            if level == TWO_STAR_LEVEL:
                rec['elo'] = f"{i['EloScore']:.6f}"
                rec['rank'] = i['Rank']
                rec['votes'] = i['VoteCount']

    for cid, ev in eleet.items():
        rec = by_cid.setdefault(cid, {})
        rec['wish'] = ev.get('wish', '')
        rec['offers'] = ev.get('offers', '')

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator='\n')
    writer.writerow(CSV_COLUMNS)
    for cid in sorted(by_cid):
        r = by_cid[cid]
        writer.writerow([
            cid,
            r.get('lv', ''),
            r.get('demand', ''),
            r.get('supply', ''),
            r.get('wish', ''),
            r.get('offers', ''),
            r.get('elo', ''),
            r.get('rank', ''),
            r.get('votes', ''),
        ])

    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    out = history_path(date_str)
    out.write_bytes(gzip.compress(buf.getvalue().encode('utf-8'), compresslevel=9, mtime=0))
    return out


def read_history(path: pathlib.Path) -> tuple[str, list[dict[str, str]]]:
    """Return (date_str, rows) loaded from a YYYY-MM-DD.csv.gz archive."""
    date_str = path.name.removesuffix('.csv.gz')
    text = gzip.decompress(path.read_bytes()).decode('utf-8')
    return date_str, list(csv.DictReader(io.StringIO(text)))

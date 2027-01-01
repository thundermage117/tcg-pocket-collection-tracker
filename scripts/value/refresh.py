"""Refresh value data: fetch raw API responses into data/latest/ (gitignored),
archive a compact lossless snapshot to history/YYYY-MM-DD.csv.gz, then rebuild
frontend/assets/values.json from that archive.

Run after merging a new expansion from upstream:  pnpm value:refresh
Rebuild from the newest history archive without fetching:  pnpm value:refresh --offline
Rebuild from a specific historical date:  pnpm value:refresh --offline --date YYYY-MM-DD
"""
import argparse
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_values
import fetch_eleet
import fetch_rankings
import snapshots

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--offline', action='store_true', help='Skip fetching and rebuild from scripts/value/history/')
    parser.add_argument('--date', help='Snapshot date YYYY-MM-DD (archive name when fetching, or target with --offline)')
    args = parser.parse_args()

    if args.offline:
        build_values.main(date_str=args.date)
    else:
        out_dir = snapshots.today()
        fetch_rankings.main(out_dir)
        fetch_eleet.main(out_dir)
        history_file = build_values.archive_latest(date_str=args.date, snapshot_dir=out_dir)
        build_values.build_from_history(history_file)

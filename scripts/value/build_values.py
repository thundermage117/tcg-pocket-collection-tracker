"""Build frontend/assets/values.json from compact history archives (scripts/value/history/*.csv.gz),
or archive the latest raw API fetch (data/latest/) into a new YYYY-MM-DD.csv.gz first.

Per card (keyed by card_id, e.g. "A1-266"):
  demand, supply  trade-board want/offer counts (pokemontcglivetrade, all rarities)
  wish, offers    wishlist / trade-list counts (pokemon.eleet.dev, all rarities)
  same_as         reprint of that card (same internal_id), so wish/offers are its numbers too
  ☆☆ only:
  elo, rank       community vote Elo and rank among all ☆☆ (incl. deluxe)
  adj             vote-adjusted Elo, see SHRINK_K
  votes           vote count behind the Elo
  kind            full_art | trainer | rainbow
"""
import argparse
import collections
import datetime
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import snapshots
from packs import LEVELS, PACKS, TWO_STAR_LEVEL

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CARDS = ROOT / 'frontend' / 'assets' / 'cards.json'
OUT = ROOT / 'frontend' / 'assets' / 'values.json'

# Elo of low-vote cards hasn't spread out yet (a brand-new set has ~20 votes/card vs ~1300 for
# A-series), so shrink each card toward the global ☆☆ mean by reliability votes / (votes + K).
# Mature sets all get ~0.86, so their relative order is unchanged.
SHRINK_K = 200


def load_rankings(snapshot):
    levels = {}
    for level in LEVELS:
        levels[level] = json.loads((snapshot / 'rankings' / f'lv{level}.json').read_text())['items']
    unknown = collections.Counter(i['PackId'] for items in levels.values() for i in items if i['PackId'] not in PACKS)
    # The site lists a new pack before anyone has voted or traded on it, and often before the set is in
    # cards.json. Such a pack carries no data, so skip it; stop once it does.
    has_data = {i['PackId'] for items in levels.values() for i in items
                if i['PackId'] in unknown and (i['VoteCount'] or i['DemandCount'] or i['SupplyCount'])}
    if has_data:
        sys.exit(f'Unknown PackIds (add them to scripts/value/packs.py): {dict(unknown)} '
                 f'(numbers are card counts across all rarities)')
    if unknown:
        print(f'Skipping unknown PackIds with no votes or trades yet: {dict(unknown)} (card counts)')
        levels = {level: [i for i in items if i['PackId'] in PACKS] for level, items in levels.items()}
    return levels


def classify_two_stars(cards_by_id, two_star_ids):
    """Every set prints ☆☆ as: full-art ex block -> trainer block -> rainbow ex block (reprints
    of the same ex). Verified on card images, e.g. A1 #255 vs #274 Moltres ex."""
    by_set = collections.defaultdict(list)
    for cid in two_star_ids:
        by_set[cards_by_id[cid]['expansion']].append(cards_by_id[cid])
    kinds = {}
    for cards in by_set.values():
        number = lambda c: int(c['card_id'].rsplit('-', 1)[1])
        last_trainer = max((number(c) for c in cards if c['card_type'] == 'trainer'), default=10**9)
        for c in cards:
            kinds[c['card_id']] = ('trainer' if c['card_type'] == 'trainer'
                                   else 'rainbow' if number(c) > last_trainer else 'full_art')
    return kinds


def pooled_reprints(cards):
    """A same-art reprint (e.g. A4b-1, the Deluxe Bulbasaur) shares its original's internal_id (A1-1): the game,
    the collection and eleet all treat them as one card. Map each reprint to the first card_id in cards.json order."""
    first = {}
    for c in cards:
        first.setdefault(c['internal_id'], c['card_id'])
    return {c['card_id']: first[c['internal_id']] for c in cards if first[c['internal_id']] != c['card_id']}


def archive_latest(date_str: str | None = None, snapshot_dir: pathlib.Path | None = None) -> pathlib.Path:
    """Validate data/latest/ (or snapshot_dir) and write history/YYYY-MM-DD.csv.gz."""
    snapshot = snapshot_dir or snapshots.LATEST
    if not snapshot.is_dir():
        sys.exit(f'No snapshot in {snapshot}; run without --offline')
    levels = load_rankings(snapshot)
    eleet = json.loads((snapshot / 'eleet.json').read_text())
    archive = snapshots.write_history(date_str or datetime.date.today().isoformat(), levels, eleet)
    print(f'archived {archive.relative_to(ROOT)} ({archive.stat().st_size / 1024:.1f} KB)')
    return archive


def build_from_history(history_file: pathlib.Path) -> None:
    """Rebuild frontend/assets/values.json from a single history/YYYY-MM-DD.csv.gz archive."""
    cards = json.loads(CARDS.read_text())
    cards_by_id = {c['card_id']: c for c in cards}
    date_str, rows = snapshots.read_history(history_file)
    print(f'history: {history_file.name}')

    values = collections.defaultdict(dict)
    mismatched = []
    two_star_rows = []
    for r in rows:
        cid = r['card_id']
        if r['lv']:
            lv = int(r['lv'])
            if lv == TWO_STAR_LEVEL:
                two_star_rows.append(r)
            card = cards_by_id.get(cid)
            if card is None:
                mismatched.append((cid, LEVELS[lv], None))
            else:
                if card['rarity'] != LEVELS[lv]:
                    # Sources occasionally disagree on a brand-new set's rarities; the number still matches
                    mismatched.append((cid, LEVELS[lv], card['rarity']))
                values[cid].update(demand=int(r['demand']), supply=int(r['supply']))

    mu = sum(float(r['elo']) for r in two_star_rows) / len(two_star_rows)
    for r in two_star_rows:
        cid = r['card_id']
        if cid in values:
            elo_f = float(r['elo'])
            v = int(r['votes'])
            values[cid].update(elo=round(elo_f), rank=int(r['rank']), votes=v,
                               adj=round(mu + (elo_f - mu) * v / (v + SHRINK_K)))
    for cid, kind in classify_two_stars(cards_by_id, [c for c in values if 'elo' in values[c]]).items():
        values[cid]['kind'] = kind

    for r in rows:
        cid = r['card_id']
        if r['wish'] != '' and cid in cards_by_id:
            values[cid].update(offers=int(r['offers']), wish=int(r['wish']))

    for cid, original in pooled_reprints(cards).items():
        values[cid]['same_as'] = original

    if mismatched:
        print(f'note: {len(mismatched)} ranking rows disagree with cards.json (card_id, ranking rarity, cards.json rarity): {mismatched[:5]}')

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        'generated_at': date_str,
        'two_star_count': len(two_star_rows),
        'cards': dict(sorted(values.items())),
    }, ensure_ascii=False, separators=(',', ':')))
    n2 = sum('elo' in v for v in values.values())
    print(f'wrote {len(values)} cards ({n2} with ☆☆ Elo) to {OUT.relative_to(ROOT)}')


def main(date_str: str | None = None):
    if date_str:
        history_file = snapshots.history_path(date_str)
        if not history_file.is_file():
            sys.exit(f'No history archive for {date_str}: {history_file}')
    else:
        history_file = snapshots.latest_history()
    build_from_history(history_file)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--date', help='Snapshot date YYYY-MM-DD to rebuild from scripts/value/history/')
    args = parser.parse_args()
    main(date_str=args.date)

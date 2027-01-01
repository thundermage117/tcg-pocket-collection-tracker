"""Snapshot pokemontcglivetrade.org's card ranking for every CardLevel into
data/latest/rankings/lv{N}.json, keeping only the fields build_values.py uses.

The site (https://pokemontcglivetrade.org/en/card-ranking) is client-rendered; its data
comes from the public API below, found in the site's JS bundle. Only CardLevel 6 (☆☆)
has community Elo votes; every level has trade-board demand/supply counts.
"""
import json
import pathlib
import sys
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import snapshots
from packs import TWO_STAR_LEVEL

API = 'https://pokemonvmdns.eastasia.cloudapp.azure.com/api/card-value/rankings'


def trim_item(item, level):
    out = {
        'PackId': item['PackId'],
        'CardNumber': item['CardNumber'],
        'DemandCount': item['DemandCount'],
        'SupplyCount': item['SupplyCount'],
    }
    if level == TWO_STAR_LEVEL:
        out['EloScore'] = item['EloScore']
        out['Rank'] = item['Rank']
        out['VoteCount'] = item['VoteCount']
    return out


def fetch(level):
    req = urllib.request.Request(f'{API}?cardLevel={level}&pageIndex=0&pageSize=5000', headers={
        'User-Agent': 'Mozilla/5.0',
        'Origin': 'https://pokemontcglivetrade.org',
    })
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main(out_dir=None):
    out = (out_dir or snapshots.today()) / 'rankings'
    out.mkdir(parents=True, exist_ok=True)
    for level in range(1, 11):
        data = fetch(level)
        items = sorted(
            (trim_item(i, level) for i in data['items']),
            key=lambda i: (i['PackId'], i['CardNumber']),
        )
        trimmed = {'items': items, 'totalVoteCount': data['totalVoteCount']}
        (out / f'lv{level}.json').write_text(json.dumps(trimmed, ensure_ascii=False, separators=(',', ':')))
        print(f"rankings level {level}: {len(items)} cards, {data['totalVoteCount']} votes")


if __name__ == '__main__':
    main()

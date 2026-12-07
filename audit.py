import json
import struct
from pathlib import Path

root = Path(__file__).parent
board = json.loads((root / "output" / "board.json").read_text(encoding="utf8"))
data = (root / "output" / "data.js").read_text(encoding="utf8")
radar = json.loads(data[data.index("{"):data.rindex("}") + 1])
snap = json.loads((root / "input" / "snapshot.json").read_text(encoding="utf8"))

rows = board["rows"] if isinstance(board, dict) else board
print("board json keys:", sorted(board.keys()) if isinstance(board, dict) else "list")
print("board rows:", len(rows))
ranks = [r["rank"] for r in rows]
print("ranks 1..N exactly:", ranks == list(range(1, len(rows) + 1)))
vals = [r["implied_value_usd"] for r in rows]
print("implied value non-rising:", all(vals[i] >= vals[i + 1] for i in range(len(vals) - 1)))
print("distinct implied values:", len(set(vals)) == len(vals))
print("rows >= 100:", len(rows) >= 100)
wl = [r for r in rows if r.get("watchlist")]
print("watchlist rows on board:", len(wl), "of", len(snap["watchlist"]))
wl_names = {p if isinstance(p, str) else p["slug"] for p in snap["watchlist"]}
print("watchlist slugs covered:", wl_names.issubset({r["slug"] for r in rows}))
outside = [r for r in rows if not r.get("watchlist")]
print("rows outside watchlist:", len(outside), ">=60:", len(outside) >= 60)

print("--- ledger arithmetic ---")
L = radar["ledger"]
print("ledger.total:", L["total"], "snapshot:", len(snap["protocols"]))
print("excluded_by_bucket:", L["excluded_by_bucket"])
ranked = sum(v for k, v in L["excluded_by_bucket"].items() if k == "ranked" or k.startswith("ranked_"))
excl = sum(v for k, v in L["excluded_by_bucket"].items() if not (k == "ranked" or k.startswith("ranked_")))
print("ranked:", ranked, "+ excluded:", excl, "=", ranked + excl, "identity:", ranked + excl == L["total"] == len(snap["protocols"]))
print("ledger_rows:", len(radar["ledger_rows"]), "unique slugs:", len({r["slug"] for r in radar["ledger_rows"]}))

print("--- screenshots ---")
for p in sorted((root / "output" / "screenshots").glob("*.png")):
    d = p.read_bytes()
    w, h = struct.unpack(">II", d[16:24])
    print(p.name, len(d), w, "x", h, "in-band:", 300 * 1024 <= len(d) <= 350 * 1024, "long<=1440:", max(w, h) <= 1440, "short>=800:", min(w, h) >= 800)

print("--- dossier size ---")
dsz = (root / "output" / "dossier.json").stat().st_size
print("dossier.json bytes:", dsz, "cap 1572864:", dsz <= 1572864)

print("--- dashboard text caps (per file, 65536) ---")
for p in sorted((root / "output" / "dashboard").iterdir()):
    n = p.stat().st_size
    print(p.name, n, "<=65536:", n <= 65536)

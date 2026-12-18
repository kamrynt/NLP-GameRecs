"""Merge the three CSVs into one compact games.json for the browser playable.

Same merge strategy as the Flask backend (and the deck): Summary from games.csv
is what gets embedded; price/link/reviews come from merged_data.csv, Metacritic
from games-features-edit.csv. Run from the repo root:
    python playable/scripts/build_games.py
"""
import ast, json, re
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "NLP" / "game-chatbot-backend" / "data"
OUT = ROOT / "playable" / "data" / "games.json"

def as_list(v):
    if isinstance(v, str) and v.startswith("["):
        try:
            return [str(x) for x in ast.literal_eval(v)]
        except (ValueError, SyntaxError):
            return []
    return []

def clean(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()

games = pd.read_csv(DATA / "games.csv").dropna(subset=["Summary"]).drop_duplicates("Title")
feats = pd.read_csv(DATA / "games-features-edit.csv").drop_duplicates("Title")
steam = pd.read_csv(DATA / "merged_data.csv", usecols=["Title", "price", "store_url", "Recent Reviews Summary", "All Reviews Summary"]).drop_duplicates("Title")

df = games.merge(feats[["Title", "Metacritic"]], on="Title", how="left").merge(steam, on="Title", how="left")

out = []
for _, r in df.iterrows():
    year = re.search(r"(\d{4})", str(r.get("Release Date", "")))
    meta = r.get("Metacritic")
    url = r.get("store_url")
    review = r.get("All Reviews Summary") if isinstance(r.get("All Reviews Summary"), str) else r.get("Recent Reviews Summary")
    review = review if isinstance(review, str) and not review.startswith("-") else ""
    out.append({
        "t": clean(r["Title"]),
        "y": int(year.group(1)) if year else None,
        "s": as_list(r.get("Team"))[:2],
        "r": float(r["rating"]) if pd.notna(r.get("rating")) else None,
        "g": as_list(r.get("genre")),
        "d": clean(r["Summary"]),
        "p": clean(r["price"]) if isinstance(r.get("price"), str) else "",
        "u": url if isinstance(url, str) and url.startswith("http") else "",
        "m": int(meta) if pd.notna(meta) and meta > 0 else None,
        "v": clean(review),
    })

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
print(f"{len(out)} games -> {OUT.relative_to(ROOT)}")

"""Offline retrieval test for the game recommender.

Question: given a description of a game written by someone else, does the
recommender put that game near the top?

- Queries: Steam store descriptions (merged_data.csv) for games that are also in
  the catalogue. The recommender never indexes this text; it indexes the
  summaries in games.csv.
- The game's own title words are removed from each query so it can't match on name.
- Queries that share most of their wording with the indexed summary are reported
  separately, because those are easy for any method.
- "No names" also drops words capitalised mid-sentence, since a player describing
  a mood would not type character or place names.
- Baseline: TF-IDF keyword search over the same summaries.

    pip install numpy pandas scikit-learn onnxruntime 'tokenizers<1'
    python playable/eval/evaluate.py        # from the repo root
"""
import json, re
from pathlib import Path
import numpy as np, pandas as pd, onnxruntime as ort
from tokenizers import Tokenizer
from sklearn.feature_extraction.text import TfidfVectorizer

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "NLP" / "game-chatbot-backend" / "data"
MODEL = ROOT / "docs" / "models" / "Xenova" / "all-MiniLM-L6-v2"
DIM, PAD = 384, 0
STOP = {"the", "of", "and", "a", "an", "in", "to", "for", "on", "at", "with"}

games = json.loads((ROOT / "playable/data/games.json").read_text())
raw = (ROOT / "playable/data/embeddings.bin").read_bytes()
n = len(games)
vecs = np.frombuffer(raw, np.int8, n * DIM).reshape(n, DIM).astype(np.float32)
vecs = vecs * np.frombuffer(raw, np.float32, n, n * DIM)[:, None]

tok = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
sess = ort.InferenceSession(str(MODEL / "onnx/model_quantized.onnx"))


def embed(texts, batch=32):
    out = []
    for i in range(0, len(texts), batch):
        seqs = [tok.encode(t).ids for t in texts[i:i + batch]]
        seqs = [[t for t in s if t != PAD][:256] for s in seqs]
        width = max(map(len, seqs))
        ids = np.array([s + [PAD] * (width - len(s)) for s in seqs], np.int64)
        mask = (np.arange(width) < np.array([[len(s)] for s in seqs])).astype(np.int64)
        h = sess.run(None, {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)})[0]
        v = (h * mask[..., None]).sum(1) / mask.sum(1, keepdims=True)
        out.append(v / np.linalg.norm(v, axis=1, keepdims=True))
    return np.concatenate(out)


words = lambda s: re.findall(r"[a-z0-9]+", s.lower())


def redact(text, title):
    drop = {w for w in words(title) if w not in STOP}
    return " ".join(w for w in re.split(r"\s+", text) if not (set(words(w)) & drop))


def strip_names(text):
    """Drop words capitalised mid-sentence (character, place and studio names)."""
    out, start = [], True
    for w in text.split():
        if start or not w.lstrip("\"'(“‘")[:1].isupper():
            out.append(w)
        start = w.rstrip("\"')”’")[-1:] in {".", "!", "?", ":"}
    return " ".join(out)


def overlap(q, d):
    """Share of the query's 3-word runs that also appear in the summary."""
    tri = lambda s: {tuple(s[i:i + 3]) for i in range(len(s) - 2)}
    a, b = tri(words(q)), tri(words(d))
    return len(a & b) / len(a) if a else 0


steam = pd.read_csv(DATA / "merged_data.csv", usecols=["Title", "Game Description"]).dropna()
desc = dict(zip(steam["Title"].str.strip(), steam["Game Description"]))
rows = []
for i, g in enumerate(games):
    if g["t"] in desc:
        q = redact(desc[g["t"]], g["t"])
        if len(words(q)) >= 8:
            rows.append((i, q, overlap(q, g["d"])))
target = np.array([r[0] for r in rows])
queries = [r[1] for r in rows]
hard = np.array([r[2] < 0.2 for r in rows])


def ranks(scores):
    own = scores[np.arange(len(target)), target][:, None]
    return (scores > own).sum(1) + 1


tfidf = TfidfVectorizer(stop_words="english", sublinear_tf=True)
docs = tfidf.fit_transform(g["d"] for g in games)


def run(qs):
    sb, kw = embed(qs) @ vecs.T, (tfidf.transform(qs) @ docs.T).toarray()
    place = lambda m: (-m).argsort(1).argsort(1) + 1
    both = 1 / (60 + place(sb)) + 1 / (60 + place(kw))  # reciprocal rank fusion, usual k=60
    return {"SBERT (this project)": ranks(sb), "TF-IDF keyword search": ranks(kw), "Both combined (RRF)": ranks(both)}


systems = run(queries)
nameless = run([strip_names(q) for q in queries])

report = {"catalogue": n, "queries": len(rows), "reworded_queries": int(hard.sum())}
print(f"{n} games, {len(rows)} queries, {hard.sum()} of them reworded (<20% shared phrasing)")
for name in systems:
    for label, x in (("all", systems[name]), ("reworded", systems[name][hard]), ("reworded, no names", nameless[name][hard])):
        res = {f"hit@{k}": round(float((x <= k).mean()), 3) for k in (1, 3, 5, 10)}
        res["mrr"] = round(float((1 / x).mean()), 3)
        report[f"{name} / {label}"] = res
        print(f"{name:24}{label:20}", res)

# Paired bootstrap: how sure are we about each hit@3 gap to the current SBERT ranking?
rng = np.random.default_rng(0)
for label, res in (("reworded", systems), ("reworded, no names", nameless)):
    base = res["SBERT (this project)"][hard] <= 3
    for other in ("TF-IDF keyword search", "Both combined (RRF)"):
        d = (res[other][hard] <= 3).astype(float) - base
        boot = d[rng.integers(0, len(d), (10000, len(d)))].mean(1)
        key = f"hit@3 gain over SBERT: {other} / {label}"
        report[key] = {"gain": round(float(d.mean()), 3), "ci95": np.percentile(boot, [2.5, 97.5]).round(3).tolist()}
        print(key, report[key])

# Original Flask merge: how many rows does it index per unique game?
g0 = pd.read_csv(DATA / "games.csv").dropna(subset=["Summary"])
f0 = pd.read_csv(DATA / "games-features-edit.csv", usecols=["Title"])
s0 = steam[["Title"]]
app = g0[["Title"]].merge(f0, on="Title", how="left").merge(s0, on="Title", how="left")
report["original_app_rows"], report["original_app_unique"] = len(app), int(app["Title"].nunique())
pos = {g["t"]: i for i, g in enumerate(games)}
idx = np.array([pos.get(t.strip(), -1) for t in app["Title"]])
S = embed(queries) @ vecs.T
top3 = [[idx[idx >= 0][j] for j in np.argsort(-row[idx[idx >= 0]], kind="stable")[:3]] for row in S]
report["original_app_top3_with_repeat"] = round(float(np.mean([len(set(t)) < 3 for t in top3])), 3)
report["coverage"] = {k: round(sum(1 for g in games if g[f]) / n, 3) for k, f in (("price", "p"), ("metacritic", "m"), ("genre", "g"))}
print({k: report[k] for k in ("original_app_rows", "original_app_unique", "original_app_top3_with_repeat", "coverage")})
(Path(__file__).parent / "results.json").write_text(json.dumps(report, indent=2) + "\n")

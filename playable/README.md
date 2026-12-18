# Ask Pinki: the game recommender, playable in the browser

A static, backend-free version of the SBERT game recommender. Describe a game in your own words and
`all-MiniLM-L6-v2` (the same sentence-transformer the Flask app uses) ranks 1,098 games by cosine
similarity, all on the visitor's device.

**How it works**
1. `scripts/build_games.py` merges the three CSVs from `NLP/game-chatbot-backend/data` on title
   (summary from `games.csv`, price, link and reviews from `merged_data.csv`, Metacritic from
   `games-features-edit.csv`) into `data/games.json`.
2. `scripts/embed_games.mjs` embeds every summary ahead of time (384-d, L2-normalised) and stores
   them as int8 with a per-vector scale in `data/embeddings.bin` (416 KB).
3. In the browser, transformers.js runs the quantised ONNX model (23 MB, self-hosted)
   on the query (model files live in `docs/models`), then a dot product against every game gives the top matches.

**Build**
```bash
cd playable
npm install
npm run data     # only if the CSVs change
npm run embed    # only if games.json changes (downloads fp32 weights from the Hugging Face Hub)
npm run build    # writes the static site to ../docs
```
Serve `docs/` from any static host. On GitHub Pages, set the source to `main` and `/docs`.
To try it locally: `python3 -m http.server -d ../docs`.

Built by Kamryn Tate (data engineer) and Richard Brobbey (full-stack).

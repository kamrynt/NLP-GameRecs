# NLP-GameRecs
 

An SBERT-powered game recommender: describe the game you want in plain words and get the closest
matches by meaning, not keywords. Original stack: Flask + sentence-transformers (`NLP/game-chatbot-backend`)
and React (`NLP/game-chatbot-frontend`).

## Play it in the browser
`docs/` is a static, no-backend version ("Ask Pinki") that runs the same MiniLM model in the browser
with precomputed game embeddings. Source and build steps are in [`playable/`](playable/README.md).

Team: Kamryn Tate (data engineer), Richard Brobbey (full-stack).

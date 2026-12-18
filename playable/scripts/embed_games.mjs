// Precompute SBERT (all-MiniLM-L6-v2, 384-d) embeddings for every game summary,
// so the browser only has to embed the player's query.
//
//   node scripts/embed_games.mjs            # fp32 weights from the Hugging Face Hub
//   MODEL_DIR=/path/to/models node scripts/embed_games.mjs   # local copy instead
//
// Output: data/embeddings.bin = N x 384 int8 (each vector scaled by its own max)
//         followed by N float32 scales. Vectors are L2-normalised before quantising,
//         so dot product == cosine similarity, same as util.pytorch_cos_sim.
import { pipeline, env } from '@huggingface/transformers';
import { readFileSync, writeFileSync } from 'node:fs';

const here = new URL('..', import.meta.url).pathname;
if (process.env.MODEL_DIR) { env.localModelPath = process.env.MODEL_DIR; env.allowRemoteModels = false; }

const games = JSON.parse(readFileSync(here + 'data/games.json', 'utf8'));
const embed = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: process.env.DTYPE || 'fp32' });

const DIM = 384, N = games.length;
const q = new Int8Array(N * DIM), scales = new Float32Array(N);
const BATCH = 32;
for (let i = 0; i < N; i += BATCH) {
  const texts = games.slice(i, i + BATCH).map(g => g.d);
  const out = (await embed(texts, { pooling: 'mean', normalize: true })).tolist();
  out.forEach((v, j) => {
    const k = i + j, max = Math.max(...v.map(Math.abs)), s = max / 127;
    scales[k] = s;
    for (let d = 0; d < DIM; d++) q[k * DIM + d] = Math.round(v[d] / s);
  });
  process.stdout.write(`\r${Math.min(i + BATCH, N)}/${N}`);
}
const buf = Buffer.concat([Buffer.from(q.buffer), Buffer.from(scales.buffer)]);
writeFileSync(here + 'data/embeddings.bin', buf);
console.log(`\nwrote data/embeddings.bin (${(buf.length / 1024).toFixed(0)} KB)`);

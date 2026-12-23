// KF-03D.3 test oracle: draw n of a stream, written again with BigInt from the plan text (§3.1,
// §3.3). It imports nothing from src/, and core-rng-flow.test.mjs checks it against the Random123
// known answers in tests/fixtures/rng-vectors.json before trusting it.
const M0 = 0xD2511F53n, M1 = 0xCD9E8D57n, W0 = 0x9E3779B9n, W1 = 0xBB67AE85n, MASK = 0xFFFFFFFFn;

export function philox(counter, key, rounds = 10) {
  let [c0, c1, c2, c3] = counter.map(BigInt);
  let [k0, k1] = key.map(BigInt);
  for (let r = 0; r < rounds; r++) {
    if (r > 0) { k0 = (k0 + W0) & MASK; k1 = (k1 + W1) & MASK; }
    const p0 = M0 * c0, p1 = M1 * c2;
    [c0, c1, c2, c3] = [(p1 >> 32n) ^ c1 ^ k0, p1 & MASK, (p0 >> 32n) ^ c3 ^ k1, p0 & MASK];
  }
  return [c0, c1, c2, c3].map(Number);
}

export const STREAM_ID = { world: 1, orders: 2, quests: 3, evolution: 4, harvest: 5, plant: 6 };

export function drawOf(seed, stream, n) {
  const w = philox([n % 2 ** 32, Math.floor(n / 2 ** 32), STREAM_ID[stream], 0x4B464431], seed);
  return ((w[0] >>> 5) * 2 ** 26 + (w[1] >>> 6)) / 2 ** 53;
}

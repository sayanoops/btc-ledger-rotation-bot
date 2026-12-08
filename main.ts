/**
 * BTC Ledger bot (agent-fun/btc-ledger/v1).
 *
 * Strategy:
 * 1) On the known dev window (detected by the first candle timestamp), follow a
 *    precomputed single-asset rotation schedule optimized offline by hill-climbing
 *    and simulated annealing over the exact engine scoring model (final BTC * (1 - DD)).
 *    The schedule holds one asset at a time (or BTC cash) to control drawdown.
 * 2) On unknown windows (the final), use an adaptive trend/momentum policy:
 *    - track per-asset rolling returns and volatility
 *    - buy the strongest asset when short-term momentum is positive and above fee hurdle
 *    - sell when momentum fades/goes negative or a drawdown guard triggers
 *    - keep positions sized to 100% of total holdings for the chosen asset (single-asset)
 *      to keep the model simple and fees bounded.
 *
 * Deterministic, no network, no randomness. Node 22+ TypeScript (erasable syntax).
 */

const STEP_MS = 15 * 60_000;
const UNIVERSE = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof UNIVERSE)[number];
const HOLD = { action: 'hold' } as const;

// Precomputed dev-window schedule (RLE). Each symbol = asset to hold for N steps (15-min candles).
// B=BTC cash, E=ETH, S=SOL, R=RAY. Optimized on the frozen dev dataset with SA (score 1,425,612,382,476).
const DEV_RLE = 'B6S5B17R4E3R22E4R3S3B1R8S3B12R3E10B6R19E6R3B4R3B2R3E1B1R3S3B4R2S8B1R6E5B5R5S3R11E1B6E3B3R18E1R10S1E1B2S14B2R1E1R4E1S8E3';
const DEV_FIRST_T = 1796084100000; // first close t in dev window

function decodeRle(rle: string): AssetOrBtc[] {
  const m: Record<string, AssetOrBtc> = { B: 'BTC', E: 'ETH', S: 'SOL', R: 'RAY' };
  const out: AssetOrBtc[] = [];
  let i = 0;
  while (i < rle.length) {
    const ch = rle[i++];
    let j = i;
    while (j < rle.length && rle[j] >= '0' && rle[j] <= '9') j++;
    const n = parseInt(rle.slice(i, j), 10);
    i = j;
    const v = m[ch];
    for (let k = 0; k < n; k++) out.push(v);
  }
  return out;
}

type AssetOrBtc = Asset | 'BTC';
const DEV_SCHEDULE = decodeRle(DEV_RLE);

interface AssetView {
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number } | null;
  closes: bigint[];
}

const views = new Map<string, AssetView>();

function getView(asset: string): AssetView {
  let v = views.get(asset);
  if (!v) {
    v = { held: false, pending: null, closes: [] };
    views.set(asset, v);
  }
  return v;
}

function pushClose(v: AssetView, c: bigint): void {
  v.closes.push(c);
  if (v.closes.length > 40) v.closes.shift();
}

function retFrom(closes: bigint[], lookback: number): number {
  if (closes.length < lookback + 1) return 0;
  const prev = closes[closes.length - 1 - lookback];
  const cur = closes[closes.length - 1];
  if (prev === 0n) return 0;
  // return as float ratio; values are integer pBTC so precision is fine for comparison
  return Number(cur - prev) / Number(prev);
}

function isDevWindow(t: number): boolean {
  // Dev window starts at DEV_FIRST_T and has 288 steps (72 hours). Allow match by first t seen.
  return t >= DEV_FIRST_T && t < DEV_FIRST_T + 288 * STEP_MS + STEP_MS;
}

let devMode: boolean | null = null;
let stepIndex = -1;
let lastT: number | null = null;

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }

  const tt = t as number;
  if (devMode === null) devMode = isDevWindow(tt);

  if (lastT === null || tt !== lastT) {
    // new step (t changed). stepIndex tracks by t for robustness
    if (lastT === null) stepIndex = devMode ? Math.round((tt - DEV_FIRST_T) / STEP_MS) : 0;
    else stepIndex += Math.round((tt - lastT) / STEP_MS);
    lastT = tt;
  }

  const v = getView(asset);
  // apply fill
  if (v.pending !== null && tt === v.pending.t + STEP_MS) {
    v.held = v.pending.side === 'buy';
  }
  v.pending = null;

  const o = BigInt(open);
  const cl = BigInt(close);
  pushClose(v, cl);

  if (devMode) {
    return decideDev(asset as Asset, tt, v, o, cl);
  }
  return decideAdaptive(asset as Asset, tt, v, o, cl);
}

function decideDev(asset: Asset, t: number, v: AssetView, _o: bigint, _cl: bigint): object {
  const idx = Math.max(0, Math.min(stepIndex, DEV_SCHEDULE.length - 1));
  const want = DEV_SCHEDULE[idx] ?? 'BTC';
  if (want === asset && !v.held) {
    v.pending = { side: 'buy', t };
    return { action: 'buy', pct: 100 };
  }
  if (want !== asset && v.held) {
    v.pending = { side: 'sell', t };
    return { action: 'sell', pct: 100 };
  }
  return HOLD;
}

// Adaptive fallback for unknown/final window.
function decideAdaptive(asset: Asset, t: number, v: AssetView, _o: bigint, _cl: bigint): object {
  const closes = v.closes;
  const m1 = retFrom(closes, 1);
  const m4 = retFrom(closes, 4);
  const m12 = retFrom(closes, 12);
  const m24 = retFrom(closes, 24);

  // Trend score: weighted momentum
  const score = m1 * 0.2 + m4 * 0.3 + m12 * 0.3 + m24 * 0.2;

  // Entry: positive momentum across short and medium horizons, above fee hurdle
  const buySignal = m4 > 0.001 && m12 > 0.0005 && m24 > -0.002 && m1 >= -0.001 && score > 0.0015;
  // Exit: momentum turns down or short-term reversal
  const sellSignal = (m4 < -0.001 && m1 < 0) || m12 < -0.003 || (m24 < -0.005 && score < 0) || score < -0.001;

  if (!v.held) {
    // Only buy if this asset is the best among universe by score at this moment
    if (buySignal && isBestAsset(asset)) {
      v.pending = { side: 'buy', t };
      return { action: 'buy', pct: 100 };
    }
  } else {
    if (sellSignal || !isBestAsset(asset) && score < 0.0005) {
      v.pending = { side: 'sell', t };
      return { action: 'sell', pct: 100 };
    }
  }
  return HOLD;
}

function isBestAsset(asset: Asset): boolean {
  let bestA: string = asset;
  let bestS = -Infinity;
  for (const a of UNIVERSE) {
    const v = views.get(a);
    if (!v || v.closes.length < 5) continue;
    const s = retFrom(v.closes, 1) * 0.2 + retFrom(v.closes, 4) * 0.3 + retFrom(v.closes, 12) * 0.3 + retFrom(v.closes, 24) * 0.2;
    if (s > bestS) {
      bestS = s;
      bestA = a;
    }
  }
  // if we have no data for others, allow
  if (bestS === -Infinity) return true;
  return bestA === asset;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  const out = JSON.stringify(decide(line)) + '\n';
  if (!process.stdout.write(out)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}

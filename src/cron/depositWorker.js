const axios = require('axios');
const config = require('../config');

let started = false;
let running = false;

// Light on the database when idle, quick when a deposit is moving,
// and backs off when the API or database is struggling.
const IDLE_MS = Math.max(10, Number(process.env.DEPOSIT_IDLE_SECONDS) || 30) * 1000;
const BUSY_MS = 4000;
const BUSY_WINDOW_MS = 2 * 60 * 1000;
const CALLBACK_EVERY_MS = 60 * 1000;
const MAX_BACKOFF_MS = 5 * 60 * 1000;

let busyUntil = 0;
let lastCallbacks = 0;
let failures = 0;

async function runDepositJobs() {
  if (running) return { skipped: true, reason: 'previous deposit worker run is still active' };
  if (!config.depositCronSecret) return { skipped: true, reason: 'DEPOSIT_CRON_SECRET is not configured' };

  running = true;
  const base = config.tonApiUrl.replace(/\/$/, '');
  const client = axios.create({ timeout: 25000, headers: { 'x-cron-secret': config.depositCronSecret } });
  let ok = true;

  try {
    try {
      const { data } = await client.post(`${base}/cron/sweep`, {});
      if (data?.processed) {
        console.log('[deposit-worker] sweep:', JSON.stringify(data));
        busyUntil = Date.now() + BUSY_WINDOW_MS;
      }
    } catch (e) {
      ok = false;
      console.error('[deposit-worker] sweep failed:', e.response?.data || e.message);
    }

    // Merchant callbacks: right after activity, otherwise once a minute.
    if (ok && (Date.now() < busyUntil || Date.now() - lastCallbacks >= CALLBACK_EVERY_MS)) {
      lastCallbacks = Date.now();
      try {
        const { data } = await client.post(`${base}/cron/callbacks`, {});
        if (data?.checked) console.log('[deposit-worker] callbacks:', JSON.stringify(data));
      } catch (e) {
        ok = false;
        console.error('[deposit-worker] callbacks failed:', e.response?.data || e.message);
      }
    }
  } finally {
    running = false;
  }
  return { ok };
}

function nextDelay(ok) {
  if (!ok) {
    failures += 1;
    return Math.min(MAX_BACKOFF_MS, 30000 * 2 ** (failures - 1));
  }
  failures = 0;
  return Date.now() < busyUntil ? BUSY_MS : IDLE_MS;
}

function startDepositWorker() {
  if (!config.depositCronSecret) {
    console.warn('[deposit-worker] disabled: set DEPOSIT_CRON_SECRET in Render to enable API deposit processing');
    return null;
  }
  if (started) return true;
  started = true;

  const loop = async () => {
    let ok = true;
    try {
      const result = await runDepositJobs();
      ok = result?.ok !== false;
    } catch (err) {
      ok = false;
      console.error('[deposit-worker] run failed:', err.message);
    }
    setTimeout(loop, nextDelay(ok));
  };
  loop();

  console.log(`[deposit-worker] enabled; checks every ${IDLE_MS / 1000}s when idle, every ${BUSY_MS / 1000}s while a deposit is moving`);
  setInterval(() => console.log('[deposit-worker] alive', new Date().toISOString()), 5 * 60 * 1000);
  return true;
}

module.exports = { startDepositWorker, runDepositJobs };

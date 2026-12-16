const axios = require('axios');
const cron = require('node-cron');
const config = require('../config');

let scheduledTask = null;
let running = false;

async function runDepositJobs() {
  if (running) return { skipped: true, reason: 'previous deposit worker run is still active' };
  if (!config.depositCronSecret) return { skipped: true, reason: 'DEPOSIT_CRON_SECRET is not configured' };

  running = true;
  const base = config.tonApiUrl.replace(/\/$/, '');
  const client = axios.create({
    timeout: 25000,
    headers: { 'x-cron-secret': config.depositCronSecret },
  });

  try {
    // Separate bounded API jobs keep slow merchant callbacks from blocking
    // the on-chain deposit detection/sweep pass.
    const [sweep, callbacks] = await Promise.allSettled([
      client.post(`${base}/cron/sweep`, {}),
      client.post(`${base}/cron/callbacks`, {}),
    ]);

    if (sweep.status === 'fulfilled') {
      // Only log runs that did something, to keep logs readable.
      if (sweep.value.data?.processed) console.log('[deposit-worker] sweep:', JSON.stringify(sweep.value.data));
    } else {
      console.error('[deposit-worker] sweep failed:', sweep.reason?.response?.data || sweep.reason?.message);
    }

    if (callbacks.status === 'fulfilled') {
      if (callbacks.value.data?.checked) console.log('[deposit-worker] callbacks:', JSON.stringify(callbacks.value.data));
    } else {
      console.error('[deposit-worker] callbacks failed:', callbacks.reason?.response?.data || callbacks.reason?.message);
    }

    return { sweep: sweep.status, callbacks: callbacks.status };
  } finally {
    running = false;
  }
}

function startDepositWorker() {
  if (!config.depositCronSecret) {
    console.warn('[deposit-worker] disabled: set DEPOSIT_CRON_SECRET in Render to enable API deposit processing');
    return null;
  }
  if (scheduledTask) return scheduledTask;

  // Start immediately, then every 10 seconds. The local lock prevents overlap
  // within this Render process; the API must still enforce its DB-level lock.
  runDepositJobs().catch((err) => console.error('[deposit-worker] initial run failed:', err.message));
  scheduledTask = cron.schedule('*/10 * * * * *', () => {
    runDepositJobs().catch((err) => console.error('[deposit-worker] scheduled run failed:', err.message));
  });
  console.log('[deposit-worker] enabled; sweep and callback retry run every 10 seconds');
  // Idle runs are silent, so print a heartbeat every 5 minutes to show the worker is alive.
  setInterval(() => console.log('[deposit-worker] alive', new Date().toISOString()), 5 * 60 * 1000);
  return scheduledTask;
}

module.exports = { startDepositWorker, runDepositJobs };

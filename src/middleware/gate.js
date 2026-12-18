const store = require('../db/store');
const config = require('../config');

// Maintenance mode is checked on EVERY message and callback - that was a
// Postgres round trip per update even though it changes maybe once a month.
// Cache it in memory for 10s; /toggle_maintenance in admin.js calls
// invalidate() so an admin flip takes effect immediately instead of waiting
// out the cache window.
let cached = { value: 'off', expiresAt: 0 };

// Suspended users are checked on every update too, cached for 60s per user.
const banCache = new Map();
async function isBanned(userId) {
  const hit = banCache.get(userId);
  if (hit && Date.now() < hit.expiresAt) return hit.value;
  let value = false;
  try { value = await store.isBanned(userId); } catch { return false; } // never lock people out because the DB hiccuped
  banCache.set(userId, { value, expiresAt: Date.now() + 60_000 });
  return value;
}
function invalidateBan(userId) { banCache.delete(userId); }

async function getMaintenance() {
  if (Date.now() < cached.expiresAt) return cached.value;
  const value = await store.getConfig('maintenance', 'off');
  cached = { value, expiresAt: Date.now() + 10_000 };
  return value;
}

function invalidate() {
  cached.expiresAt = 0;
}

async function gate(ctx, next) {
  const u = ctx.from?.id;
  if (!u) return next();

  const maintenance = await getMaintenance();
  const isAdmin = String(u) === String(config.botAdminId);

  if (maintenance === 'on' && !isAdmin) {
    if (ctx.callbackQuery) {
      return ctx.answerCbQuery('🚧 Bot under maintenance.', { show_alert: true }).catch(() => {});
    }
    return ctx.reply('🚧 <b>Bot under maintenance.</b>', { parse_mode: 'HTML' });
  }

  if (!isAdmin && await isBanned(u)) {
    if (ctx.callbackQuery) {
      return ctx.answerCbQuery('🚫 Your account has been suspended.', { show_alert: true }).catch(() => {});
    }
    return ctx.reply('🚫 <b>Your account has been suspended.</b>', { parse_mode: 'HTML' });
  }

  // Fire-and-forget: the handler downstream doesn't need to wait on this
  // write to know who the user is (only used for admin's /users list later).
  if (ctx.message && ctx.from) {
    store.upsertUser(u, { username: ctx.from.username, firstName: ctx.from.first_name }).catch(() => {});
  }

  return next();
}

module.exports = gate;
module.exports.invalidateMaintenanceCache = invalidate;
module.exports.invalidateBanCache = invalidateBan;

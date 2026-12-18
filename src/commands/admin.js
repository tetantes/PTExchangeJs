const { em } = require('../lib/emoji');
const store = require('../db/store');
const { editOrSend } = require('../lib/ui');
const config = require('../config');
const gate = require('../middleware/gate');
const gateway = require('../lib/gateway');
const { typedHtml } = require('../lib/htmlFix');

function isAdmin(userId) {
  return String(userId) === String(config.botAdminId);
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const short = (a) => (a && a.length > 20 ? `${a.slice(0, 8)}...${a.slice(-6)}` : a || '—');
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
const BACK = [{ text: '🔙 Back to Admin', callback_data: '/admin' }];

// Returns true when the caller is NOT the admin (and has been told so).
async function deny(ctx) {
  if (isAdmin(ctx.from.id)) return false;
  if (ctx.callbackQuery) await ctx.answerCbQuery('❌ Admin only', { show_alert: true }).catch(() => {});
  else await ctx.reply(`${em('5210952531676504517', '❌')} Admin only.`, { parse_mode: 'HTML' });
  return true;
}

// Edit the tapped message, or send a new one when the admin typed a command.
async function show(ctx, text, keyboard) {
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery().catch(() => {});
    return editOrSend(ctx, ctx.chat.id, ctx.callbackQuery.message.message_id, text, keyboard);
  }
  return ctx.reply(text, { parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: keyboard });
}

// ── Dashboard ──────────────────────────────────────────

async function admin(ctx) {
  if (await deny(ctx)) return;

  const [stats, maintenance, apiSettings] = await Promise.all([
    store.getAdminStats(),
    store.getConfig('maintenance', 'off'),
    gateway.adminCall('get_settings'),
  ]);
  const s = apiSettings.success ? apiSettings.settings : null;

  const text =
    `${em('5427168083074628963', '💎')} <b>PTExchange Admin</b>\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `👥 Users: <b>${stats.total}</b> (+${stats.today} today, +${stats.week} this week)\n` +
    `🔑 With API key: <b>${stats.with_api_key}</b>   💼 TON wallets: <b>${stats.ton_wallets}</b>\n` +
    `🚫 Banned: <b>${stats.banned}</b>\n` +
    `🔧 Maintenance: <b>${maintenance}</b>\n` +
    (s
      ? `${em('5472030678633684592', '💸')} Fees: withdrawals <b>${s.withdrawal_fee_percent}%</b> · deposits <b>${s.deposit_fee_percent}%</b>\n` +
        `${em('5264895611517300926', '🏦')} Fee wallet: <code>${esc(short(s.fee_address))}</code>\n`
      : `💸 Fees: <i>unavailable (${esc(apiSettings.message)})</i>\n`) +
    `━━━━━━━━━━━━━━━━━━━━`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '👥 Users', callback_data: '/users' }, { text: '🔎 Find user', callback_data: '/admin_find' }],
      [{ text: '💸 Fees', callback_data: '/admin_fees' }, { text: `🔧 Maintenance: ${maintenance}`, callback_data: '/toggle_maintenance' }],
      [{ text: '📢 Broadcast', callback_data: '/broadcast' }, { text: '🚫 Banned users', callback_data: '/admin_banned' }],
    ],
  };
  return show(ctx, text, keyboard);
}

// ── Users list ─────────────────────────────────────────

const PAGE_SIZE = 20;

function renderUserPage(users, page, totalUsers) {
  const totalPages = Math.max(1, Math.ceil(totalUsers / PAGE_SIZE));
  let text = `${em('5811989245761426317', '👥')} <b>Registered Users</b>\n\n`;
  text += `📊 Total: <b>${totalUsers}</b> users · Page ${page + 1}/${totalPages}\n`;
  text += `Tap a /user_ link to manage that user.\n`;
  text += `━━━━━━━━━━━━━━━━━━━━\n\n`;

  users.forEach((user, i) => {
    const displayName = user.username ? `@${user.username}` : user.first_name || 'Unknown';
    text += `${page * PAGE_SIZE + i + 1}. ${esc(displayName)}${user.banned ? ' 🚫' : ''}\n`;
    text += `   💼 Wallet: ${user.has_wallet ? '✅' : '❌'}   /user_${user.id}\n\n`;
  });

  const navButtons = [];
  if (page > 0) navButtons.push({ text: '◀️ Previous', callback_data: `/users_page ${page - 1}` });
  if (page < totalPages - 1) navButtons.push({ text: 'Next ▶️', callback_data: `/users_page ${page + 1}` });

  const keyboard = { inline_keyboard: [] };
  if (navButtons.length) keyboard.inline_keyboard.push(navButtons);
  keyboard.inline_keyboard.push(BACK);
  return { text, keyboard };
}

async function users(ctx) {
  if (await deny(ctx)) return;
  const { rows, total } = await store.getUsersPageWithCount(0, PAGE_SIZE);
  if (!total) return show(ctx, '📭 No users found.', { inline_keyboard: [BACK] });
  const { text, keyboard } = renderUserPage(rows, 0, total);
  return show(ctx, text, keyboard);
}

async function usersPage(ctx) {
  if (await deny(ctx)) return;
  const page = parseInt((ctx.callbackQuery.data || '').split(' ')[1] || '0', 10);
  const { rows, total } = await store.getUsersPageWithCount(page * PAGE_SIZE, PAGE_SIZE);
  const { text, keyboard } = renderUserPage(rows, page, total);
  return show(ctx, text, keyboard);
}

async function bannedList(ctx) {
  if (await deny(ctx)) return;
  const rows = await store.getBannedUsers(30);
  const text = rows.length
    ? `🚫 <b>Banned users</b>\n\n` + rows.map((u, i) => `${i + 1}. ${esc(u.username ? '@' + u.username : u.first_name || 'Unknown')} · ${day(u.banned_at)}   /user_${u.id}`).join('\n')
    : `🚫 <b>Banned users</b>\n\nNobody is banned.`;
  return show(ctx, text, { inline_keyboard: [BACK] });
}

// ── Single user: find, view, ban, message, reset PIN ───

function renderUserCard(u) {
  const name = u.username ? `@${u.username}` : u.first_name || 'Unknown';
  const text =
    `👤 <b>${esc(name)}</b>\n\n` +
    `🆔 <code>${u.id}</code>\n` +
    `📅 Joined: ${day(u.created_at)}\n` +
    `🔑 API key: ${u.has_api_key ? '✅' : '❌'}   🔐 PIN: ${u.has_pin ? '✅' : '❌'}\n` +
    `💎 TON: <code>${esc(short(u.ton_address))}</code>\n` +
    `🟡 BSC: <code>${esc(short(u.bsc_address))}</code>\n` +
    `📊 Transactions: ${u.total_tx}\n` +
    `Status: ${u.banned ? `🚫 <b>Banned</b> (${day(u.banned_at)})${u.ban_reason ? ' - ' + esc(u.ban_reason) : ''}` : '✅ Active'}`;

  const keyboard = {
    inline_keyboard: [
      [u.banned ? { text: '✅ Unban', callback_data: `/au_unban ${u.id}` } : { text: '🚫 Ban', callback_data: `/au_ban ${u.id}` }],
      [{ text: '✉️ Message', callback_data: `/au_msg ${u.id}` }, { text: '🔓 Reset PIN', callback_data: `/au_pin ${u.id}` }],
      BACK,
    ],
  };
  return { text, keyboard };
}

async function sendCard(ctx, id) {
  const u = await store.findUserCard(String(id));
  if (!u) return show(ctx, '❌ User not found.', { inline_keyboard: [BACK] });
  const { text, keyboard } = renderUserCard(u);
  return show(ctx, text, keyboard);
}

async function findUserAsk(ctx) {
  if (await deny(ctx)) return;
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply('🔎 <b>Find user</b>\n\nSend a Telegram ID or @username.', { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: '/admin' }]] } });
  await store.setNextCommand(ctx.from.id, 'admin_find_user');
}

async function findUserSave(ctx) {
  if (await deny(ctx)) return;
  const u = await store.findUserCard(ctx.message.text);
  if (!u) return ctx.reply('❌ No user matches that. Try the numeric ID or exact @username.', { reply_markup: { inline_keyboard: [BACK] } });
  const { text, keyboard } = renderUserCard(u);
  return ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
}

// Typed "/user_123" in the chat (from the users list).
async function userCommand(ctx) {
  if (!isAdmin(ctx.from.id)) return;
  return sendCard(ctx, ctx.match[1]);
}

// Buttons on the user card: "/au_<action> <id>".
async function userAction(ctx) {
  if (await deny(ctx)) return;
  const [, action, idText] = ctx.callbackQuery.data.match(/^\/au_([a-z_]+) (\d+)$/) || [];
  const id = Number(idText);
  if (!action || !id) return ctx.answerCbQuery().catch(() => {});
  const u = await store.findUserCard(String(id));
  if (!u) return show(ctx, '❌ User not found.', { inline_keyboard: [BACK] });
  const name = esc(u.username ? '@' + u.username : u.first_name || String(u.id));
  const back = [{ text: '⬅️ Back', callback_data: `/au_view ${id}` }];

  if (action === 'view') return sendCard(ctx, id);

  if (action === 'ban') {
    if (isAdmin(id)) return ctx.answerCbQuery("You can't ban the admin.", { show_alert: true }).catch(() => {});
    return show(ctx, `🚫 <b>Ban ${name}?</b>\n\nThey lose access to the bot and their API key stops working.`, {
      inline_keyboard: [[{ text: '🚫 Yes, ban', callback_data: `/au_ban_yes ${id}` }, ...back]],
    });
  }

  if (action === 'ban_yes' || action === 'unban') {
    const banned = action === 'ban_yes';
    if (banned && isAdmin(id)) return;
    await store.setBanned(id, banned, banned ? 'Banned by admin' : null);
    gate.invalidateBanCache(id);
    const api = await gateway.adminCall('set_banned', { user_id: String(id), banned });
    const note = api.success ? '' : `\n\n⚠️ Saved in the bot, but the API was not updated: ${esc(api.message)}\nTheir API key may still work. Run the SQL in sql/admin.sql and try again.`;
    const updated = await store.findUserCard(String(id));
    const { text, keyboard } = renderUserCard(updated);
    return show(ctx, text + note, keyboard);
  }

  if (action === 'pin') {
    return show(ctx, `🔓 <b>Reset PIN for ${name}?</b>\n\nTheir PIN is removed and they must set a new one before viewing keys.`, {
      inline_keyboard: [[{ text: 'Yes, reset', callback_data: `/au_pin_yes ${id}` }, ...back]],
    });
  }

  if (action === 'pin_yes') {
    await store.clearPin(id);
    const updated = await store.findUserCard(String(id));
    const { text, keyboard } = renderUserCard(updated);
    return show(ctx, text + '\n\n✅ PIN cleared.', keyboard);
  }

  if (action === 'msg') {
    await ctx.answerCbQuery().catch(() => {});
    await ctx.reply(`✉️ <b>Message ${name}</b>\n\nSend the message now. Plain text, Telegram formatting, or tags like &lt;b&gt;bold&lt;/b&gt; all work.`, {
      parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: `/au_view ${id}` }]] },
    });
    await store.setSession(ctx.from.id, 'admin_msg_target', id, 600);
    await store.setNextCommand(ctx.from.id, 'admin_message_user');
    return;
  }

  return ctx.answerCbQuery().catch(() => {});
}

async function messageUserSave(ctx) {
  if (await deny(ctx)) return;
  const target = await store.getSession(ctx.from.id, 'admin_msg_target');
  await store.clearSession(ctx.from.id, 'admin_msg_target');
  if (!target) return ctx.reply('⚠️ That expired. Open the user and tap Message again.', { reply_markup: { inline_keyboard: [BACK] } });
  try {
    const html = typedHtml(ctx.message);
    if (html) await ctx.telegram.sendMessage(target, html, { parse_mode: 'HTML' });
    else await ctx.telegram.copyMessage(target, ctx.chat.id, ctx.message.message_id);
    return ctx.reply('✅ Message sent.', { reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to user', callback_data: `/au_view ${target}` }]] } });
  } catch (err) {
    return ctx.reply(`❌ Could not deliver: ${esc(err.description || err.message)}`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to user', callback_data: `/au_view ${target}` }]] } });
  }
}

// ── Maintenance ────────────────────────────────────────

async function toggleMaintenance(ctx) {
  if (await deny(ctx)) return;
  const current = await store.getConfig('maintenance', 'off');
  const next = current === 'on' ? 'off' : 'on';
  await store.setConfig('maintenance', next);
  gate.invalidateMaintenanceCache();
  await ctx.answerCbQuery(`Maintenance ${next}`).catch(() => {});
  return admin(ctx);
}

async function fix(ctx) {
  if (await deny(ctx)) return;
  await store.setConfig('maintenance', 'off');
  gate.invalidateMaintenanceCache();
  return ctx.reply('✅ <b>Maintenance mode turned OFF.</b>', { parse_mode: 'HTML' });
}

// ── Fees (applied by the API) ──────────────────────────

async function feesPage(ctx) {
  if (await deny(ctx)) return;
  const res = await gateway.adminCall('get_settings');
  if (!res.success) {
    return show(ctx, `💸 <b>Fees</b>\n\n❌ Could not reach the API: ${esc(res.message)}\n\nCheck that <code>ADMIN_API_SECRET</code> is the same on Vercel and Render, and that the API has been redeployed.`, { inline_keyboard: [BACK] });
  }
  const s = res.settings;
  return show(ctx,
    `${em('5472030678633684592', '💸')} <b>Fees</b>\n\n` +
    `Withdrawals (pay/ton, pay/jetton): <b>${s.withdrawal_fee_percent}%</b>\n` +
    `Deposits: <b>${s.deposit_fee_percent}%</b>\n` +
    `Fee wallet: <code>${esc(s.fee_address || 'not set')}</code>\n\n` +
    `<i>Changes apply to new transactions within about a minute.</i>`,
    {
      inline_keyboard: [
        [{ text: 'Set withdrawal fee %', callback_data: '/set_fee_withdrawal' }],
        [{ text: 'Set deposit fee %', callback_data: '/set_fee_deposit' }],
        [{ text: 'Set fee wallet', callback_data: '/set_fee_wallet' }],
        BACK,
      ],
    });
}

async function askFee(ctx, label, nextCommand) {
  if (await deny(ctx)) return;
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(`${em('5472030678633684592', '💸')} <b>Set ${label} fee</b>\n\nSend the percentage (0 to 25).\n\n<i>Example: 2 for 2%</i>`,
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: '/admin_fees' }]] } });
  await store.setNextCommand(ctx.from.id, nextCommand);
}
const setFeeWithdrawal = (ctx) => askFee(ctx, 'withdrawal', 'save_fee_withdrawal');
const setFeeDeposit = (ctx) => askFee(ctx, 'deposit', 'save_fee_deposit');

async function saveFee(ctx, key) {
  if (await deny(ctx)) return;
  const val = Number((ctx.message.text || '').trim().replace('%', ''));
  if (!Number.isFinite(val) || val < 0 || val > 25) return ctx.reply('❌ Send a number between 0 and 25, like 2');
  const res = await gateway.adminCall('set_settings', { [key]: val });
  const text = res.success ? `✅ Saved: <b>${val}%</b>` : `❌ Not saved: ${esc(res.message)}`;
  return ctx.reply(text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '💸 Fees', callback_data: '/admin_fees' }]] } });
}
const saveFeeWithdrawal = (ctx) => saveFee(ctx, 'withdrawal_fee_percent');
const saveFeeDeposit = (ctx) => saveFee(ctx, 'deposit_fee_percent');

async function setFeeWallet(ctx) {
  if (await deny(ctx)) return;
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply(`${em('5264895611517300926', '🏦')} <b>Set fee wallet</b>\n\nSend the TON address that should receive fees:`,
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: '/admin_fees' }]] } });
  await store.setNextCommand(ctx.from.id, 'save_fee_wallet');
}

async function saveFeeWallet(ctx) {
  if (await deny(ctx)) return;
  const wallet = (ctx.message.text || '').trim();
  const res = await gateway.adminCall('set_settings', { fee_address: wallet });
  const text = res.success ? `✅ Fee wallet set to <code>${esc(wallet)}</code>` : `❌ Not saved: ${esc(res.message)}`;
  return ctx.reply(text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '💸 Fees', callback_data: '/admin_fees' }]] } });
}

module.exports = {
  admin, users, usersPage, bannedList, findUserAsk, findUserSave, userCommand, userAction, messageUserSave,
  toggleMaintenance, fix, feesPage, setFeeWithdrawal, setFeeDeposit, saveFeeWithdrawal, saveFeeDeposit, setFeeWallet, saveFeeWallet, isAdmin,
};

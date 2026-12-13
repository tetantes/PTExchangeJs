const { em } = require('../lib/emoji');
const gateway = require('../lib/gateway');
const store = require('../db/store');
const config = require('../config');
const { editOrSend } = require('../lib/ui');
const { rateLimited } = require('../lib/rateLimit');

async function apiKey(ctx) {
  const isCallback = !!ctx.callbackQuery;
  const u = ctx.from.id;
  if (isCallback) await ctx.answerCbQuery().catch(() => {});
  const chatId = ctx.chat.id;
  const msgId = isCallback ? ctx.callbackQuery.message.message_id : null;

  const ctxData = await store.getUserWithWallets(u);
  const key = ctxData?.user?.api_key || 'Not generated';
  const tonWallet = ctxData?.tonWallet;
  const bnbWallet = ctxData?.bscWallet;
  const tonAddr = tonWallet?.address || 'Not set';
  const bnbAddr = bnbWallet?.address || 'Not set';

  const ton = config.tonApiUrl.replace(/\/$/, '');
  const bsc = config.bscApiUrl.replace(/\/$/, '');
  const short = (a) => (a.length > 20 ? `${a.slice(0, 8)}...${a.slice(-6)}` : a);
  const json = (body) => `<pre><code class="language-json">${body}</code></pre>`;

  const text =
    `${em('5330115548900501467', '🔑')} <b>PTExchange Withdrawal API</b>\n` +
    `Send payments on TON and BSC from your PTExchange wallets.\n\n` +
    `<b>Your API key</b> (tap to reveal)\n` +
    `<tg-spoiler><code>${key}</code></tg-spoiler>\n\n` +
    `${em('5427168083074628963', '💎')} <b>TON</b> · Wallet: <code>${short(tonAddr)}</code>\n\n` +
    `<b>1. Send GRAM</b>\n` +
    `<code>POST ${ton}/pay/ton</code>\n` +
    json(`{\n  "api_key": "YOUR_API_KEY",\n  "to_address": "UQ...",\n  "amount": 1,\n  "comment": "Payment"\n}`) +
    `<b>2. Send a jetton by symbol</b>\n` +
    `<code>POST ${ton}/pay/jetton</code>\n` +
    json(`{\n  "api_key": "YOUR_API_KEY",\n  "to_address": "UQ...",\n  "jetton_symbol": "USDT",\n  "amount": 10,\n  "comment": "Payment"\n}`) +
    `Symbols: <code>USDT</code>, <code>USDC</code>, <code>NOT</code>, <code>STON</code>, <code>DOGS</code>, <code>HMSTR</code>\n\n` +
    `<b>3. Send any jetton by master address</b>\n` +
    `<code>POST ${ton}/pay/jetton</code>\n` +
    json(`{\n  "api_key": "YOUR_API_KEY",\n  "to_address": "UQ...",\n  "jetton_master_address": "EQ...",\n  "amount": 100,\n  "decimals": 9,\n  "comment": "Payment"\n}`) +
    `${em('5278467510604160626', '🟡')} <b>BSC (BEP20)</b> · Wallet: <code>${short(bnbAddr)}</code>\n\n` +
    `<b>4. Send BNB</b>\n` +
    `<code>POST ${bsc}/pay/bnb</code>\n` +
    json(`{\n  "api_key": "YOUR_API_KEY",\n  "to_address": "0x...",\n  "amount": 0.05,\n  "comment": "Payment"\n}`) +
    `<b>5. Send a BEP20 token</b>\n` +
    `<code>POST ${bsc}/pay/bep20</code>\n` +
    json(`{\n  "api_key": "YOUR_API_KEY",\n  "to_address": "0x...",\n  "token_address": "0x55d398326f99059fF775485246999027B3197955",\n  "amount": 10\n}`) +
    `${em('5420323339723881652', '⚠️')} <i>Keep your API key on your server. Anyone who has it can send your funds.</i>`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Regenerate Key', callback_data: '/regenerate_key' }],
      [{ text: 'Find Token Address', callback_data: '/find_token' }],
      [{ text: 'Deposit API Documentation', callback_data: 'open_deposit_docs' }],
      [{ text: 'Back', callback_data: '/dashboard' }],
    ],
  };

  if (msgId) return editOrSend(ctx, chatId, msgId, text, keyboard);
  return ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
}

async function regenerateKey(ctx) {
  await ctx.answerCbQuery().catch(() => {});
  const u = ctx.from.id;
  const chatId = ctx.chat.id;
  const msgId = ctx.callbackQuery.message.message_id;

  if (await rateLimited(ctx, 'regenerate_key', 300)) return;

  const oldKey = await store.getApiKey(u);
  const data = await gateway.regenerateApiKey(u, oldKey);
  const key = data.api_key || '';
  if (key) await store.setApiKey(u, key);

  const text = key
    ? `${em('5427009714745517609', '✅')} <b>New API Key Generated!!</b>\n\n<tg-spoiler><code>${key}</code></tg-spoiler>\n\n${em('5420323339723881652', '⚠️')} <i>Your old key no longer works.</i>`
    : `${em('5210952531676504517', '❌')} ${data.message || 'Failed to generate a new key. Try again shortly.'}`;

  return editOrSend(ctx, chatId, msgId, text, { inline_keyboard: [[{ text: 'Back', callback_data: '/api_key' }]] });
}

// /get - shows or creates the API key (mirrors TPY's /get, which was labeled "get_api_key")
async function getApiKey(ctx) {
  const u = ctx.from.id;
  const existing = await store.getApiKey(u);

  if (existing) {
    return ctx.reply(
      `${em('5231200819986047254', '🔑')} <b>Your API Key</b>\n\n<code>${existing}</code>\n\n` +
      `━━━━━━━━━━━━━━━━━━━━\n<i>Keep this key safe. Never share it publicly.</i>\n\n` +
      `Use this cURL to test:\n<code>curl -X POST ${config.tonApiUrl}/pay/ton \\\n` +
      `  -H "Content-Type: application/json" \\\n` +
      `  -d '{"api_key": "${existing}", "to_address": "UQDB4JTGb-HqbgD8BjK8k3CtcuzcyCiW0w-A-j98ZGKkP5YL", "amount": 0.01, "comment": "Test payment"}'</code>`,
      { parse_mode: 'HTML' }
    );
  }

  const loading = await ctx.reply('⏳ <b>Creating API key...</b>\n\nPlease wait while we connect to PTExchange API.', { parse_mode: 'HTML' });
  const data = await gateway.register(u, ctx.from.username);
  const key = data.api_key || '';

  if (!key) {
    return ctx.telegram.editMessageText(ctx.chat.id, loading.message_id, undefined, `${em('5210952531676504517', '❌')} Failed to create API key.`, { parse_mode: 'HTML' });
  }

  await store.setApiKey(u, key);
  await ctx.telegram.deleteMessage(ctx.chat.id, loading.message_id).catch(() => {});
  return ctx.reply(
    `${em('5427009714745517609', '✅')} <b>API Key Created!</b>\n\n<code>${key}</code>\n\n━━━━━━━━━━━━━━━━━━━━\n` +
    `${em('5420323339723881652', '⚠️')} <b>Save this key safely.</b>`,
    { parse_mode: 'HTML' }
  );
}

module.exports = { apiKey, regenerateKey, getApiKey };

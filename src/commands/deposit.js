const config = require('../config');
const { editOrSend } = require('../lib/ui');

async function showDepositDocs(ctx) {
  const isCallback = !!ctx.callbackQuery;
  if (isCallback) await ctx.answerCbQuery().catch(() => {});

  const base = config.tonApiUrl.replace(/\/$/, '');
  const text =
    `<b>PTExchange Deposit API</b>\n` +
    `Accept GRAM (native TON) and USDT on TON from your customers. Each request generates a fresh deposit address. No memo/comment is required.\n\n` +
    `<b>Supported assets &amp; minimums</b>\n` +
    `• GRAM: minimum 0.1 GRAM\n` +
    `• USDT (TON): minimum 1 USDT\n` +
    `Amounts may be requested in the token itself or USD. The USD conversion is locked when the request is created.\n\n` +
    `<b>1. Create a deposit address</b>\n` +
    `<code>POST ${base}/deposit/create</code>\n` +
    `<pre>{\n  "api_key": "YOUR_API_KEY",\n  "token": "GRAM",\n  "amount": "2",\n  "currency": "GRAM",\n  "duration": "temporary",\n  "order_id": "ORDER-1001",\n  "callback_url": "https://your-site.com/payment/callback"\n}</pre>` +
    `Set <code>token</code> to <code>GRAM</code> or <code>USDT</code>. Set <code>currency</code> to <code>GRAM</code> or <code>USD</code>. Set <code>duration</code> to <code>temporary</code> (1 hour) or <code>permanent</code>. The callback URL is optional and is supplied per deposit request.\n\n` +
    `<b>2. Confirm payment — two methods</b>\n` +
    `<b>A. Callback:</b> If <code>callback_url</code> was supplied, PTExchange sends signed event notifications. Verify the HMAC-SHA256 signature with the one-time <code>callback_secret</code> returned at creation and deduplicate by event ID.\n` +
    `<b>B. Status verification:</b> If no callback URL was supplied, your server can still verify payment by calling the status endpoint with the deposit ID.\n\n` +
    `<code>POST ${base}/deposit/status</code>\n` +
    `<pre>{ "api_key": "YOUR_API_KEY", "deposit_id": "dep_..." }</pre>` +
    `Credit your customer only when <code>status</code> is <code>completed</code>. A detected deposit is not yet a completed payment.\n\n` +
    `<b>3. List your deposits</b>\n` +
    `<code>POST ${base}/deposit/list</code>\n` +
    `<pre>{ "api_key": "YOUR_API_KEY", "limit": 25 }</pre>` +
    `<b>Transaction hashes</b>\n` +
    `<code>transaction_hash</code> and <code>deposit_transaction_hash</code> identify the customer's incoming deposit transaction. Gas funding and outgoing sweep transactions are returned separately as <code>sweep_owner_transaction_hash</code> and <code>sweep_merchant_transaction_hash</code>.\n\n` +
    `<b>Settlement</b>\n` +
    `PTExchange deducts a 2% deposit fee for the owner and sends the remaining 98% to the TON wallet registered to your API key. Network gas is paid separately by the PTExchange gas wallet.\n\n` +
    `<b>Authentication</b>\n` +
    `Send <code>x-gateway-key</code> in the request header and include your <code>api_key</code> in the JSON body. Keep both credentials on your server; never expose them in browser code.\n\n` +
    `<i>Deposit detection uses free polling and is not instant. Temporary addresses expire after one hour, but late deposits remain recoverable and are flagged. Mainnet availability depends on the deposit service being deployed and configured.</i>`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Back to API Key & Main Docs', callback_data: '/api_key' }],
      [{ text: 'Back to Dashboard', callback_data: '/dashboard' }],
    ],
  };

  if (isCallback) {
    return editOrSend(ctx, ctx.chat.id, ctx.callbackQuery.message.message_id, text, keyboard);
  }
  return ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
}

module.exports = { showDepositDocs };

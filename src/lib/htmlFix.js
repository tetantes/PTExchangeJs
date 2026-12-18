// Cleans up HTML typed by an admin so Telegram accepts it:
// - unknown or unsafe tags and stray < > & are shown as plain text
// - a repeated opening tag such as "<b>text<b>" is treated as a closing tag
// - tags left open are closed at the end
const ALLOWED = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'code', 'pre', 'a', 'tg-spoiler', 'blockquote']);

const esc = (s) => s.replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function normalizeHtml(input) {
  const out = [];
  const stack = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*)?)>/g;
  const closeTo = (index) => { while (stack.length > index) out.push(`</${stack.pop()}>`); };
  let last = 0;
  let m;
  while ((m = re.exec(input))) {
    out.push(esc(input.slice(last, m.index)));
    last = re.lastIndex;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (!ALLOWED.has(name)) { out.push(esc(m[0])); continue; }
    const open = stack.lastIndexOf(name);
    if (closing) {
      if (open !== -1) closeTo(open); // a stray closing tag is dropped
    } else if (open !== -1) {
      closeTo(open); // repeated opening tag closes the open one
    } else if (name === 'a') {
      const href = m[3].match(/href\s*=\s*"([^"]*)"/i) || m[3].match(/href\s*=\s*'([^']*)'/i);
      if (!href) { out.push(esc(m[0])); continue; }
      out.push(`<a href="${href[1].replace(/"/g, '&quot;')}">`);
      stack.push(name);
    } else {
      out.push(`<${name}>`);
      stack.push(name);
    }
  }
  out.push(esc(input.slice(last)));
  closeTo(0);
  return out.join('');
}

const FORMAT_ENTITIES = new Set(['bold', 'italic', 'underline', 'strikethrough', 'code', 'pre', 'text_link', 'spoiler', 'blockquote', 'expandable_blockquote']);

// Returns cleaned HTML when the admin typed HTML tags as plain text, otherwise null.
function typedHtml(message) {
  const text = message.text ?? message.caption;
  if (!text) return null;
  const entities = (message.text !== undefined ? message.entities : message.caption_entities) || [];
  if (entities.some((e) => FORMAT_ENTITIES.has(e.type))) return null; // already formatted in Telegram
  if (!/<\/?[a-zA-Z][^<>]*>/.test(text)) return null;
  return normalizeHtml(text);
}

module.exports = { normalizeHtml, typedHtml };

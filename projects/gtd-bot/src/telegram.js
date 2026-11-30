export async function tg(env, method, payload) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await r.json();
  if (!j.ok && !/message is not modified/.test(j.description || '')) {
    throw new Error(`Telegram ${method}: ${j.description}`);
  }
  return j.result;
}

export const esc = (s) => (s ?? '').toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function send(env, text, keyboard, extra = {}) {
  return tg(env, 'sendMessage', {
    chat_id: env.CHAT_ID,
    text: text.slice(0, 4000),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    ...extra,
  });
}

export function edit(env, messageId, text, keyboard) {
  return tg(env, 'editMessageText', {
    chat_id: env.CHAT_ID,
    message_id: messageId,
    text: text.slice(0, 4000),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard || [] },
  });
}

export async function downloadFile(env, fileId) {
  const f = await tg(env, 'getFile', { file_id: fileId });
  const r = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_TOKEN}/${f.file_path}`);
  return new Uint8Array(await r.arrayBuffer());
}

const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

const PHONE = /^[1-9]\d{7,14}$/;

function metaCloudSettings(env, publicOrigin) {
  const setting = name => String(env['WHATSAPP_' + name] || '').trim();
  const appSecret = setting('APP_SECRET');
  const verifyToken = setting('VERIFY_TOKEN');
  const accessToken = setting('ACCESS_TOKEN');
  const phoneId = setting('PHONE_NUMBER_ID');
  const graphVersion = setting('GRAPH_VERSION');
  const businessNumber = setting('BUSINESS_NUMBER').replace(/^\+/, '');
  if (!appSecret || !verifyToken || !accessToken || !/^\d{5,32}$/.test(phoneId)
      || !/^v\d+\.\d+$/.test(graphVersion) || !PHONE.test(businessNumber)) return null;
  let origin;
  let graph = 'https://graph.facebook.com';
  try {
    origin = new URL(publicOrigin);
    if (origin.href !== origin.origin + '/' || origin.username || origin.password
        || (origin.protocol !== 'https:' && !(env.NODE_ENV === 'test' && origin.protocol === 'http:' && loopback(origin)))) return null;
    if (env.NODE_ENV === 'test' && env.WHATSAPP_TEST_GRAPH_ORIGIN) {
      const testGraph = new URL(env.WHATSAPP_TEST_GRAPH_ORIGIN);
      if (testGraph.protocol === 'http:' && loopback(testGraph)) graph = testGraph.origin;
    }
  } catch { return null; }
  return {
    origin: origin.origin, chatUrl: 'https://wa.me/' + businessNumber,
    transport: metaTransport({ appSecret, verifyToken, accessToken, phoneId,
      messagesUrl: graph + '/' + graphVersion + '/' + phoneId + '/messages' })
  };
}

function loopback(url) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

function sameSecret(left, right) {
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

function incomingTexts(payload, phoneId) {
  const messages = [];
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return messages;
  for (const entry of payload.entry) {
    for (const { field, value } of Array.isArray(entry?.changes) ? entry.changes.filter(Boolean) : []) {
      if (field !== 'messages' || value?.messaging_product !== 'whatsapp' || value.metadata?.phone_number_id !== phoneId) continue;
      for (const item of Array.isArray(value.messages) ? value.messages : []) {
        if (item?.type !== 'text' || typeof item.text?.body !== 'string' || !PHONE.test(item.from || '')
            || typeof item.id !== 'string' || !/^wamid\.[\w+/=-]{1,240}$/.test(item.id)
            || !/^\d{10,11}$/.test(item.timestamp || '')) continue;
        const text = item.text.body.trim();
        const sentAt = Number(item.timestamp) * 1000;
        if (text) {
          messages.push({ id: item.id, phone: item.from, sentAt, text });
        }
      }
    }
  }
  return messages;
}

function metaTransport(settings) {
  async function receive(req, url) {
    if (req.method === 'GET') {
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      const valid = token && challenge && /^\d{1,80}$/.test(challenge)
        && url.searchParams.get('hub.mode') === 'subscribe' && sameSecret(token, settings.verifyToken);
      return { status: valid ? 200 : 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: valid ? challenge : '' };
    }
    if (req.method !== 'POST') { return { status: 405, headers: { Allow: 'GET, POST' } }; }
    const signature = req.headers['x-hub-signature-256'];
    if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature)) { return { status: 403 }; }
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 1_000_000) { return { status: 413 }; }
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks);
    const expected = createHmac('sha256', settings.appSecret).update(raw).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) { return { status: 403 }; }
    let payload;
    try { payload = JSON.parse(raw); }
    catch { return { status: 400 }; }
    return { messages: incomingTexts(payload, settings.phoneId) };
  }

  async function sendReply(job) {
    try {
      const response = await fetch(settings.messagesUrl, {
        method: 'POST', headers: { Authorization: 'Bearer ' + settings.accessToken, 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({
          messaging_product: 'whatsapp', recipient_type: 'individual', to: job.phone, type: 'text',
          context: { message_id: job.id }, text: { preview_url: false, body: job.reply.slice(0, 4096) }
        })
      });
      await response.body?.cancel().catch(() => {});
      if (response.ok) return 'sent';
      console.error(JSON.stringify({ event: 'whatsapp_survey_reply_rejected', status: response.status }));
      return response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'delivery_unknown' : 'failed';
    } catch (error) {
      console.error(JSON.stringify({ event: 'whatsapp_survey_reply_uncertain', error: error.name }));
      return 'delivery_unknown';
    }
  }

  return { receive, sendReply };
}

module.exports = { metaCloudSettings };

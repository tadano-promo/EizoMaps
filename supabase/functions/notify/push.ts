// =====================================================================
//  スマホの通知を送る部品（Web Push。2026-12-27）
//  ・RFC 8291（中身を端末の鍵で暗号にする）＋ RFC 8292（VAPID：だれが送ったかの署名）
//  ・外の部品は使わない（Web 標準の crypto だけ）
//  ・鍵は最初に動いたときに自分で作り、app_internal の 'vapid' にしまう。ログには出さない
// =====================================================================
const te = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

export function b64u(b: ArrayBuffer | Uint8Array): string {
  const a = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ''; for (const x of a) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s: string): Bytes {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}
function cat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export type Vapid = { pub: string; jwk: JsonWebKey };
export async function makeVapid(): Promise<Vapid> {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  return { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, len: number): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

// 中身を、その端末だけが読める形にする（aes128gcm）
export async function encrypt(payload: string, p256dh: string, auth: string): Promise<Bytes> {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const me = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const mePub = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, me.privateKey, 256));
  const ikm = await hkdf(secret, shared, cat(te.encode('WebPush: info\0'), ua, mePub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, cat(te.encode('Content-Encoding: aes128gcm\0')), 16);
  const nonce = await hkdf(salt, ikm, cat(te.encode('Content-Encoding: nonce\0')), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(te.encode(payload), new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt); new DataView(head.buffer).setUint32(16, 4096); head[20] = mePub.length;
  return cat(head, mePub, body);
}

export async function vapidHeader(endpoint: string, v: Vapid, subject: string, now = Date.now()): Promise<string> {
  const enc = (o: unknown) => b64u(te.encode(JSON.stringify(o)));
  const head = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject });
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(head));
  return `vapid t=${head}.${b64u(sig)}, k=${v.pub}`;
}

const HOSTS = /^https:\/\/(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)\//;
export type Sub = { endpoint: string; p256dh: string; auth: string };
export async function sendPush(sub: Sub, payload: string, v: Vapid, urgent: boolean, f: typeof fetch = fetch): Promise<'ok' | 'gone' | 'fail'> {
  if (!HOSTS.test(sub.endpoint)) return 'gone';
  const r = await f(sub.endpoint, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: await vapidHeader(sub.endpoint, v, 'https://eizo-maps.com'),
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: urgent ? 'high' : 'normal',
    },
    body: await encrypt(payload, sub.p256dh, sub.auth),
  });
  await r.body?.cancel();
  if (r.status === 404 || r.status === 410) return 'gone';
  if (!r.ok) { console.error('push: 送信に失敗', new URL(sub.endpoint).host, r.status); return 'fail'; }
  return 'ok';
}

// 通知の文。鍵のかかった画面でも人に見えるので、相手の名前・金額・本文は入れない
const T: Record<string, [string, string]> = {
  project_offered: ['依頼が届きました', '開いて、内容の確認と返事をしてください。'],
  project_proposed: ['依頼に返事が届きました', '条件を確かめて、始めるかどうかを決めてください。'],
  project_declined: ['依頼に返事が届きました', '開いて確かめてください。'],
  project_started: ['仕事が始まりました', '最初の提案や、伝えておくことを送りましょう。'],
  project_delivered: ['納品の連絡が届きました', '中身を確かめてください。'],
  project_paid: ['入金済みになりました', 'よければ、相手の評価も書いてください。'],
  project_message: ['メッセージが届きました', '案件のやり取りに、新しいメッセージがあります。'],
  dm: ['メッセージが届きました', '開いて確かめてください。'],
  job_proposal: ['募集に提案が届きました', '届いた提案を比べられます。'],
  job_chosen: ['あなたの提案が選ばれました', '開いて確かめてください。'],
  job_passed: ['募集の結果が届きました', '開いて確かめてください。'],
  quote_proposed: ['新しい見積もりが届きました', '確定するか、見送るかを選んでください。'],
  quote_accepted: ['見積もりの返事が届きました', '開いて確かめてください。'],
  quote_declined: ['見積もりの返事が届きました', '開いて確かめてください。'],
  payout_sent: ['振込先が届きました', '案件のページで確かめてください。'],
  doc_issued: ['書類が届きました', '案件のページで確かめてください。'],
  project_cancel_request: ['途中キャンセルの申請が届きました', '3日以内に、開いて返事をしてください。'],
  project_cancel_remind: ['途中キャンセルの申請に、まだ返事がありません', '開いて返事をしてください。'],
  schedule_feedback: ['スケジュールに返事が届きました', '共有した相手からの返事を確かめてください。'],
  schedule_today: ['今日の予定があります', '時間と場所を確かめましょう。'],
  project_files: ['案件のファイルについてのお知らせ', '開いて確かめてください。'],
  project_resumed: ['案件に動きがありました', '見積もりが取り下げられました。開いて確かめてください。'],
  project_continued: ['作業はそのまま続きます', '開いて確かめてください。'],
  withholding_set: ['源泉徴収について返事がありました', '案件のページで確かめてください。'],
  project_cancel_declined: ['途中キャンセルの申請に返事が届きました', '開いて確かめてください。'],
  project_cancel_admin: ['案件について運営からのお知らせ', '開いて確かめてください。'],
  review_published: ['あなたへの評価が公開されました', 'マイページの「評価」で読めます。'],
  inquiry: ['お問い合わせが届きました', '管理画面で確かめてください。'],
  test: ['お知らせのテストです', 'この画面が見えたら、準備はできています。'],
};
export function pushText(r: { kind: string; subject: string | null; body: string | null; link: string }) {
  const own = r.kind === 'tip' || r.kind === 'announce';   // 文をそのまま使ってよいもの
  const t = own && r.subject ? [r.subject, r.body ?? ''] : (T[r.kind] ?? ['Eizo Maps からのお知らせ', '開いて確かめてください。']);
  return { title: t[0], body: t[1], link: r.link, tag: own ? r.kind : r.link };
}

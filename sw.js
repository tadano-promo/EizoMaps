/* Eizo Maps — スマホの通知を受け取る係（2026-12-27）
   ★画面のファイルはここにため込まない（fetch を横取りしない）。
     ため込むと、サイトを直しても古い画面が出続けることがあるため。いつも新しい画面を読みに行く。 */
'use strict';
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

function safeLink(l) { return typeof l === 'string' && /^\/(?![\/\\])/.test(l) ? l : '/'; }

self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  // iPhone は、届いたのに何も出さないと通知を止めてしまうので、中身が読めなくても必ず出す
  e.waitUntil(self.registration.showNotification(d.title || 'Eizo Maps からのお知らせ', {
    body: d.body || '開いて確かめてください。',
    icon: '/assets/img/icon-192.png?i=1',
    badge: '/assets/img/badge-96.png',
    tag: d.tag || 'em', renotify: true, lang: 'ja',
    data: { link: safeLink(d.link) }
  }));
});

// 通知を押したら、そのページを開く。もう開いている画面があれば、そこへ知らせる
// （書きかけの文があるかもしれないので、移るかどうかは画面の側で決める。返事がなければ新しく開く）
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var link = safeLink(e.notification.data && e.notification.data.link);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    // ホーム画面で開いている画面を先に。相手に渡す共有ページ（返事をしない）は使わない
    var c = list.filter(function (w) { return !/^\/(p|s)\/|^\/schedule\/share/.test(new URL(w.url).pathname); })[0];
    if (!c) return self.clients.openWindow(link);
    return c.focus().catch(function () { return c; }).then(function () {
      return new Promise(function (done) {
        var ch = new MessageChannel();
        var t = setTimeout(function () { done(false); }, 1200);
        ch.port1.onmessage = function () { clearTimeout(t); done(true); };
        c.postMessage({ type: 'em-open', link: link }, [ch.port2]);
      });
    }).then(function (ok) {
      // 返事がないとき：その画面をそのまま移す。できなければ新しく開く（focus のあとは openWindow が断られることがあるため、この順）
      if (!ok) return c.navigate(link).catch(function () { return self.clients.openWindow(link); });
    });
  }));
});

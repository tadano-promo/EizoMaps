/* =====================================================================
   Eizo Maps — ホーム画面に置いて、アプリのように使う（2026-12-27 翠くん）
   ---------------------------------------------------------------
   ・ホーム画面に追加する手順を、使っている機種に合わせて出す（トップ・/app/）
   ・スマホの通知のオン・オフ（/app/・マイページの「アカウント」。クリエイターもクライアントも同じ）
   ・ホーム画面から開いているときだけ：メニューに「この画面を読み直す」／新しい版が出たら知らせる／
     アイコンが古いとき（iPhone は自動で変わらない）は入れ直し方を知らせる
   ・アイコンの数字（バッジ）は sw.js が足し、開いたらここで消す
   ★アイコンを変えるときは、ICON_VER と、manifest の「?app=」「?i=」を同じ数字に上げる
   ===================================================================== */
(function (EM) {
  'use strict';
  if (!EM) return;
  var ICON_VER = 1;
  var el = EM.el, P = {};
  EM.pwa = P;

  // 案内を見せてよいか。実際の端末で確かめ終わるまで（config の APP_GUIDE が false）は、
  // /app/ を一度開いた端末と、新しいアイコンから開いた端末（＝確かめる人）だけに出す
  P.shown = function () { return !!EM.config.APP_GUIDE || get('em_app_try') === '1' || !!get('em_app_icon') || /[?&]app=\d/.test(location.search) || !!EM.param('appguide'); };
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 覚えられなくても動く */ } }
  function del(k) { try { localStorage.removeItem(k); } catch (e) { /* 同上 */ } }

  /* ---------- いまの端末 ---------- */
  var ua = navigator.userAgent || '';
  P.os = /iPhone|iPod|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : 'pc';
  // LINE・Instagram などのアプリの中で開いているとき（ホーム画面に追加できない）
  P.inApp = /\bLine\/|Instagram|FBAN|FBAV|Twitter|BytedanceWebview|musical_ly|; wv\)/i.test(ua);
  P.standalone = function () {
    return navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  };
  P.pushSupported = function () { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; };
  function deviceName() { return (P.os === 'ios' ? (/iPad|Macintosh/.test(ua) ? 'iPad' : 'iPhone') : P.os === 'android' ? 'Android' : 'パソコン') + (P.standalone() ? '（ホーム画面）' : ''); }

  /* ---------- Android・パソコン：ブラウザが用意する「追加」の画面を、ボタンから出す ---------- */
  var ask = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); ask = e; paintInstall(); });
  window.addEventListener('appinstalled', function () { ask = null; paintInstall(); EM.toast('ホーム画面に追加しました。次からはアイコンから開けます'); EM.track('app_install', { os: P.os }); });
  function paintInstall() {
    EM.$$('[data-app-install]').forEach(function (b) { b.hidden = !ask; });
  }
  function doInstall() { if (!ask) return; var a = ask; ask = null; a.prompt(); a.userChoice.then(paintInstall, paintInstall); }

  /* ---------- 通知 ---------- */
  function bytes(s) {
    var t = atob(s.replace(/-/g, '+').replace(/_/g, '/')), o = new Uint8Array(t.length);
    for (var i = 0; i < t.length; i++) o[i] = t.charCodeAt(i);
    return o;
  }
  function register(u, sub) {
    var j = sub.toJSON();
    return EM.sb().rpc('push_register', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_device: deviceName() }).then(function (r) {
      if (r.error) throw r.error;
      set('em_push', JSON.stringify({ u: u.id, e: j.endpoint, t: Date.now() }));
    });
  }
  P.current = function () {
    if (!P.pushSupported()) return Promise.resolve(null);
    return navigator.serviceWorker.getRegistration('/').then(function (r) { return r ? r.pushManager.getSubscription() : null; }).catch(function () { return null; });
  };
  // 必ずボタンを押したときに呼ぶ（iPhone は、押した直後でないと許可の画面を出してくれない）
  P.enable = function (u) {
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(p === 'denied'
        ? '前に「許可しない」が選ばれているため、通知を出せません。' + (P.standalone()
          ? '端末の「設定」→「通知」（Android は「設定」→「アプリ」）で Eizo Maps を選び、許可してください。'
          : 'アドレスの欄の左にあるマークを押し、「通知」を「許可」に変えてから、もう一度お試しください。')
        : '通知を出すには、「許可」を押してください。');
      return navigator.serviceWorker.register('/sw.js');
    }).then(function () { return Promise.all([navigator.serviceWorker.ready, EM.sb().rpc('push_public_key')]); }).then(function (r) {
      if (r[1].error || !r[1].data) throw new Error('通知の準備がまだできていません。少し待ってから、もう一度お試しください。');
      var pm = r[0].pushManager, opt = { userVisibleOnly: true, applicationServerKey: bytes(r[1].data) };
      // 前の鍵の登録が残っていると失敗するので、そのときは外してからやり直す
      return pm.subscribe(opt).catch(function () {
        return pm.getSubscription().then(function (s) { return s ? s.unsubscribe() : null; }).then(function () { return pm.subscribe(opt); });
      });
    }).then(function (sub) { return register(u, sub); }).then(function () { EM.track('push_on', { os: P.os }); });
  };
  P.disable = function () {
    return P.current().then(function (sub) {
      if (!sub) return;
      return EM.sb().rpc('push_unregister', { p_endpoint: sub.endpoint }).then(function () { return sub.unsubscribe(); });
    }).then(function () { del('em_push'); }).catch(function () { /* 通信できないときも、ログアウトなどは止めない */ });
  };
  // 1週間に1回、登録を新しくする
  function sync(u) {
    if (!P.pushSupported() || Notification.permission !== 'granted') return;
    P.current().then(function (sub) {
      if (!sub) return;
      var last = {}; try { last = JSON.parse(get('em_push') || '{}'); } catch (e) { last = {}; }
      // 別の人がログインした端末では、前の人の通知を外すだけにする（いまの人が自分でオンにするまで出さない）
      if (last.u && last.u !== u.id) return sub.unsubscribe().then(function () { del('em_push'); });
      if (last.u === u.id && last.e === sub.endpoint && Date.now() - last.t < 7 * 86400000) return;
      return register(u, sub);
    }).catch(function () { /* 次に開いたときにやり直す */ });
  }

  /* ---------- 通知の設定（/app/ とマイページの「アカウント」） ---------- */
  P.mountSettings = function (box) {
    if (!box) return;
    EM.getUser().then(function (u) {
      var root = el('div', { class: 'field app-set' });
      box.appendChild(root);
      paint();
      function line(t, cls) { return el('p', { class: cls || 'small muted', text: t }); }
      function paint() {
        EM.clear(root);
        root.appendChild(el('span', { class: 'label', text: 'スマホの通知' }));
        if (!u) {
          root.appendChild(el('p', { class: 'small' }, [el('a', { class: 'app-link', href: '/auth/?next=' + encodeURIComponent(location.pathname), text: 'ログイン' }), document.createTextNode('すると、この端末に通知を出せるようになります。')]));
          return;
        }
        if (!P.pushSupported()) {
          root.appendChild(P.os === 'ios' && !P.standalone()
            ? el('p', { class: 'small' }, [document.createTextNode('iPhone・iPad では、先に '), el('a', { class: 'app-link', href: '/app/#steps', text: 'ホーム画面に追加' }), document.createTextNode(' して、そのアイコンから開くと、通知をオンにできます。')])
            : line('このブラウザでは通知を使えません。' + (P.os === 'android' ? 'Chrome で開いてください。' : '')));
          return;
        }
        P.current().then(function (sub) {
          var on = !!sub && Notification.permission === 'granted';
          var cb = el('input', { type: 'checkbox', id: 'notifyPush' }); cb.checked = on;
          var msg = el('p', { class: 'small app-set__msg', role: 'status', hidden: true });
          function say(t) { msg.textContent = t; msg.hidden = !t; }
          cb.addEventListener('change', function () {
            var want = cb.checked; cb.disabled = true; say('');
            (want ? P.enable(u) : P.disable()).then(function () { EM.toast(want ? 'この端末に通知を出します' : 'この端末の通知を止めました'); paint(); P.paintGuide(); })
              .catch(function (e) { cb.checked = !want; cb.disabled = false; say(EM.errorText(e)); });
          });
          root.appendChild(el('label', { class: 'notify-toggle' }, [cb, el('span', { text: '依頼・返事・メッセージが届いたら、この端末に通知を出す' })]));
          root.appendChild(msg);
          root.appendChild(line('通知の画面には、相手の名前・金額・メッセージの中身は出ません。例：「依頼が届きました」。端末ごとに選べます。'));
          if (!on) return;
          EM.sb().from('users').select('notify_tips').eq('id', u.id).maybeSingle().then(function (r) {
            var tb = el('input', { type: 'checkbox', id: 'notifyTips' }); tb.checked = !(r && r.data && r.data.notify_tips === false);
            tb.addEventListener('change', function () {
              EM.sb().from('users').update({ notify_tips: tb.checked }).eq('id', u.id).then(function (x) {
                if (x.error) { tb.checked = !tb.checked; EM.toast(EM.errorText(x.error), 'error'); return; }
                EM.toast(tb.checked ? '運営からのお知らせと、おすすめの使い方をお届けします' : '運営からのお知らせと、おすすめの使い方を止めました');
              });
            });
            root.appendChild(el('label', { class: 'notify-toggle' }, [tb, el('span', { text: '運営からのお知らせと、おすすめの使い方（2週間に1回まで）も受け取る' })]));
            var tst = el('button', { type: 'button', class: 'btn btn--sm', text: 'ためしに1通送る' });
            tst.addEventListener('click', function () {
              tst.disabled = true;
              EM.sb().rpc('push_test').then(function (x) {
                say(x.error ? EM.errorText(x.error) : '送りました。10秒ほどで「お知らせのテストです」と出ます。1分たっても出ないときは、おやすみモード・集中モード・サイレントモードを切ってみてください。');
                setTimeout(function () { tst.disabled = false; }, x.error ? 3000 : 60000);
              });
            });
            root.appendChild(el('p', { class: 'app-set__test' }, tst));
          });
        });
      }
    });
  };

  /* ---------- 案内（トップのカード・/app/） ---------- */
  function pickOs(root, os) {
    EM.$$('[data-os]', root).forEach(function (n) { n.hidden = n.getAttribute('data-os') !== os; });
    EM.$$('[data-os-tab]', root).forEach(function (b) { var on = b.getAttribute('data-os-tab') === os; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  }
  function tabs(root) { EM.$$('[data-os-tab]', root).forEach(function (b) { b.addEventListener('click', function () { pickOs(root, b.getAttribute('data-os-tab')); }); }); }
  var LATER = 'em_app_later';
  P.paintGuide = function () {
    var g = EM.$('#appGuide');
    if (!g) return;
    if (!P.shown()) return;
    if (Date.now() < Number(get(LATER) || 0)) { g.hidden = true; return; }
    if (!P.standalone()) { g.hidden = false; return; }
    // ホーム画面から開いている人には手順は要らない。通知がまだなら、それだけをすすめる
    EM.getUser().then(function (u) {
      if (!u || !P.pushSupported() || Notification.permission === 'denied') { g.hidden = true; return; }
      P.current().then(function (sub) {
        g.hidden = !!sub;
        EM.$('#appGuideSteps').hidden = true; EM.$('#appGuidePush').hidden = false;
      });
    });
  };
  function mountGuide() {
    var g = EM.$('#appGuide');
    if (!g) return;
    pickOs(g, P.os === 'android' ? 'android' : 'ios');
    tabs(g);
    // ログインしている人には、あいさつのすぐ下に、細い1段だけ出す（毎日使う部品のじゃまをしない）
    EM.getUser().then(function (u) {
      var w = EM.$('#homeWidgets');
      if (u && w) { w.parentNode.insertBefore(g, w); g.classList.add('is-slim'); }
    });
    EM.$('#appGuideLater').addEventListener('click', function () { set(LATER, String(Date.now() + 30 * 86400000)); g.hidden = true; });
    P.paintGuide();
  }

  /* ---------- ホーム画面から開いているとき ---------- */
  function bar(id, kids) {
    if (document.getElementById(id)) return;
    document.body.appendChild(el('div', { class: 'app-bar', id: id, role: 'status' }, kids));
  }
  function myVersion() { var s = document.querySelector('script[src*="/assets/js/pwa.js"]'); var m = s && /[?&]v=([^&]+)/.exec(s.src); return m ? m[1] : null; }
  function writing() {
    return EM.$$('main textarea, main input[type=text], main input:not([type])').some(function (n) { return n.offsetParent && n.value && n.value !== n.defaultValue; });
  }
  function checkVersion() {
    var v = myVersion(); if (!v) return;
    fetch('/version.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.v || j.v === v) return;
      bar('appNew', [el('span', { text: '新しい版があります。' }), el('button', { type: 'button', class: 'btn btn--sm btn--primary', text: '読み直す', onclick: function () { location.reload(); } })]);
    }).catch(function () { /* 通信できないときは次の機会に */ });
  }
  // アイコンの数字を消す（数えていた分も0に戻す）
  function clearBadge() {
    if (!navigator.clearAppBadge) return;
    navigator.clearAppBadge().catch(function () { /* 出せない設定のとき */ });
    if (window.caches) caches.delete('em-badge').catch(function () { /* 次に開いたときに */ });
  }
  function mountStandalone() {
    document.body.classList.add('is-app');
    if (!document.hidden) clearBadge();
    // 通知を受け取る係（sw.js）も、開くたびに新しい版か確かめる（ブラウザ任せだと、しばらく古いままのことがある）
    if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration('/').then(function (r) { return r && r.update(); }).catch(function () { /* 次に開いたときに */ });
    // ブラウザの「再読み込み」が無いので、メニューのいちばん上に置く
    var ul = EM.$('#navPanel ul');
    if (ul) ul.insertBefore(el('li', null, el('a', { href: '#', text: '↻ この画面を読み直す', onclick: function (e) { e.preventDefault(); location.reload(); } })), ul.firstChild);

    // どの版のアイコンから開いたか：iPhone は追加したときの住所（?app=数字）をずっと覚えている
    var from = Number(EM.param('app')) || 0;
    if (from) set('em_app_icon', String(from));
    var have = Number(get('em_app_icon')) || 0;
    if (P.shown() && P.os === 'ios' && have < ICON_VER && get('em_app_icon_ok') !== String(ICON_VER)) {
      bar('appIcon', [
        el('span', { text: have ? 'アイコンが新しくなりました。iPhone では自動で変わらないため、入れ直しをお願いします。' : 'このアイコンは前の形のものです。入れ直すと、通知が使えるようになります。' }),
        el('a', { class: 'btn btn--sm btn--primary', href: '/app/#icon', text: 'やり方' }),
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', text: 'このまま使う', onclick: function () { set('em_app_icon_ok', String(ICON_VER)); this.parentNode.remove(); } })
      ]);
    }
    // しばらくぶりに戻ってきたら、新しい版が出ていないか見る
    var left = 0;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { left = Date.now(); return; }
      clearBadge();
      if (left && Date.now() - left > 10 * 60000) checkVersion();
    });
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (e) {
    var d = e.data || {};
    // お知らせが届いた。いまこの画面を見ているなら、アイコンの数字は要らない
    if (d.type === 'em-badge') { if (P.standalone() && !document.hidden) clearBadge(); return; }
    if (d.type !== 'em-open' || !/^\/(?![\/\\])/.test(d.link || '')) return;
    if (e.ports && e.ports[0]) e.ports[0].postMessage('ok');
    if (!writing()) { location.href = d.link; return; }
    var old = document.getElementById('appOpen'); if (old) old.remove();
    bar('appOpen', [el('span', { text: 'お知らせが届いています。書きかけの内容があるので、ここで止めました。' }), el('a', { class: 'btn btn--sm btn--primary', href: d.link, text: '開く' }), el('button', { type: 'button', class: 'btn btn--sm btn--ghost', text: 'あとで', onclick: function () { this.parentNode.remove(); } })]);
  });

  document.addEventListener('DOMContentLoaded', function () {
    if (P.standalone()) mountStandalone();
    EM.$$('[data-app-install]').forEach(function (b) { b.addEventListener('click', doInstall); });
    paintInstall();
    if (P.shown()) EM.$$('[data-app-only]').forEach(function (n) { n.removeAttribute('hidden'); n.removeAttribute('data-app-only'); });
    mountGuide();
    var pg = EM.$('#appPage');
    if (pg) {
      pickOs(pg, P.os);
      tabs(pg);
      set('em_app_try', '1');
      if (P.inApp && !P.standalone()) EM.$('#appInApp').hidden = false;
      if (P.standalone()) EM.$('#appDone').hidden = false;
      P.mountSettings(EM.$('#appSettings'));
    }
    EM.getUser().then(function (u) { if (u) sync(u); });
  });
})(window.EM);

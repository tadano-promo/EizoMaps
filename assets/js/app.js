/* =====================================================================
   Eizo Maps — 共通ライブラリ
   ---------------------------------------------------------------
   ★XSS対策の方針
     ユーザーが入力した文字列は innerHTML に絶対に渡しません。
     DOM は下の el() ヘルパーで組み立て、文字は textContent で入れます。
     この決まりを守っている限り、プロフィールやレビューに
     <script> を書かれても文字として表示されるだけです。
   ===================================================================== */
(function (global) {
  'use strict';

  /* ---------- クリックジャッキング対策 ----------
     GitHub Pages はレスポンスヘッダーを設定できず、
     meta タグの frame-ancestors はブラウザに無視される。
     そのため JS で iframe 埋め込みを検知し、埋め込まれていたら抜け出す。 */
  try {
    if (global.top !== global.self) { global.top.location = global.self.location; }
  } catch (e) {
    document.documentElement.style.display = 'none';
  }

  /* ---------- 暗号化されていない接続（http://）で開かれたら、https:// に移す ----------
     ログインの合言葉などが途中で盗み見られないようにするため。
     本来は GitHub Pages の設定「Enforce HTTPS」で止めるが、その保険。 */
  try {
    if (global.location.protocol === 'http:' && /(^|\.)eizo-maps\.com$/.test(global.location.hostname)) {
      global.location.replace('https://' + global.location.host + global.location.pathname + global.location.search + global.location.hash);
    }
  } catch (e) { /* 何もしない */ }

  /* ---------- アクセス解析（Google アナリティクス 4） ----------
     何人来て、どのページが見られたかを数えるためのもの。
     ★個人情報を Google に送らないための決まり
       ・送るページの住所は「?」「#」より後ろを消す
         （共有ページの合言葉入りURLや、ログインの戻り値を送らないため）
       ・Google シグナル・広告のための個人向け設定は使わない
       ・管理画面・ログイン画面と、手元での試し（localhost）では動かさない
         （ログイン画面のURLには、ログインの戻り値が付くことがあるため）
     プライバシーポリシー第6条に、送る内容と送り先を書いている。 */
  try {
    var GA_ID = 'G-ZRRZBPW5K1';
    var host = global.location.hostname;
    var path = global.location.pathname;
    if (/(^|\.)eizo-maps\.com$/.test(host) && path.indexOf('/admin/') !== 0 && path.indexOf('/auth/') !== 0) {
      global.dataLayer = global.dataLayer || [];
      var gtag = function () { global.dataLayer.push(arguments); };
      global.gtag = gtag;
      gtag('js', new Date());
      gtag('config', GA_ID, {
        page_location: global.location.origin + path,
        page_referrer: document.referrer ? document.referrer.split(/[?#]/)[0] : '',
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
      var s = document.createElement('script');
      s.async = true;
      s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
      document.head.appendChild(s);
    }
  } catch (e) { /* 解析が動かなくてもサイトは普通に使える */ }

  var cfg = global.EM_CONFIG || {};
  var EM = {};
  EM.config = cfg;

  /* ---------- 結果の記録（Google アナリティクスの「キーイベント」） ----------
     2026-11-06 翠くん「analyticsの数値を正として、結果が出るようなSEO対策、AIO対策をしていく」
     ・generate_lead … 依頼を送った／はじめてメッセージを送った／鍵付きページを取り寄せた
     ・sign_up       … クリエイター／依頼する側のプロフィールを作った（method でどちらか）
     generate_lead の「どこから」はいつも lead_source で送る（2026-11-15 そろえた）
     ほかに数えるもの（2026-11-15 翠くん「進めていこう」）：
     ・project_reply   … クリエイターが案件に返事した（reply_type：accept／propose／decline）
     ・project_start   … クライアントが「この条件で始める」を押した＝取引が決まった（project_origin：direct／board）
     ・budget_estimate … 「予算の目安」を使った（video_type）
     ・estimate_save   … 実行表を新しく保存した
     ・message_like    … メッセージにいいねを押した（kind：project／dm。取り消しは送らない）
     ・share_profile   … 自分のページを SNS に貼る・紹介するボタンを押した（to：bio／x／threads）
     ・quote_check     … 見積もりの抜けチェックを実行した（side：issue／receive、missing_must：必ず書く項目の足りない数。文章は送らない）
     ・app_install／push_on … ホーム画面に追加した／スマホの通知をオンにした（os：ios／android／pc）
     ・cta_click       … コラム・トップのボタンや data-cta の付いたリンクが押された（cta_id・cta_text）
     名前・メール・本文などの個人の情報は送らない。解析が動いていないとき（手元の試しなど）は何もしない。
     done を渡すと、送り終わってから（長くても1.2秒で）呼ぶ（すぐ別のページに移るときに記録が消えないように） */
  EM.track = function (name, params, done) {
    var called = false, next = function () { if (!called) { called = true; if (done) done(); } };
    try {
      if (typeof global.gtag === 'function') {
        global.gtag('event', name, Object.assign({ transport_type: 'beacon', event_callback: next }, params || {}));
        setTimeout(next, 1200);
        return;
      }
    } catch (e) { /* 記録できなくても続ける */ }
    next();
  };

  /* ---------- ボタンが押された数（コラム→予算の目安→募集、の流れを見るため） ---------- */
  try {
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[data-cta], article.doc a.btn, #homeHero .cta a, #pitchClient a.card, #pitchCreator a.card, #pitchCreator a.btn') : null;
      if (!a) return;
      var params = { cta_id: a.getAttribute('data-cta') || (location.pathname.replace(/\/$/, '') || '/home'), cta_text: (a.textContent || '').trim().slice(0, 40), link_url: (a.getAttribute('href') || '').split('?')[0] };
      /* 2026-11-24：Google アナリティクスは記録をまとめて後から送るため、すぐ次のページに移ると
         ページを閉じる瞬間の送信だけが頼りになり、スマホなどでは消えやすい（1週間 cta_click が0回だった）。
         同じサイトの中へ同じタブで移るときは、押したことを手元に控えて、移った先のページで送る。 */
      var sameTab = !a.target || a.target === '_self';
      var plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
      var samePage = a.pathname === global.location.pathname && a.search === global.location.search;
      if (sameTab && plain && a.origin === global.location.origin && !samePage && !a.hasAttribute('download')) {
        try { global.sessionStorage.setItem('em_pending_cta', JSON.stringify({ t: Date.now(), p: params })); return; } catch (err) { /* 控えられないときはすぐ送る */ }
      }
      EM.track('cta_click', params);
    }, true);
    // 前のページで押されたボタンを、ここで送る（30秒以内のものだけ）
    var pend = null;
    try { pend = JSON.parse(global.sessionStorage.getItem('em_pending_cta') || 'null'); global.sessionStorage.removeItem('em_pending_cta'); } catch (err) { pend = null; }
    if (pend && pend.p && Date.now() - pend.t < 30000) EM.track('cta_click', pend.p);
  } catch (e) { /* 数えられなくても動く */ }

  /* ---------- Supabase クライアント ---------- */
  var _sb = null;
  EM.configured = function () {
    return !!(cfg.SUPABASE_URL && cfg.SUPABASE_URL.indexOf('YOUR-PROJECT') === -1 &&
              cfg.SUPABASE_ANON_KEY && cfg.SUPABASE_ANON_KEY.indexOf('YOUR-ANON') === -1);
  };
  EM.sb = function () {
    if (_sb) return _sb;
    if (!global.supabase || !EM.configured()) return null;
    _sb = global.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    return _sb;
  };

  /* ---------- DOM ヘルパー ---------- */
  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') { node.textContent = String(v); }
        else if (k === 'class') { node.className = v; }
        else if (k === 'html') { throw new Error('html プロパティは使用禁止です（XSS対策）'); }
        // style は必ずオブジェクトで渡す。
        // 文字列を style 属性に入れる方法は CSP（style-src に unsafe-inline を
        // 付けていない）に弾かれて“黙って効かない”ため、書けないようにしておく。
        // CSSOM 経由の代入は CSP の対象外なので、こちらは安全に効く。
        else if (k === 'style') {
          if (typeof v === 'string') {
            throw new Error('style は文字列ではなくオブジェクトで渡してください（CSP対策）');
          }
          Object.keys(v).forEach(function (prop) {
            if (prop.slice(0, 2) === '--') node.style.setProperty(prop, String(v[prop]));
            else node.style[prop] = v[prop];
          });
        }
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') { node.addEventListener(k.slice(2), v); }
        else if (k === 'dataset') { Object.keys(v).forEach(function (d) { node.dataset[d] = v[d]; }); }
        else { node.setAttribute(k, v === true ? '' : String(v)); }
      });
    }
    (Array.isArray(children) ? children : (children ? [children] : [])).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return node;
  }
  EM.el = el;
  EM.$  = function (sel, root) { return (root || document).querySelector(sel); };
  EM.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  EM.clear = function (node) { while (node && node.firstChild) node.removeChild(node.firstChild); return node; };

  /* ---------- 外部リンクの安全化 ---------- */
  // ユーザーが入れた URL は https のみ許可する（javascript: 等を弾く）
  EM.safeUrl = function (url) {
    if (!url) return null;
    try {
      var u = new URL(String(url), global.location.origin);
      return u.protocol === 'https:' ? u.href : null;
    } catch (e) { return null; }
  };

  /* ---------- 通知 ---------- */
  var toastTimer = null;
  EM.toast = function (msg, kind) {
    var old = document.querySelector('.toast');
    if (old) old.remove();
    var err = kind === 'error';
    var t = el('div', { class: 'toast' + (err ? ' toast--error' : ''), role: err ? 'alert' : 'status', text: msg });
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, err ? 7000 : 3200);
  };

  // うまくいかなかったお知らせが、画面の外（ページの上のほう）に出て気づけないことがあった（2026-11-19 翠くん「ボタンが反映されない」）。
  // まちがいのお知らせで、お知らせ欄が今見えていないときは、画面の下にも同じ文を出す
  EM.notice = function (node, msg, kind) {
    if (!node) return;
    node.className = 'notice' + (kind === 'error' ? ' notice--error' : kind === 'ok' ? ' notice--ok' : '');
    node.textContent = msg || '';
    node.hidden = !msg;
    if (msg && kind === 'error') {
      var r = node.getBoundingClientRect();
      if (r.bottom < 60 || r.top > (window.innerHeight || 800) - 40) EM.toast(msg, 'error');
    }
  };

  /* ---------- エラーメッセージの日本語化 ---------- */
  EM.errorText = function (error) {
    if (!error) return '不明なエラーが発生しました。';
    var m = String(error.message || error);
    var map = [
      ['Invalid login credentials', 'メールアドレスまたはパスワードが違います。'],
      ['Email not confirmed', 'メールアドレスの確認が完了していません。届いたメールのリンクを開いてください。'],
      ['User already registered', 'このメールアドレスは既に登録されています。'],
      ['Password should be at least', 'パスワードが短すぎます。'],
      ['permission denied', '権限がありません。'],
      ['violates row-level security', 'この操作は許可されていません。'],
      ['duplicate key', 'すでに登録済みです。'],
      ['Failed to fetch', '通信に失敗しました。ネットワーク環境をご確認ください。'],
      // メールの送信まわり（Supabase の英語のメッセージを日本語にする）
      ['returned from hook', 'メールを送れませんでした。時間をおいてもう一度お試しください。'],
      ['Error sending', 'メールを送れませんでした。時間をおいてもう一度お試しください。'],
      ['rate limit', '短い時間に何度も送られています。しばらく待ってからもう一度お試しください。'],
      ['you can only request this after', '短い時間に何度も送られています。1分ほど待ってからもう一度お試しください。'],
      ['Unable to validate email address', 'メールアドレスの形が正しくありません。'],
      ['invalid format', 'メールアドレスの形が正しくありません。'],
      ['should be different from the old', '前と同じパスワードは使えません。'],
      ['Signup requires a valid password', 'パスワードを入力してください。'],
      ['Signups not allowed', 'いまは新しい登録を受け付けていません。']
    ];
    for (var i = 0; i < map.length; i++) if (m.indexOf(map[i][0]) !== -1) return map[i][1];
    // 日本語を含まない（英語だけの）メッセージは、そのまま出さない
    m = m.replace(/いまの状態: ([a-z_]+)/, function (_, s) { return 'いまの状態：' + ((EM.STATUS_LABEL && EM.STATUS_LABEL[s]) || s); });
    if (!/[\u3040-\u30ff\u4e00-\u9fff]/.test(m)) return 'うまくいきませんでした。時間をおいてもう一度お試しください。';
    return m;
  };

  /* ---------- 認証 ---------- */
  EM.getUser = function () {
    var sb = EM.sb();
    if (!sb) return Promise.resolve(null);
    return sb.auth.getUser().then(function (r) { return (r && r.data && r.data.user) || null; })
      .catch(function () { return null; });
  };
  EM.requireUser = function () {
    return EM.getUser().then(function (u) {
      if (!u) {
        var next = encodeURIComponent(location.pathname + location.search);
        location.replace('/auth/?next=' + next);
        return null;
      }
      return u;
    });
  };
  /* ---------- 画像・動画を付ける（お問い合わせ・問題の報告。2026-11-17 翠くん） ----------
     ・非公開の置き場 inquiry-files の「自分のフォルダ」に入れる。見られるのは本人と運営だけ
     ・5つまで・1つ50MBまで・画像（jpg/png/webp/gif/heic）と動画（mp4/mov/webm） */
  /* opts を渡すと、ほかの置き場でも使える（案件のやり取り：画像・PDF・10MB。2026-11-17） */
  EM.attachBox = function (user, opts) {
    opts = opts || {};
    var MAX = 5, MAXB = (opts.maxMB || 50) * 1024 * 1024;
    var OK = opts.ok || /^(image\/(jpeg|png|webp|gif|heic|heif)|video\/(mp4|quicktime|webm))$/;
    var BUCKET = opts.bucket || 'inquiry-files', SPACE = opts.spaceRpc || 'inquiry_space_ok';
    var KIND = opts.kindText || '画像・動画';
    var files = [];
    var input = el('input', { type: 'file', multiple: true, accept: opts.accept || 'image/*,video/mp4,video/quicktime,video/webm', class: 'attach__input' });
    var list = el('ul', { class: 'attach__list' });
    var err = el('p', { class: 'small attach__err', hidden: true });
    var node = el('div', { class: 'field attach' }, [
      el('span', { class: 'label', text: KIND + 'を付ける（任意・5つまで・1つ' + (opts.maxMB || 50) + 'MBまで）' }),
      user ? el('label', { class: 'btn btn--sm attach__pick' }, [input, document.createTextNode('＋ ' + KIND + 'を選ぶ')]) : el('p', { class: 'small muted' }, [document.createTextNode('画像や動画（スクリーンショットなど）を付けるには、'), el('a', { href: '/auth/?next=' + encodeURIComponent(location.pathname + location.search), text: 'ログイン' }), document.createTextNode('してください。')]),
      list, err,
      el('span', { class: 'hint', text: opts.hint || '付けたファイルは、あなたと運営だけが見られます。運営が対応を終えてから30日たつと、ファイルは自動で消えます（文章は残ります）。' })
    ]);
    function draw() {
      EM.clear(list);
      files.forEach(function (f, i) {
        list.appendChild(el('li', null, [
          el('span', { class: 'small', text: (f.type.indexOf('video') === 0 ? '🎬 ' : f.type === 'application/pdf' ? '📄 ' : '🖼 ') + f.name + '（' + (f.size / 1048576).toFixed(1) + 'MB）' }),
          el('button', { type: 'button', class: 'btn btn--sm btn--ghost', text: '外す', onclick: function () { files.splice(i, 1); draw(); } })
        ]));
      });
    }
    input.addEventListener('change', function () {
      var msgs = [];
      Array.prototype.forEach.call(input.files || [], function (f) {
        if (files.length >= MAX) { msgs.push('5つまでです。'); return; }
        if (!OK.test(f.type)) { msgs.push(f.name + '：この形式は付けられません（' + KIND + 'だけ）。' + (opts.formatHelp || '')); return; }
        if (f.size > MAXB) { msgs.push(f.name + '：' + (opts.maxMB || 50) + 'MBを超えています。' + (opts.sizeHelp || '短くするか、軽くしてから付けてください。')); return; }
        files.push(f);
      });
      input.value = '';
      err.hidden = !msgs.length; err.textContent = msgs.join(' ');
      draw();
    });
    function upload() {
      if (!files.length || !user) return Promise.resolve([]);
      var sb = EM.sb();
      /* 置き場が500MBを超えていたら、ファイルは受け付けない（文章は送れる。2026-11-17） */
      return sb.rpc(SPACE).then(function (r) {
        if (r.data === false) throw new Error(opts.fullText || 'いまは画像・動画を受け付けられません（置き場がいっぱいです）。ファイルを外して文章だけ送るか、support@eizo-maps.com にメールで送ってください。');
      }).then(function () { return Promise.all(files.map(function (f) {
        var ext = (f.name.match(/\.([A-Za-z0-9]{1,5})$/) || [, ''])[1].toLowerCase();
        var id = (global.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2);
        var path = (opts.folder || user.id) + '/' + id + (ext ? '.' + ext : '');
        return sb.storage.from(BUCKET).upload(path, f, { contentType: f.type, upsert: false }).then(function (r) {
          if (r.error) throw new Error(f.name + ' を送れませんでした：' + EM.errorText(r.error));
          return path;
        });
      })); });
    }
    return { node: node, upload: upload, count: function () { return files.length; }, clear: function () { files = []; draw(); err.hidden = true; } };
  };

  /* 文章の中の URL を押せるリンクにする（案件のやり取り。2026-11-17 相手の方「リンクを貼れたら」） */
  /* ---------- 案件の札（2026-11-18 翠くん「1から順に」） ----------
     一覧・トップ・マイページで、開かなくても「どれに返事が要るか」が分かるようにする。
     EM.projectFlags(ids) で状況をまとめて読み、EM.projectBadges(p, flag) で札にする。あなたの番の札を先に並べる */
  EM.projectFlags = function (ids) {
    ids = (ids || []).filter(Boolean);
    if (!ids.length) return Promise.resolve({});
    return EM.sb().rpc('my_project_flags', { p_ids: ids.slice(0, 200) }).then(function (r) {
      var m = {}; (r.data || []).forEach(function (f) { m[f.project_id] = f; }); return m;
    }).catch(function () { return {}; });
  };
  EM.projectBadgeList = function (p, f) {
    if (!f) return [];
    var c = f.my_role === 'client', out = [], st = p.status;
    var going = st === 'in_progress' || st === 'delivered';
    function add(text, kind) { out.push({ text: text, kind: kind }); }   // kind: mine（あなたの番）／wait（相手の番）／pause／info
    if (f.paused_since && going) {
      var d = Math.max(0, Math.floor((Date.now() + 9 * 3600000) / 86400000) - Math.floor((new Date(f.paused_since).getTime() + 9 * 3600000) / 86400000));
      add('一時停止中（' + (d + 1) + '日目）', 'pause');
    }
    if (f.pending_version && going) add(c ? '見積もり（' + f.pending_version + '回目）の返事' : '見積もりの確定待ち', c ? 'mine' : 'wait');
    if (st === 'offered') add(c ? 'クリエイターの返事待ち' : '依頼への返事', c ? 'wait' : 'mine');
    if (st === 'proposed') add(c ? '始めるか決める' : 'クライアントさんの返事待ち', c ? 'mine' : 'wait');
    if (st === 'delivered' && !f.pending_version && !f.paused_since) add(c ? '納品の確認と入金' : '入金待ち', c ? 'mine' : 'wait');
    if (c && f.payout_sent && going) add('振込先が届いています', 'info');
    if (c && going && f.withholding === 'unknown') add('源泉徴収を選ぶ', 'mine');
    var order = { mine: 0, pause: 1, info: 2, wait: 3 };
    return out.sort(function (a, b) { return order[a.kind] - order[b.kind]; });
  };
  // opts.max：出す数（トップの小さい一覧では1つ）
  EM.projectBadges = function (p, f, opts) {
    var list = EM.projectBadgeList(p, f);
    if (opts && opts.max) list = list.slice(0, opts.max);
    return list.map(function (b) {
      return el('span', { class: 'tag pj-flag pj-flag--' + b.kind, text: b.kind === 'mine' ? b.text + '・あなたの番' : b.text });
    });
  };

  /* ---------- 取引の決まり（2026-11-18 翠くん「取引開始時にちゃんと知らせる」「想定力大事」） ----------
     どの画面でも同じ文を出すため、ここ1か所にまとめる。版を変えたら、データベースの project_start の版も変える */
  EM.DEAL_RULES_VERSION = '2026-11-25';
  EM.DEAL_RULES = [
    ['始めたときの金額と納期は、記録に残ります', '「この条件で始める」を押した時点の金額と納期は、あとから書き換えられません。'],
    ['途中で金額が変わるときは「見積もりの出し直し」で', 'クリエイターが新しい見積もりを出し、クライアントが「確定」するまで、金額は変わりません。'],
    ['見積もりを「見送る」と、作業は一時停止・納期はその分うしろへ', '話がまとまるまで作業は止まり、納期は止まった日数だけ自動でうしろにずれます。例：3日止まったら、納期 11/30 → 12/3。'],
    ['納期を動かせない事情は、始める前に伝える', 'イベントや公開日などで納期を1日もずらせないときは、始める前にメッセージで伝え、条件のメモに書いてもらってください。'],
    ['始めたあとは、片方だけではキャンセルできません', '途中でやめるときは「途中キャンセルの申請」を出し、相手が同意するとキャンセルになります。相手が3日間返事をしないときは、申請した側が取り消せます。話し合っても決まらないときは、運営が中身を確かめて取り消すことがあります。途中キャンセルの数と理由の内訳は、お互いのページに表示されます（案件の名前や中身は出ません）。ここまでの作業分のお金は、申請のときに希望を出して、2人で決めます。'],
    ['ぜんぶ記録に残り、お互いに見られます', '見積もり・返事・止まった日数は、あとから消したり書き換えたりできません。']
  ];
  // opts.title / opts.lead / opts.compact（説明を省く）
  EM.dealRulesBox = function (opts) {
    opts = opts || {};
    return el('div', { class: 'deal-rules' }, [
      el('p', { class: 'deal-rules__title', text: opts.title || 'この案件の決まり' }),
      opts.lead ? el('p', { class: 'small', text: opts.lead }) : null,
      el('ol', null, EM.DEAL_RULES.map(function (r) {
        return el('li', null, [el('strong', { text: r[0] }), opts.compact ? null : el('span', { class: 'small muted', text: r[1] })]);
      })),
      el('p', { class: 'small muted' }, [document.createTextNode('くわしくは '), el('a', { href: '/terms/#deal-rules', target: '_blank', rel: 'noopener', text: '利用規約 第4条の5' }), document.createTextNode(' に書いています。')])
    ]);
  };

  EM.linkify = function (text) {
    var out = [], re = /https?:\/\/[^\s<>「」（）()、。]+/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(document.createTextNode(text.slice(last, m.index)));
      var u = EM.safeUrl ? EM.safeUrl(m[0]) : m[0];
      out.push(u ? el('a', { href: u, target: '_blank', rel: 'noopener noreferrer nofollow', text: m[0] }) : document.createTextNode(m[0]));
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push(document.createTextNode(text.slice(last)));
    return out;
  };

  EM.signOut = function () {
    var sb = EM.sb();
    if (!sb) return Promise.resolve();
    // この端末の通知も外す（次に使う人に、前の人のお知らせが出ないように）
    return (EM.pwa ? EM.pwa.disable() : Promise.resolve()).then(function () { return sb.auth.signOut(); }).then(function () { location.href = '/'; });
  };

  /* ---------- 日本の祝日（計算で出す。振替休日・国民の休日も含む） ----------
     EM.jpHoliday(new Date(2026, 10, 3)) → '文化の日'／祝日でなければ ''
     春分の日・秋分の日は計算の式によるもの（正式には前の年に国が発表する） */
  var holidayCache = {};
  function nthMonday(y, m, n) { var d = new Date(y, m, 1); var first = (8 - d.getDay()) % 7 + 1; return first + (n - 1) * 7; }
  function baseHolidays(y) {
    var h = {};
    function put(m, d, name) { h[(m + 1) + '-' + d] = name; }
    put(0, 1, '元日'); put(1, 11, '建国記念の日'); put(1, 23, '天皇誕生日'); put(3, 29, '昭和の日');
    put(4, 3, '憲法記念日'); put(4, 4, 'みどりの日'); put(4, 5, 'こどもの日'); put(7, 11, '山の日');
    put(10, 3, '文化の日'); put(10, 23, '勤労感謝の日');
    put(0, nthMonday(y, 0, 2), '成人の日'); put(6, nthMonday(y, 6, 3), '海の日');
    put(8, nthMonday(y, 8, 3), '敬老の日'); put(9, nthMonday(y, 9, 2), 'スポーツの日');
    put(2, Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4)), '春分の日');
    put(8, Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4)), '秋分の日');
    return h;
  }
  function holidaysOf(y) {
    if (holidayCache[y]) return holidayCache[y];
    var h = baseHolidays(y), out = {};
    Object.keys(h).forEach(function (k) { out[k] = h[k]; });
    var keyOf = function (d) { return (d.getMonth() + 1) + '-' + d.getDate(); };
    // 国民の休日（祝日にはさまれた平日）
    for (var t = new Date(y, 0, 2); t.getFullYear() === y; t.setDate(t.getDate() + 1)) {
      var prev = new Date(t), next = new Date(t);
      prev.setDate(t.getDate() - 1); next.setDate(t.getDate() + 1);
      if (!out[keyOf(t)] && t.getDay() !== 0 && h[keyOf(prev)] && h[keyOf(next)] && prev.getFullYear() === y && next.getFullYear() === y) out[keyOf(t)] = '国民の休日';
    }
    // 振替休日（祝日が日曜なら、その後のいちばん近い祝日でない日）
    Object.keys(h).forEach(function (k) {
      var p = k.split('-'), d = new Date(y, +p[0] - 1, +p[1]);
      if (d.getDay() !== 0) return;
      var n = new Date(d);
      do { n.setDate(n.getDate() + 1); } while (out[keyOf(n)] && n.getFullYear() === y);
      if (n.getFullYear() === y) out[keyOf(n)] = '振替休日';
    });
    holidayCache[y] = out;
    return out;
  }
  EM.jpHoliday = function (d) { return holidaysOf(d.getFullYear())[(d.getMonth() + 1) + '-' + d.getDate()] || ''; };

  /* ---------- URL パラメータ ---------- */
  EM.param = function (name) { return new URLSearchParams(location.search).get(name); };

  /* ---------- 表示ヘルパー ---------- */
  EM.stars = function (score) {
    var s = Math.max(0, Math.min(5, Number(score) || 0));
    var full = Math.floor(s + 0.001);
    var half = (s - full) >= 0.5 ? 1 : 0;
    return '★'.repeat(full) + (half ? '⯨' : '') + '☆'.repeat(Math.max(0, 5 - full - half));
  };
  /* 「いまの星」と「これまでの評価」（2026-12-28）
     いまの星＝直近1年の平均。古い評価が外れるのは 1・4・7・10月の1日（日本時間）。3件そろうまで数字は出さない。
     計算の決まりは supabase/migrations/099_star_now.sql の star_since と同じにする */
  EM.STAR_MIN = 3;
  EM.STAR_ITEMS = [['score_quality', '仕上がり'], ['score_process', '段取り'], ['score_contact', '連絡']];
  EM.starWindow = function (now) {
    var j = new Date((now ? now.getTime() : Date.now()) + 9 * 3600000);
    var y = j.getUTCFullYear(), q = Math.floor(j.getUTCMonth() / 3) * 3;
    var next = new Date(Date.UTC(y, q + 3, 1));
    return { since: Date.UTC(y - 1, q, 1) - 9 * 3600000, nextLabel: (next.getUTCMonth() + 1) + '月1日' };
  };
  EM.starStats = function (rows) {
    var w = EM.starWindow();
    function avg(list, key) { return list.reduce(function (a, b) { return a + Number(b[key]); }, 0) / list.length; }
    var recent = rows.filter(function (r) { return new Date(r.published_at).getTime() >= w.since; });
    return {
      rated_count: rows.length, avg_score: rows.length ? avg(rows, 'score') : null,
      now_count: recent.length, now_score: recent.length >= EM.STAR_MIN ? avg(recent, 'score') : null,
      next: w.nextLabel,
      items: EM.STAR_ITEMS.map(function (it) {
        var l = recent.filter(function (r) { return r[it[0]] != null; });
        return l.length >= EM.STAR_MIN ? [it[1], avg(l, it[0])] : null;
      }).filter(Boolean)
    };
  };
  function starPast(s) { return 'これまで ' + (s.rated_count >= EM.STAR_MIN ? Number(s.avg_score).toFixed(1) + '（' + s.rated_count + '件）' : s.rated_count + '件'); }
  // 一覧のカード用（短い形）
  EM.starLine = function (s) {
    var el = EM.el;
    if (!s || !s.rated_count) return el('span', { class: 'small muted', text: '評価はまだありません' });
    var has = s.now_score != null;
    return el('span', { class: 'star-line' }, [
      has ? el('span', { class: 'rating' }, [
              el('span', { class: 'count', text: 'いまの星' }),
              el('span', { class: 'star-line__now', text: '★ ' + Number(s.now_score).toFixed(1) }),
              el('span', { class: 'count', text: '直近1年・' + s.now_count + '件' })])
          : el('span', { class: 'small', text: s.now_count ? '評価 ' + s.now_count + '件（星は' + EM.STAR_MIN + '件から）' : '最近の評価なし' }),
      s.rated_count > s.now_count ? el('span', { class: 'small muted', text: starPast(s) }) : null
    ]);
  };
  // プロフィール・会社のページ・マイページ用（大きい形）
  EM.starBox = function (s) {
    var el = EM.el, has = s.now_score != null;
    return el('div', { class: 'star-box' }, [
      el('div', { class: 'star-box__main' }, [
        el('div', {}, [
          el('p', { class: 'small muted', text: 'いまの星' }),
          has ? el('p', { class: 'star-box__now', text: '★ ' + Number(s.now_score).toFixed(1) })
              : el('p', { class: 'star-box__none', text: s.now_count ? '評価 ' + s.now_count + '件' : '最近の評価なし' })
        ]),
        el('div', { class: 'star-box__side small muted' }, [
          el('p', { text: '直近1年・' + s.now_count + '件' }),
          el('p', { text: has || !s.now_count ? '次の見直し ' + s.next : '星は' + EM.STAR_MIN + '件から出ます' })
        ])
      ]),
      s.items.length ? el('dl', { class: 'star-box__items' }, s.items.map(function (it) {
        return el('div', {}, [el('dt', { text: it[0] }), el('dd', { text: it[1].toFixed(1) })]);
      })) : null,
      el('p', { class: 'star-box__past small' }, [el('span', { class: 'muted', text: 'これまでの評価' }),
        el('span', { text: s.rated_count >= EM.STAR_MIN ? s.avg_score.toFixed(1) + '（' + s.rated_count + '件）' : s.rated_count + '件' })])
    ]);
  };
  // 項目ごとの星の入力（任意）。values() で書き込む形にして返す
  EM.starItemInputs = function () {
    var el = EM.el, sel = {};
    var node = el('fieldset', { class: 'star-items' }, [el('legend', { class: 'label', text: '項目ごとの星（任意）' }),
      el('div', { class: 'star-items__row' }, EM.STAR_ITEMS.map(function (it) {
        var s = sel[it[0]] = el('select', {}, [el('option', { value: '', text: '選ばない' })].concat([5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1].map(function (n) {
          return el('option', { value: String(n), text: '★ ' + n.toFixed(1) });
        })));
        return el('label', { class: 'field' }, [el('span', { class: 'small', text: it[1] }), s]);
      }))]);
    return { node: node, values: function () { var o = {}; EM.STAR_ITEMS.forEach(function (it) { if (sel[it[0]].value) o[it[0]] = Number(sel[it[0]].value); }); return o; } };
  };
  EM.initials = function (name) { return (String(name || '?').trim()[0] || '?').toUpperCase(); };
  EM.date = function (iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return isNaN(d) ? '' : d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
  };
  // 日付＋時刻（例：2026.10.20 13:05）。「いつ保存したか」の表示に使う
  EM.datetime = function (iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return EM.date(iso) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };

  /* ---------- 画面下にずっと出る「保存」バー ----------
     1つのページの中の入力をまとめて1回で保存する。
     ・入力が変わると「保存していない変更があります」になり、ボタンが押せるようになる
     ・保存できたら「最終保存 2026.10.20 13:05」を出す
     ・保存していない変更があるままページを離れようとすると、ブラウザが確認を出す
     使い方：var bar = EM.saveBar({ watch: [要素...], onSave: function () { return Promise; }, savedAt: iso });
       onSave は保存できたら「保存した時刻（ISO）」か何もない値で解決する Promise を返す */
  EM.saveBar = function (opts) {
    opts = opts || {};
    var dirty = false, busy = false, savedAt = opts.savedAt || null;
    var state = el('span', { class: 'savebar__state' });
    var time = el('span', { class: 'savebar__time mono' });
    var btn = el('button', { type: 'button', class: 'btn btn--primary savebar__btn', text: opts.label || '保存する' });
    var bar = el('div', { class: 'savebar', role: 'region', 'aria-label': '保存' }, [
      el('div', { class: 'savebar__inner' }, el('div', { class: 'savebar__row' }, [
        el('div', { class: 'savebar__info', 'aria-live': 'polite' }, [state, time]),
        btn
      ]))
    ]);
    document.body.appendChild(bar);
    document.body.classList.add('has-savebar');

    function paint() {
      bar.classList.toggle('is-dirty', dirty);
      state.textContent = busy ? '保存しています…' : dirty ? '保存していない変更があります' : '変更はすべて保存されています';
      time.textContent = savedAt ? '最終保存 ' + EM.datetime(savedAt) : '';
      btn.disabled = busy || !dirty;
      if (busy) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
    }
    function markDirty() { if (!busy) { dirty = true; paint(); } }

    (opts.watch || []).forEach(function (node) {
      if (!node) return;
      node.addEventListener('input', markDirty);
      node.addEventListener('change', markDirty);
    });
    window.addEventListener('beforeunload', function (e) {
      if (dirty) { e.preventDefault(); e.returnValue = ''; }
    });

    function save() {
      if (busy || !dirty || typeof opts.onSave !== 'function') return Promise.resolve();
      busy = true; paint();
      var p;
      try { p = Promise.resolve(opts.onSave()); } catch (err) { p = Promise.reject(err); }
      return p.then(function (at) {
        if (at === false) { busy = false; paint(); return; }   // 入力の不備などで保存しなかった
        dirty = false;
        savedAt = (typeof at === 'string' && at) ? at : new Date().toISOString();
        busy = false; paint();
        EM.toast('保存しました');
      }, function (err) {
        busy = false; paint();
        throw err;
      });
    }
    btn.addEventListener('click', function () { save().catch(function () {}); });
    // Ctrl+S / ⌘+S でも保存
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        if (dirty) { e.preventDefault(); save().catch(function () {}); }
      }
    });
    paint();

    return {
      markDirty: markDirty,
      save: save,
      isDirty: function () { return dirty; },
      setSavedAt: function (iso) { savedAt = iso || savedAt; paint(); },
      reset: function (iso) { dirty = false; if (iso) savedAt = iso; paint(); }
    };
  };

  // 推測されにくい読みやすいパスワード（例：k7m3-x9pa-q2rt）。0/O・1/l/I など見間違えやすい文字は使わない
  EM.randomPassword = function () {
    var abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    var buf = new Uint32Array(12);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    var s = '';
    for (var i = 0; i < 12; i++) {
      s += abc[buf[i] % abc.length];
      if (i === 3 || i === 7) s += '-';
    }
    return s;
  };

  /* ---------- プロフィールの見た目：STAFF PASS（撮影現場で首から下げるスタッフ証）2026-11-22 ----------
     c：クリエイター（display_name, handle, headline, area_pref, area_city, avatar_url, years_of_experience, profile_color）
     opts.h1：名前を h1 にする（プロフィールページ）／opts.extra：名前の下に足す要素 */
  EM.PROFILE_COLORS = [['yellow', 'イエロー'], ['blue', 'ブルー'], ['green', 'グリーン'], ['red', 'レッド'], ['mono', 'モノクロ']];
  EM.staffPass = function (c, opts) {
    opts = opts || {};
    c = c || {};
    var color = /^(yellow|blue|green|red|mono)$/.test(c.profile_color || '') ? c.profile_color : 'yellow';
    var photo = el('div', { class: 'spass__photo' });
    var av = EM.safeUrl(c.avatar_url);
    if (av) photo.appendChild(el('img', { src: av, alt: '', loading: 'lazy' }));
    else photo.appendChild(el('span', { text: String(c.display_name || '?').slice(0, 1) }));
    function row(k, v, cls) { return v ? el('div', { class: 'spass__row' + (cls ? ' ' + cls : '') }, [el('dt', { text: k }), el('dd', { text: v })]) : null; }
    var name = opts.h1 ? el('h1', { class: 'spass__name', text: c.display_name || '' }) : el('p', { class: 'spass__name', text: c.display_name || '' });
    var id = c.handle ? '@' + c.handle : '';
    var code = (c.handle || c.display_name || 'EIZOMAPS').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 16) || 'EIZOMAPS';
    return el('div', { class: 'spass spass--' + color }, [
      el('div', { class: 'spass__card' }, [
        el('div', { class: 'spass__band pat-area', 'aria-hidden': 'true' }, el('span', { class: 'spass__title', text: 'STAFF PASS' })),
        el('div', { class: 'spass__head' }, [
          el('span', { class: 'spass__sub' }, [document.createTextNode('EIZO MAPS PRODUCTION'), el('br'), document.createTextNode('CREW ID')]),
          el('span', { class: 'spass__holo', 'aria-hidden': 'true' })
        ]),
        el('div', null, [
          el('div', { class: 'spass__body' }, [
            photo,
            el('div', { class: 'spass__main' }, [
              el('span', { class: 'spass__k', text: 'NAME' }),
              name,
              el('dl', { class: 'spass__fields' }, [
                row('ROLE', c.headline || ''),
                row('AREA', [c.area_pref, c.area_city].filter(Boolean).join(' ')),
                row('CAREER', c.years_of_experience != null ? c.years_of_experience + ' YEARS' : ''),
                row('ID', id, 'mono')
              ])
            ])
          ]),
          opts.extra || null,
          el('div', { class: 'spass__foot', 'aria-hidden': 'true' }, [
            el('span', { class: 'spass__code mono', text: 'NO. ' + code }),
            el('span', { class: 'spass__access', text: 'ALL ACCESS' })
          ])
        ])
      ])
    ]);
  };

  /* ---------- プロフィールの見た目：ほかの小道具（2026-11-22） ---------- */
  EM.PROFILE_LAYOUTS = [['standard', 'スタンダード'], ['staffpass', 'STAFF PASS'], ['clapper', 'カチンコ'], ['poster', 'ポスター'], ['endroll', 'エンドロール'], ['script', '台本'], ['film', 'フィルム']];
  // 柄（型の上に重ねる模様。2026-11-22 翠くん「色や柄を変えれるように」）
  EM.PROFILE_PATTERNS = [['plain', '無地'], ['stripe', 'ストライプ'], ['dot', 'ドット'], ['grid', '方眼'], ['grain', 'ざらつき']];
  function lookPat(c) { return /^(plain|stripe|dot|grid|grain)$/.test(c.profile_pattern || '') ? c.profile_pattern : 'plain'; }
  function lookColor(c) { return /^(yellow|blue|green|red|mono)$/.test(c.profile_color || '') ? c.profile_color : 'yellow'; }
  function lookName(c, opts, cls) { return opts.h1 ? el('h1', { class: cls, text: c.display_name || '' }) : el('p', { class: cls, text: c.display_name || '' }); }
  function lookArea(c) { return [c.area_pref, c.area_city].filter(Boolean).join(' '); }
  function today() { var d = new Date(); return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0'); }

  // カチンコ：上のしま模様の板と、黒板に名前・肩書きなどを書いた形
  EM.clapperLook = function (c, opts) {
    opts = opts || {}; c = c || {};
    function cell(k, v, wide) { return el('div', { class: 'clap__cell' + (wide ? ' clap__cell--wide' : '') }, [el('span', { class: 'clap__k', text: k }), el('span', { class: 'clap__v', text: v || '—' })]); }
    return el('div', { class: 'clap clap--' + lookColor(c) }, [
      el('div', { class: 'clap__sticks', 'aria-hidden': 'true' }, [el('span', { class: 'clap__stick clap__stick--top' }), el('span', { class: 'clap__stick' })]),
      el('div', { class: 'clap__board pat-area' }, [
        el('div', { class: 'clap__row' }, [el('span', { class: 'clap__prod', text: 'EIZO MAPS' }), el('span', { class: 'clap__date mono', text: today() })]),
        el('div', { class: 'clap__namebox' }, [el('span', { class: 'clap__k', text: 'NAME' }), lookName(c, opts, 'clap__name')]),
        el('div', { class: 'clap__grid' }, [
          cell('ROLE', c.headline || '', true),
          cell('AREA', lookArea(c)),
          cell('CAREER', c.years_of_experience != null ? c.years_of_experience + ' Y' : ''),
          cell('ID', c.handle ? '@' + c.handle : '', true)
        ]),
        opts.extra || null
      ])
    ]);
  };

  // 映画のポスター：写真を大きく、名前をタイトルのように。下に小さなクレジットの文字
  EM.posterLook = function (c, opts) {
    opts = opts || {}; c = c || {};
    var av = EM.safeUrl(c.avatar_url);
    var bill = ['A EIZO MAPS CREATOR', lookArea(c), c.years_of_experience != null ? 'CAREER ' + c.years_of_experience + ' YEARS' : '', c.handle ? '@' + c.handle : ''].filter(Boolean).join('　·　');
    return el('div', { class: 'poster poster--' + lookColor(c) + (av ? '' : ' poster--noimg') }, [
      av ? el('img', { class: 'poster__img', src: av, alt: '', loading: 'lazy' }) : el('span', { class: 'poster__initial', 'aria-hidden': 'true', text: String(c.display_name || '?').slice(0, 1) }),
      el('div', { class: 'poster__shade', 'aria-hidden': 'true' }),
      el('div', { class: 'poster__pat pat-area', 'aria-hidden': 'true' }),
      el('div', { class: 'poster__top' }, [el('span', { class: 'poster__tag', text: c.headline || 'VIDEO CREATOR' })]),
      el('div', { class: 'poster__bottom' }, [
        lookName(c, opts, 'poster__name'),
        el('p', { class: 'poster__bill', text: bill }),
        opts.extra || null,
        el('p', { class: 'poster__soon', text: 'NOW SHOWING' })
      ])
    ]);
  };

  // エンドロール：黒い画面を、名前と経歴が下から上へゆっくり流れる（動きを減らす設定の人には流さない）
  EM.endrollLook = function (c, opts) {
    opts = opts || {}; c = c || {};
    function pair(k, v) { return v ? el('div', { class: 'roll__pair' }, [el('span', { class: 'roll__k', text: k }), el('span', { class: 'roll__v', text: v })]) : null; }
    var inner = el('div', { class: 'roll__inner' }, [
      el('p', { class: 'roll__head', text: 'STAFF' }),
      pair('ROLE', c.headline || ''),
      el('div', { class: 'roll__pair roll__pair--name' }, [el('span', { class: 'roll__k', text: 'NAME' }), lookName(c, opts, 'roll__name')]),
      pair('AREA', lookArea(c)),
      pair('CAREER', c.years_of_experience != null ? c.years_of_experience + ' YEARS' : ''),
      pair('ID', c.handle ? '@' + c.handle : ''),
      el('p', { class: 'roll__end', text: 'EIZO MAPS' })
    ]);
    return el('div', { class: 'roll roll--' + lookColor(c) }, [el('div', { class: 'roll__screen pat-area' }, inner), opts.extra || null]);
  };

  // 見た目の名前から、ひとつ作る（スタンダードは null。呼んだ側が今までの形を出す）
  // 台本の表紙：左に色の背（とじしろ）、真ん中に名前を題名のように
  EM.scriptLook = function (c, opts) {
    opts = opts || {}; c = c || {};
    var meta = [
      ['職種', c.headline || ''],
      ['地域', lookArea(c)],
      ['経験', c.years_of_experience != null ? c.years_of_experience + '年' : ''],
      ['連絡先', c.handle ? '@' + c.handle : '']
    ].filter(function (x) { return x[1]; });
    return el('div', { class: 'script script--' + lookColor(c) }, [
      el('div', { class: 'script__spine pat-area', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')]),
      el('div', { class: 'script__cover' }, [
        el('div', { class: 'script__top' }, [el('span', { text: 'EIZO MAPS 作品' }), el('span', { text: '第1稿' })]),
        el('p', { class: 'script__pre', text: 'プロフィール' }),
        el('div', { class: 'script__title' }, [el('span', { 'aria-hidden': 'true', text: '「' }), lookName(c, opts, 'script__name'), el('span', { 'aria-hidden': 'true', text: '」' })]),
        el('dl', { class: 'script__meta' }, meta.map(function (m) { return el('div', null, [el('dt', { text: m[0] }), el('dd', { text: m[1] })]); })),
        opts.extra || null,
        el('span', { class: 'script__stamp', 'aria-hidden': 'true', text: '決定稿' })
      ])
    ]);
  };

  // フィルム：上下に穴の並んだフィルムの帯に、写真・名前・経歴の3コマ
  EM.filmLook = function (c, opts) {
    opts = opts || {}; c = c || {};
    var av = EM.safeUrl(c.avatar_url);
    function holes() { var h = el('div', { class: 'film__holes', 'aria-hidden': 'true' }); for (var i = 0; i < 14; i++) h.appendChild(el('i')); return h; }
    return el('div', { class: 'film film--' + lookColor(c) }, [
      el('div', { class: 'film__strip pat-area' }, [
        holes(),
        el('div', { class: 'film__frames' }, [
          el('div', { class: 'film__frame film__frame--photo' }, av ? el('img', { src: av, alt: '', loading: 'lazy' }) : el('span', { class: 'film__initial', text: String(c.display_name || '?').slice(0, 1) })),
          el('div', { class: 'film__frame film__frame--name' }, [el('span', { class: 'film__k', text: 'NAME' }), lookName(c, opts, 'film__name'), c.handle ? el('span', { class: 'film__id mono', text: '@' + c.handle }) : null]),
          el('div', { class: 'film__frame film__frame--info' }, [
            c.headline ? el('p', { class: 'film__role', text: c.headline }) : null,
            lookArea(c) ? el('p', { class: 'film__sub', text: lookArea(c) }) : null,
            c.years_of_experience != null ? el('p', { class: 'film__sub', text: 'CAREER ' + c.years_of_experience + ' YEARS' }) : null
          ])
        ]),
        holes(),
        el('span', { class: 'film__edge mono', 'aria-hidden': 'true', text: 'EIZO MAPS  ▸ 1  ▸ 2  ▸ 3' })
      ]),
      opts.extra || null
    ]);
  };

  // 見た目の名前から、ひとつ作る（スタンダードは null。呼んだ側が今までの形を出す）。柄のクラスもここで付ける
  EM.profileLook = function (c, opts) {
    var k = (c && c.profile_layout) || 'standard', node = null;
    if (k === 'staffpass') node = EM.staffPass(c, opts);
    else if (k === 'clapper') node = EM.clapperLook(c, opts);
    else if (k === 'poster') node = EM.posterLook(c, opts);
    else if (k === 'endroll') node = EM.endrollLook(c, opts);
    else if (k === 'script') node = EM.scriptLook(c, opts);
    else if (k === 'film') node = EM.filmLook(c, opts);
    if (node) node.classList.add('pat-' + lookPat(c));
    return node;
  };

  EM.avatar = function (url, name, big) {
    var safe = EM.safeUrl(url);
    if (safe) return el('img', { class: 'avatar' + (big ? ' avatar--lg' : ''), src: safe, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    return el('div', { class: 'avatar' + (big ? ' avatar--lg' : ''), 'aria-hidden': 'true' }, EM.initials(name));
  };

  /* ---------- アフィリエイト（A8 さん）の広告コード ----------
     A8 さんの決まりで、広告コードは変えずにそのまま載せる（リンク部分だけ使うのも禁止）。
     ただし Eizo Maps は HTML をそのまま差し込まない方針なので、
     コードを読み取り、a と img だけが A8 さんの住所を指しているときに限って、
     その要素を属性もそのままに写して並べる（中身は変えない）。条件に合わなければ何も出さない。 */
  var A8_HOST = /^https?:\/\/([a-z0-9-]+\.)*a8\.net\//i;
  var A8_ATTR = { A: ['href', 'rel', 'target'], IMG: ['src', 'width', 'height', 'border', 'alt'] };
  // checkOnly：形が正しいかだけ確かめ、ページの部品は作らない
  // （部品を作った時点で画像の読み込みが始まり、見せていない広告まで表示回数に数えられてしまうため）
  EM.a8Nodes = function (code, checkOnly) {
    if (!code || typeof DOMParser === 'undefined') return null;
    var doc = new DOMParser().parseFromString('<body>' + String(code) + '</body>', 'text/html');
    var ok = true;
    function check(node, insideA) {
      if (node.nodeType === 3) return;                       // 文字（テキストの広告・改行）
      if (node.nodeType !== 1) { ok = false; return; }
      var tag = node.tagName;
      if (!A8_ATTR[tag]) { if (tag !== 'BR') ok = false; return; }
      if (tag === 'A' && insideA) { ok = false; return; }
      for (var i = 0; i < node.attributes.length; i++) {
        if (A8_ATTR[tag].indexOf(node.attributes[i].name.toLowerCase()) === -1) { ok = false; return; }
      }
      var url = node.getAttribute(tag === 'A' ? 'href' : 'src') || '';
      if (!A8_HOST.test(url)) { ok = false; return; }
      for (var j = 0; j < node.childNodes.length; j++) check(node.childNodes[j], insideA || tag === 'A');
    }
    var kids = Array.prototype.slice.call(doc.body.childNodes);
    kids.forEach(function (n) { check(n, false); });
    if (!ok || !kids.some(function (n) { return n.nodeType === 1 && n.tagName === 'A'; })) return null;
    if (checkOnly) return true;
    return kids.map(function (n) { return document.importNode(n, true); });
  };
  // コードの中のリンク先（管理用に控えておく）
  EM.a8Href = function (code) {
    var nodes = EM.a8Nodes(code);
    if (!nodes) return null;
    for (var i = 0; i < nodes.length; i++) if (nodes[i].tagName === 'A') return nodes[i].getAttribute('href');
    return null;
  };

  /* ---------- 都道府県 ---------- */
  EM.PREFS = ['北海道','青森県','岩手県','宮城県','秋田県','山形県','福島県','茨城県','栃木県','群馬県',
    '埼玉県','千葉県','東京都','神奈川県','新潟県','富山県','石川県','福井県','山梨県','長野県',
    '岐阜県','静岡県','愛知県','三重県','滋賀県','京都府','大阪府','兵庫県','奈良県','和歌山県',
    '鳥取県','島根県','岡山県','広島県','山口県','徳島県','香川県','愛媛県','高知県','福岡県',
    '佐賀県','長崎県','熊本県','大分県','宮崎県','鹿児島県','沖縄県','海外'];

  EM.TAG_PRESETS = ['CM','MV','ドキュメンタリー','ウェディング','企業VP','SNS動画','ドラマ','映画',
    'イベント','ライブ','アニメーション','商品紹介','採用動画','インタビュー'];

  /* ---------- 案件まわりの定義 ---------- */
  EM.PROJECT_KINDS = ['CM','MV','企業VP','SNS動画','イベント','ドキュメンタリー','ウェディング','ドラマ・映画','その他'];

  // 予算は「レンジの下限」を budget_amount に保存し、表示はラベルに戻す
  EM.BUDGETS = [
    { v: null,    l: '未定' },
    { v: 0,       l: '〜10万円' },
    { v: 100000,  l: '10〜30万円' },
    { v: 300000,  l: '30〜50万円' },
    { v: 500000,  l: '50〜100万円' },
    { v: 1000000, l: '100〜300万円' },
    { v: 3000000, l: '300万円〜' }
  ];
  EM.budgetLabel = function (v) {
    if (v === null || v === undefined) return '未定';
    for (var i = 0; i < EM.BUDGETS.length; i++) if (EM.BUDGETS[i].v === Number(v)) return EM.BUDGETS[i].l;
    return Number(v).toLocaleString('ja-JP') + '円';
  };

  /* 依頼フォームと募集の予算は「幅」で選ぶ（保存しているのは幅の下の額）。その額をそのまま金額として扱わないための見分け（2026-12-23） */
  EM.isBudgetRange = function (v) {
    return v !== null && v !== undefined && EM.BUDGETS.some(function (b) { return b.v === Number(v); });
  };
  /* 案件の「いまの納期」「いまの金額」：確定した見積もり → 始めたときの条件 → 依頼したときの希望 の順（2026-12-23） */
  EM.DEAL_COLS = 'terms_amount,terms_due_on,final_amount,final_due_on';
  EM.dealDue = function (p) { return p.final_due_on || p.terms_due_on || p.due_on || null; };
  EM.dealMoney = function (p) {
    var v = p.final_amount != null ? p.final_amount : p.terms_amount;
    return v != null ? Number(v).toLocaleString('ja-JP') + '円' : EM.budgetLabel(p.budget_amount);
  };

  EM.STATUS_LABEL = {
    draft: '下書き', offered: '返事待ち', proposed: '条件の返事あり', declined: 'お断り',
    in_progress: '進行中', delivered: '納品済み',
    paid: '入金済み', closed: '完了', cancelled: 'キャンセル'
  };

  // 次に進めるステータス。DB側のトリガと同じ規則をそのまま持たせている。
  EM.nextStatuses = function (status, role) {
    var out = [];
    if (status === 'draft' && role === 'client') out.push(['offered', '依頼を送る']);
    // 返事待ち → 条件の返事あり → 進行中 は、案件ページの専用ボタン（project_respond / project_start）で進める
    if (status === 'in_progress' && role === 'creator') out.push(['delivered', '納品済みにする']);
    if (status === 'delivered' && role === 'client') out.push(['paid', '入金済みにする']);
    if (status === 'paid') out.push(['closed', '完了にする']);
    // 返事の前後でクリエイターがやめるときは「お断りする」を使う
    // 始まる前（依頼中・返事待ち）は、依頼した側だけでやめられる。始まったあと（進行中）は「途中キャンセルの申請」→ 相手の同意（案件ページ）
    if (role === 'client' && ['draft', 'offered', 'proposed'].indexOf(status) !== -1) out.push(['cancelled', 'キャンセルする']);
    return out;
  };

  /* ---------- 途中キャンセル（2026-11-25 翠くん） ----------
     始まった案件は、申請 → 相手が同意 で取り消す。理由は選ぶ。「相手の対応」が理由のものだけが、相手の記録として数えられる */
  EM.CANCEL_REASONS = [
    // [コード, 見える文, グループ（other＝相手の対応／own＝自分の都合）]
    ['no_contact', '連絡が返ってこない', 'other'],
    ['no_progress', '進み具合が分からない', 'other'],
    ['late', '納期に間に合わない・守られない', 'other'],
    ['quality', '内容が、決めた水準に届かない', 'other'],
    ['behavior', '進め方・対応に問題がある（くわしく書く）', 'other'],
    ['own_change', '依頼の内容が変わった・仕事が無くなった（自分の都合）', 'own'],
    ['own_budget', '予算・スケジュールの事情（自分の都合）', 'own'],
    ['own_other', 'そのほかの自分の都合（くわしく書く）', 'own'],
    ['mutual', '話し合って、お互いの都合で', 'own']
  ];
  /* ---------- メッセージの「いいね」（2026-11-29 翠くん） ----------
     相手のメッセージにだけ押せる。もう一度押すと取り消し。お知らせのメールは送らない。
     likes = message_likes_for の結果（[{message_id, user_id}]）。kind = 'project'／'dm' */
  EM.likeRow = function (sb, kind, m, meId, likes) {
    var mine = m.sender_id === meId;
    var who = likes.filter(function (l) { return l.message_id === m.id; });
    var byMe = who.some(function (l) { return l.user_id === meId; });
    var byOther = who.some(function (l) { return l.user_id !== meId; });
    if (mine) {
      // 自分のメッセージ：相手が押していれば、それだけ見せる
      return byOther ? el('p', { class: 'msg-like msg-like--got small', text: '👍 相手がいいねしました' }) : null;
    }
    var btn = el('button', { type: 'button', class: 'msg-like__btn' + (byMe ? ' is-on' : ''), 'aria-pressed': String(byMe),
      title: byMe ? 'もう一度押すと取り消します' : '了解の気持ちを、ひと押しで伝えます',
      text: byMe ? '👍 いいねしました' : '👍 いいね' });
    btn.addEventListener('click', function () {
      btn.disabled = true;
      sb.rpc('toggle_message_like', { p_kind: kind, p_message: m.id }).then(function (r) {
        btn.disabled = false;
        if (r.error) { EM.toast(r.error.message && !r.error.code ? r.error.message : EM.errorText(r.error), 'error'); return; }
        var on = r.data === true;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? '👍 いいねしました' : '👍 いいね';
        btn.title = on ? 'もう一度押すと取り消します' : '了解の気持ちを、ひと押しで伝えます';
        if (on) EM.track('message_like', { kind: kind });
      });
    });
    return el('div', { class: 'msg-like' }, btn);
  };

  /* ---------- クライアントに、Eizo Maps が先に伝える文（2026-11-27 翠くんが言い方を確認） ----------
     クリエイターから言いにくいことを、プラットフォームの言葉で伝える。言い方は、クライアントの反応を見ながら直していく（ストック済み） */
  EM.ASSIST = {
    editOnlyLead: '編集だけを頼む場合、思っていた通りの仕上がりにならないことがあります。動画づくりには3つの役割があり、編集で変えられる範囲には限りがあるためです。',
    roles: [
      ['企画', '動画の方向を決める、いちばん大きな要素です。だれに、何を、どう見せるかがここで決まります。'],
      ['撮影', 'その企画を生かす絵が撮れているかどうかが大事です。'],
      ['編集', '撮れた素材を、もっと良く見せる仕事です。ただ、企画と素材にないものは足せません。']
    ],
    consult: '企画や撮影から相談したいときは、別の予算になりますが、クリエイターに相談できます。',
    toCreator: 'Eizo Maps から、依頼した方に次のことを先にお伝えしています：編集だけの場合、思っていた通りの仕上がりにならないことがあります。動画の方向を決めるいちばん大きな要素は企画で、撮影はその企画を生かせているかが大事です。編集は素材をもっと良くできますが、企画と素材にないものは足せません。',
    // お断りの理由：[ボタンの文, クリエイターからの返事として届く文, Eizo Maps からクライアントに添える文]
    declines: [
      ['予算が合わない', 'このご予算では、お受けするのが難しいです。', '断られたのは、内容と予算の組み合わせが合わなかったためです。予算の目安を見ると、次に頼むときの手がかりになります。'],
      ['企画から関わりたい', '企画から関わる形であれば、お受けできます。', '編集だけだと、思っていた通りの仕上がりにならないことがあります。動画の方向は、企画でいちばん大きく決まるためです。企画から相談すると、ねらいに合わせて撮影と編集を組めます。企画は別の予算になるので、金額が読めないときは「予算は相談」と伝えてください。'],
      ['内容と金額が合わない', 'ご希望の作業の量と、ご予算が合いませんでした。', '頼みたい作業の量に対して、予算が合っていなかったようです。内容を減らすか、予算の目安を見てみてください。'],
      ['日程が合わない', 'ご希望の日程では、お受けできません。', '日程が合いませんでした。納期に余裕を持たせると、受けてもらいやすくなります。'],
      ['専門が違う', '得意な分野と違うため、お受けできません。', '得意な分野が違ったためです。「クリエイターを探す」で、ジャンルから探せます。']
    ],
    declineNote: function (reason) {
      reason = String(reason || '');
      for (var i = 0; i < EM.ASSIST.declines.length; i++) if (reason.indexOf(EM.ASSIST.declines[i][1]) === 0) return EM.ASSIST.declines[i][2];
      return null;
    }
  };

  // 申請のときに選ぶ「ここまでの作業分のお金」（記録に残すだけ。決めるのは当事者）
  EM.CANCEL_SETTLE = [
    ['pay_done', 'ここまでの作業分は、支払う（受け取る）形にしたい'],
    ['no_pay', 'お金のやり取りは、なしにしたい'],
    ['talk', '話し合って決めたい']
  ];
  EM.cancelSettleLabel = function (code) {
    for (var i = 0; i < EM.CANCEL_SETTLE.length; i++) if (EM.CANCEL_SETTLE[i][0] === code) return EM.CANCEL_SETTLE[i][1];
    return '';
  };
  EM.cancelReasonLabel = function (code) {
    for (var i = 0; i < EM.CANCEL_REASONS.length; i++) if (EM.CANCEL_REASONS[i][0] === code) return EM.CANCEL_REASONS[i][1].replace(/（くわしく書く）$/, '');
    return code;
  };
  // 途中キャンセルの記録（数だけ。個別の案件は出さない）。stats = creator_cancel_stats / client_cancel_stats の結果
  EM.cancelRecord = function (stats, opts) {
    opts = opts || {};
    if (!stats || !stats.started) return null;
    var against = Number(stats.against) || 0, cancelled = Number(stats.cancelled) || 0;
    var kids = [
      el('span', { class: 'tag' + (against > 0 ? ' tag--warn' : ''), text: '途中キャンセル ' + cancelled + '件' }),
      el('span', { class: 'small muted', text: '（仕事が始まった案件 ' + stats.started + '件のうち）' })
    ];
    var box = el('div', { class: 'cancel-record' }, [el('p', { class: 'cancel-record__main' }, kids)]);
    if (cancelled > 0) {
      var parts = [];
      EM.CANCEL_REASONS.forEach(function (r) { if (stats.reasons && stats.reasons[r[0]]) parts.push(EM.cancelReasonLabel(r[0]) + ' ' + stats.reasons[r[0]]); });
      box.appendChild(el('p', { class: 'small' + (against > 0 ? ' cancel-record__against' : ' muted') },
        'うち、' + (opts.who || 'この方') + 'の対応が理由とされたもの：' + against + '件' + (parts.length ? '（' + parts.join('・') + '）' : '')));
      // 本人が「理由には同意しません」と付けたものも数には入れ、その件数を並べて出す（付ければ消える、をなくす）
      var disputed = Number(stats.disputed) || 0, noReply = Number(stats.no_reply) || 0;
      if (disputed > 0 || noReply > 0) {
        var bits = [];
        if (disputed > 0) bits.push(disputed + '件は、本人が理由に同意していません');
        if (noReply > 0) bits.push(noReply + '件は、3日間返事がなく取り消されたものです');
        box.appendChild(el('p', { class: 'small muted', text: '　（うち ' + bits.join('／') + '）' }));
      }      box.appendChild(el('p', { class: 'small muted', text: 'うち、' + (opts.who || 'この方') + '自身の都合でやめたもの：' + (Number(stats.own) || 0) + '件' }));
    }
    if (!opts.short) {
      box.appendChild(el('p', { class: 'small muted' }, ['仕事が始まったあとのキャンセルだけを数えています。相手の都合や、話し合いでのキャンセルも件数に入ります。「対応が理由とされたもの」は申請した側の言い分で、運営が事実を確かめた数ではありません。', el('a', { class: 'help-q', href: '/help/#project-cancel', 'aria-label': '途中キャンセルの説明', text: '?' })]));
    }
    return box;
  };

  EM.canReview = function (status) {
    return ['delivered', 'paid', 'closed'].indexOf(status) !== -1;
  };

  EM.REPORT_CATEGORIES = [
    ['unpaid', '報酬の未払い'],
    ['harassment', 'ハラスメント・不当な扱い'],
    ['false_review', '事実と異なる評価'],
    ['other', 'その他']
  ];

  EM.statusBadge = function (status) {
    return el('span', { class: 'tag' + (status === 'cancelled' || status === 'declined' ? '' : status === 'proposed' ? ' tag--client' : ' tag--accent'),
                        text: EM.STATUS_LABEL[status] || status });
  };

  /* ---------- 権限（運営 / 執筆者） ---------- */
  // 画面の出し分けにだけ使う。実際の可否はすべてサーバー側（RLS と RPC）で判定する。
  var _rolesPromise = null;
  EM.roles = function () {
    if (_rolesPromise) return _rolesPromise;
    var sb = EM.sb();
    if (!sb) return Promise.resolve({ admin: false, writer: false });
    _rolesPromise = sb.rpc('my_roles')
      .then(function (r) {
        if (r.error || !r.data) return { admin: false, writer: false };
        return { admin: !!r.data.admin, writer: !!r.data.writer };
      })
      .catch(function () { return { admin: false, writer: false }; });
    return _rolesPromise;
  };

  EM.ANNOUNCE_KIND = {
    update: 'アップデート', notice: 'お知らせ',
    maintenance: 'メンテナンス', event: 'イベント'
  };

  /* ---------- 外部リンク（SNS など） ---------- */
  EM.LINK_PLATFORMS = [
    ['x', 'X（旧Twitter）'],
    ['instagram', 'Instagram'],
    ['tiktok', 'TikTok'],
    ['youtube', 'YouTube'],
    ['facebook', 'Facebook'],
    ['threads', 'Threads'],
    ['note', 'note'],
    ['website', 'ウェブサイト'],
    ['other', 'その他']
  ];
  EM.platformLabel = function (v) {
    for (var i = 0; i < EM.LINK_PLATFORMS.length; i++) {
      if (EM.LINK_PLATFORMS[i][0] === v) return EM.LINK_PLATFORMS[i][1];
    }
    return 'リンク';
  };
  // URL からサービスを推測する（入力の手間を減らすためだけの機能。
  // 判定に失敗しても website / other として扱えば安全側に倒れる）
  EM.guessPlatform = function (url) {
    var u;
    try { u = new URL(String(url || '')); } catch (e) { return 'website'; }
    if (u.protocol !== 'https:') return 'website';
    var h = u.hostname.replace(/^www\./, '').toLowerCase();
    if (h === 'x.com' || h === 'twitter.com' || h === 'mobile.twitter.com') return 'x';
    if (h === 'instagram.com') return 'instagram';
    if (h.indexOf('tiktok.com') !== -1) return 'tiktok';
    if (h === 'youtube.com' || h === 'youtu.be' || h === 'm.youtube.com') return 'youtube';
    if (h === 'facebook.com' || h === 'fb.com') return 'facebook';
    if (h === 'threads.net' || h === 'threads.com') return 'threads';
    if (h === 'note.com') return 'note';
    return 'website';
  };

  /* ---------- 依頼の受け取り方 ---------- */
  EM.CONTACT_PREFS = [
    ['form', 'Eizo Maps の依頼フォームで受け取る'],
    ['dm',   'SNS の DM で受け取る'],
    ['both', 'どちらでも受け取る']
  ];

  /* ---------- ヘッダー / フッター ---------- */
  var NAV_PUBLIC = [
    ['/', 'ホーム'],
    ['/about/', 'Eizo Maps って何？'],
    ['/creators/', 'クリエイターを探す'],
    ['/zapping/', 'ZAPPING'],
    ['/jobs/', '募集を見る'],
    ['/features/', '便利な機能'],
    ['/pricing/', '料金'],
    ['/help/', '使い方・ヘルプ']
  ];
  var NAV_USER = [
    ['/mypage/', 'マイページ'],
    ['/notices/', 'お知らせ'],
    ['/messages/', 'メッセージ'],
    ['/mypage/portfolio.html', 'ポートフォリオ管理'],
    ['/mypage/stock.html', 'ストックページ'],
    ['/schedule/', 'スケジュール'],
    ['/schedule/gantt.html', 'ガントチャート'],
    ['/templates/', '定型文のひな形'],
    ['/estimate/', '実行表'],
    ['/estimate/check/', '見積もりの抜けチェック'],
    ['/projects/', '案件管理'],
    ['/jobs/mine.html', '送った提案'],
    ['/report/', '問題報告']
  ];
  // クライアントとして使っているときのメニュー（制作側の道具は出さない・2026-11-15 翠くん）
  var NAV_CLIENT = [
    ['/mypage/client/', 'マイページ'],
    ['/notices/', 'お知らせ'],
    ['/messages/', 'メッセージ'],
    ['/projects/', '依頼した案件'],
    ['/jobs/new.html', '募集を出す'],
    ['/jobs/mine.html', '出した募集'],
    ['/estimate/quick/', '予算の目安'],
    ['/estimate/check/?as=receive', '見積もりの抜けチェック'],
    ['/report/', '問題報告']
  ];
  var NAV_FOOT = (cfg.APP_GUIDE ? [['/app/', 'アプリのように使う']] : []).concat([
    ['/companies/', '依頼した会社の評価'],
    ['/terms/', '利用規約'],
    ['/privacy/', 'プライバシーポリシー'],
    ['/legal/', '特定商取引法に基づく表記'],
    ['/contact/', 'お問い合わせ']
  ]);

  /* ---------- 予定の種別と色（どの画面でも同じ色を使う） ----------
     並びは、仕事の流れの順（企画 → ロケハン → 撮影 → 編集 → 確認 → 納品 → 投稿・公開 → レポート）。そのあとに、流れに入らないもの。
     2026-11-29 翠くんが実際の案件で使ったら「その他」ばかりになったので、企画・ロケハン・確認・投稿／公開・レポートを足した。
     ここが元。page-schedule.js・工程表・ホームは、これを読む（共有ページ page-schedule-share.js と Google 連携の関数は、自分の表を持つ） */
  EM.KINDS = [
    ['plan',     '企画',        '#ff8fb1'],
    ['scout',    'ロケハン',    '#d4b483'],
    ['shoot',    '撮影',        '#e8ff47'],
    ['edit',     '編集',        '#7ad1ff'],
    ['review',   '確認',        '#5eead4'],
    ['delivery', '納品',        '#4ade80'],
    ['publish',  '投稿・公開',  '#f0abfc'],
    ['report',   'レポート',    '#94a3ff'],
    ['meeting',  '打合せ',      '#b79cff'],
    ['hold',     '仮押さえ',    '#ff9d5c'],
    ['other',    'その他',      '#9aa0b5'],
    ['private',  '非公開',      '#5a6072']
  ];
  // 件名を空けたときに入れる言葉と、件名の例（何を入れたらいいか分からない、をなくす）
  EM.KIND_HINT = {
    plan: '例：12月分の投稿の企画', scout: '例：◯◯スタジオの下見', shoot: '例：撮影1日目', edit: '例：初稿の編集',
    review: '例：初稿の確認', delivery: '例：完成データの納品', publish: '例：リール1本目の投稿', report: '例：11月分のレポート',
    meeting: '例：企画の打合せ', hold: '例：撮影の候補日', other: '例：機材の返却', private: '例：私用'
  };
  // その予定の種別の名前（「その他」で名前を付けていれば、その名前）
  EM.kindName = function (e) { return (e && e.kind === 'other' && e.kind_label) ? e.kind_label : EM.kindLabel(e && e.kind); };
  EM.kindLabel = function (k) { for (var i = 0; i < EM.KINDS.length; i++) if (EM.KINDS[i][0] === k) return EM.KINDS[i][1]; return '予定'; };
  EM.kindColor = function (k) { for (var i = 0; i < EM.KINDS.length; i++) if (EM.KINDS[i][0] === k) return EM.KINDS[i][2]; return '#9aa0b5'; };

  /* ---------- 日付の小道具（YYYY-MM-DD の文字で扱う） ---------- */
  function pad2(n) { return String(n).padStart(2, '0'); }
  EM.ymd = function (d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  EM.parseYmd = function (s) { var p = String(s).slice(0, 10).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
  EM.addDays = function (s, n) { var d = EM.parseYmd(s); d.setDate(d.getDate() + n); return EM.ymd(d); };
  EM.today = function () { return EM.ymd(new Date()); };
  EM.dayDiff = function (a, b) { return Math.round((EM.parseYmd(b) - EM.parseYmd(a)) / 86400000); };
  EM.WD = ['日', '月', '火', '水', '木', '金', '土'];
  EM.md = function (s) { var d = EM.parseYmd(s); return (d.getMonth() + 1) + '/' + d.getDate(); };
  EM.mdw = function (s) { var d = EM.parseYmd(s); return (d.getMonth() + 1) + '/' + d.getDate() + '（' + EM.WD[d.getDay()] + '）'; };
  EM.weekStart = function (s) { var d = EM.parseYmd(s); var w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return EM.ymd(d); }; // 月曜はじまり

  /* ---------- アイコン（線だけのシンプルな絵。部品の見出しに必ず付ける） ---------- */
  var ICONS = {
    plus:     [['path', 'M12 5v14M5 12h14']],
    bell:     [['path', 'M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7z'], ['path', 'M10 20.5a2.2 2.2 0 0 0 4 0']],
    chat:     [['path', 'M4 5h16v11H11l-4 4v-4H4z']],
    star:     [['path', 'M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8-5 2.8 1.1-5.5L4 9.7 9.6 9z']],
    info:     [['circle', 12, 12, 8.5], ['path', 'M12 11v5M12 8v.1']],
    search:   [['circle', 11, 11, 7], ['path', 'M20 20l-3.6-3.6']],
    calendar: [['rect', 3, 5, 18, 16, 2], ['path', 'M3 10h18M8 3v4M16 3v4']],
    week:     [['rect', 3, 5, 18, 14, 2], ['path', 'M3 10h18M6 14h7M9 17h9']],
    gantt:    [['path', 'M4 4v16h16'], ['path', 'M7 8h7M10 12h8M8 16h5']],
    flag:     [['path', 'M5 21V4h11l-2 4 2 4H5']],
    check:    [['rect', 3, 3, 18, 18, 3], ['path', 'M8 12l3 3 5-6']],
    sun:      [['circle', 12, 12, 4], ['path', 'M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4']],
    cloud:    [['path', 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z']],
    rain:     [['path', 'M7 15h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.5 4.3 4.3 0 0 0 7 15z'], ['path', 'M8 18l-1 3M12 18l-1 3M16 18l-1 3']],
    snow:     [['path', 'M7 14h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 5.5 4.3 4.3 0 0 0 7 14z'], ['path', 'M8 18h.01M12 20h.01M16 18h.01']],
    doc:      [['path', 'M6 3h9l4 4v14H6z'], ['path', 'M14 3v5h5M9 13h7M9 17h5']],
    film:     [['rect', 3, 5, 18, 14, 2], ['path', 'M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4']],
    folder:   [['path', 'M3 6h6l2 2h10v11H3z']],
    clock:    [['circle', 12, 12, 9], ['path', 'M12 7v5l3 2']],
    copy:     [['rect', 8, 8, 13, 13, 2], ['path', 'M16 8V4H3v13h5']],
    edit:     [['path', 'M4 20h4L19 9l-4-4L4 16z']],
    up:       [['path', 'M6 15l6-6 6 6']],
    down:     [['path', 'M6 9l6 6 6-6']],
    eye:      [['path', 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z'], ['circle', 12, 12, 3]],
    eyeoff:   [['path', 'M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.1 3.6M6.3 7.3A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 4.1-.9']],
    home:     [['path', 'M4 11l8-7 8 7v9H4z'], ['path', 'M10 20v-5h4v5']],
    image:    [['rect', 3, 4, 18, 16, 2], ['path', 'M3 16l5-5 4 4 3-3 6 6']],
    chat:     [['path', 'M4 5h16v11H9l-5 4z']],
    star:     [['path', 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z']],
    pin:      [['path', 'M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z'], ['circle', 12, 10, 2.2]]
  };
  var SVGNS = 'http://www.w3.org/2000/svg';
  EM.icon = function (name, cls) {
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
    (ICONS[name] || []).forEach(function (s) {
      var n = document.createElementNS(SVGNS, s[0]);
      if (s[0] === 'path') n.setAttribute('d', s[1]);
      else if (s[0] === 'circle') { n.setAttribute('cx', s[1]); n.setAttribute('cy', s[2]); n.setAttribute('r', s[3]); }
      else if (s[0] === 'rect') { n.setAttribute('x', s[1]); n.setAttribute('y', s[2]); n.setAttribute('width', s[3]); n.setAttribute('height', s[4]); n.setAttribute('rx', s[5] || 0); }
      svg.appendChild(n);
    });
    return svg;
  };
  // 部品の見出しは必ず「アイコン＋見出し」の同じ形にする
  EM.widgetHead = function (icon, title, extra) {
    return el('div', { class: 'wg__head' }, [
      el('h2', { class: 'wg__title' }, [EM.icon(icon), el('span', { text: title })]),
      extra || null
    ]);
  };

  /* ---------- 全体の検索（ヘッダーの虫めがね・「/」キー・Ctrl+K） ----------
     自分の予定・案件・作品・ひな形・やることを、タイトルやメモの言葉で探す。
     読める範囲はデータベースの決まり（本人だけ）で絞られている。 */
  var searchDlg = null;
  function cleanQuery(q) { return String(q || '').replace(/[,()*\\%_"'.:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40); }
  EM.openSearch = function () {
    var sb = EM.sb();
    if (!sb) return;
    if (searchDlg) { searchDlg.showModal(); searchDlg.querySelector('input').select(); return; }
    var input = el('input', { type: 'search', class: 'qs__input', placeholder: '予定・案件・作品・ひな形・やることを探す', 'aria-label': '探す', maxlength: '40', autocomplete: 'off' });
    var out = el('div', { class: 'qs__out', 'aria-live': 'polite' });
    var close = el('button', { type: 'button', class: 'qs__close', 'aria-label': '閉じる', text: '✕' });
    searchDlg = el('dialog', { class: 'qs', 'aria-label': '探す' }, [
      el('div', { class: 'qs__bar' }, [EM.icon('search'), input, close]), out,
      el('p', { class: 'qs__hint small muted', text: 'どの画面でも「/」キーで開けます。' })
    ]);
    document.body.appendChild(searchDlg);
    close.addEventListener('click', function () { searchDlg.close(); });
    // 入力欄の「Esc」は文字を消すだけのことがあるので、Esc で必ず閉じるようにする
    searchDlg.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); searchDlg.close(); } });
    searchDlg.addEventListener('click', function (e) { if (e.target === searchDlg) searchDlg.close(); });
    var timer = null, seq = 0, me = null, creatorId = null;
    EM.getUser().then(function (u) {
      me = u;
      if (u) sb.from('creators').select('id').eq('user_id', u.id).maybeSingle().then(function (r) { creatorId = r.data && r.data.id; });
    });
    function group(title, icon, rows) {
      if (!rows.length) return null;
      return el('div', { class: 'qs__group' }, [
        el('p', { class: 'qs__gtitle' }, [EM.icon(icon), el('span', { text: title + '（' + rows.length + '）' })]),
        el('ul', { class: 'qs__list' }, rows.map(function (r) {
          return el('li', null, el('a', { href: r.href, class: 'qs__item' }, [
            el('span', { class: 'qs__name', text: r.name }),
            r.sub ? el('span', { class: 'qs__sub small muted', text: r.sub }) : null
          ]));
        }))
      ]);
    }
    function run() {
      var q = cleanQuery(input.value);
      var my = ++seq;
      EM.clear(out);
      if (!q) return;
      if (!me) { out.appendChild(el('p', { class: 'small muted', text: 'ログインすると探せます。' })); return; }
      out.appendChild(el('p', { class: 'small muted', text: '探しています…' }));
      var like = '*' + q + '*';
      Promise.all([
        sb.from('schedule_events').select('id,title,kind,starts_on,ends_on,location').eq('owner_user_id', me.id)
          .or('title.ilike.' + like + ',note.ilike.' + like + ',location.ilike.' + like).order('starts_on', { ascending: false }).limit(8),
        sb.from('schedule_projects').select('id,name').ilike('name', like).limit(6),
        sb.from('projects').select('id,title,status').ilike('title', like).limit(6),
        creatorId ? sb.from('portfolios').select('id,title').eq('creator_id', creatorId).ilike('title', like).limit(6) : Promise.resolve({ data: [] }),
        sb.from('message_templates').select('id,name,category').or('name.ilike.' + like + ',body.ilike.' + like).limit(6),
        sb.from('user_home').select('todos').maybeSingle()
      ]).then(function (r) {
        if (my !== seq) return;
        EM.clear(out);
        var d = function (i) { return (r[i] && !r[i].error && r[i].data) || []; };
        var low = q.toLowerCase();
        var todos = ((r[5] && r[5].data && r[5].data.todos) || []).filter(function (t) { return String(t.t || '').toLowerCase().indexOf(low) !== -1; }).slice(0, 6);
        var groups = [
          group('予定', 'calendar', d(0).map(function (e) { return { name: e.title, sub: EM.kindLabel(e.kind) + '・' + EM.mdw(e.starts_on) + (e.ends_on > e.starts_on ? '〜' + EM.md(e.ends_on) : '') + (e.location ? '・' + e.location : ''), href: '/schedule/day.html?d=' + e.starts_on }; })),
          group('自分で作った案件', 'folder', d(1).map(function (p) { return { name: p.name, href: '/schedule/projects.html' }; })),
          group('依頼の案件', 'film', d(2).map(function (p) { return { name: p.title, sub: (EM.STATUS_LABEL[p.status] || ''), href: '/projects/?id=' + encodeURIComponent(p.id) }; })),
          group('作品', 'image', d(3).map(function (p) { return { name: p.title, href: '/mypage/portfolio.html' }; })),
          group('定型文のひな形', 'doc', d(4).map(function (t) { return { name: t.name, sub: t.category, href: '/templates/?id=' + encodeURIComponent(t.id) }; })),
          group('やること', 'check', todos.map(function (t) { return { name: t.t, sub: t.d ? '済み' : '', href: '/#todo' }; }))
        ].filter(Boolean);
        if (!groups.length) out.appendChild(el('p', { class: 'small muted', text: '「' + q + '」に合うものは見つかりませんでした。' }));
        groups.forEach(function (g) { out.appendChild(g); });
      }).catch(function () { if (my === seq) { EM.clear(out); out.appendChild(el('p', { class: 'small muted', text: '探せませんでした。少し時間をおいてお試しください。' })); } });
    }
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 300); });
    searchDlg.showModal();
    input.focus();
  };

  /* ---------- クイック追加（ヘッダーの「＋ 追加」） ---------- */
  EM.QUICK_ADD = [
    ['calendar', '予定を追加', function () { return '/schedule/?new=' + EM.today(); }],
    ['folder',   '案件を作る', function () { return '/schedule/projects.html?new=1'; }],
    ['check',    'やることを追加', function () { return '/?todo=new#todo'; }],
    ['doc',      '定型文のひな形を作る', function () { return '/templates/?new=1'; }],
    ['image',    '作品を追加', function () { return '/mypage/portfolio.html'; }]
  ];
  // クライアントとして使っているときの「＋ 追加」
  EM.QUICK_ADD_CLIENT = [
    ['search', 'クリエイターを探して依頼する', function () { return '/creators/'; }],
    ['doc',    '募集を出す', function () { return '/jobs/new.html'; }],
    ['film',   '依頼した案件を見る', function () { return '/projects/'; }]
  ];
  // ベルの数を出し直す。いま開いているページへのお知らせは、もう見たので数えない
  EM.paintBell = function () {
    var b = document.getElementById('bellBtn'), sb = EM.sb();
    if (!b || !sb) return;
    sb.rpc('notices_count', { p_path: location.pathname.replace(/index\.html$/, '') + location.search }).then(function (r) {
      var n = r && !r.error ? Number(r.data) || 0 : 0;
      var old = b.querySelector('.nav-badge'); if (old) old.remove();
      b.setAttribute('aria-label', n ? 'お知らせ 新しいもの ' + n + '件' : 'お知らせ');
      if (n && !/^\/notices\//.test(location.pathname)) b.appendChild(el('span', { class: 'nav-badge', 'aria-hidden': 'true', text: n > 99 ? '99+' : String(n) }));
    }, function () { /* 数が取れないときは、ベルだけ出す */ });
  };
  // しばらくぶりに戻ってきたときも、数を新しくする
  document.addEventListener('visibilitychange', function () { if (!document.hidden) EM.paintBell(); });
  function mountTools(slot, mode) {
    var items = mode === 'client' ? EM.QUICK_ADD_CLIENT : EM.QUICK_ADD;
    var menu = el('div', { class: 'qa__menu', role: 'menu', hidden: true }, items.map(function (q) {
      return el('a', { class: 'qa__item', role: 'menuitem', href: q[2]() }, [EM.icon(q[0]), el('span', { text: q[1] })]);
    }));
    var addBtn = el('button', { type: 'button', class: 'btn btn--sm btn--primary qa__btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      [EM.icon('plus'), el('span', { class: 'qa__label', text: '追加' })]);
    var searchBtn = el('button', { type: 'button', class: 'icon-btn', 'aria-label': '探す（/ キー）', title: '探す（/ キー）' }, EM.icon('search'));
    var wrap = el('div', { class: 'qa' }, [addBtn, menu]);
    // お知らせのベル（2026-12-27 翠くん）。クリエイターもクライアントも同じ
    var bell = el('a', { class: 'icon-btn bell', id: 'bellBtn', href: '/notices/', 'aria-label': 'お知らせ', title: 'お知らせ' }, EM.icon('bell'));
    slot.appendChild(searchBtn);
    slot.appendChild(bell);
    slot.appendChild(wrap);
    EM.paintBell();
    function setOpen(open) { menu.hidden = !open; addBtn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
    addBtn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(menu.hidden); });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setOpen(false); });
    searchBtn.addEventListener('click', EM.openSearch);
    document.addEventListener('keydown', function (e) {
      var t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K'))) { e.preventDefault(); EM.openSearch(); }
    });
  }

  /* ---------- クリエイター／クライアントの切り替え（2026-11-15 翠くん） ----------
     ・登録の種類（users.account_type）：creator／client／both
     ・both の人は「いまどちらとして使っているか」をこのブラウザに覚えておく
     ・クリエイターのマイページ（/mypage/）を開いたらクリエイター、
       クライアントのマイページ（/mypage/client/）を開いたらクライアントに切り替わる */
  var MODE_KEY = 'em_view_mode';
  var typePromise = null;
  EM.myAccountType = function (fresh) {
    if (typePromise && !fresh) return typePromise;
    var sb = EM.sb();
    typePromise = EM.getUser().then(function (u) {
      if (!u || !sb) return null;
      return sb.from('users').select('account_type').eq('id', u.id).maybeSingle().then(function (r) {
        return (r && r.data && r.data.account_type) || 'creator';
      }, function () { return 'creator'; });
    });
    return typePromise;
  };
  EM.setViewMode = function (mode) {
    try { localStorage.setItem(MODE_KEY, mode === 'client' ? 'client' : 'creator'); } catch (e) {}
  };
  function storedMode() {
    try { return localStorage.getItem(MODE_KEY) === 'client' ? 'client' : 'creator'; } catch (e) { return 'creator'; }
  }
  // 登録の種類から、いまの使い方（creator／client）を返す（ページを移らずに知りたいとき用）
  EM.viewModeFor = function (type) {
    if (type === 'client') return 'client';
    if (type === 'both') return isClientMypage() ? 'client' : isCreatorMypage() ? 'creator' : storedMode();
    return 'creator';
  };
  function isClientMypage() { return location.pathname.indexOf('/mypage/client') === 0; }
  function isCreatorMypage() { return /^\/mypage\/(index\.html)?$/.test(location.pathname); }
  // 今のページに合うモードを決める。種類と合わないマイページを開いたときは正しい方へ移す
  EM.applyViewMode = function (type) {
    if (type === 'client' && isCreatorMypage()) { location.replace('/mypage/client/'); return 'redirect'; }
    if (type === 'creator' && isClientMypage()) { location.replace('/mypage/'); return 'redirect'; }
    var mode;
    if (type === 'client') mode = 'client';
    else if (type === 'both') {
      if (isClientMypage()) EM.setViewMode('client');
      else if (isCreatorMypage()) EM.setViewMode('creator');
      mode = storedMode();
    } else mode = 'creator';
    document.body.setAttribute('data-mode', mode);
    return mode;
  };
  // 「いま：クリエイターとして／クライアントとして」の帯
  //   両方の人：どの画面でも出す（切り替えボタンつき）／片方だけの人：マイページでだけ出す
  function mountModeBand(type, mode, header) {
    if (!type) return;
    var onMypage = isClientMypage() || isCreatorMypage();
    if (type !== 'both' && !onMypage) return;
    var label = mode === 'client' ? 'クライアント' : 'クリエイター';
    var kids = [el('span', { class: 'mode-band__label' }, [
      el('span', { class: 'mode-band__dot', 'aria-hidden': 'true' }),
      document.createTextNode('いま：'), el('b', { text: label }), el('span', { class: 'mode-band__long', text: 'として使っています' })
    ])];
    if (type === 'both') {
      var to = mode === 'client' ? 'creator' : 'client';
      kids.push(el('a', {
        class: 'mode-band__switch', href: to === 'client' ? '/mypage/client/' : '/mypage/',
        text: (to === 'client' ? 'クライアント' : 'クリエイター') + 'に切り替え ⇄',
        onclick: function () { EM.setViewMode(to); }
      }));
    }
    var band = el('div', { class: 'mode-band mode-band--' + mode, role: 'status' }, el('div', { class: 'wrap' }, kids));
    header.parentNode.insertBefore(band, header.nextSibling);
  }

  /* ---------- メールのお知らせのオン・オフ（両方のマイページの「アカウント」・2026-11-15） ----------
     変えたらすぐ保存（保存ボタンは押さなくてよい） */
  EM.mountNotifyToggle = function (box) {
    var sb = EM.sb();
    if (!box || !sb) return;
    EM.getUser().then(function (u) {
      if (!u) return;
      sb.from('users').select('notify_email').eq('id', u.id).maybeSingle().then(function (r) {
        var on = !(r && r.data && r.data.notify_email === false);
        var cb = el('input', { type: 'checkbox', id: 'notifyEmail' });
        cb.checked = on;
        cb.addEventListener('change', function () {
          sb.from('users').update({ notify_email: cb.checked }).eq('id', u.id).then(function (x) {
            if (x.error) { cb.checked = !cb.checked; EM.toast(EM.errorText(x.error)); return; }
            EM.toast(cb.checked ? 'メールのお知らせをオンにしました' : 'メールのお知らせを止めました');
          });
        });
        box.appendChild(el('div', { class: 'field' }, [
          el('span', { class: 'label', text: 'メールのお知らせ' }),
          el('label', { class: 'notify-toggle' }, [cb, el('span', { text: '依頼・返事・提案・メッセージが届いたら、メールで知らせる' })]),
          el('span', { class: 'small muted', text: '例：「〇〇さんから依頼が届きました」「募集に提案が届きました」。メッセージは同じ相手から30分に1通までです。切り替えるとすぐ保存されます。' })
        ]));
        if (EM.pwa && EM.pwa.shown()) EM.pwa.mountSettings(box);
      });
    });
  };

  EM.mountChrome = function () {
    var header = el('header', { class: 'site-header' }, [
      el('div', { class: 'wrap' }, [
        el('a', { href: '/', class: 'logo', 'aria-label': 'Eizo Maps ホーム' }, [
          el('span', { text: 'Eizo' }), el('b', { text: 'Maps' })
        ]),
        el('div', { class: 'header-actions' }, [
          el('div', { class: 'header-tools', id: 'headerTools' }),
          // ログインしていないときは「ログイン」、しているときは「マイページ」に切り替わる
          el('a', { class: 'btn btn--sm header-login', id: 'headerLogin', href: '/auth/', text: 'ログイン' }),
          el('button', {
            class: 'nav-toggle', type: 'button', id: 'navToggle',
            'aria-expanded': 'false', 'aria-controls': 'navPanel', 'aria-label': 'メニューを開く'
          }, '☰')
        ])
      ])
    ]);

    var list = el('ul');
    NAV_PUBLIC.forEach(function (n) { list.appendChild(el('li', null, el('a', { href: n[0], text: n[1] }))); });
    var userSlot = el('div', { id: 'navUserSlot' });
    var footList = el('ul');
    NAV_FOOT.forEach(function (n) { footList.appendChild(el('li', null, el('a', { href: n[0], text: n[1] }))); });

    var panel = el('nav', { class: 'nav-panel', id: 'navPanel', 'data-open': 'false' }, [
      el('div', { class: 'wrap' }, [list, userSlot, el('hr'), footList])
    ]);

    document.body.insertBefore(panel, document.body.firstChild);
    document.body.insertBefore(header, document.body.firstChild);

    var btn = document.getElementById('navToggle');
    btn.addEventListener('click', function () {
      var open = panel.getAttribute('data-open') === 'true';
      panel.setAttribute('data-open', open ? 'false' : 'true');
      document.body.classList.toggle('nav-open', !open);   // 開いているあいだは画面下の保存バーを隠す（最後の項目が隠れないように）
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
      btn.textContent = open ? '☰' : '✕';
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panel.getAttribute('data-open') === 'true') btn.click();
    });

    // ログイン状態に応じてメニューを差し替える
    EM.getUser().then(function (u) {
      return (u ? EM.myAccountType() : Promise.resolve(null)).then(function (type) { return [u, type]; });
    }).then(function (pair) {
      var u = pair[0], type = pair[1];
      var mode = u ? EM.applyViewMode(type) : null;
      if (mode === 'redirect') return;
      var hl = document.getElementById('headerLogin');
      // マイページを開いているときは、同じページへのボタンでは意味がないので「ホーム」にする（2026-11-19 翠くん）
      if (hl && u) {
        var myHref = mode === 'client' ? '/mypage/client/' : '/mypage/';
        var here = location.pathname.replace(/index\.html$/, '');
        if (here === myHref) { hl.textContent = 'ホーム'; hl.setAttribute('href', '/'); }
        else { hl.textContent = 'マイページ'; hl.setAttribute('href', myHref); }
      }
      if (u) mountTools(document.getElementById('headerTools'), mode);
      if (u) mountModeBand(type, mode, header);
      var slot = document.getElementById('navUserSlot');
      EM.clear(slot);
      var ul = el('ul');
      if (u) {
        (mode === 'client' ? NAV_CLIENT : NAV_USER).forEach(function (n) { ul.appendChild(el('li', null, el('a', { href: n[0], text: n[1] }))); });
        // 赤丸の数字は、上のベルにだけ出す（2026-12-27 翠くん「ベルにしか赤丸の数字いらないよ」）
        var sbm = EM.sb();
        // 自分の作品に削除の申し立てが届いていたら、どの画面でも上に知らせる（10/31 タキさん）
        if (sbm && location.pathname.indexOf('/mypage/portfolio') !== 0) sbm.rpc('my_takedown_requests').then(function (r) {
          var open = (r && !r.error && r.data || []).filter(function (t) { return t.status === 'open'; });
          var main = document.querySelector('main');
          if (!open.length || !main) return;
          var due = open.map(function (t) { return t.due_on; }).filter(Boolean).sort()[0];
          var dp = due ? String(due).split('-') : null;
          main.insertBefore(el('div', { class: 'wrap' }, el('div', { class: 'notice notice--warn', role: 'status' }, [
            el('strong', { text: 'あなたの作品に削除の申し立てが ' + open.length + '件 届いています。' }),
            document.createTextNode(' その作品は運営が判断するまで一時非公開です' + (dp ? '（判断の目安：' + (+dp[1]) + '/' + (+dp[2]) + ' まで）' : '') + '。言い分があれば '),
            el('a', { href: '/mypage/portfolio.html', text: 'ポートフォリオ管理' }),
            document.createTextNode(' から書いてください。')
          ])), main.firstChild);
        });
        // 鍵付きページのパスワードを前のしくみで保存している人に、設定し直しをお願いする（10/31 タキさん）
        //   新しいしくみでは本人が「見る」で確かめられる。同じパスワードを入れ直せば、前に渡した相手もそのまま開ける
        if (sbm && location.pathname.indexOf('/mypage/stock') !== 0) sbm.rpc('my_stock_pw_viewable').then(function (r) {
          var old = (r && !r.error && r.data || []).filter(function (x) { return !x.viewable; });
          var main = document.querySelector('main');
          if (!old.length || !main) return;
          main.insertBefore(el('div', { class: 'wrap' }, el('div', { class: 'notice notice--warn', role: 'status' }, [
            el('strong', { text: '誠に申し訳ございません。Eizo Maps のアップデートに伴い、鍵付きページのパスワードの再設定をお願いします（' + old.length + 'ページ）。' }),
            document.createTextNode(' 設定し直すと、パスワードをいつでも「見る」で確かめられるようになります。今と同じパスワードを入れ直しても大丈夫です（その場合、前にパスワードを渡した相手もそのまま開けます）。'),
            el('p', { class: 'notice__act' }, el('a', { class: 'btn btn--sm btn--primary', href: '/mypage/stock.html?p=' + old[0].page_id, text: 'パスワードを設定し直す' }))
          ])), main.firstChild);
        });
        var staffSlot = el('li');
        ul.appendChild(staffSlot);
        EM.roles().then(function (roles) {
          if (roles.admin) staffSlot.appendChild(el('a', { href: '/admin/', text: '管理画面' }));
        });
        ul.appendChild(el('li', null, el('a', {
          href: '#', text: 'ログアウト',
          onclick: function (e) { e.preventDefault(); EM.signOut(); }
        })));
        slot.appendChild(el('hr'));
        slot.appendChild(ul);
        slot.appendChild(el('p', { class: 'nav-meta', text: u.email || '' }));
      } else {
        ul.appendChild(el('li', null, el('a', { href: '/auth/', text: 'ログイン / 新規登録' })));
        slot.appendChild(el('hr'));
        slot.appendChild(ul);
      }
    });

    // フッター
    var fcols = el('div', { class: 'cols' });
    fcols.appendChild(el('div', null, [
      el('a', { href: '/', class: 'logo', 'aria-label': 'Eizo Maps' }, [el('span', { text: 'Eizo' }), el('b', { text: 'Maps' })]),
      el('p', { class: 'small f-note' }, [
        // 言葉の途中で折り返さないように、2つのまとまりに分けておく
        el('span', { text: 'この映像、つくった人に頼める。' }),
        el('span', { text: '作品を見て、そのまま相談できます。' })
      ])
    ]));
    var fl = el('ul');
    NAV_PUBLIC.concat(NAV_FOOT).forEach(function (n) { fl.appendChild(el('li', null, el('a', { href: n[0], text: n[1] }))); });
    fcols.appendChild(fl);
    fcols.appendChild(el('ul', null, [
      el('li', null, el('a', { href: 'mailto:' + (cfg.CONTACT_EMAIL || ''), class: 'mono', text: cfg.CONTACT_EMAIL || '' }))
    ]));

    document.body.appendChild(el('footer', { class: 'site-footer' }, [
      el('div', { class: 'wrap' }, [
        fcols,
        el('p', { class: 'copy', text: '© ' + new Date().getFullYear() + ' Eizo Maps — Atreyu' })
      ])
    ]));

    if (!EM.configured()) {
      var warn = el('div', { class: 'wrap setup-warn' }, [
        el('div', { class: 'notice notice--error', text: 'Supabase の接続設定が未入力です。assets/js/config.js に Project URL と anon key を設定してください。' })
      ]);
      var main = document.querySelector('main');
      if (main) main.insertBefore(warn, main.firstChild);
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    if (!document.body.hasAttribute('data-no-chrome')) EM.mountChrome();
    EM.checkAccount();
    // <div data-deal-rules="クライアント向けの一言"> に決まりを入れる（依頼・募集のフォームなど）
    Array.prototype.forEach.call(document.querySelectorAll('[data-deal-rules]'), function (n) {
      n.appendChild(EM.dealRulesBox({ title: '仕事を始めるときの決まり', lead: n.getAttribute('data-deal-rules') || null }));
    });
  });

  /* ---------- 退会の手続き中かどうか／また登録した人に前の評価をつなぐ（2026-11-15） ----------
     ・退会の手続き中（30日以内）の人は、どの画面を開いても「元に戻しますか？」の画面へ
     ・ログインしたら1回だけ、前のアカウント（退会して30日たったもの）の評価をつなぐ */
  EM.checkAccount = function () {
    var sb = EM.sb();
    if (!sb) return;
    EM.getUser().then(function (u) {
      if (!u) return;
      sb.rpc('my_withdrawal').then(function (r) {
        if (r && r.data && location.pathname.indexOf('/account/delete/') !== 0) {
          location.replace('/account/delete/');
        }
      });
      var key = 'em_relinked_' + u.id;
      var done = false;
      try { done = sessionStorage.getItem(key) === '1'; } catch (e) {}
      if (done) return;
      sb.rpc('relink_my_reviews').then(function (r) {
        try { sessionStorage.setItem(key, '1'); } catch (e) {}
        if (r && r.data > 0 && EM.toast) EM.toast('前のアカウントの評価（' + r.data + '件）をつなぎました');
      });
    });
  };

  global.EM = EM;
})(window);

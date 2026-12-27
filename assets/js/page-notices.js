/* お知らせの一覧（右上のベル・2026-12-27 翠くん）
   ・同じやり取りのお知らせが続いているときは1つにまとめて「3件」と出す
   ・開いた時点でベルの数は0になる。1つずつの点は、押すまで残る */
document.addEventListener('DOMContentLoaded', function () {
  'use strict';
  var EM = window.EM, el = EM.el, sb = EM.sb(), msg = EM.$('#pageMsg');
  var PAGE = 50, rows = [], tab = 'all';
  var TABS = [['all', 'すべて'], ['talk', 'メッセージ'], ['work', '依頼・案件'], ['ops', '運営から']];
  function group(k) {
    if (k === 'dm' || k === 'project_message') return 'talk';
    if (k === 'announce' || k === 'tip') return 'ops';
    return 'work';
  }
  function icon(k) {
    if (group(k) === 'talk') return 'chat';
    if (k === 'review_published') return 'star';
    if (/^schedule/.test(k)) return 'calendar';
    if (k === 'announce') return 'info';
    return k === 'tip' ? 'pin' : 'doc';
  }
  function ago(iso) {
    var d = new Date(iso), m = Math.floor((Date.now() - d) / 60000);
    if (m < 1) return 'たった今';
    if (m < 60) return m + '分前';
    if (m < 1440) return Math.floor(m / 60) + '時間前';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function dayLabel(iso) {
    var d = new Date(iso), t = new Date(); d.setHours(0, 0, 0, 0); t.setHours(0, 0, 0, 0);
    var n = Math.round((t - d) / 86400000);
    return n <= 0 ? '今日' : n === 1 ? '昨日' : n < 7 ? '7日以内' : 'それより前';
  }
  // 本文のうち、見出しと同じことを言っている最初の段落は出さない
  function snippet(n) {
    var t = String(n.body || '');
    if (n.kind !== 'announce' && n.kind !== 'tip') { var i = t.indexOf('\n\n'); t = i < 0 ? '' : t.slice(i + 2); }
    return t.replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  function safe(l) { return /^\/(?![\/\\])/.test(l || '') ? l : '/'; }

  function render() {
    var box = EM.$('#ntList'); EM.clear(box);
    var list = rows.filter(function (n) { return tab === 'all' || group(n.kind) === tab; });
    EM.$('#ntAll').hidden = !rows.some(function (n) { return n.unread; });
    if (!list.length) {
      box.appendChild(el('div', { class: 'card notices__empty' }, [EM.icon('bell'),
        el('p', { text: tab === 'all' ? 'お知らせはまだありません。' : 'この種類のお知らせはありません。' }),
        el('p', { class: 'small muted', text: '依頼・返事・メッセージなどが届くと、ここに並びます。' })]));
      return;
    }
    var merged = [];
    list.forEach(function (n) {
      var last = merged[merged.length - 1];
      if (last && group(n.kind) === 'talk' && last[0].kind === n.kind && last[0].link === n.link && dayLabel(last[0].at) === dayLabel(n.at)) last.push(n);
      else merged.push([n]);
    });
    var day = '', ul = null;
    merged.forEach(function (g) {
      var n = g[0], l = dayLabel(n.at);
      if (l !== day) { day = l; box.appendChild(el('h2', { class: 'notices__day', text: l })); ul = el('ul', { class: 'notices__list' }); box.appendChild(ul); }
      var unread = g.some(function (x) { return x.unread; }), s = snippet(n);
      ul.appendChild(el('li', null, el('a', {
        class: 'nt' + (unread ? ' is-unread' : ''), href: safe(n.link),
        onclick: function () { g.forEach(function (x) { if (x.unread && x.kind !== 'announce') sb.rpc('notices_read', { p_id: x.id }).then(function () {}); }); }
      }, [
        el('span', { class: 'nt__ico' }, EM.icon(icon(n.kind))),
        el('span', { class: 'nt__main' }, [
          el('span', { class: 'nt__title' }, [unread ? el('span', { class: 'sr-only', text: '未読：' }) : null, document.createTextNode(n.title), g.length > 1 ? el('span', { class: 'nt__n', text: g.length + '件' }) : null]),
          s ? el('span', { class: 'nt__body', text: s }) : null,
          el('span', { class: 'nt__at', text: ago(n.at) })
        ])
      ])));
    });
  }
  function load(before) {
    return sb.rpc('my_notices', { p_before: before || null, p_limit: PAGE }).then(function (r) {
      if (r.error) throw r.error;
      rows = rows.concat(r.data || []);
      EM.$('#ntMore').hidden = (r.data || []).length < PAGE;
      render();
    });
  }
  EM.requireUser().then(function (u) {
    if (!u) return;
    var tabs = EM.$('#ntTabs');
    TABS.forEach(function (t) {
      tabs.appendChild(el('button', { type: 'button', class: 'chip chip--sm', text: t[1], 'aria-pressed': t[0] === tab ? 'true' : 'false', onclick: function () {
        tab = t[0]; EM.$$('.chip', tabs).forEach(function (c) { c.setAttribute('aria-pressed', 'false'); }); this.setAttribute('aria-pressed', 'true'); render();
      } }));
    });
    tabs.hidden = false;
    // 先に一覧を読む（新しい印を付けるため）。そのあとでベルの数を0にする
    load().then(function () { return sb.rpc('notices_seen'); }).catch(function (e) { EM.clear(EM.$('#ntList')); EM.notice(msg, EM.errorText(e), 'error'); });
    EM.$('#ntMore').addEventListener('click', function () { var b = this; b.disabled = true; load(rows[rows.length - 1].at).catch(function (e) { EM.toast(EM.errorText(e), 'error'); }).then(function () { b.disabled = false; }); });
    EM.$('#ntAll').addEventListener('click', function () {
      sb.rpc('notices_read').then(function (r) { if (r.error) { EM.toast(EM.errorText(r.error), 'error'); return; } rows.forEach(function (n) { n.unread = false; }); render(); EM.toast('全部読んだことにしました'); });
    });
  });
});

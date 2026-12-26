/* Eizo Maps — 縦型カレンダー（業界標準の縦型ガントチャート）
   日付が縦に並び、列が案件。個人の予定はいちばん右の列にまとめる。
   見えてよい予定だけが返るように、絞り込みはサーバー側（RLS）で行う。 */
(function (EM) {
  'use strict';
  document.addEventListener('DOMContentLoaded', function () {
    var sb = EM.sb(), el = EM.el;
    var msg = EM.$('#pageMsg');
    if (!sb) return;

    var ROW = 34;                 // 1日ぶんの高さ(px)。CSS の grid-auto-rows と合わせる
    var EV_COLS = 'id,owner_user_id,project_id,sched_project_id,kind,kind_label,series_id,series_role,series_offset,title,note,location,starts_on,ends_on,start_time,end_time,busy,visibility,color,g_reminder';

    var KINDS = EM.KINDS;   // 種別の元は app.js（2026-11-29 に1か所へまとめた）
    function kindLabel(k) { for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === k) return KINDS[i][1]; return k; }
    function kindColor(k) { for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === k) return KINDS[i][2]; return '#9aa0b5'; }

    var me = null, creator = null, projects = [], sprojects = [], events = [];
    var gbusy = {};   // Google 側で予定がある日（日付だけ。件名は gev で本人にだけ出す）
    var gev = null;     // 自分にだけ見せる Google の予定（日付 → [{title, start_time, end_time}]）。保存はしない
    var gevSeq = 0;
    var showPast = false;   // 今月を見ているとき、終わった日（昨日まで）も出すか
    var cursor = new Date(); cursor.setDate(1);
    var qm = String(EM.param('m') || ''), qnew = String(EM.param('new') || '');
    if (/^\d{4}-\d{2}$/.test(qm)) { cursor = new Date(+qm.slice(0, 4), +qm.slice(5, 7) - 1, 1); showPast = true; }   // 日ごとの予定から戻ってきたときは1日〜末日を全部出す
    if (/^\d{4}-\d{2}-\d{2}$/.test(qnew)) cursor = new Date(+qnew.slice(0, 4), +qnew.slice(5, 7) - 1, 1);

    EM.requireUser().then(function (u) {
      if (!u) return;
      me = u;
      EM.$('#scheduleBody').hidden = false;
      initForm();
      return Promise.all([
        sb.from('creators').select('id,share_availability').eq('user_id', u.id).maybeSingle(),
        sb.from('projects').select('id,title,status,creator_id,client_id').order('created_at', { ascending: false }).limit(60),
        sb.from('schedule_projects').select('id,name').order('created_at', { ascending: false }).limit(300)
      ]);
    }).then(function (r) {
      if (!r) return;
      if (!r[0].error && r[0].data) {
        creator = r[0].data;
        EM.$('#shareAvailability').checked = !!creator.share_availability;
      } else {
        EM.$('#shareAvailability').disabled = true;
      }
      projects = (!r[1].error && r[1].data) || [];
      sprojects = (!r[2].error && r[2].data) || [];
      fillProjectSelect();
      return finishConnect().then(finishAddAccount).then(loadGcal).then(load).then(function () {
        // 日ごとの表示から「予定を追加」で来たとき
        if (/^\d{4}-\d{2}-\d{2}$/.test(qnew)) {
          openNew();
          EM.$('#evStart').value = qnew; EM.$('#evEnd').value = qnew;
        }
      });
    }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });

    /* ---------------- 日付まわり ---------------- */
    function pad(n) { return String(n).padStart(2, '0'); }
    function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    function parseYmd(s) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
    function daysInMonth(d) { return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }
    function monthStart() { return new Date(cursor.getFullYear(), cursor.getMonth(), 1); }
    function monthEnd() { return new Date(cursor.getFullYear(), cursor.getMonth(), daysInMonth(cursor)); }
    var WD = ['日', '月', '火', '水', '木', '金', '土'];

    /* ---------------- 読み込み ---------------- */
    function load() {
      var from = ymd(monthStart()), to = ymd(monthEnd());
      EM.$('#monthLabel').textContent = cursor.getFullYear() + '.' + pad(cursor.getMonth() + 1);
      return Promise.all([
        sb.from('schedule_events').select(EV_COLS)
          .lte('starts_on', to).gte('ends_on', from)
          .order('starts_on'),
        sb.from('google_busy').select('day').gte('day', from).lte('day', to)
      ]).then(function (rs) {
          var r = rs[0];
          if (r.error) throw r.error;
          events = r.data || [];
          gbusy = {};
          (rs[1].data || []).forEach(function (g) { gbusy[g.day] = true; });
          gev = null;
          render();
          loadGoogleTitles(from, to);
        }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });
    }

    // Google の予定の件名と時間を、その場で Google から読んで自分の画面にだけ出す
    function loadGoogleTitles(from, to) {
      if (!gcal || !gcal.connected || !gcal.sync_pull) return;
      var seq = ++gevSeq;
      gcalCall({ action: 'my_events', from: from, to: to }).then(function (d) {
        if (seq !== gevSeq) return;   // 別の月に移っていたら捨てる
        var map = {};
        (d.events || []).forEach(function (e) {
          var t = parseYmd(e.start_day), last = parseYmd(e.end_day);
          for (var k = 0; t <= last && k < 62; k++) {
            var key = ymd(t);
            (map[key] = map[key] || []).push(e);
            t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
          }
        });
        gev = map;
        render();
      }).catch(function () { /* 読めないときは今までどおり「Google に予定あり」だけ出す */ });
    }

    function gTime(e, key) {
      if (!e.start_time) return '終日';
      if (e.start_day === e.end_day) return e.start_time + '–' + e.end_time;
      if (key === e.start_day) return e.start_time + '〜';
      if (key === e.end_day) return '〜' + e.end_time;
      return '終日';
    }

    function showGoogleDay(key) {
      var box = EM.$('#gdayBox');
      if (!box) {
        box = el('div', { class: 'card gday', id: 'gdayBox' });
        var sc = EM.$('.vcal-scroll');
        sc.parentNode.insertBefore(box, sc.nextSibling);
      }
      EM.clear(box);
      var d = parseYmd(key);
      box.appendChild(el('div', { class: 'gday__head' }, [
        el('strong', { text: (d.getMonth() + 1) + '/' + d.getDate() + '（' + WD[d.getDay()] + '）の Google の予定' }),
        el('button', { type: 'button', class: 'gday__close', 'aria-label': '閉じる', text: '×',
          onclick: function () { box.hidden = true; } })
      ]));
      var ul = el('ul', { class: 'gday__list' });
      (gev[key] || []).forEach(function (e) {
        ul.appendChild(el('li', {}, [
          el('span', { class: 'gday__time mono', text: gTime(e, key) }),
          el('span', { class: 'gday__title', text: e.title }),
          e.id ? el('span', { class: 'gday__btns' }, [
            el('button', { type: 'button', class: 'btn btn--sm', text: '案件に入れる', onclick: function () { startImport(e, false); } }),
            el('button', { type: 'button', class: 'btn btn--sm', text: 'これを新しい案件にする', onclick: function () { startImport(e, true); } })
          ]) : null
        ]));
      });
      box.appendChild(ul);
      box.appendChild(el('p', { class: 'small muted', text: '件名はあなたの画面にだけ表示しています（Eizo Maps には保存していません）。ほかの人には「予定あり」とだけ見えます。「案件に入れる」は、今ある案件（または新しい案件）にこの予定を入れます。「これを新しい案件にする」は、この予定の名前と期間で案件を作ります（例：Google の「◯◯CM 12/1〜12/10」→ 案件「◯◯CM」）。どちらも Google のもとの予定とつながり、Google に2つ目は作りません。' }));
      box.hidden = false;
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // Google の予定を、Eizo Maps の予定として取り込む（案件と種別を選んで保存すると、Google のもとの予定とつながる）
    // asProject：この Google の予定の名前と期間で、新しい案件（大枠）を作る（2026-11-29 翠くん）
    function startImport(e, asProject) {
      openNew();
      importRef = { g_id: e.id, cal: e.cal, acct: e.acct || null };
      EM.$('#evReminder').value = '';   // 取り込むときは、Google のもとの予定の通知をそのまま使う
      EM.$('#eventFormTitle').textContent = 'Google の予定を取り込む';
      EM.$('#evKind').value = 'meeting';
      EM.$('#evTitle').value = e.title || '';
      EM.$('#evStart').value = e.start_day;
      EM.$('#evEnd').value = e.end_day;
      EM.$('#evStartTime').value = e.start_time || '';
      EM.$('#evEndTime').value = e.end_time || '';
      EM.$('#evLocation').value = e.location || '';
      EM.$('#evNote').value = e.note || '';
      EM.$('#evSeriesBox').hidden = true;   // 取り込みでは、繰り返しは使わない
      if (asProject) {
        EM.$('#eventFormTitle').textContent = 'Google の予定から、新しい案件を作る';
        EM.$('#evProject').value = 'new';
        EM.$('#evNewProject').value = (e.title || '').slice(0, 100);
        EM.$('#evProjStart').value = e.start_day;
        EM.$('#evProjEnd').value = e.end_day;
        EM.$('#evKind').value = 'hold';
      }
      syncDateTime(); syncVisibilityRow(); syncKindRow();
      if (asProject) {
        EM.notice(msg, 'Google の予定「' + (e.title || '') + '」の名前と期間（' + e.start_day.slice(5).replace('-', '/') + '〜' + e.end_day.slice(5).replace('-', '/') + '）で、新しい案件を作ります。案件の名前は変えられます。保存すると、案件ができて、この予定がその中に入ります（Google のもとの予定とつながるので、Google に2つ目は作りません）。', 'ok');
        showForm();
        return;
      }
      EM.notice(msg, 'Google の予定「' + (e.title || '') + '」を案件に入れます。案件と種別を選んで保存してください（「＋ 新しい案件を作る」も選べます）。Google のもとの予定とつながるので、Google に2つ目は作りません。Google の予定の件名・メモは、取り込んだあとも Google 側はそのままです。', 'ok');
      showForm();
    }

    EM.$('#prevMonth').addEventListener('click', function () {
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1); showPast = false; load(); freshSync();
    });
    EM.$('#nextMonth').addEventListener('click', function () {
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1); showPast = false; load(); freshSync();
    });
    EM.$('#thisMonth').addEventListener('click', function () {
      cursor = new Date(); cursor.setDate(1); showPast = true; load(); freshSync();   // 今月ボタン：1日〜末日を全部出す（2026-11-29 翠くん）
    });

    /* ---------------- 描画 ---------------- */
    // 表示する列を決める。今月に予定がある「自分で作った案件」＋今月に予定がある・動いている依頼の案件、最後に「個人」。
    function columns() {
      var used = {}, usedSp = {};
      events.forEach(function (e) {
        if (e.project_id) used[e.project_id] = true;
        if (e.sched_project_id) usedSp[e.sched_project_id] = true;
      });
      var live = { draft: 1, offered: 1, proposed: 1, in_progress: 1, delivered: 1 };
      var cols = sprojects.filter(function (p) { return usedSp[p.id]; })
        .map(function (p) { return { sp: p.id, label: p.name }; })
        .concat(projects.filter(function (p) { return used[p.id] || live[p.status]; })
          .map(function (p) { return { id: p.id, label: p.title }; }))
        .slice(0, 40);   // 前は8列まで。案件が多い人もいるので広げた（はみ出した分は横スクロール）
      cols.push({ id: null, label: '個人の予定' });
      // Google カレンダーの予定は別の列に分ける（Eizo Maps の予定と重なって隠れないように）
      if (gcal && gcal.connected && gcal.sync_pull) cols.push({ g: true, label: 'Google の予定' });
      return cols;
    }

    // 同じ列で日が重なる予定を横に並べる（レーン割り当て）
    function assignLanes(list) {
      var lanes = [];
      list.forEach(function (e) {
        var s = parseYmd(e.starts_on).getTime(), t = parseYmd(e.ends_on).getTime();
        var placed = false;
        for (var i = 0; i < lanes.length; i++) {
          var ok = lanes[i].every(function (x) {
            return t < parseYmd(x.starts_on).getTime() || s > parseYmd(x.ends_on).getTime();
          });
          if (ok) { lanes[i].push(e); e._lane = i; placed = true; break; }
        }
        if (!placed) { lanes.push([e]); e._lane = lanes.length - 1; }
      });
      return Math.max(1, lanes.length);
    }

    function render() {
      var box = EM.$('#vcal');
      EM.clear(box);
      var cols = columns();
      var allDays = daysInMonth(cursor);
      var now = new Date();
      var isThisMonth = now.getFullYear() === cursor.getFullYear() && now.getMonth() === cursor.getMonth();
      // 今月を見ているときは、終わった日（昨日まで）をしまって今日から出す
      var off = (isThisMonth && !showPast) ? now.getDate() - 1 : 0;
      var days = allDays - off;
      var mStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1 + off);
      var todayIdx = isThisMonth ? now.getDate() - 1 - off : -1;
      renderPastToggle(isThisMonth, now.getDate() - 1);

      // 案件が多くても1列の幅を保ち、はみ出した分は横にスクロールする（2026-11-29 翠くん：複数の案件が同時に動く）
      box.style.gridTemplateColumns = '58px repeat(' + cols.length + ', minmax(220px, 1fr))';
      requestAnimationFrame(hscroll);

      // 見出し
      box.appendChild(el('div', { class: 'vcal__head vcal__head--date', text: '日付' }));
      cols.forEach(function (c) {
        box.appendChild(el('div', { class: 'vcal__head', title: c.label }, el('span', { text: c.label })));
      });

      // 日付の列
      var today = ymd(new Date());
      for (var i = 0; i < days; i++) {
        var d = new Date(mStart.getFullYear(), mStart.getMonth(), mStart.getDate() + i);
        var wd = d.getDay();
        var isToday = ymd(d) === today;
        box.appendChild(el('a', {
          href: '/schedule/day.html?d=' + ymd(d),
          title: 'この日の時間割を開く',
          class: 'vcal__day' + (wd === 0 ? ' is-sun' : wd === 6 ? ' is-sat' : '')
                 + (isToday ? ' is-today' : '') + (i < todayIdx ? ' is-past' : ''),
          style: { gridColumn: '1', gridRow: String(i + 2) }
        }, [
          el('span', { class: 'vcal__dnum', text: String(d.getDate()) }),
          el('span', { class: 'vcal__dwd', text: WD[wd] })
        ]));
      }

      // 各列の予定
      cols.forEach(function (c, ci) {
        var lane = el('div', {
          class: 'vcal__col',
          style: {
            gridColumn: String(ci + 2),
            gridRow: '2 / span ' + days,
            height: (days * ROW) + 'px'
          }
        });
        var list = c.g ? [] : events.filter(function (e) {
          if (c.sp) return e.sched_project_id === c.sp;
          if (c.id) return e.project_id === c.id && !e.sched_project_id;
          return !e.project_id && !e.sched_project_id;
        });
        // 今日の行に色の帯を敷く（どの列でも今日の位置が分かるように）／終わった日は少し暗く
        if (todayIdx > 0) {
          lane.appendChild(el('div', { class: 'vcal__past', style: { top: '0px', height: (todayIdx * ROW) + 'px' } }));
        }
        if (todayIdx >= 0) {
          lane.appendChild(el('div', { class: 'vcal__today', style: { top: (todayIdx * ROW) + 'px', height: ROW + 'px' } }));
        }
        // Google の予定の列：件名が読めた日は件名を、読めない日は「Google に予定あり」の印を出す
        if (c.g) {
          for (var di = 0; di < days; di++) {
            var dk = ymd(new Date(mStart.getFullYear(), mStart.getMonth(), mStart.getDate() + di));
            var gl = gev && gev[dk];
            if (gl && gl.length) {
              (function (key, list) {
                var first = list[0];
                lane.appendChild(el('button', {
                  type: 'button',
                  class: 'vcal__gbusy vcal__gev',
                  style: { top: (di * ROW + 2) + 'px', height: (ROW - 4) + 'px' },
                  title: list.map(function (e) { return gTime(e, key) + ' ' + e.title; }).join('\n'),
                  onclick: function () { showGoogleDay(key); }
                }, [
                  el('span', { class: 'vcal__gev-time mono', text: gTime(first, key).split('–')[0] }),
                  el('span', { class: 'vcal__gev-title', text: first.title }),
                  list.length > 1 ? el('span', { class: 'vcal__gev-more', text: '+' + (list.length - 1) }) : null
                ]));
              })(dk, gl);
              continue;
            }
            if (!gbusy[dk]) continue;
            lane.appendChild(el('div', {
              class: 'vcal__gbusy',
              style: { top: (di * ROW + 2) + 'px', height: (ROW - 4) + 'px' },
              title: 'Google カレンダーに予定があります'
            }, el('span', { text: 'Google に予定あり' })));
          }
        }
        var endKey = ymd(mStart);
        list = list.filter(function (e) { return e.ends_on >= endKey; });   // しまった日だけの予定は出さない
        var laneCount = assignLanes(list);
        list.forEach(function (e) {
          lane.appendChild(bar(e, mStart, days, laneCount));
        });
        box.appendChild(lane);
      });

      renderLegend();
    }

    function bar(e, mStart, days, laneCount) {
      var s = parseYmd(e.starts_on), t = parseYmd(e.ends_on);
      var sIdx = Math.max(0, Math.round((s - mStart) / 86400000));
      var eIdx = Math.min(days - 1, Math.round((t - mStart) / 86400000));
      var top = sIdx * ROW + 2;
      var height = (eIdx - sIdx + 1) * ROW - 4;
      var w = 100 / laneCount;
      var mine = e.owner_user_id === me.id;

      var timeText = e.start_time
        ? e.start_time.slice(0, 5) + (e.end_time ? '–' + e.end_time.slice(0, 5) : '')
        : null;

      var node = el('button', {
        type: 'button',
        class: 'vcal__bar' + (mine ? '' : ' is-others') + (e.busy ? '' : ' is-free'),
        style: {
          top: top + 'px',
          height: height + 'px',
          left: (e._lane * w) + '%',
          width: 'calc(' + w + '% - 4px)',
          '--bar': kindColor(e.kind)
        },
        title: e.title + (e.location ? ' / ' + e.location : ''),
        'data-ev': e.id,
        onclick: function () { mine ? openEdit(e) : openView(e); }
      }, [
        el('span', { class: 'vcal__bar-kind', text: EM.kindName(e) }),
        el('span', { class: 'vcal__bar-title', text: e.title }),
        timeText ? el('span', { class: 'vcal__bar-time mono', text: timeText }) : null
      ]);
      return node;
    }

    // 横にはみ出しているときだけ、左右に動かすボタンを出す（マウスだけの人でも横に動かせるように）
    function hscroll() {
      var sc = EM.$('.vcal-scroll');
      if (!sc) return;
      var bar = EM.$('#hscrollBar');
      if (!bar) {
        var go = function (dir) { sc.scrollBy({ left: dir * Math.max(240, sc.clientWidth * 0.6), behavior: 'smooth' }); };
        bar = el('div', { class: 'vcal-hs', id: 'hscrollBar' }, [
          el('button', { type: 'button', class: 'btn btn--sm', id: 'hsLeft', text: '← 左の列', onclick: function () { go(-1); } }),
          el('span', { class: 'small muted', text: '案件が多いので、横にスクロールできます' }),
          el('button', { type: 'button', class: 'btn btn--sm', id: 'hsRight', text: '右の列 →', onclick: function () { go(1); } })
        ]);
        sc.parentNode.insertBefore(bar, sc);
        sc.addEventListener('scroll', hscroll, { passive: true });
        window.addEventListener('resize', hscroll);
      }
      var over = sc.scrollWidth > sc.clientWidth + 2;
      bar.hidden = !over;
      EM.$('#hsLeft').disabled = sc.scrollLeft <= 2;
      EM.$('#hsRight').disabled = sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2;
    }

    // 「終わった日も表示」の切り替え（今月を見ているときだけ）
    function renderPastToggle(isThisMonth, pastCount) {
      var b = EM.$('#pastToggle');
      if (!b) {
        b = el('button', { type: 'button', class: 'vcal-past-toggle', id: 'pastToggle',
          onclick: function () { showPast = !showPast; render(); } });
        var sc = EM.$('.vcal-scroll');
        sc.parentNode.insertBefore(b, sc);
      }
      b.hidden = !isThisMonth || pastCount < 1;
      b.textContent = showPast
        ? '↑ 終わった日をしまう'
        : '↓ 終わった日（1〜' + pastCount + '日）も表示';
    }

    function renderLegend() {
      var box = EM.$('#legend');
      EM.clear(box);
      KINDS.forEach(function (k) {
        box.appendChild(el('span', { class: 'vcal-key' }, [
          el('i', { class: 'vcal-key__dot', style: { background: k[2] } }),
          el('span', { class: 'small muted', text: k[1] })
        ]));
      });
      if (gcal && gcal.connected && gcal.sync_pull) {
        box.appendChild(el('span', { class: 'vcal-key' }, [
          el('i', { class: 'vcal-key__dot vcal-key__dot--g' }),
          el('span', { class: 'small muted', text: 'Google に予定あり' })
        ]));
      }
    }

    /* ---------------- 入力フォーム ---------------- */
    function initForm() {
      var kind = EM.$('#evKind');
      KINDS.forEach(function (k) { kind.appendChild(el('option', { value: k[0], text: k[1] })); });
      EM.$('#evProject').addEventListener('change', syncVisibilityRow);
      EM.$('#evKind').addEventListener('change', syncKindRow);
      // 日付と時刻：終了は、開始より前を選べないようにする（2026-11-29 翠くん）
      EM.$('#evStart').addEventListener('change', syncDateTime);
      EM.$('#evEnd').addEventListener('change', syncDateTime);
      EM.$('#evStartTime').addEventListener('change', function () { syncDateTime(true); });
      EM.$('#evEndTime').addEventListener('change', syncDateTime);
      // メモに貼ったオンライン会議のURLを、「場所・オンラインのURL」に自動で入れる
      EM.$('#evNote').addEventListener('input', pickMeetingUrl);
      EM.$('#evRepeat').addEventListener('change', syncRepeatRow);
      EM.$('#evRepeatCount').addEventListener('input', syncRepeatRow);
      EM.$('#evStart').addEventListener('change', syncRepeatRow);
      EM.$('#evFollowAdd').addEventListener('click', function () {
        var n = document.querySelectorAll('#evFollowRows .ev-follow__row').length;
        if (n >= 5) { EM.toast('一度に入れられるのは5つまでです', 'error'); return; }
        EM.$('#evFollowRows').appendChild(followRow(n === 0 ? 3 : n === 1 ? 5 : 7));
      });
      EM.$('#evFollow').addEventListener('toggle', function () {
        if (this.open && !document.querySelector('#evFollowRows .ev-follow__row')) EM.$('#evFollowRows').appendChild(followRow(3));
      });
      EM.$('#evProjOngoing').addEventListener('change', function () {
        EM.$('#evProjEnd').disabled = this.checked;
        if (this.checked) EM.$('#evProjEnd').value = '';
      });
      EM.$('#newEventBtn').addEventListener('click', function () { openNew(); });
      EM.$('#evCancelBtn').addEventListener('click', closeForm);
      EM.$('#evSaveBtn').addEventListener('click', save);
      EM.$('#evDeleteBtn').addEventListener('click', remove);
      EM.$('#shareAvailability').addEventListener('change', saveShare);
      // Google 連携の設定は、変えたら少し待って自動で保存する（チェックをまとめて変えても1回で済むように）
      EM.$('#gcalOptions').addEventListener('change', function () {
        clearTimeout(gcalSaveTimer);
        gcalSaveTimer = setTimeout(saveGcal, 700);
      });
    }

    // 案件の選び方：自分で作った案件（sp:）／依頼の案件（rq:）／新しく作る（new）
    function fillProjectSelect() {
      var sel = EM.$('#evProject');
      EM.clear(sel);
      sel.appendChild(el('option', { value: '', text: '案件なし（個人の予定）' }));
      if (sprojects.length) {
        sel.appendChild(el('optgroup', { label: '自分で作った案件' },
          sprojects.map(function (p) { return el('option', { value: 'sp:' + p.id, text: p.name }); })));
      }
      // お断り・キャンセルになった案件は選べないようにする（編集中の予定に付いているものは残す。2026-12-23）
      var open = projects.filter(function (p) { return ['declined', 'cancelled'].indexOf(p.status) === -1 || events.some(function (e) { return e.project_id === p.id; }); });
      if (open.length) {
        sel.appendChild(el('optgroup', { label: 'Eizo Maps の依頼の案件' },
          open.map(function (p) { return el('option', { value: 'rq:' + p.id, text: p.title }); })));
      }
      sel.appendChild(el('option', { value: 'new', text: '＋ 新しい案件を作る' }));
    }

    function syncVisibilityRow() {
      var v = EM.$('#evProject').value;
      var isRq = v.indexOf('rq:') === 0;
      EM.$('#evVisibilityRow').hidden = !isRq;
      if (!isRq) EM.$('#evVisibility').checked = false;
      EM.$('#evNewProjectRow').hidden = v !== 'new';
      EM.$('#evNewProjectPeriod').hidden = v !== 'new';
      if (v === 'new') setTimeout(function () { EM.$('#evNewProject').focus(); }, 50);
    }
    // 種別に合わせて、「その他」の名前の欄と、件名の例を切りかえる
    function syncKindRow() {
      var k = EM.$('#evKind').value;
      EM.$('#evKindLabelRow').hidden = k !== 'other';
      EM.$('#evTitle').placeholder = EM.KIND_HINT[k] || '例：撮影1日目';
    }

    /* ---- 日付と時刻のそろえ（2026-11-29 翠くん）----
       ・終了日は、開始日より前を選べない（開始日を後ろにずらしたら、終了日もそこまで進める）
       ・同じ日のうちは、終了時刻は開始時刻より前を選べない。開始時刻を入れたら、終了時刻は1時間後を入れておく
       ・日をまたぐ予定（深夜までの撮影など）は、終了日を次の日にすれば、終了時刻は自由に入れられる */
    function plusHour(t) { var p = t.split(':'), m = Math.min(+p[0] * 60 + +p[1] + 60, 23 * 60 + 59); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
    function syncDateTime(fromStartTime) {
      var s = EM.$('#evStart'), e = EM.$('#evEnd'), st = EM.$('#evStartTime'), et = EM.$('#evEndTime');
      // 夜から翌朝まで（例：22:00〜2:00）と入れたら、終了日を次の日に進める（前は 23:00 に直ってしまっていた。2026-12-23）
      if (fromStartTime !== true && s.value && e.value === s.value && st.value >= '12:00' && et.value && et.value < st.value && et.value <= '12:00') {
        e.value = addDaysYmd(s.value, 1);
        EM.toast('夜をまたぐ予定なので、終了日を次の日にしました');
      }
      e.min = s.value || '';
      if (s.value && (!e.value || e.value < s.value)) e.value = s.value;
      var sameDay = s.value && e.value === s.value;
      et.min = (sameDay && st.value) ? st.value : '';
      if (st.value && sameDay && (fromStartTime === true ? (!et.value || et.value <= st.value) : (et.value && et.value < st.value))) et.value = plusHour(st.value);
    }
    // オンライン会議のURL（Zoom・Google Meet・Teams・Webex など）
    var MEET_RE = /https?:\/\/(?:[\w-]+\.)*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com)\/[^\s<>"'）)、。]+/i;
    function pickMeetingUrl() {
      var loc = EM.$('#evLocation');
      if (loc.value.trim()) return;                      // もう入っていれば、上書きしない
      var m = EM.$('#evNote').value.match(MEET_RE);
      if (!m) return;
      loc.value = m[0].slice(0, 500);
      EM.toast('オンライン会議のURLを「場所・オンラインのURL」に入れました');
    }

    /* ---- 繰り返しと、「◯日後」に続く予定（2026-11-29 翠くん）----
       例：2週間に1回の定例の打合せ／広告を始めた3日後・5日後の初動チェック。
       どちらも、1回ずつの予定としてまとめて作る（1つずつ動かせる。Google にも1つずつ出る） */
    var editing = null;   // いま編集している予定（新しく作るときは null）
    var importRef = null; // Google の予定を取り込むとき：{ g_id, cal, acct }（ふつうは null）
    function addDaysYmd(s, n) { var p = s.split('-'); return ymd(new Date(+p[0], +p[1] - 1, +p[2] + n)); }
    function addMonthsYmd(s, n) {
      var p = s.split('-'), y = +p[0], m = +p[1] - 1 + n, d = +p[2];
      var last = new Date(y, m + 1, 0).getDate();     // その月の末日（31日の予定は、短い月では末日にする）
      return ymd(new Date(y, m, Math.min(d, last)));
    }
    function repeatDates(start, mode, count) {
      var out = [];
      for (var i = 1; i < count; i++) out.push(mode === 'm1' ? addMonthsYmd(start, i) : addDaysYmd(start, (mode === 'w2' ? 14 : 7) * i));
      return out;
    }
    function syncRepeatRow() {
      var mode = EM.$('#evRepeat').value, on = !!mode;
      EM.$('#evRepeatCountRow').hidden = !on;
      var hint = EM.$('#evRepeatHint'); hint.hidden = !on;
      if (!on) return;
      var n = Math.max(2, Math.min(26, parseInt(EM.$('#evRepeatCount').value, 10) || 2));
      var st = EM.$('#evStart').value;
      if (!st) { hint.textContent = ''; return; }
      var ds = repeatDates(st, mode, n);
      hint.textContent = 'この回のあと、' + ds.slice(0, 3).map(function (x) { return x.slice(5).replace('-', '/'); }).join('・') + (ds.length > 3 ? ' … ' : '')
        + (ds.length > 3 ? ds[ds.length - 1].slice(5).replace('-', '/') : '') + ' に同じ予定を入れます（ぜんぶで' + n + '回）。回数が終わったら、また足せます。';
    }
    function followRow(days, kindV, title) {
      var d = el('input', { type: 'number', min: '1', max: '366', value: String(days || 3), inputmode: 'numeric', class: 'ev-follow__days', 'aria-label': '何日後' });
      var k = el('select', { class: 'ev-follow__kind', 'aria-label': '種別' });
      KINDS.forEach(function (x) { if (x[0] !== 'private') k.appendChild(el('option', { value: x[0], text: x[1] })); });
      k.value = kindV || 'review';
      var t = el('input', { type: 'text', maxlength: '100', class: 'ev-follow__title', placeholder: '件名（例：広告の初動チェック）', value: title || '' });
      var row = el('div', { class: 'ev-follow__row' }, [d, el('span', { class: 'small', text: '日後に' }), k, t,
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', text: '消す', onclick: function () { row.remove(); } })]);
      return row;
    }
    function followValues() {
      return Array.prototype.slice.call(document.querySelectorAll('#evFollowRows .ev-follow__row')).map(function (r) {
        var k = r.querySelector('.ev-follow__kind').value;
        return { days: parseInt(r.querySelector('.ev-follow__days').value, 10), kind: k, title: r.querySelector('.ev-follow__title').value.trim() || kindLabel(k) };
      }).filter(function (f) { return f.days >= 1 && f.days <= 366; });
    }
    function resetSeries(show) {
      EM.$('#evSeriesBox').hidden = !show;
      EM.$('#evRepeat').value = ''; EM.$('#evRepeatCount').value = '6';
      EM.clear(EM.$('#evFollowRows')); EM.$('#evFollow').open = false;
      syncRepeatRow();
    }

    // Google の通知は、Google に書き出している人にだけ出す（書き出さない人には意味がないので隠す）
    function syncReminderRow() {
      EM.$('#evReminderRow').hidden = !(gcal && gcal.connected && gcal.sync_push);
    }
    function openNew() {
      fillProjectSelect();
      freshSync();
      EM.$('#eventFormTitle').textContent = '予定を追加';
      EM.$('#evId').value = '';
      EM.$('#evProject').value = '';
      EM.$('#evNewProject').value = '';
      EM.$('#evKind').value = 'plan';
      EM.$('#evKindLabel').value = '';
      EM.$('#evProjStart').value = ''; EM.$('#evProjEnd').value = ''; EM.$('#evProjOngoing').checked = false; EM.$('#evProjEnd').disabled = false;
      EM.$('#evTitle').value = '';
      // はじめの日付：いま見ている月が今月なら「今日」、ほかの月ならその月の1日（毎回1日から選び直す手間をなくす）
      var nowD = new Date();
      var d = (cursor.getFullYear() === nowD.getFullYear() && cursor.getMonth() === nowD.getMonth())
        ? ymd(nowD) : ymd(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
      EM.$('#evStart').value = d;
      EM.$('#evEnd').value = d;
      EM.$('#evStartTime').value = '';
      EM.$('#evEndTime').value = '';
      EM.$('#evLocation').value = '';
      EM.$('#evNote').value = '';
      EM.$('#evBusy').checked = true;
      EM.$('#evVisibility').checked = false;
      EM.$('#evReminder').value = 'morning';   // 大事な予定は当日に知らせたい（外したいときは選び直せる）
      syncReminderRow();
      EM.$('#evDeleteBtn').hidden = true;
      EM.$('#evDayLink').hidden = true;
      importRef = null;
      editing = null; resetSeries(true); syncDateTime();
      syncVisibilityRow(); syncKindRow();
      showForm();
    }

    function openEdit(e) {
      fillProjectSelect();   // この予定に付いている案件が選択肢に必ずあるように
      freshSync();
      EM.$('#eventFormTitle').textContent = '予定を編集';
      EM.$('#evId').value = e.id;
      EM.$('#evProject').value = e.sched_project_id ? 'sp:' + e.sched_project_id : (e.project_id ? 'rq:' + e.project_id : '');
      EM.$('#evNewProject').value = '';
      EM.$('#evKind').value = e.kind;
      EM.$('#evKindLabel').value = e.kind_label || '';
      EM.$('#evTitle').value = e.title;
      EM.$('#evStart').value = e.starts_on;
      EM.$('#evEnd').value = e.ends_on;
      EM.$('#evStartTime').value = e.start_time ? e.start_time.slice(0, 5) : '';
      EM.$('#evEndTime').value = e.end_time ? e.end_time.slice(0, 5) : '';
      EM.$('#evLocation').value = e.location || '';
      EM.$('#evNote').value = e.note || '';
      EM.$('#evBusy').checked = !!e.busy;
      EM.$('#evVisibility').checked = e.visibility === 'project';
      // 取り込んだ予定は、選んでいなければ Google 側の通知のまま
      EM.$('#evReminder').value = e.g_reminder || '';
      syncReminderRow();
      importRef = null;
      EM.$('#evDeleteBtn').hidden = false;
      EM.$('#evDayLink').href = '/schedule/day.html?d=' + e.starts_on;
      EM.$('#evDayLink').hidden = false;
      editing = e; resetSeries(false);   // 繰り返し・◯日後は、新しく作るときだけ選べる
      syncDateTime();
      syncVisibilityRow(); syncKindRow();
      showForm();
    }

    // 他人（案件の相手）の予定は読むだけ
    function openView(e) {
      EM.notice(msg, [EM.kindName(e), e.title, e.location, e.starts_on + '〜' + e.ends_on]
        .filter(Boolean).join(' / '), 'ok');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function showForm() {
      var f = EM.$('#eventForm');
      f.hidden = false;
      f.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    function closeForm() { EM.$('#eventForm').hidden = true; importRef = null; EM.notice(msg, ''); }

    var saving = false;   // 保存ボタンの2回押しよけ（2026-12-23）
    function save() {
      if (saving) return;
      var kindV = EM.$('#evKind').value;
      var kindLbl = kindV === 'other' ? EM.$('#evKindLabel').value.trim() : '';
      // 件名は任意。空なら、種別の名前をそのまま件名にする（「何を入れたらいいか分からない」をなくす）
      var title = EM.$('#evTitle').value.trim() || kindLbl || kindLabel(kindV);
      var starts = EM.$('#evStart').value;
      var ends = EM.$('#evEnd').value || starts;
      if (!starts) { EM.notice(msg, '開始日を入力してください。', 'error'); return; }
      if (ends < starts) { EM.notice(msg, '終了日は開始日以降にしてください。', 'error'); return; }

      var st = EM.$('#evStartTime').value, et = EM.$('#evEndTime').value;
      if (!st && et) { EM.notice(msg, '終了時刻だけの指定はできません。開始時刻も入れてください。', 'error'); return; }
      if (st && et && ends === starts && et < st) { EM.notice(msg, '終了時刻が、開始時刻より前になっています。日をまたぐ予定は、終了日を次の日にしてください。', 'error'); return; }

      var pv = EM.$('#evProject').value;
      var newName = EM.$('#evNewProject').value.trim();
      if (pv === 'new' && !newName) { EM.notice(msg, '新しい案件の名前を入れてください（例：◯◯CM）。', 'error'); return; }
      if (pv === 'new' && !EM.$('#evProjOngoing').checked && EM.$('#evProjStart').value && EM.$('#evProjEnd').value && EM.$('#evProjEnd').value < EM.$('#evProjStart').value) {
        EM.notice(msg, '案件の期間は、おわりを、はじまり以降の日にしてください。', 'error'); return;
      }
      var pid = pv.indexOf('rq:') === 0 ? pv.slice(3) : null;
      var spid = pv.indexOf('sp:') === 0 ? pv.slice(3) : null;
      var row = {
        project_id: pid,
        sched_project_id: spid,
        kind: kindV,
        kind_label: kindLbl || null,
        title: title,
        note: EM.$('#evNote').value.trim() || null,
        location: EM.$('#evLocation').value.trim() || null,
        starts_on: starts,
        ends_on: ends,
        start_time: st || null,
        end_time: et || null,
        busy: EM.$('#evBusy').checked,
        visibility: (pid && EM.$('#evVisibility').checked) ? 'project' : 'private',
        g_reminder: EM.$('#evReminder').value || null
      };

      var id = EM.$('#evId').value;
      var btn = EM.$('#evSaveBtn'); btn.setAttribute('aria-busy', 'true'); saving = true;
      // 「新しい案件を作る」を選んだときは、先に案件を作ってから予定を保存する
      var preFn = function () { return pv === 'new'
        ? sb.from('schedule_projects').insert({ name: newName, starts_on: EM.$('#evProjStart').value || null,
            ends_on: EM.$('#evProjOngoing').checked ? null : (EM.$('#evProjEnd').value || null), ongoing: EM.$('#evProjOngoing').checked
          }).select('id,name').single().then(function (r) {
            if (r.error) throw r.error;
            sprojects.unshift(r.data);
            row.sched_project_id = r.data.id;
          })
        : Promise.resolve(); };
      // 予定かぶりの注意（2026-11-15 翠くん：シタクラさん対策）。同じ日・同じ時間に、ほかの予定があれば確かめる
      checkOverlap(row, id).then(function (ok) {
        if (!ok) { btn.removeAttribute('aria-busy'); saving = false; return; }
        return go();
      }).catch(function (err) { btn.removeAttribute('aria-busy'); saving = false; EM.notice(msg, EM.errorText(err), 'error'); });
      // 新しく作るとき：繰り返しと「◯日後」の予定を、1回ずつの予定としてまとめて用意する
      var extraCount = 0;
      function buildRows() {
        if (id) return row;
        var mode = EM.$('#evRepeat').value, follows = followValues();
        if (!mode && !follows.length) return row;
        var rows = [], len = EM.dayDiff ? EM.dayDiff(row.starts_on, row.ends_on) : 0;
        var starts0 = [row.starts_on];
        if (mode) starts0 = starts0.concat(repeatDates(row.starts_on, mode, Math.max(2, Math.min(26, parseInt(EM.$('#evRepeatCount').value, 10) || 2))));
        var repId = mode ? crypto.randomUUID() : null;
        starts0.forEach(function (st) {
          var base = Object.assign({}, row, { starts_on: st, ends_on: addDaysYmd(st, len) });
          var folId = follows.length ? crypto.randomUUID() : null;
          // 繰り返しと「◯日後」を両方選んだときは、「◯日後」の組を優先して覚える（もとの日を動かしたら一緒に動かせるように）
          base.series_id = folId || repId; base.series_role = folId ? 'base' : 'repeat'; base.series_offset = null;
          rows.push(base);
          follows.forEach(function (f) {
            var fd = addDaysYmd(st, f.days);
            rows.push(Object.assign({}, row, { kind: f.kind, kind_label: null, title: f.title, starts_on: fd, ends_on: fd,
              start_time: null, end_time: null, location: null, note: null, series_id: folId, series_role: 'follow', series_offset: f.days }));
          });
        });
        extraCount = rows.length - 1;
        return rows;
      }
      // 編集のとき：もとの予定（◯日後の予定が付いているもの）の日を動かしたら、続く予定も同じだけ動かすかを聞く
      function shiftFollows() {
        if (!id || !editing || editing.series_role !== 'base' || !editing.series_id || editing.starts_on === row.starts_on) return Promise.resolve();
        return sb.from('schedule_events').select('id,title,series_offset').eq('series_id', editing.series_id).eq('series_role', 'follow').then(function (r) {
          var fs = (r.data || []).filter(function (f) { return f.series_offset; });
          if (!fs.length) return;
          if (!confirm('この予定の「◯日後」に入れた予定が ' + fs.length + '件あります（' + fs.slice(0, 3).map(function (f) { return f.title; }).join('・') + '）。\n新しい日に合わせて、一緒に動かしますか？')) return;
          return Promise.all(fs.map(function (f) {
            var nd = addDaysYmd(row.starts_on, f.series_offset);
            return sb.from('schedule_events').update({ starts_on: nd, ends_on: nd }).eq('id', f.id);
          }));
        });
      }
      var wasImport = !!importRef && !id;
      // Google の予定を取り込むとき：先に「取り込み中」で保存し、サーバーで Google の予定とつなぐ。つなげなければ保存を取り消す
      function importInsert() {
        var ref = importRef;
        row.google_import_state = 'pending';
        return sb.from('schedule_events').insert(row).select('id').single().then(function (r) {
          if (r.error) throw r.error;
          return gcalCall({ action: 'link_event', event_id: r.data.id, g_id: ref.g_id, cal: ref.cal, acct: ref.acct }).then(function () {
            return {};
          }, function (err) {
            return sb.from('schedule_events').delete().eq('id', r.data.id).then(function () { throw err; });
          });
        });
      }
      function go() { return preFn().then(function () {
        if (id) return sb.from('schedule_events').update(row).eq('id', id);
        if (importRef) return importInsert();
        return sb.from('schedule_events').insert(buildRows());
      }).then(function (r) {
        if (r.error) throw r.error;
        return shiftFollows();
      }).then(function () {
        if (pv === 'new') fillProjectSelect();
        closeForm();
        EM.toast(wasImport ? '取り込みました（Google のもとの予定とつながっています）' : (extraCount ? '保存しました（ぜんぶで' + (extraCount + 1) + '件の予定を入れました）' : '保存しました'));
        quietSync();
        cursor = parseYmd(row.starts_on);   // 入れた予定の月を開く
        return load().then(function () { showSaved(row); });
      }).catch(function (err) { EM.notice(msg, EM.errorText(err), 'error'); })
        .then(function () { btn.removeAttribute('aria-busy'); saving = false; }); }
    }

    // 保存した予定が見える所まで動かして、少しのあいだ光らせる。
    // 案件が多いと「個人の予定」の列が画面の右に隠れ、入っていないと思って2回入れてしまうため（2026-12-23）
    function showSaved(row) {
      if (row.ends_on < ymd(new Date()) && !showPast) { showPast = true; render(); }
      var hit = events.filter(function (e) { return e.title === row.title && e.starts_on === row.starts_on && e.owner_user_id === me.id; }).pop();
      var node = hit && document.querySelector('[data-ev="' + hit.id + '"]');
      if (!node) return;
      var sc = EM.$('.vcal-scroll'), col = node.closest('.vcal__col');
      if (sc && col) sc.scrollLeft = Math.max(0, col.offsetLeft - 58);
      node.scrollIntoView({ block: 'center', inline: 'nearest' });
      node.classList.add('is-new');
      setTimeout(function () { node.classList.remove('is-new'); }, 4000);
    }

    function hm(t) { return t ? String(t).slice(0, 5) : ''; }
    function toMin(t) { var p = String(t).split(':'); return (+p[0]) * 60 + (+p[1]); }
    function checkOverlap(row, id) {
      if (row.kind === 'private') return googleHits(row).then(function (gh) { return !gh.length || confirmGoogle(gh, ''); });
      var q = sb.from('schedule_events').select('id,title,kind,starts_on,ends_on,start_time,end_time')
        .eq('owner_user_id', me.id).lte('starts_on', row.ends_on).gte('ends_on', row.starts_on).limit(50);
      return q.then(function (r) {
        var hits = (r.data || []).filter(function (e) {
          if (id && e.id === id) return false;
          // 1日だけの予定どうしで、両方に時刻があるときは、時間が重なるかで見る
          if (e.starts_on === e.ends_on && row.starts_on === row.ends_on && e.start_time && row.start_time) {
            var a1 = toMin(row.start_time), a2 = row.end_time ? toMin(row.end_time) : a1 + 60;
            var b1 = toMin(e.start_time), b2 = e.end_time ? toMin(e.end_time) : b1 + 60;
            if (a2 <= a1) a2 += 1440; if (b2 <= b1) b2 += 1440;
            return a1 < b2 && b1 < a2;
          }
          return true;
        });
        return googleHits(row).then(function (gh) {
          if (!hits.length && !gh.length) return true;
          var text = '';
          if (hits.length) {
            text = 'Eizo Maps のほかの予定と重なっています。\n' + hits.slice(0, 3).map(function (e) {
              return '・' + e.starts_on.slice(5).replace('-', '/') + ' ' + (e.start_time ? hm(e.start_time) + (e.end_time ? '〜' + hm(e.end_time) : '') + ' ' : '') + e.title;
            }).join('\n') + (hits.length > 3 ? '\nほか' + (hits.length - 3) + '件' : '') + '\n\n';
          }
          return confirmGoogle(gh, text);
        });
      }).catch(function () { return true; });
    }

    function confirmGoogle(gh, eizoText) {
      var text = '';
      if (gh.length) {
        text = 'Google カレンダーの予定と重なっています。\n' + gh.slice(0, 3).map(function (g) {
          return '・' + g.start_day.slice(5).replace('-', '/') + ' ' + (g.start_time ? g.start_time + '〜' + g.end_time : '終日') + ' ' + g.title;
        }).join('\n') + (gh.length > 3 ? '\nほか' + (gh.length - 3) + '件' : '') + '\n\n';
      }
      return confirm(text + eizoText + 'このまま保存しますか？');
    }

    // Google カレンダーにすでに入っている予定と重なるか（2026-11-29 翠くん：Eizo Maps を使ってバッティングしないように）
    // 保存のたびに Google から直接読むので、さっき Google に入れた予定も見える。件名は保存しない
    function googleHits(row) {
      if (!gcal || !gcal.connected || !gcal.sync_pull || row.ends_on < row.starts_on) return Promise.resolve([]);
      var span = EM.dayDiff ? EM.dayDiff(row.starts_on, row.ends_on) : 0;
      if (span > 60) return Promise.resolve([]);
      var skip = importRef ? importRef.g_id : null;   // 取り込もうとしている Google の予定そのものは数えない
      var mine = rangeOf(row.starts_on, row.ends_on, row.start_time, row.end_time);
      return gcalCall({ action: 'my_events', from: row.starts_on, to: row.ends_on }).then(function (d) {
        return (d.events || []).filter(function (g) {
          if (skip && g.id === skip) return false;
          if (!g.start_time && !gcal.warn_allday) return false;   // 終日の予定（毎月のメモなど）は、設定でオンにした人だけ確かめる
          var r = rangeOf(g.start_day, g.end_day, g.start_time, g.end_time);
          return mine.s < r.e && r.s < mine.e;
        });
      }).catch(function () { return []; });
    }
    // 予定の「はじまり〜おわり」を、分の数にする（日付も含めて比べられるように）
    function rangeOf(sd, ed, st, et) {
      var base = Date.UTC(+sd.slice(0, 4), +sd.slice(5, 7) - 1, +sd.slice(8, 10)) / 60000;
      var endBase = Date.UTC(+ed.slice(0, 4), +ed.slice(5, 7) - 1, +ed.slice(8, 10)) / 60000;
      if (!st) return { s: base, e: endBase + 1440 };
      var s = base + toMin(st);
      var e = et ? endBase + toMin(et) : s + 60;
      if (e <= s) e += 1440;   // 夜をまたぐ（例：22:00〜2:00）
      return { s: s, e: e };
    }

    function remove() {
      var id = EM.$('#evId').value;
      if (!id) return;
      // まとめて作った予定（繰り返し・◯日後）は、この1件だけか、この日以降もまとめてかを選ぶ
      if (editing && editing.series_id) {
        var what = editing.series_role === 'repeat' ? 'この日以降の繰り返し' : 'この予定と一緒に入れた「◯日後」の予定';
        if (confirm('この予定は、まとめて入れた予定の1つです。\n\n［OK］' + what + 'も、まとめて削除する\n［キャンセル］まとめては消さない（次に、この1件だけ消すかを聞きます）')) {
          var q = sb.from('schedule_events').delete().eq('series_id', editing.series_id).eq('owner_user_id', me.id);
          if (editing.series_role === 'repeat') q = q.gte('starts_on', editing.starts_on);
          q.then(function (r) { if (r.error) throw r.error; closeForm(); EM.toast('まとめて削除しました'); quietSync(); return load(); })
            .catch(function (err) { EM.notice(msg, EM.errorText(err), 'error'); });
          return;
        }
      }
      if (!confirm('この予定（1件）を削除しますか？')) return;
      sb.from('schedule_events').delete().eq('id', id)
        .then(function (r) { if (r.error) throw r.error; closeForm(); quietSync(); return load(); })
        .catch(function (err) { EM.notice(msg, EM.errorText(err), 'error'); });
    }

    /* ---------------- Google カレンダー連携 ----------------
       Google を直接叩くのはサーバー側（Edge Function）だけ。
       この画面がやるのは「許可をもらってくる」ことと「同期して」と頼むことだけ。 */
    var gcal = null;
    var gcalCals = null;   // Google のカレンダー一覧（名前と書き込めるかだけ）。つないだ全部のアカウント分
    var gcalAccts = null;  // [{id: null（1つ目）か番号, email, main, error, calendars, busy_calendar_ids}]
    var gcalPushAcct = null;

    function gcalCall(body) {
      return sb.functions.invoke('google-calendar', { body: body }).then(function (r) {
        if (r.error) {
          // 関数からのエラー本文を拾って日本語のまま出す
          if (r.error.context && typeof r.error.context.json === 'function') {
            return r.error.context.json().then(function (j) {
              throw new Error((j && j.error) || r.error.message);
            }, function () { throw new Error(r.error.message); });
          }
          throw new Error(r.error.message);
        }
        if (r.data && r.data.error) throw new Error(r.data.error);
        return r.data;
      });
    }

    // 予定を入れた・消したときに、裏でそっと Google と同期する（失敗しても15分ごとの自動同期で追いつく）
    var quietTimer = null;
    function quietSync() {
      if (!gcal || !gcal.connected) return;
      clearTimeout(quietTimer);
      quietTimer = setTimeout(function () {
        gcalCall({ action: 'sync' }).then(function (d) {
          if (d && d.removed_from_eizo) load();
          // ボタンを押さなくても Google に入っていることが、見て分かるように知らせる（2026-11-29 翠くん）
          if (gcal.sync_push) EM.toast('Google カレンダーにも反映しました');
          return loadGcal();
        }).catch(function () { EM.toast('Google カレンダーへの反映は、少しあとで自動でやり直します'); });
      }, 800);
    }

    // スケジュールで何か操作したら（開く・月を移る・予定の入力を開く）、Google と同期して最新にする（2026-11-29 翠くん）
    // 同じ操作を続けたときに何度も Google を呼ばないよう、前の同期から1分たっていないときは見送る
    var openedSync = false, freshAt = 0, freshBusy = false;
    function syncOnOpen() {
      if (openedSync) return;
      openedSync = true;
      freshSync();
    }
    function freshSync() {
      if (!gcal || !gcal.connected || freshBusy) return;
      var last = Math.max(freshAt, gcal.last_sync_at ? Date.parse(gcal.last_sync_at) : 0);
      if (Date.now() - last < 60 * 1000) return;
      freshBusy = true; freshAt = Date.now();
      gcalCall({ action: 'sync' }).then(function () {
        return loadGcal();
      }).then(load).catch(function () { /* 画面には出さない */ })
        .then(function () { freshBusy = false; });
    }

    function loadGcal() {
      return sb.rpc('my_calendar_link').then(function (r) {
        if (r.error) throw r.error;
        gcal = r.data || { connected: false };
        renderGcal();
      }).catch(function () {
        EM.$('#gcalState').textContent = '連携の状態を確認できませんでした。';
      });
    }

    var gcalOpen = EM.param('gcal') === 'back' || EM.param('gcal') === 'added';   // つないだ直後は、カレンダーを選べるように開いておく
    function setGcalOpen(open) {
      gcalOpen = open;
      var connected = !!(gcal && gcal.connected);
      EM.$('#gcalOptions').hidden = !(connected && open);
      EM.$('#gcalDisconnectBtn').hidden = !(connected && open);
      var t = EM.$('#gcalOptToggle');
      t.setAttribute('aria-expanded', open ? 'true' : 'false');
      t.textContent = open ? '同期の設定を閉じる' : '同期の設定を開く';
    }
    EM.$('#gcalOptToggle').addEventListener('click', function () { setGcalOpen(!gcalOpen); });

    function renderGcal() {
      var st = EM.$('#gcalState');
      var connected = !!(gcal && gcal.connected);
      EM.$('#gcalConnectBtn').hidden = connected;
      if (EM.$('#gcalConsent')) EM.$('#gcalConsent').hidden = connected;
      EM.$('#gcalSyncBtn').hidden = !connected;
      // 連携したあとは、状態の1行と「今すぐ同期」だけをすっきり見せる。細かい設定と解除は「同期の設定を開く」の中
      EM.$('#gcalIntro').hidden = connected;
      EM.$('#gcalOptToggle').hidden = !connected;
      setGcalOpen(connected && gcalOpen);

      if (!connected) {
        st.textContent = '連携していません。連携すると、この画面の予定が Google カレンダーにも入ります。';
        return;
      }
      EM.$('#gcalPush').checked = !!gcal.sync_push;
      EM.$('#gcalPull').checked = !!gcal.sync_pull;
      EM.$('#gcalWarnAllday').checked = !!gcal.warn_allday;
      var nAcct = 1 + (gcal.accounts || []).length;
      var parts = [nAcct > 1 ? 'Google アカウント ' + nAcct + 'つと連携中' : (gcal.google_email || 'Google アカウント') + ' と連携中'];
      parts.push(gcal.last_sync_at ? '最終同期: ' + syncTime(gcal.last_sync_at) : 'まだ同期していません');
      if (gcal.pending) parts.push('未同期の予定: ' + gcal.pending + '件');
      if (gcal.google_busy_days) parts.push('埋まっている日: ' + gcal.google_busy_days + '日');
      st.textContent = parts.join(' ／ ');
      if (gcal.last_sync_error) {
        EM.notice(msg, '前回の同期で問題がありました: ' + gcal.last_sync_error, 'error');
      }
      renderAccounts();
      loadCalendars();
      syncOnOpen();
    }

    function syncTime(iso) {
      var d = new Date(iso);
      var mins = Math.round((Date.now() - d.getTime()) / 60000);
      if (mins < 1) return 'たった今';
      if (mins < 60) return mins + '分前';
      return EM.date(iso) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    // 「＋ Google アカウントを追加」は全部で6つになるまで出す
    function renderAccounts() {
      var n = 1 + ((gcal && gcal.accounts) || []).length;
      EM.$('#gcalAddBtn').hidden = n >= 6;
      var note = EM.$('#gcalAddNote');
      note.hidden = n < 6;
      note.textContent = 'つなげられる Google アカウントは6つまでです。';
    }

    function removeAccount(a) {
      if (!confirm((a.google_email || 'このアカウント') + ' を外しますか？\nこのアカウントのカレンダーは「埋まっている日」に使わなくなります。\nこのアカウントに書き出した Eizo Maps の予定は Google 側から消し、今の書き出し先に書き直します。')) return;
      gcalCall({ action: 'remove_account', account_id: a.id }).then(function () {
        gcalCals = null; gcalAccts = null;
        EM.toast('外しました');
        return loadGcal();
      }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });
    }

    // 書き出す先・埋まっている日に含めるカレンダーを選ぶ欄
    function loadCalendars() {
      var p = gcalAccts ? Promise.resolve(null) : gcalCall({ action: 'list_calendars' });
      return p.then(function (d) {
        if (d) {
          gcalAccts = d.accounts || [{ id: null, email: gcal.google_email, main: true, calendars: d.calendars || [],
            busy_calendar_ids: d.busy_calendar_ids }];
          gcalPushAcct = d.push_account_id || null;
          gcalCals = [];
          gcalAccts.forEach(function (a) { gcalCals = gcalCals.concat(a.calendars || []); });
        }
        renderCalendars();
      }).catch(function () {
        EM.$('#gcalWriteWrap').hidden = true;
        EM.$('#gcalBusyList').textContent = '';
      });
    }

    function isPrimaryIn(cals, id) {
      return id === 'primary' || (cals || []).some(function (c) { return c.primary && c.id === id; });
    }
    function sameCalIn(cals, a, b) { return a === b || (isPrimaryIn(cals, a) && isPrimaryIn(cals, b)); }
    function acctKey(id) { return id || 'main'; }
    function acctLabel(a) { return (a.email || 'Google アカウント') + (a.main ? '（1つ目）' : ''); }

    function calLabel(c) { return c.primary ? 'メイン' : c.name; }
    function acctError(a) {
      if (a.error) return 'カレンダーを読めませんでした';
      var x = ((gcal && gcal.accounts) || []).filter(function (g) { return g.id === a.id; })[0];
      return x && x.last_sync_error ? '許可が切れています' : '';
    }

    // アカウントごとに1枚のカード：見出し（アカウント）＋カレンダーのボタン（押すと「埋まっている日」に入る・外れる）
    function renderCalendars() {
      if (!gcalAccts || !gcalAccts.length) return;
      var writeId = (gcal && gcal.calendar_id) || 'primary';
      var multi = gcalAccts.length > 1;

      // 書き出す先：アカウントが2つ以上なら、アカウントごとにまとめて出す
      var sel = EM.$('#gcalWriteCal');
      sel.textContent = '';
      gcalAccts.forEach(function (a) {
        var parent = sel;
        if (multi) {
          parent = document.createElement('optgroup');
          parent.label = a.email || 'Google アカウント';
          sel.appendChild(parent);
        }
        (a.calendars || []).filter(function (c) { return c.writable; }).forEach(function (c) {
          var o = document.createElement('option');
          o.value = acctKey(a.id) + '|' + c.id;
          // 閉じているときもどのアカウントか分かるように、アカウント名（@の前）を添える
          var who = String(a.email || '').split('@')[0];
          o.textContent = calLabel(c) + (multi && who ? '（' + who + '）' : '');
          if (acctKey(a.id) === acctKey(gcalPushAcct) && sameCalIn(a.calendars, c.id, writeId)) o.selected = true;
          parent.appendChild(o);
        });
      });

      var list = EM.$('#gcalBusyList');
      list.textContent = '';
      gcalAccts.forEach(function (a) {
        var card = document.createElement('div');
        card.className = 'gcal-card';

        var head = document.createElement('div');
        head.className = 'gcal-card__head';
        var main = (a.calendars || []).filter(function (c) { return c.primary; })[0];
        var av = document.createElement('span');
        av.className = 'gcal-card__avatar';
        av.textContent = String(a.email || 'G').charAt(0).toUpperCase();
        if (main && main.color) av.style.background = main.color;
        head.appendChild(av);
        var name = document.createElement('span');
        name.className = 'gcal-card__name';
        name.textContent = a.email || 'Google アカウント';
        name.title = a.email || '';
        head.appendChild(name);
        var err = acctError(a);
        if (err) {
          var e = document.createElement('span');
          e.className = 'gcal-card__err';
          e.textContent = err;
          head.appendChild(e);
        }
        if (!a.main) {
          var rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'gcal-card__remove';
          rm.textContent = '外す';
          rm.setAttribute('aria-label', (a.email || 'このアカウント') + ' を外す');
          rm.addEventListener('click', function () { removeAccount({ id: a.id, google_email: a.email }); });
          head.appendChild(rm);
        }
        card.appendChild(head);

        var chips = document.createElement('div');
        chips.className = 'gcal-chips';
        var busy = a.busy_calendar_ids || [];
        (a.calendars || []).forEach(function (c) {
          var lab = document.createElement('label');
          lab.className = 'gcal-chip';
          var cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.value = c.id;
          cb.setAttribute('data-acct', acctKey(a.id));
          cb.checked = busy.some(function (b) { return sameCalIn(a.calendars, b, c.id); });
          lab.classList.toggle('is-on', cb.checked);
          cb.addEventListener('change', function () { lab.classList.toggle('is-on', cb.checked); });
          var dot = document.createElement('span');
          dot.className = 'gcal-dot';
          if (c.color) dot.style.background = c.color;
          var t = document.createElement('span');
          t.textContent = calLabel(c);
          lab.appendChild(cb); lab.appendChild(dot); lab.appendChild(t);
          chips.appendChild(lab);
        });
        card.appendChild(chips);
        list.appendChild(card);
      });

      syncSubVisibility();
    }

    // 別の Google アカウントを追加する：Google の画面でアカウントを選んで許可 → google-callback.html → この画面に戻る
    function b64url(bytes) {
      var s = '';
      for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function randomText(n) { return b64url(crypto.getRandomValues(new Uint8Array(n))); }
    function addRedirect() {
      var base = location.origin === 'http://127.0.0.1:8123' ? location.origin : (EM.config.SITE_ORIGIN || location.origin);
      return base + '/schedule/google-callback.html';
    }

    EM.$('#gcalAddBtn').addEventListener('click', function () {
      var b = this; b.setAttribute('aria-busy', 'true');
      EM.notice(msg, '');
      var verifier = randomText(48);
      var state = randomText(24);
      var redirect = addRedirect();
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (h) {
        return gcalCall({ action: 'add_account_url', code_challenge: b64url(new Uint8Array(h)), state: state, redirect_uri: redirect });
      }).then(function (d) {
        sessionStorage.setItem('em_gadd', JSON.stringify({ verifier: verifier, state: state, redirect: redirect, at: Date.now() }));
        location.href = d.url;
      }).catch(function (e) {
        b.removeAttribute('aria-busy');
        EM.notice(msg, EM.errorText(e), 'error');
      });
    });

    // google-callback.html から戻ってきたら、許可の番号をサーバーで許可に引き換えてもらう（このタブで始めたものだけ）
    function finishAddAccount() {
      if (EM.param('gcal') !== 'added') return Promise.resolve();
      var start = null, back = null;
      try {
        start = JSON.parse(sessionStorage.getItem('em_gadd') || 'null');
        back = JSON.parse(sessionStorage.getItem('em_gadd_back') || 'null');
      } catch (e) { /* 下で知らせる */ }
      try { sessionStorage.removeItem('em_gadd'); sessionStorage.removeItem('em_gadd_back'); } catch (e) { /* なし */ }
      history.replaceState(null, '', '/schedule/');
      if (!back || !start) return Promise.resolve();
      if (back.error) {
        EM.notice(msg, back.error === 'access_denied' ? 'Google アカウントの追加をやめました。' : 'Google アカウントを追加できませんでした（' + String(back.error).slice(0, 60) + '）', back.error === 'access_denied' ? '' : 'error');
        return Promise.resolve();
      }
      if (!back.code || back.state !== start.state || Date.now() - (start.at || 0) > 15 * 60 * 1000) {
        EM.notice(msg, 'Google からの戻りを確かめられませんでした。もう一度「別の Google アカウントを追加」からお試しください。', 'error');
        return Promise.resolve();
      }
      return gcalCall({ action: 'add_account', code: back.code, code_verifier: start.verifier, redirect_uri: start.redirect }).then(function (d) {
        gcalCals = null; gcalAccts = null;
        EM.toast(d.same_as_main ? (d.email || '') + ' は1つ目のアカウントです（許可を新しくしました）'
          : d.again ? (d.email || '') + ' の許可を新しくしました'
          : (d.email || 'Google アカウント') + ' を追加しました');
        return gcalCall({ action: 'sync' }).catch(function () { /* 15分ごとの自動同期に任せる */ });
      }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });
    }

    function syncSubVisibility() {
      var ready = !!(gcalCals && gcalCals.length);
      EM.$('#gcalWriteWrap').hidden = !ready || !EM.$('#gcalPush').checked;
      var pull = EM.$('#gcalPull').checked;
      EM.$('#gcalBusyList').classList.toggle('is-off', !pull);
      EM.$('#gcalBusyHint').textContent = pull
        ? 'タップしたカレンダーの予定を「埋まっている日」に含めます。件名はあなたの画面にだけ表示し、保存はしません。ほかの人には「予定あり」とだけ見えます。'
        : 'つないでいる Google アカウント（「埋まっている日」に含めるをオンにすると、カレンダーを選べます）';
    }
    EM.$('#gcalPush').addEventListener('change', syncSubVisibility);
    EM.$('#gcalPull').addEventListener('change', syncSubVisibility);
    // 終日の予定とも重なりを確かめるか（人それぞれ。すぐ保存する）
    EM.$('#gcalWarnAllday').addEventListener('change', function () {
      var on = this.checked;
      sb.rpc('set_calendar_warn_allday', { p_on: on }).then(function (r) {
        if (r.error) throw r.error;
        if (gcal) gcal.warn_allday = on;
        EM.toast(on ? '終日の予定とも、重なりを確かめます' : '終日の予定は、重なりを確かめません');
      }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });
    });

    EM.$('#gcalConnectBtn').addEventListener('click', function () {
      EM.notice(msg, '');
      // access_type=offline と prompt=consent を付けないと、
      // 裏で同期し続けるための許可（リフレッシュトークン）がもらえない。
      var opts = {
        provider: 'google',
        options: {
          scopes: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly',
          redirectTo: (EM.config.SITE_ORIGIN || location.origin) + '/schedule/?gcal=back',
          queryParams: { access_type: 'offline', prompt: 'consent' }
        }
      };
      sb.auth.getUser().then(function (r) {
        var u = r.data && r.data.user;
        var hasGoogle = !!(u && (u.identities || []).some(function (i) { return i.provider === 'google'; }));
        // すでに Google でもログインできる人は「Google でログインし直す」形で許可をもらう。
        // まだの人は、今のアカウントに Google を追加する形にする。
        if (hasGoogle) return sb.auth.signInWithOAuth(opts);
        return sb.auth.linkIdentity(opts).then(function (res) {
          if (res && res.error) {
            EM.notice(msg, String(res.error.message || '') + '（Supabase の Authentication 設定で「Manual linking」が有効か確認してください）', 'error');
          }
        });
      });
    });

    // Google から戻ってきたときにエラーが付いていたら、わかる言葉で知らせる
    function backError() {
      var q = new URLSearchParams(location.search);
      var h = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
      var d = q.get('error_description') || h.get('error_description') || '';
      if (!d) return false;
      if (/already linked/i.test(d)) {
        EM.notice(msg, '選んだ Google アカウントは、別の Eizo Maps のアカウントにつながっています。いまログインしている Eizo Maps のアカウントを確かめてから、もう一度お試しください。', 'error');
      } else {
        EM.notice(msg, 'Google との連携ができませんでした（' + d.slice(0, 120) + '）', 'error');
      }
      return true;
    }

    // Google から戻ってきたら、許可を一度だけサーバーへ預ける
    function finishConnect() {
      if (EM.param('gcal') !== 'back') return Promise.resolve();
      if (backError()) return Promise.resolve();
      return sb.auth.getSession().then(function (r) {
        var sess = r.data && r.data.session;
        var rt = sess && sess.provider_refresh_token;
        var ident = (sess && sess.user && sess.user.identities || []).filter(function (i) {
          return i.provider === 'google';
        })[0];
        if (!rt) {
          EM.notice(msg, 'Google からの許可を受け取れませんでした。Google アカウントの「サードパーティ アプリとの連携」で Eizo Maps の許可をいったん削除してから、もう一度お試しください。', 'error');
          return;
        }
        return gcalCall({
          action: 'connect',
          refresh_token: rt,
          google_email: (ident && ident.identity_data && ident.identity_data.email) || (sess.user && sess.user.email),
          google_sub: ident && ident.id,
          scope: 'calendar.events'
        }).then(function () {
          // ブラウザ側に許可が残らないよう、セッションを取り直す
          return sb.auth.refreshSession();
        }).then(function () {
          EM.toast('連携しました');
          return gcalCall({ action: 'sync' });
        }).then(function () {
          history.replaceState(null, '', '/schedule/');
        });
      }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });
    }

    EM.$('#gcalSyncBtn').addEventListener('click', function () {
      var b = this; b.setAttribute('aria-busy', 'true');
      EM.notice(msg, '');
      gcalCall({ action: 'sync' }).then(function (d) {
        var t = '書き出し ' + ((d.pushed || 0) + (d.updated || 0)) + '件 ／ 取り込み ' + (d.busy_days || 0) + '日';
        if (d.removed_from_eizo) t += ' ／ Google で消された予定 ' + d.removed_from_eizo + '件を削除';
        EM.toast(t);
        return Promise.all([loadGcal(), d.removed_from_eizo ? load() : null]);
      }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); })
        .then(function () { b.removeAttribute('aria-busy'); });
    });

    // 自動保存の状態を出す（例：保存しました（2026.10.20 13:05））
    function autosaveState(node, state, err) {
      node.classList.toggle('is-busy', state === 'busy');
      node.textContent = state === 'busy' ? '保存しています…'
        : state === 'error' ? '保存できませんでした：' + err
        : '保存しました（' + EM.datetime(new Date().toISOString()) + '）';
    }

    var gcalSaveTimer = null;
    function saveGcal() {
      var st = EM.$('#gcalSaved');
      var checked = EM.$$('#gcalBusyList input:checked');
      var busyIds = checked.map(function (cb) { return cb.value; });
      if (EM.$('#gcalPull').checked && gcalCals && gcalCals.length && !busyIds.length) {
        autosaveState(st, 'error', '「埋まっている日」に含めるカレンダーを1つ以上選んでください。');
        return;
      }
      autosaveState(st, 'busy');
      sb.rpc('set_calendar_sync', {
        p_push: EM.$('#gcalPush').checked,
        p_pull: EM.$('#gcalPull').checked
      }).then(function (r) {
        if (r.error) throw r.error;
        if (!gcalCals || !gcalCals.length) return null;
        var w = String(EM.$('#gcalWriteCal').value || 'main|primary');
        var cut = w.indexOf('|');
        var wAcct = w.slice(0, cut), wCal = w.slice(cut + 1);
        // アカウントごとに「埋まっている日」に使うカレンダーをまとめる（何も選ばなかったアカウントも空で送る）
        var busy = (gcalAccts || []).map(function (a) {
          var k = acctKey(a.id);
          return {
            account_id: a.id,
            ids: checked.filter(function (cb) { return cb.getAttribute('data-acct') === k; }).map(function (cb) { return cb.value; })
          };
        });
        return gcalCall({
          action: 'set_calendars',
          write: { account_id: wAcct === 'main' ? null : wAcct, calendar_id: wCal },
          busy: busy
        }).then(function () { gcalAccts = null; });
      }).then(function () {
        autosaveState(st, 'ok');
        return loadGcal();
      }).catch(function (e) { autosaveState(st, 'error', EM.errorText(e)); });
    }

    EM.$('#gcalDisconnectBtn').addEventListener('click', function () {
      var many = gcal && gcal.accounts && gcal.accounts.length;
      if (!confirm('Google カレンダーとの連携を解除しますか？' + (many ? '\nつないでいる全部の Google アカウントの連携が外れます（1つだけ外すときは、アカウントの一覧の「外す」を使ってください）。' : '') + '\nGoogle 側に書き出した予定はそのまま残ります。')) return;
      gcalCall({ action: 'disconnect' }).then(function () {
        gcalCals = null; gcalAccts = null;
        EM.toast('連携を解除しました');
        return loadGcal();
      }).catch(function (e) { EM.notice(msg, EM.errorText(e), 'error'); });
    });

    function saveShare() {
      var st = EM.$('#shareSaved');
      if (!creator) { autosaveState(st, 'error', 'クリエイタープロフィールを作成すると公開できます。'); return; }
      autosaveState(st, 'busy');
      sb.from('creators').update({ share_availability: EM.$('#shareAvailability').checked })
        .eq('id', creator.id)
        .then(function (r) { if (r.error) throw r.error; autosaveState(st, 'ok'); })
        .catch(function (err) { autosaveState(st, 'error', EM.errorText(err)); });
    }
  });
})(window.EM);

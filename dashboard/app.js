// Token Launch Radar — the page. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders: the full 758-row ledger with its arithmetic, the value model with its two held-out scores
// and its dropped terms, a sortable and filterable board, a per-protocol detail view with the farm
// plan and its net-per-hour arithmetic. No network: every byte shown is in data.js.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) { document.getElementById('board').innerHTML = '<tr><td>data.js did not load</td></tr>'; return; }

  var view = 'board';
  var sortKey = 'rank';
  var sortDir = 1;
  var q = '';
  var cat = 'all';
  var selected = null;

  // ---------------------------------------------------------------- formatting
  function usd(n, d) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e12) return s + '$' + (a / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return s + '$' + (a / 1e3).toFixed(1) + 'K';
    return s + '$' + a.toFixed(d === undefined ? 0 : d);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function age(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(d)) + 'd';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ---------------------------------------------------------------- the model in one function
  // The page recomputes each row's implied value from the snapshot figures the row carries, using the
  // coefficients printed on the page, and checks it against the number board.json holds. If the code
  // and the board disagreed, the mismatches are counted and shown in the footer.
  function featuresOf(row) {
    var tvl = Math.max(1, row.tvl_usd);
    var ch = Math.max(-100, Math.min(100, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d)) / 10;
    var ag = row.age_days === null || row.age_days === undefined ? 0 : row.age_days;
    return {
      log_tvl: Math.log10(tvl / 1e6),
      momentum: ch,
      maturity: Math.log1p(Math.max(0, ag) / 365),
      chains: row.chains.length,
    };
  }
  function impliedOf(row) {
    var f = D.model.formula, x = featuresOf(row);
    var z = D.model.intercept;
    for (var i = 0; i < f.terms.length; i++) z += f.terms[i].coef * x[f.terms[i].key];
    var mult = Math.pow(10, z);
    mult = Math.min(f.multiple_ceil, Math.max(f.multiple_floor, mult));
    return Math.max(1, Math.round(row.tvl_usd * mult));
  }

  // ---------------------------------------------------------------- header / ledger / model
  function renderHead() {
    document.getElementById('meta').innerHTML =
      '<dt>snapshot</dt><dd>' + esc(D.as_of) + '</dd>' +
      '<dt>source</dt><dd>' + esc(D.source) + '</dd>' +
      '<dt>floor</dt><dd>' + usd(D.floor_usd) + '</dd>' +
      '<dt>protocols</dt><dd>' + D.ledger.total + '</dd>';
  }

  function renderLedger() {
    var L = D.ledger, out = '';
    var ranked = 0, excluded = 0, buckets = [];
    Object.keys(L.excluded_by_bucket).forEach(function (k) {
      var n = L.excluded_by_bucket[k];
      if (k === 'ranked' || k.indexOf('ranked_') === 0) { ranked += n; buckets.push([k, n, 'rank']); }
      else { excluded += n; buckets.push([k, n, 'excl']); }
    });
    buckets.forEach(function (b) {
      out += '<span class="chip ' + b[2] + '">' + esc(b[0]) + ' <b>' + b[1] + '</b></span>';
    });
    out += '<span class="chip tot">ranked <b>' + ranked + '</b></span>';
    out += '<span class="chip tot">excluded <b>' + excluded + '</b></span>';
    out += '<span class="chip tot">ledger rows <b>' + L.total + '</b></span>';
    document.getElementById('ledgerstrip').innerHTML = out;
    document.getElementById('arith').textContent =
      'ranked ' + ranked + ' + excluded ' + excluded + ' = ' + (ranked + excluded) +
      ', and the snapshot holds ' + L.total + ' protocols. Identity holds: ' + (L.identity_holds ? 'yes' : 'NO') +
      ' · watchlist ranked ' + L.watchlist_ranked + ' of ' + L.watchlist_total +
      ' · board rows ' + D.board_rows;
  }

  function renderModel() {
    var m = D.model, rows = '';
    var byKey = {};
    m.formula.terms.forEach(function (t) { byKey[t.key] = t; });
    m.formula.terms.forEach(function (t) {
      var kept = m.kept_terms.indexOf(t.key) >= 0;
      rows += '<tr class="' + (kept ? 'kept' : 'dropped') + '">' +
        '<td>' + esc(t.key) + ' <span class="dim">' + esc(t.label) + '</span></td>' +
        '<td class="coef">' + t.coef.toFixed(4) + '</td>' +
        '<td class="dim">' + esc(t.transform) + '</td></tr>';
    });
    document.getElementById('terms').innerHTML = rows;
    document.getElementById('formula').textContent = 'intercept ' + m.intercept.toFixed(4) + ' · ' + m.formula.value_note;

    document.getElementById('scores').innerHTML =
      '<div class="score a"><div class="lab">Design A · held-out</div><div class="val">' + m.design_a.score.toFixed(4) +
      '</div><div class="det">' + esc(m.design_a.detail) + ' · n=' + m.design_a.n + '</div></div>' +
      '<div class="score"><div class="lab">Design B · held-out</div><div class="val">' + m.design_b.score.toFixed(4) +
      '</div><div class="det">' + esc(m.design_b.detail) + ' · n=' + m.design_b.n + '</div></div>';

    var b = m.bootstrap;
    document.getElementById('bootline').textContent =
      'bootstrap 90% interval on the held-out correlation (Design A, ' + b.resamples + ' resamples): [' +
      b.lo.toFixed(4) + ', ' + b.hi.toFixed(4) + '] at point ' + b.point.toFixed(4) +
      ' — the spread of the held-out number, not the in-sample one.';

    document.getElementById('insample').textContent =
      'in-sample correlation ' + m.in_sample.toFixed(4) + ' on n=' + m.n_train + ' — ' + m.in_sample_note + '.';

    var dd = '';
    m.dropped.forEach(function (t) {
      dd += '<div class="drop"><b>' + esc(t.term) + '</b> dropped — Design A ' + t.design_a_oof.toFixed(4) +
        ', Design B ' + t.design_b_oof.toFixed(4) + ' · ' + esc(t.note) + '</div>';
    });
    document.getElementById('drops').innerHTML = dd;

    var ul = '';
    D.cannot_know.forEach(function (t) { ul += '<li>' + esc(t) + '</li>'; });
    document.getElementById('cannotknow').innerHTML = ul;
  }

  function renderFoot(mismatch, shown) {
    document.getElementById('foot').innerHTML =
      '<p><code>token-radar</code> · ' + esc(D.schema) + ' · model ' + esc(D.model.version) +
      ' · board rows ' + D.board_rows + ' · ledger rows ' + D.ledger.total + '</p>' +
      '<p>The page recomputed every visible row\'s implied value from its raw snapshot figures and the coefficients above; ' +
      'rows where the recomputation disagreed with board.json: <code>' + mismatch + '</code>. ' +
      'Showing ' + shown + ' rows in this view.</p>' +
      '<p>' + esc(D.order_note) + '</p>' +
      '<p>Nothing on this page was fetched at run time: every byte is read from the sealed snapshot at ' + esc(D.as_of) + '.</p>';
  }

  // ---------------------------------------------------------------- rows and views
  function rowToLedger(r) {
    if (r.disposition === 'ranked') return r;
    return r;
  }
  function allRows() { return D.rows.concat(D.ledger_rows.filter(function (r) { return r.disposition !== 'ranked'; })); }

  function viewRows() {
    var rows;
    if (view === 'excluded') rows = D.ledger_rows.filter(function (r) { return r.disposition === 'excluded'; });
    else if (view === 'all') rows = D.rows.concat(D.ledger_rows.filter(function (r) { return r.disposition === 'excluded'; }));
    else if (view === 'watch') rows = D.rows.filter(function (r) { return r.watchlist; });
    else rows = D.rows.slice();
    if (cat !== 'all') rows = rows.filter(function (r) { return (r.category || '') === cat; });
    if (q) {
      var s = q.toLowerCase();
      rows = rows.filter(function (r) {
        return (r.name || '').toLowerCase().indexOf(s) >= 0 ||
          (r.slug || '').toLowerCase().indexOf(s) >= 0 ||
          (r.category || '').toLowerCase().indexOf(s) >= 0 ||
          (r.chains || []).join(' ').toLowerCase().indexOf(s) >= 0;
      });
    }
    var key = view === 'hourly' ? 'hourly_rank' : view === 'excluded' ? 'tvl_usd' : view === 'all' ? 'tvl_usd' : 'rank';
    sortKey = sortKey || key;
    rows.sort(function (a, b) {
      var va = getSort(a, sortKey), vb = getSort(b, sortKey);
      if (va === null && vb !== null) return 1;
      if (vb === null && va !== null) return -1;
      if (va === vb) return (a.slug < b.slug ? -1 : 1);
      return va < vb ? -1 : 1;
    });
    if (sortDir < 0) rows.reverse();
    return rows;
  }
  function getSort(r, k) {
    if (k === 'name') return (r.name || '').toLowerCase();
    if (k === 'category') return (r.category || '').toLowerCase();
    if (k === 'chains') return (r.chains || []).length;
    if (k === 'net_per_hour_usd') return r.econ ? r.econ.net_per_hour_usd : null;
    if (k === 'net_per_week_usd') return r.econ ? r.econ.net_per_week_usd : null;
    if (k === 'why') return (r.reason || '').toLowerCase();
    var v = r[k];
    return v === undefined ? null : v;
  }

  var COLUMNS = [
    { k: 'rank', label: 'rank', num: true },
    { k: 'hourly_rank', label: 'net/hr', num: true },
    { k: 'name', label: 'protocol' },
    { k: 'category', label: 'category' },
    { k: 'tvl_usd', label: 'TVL', num: true },
    { k: 'change_7d', label: '7d', num: true },
    { k: 'implied_value_usd', label: 'implied value', num: true },
    { k: 'net_per_week_usd', label: 'net $/wk', num: true },
    { k: 'net_per_hour_usd', label: 'net $/hr', num: true },
  ];

  function renderBoard() {
    var rows = viewRows();
    var excluded = view === 'excluded' || view === 'all';
    var head = '<tr>';
    if (excluded) {
      head = '<tr><th data-k="tvl_usd" class="num">TVL</th><th data-k="name">protocol</th><th data-k="category">category</th><th data-k="why">why it is not ranked</th><th data-k="bucket">bucket</th></tr>';
    } else {
      COLUMNS.forEach(function (c) {
        head += '<th data-k="' + c.k + '"' + (c.num ? ' class="num"' : '') +
          (c.k === sortKey ? ' class="' + (c.num ? 'num ' : '') + 'sorted"' : '') + '>' + c.label + '</th>';
      });
      head += '</tr>';
    }
    document.getElementById('head').innerHTML = head;
    var maxVal = 0;
    rows.forEach(function (r) { if (r.implied_value_usd > maxVal) maxVal = r.implied_value_usd; });

    var body = '';
    var mismatch = 0;
    rows.forEach(function (r) {
      if (excluded) {
        body += '<tr data-slug="' + esc(r.slug) + '" class="' + (r.watchlist ? 'wl' : '') + '">' +
          '<td class="num">' + usd(r.tvl_usd) + '</td>' +
          '<td class="name"><b>' + esc(r.name) + '</b><span>' + esc(r.slug) + '</span></td>' +
          '<td class="dim">' + esc(r.category || '—') + '</td>' +
          '<td class="why">' + esc(r.reason) + '</td>' +
          '<td><span class="pill">' + esc(r.bucket) + '</span></td></tr>';
        return;
      }
      var recomputed = impliedOf(r);
      if (recomputed !== r.implied_value_usd) mismatch++;
      var ch = r.change_7d;
      var pctCell = ch === null || ch === undefined ? '<span class="dim">n/a</span>'
        : '<span class="pill ' + (ch >= 0 ? 'pos' : 'neg') + '">' + pct(ch) + '</span>';
      var delta = r.value_rank - r.hourly_rank;
      var deltaCell = delta === 0 ? '<span class="dim">0</span>'
        : '<span class="pill ' + (delta > 0 ? 'pos' : 'neg') + '">' + (delta > 0 ? '+' : '') + delta + '</span>';
      var w = Math.max(2, Math.round(48 * (r.implied_value_usd / (maxVal || 1))));
      body += '<tr data-slug="' + esc(r.slug) + '" class="' + (r.watchlist ? 'wl' : '') + '">' +
        '<td class="rk num' + (r.rank <= 3 ? ' top' : '') + '">' + r.rank + '</td>' +
        '<td class="delta num ' + (delta > 0 ? 'up' : delta < 0 ? 'down' : '') + '">' + r.hourly_rank + ' ' + deltaCell + '</td>' +
        '<td class="name"><b>' + esc(r.name) + '</b><span>' + esc(r.slug) +
        (r.watchlist ? ' <span class="pill wl">watchlist</span>' : '') + '</span></td>' +
        '<td class="dim">' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + pctCell + '</td>' +
        '<td class="num val">' + usd(r.implied_value_usd) + '<div class="bar" style="width:' + w + 'px;max-width:100%;margin-left:auto"></div></td>' +
        '<td class="num">' + usd(r.econ.net_per_week_usd) + '</td>' +
        '<td class="num hr">' + usd(r.econ.net_per_hour_usd, 2) + '</td></tr>';
    });
    document.getElementById('body').innerHTML = body;
    document.getElementById('count').textContent = rows.length + ' rows · ' + (view === 'excluded' ? 'excluded ledger' : view === 'all' ? 'full ledger' : view === 'watch' ? 'watchlist' : view === 'hourly' ? 'by net $/hour' : 'by implied value');
    var trs = document.getElementById('body').querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) trs[i].addEventListener('click', onRowClick);
    var ths = document.getElementById('head').querySelectorAll('th');
    for (var j = 0; j < ths.length; j++) ths[j].addEventListener('click', onHeadClick);
    renderFoot(mismatch, rows.length);
    return mismatch;
  }

  function onHeadClick(e) {
    var k = e.currentTarget.getAttribute('data-k');
    if (!k) return;
    if (k === sortKey) sortDir = -sortDir; else { sortKey = k; sortDir = 1; }
    renderBoard();
  }
  function onRowClick(e) {
    var tr = e.currentTarget;
    var slug = tr.getAttribute('data-slug');
    var row = null;
    D.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) D.ledger_rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (row) openDrawer(row);
  }

  // ---------------------------------------------------------------- detail drawer
  function openDrawer(r) {
    selected = r;
    var d = document.getElementById('drawer');
    var ranked = r.disposition === 'ranked' || r.rank !== undefined;
    var head = '<div class="dhead"><div><h3>' + esc(r.name) + '</h3>' +
      '<div class="slug">' + esc(r.slug) + ' · ' + esc(r.category || 'no category') + ' · ' + esc((r.chains || []).join(', ')) + '</div></div>' +
      '<button class="x" id="closex" title="close">×</button></div>';
    var body = head;
    if (ranked) {
      var recomputed = impliedOf(r);
      body += '<div class="dstats">' +
        '<div class="dstat"><div class="k2">rank / net-per-hour</div><div class="v2">' + r.rank + ' / ' + r.hourly_rank + '</div></div>' +
        '<div class="dstat"><div class="k2">implied value</div><div class="v2">' + usd(r.implied_value_usd) + '</div></div>' +
        '<div class="dstat"><div class="k2">recomputed here</div><div class="v2">' + usd(recomputed) + (recomputed === r.implied_value_usd ? ' ✓' : ' ✗') + '</div></div>' +
        '<div class="dstat"><div class="k2">TVL</div><div class="v2">' + usd(r.tvl_usd) + '</div></div>' +
        '<div class="dstat"><div class="k2">7d change</div><div class="v2">' + pct(r.change_7d) + '</div></div>' +
        '<div class="dstat"><div class="k2">age, no token</div><div class="v2">' + age(r.age_days) + '</div></div>' +
        '<div class="dstat"><div class="k2">chains</div><div class="v2">' + (r.chains || []).length + '</div></div>' +
        '<div class="dstat"><div class="k2">share of TVL implied</div><div class="v2">' + r.share_of_tvl + '×</div></div>' +
        '<div class="dstat"><div class="k2">watchlist</div><div class="v2">' + (r.watchlist ? 'yes' : 'no') + '</div></div>' +
        '</div>';
      body += '<div class="dsec"><h4>Farm plan — steps and what they cost</h4><ol>' +
        r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
        '<p class="fn">tools named: ' + esc(r.tools.join(' · ')) + '</p></div>';
      var e = r.econ;
      body += '<div class="dsec"><h4>The plan\'s arithmetic, per week</h4><table class="econ">' +
        '<tr><td>gross reward</td><td>' + usd(e.gross_reward_per_week_usd, 2) + '</td></tr>' +
        '<tr><td>cost (gas + bridge, steps × chains)</td><td>−' + usd(e.cost_per_week_usd, 2) + '</td></tr>' +
        '<tr class="net"><td>net per week</td><td>' + usd(e.net_per_week_usd, 2) + '</td></tr>' +
        '<tr><td>attention</td><td>' + e.minutes_per_week + ' min/week</td></tr>' +
        '<tr class="net"><td>net USD per hour</td><td>' + (e.net_per_hour_usd >= 0 ? '' : '−') + '$' + Math.abs(e.net_per_hour_usd).toFixed(2) + '/hr</td></tr>' +
        '</table><p class="fn dim">gross = 1.5% of TVL a year ÷ 52; cost = $2.10 a step a week + $0.90 per extra chain; ' +
        'attention = 12 min a step a week + 6 min per extra chain — the same arithmetic on every row, so the ordering never rests on a hand-picked number.</p></div>';
    } else {
      body += '<div class="dstats">' +
        '<div class="dstat"><div class="k2">disposition</div><div class="v2">excluded</div></div>' +
        '<div class="dstat"><div class="k2">bucket</div><div class="v2">' + esc(r.bucket) + '</div></div>' +
        '<div class="dstat"><div class="k2">TVL</div><div class="v2">' + usd(r.tvl_usd) + '</div></div>' +
        '</div>';
      body += '<div class="dsec"><h4>Why this row is not ranked</h4><p class="fn">' + esc(r.reason) + '</p>' +
        '<p class="fn dim">It still has a ledger row: every one of the snapshot\'s protocols is accounted for, ranked or excluded with a reason.</p></div>';
    }
    d.innerHTML = body;
    d.hidden = false;
    document.getElementById('closex').addEventListener('click', function () { d.hidden = true; selected = null; });
  }

  // ---------------------------------------------------------------- controls
  function wire() {
    document.getElementById('q').addEventListener('input', function (e) { q = e.target.value.trim(); sortKey = sortKey; renderBoard(); });
    document.getElementById('view').addEventListener('change', function (e) {
      view = e.target.value;
      sortKey = view === 'excluded' || view === 'all' ? 'tvl_usd' : 'rank';
      sortDir = view === 'excluded' || view === 'all' ? -1 : 1;
      renderBoard();
    });
    var cats = {};
    D.rows.concat(D.ledger_rows).forEach(function (r) { if (r.category) cats[r.category] = 1; });
    var opts = '<option value="all">all categories</option>';
    Object.keys(cats).sort().forEach(function (c) { opts += '<option value="' + esc(c) + '">' + esc(c) + '</option>'; });
    document.getElementById('cat').innerHTML = opts;
    document.getElementById('cat').addEventListener('change', function (e) { cat = e.target.value; renderBoard(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { document.getElementById('drawer').hidden = true; } });
  }

  renderHead();
  renderLedger();
  renderModel();
  wire();
  renderBoard();
})();

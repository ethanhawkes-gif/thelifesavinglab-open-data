/**
 * Data & Tracking controller, shared by the public page and the internal data desk.
 * Loads static JSON from ledger_refresh.py (./assets/data/dynamic_counters.json and
 * ./assets/data/freshness_report.json). When served with `uv run ledger_refresh.py --serve`,
 * the primary button runs a live refresh directly from the browser.
 */

// The internal desk (data-desk.html) shows refresh controls, the grant tracker and the
// review queue. The public page (data-tracking.html) leaves those elements out.
const DESK = document.body.dataset.view === 'desk';

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

const state = {
  liveRunner: false,
  counters: null,
  report: null,
  trackFilter: 'all',
  scopeFilter: 'all',
  diffFilter: 'all',
  diffSearch: '',
};

const TRACK_META = {
  live_ytd: {
    title: 'Track 01 · Live 2026 Tracking',
    sub: 'Updated monthly as new reports come in. Counts stay provisional until the year closes.',
  },
  latest_annual: {
    title: 'Track 02 · Latest Annual Reports (2023–2026)',
    sub: 'The newest official yearly counts from maritime and national agencies.',
  },
  global_baselines: {
    title: 'Track 03 · Global Baselines',
    sub: 'Global models always run 3 to 5 years behind. Shown clearly alongside live sea trackers.',
  },
};

const SCOPE_LABELS = {
  'at-sea': 'At Sea · Commercial',
  'maritime-and-migration': 'Sea Routes',
  'recreational-boating': 'U.S. Boating',
  'coastal-and-inland': 'Coastal & Inland',
  'commercial-fishing': 'Commercial Fishing',
  'all-drowning-excl-maritime': 'All Drowning (No Sea Wrecks)',
};

const FRESHNESS_BADGE = {
  live_current: { cls: 'badge live', text: 'Live 2026' },
  current_annual: { cls: 'badge live', text: 'Current' },
  pending_verification: { cls: 'badge', text: DESK ? 'Needs PDF Check' : 'Awaiting Human Check' },
  structural_lag: { cls: 'badge preview', text: '3–5 Yr Lag' },
  stale_update_available: { cls: 'badge', text: 'Update Ready' },
};

const INGESTION_LABELS = {
  automated_live_api: 'Live Feed',
  local_scraper_rollup: 'Local Scraper',
  annual_verified_manual: 'Annual Report',
  ledger_baseline: 'Baseline',
};

const DIFF_STATUS_BADGE = {
  verified_live_api: { cls: 'badge live', text: DESK ? 'Ready (Live Feed)' : 'Checked by Feed' },
  pending_pdf_signoff: { cls: 'badge', text: DESK ? 'Check PDF' : 'Awaiting Human Check' },
  pending_gbd_ui_extract: { cls: 'badge', text: DESK ? 'Pull GBD Table' : 'Awaiting Human Check' },
  verified_no_newer_release: { cls: 'badge preview', text: 'Confirmed Latest' },
};

function esc(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtUtc(iso) {
  if (!iso) return '—';
  return iso.replace('T', ' ').replace('Z', ' UTC');
}

function showToast(msg, isError = false) {
  const el = document.getElementById('dash-toast');
  if (!el) return;
  el.hidden = false;
  el.textContent = msg;
  el.style.borderColor = isError ? 'var(--signal-orange-bright)' : 'var(--rule-strong)';
}

async function fetchJsonNoCache(url) {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
  return res.json();
}

async function detectLiveRunner() {
  if (!DESK) {
    setText('runner-pill-text', 'Saved Snapshot');
    return;
  }
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      state.liveRunner = Boolean(data && data.live_runner);
    }
  } catch {
    state.liveRunner = false;
  }

  const pill = document.getElementById('runner-pill');
  const pillText = document.getElementById('runner-pill-text');
  const btn = document.getElementById('refresh-btn');
  const hint = document.getElementById('runner-hint');

  if (state.liveRunner) {
    pill?.classList.add('is-live');
    if (pillText) pillText.textContent = 'Live Refresh Ready';
    if (btn) btn.textContent = 'Update Live Data';
    if (hint) hint.textContent = 'Click the button to pull the latest public data and update this page.';
  } else {
    pill?.classList.remove('is-live');
    if (pillText) pillText.textContent = 'Saved Snapshot';
    if (btn) btn.textContent = 'Reload Saved Data';
    if (hint) hint.textContent = 'Run `uv run ledger_refresh.py --serve` on your machine to pull fresh numbers from this button.';
  }
}

async function loadDataFromDisk() {
  const [counters, report] = await Promise.all([
    fetchJsonNoCache('./assets/data/dynamic_counters.json'),
    fetchJsonNoCache('./assets/data/freshness_report.json'),
  ]);
  state.counters = counters;
  state.report = report;
  renderAll();
}

async function triggerRefresh() {
  const btn = document.getElementById('refresh-btn');
  if (btn) btn.disabled = true;

  try {
    if (state.liveRunner) {
      if (btn) btn.textContent = 'Updating…';
      showToast('Pulling the latest data from IOM, Eurostat, WHO/IHME, and our published ledger…');
      const res = await fetch('/api/refresh', { method: 'POST' });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || `Refresh failed (${res.status})`);
      }
      state.counters = payload.dynamic_counters;
      state.report = payload.freshness_report;
      renderAll();
      showToast(
        `Updated at ${fmtUtc(state.counters.generated_at)}. Found ${state.report.audit.detected_live_updates.length} newer live numbers with ${state.report.errors.length} errors.`
      );
    } else {
      if (btn) btn.textContent = 'Reloading…';
      await loadDataFromDisk();
      showToast(`Reloaded saved data from ${fmtUtc(state.counters.generated_at)}.`);
    }
  } catch (err) {
    showToast(`Could not refresh: ${err.message}`, true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = state.liveRunner ? 'Update Live Data' : 'Reload Saved Data';
    }
  }
}

function renderSummaryAndFeeds() {
  const { counters, report } = state;
  if (!counters || !report) return;
  const audit = report.audit;
  const feeds = report.feeds || {};

  const lastRunEl = document.getElementById('last-run-time');
  const baselineEl = document.getElementById('ledger-baseline-meta');
  if (lastRunEl) lastRunEl.textContent = fmtUtc(counters.generated_at);
  if (baselineEl) {
    baselineEl.textContent = `${DESK ? 'Starting' : 'Published'} ledger: ${audit.total_rows} records (checked ${audit.ledger_last_checked})`;
  }

  // Summary strip
  setText('kpi-ledger-rows', String(audit.total_rows));
  setText('kpi-ledger-sub', `Starting records we check (${audit.year_distribution['2021'] || 0} are from 2021)`);

  setText('kpi-live-updates', String(audit.detected_live_updates.length));
  setText('kpi-live-sub', 'Newer numbers found automatically in IOM, Eurostat, and IHME feeds');

  setText('kpi-total-diffs', String((audit.foundational_diffs || []).length));
  setText('kpi-diffs-sub', 'Side-by-side changes between our starting records and newer data');

  setText('kpi-verify-queue', String((audit.verify_or_grade_c_rows || []).length));
  setText('kpi-verify-sub', `Records waiting on human review · ${report.errors.length} feed errors`);

  // Source status strip
  const feedStrip = document.getElementById('dash-feed-strip');
  if (feedStrip) {
    const iom = feeds.iom_missing_migrants || {};
    const eu = feeds.eurostat_eu27 || {};
    const owid = feeds.owid_global_watchers || {};
    const uscg = feeds.uscg_northeast_rescues || {};

    const cells = [
      {
        name: 'IOM Sea Routes (HDX)',
        tag: iom.status === 'ok' ? 'OK' : 'ERR',
        cls: iom.status === 'ok' ? 'ok' : 'err',
        detail: iom.status === 'ok' ? `Through ${iom.max_reported_date}` : (iom.error || 'Unavailable'),
      },
      {
        name: 'EU Drowning (Eurostat)',
        tag: eu.status === 'ok' ? 'OK' : 'ERR',
        cls: eu.status === 'ok' ? 'ok' : 'err',
        detail: eu.status === 'ok' ? `${eu.latest_year}: ${Number(eu.latest_value).toLocaleString()}` : (eu.error || 'Unavailable'),
      },
      {
        name: 'WHO & IHME Watch',
        tag: owid.status === 'ok' ? 'OK' : 'ERR',
        cls: owid.status === 'ok' ? 'ok' : 'err',
        detail:
          owid.status === 'ok'
            ? `WHO ${owid.who_ghe?.timespan || '—'} · IHME ${owid.ihme_gbd?.timespan || '—'}`
            : (owid.error || 'Unavailable'),
      },
      DESK && {
        name: 'Local USCG Rescues',
        tag: uscg.status === 'ok' ? 'OK' : 'OPTIONAL',
        cls: uscg.status === 'ok' ? 'ok' : 'warn',
        detail:
          uscg.status === 'ok'
            ? `${uscg.incidents} rescues (${uscg.date_range})`
            : 'Run uscg_scraper.py to add',
      },
    ];

    feedStrip.innerHTML = cells
      .filter(Boolean)
      .map(
        (c) => `
        <div class="dash-feed-cell">
          <span class="dash-feed-name">${esc(c.name)}</span>
          <span class="dash-feed-state">
            <span class="dash-status-tag ${c.cls}">${esc(c.tag)}</span>
            <span>${esc(c.detail)}</span>
          </span>
        </div>`
      )
      .join('');
  }
}

function matchesScopeFilter(scope) {
  if (state.scopeFilter === 'all') return true;
  if (state.scopeFilter === 'at-sea') {
    return ['at-sea', 'maritime-and-migration', 'commercial-fishing'].includes(scope);
  }
  if (state.scopeFilter === 'coastal') {
    return ['coastal-and-inland', 'recreational-boating'].includes(scope);
  }
  if (state.scopeFilter === 'general') {
    return scope === 'all-drowning-excl-maritime';
  }
  return true;
}

function renderBreakdownBars(item) {
  const b = item.breakdown;
  if (!b) return '';

  if (b.top_maritime_routes_ytd) {
    const entries = Object.entries(b.top_maritime_routes_ytd);
    if (!entries.length) return '';
    const maxVal = Math.max(...entries.map(([, v]) => Number(v) || 0), 1);
    return `
      <div class="counter-bars">
        <span class="counter-bars-title">Deadliest Sea Routes (${esc(item.reference_period.slice(0, 4))} YTD)</span>
        ${entries
          .map(([route, val]) => {
            const pct = Math.max(3, Math.round((Number(val) / maxVal) * 100));
            return `
              <div class="mini-bar-row">
                <span class="mini-bar-label" title="${esc(route)}">${esc(route)}</span>
                <span class="mini-bar-val">${Number(val).toLocaleString()}</span>
                <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${pct}%"></div></div>
              </div>`;
          })
          .join('')}
      </div>`;
  }

  const yearKeys = Object.keys(b).filter((k) => /^\d{4}$/.test(k)).sort();
  if (yearKeys.length >= 2) {
    const entries = yearKeys.map((yr) => [yr, Number(b[yr]) || 0]);
    const maxVal = Math.max(...entries.map(([, v]) => v), 1);
    return `
      <div class="counter-bars">
        <span class="counter-bars-title">EU-27 Yearly Trend (Eurostat)</span>
        ${entries
          .map(([yr, val]) => {
            const pct = Math.max(8, Math.round((val / maxVal) * 100));
            return `
              <div class="mini-bar-row">
                <span class="mini-bar-label">${esc(yr)}</span>
                <span class="mini-bar-val">${val.toLocaleString()}</span>
                <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${pct}%"></div></div>
              </div>`;
          })
          .join('')}
      </div>`;
  }

  return '';
}

function renderDynamicCounters() {
  const mount = document.getElementById('dynamic-counters-mount');
  if (!mount || !state.counters) return;

  const trackKeys =
    state.trackFilter === 'all'
      ? ['live_ytd', 'latest_annual', 'global_baselines']
      : [state.trackFilter];

  const htmlParts = [];
  for (const tk of trackKeys) {
    const items = (state.counters.tracks[tk] || []).filter((it) => matchesScopeFilter(it.maritime_scope));
    if (!items.length) continue;

    const meta = TRACK_META[tk];
    const gridCls = items.length <= 2 ? 'counter-grid is-single' : 'counter-grid';

    htmlParts.push(`
      <div class="dash-track-section">
        <div class="dash-track-head">
          <h3>${esc(meta.title)}</h3>
          <span class="dash-track-sub">${esc(meta.sub)}</span>
        </div>
        <div class="${gridCls}">
          ${items
            .map((it) => {
              const fb = FRESHNESS_BADGE[it.freshness_status] || { cls: 'badge proposed', text: it.freshness_status };
              const ing = INGESTION_LABELS[it.ingestion_mode] || it.ingestion_mode;
              const scopeText = SCOPE_LABELS[it.maritime_scope] || it.maritime_scope;
              return `
                <article class="counter-card" data-track="${esc(tk)}">
                  <div style="display:flex;flex-direction:column;gap:10px;">
                    <div class="counter-head">
                      <span class="counter-scope">${esc(scopeText)}</span>
                      <div class="badge-row" style="margin:0;gap:5px;">
                        <span class="${fb.cls}">${esc(fb.text)}</span>
                        <span class="badge proposed">${esc(ing)} · Grade ${esc(it.grade)}</span>
                      </div>
                    </div>
                    <div class="counter-value-row">
                      <span class="counter-num">${esc(it.display_value)}</span>
                      <span class="counter-unit">${esc(it.unit)}</span>
                    </div>
                    <p class="counter-title">${esc(it.label)}</p>
                    <div class="counter-period">Date range: ${esc(it.reference_period)}${it.provisional ? ' · Provisional' : ''}</div>
                    <p class="counter-note">${esc(it.note)}</p>
                    ${renderBreakdownBars(it)}
                  </div>
                  <div style="display:flex;flex-direction:column;gap:10px;">
                    <div class="counter-caveat"><strong>Do not add:</strong> ${esc(it.do_not_add_to)}</div>
                    <div class="counter-foot">
                      <a href="${esc(it.source_url)}" target="_blank" rel="noopener noreferrer">${esc(it.source_name)} ↗</a>
                      <span>Checked ${esc(it.last_verified)}${it.next_expected_release ? ` · Next ${esc(it.next_expected_release)}` : ''}</span>
                    </div>
                  </div>
                </article>`;
            })
            .join('')}
        </div>
      </div>`);
  }

  mount.innerHTML =
    htmlParts.join('') ||
    '<div class="note-box">No numbers match these filters. Try selecting All or All Waters.</div>';
}

function renderFoundationalDiffs() {
  const tbody = document.getElementById('diff-table-body');
  const countEl = document.getElementById('diff-match-count');
  if (!tbody || !state.report) return;

  const allDiffs = state.report.audit.foundational_diffs || [];
  const q = state.diffSearch.trim().toLowerCase();

  const filtered = allDiffs.filter((d) => {
    if (state.diffFilter !== 'all') {
      if (state.diffFilter === 'automated' && !['automated_live_upgrade', 'automated_release_detected'].includes(d.change_type)) {
        return false;
      }
      if (state.diffFilter === 'annual' && d.change_type !== 'annual_release_ready') return false;
      if (state.diffFilter === 'new_at_sea' && d.change_type !== 'new_maritime_series') return false;
      if (state.diffFilter === 'lag' && d.change_type !== 'structural_lag_confirmed') return false;
    }
    if (q) {
      const hay = [
        d.metric,
        d.maritime_scope,
        d.foundational?.ledger_id,
        d.foundational?.figure,
        d.foundational?.year,
        d.current?.figure,
        d.current?.year,
        d.current?.source,
        d.why_it_matters,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (countEl) {
    countEl.textContent = `Showing ${filtered.length} of ${allDiffs.length} tracked changes`;
  }

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="5">No changes match your filter.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((d) => {
      const f = d.foundational || {};
      const c = d.current || {};
      const st = DIFF_STATUS_BADGE[c.verification_status] || { cls: 'badge proposed', text: c.verification_status || 'Review' };
      const scopeLabel = SCOPE_LABELS[d.maritime_scope] || d.maritime_scope;

      let pctBadge = '<span class="diff-delta-pct">Different scope — do not compare %</span>';
      if (d.delta_value !== null && d.delta_value !== undefined && d.delta_pct !== null && d.delta_pct !== undefined) {
        const sign = d.delta_value > 0 ? '+' : '';
        const cls = d.delta_value > 0 ? 'up' : d.delta_value < 0 ? 'down' : '';
        pctBadge = `<span class="diff-delta-pct ${cls}">${sign}${Number(d.delta_value).toLocaleString()} (${sign}${d.delta_pct}%)</span>`;
      }

      return `
        <tr>
          <td>
            <div class="diff-metric">${esc(d.metric)}</div>
            <span class="badge proposed">${esc(scopeLabel)}</span>
            <p class="diff-sub">${esc(d.why_it_matters)}</p>
          </td>
          <td>
            <span class="diff-id">${esc(f.ledger_id || 'new-record')} · ${esc(f.year ?? '—')} · Grade ${esc(f.grade ?? '—')}</span>
            <div class="diff-fig is-old">${esc(f.figure)}</div>
            <div class="diff-sub">${esc(f.source)}</div>
          </td>
          <td>
            <span class="diff-id">${esc(c.year ?? '—')} · Grade ${esc(c.grade ?? '—')} · ${esc(INGESTION_LABELS[c.ingestion_mode] || c.ingestion_mode)}</span>
            <div class="diff-fig"><strong>${esc(c.figure)}</strong></div>
            <div class="diff-sub"><a href="${esc(c.source_url)}" target="_blank" rel="noopener noreferrer">${esc(c.source)} ↗</a></div>
          </td>
          <td>
            <div class="diff-delta-main">${esc(d.delta_years)}</div>
            ${pctBadge}
            <div class="diff-sub">${esc(d.comparable_delta_note)}</div>
          </td>
          <td>
            <span class="${st.cls}">${esc(st.text)}</span>
          </td>
        </tr>`;
    })
    .join('');
}

function renderAgeDistributionAndCalendar() {
  const ageMount = document.getElementById('age-chart-mount');
  const gradeMount = document.getElementById('grade-summary-mount');
  const calNow = document.getElementById('cal-due-now');
  const calNext = document.getElementById('cal-due-next');
  const verifyMount = document.getElementById('verify-queue-mount');

  if (!state.report) return;
  const audit = state.report.audit;
  const dist = audit.year_distribution || {};

  const buckets = [
    { key: '≤ 2019', count: 0, cls: '' },
    { key: '2021', count: 0, cls: 'is-2021' },
    { key: '2022', count: 0, cls: '' },
    { key: '2023', count: 0, cls: '' },
    { key: '2024', count: 0, cls: '' },
    { key: '2025', count: 0, cls: 'is-fresh' },
    { key: '2026+', count: 0, cls: 'is-fresh' },
    { key: 'No year', count: 0, cls: '' },
  ];

  for (const [yrStr, n] of Object.entries(dist)) {
    const count = Number(n) || 0;
    if (yrStr === 'None' || !/^\d{4}$/.test(yrStr)) {
      buckets[7].count += count;
    } else {
      const y = Number(yrStr);
      if (y <= 2019) buckets[0].count += count;
      else if (y === 2021) buckets[1].count += count;
      else if (y === 2022) buckets[2].count += count;
      else if (y === 2023) buckets[3].count += count;
      else if (y === 2024) buckets[4].count += count;
      else if (y === 2025) buckets[5].count += count;
      else buckets[6].count += count;
    }
  }

  const maxB = Math.max(...buckets.map((b) => b.count), 1);
  if (ageMount) {
    ageMount.innerHTML = buckets
      .map((b) => {
        const pct = Math.max(2, Math.round((b.count / maxB) * 100));
        return `
          <div class="age-row">
            <span class="age-label">${esc(b.key)}</span>
            <div class="age-bar-wrap"><div class="age-bar-fill ${b.cls}" style="width:${pct}%"></div></div>
            <span class="age-count">${b.count} records</span>
          </div>`;
      })
      .join('');
  }

  if (gradeMount) {
    const g = audit.grade_distribution || {};
    gradeMount.innerHTML = ['A', 'B', 'C', 'D']
      .map((k) => `<span class="badge proposed">Grade ${k}: ${g[k] || 0}</span>`)
      .join('');
  }

  const renderCal = (items) =>
    (items || [])
      .map(
        (c) => `
        <li>
          <a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.name)} ↗</a>
          <div class="calendar-meta">
            <span>${esc(c.cadence)}</span>
            <span>·</span>
            <span>${esc(c.mode === 'automated' ? 'Auto-checked' : 'Manual check')}</span>
          </div>
        </li>`
      )
      .join('') || '<li>Nothing due right now.</li>';

  if (calNow) calNow.innerHTML = renderCal(audit.calendar_due_this_month);
  if (calNext) calNext.innerHTML = renderCal(audit.calendar_due_next_month);

  setText('verify-queue-count', String((audit.verify_or_grade_c_rows || []).length));
  if (verifyMount) {
    const vRows = audit.verify_or_grade_c_rows || [];
    verifyMount.innerHTML = vRows
      .map(
        (r) => `
        <tr>
          <td><code>${esc(r.id)}</code></td>
          <td>${esc(r.year ?? '—')}</td>
          <td><span class="badge">${esc(r.grade)}</span></td>
          <td>${esc(r.figure)}</td>
          <td class="small muted">${esc(r.tags || '—')}</td>
        </tr>`
      )
      .join('');
  }
}

const GRANT_STATUS_BADGE = {
  partial_ready: 'badge live',
  in_progress: 'badge',
  request_needed: 'badge',
  action_needed: 'badge preview',
};

function renderGrantSection() {
  const g = state.report?.grant_tracker;
  const metaEl = document.getElementById('grant-meta-strip');
  const mount = document.getElementById('grant-buckets-mount');
  if (!g || !mount) return;

  if (metaEl) {
    metaEl.innerHTML = `
      <span><strong>${esc(g.funding_number)}</strong> · ${esc(g.award_ceiling)}</span>
      <span>Target fleet: <strong>${esc(g.target_fleet)}</strong></span>
      <span>Program contact: <strong>${esc(g.program_contact)}</strong></span>
    `;
  }

  const m = g.summary_metrics || {};
  setText('grant-kpi-days', `${m.days_remaining ?? '—'}`);
  setText('grant-kpi-days-sub', `Days left until ${g.deadline} deadline`);
  setText('grant-kpi-cfid', '288');
  setText('grant-kpi-cfid-sub', `East Coast fishing deaths · ${m.east_coast_cfid_window || '2000–2019'}`);
  setText('grant-kpi-cases', `${m.structured_cases_in_repo ?? 0}`);
  setText('grant-kpi-cases-sub', `Structured MOB cases in repo (goal: ${m.structured_cases_target || '10–20'})`);
  setText('grant-kpi-models', `${m.local_ai_models_tested ?? 4}`);
  setText('grant-kpi-models-sub', 'Local AI models safety-tested on solo MOB drills');

  mount.innerHTML = (g.buckets || [])
    .map((b) => {
      const badgeCls = GRANT_STATUS_BADGE[b.status] || 'badge proposed';
      const sourcesHtml = (b.primary_sources || [])
        .map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)} ↗</a>`)
        .join('');
      return `
        <article class="grant-card">
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="grant-card-head">
              <span class="grant-pillar">${esc(b.pillar)}</span>
              <span class="${badgeCls}">${esc(b.status_label)}</span>
            </div>
            <h3>${esc(b.title)}</h3>
            <dl class="grant-dl">
              <div>
                <dt>What we have now</dt>
                <dd>${esc(b.what_we_have)}</dd>
              </div>
              <div>
                <dt>What we need before Jan 26</dt>
                <dd>${esc(b.what_we_need)}</dd>
              </div>
            </dl>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div class="grant-next-step">
              <strong>Next step</strong>
              ${esc(b.next_action)}
            </div>
            <div class="grant-sources">${sourcesHtml}</div>
          </div>
        </article>`;
    })
    .join('');
}

function renderAll() {
  renderSummaryAndFeeds();
  renderDynamicCounters();
  renderFoundationalDiffs();
  renderGrantSection();
  renderAgeDistributionAndCalendar();
}

function wireControls() {
  document.getElementById('refresh-btn')?.addEventListener('click', triggerRefresh);

  document.querySelectorAll('[data-track-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.trackFilter = btn.dataset.trackFilter;
      document.querySelectorAll('[data-track-filter]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      renderDynamicCounters();
    });
  });

  document.querySelectorAll('[data-scope-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scopeFilter = btn.dataset.scopeFilter;
      document.querySelectorAll('[data-scope-filter]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      renderDynamicCounters();
    });
  });

  document.querySelectorAll('[data-diff-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.diffFilter = btn.dataset.diffFilter;
      document.querySelectorAll('[data-diff-filter]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      renderFoundationalDiffs();
    });
  });

  document.getElementById('diff-search')?.addEventListener('input', (e) => {
    state.diffSearch = e.target.value;
    renderFoundationalDiffs();
  });
}

async function init() {
  wireControls();
  await detectLiveRunner();
  try {
    await loadDataFromDisk();
  } catch (err) {
    showToast(
      DESK
        ? `Could not load data files (${err.message}). Start the local server with \`uv run ledger_refresh.py --serve\`.`
        : 'The saved numbers could not be loaded. Try again shortly.',
      true
    );
  }
}

init();

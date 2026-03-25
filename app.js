/* ========================================
   Casino Ops Dashboard — App Logic
   ======================================== */

const SHEET_ID = '18qyjM1_OQ_Mn5C98mssbY4E5AXyHwYvoMpMAQ4w5JaU';
const BASE_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=`;
const REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes
// In-memory cache for offline fallback
let memoryCache = null;

// State
let appData = {
  sheet1: [],
  performance: { raw: [] },
  solo: [],
  ledger: [],
  offers: [],
  casinos: [],
};
let monthlyChart = null;
let refreshTimer = null;
let currentFilter = 'all';

// ---- CSV Parser ----
function parseCSV(text) {
  const rows = [];
  let i = 0;
  const len = text.length;

  while (i < len) {
    const row = [];
    while (i < len) {
      let val = '';
      if (text[i] === '"') {
        i++; // skip opening quote
        while (i < len) {
          if (text[i] === '"') {
            if (i + 1 < len && text[i + 1] === '"') {
              val += '"';
              i += 2;
            } else {
              i++; // skip closing quote
              break;
            }
          } else {
            val += text[i];
            i++;
          }
        }
      } else {
        while (i < len && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') {
          val += text[i];
          i++;
        }
      }
      row.push(val.trim());
      if (i < len && text[i] === ',') {
        i++;
      } else {
        break;
      }
    }
    // skip line endings
    while (i < len && (text[i] === '\n' || text[i] === '\r')) i++;
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

function csvToObjects(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = row[i] || '';
    });
    return obj;
  });
}

// ---- Fetch Helpers ----
async function fetchTab(tabName) {
  const ts = Date.now();
  const url = `${BASE_URL}${encodeURIComponent(tabName)}&_ts=${ts}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${tabName}: ${res.status}`);
  return await res.text();
}

async function fetchAllData() {
  const [sheet1Text, perfText, soloText, ledgerText, offersText, casinosText] = await Promise.all([
    fetchTab('Sheet1'),
    fetchTab('Performance 30%'),
    fetchTab('Solo'),
    fetchTab('Vince-Jason Ledger'),
    fetchTab('Casino Offers'),
    fetchTab('Casinos'),
  ]);

  // Parse Sheet1 (50/50 builds)
  appData.sheet1 = csvToObjects(sheet1Text);

  // Parse Performance 30% (special structure)
  const perfRows = parseCSV(perfText);
  appData.performance = parsePerformanceTab(perfRows);

  // Parse Solo
  appData.solo = csvToObjects(soloText);

  // Parse Ledger
  const ledgerRows = parseCSV(ledgerText);
  appData.ledger = parseLedger(ledgerRows);

  // Parse Offers
  appData.offers = csvToObjects(offersText);

  // Parse Casinos
  appData.casinos = csvToObjects(casinosText);

  // Save to in-memory cache
  memoryCache = {
    data: JSON.parse(JSON.stringify(appData)),
    timestamp: Date.now(),
  };
}

function parsePerformanceTab(rows) {
  // Row 0: title row — has starting bankroll info
  // Row 1: col B = starting bankroll (10000), col E = current bankroll
  // Row 2: col G = lifetime loss
  // Row 3: col B = earned, col E = paid
  // Row 4: headers
  // Row 5+: session data

  const result = {
    startingBankroll: 10000,
    currentBankroll: 0,
    lifetimeNet: 0,
    earned30: 0,
    paid30: 0,
    sessions: [],
    raw: rows,
  };

  if (rows.length > 1) {
    result.startingBankroll = parseNum(rows[1][1]) || 10000;
    result.currentBankroll = parseNum(rows[1][4]) || 0;
    // Lifetime net is in row 1, col 6 (G)
    result.lifetimeNet = parseNum(rows[1][6]) || 0;
  }
  if (rows.length > 3) {
    result.earned30 = parseNum(rows[3][1]) || 0;
    result.paid30 = parseNum(rows[3][4]) || 0;
  }

  // Sessions start at row 5 (index 5)
  for (let i = 5; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0] && !r[1]) continue;
    result.sessions.push({
      Date: r[0] || '',
      Casino: r[1] || '',
      'Buy-In': r[2] || '',
      'Cash Out': r[3] || '',
      'Session Result': r[4] || '',
      'Coin-In': r[5] || '',
      'Running Bankroll': r[6] || '',
      Machine: r[7] || '',
      Notes: r[8] || '',
    });
  }

  return result;
}

function parseLedger(rows) {
  // Row 0: header row
  // Rows 1-6: individual items
  // Rows 7+: summary/totals
  const items = [];
  const summary = {};

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const item = {
      Date: r[0] || '',
      Item: r[1] || '',
      DealType: r[2] || '',
      VinceOwesJason: r[3] || '',
      JasonOwesVince: r[4] || '',
      Status: r[5] || '',
    };
    items.push(item);
  }

  return items;
}

// ---- Number Parsing ----
function parseNum(str) {
  if (!str || str === '' || str === 'Pending') return 0;
  // Remove $, commas, whitespace
  const cleaned = String(str).replace(/[$,\s]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function formatMoney(num, showSign = true) {
  if (num === null || num === undefined || isNaN(num)) return '—';
  const abs = Math.abs(num);
  const formatted = abs >= 1000 
    ? '$' + abs.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    : '$' + abs.toFixed(abs % 1 !== 0 ? 2 : 0);
  if (!showSign) return formatted;
  if (num > 0) return '+' + formatted;
  if (num < 0) return '-' + formatted;
  return formatted;
}

function moneyClass(num) {
  if (num > 0) return 'kpi-profit';
  if (num < 0) return 'kpi-loss';
  return 'kpi-neutral';
}

function parseDate(str) {
  if (!str) return null;
  // Handle various date formats
  const cleaned = String(str).trim();
  if (cleaned === '' || cleaned === 'Ongoing') return null;
  const d = new Date(cleaned);
  return isNaN(d.getTime()) ? null : d;
}

function formatDate(str) {
  const d = parseDate(str);
  if (!d) return str || '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDateFull(str) {
  const d = parseDate(str);
  if (!d) return str || '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ---- Tab Navigation ----
function switchTab(tab, btn) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
  if (btn) btn.classList.add('active');
  
  // Scroll to top
  window.scrollTo(0, 0);
}

// ---- Render Functions ----

function renderDashboard() {
  // Solo YTD P&L
  const soloTotal = appData.solo.reduce((sum, s) => sum + parseNum(s['Session Result']), 0);
  const soloEl = document.getElementById('kpi-solo-pl');
  soloEl.textContent = formatMoney(soloTotal);
  soloEl.className = `kpi-value ${moneyClass(soloTotal)}`;

  // Carts Bankroll (Current Bankroll from Performance 30% tab)
  const cartsBankroll = appData.performance.currentBankroll;
  const cartsEl = document.getElementById('kpi-carts-bankroll');
  cartsEl.textContent = formatMoney(cartsBankroll, true);
  cartsEl.className = `kpi-value ${moneyClass(cartsBankroll)}`;

  // Carts Lifetime Net
  const cartsNet = appData.performance.lifetimeNet;
  const cartsNetEl = document.getElementById('kpi-carts-net');
  cartsNetEl.textContent = formatMoney(cartsNet);
  cartsNetEl.className = `kpi-value ${moneyClass(cartsNet)}`;

  // Builds Held for Vince (only UNSETTLED builds — where Settled != 'Yes')
  const buildsHeld = appData.sheet1
    .filter(s => s['Buy-In'] && s['Cash Out'] && parseNum(s['Buy-In']) > 0 && parseNum(s['Cash Out']) > 0)
    .filter(s => (s['Settled'] || '').trim().toLowerCase() !== 'yes')
    .reduce((sum, s) => sum + parseNum(s['Net Result']), 0);
  const buildsEl = document.getElementById('kpi-builds-held');
  buildsEl.textContent = formatMoney(buildsHeld);
  buildsEl.className = `kpi-value ${moneyClass(buildsHeld)}`;

  // Active Offers
  const now = new Date();
  const activeOffers = appData.offers.filter(o => {
    if (o['Redeemed?'] && o['Redeemed?'].toLowerCase() === 'yes') return false;
    return true; // count all non-redeemed
  }).length;
  const offersEl = document.getElementById('kpi-active-offers');
  offersEl.textContent = activeOffers.toString();

  // Monthly Solo P&L Chart
  renderMonthlyChart();

  // Recent sessions (all types, last 10)
  renderRecentSessions();
}

function renderMonthlyChart() {
  const monthlyData = {};
  
  appData.solo.forEach(s => {
    const d = parseDate(s.Date);
    if (!d) return;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthlyData[key] = (monthlyData[key] || 0) + parseNum(s['Session Result']);
  });

  const sortedKeys = Object.keys(monthlyData).sort();
  const labels = sortedKeys.map(k => {
    const [y, m] = k.split('-');
    const monthName = new Date(y, m - 1).toLocaleDateString('en-US', { month: 'short' });
    return `${monthName} '${String(y).slice(-2)}`;
  });
  const values = sortedKeys.map(k => monthlyData[k]);
  const colors = values.map(v => v >= 0 ? 'rgba(34, 197, 94, 0.85)' : 'rgba(239, 68, 68, 0.85)');

  if (monthlyChart) {
    monthlyChart.destroy();
  }

  const ctx = document.getElementById('monthly-pl-chart');
  if (!ctx) return;

  monthlyChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: colors,
        borderRadius: 4,
        barPercentage: 0.7,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#232736',
          titleColor: '#e4e4e7',
          bodyColor: '#e4e4e7',
          borderColor: '#2d3148',
          borderWidth: 1,
          titleFont: { family: 'Inter' },
          bodyFont: { family: 'JetBrains Mono' },
          callbacks: {
            label: (ctx) => formatMoney(ctx.parsed.y),
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#71717a', font: { size: 11, family: 'Inter' } },
          border: { display: false },
        },
        y: {
          grid: { color: 'rgba(45, 49, 72, 0.5)' },
          ticks: {
            color: '#71717a',
            font: { size: 11, family: 'JetBrains Mono' },
            callback: (v) => (v >= 0 ? '+$' : '-$') + Math.abs(v).toLocaleString(),
          },
          border: { display: false },
        },
      },
    },
  });
}

function renderRecentSessions() {
  const allSessions = getAllSessions();
  const recent = allSessions.slice(0, 8);
  const container = document.getElementById('recent-sessions-list');

  if (recent.length === 0) {
    container.innerHTML = '<div class="empty-state">No sessions recorded yet.</div>';
    return;
  }

  container.innerHTML = recent.map(s => {
    const net = parseNum(s.net);
    const winClass = net > 0 ? 'win' : net < 0 ? 'loss' : '';
    return `
      <div class="session-row ${winClass}">
        <div class="session-info">
          <div class="session-casino">${escapeHtml(s.casino)}</div>
          <div class="session-meta">
            <span>${formatDate(s.date)}</span>
            <span class="badge badge-${s.type}">${s.type}</span>
          </div>
        </div>
        <div class="session-amount ${moneyClass(net)}">${formatMoney(net)}</div>
      </div>
    `;
  }).join('');
}

function getAllSessions() {
  const sessions = [];

  // Solo sessions
  appData.solo.forEach(s => {
    if (!s.Date && !s.Casino) return;
    sessions.push({
      date: s.Date,
      casino: s.Casino,
      type: 'solo',
      buyIn: s['Buy-In'],
      cashOut: s['Cash Out'],
      net: s['Session Result'],
      notes: s.Notes || '',
    });
  });

  // Build sessions (Sheet1)
  appData.sheet1.forEach(s => {
    if (!s.Date && !s.Casino) return;
    if (!s['Buy-In'] && !s['Cash Out']) return;
    sessions.push({
      date: s.Date,
      casino: s.Casino,
      type: 'build',
      buyIn: s['Buy-In'],
      cashOut: s['Cash Out'],
      net: s['Net Result'],
      notes: s.Notes || '',
    });
  });

  // Carts sessions (Performance 30%)
  appData.performance.sessions.forEach(s => {
    if (!s.Date || s.Casino === 'Prior Sessions') return;
    sessions.push({
      date: s.Date,
      casino: s.Casino,
      type: 'carts',
      buyIn: s['Buy-In'],
      cashOut: s['Cash Out'],
      net: s['Session Result'],
      notes: s.Notes || '',
    });
  });

  // Sort by date descending
  sessions.sort((a, b) => {
    const da = parseDate(a.date);
    const db = parseDate(b.date);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return db - da;
  });

  return sessions;
}

function renderSessions() {
  const container = document.getElementById('sessions-table-container');
  let sessions = getAllSessions();

  if (currentFilter !== 'all') {
    sessions = sessions.filter(s => s.type === currentFilter);
  }

  if (sessions.length === 0) {
    container.innerHTML = '<div class="empty-state">No sessions found.</div>';
    return;
  }

  container.innerHTML = sessions.map(s => {
    const net = parseNum(s.net);
    const winClass = net > 0 ? 'win' : net < 0 ? 'loss' : '';
    const buyIn = parseNum(s.buyIn);
    const cashOut = parseNum(s.cashOut);
    return `
      <div class="table-row ${winClass}">
        <div class="table-row-top">
          <div>
            <div class="table-row-casino">${escapeHtml(s.casino)}</div>
            <div style="margin-top:2px; display:flex; gap:6px; align-items:center;">
              <span style="font-size:0.75rem; color:var(--text-muted);">${formatDate(s.date)}</span>
              <span class="badge badge-${s.type}">${s.type}</span>
            </div>
          </div>
          <div class="table-row-amount ${moneyClass(net)}">${formatMoney(net)}</div>
        </div>
        <div class="table-row-details">
          ${buyIn ? `<div class="detail-item"><span class="detail-label">In:</span><span class="detail-value">${formatMoney(buyIn, false)}</span></div>` : ''}
          ${cashOut ? `<div class="detail-item"><span class="detail-label">Out:</span><span class="detail-value">${formatMoney(cashOut, false)}</span></div>` : ''}
        </div>
        ${s.notes ? `<div class="table-row-notes">${escapeHtml(s.notes)}</div>` : ''}
      </div>
    `;
  }).join('');
}

function filterSessions(filter, btn) {
  currentFilter = filter;
  document.querySelectorAll('.filter-btn').forEach(el => el.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderSessions();
}

function renderBuilds() {
  const builds = appData.sheet1.filter(s => s.Casino);

  // Summary
  const completedBuilds = builds.filter(s => s['Buy-In'] && s['Cash Out'] && parseNum(s['Buy-In']) > 0);
  const totalProfit = completedBuilds.reduce((sum, s) => sum + parseNum(s['Net Result']), 0);
  const unsettledProfit = completedBuilds
    .filter(s => (s['Settled'] || '').trim().toLowerCase() !== 'yes')
    .reduce((sum, s) => sum + parseNum(s['Net Result']), 0);
  const totalCoinIn = builds.reduce((sum, s) => sum + parseNum(s['Coin-In']), 0);
  const totalBuilds = builds.length;

  const summaryEl = document.getElementById('builds-summary');
  summaryEl.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Builds Net P&L</div>
      <div class="kpi-value ${moneyClass(totalProfit)}">${formatMoney(totalProfit)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Held for Vince</div>
      <div class="kpi-value ${moneyClass(unsettledProfit)}">${formatMoney(unsettledProfit)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Total Coin-In</div>
      <div class="kpi-value kpi-neutral">${totalCoinIn > 0 ? '$' + totalCoinIn.toLocaleString() : '—'}</div>
    </div>
  `;

  const container = document.getElementById('builds-table-container');
  if (builds.length === 0) {
    container.innerHTML = '<div class="empty-state">No builds recorded yet.</div>';
    return;
  }

  container.innerHTML = builds.map(s => {
    const net = parseNum(s['Net Result']);
    const hasCashOut = s['Cash Out'] && parseNum(s['Cash Out']) > 0;
    const isActive = !hasCashOut && s['Buy-In'] && parseNum(s['Buy-In']) > 0;
    const isPending = !s['Buy-In'] && !s['Cash Out'];
    const winClass = hasCashOut ? (net > 0 ? 'win' : net < 0 ? 'loss' : '') : '';
    
    const isSettled = (s['Settled'] || '').trim().toLowerCase() === 'yes';
    let statusBadge;
    if (isSettled) {
      statusBadge = '<span class="badge badge-settled">Settled</span>';
    } else if (hasCashOut) {
      statusBadge = '<span class="badge badge-completed">Completed</span>';
    } else if (isActive) {
      statusBadge = '<span class="badge badge-active">Active</span>';
    } else {
      statusBadge = '<span class="badge badge-pending">Pending</span>';
    }

    const coinIn = parseNum(s['Coin-In']);

    return `
      <div class="table-row ${winClass}">
        <div class="table-row-top">
          <div>
            <div class="table-row-casino">${escapeHtml(s.Casino)}</div>
            <div style="margin-top:2px; display:flex; gap:6px; align-items:center;">
              <span style="font-size:0.75rem; color:var(--text-muted);">${formatDate(s.Date)}</span>
              ${statusBadge}
            </div>
          </div>
          <div class="table-row-amount ${moneyClass(net)}">${hasCashOut ? formatMoney(net) : '—'}</div>
        </div>
        <div class="table-row-details">
          ${s['Buy-In'] ? `<div class="detail-item"><span class="detail-label">In:</span><span class="detail-value">${formatMoney(parseNum(s['Buy-In']), false)}</span></div>` : ''}
          ${hasCashOut ? `<div class="detail-item"><span class="detail-label">Out:</span><span class="detail-value">${formatMoney(parseNum(s['Cash Out']), false)}</span></div>` : ''}
          ${coinIn > 0 ? `<div class="detail-item"><span class="detail-label">Coin-In:</span><span class="detail-value">${'$' + coinIn.toLocaleString()}</span></div>` : ''}
        </div>
        ${s.Notes ? `<div class="table-row-notes">${escapeHtml(s.Notes)}</div>` : ''}
      </div>
    `;
  }).join('');
}

function renderPartners() {
  const container = document.getElementById('partners-content');
  const ledger = appData.ledger;
  
  // Separate ledger items vs summary
  const openItems = [];
  let vinceOwesJasonTotal = 0;
  let jasonOwesVinceTotal = 0;
  let netText = '';

  // Parse ledger items (individual open items)
  ledger.forEach(item => {
    if (!item.Item && !item.Date) return;
    // Skip summary rows
    if (item.Date === 'Bellagio (Little Sheep)' || 
        item.Date === 'Builds Net (Palms +3,260 minus Venetian -2,200)' ||
        item.Date === 'Carts Bankroll' ||
        item.Date === 'TOTALS' ||
        item.Date === 'Net: Jason holds for Vince') {
      // Parse summary
      if (item.Date === 'TOTALS') {
        vinceOwesJasonTotal = parseNum(item.VinceOwesJason);
        jasonOwesVinceTotal = parseNum(item.JasonOwesVince);
      }
      if (item.Date === 'Net: Jason holds for Vince') {
        netText = formatMoney(parseNum(item.JasonOwesVince));
      }
      return;
    }

    openItems.push(item);
  });

  // If totals aren't in summary, calculate from items
  if (vinceOwesJasonTotal === 0 && jasonOwesVinceTotal === 0) {
    openItems.forEach(item => {
      vinceOwesJasonTotal += parseNum(item.VinceOwesJason);
      jasonOwesVinceTotal += parseNum(item.JasonOwesVince);
    });
  }

  const netSettlement = jasonOwesVinceTotal - vinceOwesJasonTotal;
  const cartsDeficit = appData.performance.currentBankroll < 0 
    ? Math.abs(appData.performance.currentBankroll) : 0;

  container.innerHTML = `
    <div class="partner-section">
      <div class="partner-section-title">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--warning)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        Vince Ledger
      </div>
      <div class="ledger-card">
        ${openItems.map(item => {
          const vinceOwes = parseNum(item.VinceOwesJason);
          const jasonOwes = parseNum(item.JasonOwesVince);
          const isPending = item.VinceOwesJason === 'Pending' || item.Status?.includes('not issued');
          const amount = vinceOwes > 0 ? vinceOwes : jasonOwes;
          const direction = vinceOwes > 0 ? 'Vince → Jason' : jasonOwes > 0 ? 'Jason holds' : '';
          
          return `
            <div class="ledger-item">
              <div class="ledger-item-name">
                <span class="ledger-item-label">${escapeHtml(item.Item)}</span>
                <span class="ledger-item-status">${escapeHtml(item.Status || item.DealType || '')}</span>
              </div>
              <div>
                ${isPending 
                  ? '<span class="badge badge-pending">Pending</span>'
                  : `<span class="ledger-item-amount ${vinceOwes > 0 ? 'kpi-profit' : 'kpi-loss'}">${vinceOwes > 0 ? '+' : ''}${formatMoney(amount, false)}${direction ? '' : ''}</span>`
                }
              </div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="ledger-totals">
        <div class="ledger-total-row">
          <span>Vince Owes Jason</span>
          <span class="ledger-total-amount kpi-profit">${formatMoney(vinceOwesJasonTotal, false)}</span>
        </div>
        <div class="ledger-total-row">
          <span>Jason Holds for Vince</span>
          <span class="ledger-total-amount kpi-loss">${formatMoney(jasonOwesVinceTotal, false)}</span>
        </div>
        ${cartsDeficit > 0 ? `
        <div class="ledger-total-row">
          <span>Carts Deficit (Vince owes)</span>
          <span class="ledger-total-amount kpi-profit">${formatMoney(cartsDeficit, false)}</span>
        </div>
        ` : ''}
        <div class="ledger-total-row net">
          <span>Net: Jason Holds for Vince</span>
          <span class="ledger-total-amount" style="color: var(--warning);">${formatMoney(netSettlement > 0 ? netSettlement : 0, false)}</span>
        </div>
      </div>
    </div>

    <div class="partner-section">
      <div class="partner-section-title">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--info)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
        Brian Partnership
      </div>
      <div class="brian-card">
        <h3>Brian Partnership — Settled</h3>
        <p>Last earned: <span class="amount">$1,050</span></p>
      </div>
    </div>
  `;
}

function renderOffers() {
  const container = document.getElementById('offers-content');
  const now = new Date();

  // Classify and sort offers
  const classified = appData.offers.map(o => {
    const redeemed = o['Redeemed?'] && o['Redeemed?'].toLowerCase() === 'yes';
    const windowEnd = parseDate(o['Window End']);
    const windowStart = parseDate(o['Window Start']);
    const expired = windowEnd && windowEnd < now && !redeemed;
    
    let status = 'active';
    if (redeemed) status = 'redeemed';
    else if (expired) status = 'expired';

    return { ...o, status, windowStart, windowEnd };
  });

  // Sort: active first, then by window start
  classified.sort((a, b) => {
    const order = { active: 0, expired: 1, redeemed: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    if (a.windowStart && b.windowStart) return a.windowStart - b.windowStart;
    if (a.windowStart) return -1;
    if (b.windowStart) return 1;
    return 0;
  });

  if (classified.length === 0) {
    container.innerHTML = '<div class="empty-state">No offers found.</div>';
    return;
  }

  container.innerHTML = `<div class="offers-grid">${classified.map(o => {
    const badgeClass = o.status === 'active' ? 'badge-active' 
      : o.status === 'expired' ? 'badge-expired' 
      : 'badge-redeemed';
    const statusLabel = o.status.charAt(0).toUpperCase() + o.status.slice(1);

    const windowStr = [
      o['Window Start'] ? formatDate(o['Window Start']) : '',
      o['Window End'] ? formatDate(o['Window End']) : ''
    ].filter(Boolean).join(' — ');

    return `
      <div class="offer-card">
        <div class="offer-card-header">
          <div>
            <div class="offer-casino">${escapeHtml(o.Casino)}</div>
            <div class="offer-type">${escapeHtml(o['Offer Type'])}</div>
          </div>
          <div style="text-align:right;">
            <div class="offer-value">${escapeHtml(o.Value)}</div>
            <span class="badge ${badgeClass}" style="margin-top:4px;">${statusLabel}</span>
          </div>
        </div>
        <div class="offer-details">
          ${windowStr ? `<div class="offer-detail-row"><span style="opacity:0.7;">Window:</span> ${windowStr}</div>` : ''}
          ${o.Code ? `<div class="offer-detail-row"><span style="opacity:0.7;">Code:</span> <span class="offer-code">${escapeHtml(o.Code)}</span></div>` : ''}
          ${o['Player ID'] ? `<div class="offer-detail-row"><span style="opacity:0.7;">Player ID:</span> ${escapeHtml(o['Player ID'])}</div>` : ''}
          ${o.Notes ? `<div class="offer-detail-row" style="margin-top:2px; font-style:italic;">${escapeHtml(o.Notes)}</div>` : ''}
        </div>
      </div>
    `;
  }).join('')}</div>`;
}

// ---- Utility ----
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showError(msg) {
  document.getElementById('error-text').textContent = msg;
  document.getElementById('error-banner').classList.remove('hidden');
}

function dismissError() {
  document.getElementById('error-banner').classList.add('hidden');
}

// ---- Data Loading ----
async function loadData(isRefresh = false) {
  const refreshBtn = document.getElementById('refresh-btn');
  const overlay = document.getElementById('loading-overlay');

  if (isRefresh) {
    refreshBtn.classList.add('spinning');
  }

  try {
    await fetchAllData();
    renderAll();
    dismissError();
  } catch (err) {
    console.error('Failed to load data:', err);
    
    // Try loading from in-memory cache
    if (!isRefresh) {
      if (memoryCache && memoryCache.data) {
        appData = memoryCache.data;
        renderAll();
        const age = Math.round((Date.now() - memoryCache.timestamp) / 60000);
        showError(`Using cached data (${age}m old). Live fetch failed.`);
      } else {
        showError('Failed to load data. Check your connection.');
      }
    } else {
      showError('Refresh failed. Using previously loaded data.');
    }
  }

  if (isRefresh) {
    refreshBtn.classList.remove('spinning');
  }

  // Hide loading overlay
  overlay.classList.add('hidden');
}

function renderAll() {
  renderDashboard();
  renderSessions();
  renderBuilds();
  renderPartners();
  renderOffers();
}

async function manualRefresh() {
  await loadData(true);
}

// ---- Init ----
async function initApp() {
  await loadData();
  // Auto-refresh every 5 minutes
  refreshTimer = setInterval(() => loadData(true), REFRESH_INTERVAL);
}

// Auto-init if already authenticated (session persists within tab)
if (sessionStorage.getItem('co_auth') === '1') {
  initApp();
}

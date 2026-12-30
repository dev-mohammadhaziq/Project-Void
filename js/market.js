import { sb } from './supabase.js';

const FULL_CASH_FMT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const COMPACT_CASH_FMT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1
});

const TAG_LABELS = {
  SOTW: 'Student of the Week',
  SOTM: 'Student of the Month',
  TOTW: 'Teacher of the Week',
  TOTM: 'Teacher of the Month',
  POTW: 'Player of the Week',
  POTM: 'Player of the Month'
};

const GROUP_TITLES = {
  all: 'All Tickers',
  otw: 'Of The Week (OTW)',
  otm: 'Of The Month (OTM)',
  students: 'Students',
  teachers: 'Teachers',
  players: 'Players',
  watchlist: 'Saved Watchlist'
};

// Automatic starter roster shown until public.stocks is created in Supabase
const DEMO_STOCKS = [
  {
    id: 'demo-dvd',
    ticker: 'DVD',
    name: 'Rahil',
    award_tag: 'SOTW',
    category: 'students',
    period: 'otw',
    risk_tier: 'bluechip',
    subtitle: 'App Developer • Test Value',
    price: 142.8,
    prev_close: 131.5,
    volatility: 0.028,
    sparkline: [129.4, 131.5, 130.8, 134.2, 136.9, 135.4, 139.7, 142.8]
  },
  {
    id: 'demo-arv',
    ticker: 'ARV',
    name: 'Haziq',
    award_tag: 'SOTM',
    category: 'students',
    period: 'otm',
    risk_tier: 'bluechip',
    subtitle: 'App Developer • Test Value',
    price: 218.4,
    prev_close: 205.0,
    volatility: 0.022,
    sparkline: [198.2, 202.0, 205.0, 207.5, 211.1, 214.0, 215.6, 218.4]
  },
  {
    id: 'demo-zan',
    ticker: 'ZAN',
    name: 'Umaiq',
    award_tag: 'POTW',
    category: 'players',
    period: 'otw',
    risk_tier: 'volatile',
    subtitle: 'Future User • Test Value',
    price: 89.6,
    prev_close: 79.2,
    volatility: 0.068,
    sparkline: [76.5, 79.2, 77.1, 82.4, 80.5, 86.2, 84.9, 89.6]
  },
  {
    id: 'demo-shr',
    ticker: 'SHR',
    name: 'Musa',
    award_tag: 'TOTW',
    category: 'teachers',
    period: 'otw',
    risk_tier: 'bluechip',
    subtitle: 'Future User • Test Value',
    price: 310.25,
    prev_close: 304.8,
    volatility: 0.016,
    sparkline: [301.0, 304.8, 305.4, 306.1, 308.0, 307.2, 309.5, 310.25]
  },
  {
    id: 'demo-rhn',
    ticker: 'RHN',
    name: 'Peanut',
    award_tag: 'POTM',
    category: 'players',
    period: 'otm',
    risk_tier: 'volatile',
    subtitle: 'Future User • Test Value',
    price: 124.1,
    prev_close: 129.4,
    volatility: 0.059,
    sparkline: [134.0, 129.4, 131.2, 128.0, 126.4, 127.8, 125.1, 124.1]
  },
  {
    id: 'demo-kpr',
    ticker: 'KPR',
    name: 'Athar',
    award_tag: 'TOTM',
    category: 'teachers',
    period: 'otm',
    risk_tier: 'bluechip',
    subtitle: 'Future User • Test Value',
    price: 264.5,
    prev_close: 261.0,
    volatility: 0.019,
    sparkline: [258.5, 261.0, 260.4, 262.1, 263.0, 262.6, 263.9, 264.5]
  },
  {
    id: 'demo-kab',
    ticker: 'KAB',
    name: 'Cristiano',
    award_tag: 'SOTW',
    category: 'students',
    period: 'otw',
    risk_tier: 'volatile',
    subtitle: 'GOAT • Test Value',
    price: 63.4,
    prev_close: 68.1,
    volatility: 0.074,
    sparkline: [71.2, 68.1, 70.0, 66.5, 67.8, 64.2, 65.1, 63.4]
  },
  {
    id: 'demo-kab',
    ticker: 'KAB',
    name: 'Messi',
    award_tag: 'SOTW',
    category: 'students',
    period: 'otw',
    risk_tier: 'volatile',
    subtitle: 'GOAT • Test Value',
    price: 53.4,
    prev_close: 68.1,
    volatility: 0.104,
    sparkline: [71.2, 90.1, 70.0, 66.5, 107.8, 64.2, 65.1, 95.4]
  }
];

const state = {
  profile: null,
  stocks: [],
  holdings: new Map(), // stockId -> { quantity, avg_price }
  watchlist: new Set(),
  activeGroup: 'all',
  activeTag: 'all',
  sortBy: 'trending',
  searchQuery: '',
  isDemoMode: false,
  isLoaded: false,
  isLoading: false,
  selectedStockId: null,
  savedScrollTop: 0
};

let marketContainer = null;
let marketCallbacks = {};
let realtimeChannel = null;
let demoTickTimer = null;
let rankReqSeq = 0;
let escapeBound = false;

/* ---------------------------------------------------------
   Utilities: Formatting, Haptics, Watchlist & Normalization
   --------------------------------------------------------- */
function haptic(ms = 10) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

function formatCash(num) {
  return FULL_CASH_FMT.format(Number(num || 0));
}

function formatCompactCash(num) {
  const val = Number(num || 0);
  return Math.abs(val) >= 1000 ? COMPACT_CASH_FMT.format(val) : formatCash(val);
}

function formatPct(pct) {
  const val = Number(pct || 0);
  if (Math.abs(val) < 0.005) return '0.00%';
  return `${val > 0 ? '+' : ''}${val.toFixed(2)}%`;
}

function trendClass(pct) {
  if (pct > 0.005) return 'is-up';
  if (pct < -0.005) return 'is-down';
  return 'is-flat';
}

function getInitials(name, ticker) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (parts.length === 1 && parts[0].length >= 2) return parts[0].slice(0, 2).toUpperCase();
  return String(ticker || 'VD').slice(0, 2).toUpperCase();
}

function inferCategoryFromTag(tag) {
  const upper = String(tag || '').toUpperCase();
  if (upper.startsWith('S')) return 'students';
  if (upper.startsWith('T')) return 'teachers';
  if (upper.startsWith('P')) return 'players';
  return 'students';
}

function inferPeriodFromTag(tag) {
  const upper = String(tag || '').toUpperCase();
  if (upper.endsWith('M')) return 'otm';
  return 'otw';
}

function normalizeStock(raw) {
  const awardTag = String(raw.award_tag || raw.tag || 'SOTW').toUpperCase();
  const category = String(raw.category || inferCategoryFromTag(awardTag)).toLowerCase();
  const period = String(raw.period || inferPeriodFromTag(awardTag)).toLowerCase();
  const price = Number(raw.price ?? raw.current_price ?? 100);
  const prevClose = Number(raw.prev_close ?? raw.open_price ?? price);
  const volatility = Number(raw.volatility ?? 0.03);
  const riskTier = String(
    raw.risk_tier || (volatility >= 0.05 ? 'volatile' : 'bluechip')
  ).toLowerCase();

  let sparkline = Array.isArray(raw.sparkline)
    ? raw.sparkline.map(Number).filter(Number.isFinite)
    : [];

  if (sparkline.length < 2) {
    sparkline = [prevClose, (prevClose + price) / 2, price];
  }

  return {
    id: String(raw.id || raw.ticker),
    ticker: String(raw.ticker || 'VOID').replace(/^\$/, '').toUpperCase(),
    name: String(raw.name || 'Unnamed'),
    award_tag: awardTag,
    category,
    period,
    risk_tier: riskTier,
    subtitle: String(raw.subtitle || raw.description || TAG_LABELS[awardTag] || ''),
    price,
    prev_close: prevClose > 0 ? prevClose : price,
    volatility,
    sparkline
  };
}

function getStockChangePct(stock) {
  if (!stock.prev_close) return 0;
  return ((stock.price - stock.prev_close) / stock.prev_close) * 100;
}

function loadWatchlist(userId) {
  try {
    const arr = JSON.parse(localStorage.getItem(`void_watchlist_${userId}`) || '[]');
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

function persistWatchlist(userId) {
  if (!userId) return;
  try {
    localStorage.setItem(
      `void_watchlist_${userId}`,
      JSON.stringify(Array.from(state.watchlist))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function isMissingTableError(error) {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(error.message || '')
  );
}

/* ---------------------------------------------------------
   Inline SVG Sparkline Builder (Zero Dependencies, 60fps)
   --------------------------------------------------------- */
function buildSparklineSVG(points, pct, uid) {
  const safePts = points.length >= 2 ? points : [1, 1];
  const width = 78;
  const height = 26;
  const padY = 3;

  const min = Math.min(...safePts);
  const max = Math.max(...safePts);
  const span = max - min || 1;

  const coords = safePts.map((val, idx) => {
    const x = (idx / (safePts.length - 1)) * width;
    const y = height - padY - ((val - min) / span) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const stroke = pct > 0.005 ? '#059669' : pct < -0.005 ? '#e11d48' : '#7c8491';
  const fillId = `mkt-sp-${uid}`;
  const polyPoints = coords.join(' ');
  const areaPoints = `0,${height} ${polyPoints} ${width},${height}`;

  return `
    <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.22"></stop>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0"></stop>
        </linearGradient>
      </defs>
      <polygon points="${areaPoints}" fill="url(#${fillId})"></polygon>
      <polyline
        points="${polyPoints}"
        fill="none"
        stroke="${stroke}"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      ></polyline>
    </svg>
  `;
}

/* ---------------------------------------------------------
   Portfolio Calculations & Wallet Strip Rendering
   --------------------------------------------------------- */
function computePortfolioStats() {
  const cash = Number(state.profile?.cash_balance || 0);
  let investedValue = 0;
  let costBasis = 0;
  let positionsCount = 0;

  state.holdings.forEach((pos, stockId) => {
    const qty = Number(pos.quantity || 0);
    if (qty <= 0) return;
    positionsCount++;
    const stock = state.stocks.find((s) => s.id === stockId);
    const livePrice = stock ? stock.price : Number(pos.avg_price || 0);
    investedValue += qty * livePrice;
    costBasis += qty * Number(pos.avg_price || livePrice);
  });

  const netWorth = cash + investedValue;
  const pnlPct = costBasis > 0 ? ((investedValue - costBasis) / costBasis) * 100 : 0;

  return { cash, investedValue, netWorth, pnlPct, positionsCount };
}

function renderWalletStrip(container) {
  if (!container) return;
  const stats = computePortfolioStats();

  const netEl = container.querySelector('#mkt-net-worth');
  const pnlEl = container.querySelector('#mkt-day-pnl');
  const cashEl = container.querySelector('#mkt-cash');
  const heldEl = container.querySelector('#mkt-holdings-count');

  if (netEl) netEl.textContent = formatCash(stats.netWorth);
  if (cashEl) cashEl.textContent = formatCompactCash(stats.cash);
  if (heldEl) heldEl.textContent = String(stats.positionsCount);

  if (pnlEl) {
    pnlEl.textContent = formatPct(stats.pnlPct);
    pnlEl.className = `mkt-pnl-pill ${trendClass(stats.pnlPct)}`;
  }
}

function renderStatusBadge(container) {
  const textEl = container.querySelector('#mkt-status-text');
  if (!textEl) return;
  textEl.textContent = state.isDemoMode ? 'Preview Feed' : 'Live 24/7';
}

/* ---------------------------------------------------------
   Filtering, Sorting & Rectangular Stock Card Rendering
   --------------------------------------------------------- */
function getFilteredStocks() {
  const query = state.searchQuery.trim().toLowerCase();

  let list = state.stocks.filter((stock) => {
    if (state.activeGroup === 'otw' && stock.period !== 'otw') return false;
    if (state.activeGroup === 'otm' && stock.period !== 'otm') return false;
    if (state.activeGroup === 'students' && stock.category !== 'students') return false;
    if (state.activeGroup === 'teachers' && stock.category !== 'teachers') return false;
    if (state.activeGroup === 'players' && stock.category !== 'players') return false;
    if (state.activeGroup === 'watchlist' && !state.watchlist.has(stock.id)) return false;

    if (state.activeTag !== 'all') {
      if (state.activeTag === 'volatile') {
        if (stock.risk_tier !== 'volatile' && stock.volatility < 0.05) return false;
      } else if (state.activeTag === 'bluechip') {
        if (stock.risk_tier !== 'bluechip' && stock.volatility >= 0.05) return false;
      } else if (stock.award_tag !== state.activeTag) {
        return false;
      }
    }

    if (query) {
      const hay = `${stock.name} ${stock.ticker} ${stock.award_tag} ${stock.subtitle} ${TAG_LABELS[stock.award_tag] || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });

  list.sort((a, b) => {
    const pctA = getStockChangePct(a);
    const pctB = getStockChangePct(b);

    switch (state.sortBy) {
      case 'gainers':
        return pctB - pctA;
      case 'losers':
        return pctA - pctB;
      case 'price_desc':
        return b.price - a.price;
      case 'volatile':
        return b.volatility - a.volatility;
      case 'trending':
      default:
        return Math.abs(pctB) - Math.abs(pctA);
    }
  });

  return list;
}

function updateListHeading(container, count) {
  const titleEl = container.querySelector('#mkt-list-title');
  const countEl = container.querySelector('#mkt-list-count');

  if (countEl) countEl.textContent = String(count);
  if (!titleEl) return;

  if (state.searchQuery.trim()) {
    titleEl.textContent = `Results for "${state.searchQuery.trim()}"`;
  } else if (state.activeTag !== 'all') {
    if (state.activeTag === 'volatile') titleEl.textContent = 'High Volatility';
    else if (state.activeTag === 'bluechip') titleEl.textContent = 'Blue-Chip Picks';
    else titleEl.textContent = `${TAG_LABELS[state.activeTag] || state.activeTag} · ${state.activeTag}`;
  } else {
    titleEl.textContent = GROUP_TITLES[state.activeGroup] || 'All Tickers';
  }
}

function syncFilterButtons(container) {
  container.querySelectorAll('#mkt-primary-filters .mkt-tab-pill').forEach((btn) => {
    const active = btn.dataset.group === state.activeGroup;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  container.querySelectorAll('#mkt-sub-filters .mkt-sub-chip').forEach((btn) => {
    const active = btn.dataset.tag === state.activeTag;
    btn.classList.toggle('active', active);
  });
}

function avatarToneClass(stock) {
  if (stock.risk_tier === 'volatile') return 'is-volatile';
  if (stock.category === 'teachers') return 'is-teacher';
  if (stock.category === 'players') return 'is-player';
  return 'is-student';
}

function renderStockList(container, flashMap = null) {
  const listEl = container.querySelector('#mkt-stock-list');
  const emptyEl = container.querySelector('#mkt-empty');
  const emptyTitle = container.querySelector('#mkt-empty-title');
  const emptySub = container.querySelector('#mkt-empty-sub');
  const tpl = container.querySelector('#tpl-mkt-card');
  if (!listEl || !tpl) return;

  const stocks = getFilteredStocks();
  updateListHeading(container, stocks.length);

  if (stocks.length === 0) {
    listEl.innerHTML = '';
    if (emptyEl) {
      if (state.activeGroup === 'watchlist' && state.watchlist.size === 0) {
        if (emptyTitle) emptyTitle.textContent = 'Your watchlist is empty.';
        if (emptySub) emptySub.textContent = 'Tap the star icon on any stock card to save it here.';
      } else {
        if (emptyTitle) emptyTitle.textContent = 'No stocks match this filter yet.';
        if (emptySub) emptySub.textContent = 'Clear filters or pick another category above.';
      }
      emptyEl.classList.remove('hidden');
    }
    return;
  }

  emptyEl?.classList.add('hidden');
  const frag = document.createDocumentFragment();

  stocks.forEach((stock, idx) => {
    const node = tpl.content.cloneNode(true);
    const card = node.querySelector('.mkt-card');
    const pct = getStockChangePct(stock);
    const dir = trendClass(pct);
    const holding = state.holdings.get(stock.id);
    const isSaved = state.watchlist.has(stock.id);

    card.dataset.stockId = stock.id;
    card.setAttribute('aria-label', `${stock.name}, $${stock.ticker}, ${formatCash(stock.price)}, ${formatPct(pct)}`);

    if (flashMap && flashMap.has(stock.id)) {
      card.classList.add(flashMap.get(stock.id) === 'up' ? 'flash-up' : 'flash-down');
    }

    const avatar = card.querySelector('.mkt-card-avatar');
    avatar.classList.add(avatarToneClass(stock));
    card.querySelector('.mkt-card-initials').textContent = getInitials(stock.name, stock.ticker);

    card.querySelector('.mkt-card-name').textContent = stock.name;
    card.querySelector('.mkt-card-ticker').textContent = `$${stock.ticker}`;
    card.querySelector('.mkt-card-meta').textContent = stock.subtitle || TAG_LABELS[stock.award_tag] || '';

    card.querySelector('.mkt-card-price').textContent = formatCash(stock.price);

    const changeEl = card.querySelector('.mkt-card-change');
    changeEl.textContent = formatPct(pct);
    changeEl.className = `mkt-card-change ${dir}`;

    const tagEl = card.querySelector('.mkt-card-tag');
    tagEl.textContent = stock.award_tag;
    tagEl.classList.toggle('is-otm', stock.period === 'otm');

    const volEl = card.querySelector('.mkt-card-vol');
    volEl.classList.toggle('hidden', stock.risk_tier !== 'volatile' && stock.volatility < 0.05);

    const ownedEl = card.querySelector('.mkt-card-owned');
    if (holding && holding.quantity > 0) {
      ownedEl.textContent = `${Number(holding.quantity).toFixed(holding.quantity % 1 === 0 ? 0 : 2)} sh`;
      ownedEl.classList.remove('hidden');
    }

    const sparkEl = card.querySelector('.mkt-card-spark');
    sparkEl.innerHTML = buildSparklineSVG(stock.sparkline, pct, `${stock.ticker}-${idx}`);

    const starBtn = card.querySelector('.mkt-star-btn');
    starBtn.dataset.starId = stock.id;
    starBtn.classList.toggle('is-saved', isSaved);
    starBtn.setAttribute('aria-pressed', String(isSaved));

    frag.appendChild(node);
  });

  listEl.innerHTML = '';
  listEl.appendChild(frag);
}

/* ---------------------------------------------------------
   Hub <-> Single Reusable Stock Chart Detail Navigation
   --------------------------------------------------------- */
function renderDefaultDetailPreview(detailEl, stock) {
  const pct = getStockChangePct(stock);
  const dir = trendClass(pct);
  const holding = state.holdings.get(stock.id);
  const ownedText = holding && holding.quantity > 0 ? `${holding.quantity} shares` : '0 shares';

  detailEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
      <button type="button" class="mkt-circle-btn" data-close-detail aria-label="Back to Stocks">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="19" y1="12" x2="5" y2="12"></line>
          <polyline points="12 19 5 12 12 5"></polyline>
        </svg>
      </button>
      <span class="mkt-card-tag ${stock.period === 'otm' ? 'is-otm' : ''}">${stock.award_tag}</span>
    </div>

    <div class="subpage-card" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px;">
        <div>
          <h2 style="margin-bottom:4px;"></h2>
          <p class="mkt-detail-sub" style="font-size:0.84rem;color:#7c8491;"></p>
        </div>
        <div style="text-align:right;">
          <strong style="display:block;font-size:1.3rem;font-weight:800;color:#16181d;">${formatCash(stock.price)}</strong>
          <span class="mkt-card-change ${dir}">${formatPct(pct)}</span>
        </div>
      </div>

      <div style="aspect-ratio:1/1;border-radius:20px;background:#f4f5f2;border:1px dashed rgba(22,24,29,0.14);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;text-align:center;">
        <strong style="font-size:1rem;color:#16181d;margin-bottom:6px;">1:1 Live Chart Slot Ready</strong>
        <p style="font-size:0.84rem;color:#5f6672;max-width:250px;">TradingView candlesticks, Buy/Sell controls, and position stats for <strong>$${stock.ticker}</strong> mount right here next.</p>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;font-size:0.84rem;color:#5f6672;">
        <span>Your position</span>
        <strong style="color:#16181d;">${ownedText}</strong>
      </div>
    </div>
  `;

  detailEl.querySelector('h2').textContent = `${stock.name} ($${stock.ticker})`;
  detailEl.querySelector('.mkt-detail-sub').textContent =
    stock.subtitle || TAG_LABELS[stock.award_tag] || '';
}

export function openStockDetail(container, stockId) {
  const stock = state.stocks.find((s) => s.id === stockId);
  if (!stock || !container) return;

  haptic(10);
  state.selectedStockId = stock.id;

  const stage = document.getElementById('tab-stage');
  if (stage) state.savedScrollTop = stage.scrollTop;

  const hubEl = container.querySelector('#mkt-hub-view');
  const detailEl = container.querySelector('#mkt-detail-view');
  if (!hubEl || !detailEl) return;

  hubEl.classList.add('hidden');
  detailEl.classList.remove('hidden');
  detailEl.setAttribute('aria-hidden', 'false');

  if (stage) stage.scrollTop = 0;

  if (marketCallbacks.onOpenStock) {
    marketCallbacks.onOpenStock(detailEl, stock, {
      profile: state.profile,
      holding: state.holdings.get(stock.id) || null,
      close: () => closeStockDetail(container)
    });
  } else {
    renderDefaultDetailPreview(detailEl, stock);
  }
}

export function closeStockDetail(container) {
  if (!container) return;
  const hubEl = container.querySelector('#mkt-hub-view');
  const detailEl = container.querySelector('#mkt-detail-view');
  if (!hubEl || !detailEl) return;

  state.selectedStockId = null;
  detailEl.classList.add('hidden');
  detailEl.setAttribute('aria-hidden', 'true');
  hubEl.classList.remove('hidden');

  const stage = document.getElementById('tab-stage');
  if (stage) stage.scrollTop = state.savedScrollTop;
}

/* ---------------------------------------------------------
   Bottom Sheets: My Holdings & Top Traders Leaderboard
   --------------------------------------------------------- */
function closeAllSheets(container) {
  container.querySelector('#mkt-portfolio-sheet')?.classList.add('hidden');
  container.querySelector('#mkt-ranks-sheet')?.classList.add('hidden');
}

function renderHoldingsSheet(container) {
  const listEl = container.querySelector('#mkt-holdings-list');
  const subEl = container.querySelector('#mkt-port-sheet-sub');
  if (!listEl) return;

  const rows = [];
  state.holdings.forEach((pos, stockId) => {
    const qty = Number(pos.quantity || 0);
    if (qty <= 0) return;
    const stock = state.stocks.find((s) => s.id === stockId);
    if (!stock) return;
    const value = qty * stock.price;
    const cost = qty * Number(pos.avg_price || stock.price);
    const pnlPct = cost > 0 ? ((value - cost) / cost) * 100 : 0;
    rows.push({ stock, qty, value, pnlPct });
  });

  rows.sort((a, b) => b.value - a.value);

  if (subEl) {
    subEl.textContent =
      rows.length > 0
        ? `${rows.length} active position${rows.length === 1 ? '' : 's'} · Tap to open chart`
        : 'No stocks owned yet';
  }

  listEl.innerHTML = '';

  if (rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'mkt-sheet-empty';
    empty.textContent = 'You do not hold any shares yet. Tap any stock card to start trading.';
    listEl.appendChild(empty);
    return;
  }

  rows.forEach(({ stock, qty, value, pnlPct }) => {
    const row = document.createElement('div');
    row.className = 'mkt-sheet-row';
    row.dataset.openStockId = stock.id;

    row.innerHTML = `
      <div class="mkt-sheet-row-left">
        <span class="mkt-rank-badge">${getInitials(stock.name, stock.ticker)}</span>
        <div class="mkt-sheet-row-info">
          <strong class="mkt-sheet-row-title"></strong>
          <span class="mkt-sheet-row-meta"></span>
        </div>
      </div>
      <div class="mkt-sheet-row-right">
        <strong class="mkt-sheet-row-val">${formatCash(value)}</strong>
        <span class="mkt-sheet-row-pnl ${trendClass(pnlPct)}">${formatPct(pnlPct)}</span>
      </div>
    `;

    row.querySelector('.mkt-sheet-row-title').textContent = `${stock.name} ($${stock.ticker})`;
    row.querySelector('.mkt-sheet-row-meta').textContent = `${qty} sh · ${stock.award_tag}`;
    listEl.appendChild(row);
  });
}

async function renderRanksSheet(container) {
  const listEl = container.querySelector('#mkt-ranks-list');
  if (!listEl) return;

  listEl.innerHTML = '<div class="mkt-sheet-empty">Loading leaderboard...</div>';

  try {
    const { data: profiles, error } = await sb
      .from('profiles')
      .select('id, display_name, username, cash_balance')
      .order('cash_balance', { ascending: false })
      .limit(30);

    if (error) throw error;

    // Also include holdings value if public.holdings table exists
    const holdingsByUser = new Map();
    const { data: allHoldings, error: holdErr } = await sb
      .from('holdings')
      .select('user_id, stock_id, quantity');

    if (!holdErr && Array.isArray(allHoldings)) {
      const priceMap = new Map(state.stocks.map((s) => [s.id, s.price]));
      allHoldings.forEach((h) => {
        const val = Number(h.quantity || 0) * (priceMap.get(String(h.stock_id)) || 0);
        holdingsByUser.set(h.user_id, (holdingsByUser.get(h.user_id) || 0) + val);
      });
    }

    const ranked = (profiles || [])
      .map((p) => {
        const stockVal = holdingsByUser.get(p.id) || 0;
        return {
          ...p,
          netWorth: Number(p.cash_balance || 0) + stockVal
        };
      })
      .sort((a, b) => b.netWorth - a.netWorth);

    listEl.innerHTML = '';

    if (ranked.length === 0) {
      listEl.innerHTML = '<div class="mkt-sheet-empty">No traders ranked yet.</div>';
      return;
    }

    ranked.forEach((trader, index) => {
      const rank = index + 1;
      const isMe = state.profile && trader.id === state.profile.id;

      if (isMe) {
        const rankEl = container.querySelector('#mkt-user-rank');
        if (rankEl) rankEl.textContent = `#${rank}`;
      }

      const row = document.createElement('div');
      row.className = `mkt-sheet-row${isMe ? ' is-me' : ''}`;
      row.innerHTML = `
        <div class="mkt-sheet-row-left">
          <span class="mkt-rank-badge${rank === 1 ? ' is-top1' : ''}">#${rank}</span>
          <div class="mkt-sheet-row-info">
            <strong class="mkt-sheet-row-title"></strong>
            <span class="mkt-sheet-row-meta"></span>
          </div>
        </div>
        <div class="mkt-sheet-row-right">
          <strong class="mkt-sheet-row-val">${formatCash(trader.netWorth)}</strong>
        </div>
      `;

      row.querySelector('.mkt-sheet-row-title').textContent =
        trader.display_name || 'Void Member';
      row.querySelector('.mkt-sheet-row-meta').textContent = `@${trader.username}`;
      listEl.appendChild(row);
    });
  } catch {
    listEl.innerHTML = '<div class="mkt-sheet-empty">Could not load leaderboard right now.</div>';
  }
}

export function openMarketSheet(container, type) {
  if (!container) return;
  haptic(8);
  closeAllSheets(container);

  if (type === 'holdings') {
    renderHoldingsSheet(container);
    container.querySelector('#mkt-portfolio-sheet')?.classList.remove('hidden');
  } else if (type === 'ranks') {
    container.querySelector('#mkt-ranks-sheet')?.classList.remove('hidden');
    renderRanksSheet(container);
  }
}

/* ---------------------------------------------------------
   Live Data Fetching, Rank Sync & Realtime Subscriptions
   --------------------------------------------------------- */
async function refreshUserRank(container) {
  const rankEl = container.querySelector('#mkt-user-rank');
  if (!rankEl || !state.profile) return;

  const seq = ++rankReqSeq;
  try {
    const { count, error } = await sb
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .gt('cash_balance', state.profile.cash_balance);

    if (seq !== rankReqSeq || error) return;
    rankEl.textContent = `#${(count || 0) + 1}`;
  } catch {
    // Keep previous rank quietly
  }
}

function stopLiveFeeds() {
  if (realtimeChannel) {
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  if (demoTickTimer) {
    clearInterval(demoTickTimer);
    demoTickTimer = null;
  }
}

function startRealtimeFeed(container) {
  stopLiveFeeds();

  if (state.isDemoMode) {
    // Subtle live preview motion until public.stocks SQL is deployed
    demoTickTimer = setInterval(() => {
      if (document.hidden || state.stocks.length === 0) return;
      const idx = Math.floor(Math.random() * state.stocks.length);
      const stock = state.stocks[idx];
      const deltaPct = (Math.random() - 0.49) * stock.volatility * 0.45;
      const nextPrice = Math.max(1, Number((stock.price * (1 + deltaPct)).toFixed(2)));
      if (nextPrice === stock.price) return;

      const flashMap = new Map([[stock.id, nextPrice > stock.price ? 'up' : 'down']]);
      stock.price = nextPrice;
      stock.sparkline = [...stock.sparkline.slice(-11), nextPrice];

      renderWalletStrip(container);
      if (!state.selectedStockId) {
        renderStockList(container, flashMap);
      }
    }, 4500);
    return;
  }

  realtimeChannel = sb
    .channel('void-stocks-live')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'stocks' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          state.stocks = state.stocks.filter((s) => s.id !== String(payload.old.id));
          renderStockList(container);
          return;
        }

        const updated = normalizeStock(payload.new);
        const idx = state.stocks.findIndex((s) => s.id === updated.id);
        const flashMap = new Map();

        if (idx >= 0) {
          const prev = state.stocks[idx];
          if (updated.price !== prev.price) {
            flashMap.set(updated.id, updated.price > prev.price ? 'up' : 'down');
          }
          // Preserve running sparkline if DB row didn't send an array
          if (!Array.isArray(payload.new.sparkline) || payload.new.sparkline.length < 2) {
            updated.sparkline = [...prev.sparkline.slice(-11), updated.price];
          }
          state.stocks[idx] = updated;
        } else {
          state.stocks.push(updated);
        }

        renderWalletStrip(container);
        if (!state.selectedStockId) {
          renderStockList(container, flashMap);
        }
      }
    )
    .subscribe();
}

export async function refreshMarketData(container, showSpin = false) {
  if (!container || state.isLoading) return;
  state.isLoading = true;

  const refreshBtn = container.querySelector('#btn-mkt-refresh');
  const skeleton = container.querySelector('#mkt-skeleton');

  if (showSpin) refreshBtn?.classList.add('is-spinning');
  if (!state.isLoaded) skeleton?.classList.remove('hidden');

  try {
    const { data: stockRows, error: stockErr } = await sb
      .from('stocks')
      .select('*')
      .order('ticker', { ascending: true });

    if (stockErr && isMissingTableError(stockErr)) {
      state.isDemoMode = true;
      if (state.stocks.length === 0) {
        state.stocks = DEMO_STOCKS.map(normalizeStock);
      }
    } else if (stockErr) {
      throw stockErr;
    } else if (Array.isArray(stockRows) && stockRows.length > 0) {
      state.isDemoMode = false;
      state.stocks = stockRows.map(normalizeStock);
    } else {
      // Table exists but has 0 rows yet -> keep starter preview cards visible
      state.isDemoMode = true;
      if (state.stocks.length === 0) {
        state.stocks = DEMO_STOCKS.map(normalizeStock);
      }
    }

    // Load user holdings if public.holdings exists
    if (state.profile?.id) {
      const { data: holdRows, error: holdErr } = await sb
        .from('holdings')
        .select('stock_id, quantity, avg_price')
        .eq('user_id', state.profile.id);

      if (!holdErr && Array.isArray(holdRows)) {
        state.holdings.clear();
        holdRows.forEach((h) => {
          if (Number(h.quantity) > 0) {
            state.holdings.set(String(h.stock_id), {
              quantity: Number(h.quantity),
              avg_price: Number(h.avg_price || 0)
            });
          }
        });
      }
    }

    state.isLoaded = true;
    skeleton?.classList.add('hidden');
    renderStatusBadge(container);
    renderWalletStrip(container);
    syncFilterButtons(container);
    renderStockList(container);
    refreshUserRank(container);
    startRealtimeFeed(container);
  } catch (err) {
    console.error('Market load error:', err);
    skeleton?.classList.add('hidden');
    if (state.stocks.length === 0) {
      state.isDemoMode = true;
      state.stocks = DEMO_STOCKS.map(normalizeStock);
      renderStatusBadge(container);
      renderWalletStrip(container);
      renderStockList(container);
    }
  } finally {
    state.isLoading = false;
    setTimeout(() => refreshBtn?.classList.remove('is-spinning'), 320);
  }
}

/* ---------------------------------------------------------
   Public Entry Points (Called by js/app.js)
   --------------------------------------------------------- */
export function renderMarket(container, profile) {
  marketContainer = container;
  if (profile) {
    const userChanged = !state.profile || state.profile.id !== profile.id;
    state.profile = profile;
    if (userChanged) {
      state.watchlist = loadWatchlist(profile.id);
      state.holdings.clear();
      state.isLoaded = false;
    }
  }

  renderWalletStrip(container);
  refreshMarketData(container, false);
}

export function bindMarketEvents(container, callbacks = {}) {
  marketContainer = container;
  marketCallbacks = callbacks;

  const root = container.querySelector('#mkt-page');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';

  const searchBar = container.querySelector('#mkt-search-bar');
  const searchBtn = container.querySelector('#btn-mkt-search');
  const searchInput = container.querySelector('#mkt-search-input');
  const searchClear = container.querySelector('#btn-mkt-search-clear');
  const sortSelect = container.querySelector('#mkt-sort-select');
  const stockList = container.querySelector('#mkt-stock-list');
  const detailView = container.querySelector('#mkt-detail-view');

  // Top Bar: Back to Home
  container.querySelector('#btn-mkt-back')?.addEventListener('click', () => {
    haptic(8);
    if (marketCallbacks.onBack) marketCallbacks.onBack();
  });

  // Top Bar: Expandable Search Toggle
  searchBtn?.addEventListener('click', () => {
    haptic(8);
    const opening = searchBar.classList.contains('hidden');
    searchBar.classList.toggle('hidden', !opening);
    searchBtn.setAttribute('aria-expanded', String(opening));
    if (opening) {
      searchInput?.focus();
    } else if (state.searchQuery) {
      state.searchQuery = '';
      if (searchInput) searchInput.value = '';
      searchClear?.classList.add('hidden');
      renderStockList(container);
    }
  });

  searchInput?.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    searchClear?.classList.toggle('hidden', !state.searchQuery.trim());
    renderStockList(container);
  });

  searchClear?.addEventListener('click', () => {
    state.searchQuery = '';
    searchInput.value = '';
    searchClear.classList.add('hidden');
    searchInput.focus();
    renderStockList(container);
  });

  // Top Bar: Holdings & Leaderboard Sheets
  container.querySelector('#btn-mkt-portfolio')?.addEventListener('click', () => {
    openMarketSheet(container, 'holdings');
  });

  container.querySelector('#btn-mkt-ranks')?.addEventListener('click', () => {
    openMarketSheet(container, 'ranks');
  });

  // Refresh Prices Button
  container.querySelector('#btn-mkt-refresh')?.addEventListener('click', () => {
    haptic(10);
    refreshMarketData(container, true);
  });

  // Tier 1 Primary Filters (All, OTW, OTM, Students, Teachers, Players, Saved)
  container.querySelector('#mkt-primary-filters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mkt-tab-pill');
    if (!btn) return;
    haptic(8);

    const nextGroup = btn.dataset.group || 'all';
    state.activeGroup = nextGroup;

    // Auto-clear conflicting sub-tag so switching OTW <-> OTM never traps in empty state
    if (state.activeTag !== 'all' && state.activeTag !== 'volatile' && state.activeTag !== 'bluechip') {
      const tagPeriod = inferPeriodFromTag(state.activeTag);
      const tagCat = inferCategoryFromTag(state.activeTag);
      const conflict =
        (nextGroup === 'otw' && tagPeriod !== 'otw') ||
        (nextGroup === 'otm' && tagPeriod !== 'otm') ||
        (['students', 'teachers', 'players'].includes(nextGroup) && tagCat !== nextGroup);
      if (conflict) state.activeTag = 'all';
    }

    syncFilterButtons(container);
    renderStockList(container);
  });

  // Tier 2 Sub-Chips (All Picks, SOTW, SOTM, TOTW, TOTM, POTW, POTM, Volatile, Blue-Chip)
  container.querySelector('#mkt-sub-filters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mkt-sub-chip');
    if (!btn) return;
    haptic(8);

    const nextTag = btn.dataset.tag || 'all';
    state.activeTag = nextTag;

    // If user picks a specific award tag that conflicts with current primary tab, switch primary to All
    if (nextTag !== 'all' && nextTag !== 'volatile' && nextTag !== 'bluechip') {
      const tagPeriod = inferPeriodFromTag(nextTag);
      const tagCat = inferCategoryFromTag(nextTag);
      const conflict =
        (state.activeGroup === 'otw' && tagPeriod !== 'otw') ||
        (state.activeGroup === 'otm' && tagPeriod !== 'otm') ||
        (['students', 'teachers', 'players'].includes(state.activeGroup) && tagCat !== state.activeGroup);
      if (conflict) state.activeGroup = 'all';
    }

    syncFilterButtons(container);
    renderStockList(container);
  });

  // Sort Dropdown
  sortSelect?.addEventListener('change', () => {
    state.sortBy = sortSelect.value;
    renderStockList(container);
  });

  // Reset Filters Button (Empty State)
  container.querySelector('#btn-mkt-reset-filters')?.addEventListener('click', () => {
    haptic(8);
    state.activeGroup = 'all';
    state.activeTag = 'all';
    state.searchQuery = '';
    if (searchInput) searchInput.value = '';
    searchClear?.classList.add('hidden');
    syncFilterButtons(container);
    renderStockList(container);
  });

  // Delegated Stock Card Click & Watchlist Star Toggle
  stockList?.addEventListener('click', (e) => {
    const starBtn = e.target.closest('.mkt-star-btn');
    if (starBtn) {
      e.stopPropagation();
      haptic(8);
      const id = starBtn.dataset.starId;
      if (!id) return;

      if (state.watchlist.has(id)) {
        state.watchlist.delete(id);
      } else {
        state.watchlist.add(id);
      }
      persistWatchlist(state.profile?.id);

      const saved = state.watchlist.has(id);
      starBtn.classList.toggle('is-saved', saved);
      starBtn.setAttribute('aria-pressed', String(saved));

      if (state.activeGroup === 'watchlist') {
        renderStockList(container);
      }
      return;
    }

    const card = e.target.closest('.mkt-card');
    if (card?.dataset.stockId) {
      openStockDetail(container, card.dataset.stockId);
    }
  });

  // Keyboard accessibility for stock cards
  stockList?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.mkt-star-btn')) return;
    const card = e.target.closest('.mkt-card');
    if (card?.dataset.stockId) {
      e.preventDefault();
      openStockDetail(container, card.dataset.stockId);
    }
  });

  // Delegated Close Button Inside Stock Detail View
  detailView?.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-detail]')) {
      haptic(8);
      closeStockDetail(container);
    }
  });

  // Close Bottom Sheets
  container.querySelectorAll('[data-close-mkt-sheet]').forEach((el) => {
    el.addEventListener('click', () => closeAllSheets(container));
  });

  // Tap any Holding Row -> Jump Straight to Its Stock Detail
  container.querySelector('#mkt-holdings-list')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-open-stock-id]');
    if (!row) return;
    closeAllSheets(container);
    openStockDetail(container, row.dataset.openStockId);
  });

  if (!escapeBound) {
    escapeBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && marketContainer) {
        closeAllSheets(marketContainer);
      }
    });
  }
}
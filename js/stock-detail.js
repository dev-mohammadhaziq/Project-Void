import { sb } from './supabase.js';

const LWC_CDN =
  'https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.1/dist/lightweight-charts.standalone.production.js';

const CASH_FMT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const NUM_FMT = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0
});

const TF_CONFIG = {
  '1m':  { label: '1m View',  sec: 60,     bars: 72 },
  '5m':  { label: '5m View',  sec: 300,    bars: 72 },
  '15m': { label: '15m View', sec: 900,    bars: 72 },
  '1h':  { label: '1H View',  sec: 3600,   bars: 72 },
  '4h':  { label: '4H View',  sec: 14400,  bars: 68 },
  '8h':  { label: '8H View',  sec: 28800,  bars: 64 },
  '1d':  { label: '1D View',  sec: 86400,  bars: 64 },
  '1w':  { label: '1W View',  sec: 604800, bars: 52 },
  'all': { label: 'ALL View', sec: 86400,  bars: 120 }
};

const TAG_LABELS = {
  SOTW: 'Student of the Week',
  SOTM: 'Student of the Month',
  TOTW: 'Teacher of the Week',
  TOTM: 'Teacher of the Month',
  POTW: 'Player of the Week',
  POTM: 'Player of the Month'
};

let pageHtmlCache = null;
let lwcLoadPromise = null;

let detailContainer = null;
let detailContext = null;

let chart = null;
let mainSeries = null;
let emaSeries = null;
let volSeries = null;
let resizeObserver = null;
let activePriceLines = [];

let flashTimer = null;
let toastTimer = null;
let escapeBound = false;

const sd = {
  stock: null,
  profile: null,
  holding: null, // { quantity, avg_price }
  isSaved: false,
  isDemoMode: true,

  timeframe: '1h',
  chartMode: 'candles', // 'candles' | 'area'
  opts: { ma: true, vol: true, exits: true },

  candles: [],
  tapeFilter: 'all',
  tape: [],
  exits: [], // [{ id, stockId, type: 'TP'|'SL', price, shares, createdAt }]

  // Minimized Trade Ticket state
  ticketOpen: false,
  side: 'buy',        // 'buy' | 'sell'
  orderType: 'market', // 'market' | 'limit'
  inputMode: 'usd',   // 'usd' | 'units'
  exitsEnabled: false,
  submitting: false
};

/* ---------------------------------------------------------
   Core Helpers: Formatting, Haptics, Storage & Toast
   --------------------------------------------------------- */
function haptic(ms = 10) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

function fmtCash(val) {
  return CASH_FMT.format(Number(val || 0));
}

function fmtPrice(val) {
  return Number(val || 0).toFixed(2);
}

function fmtShares(val) {
  const n = Number(val || 0);
  if (n <= 0) return '0';
  if (Math.abs(n - Math.round(n)) < 0.0005) return String(Math.round(n));
  return n.toFixed(4).replace(/\.?0+$/, '');
}

function fmtPct(pct) {
  const n = Number(pct || 0);
  if (Math.abs(n) < 0.005) return '0.00%';
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtSignedCash(val) {
  const n = Number(val || 0);
  if (Math.abs(n) < 0.005) return '$0.00';
  return `${n > 0 ? '+' : '-'}${fmtCash(Math.abs(n))}`;
}

function trendClass(val) {
  if (val > 0.005) return 'is-up';
  if (val < -0.005) return 'is-down';
  return 'is-flat';
}

function parseCleanNum(raw) {
  const cleaned = String(raw || '').replace(/[^0-9.]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function sanitizeDecimalInput(input) {
  const cleaned = input.value.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  const fixed = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
  if (input.value !== fixed) input.value = fixed;
}

function getInitials(name, ticker) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (parts.length === 1 && parts[0].length >= 2) return parts[0].slice(0, 2).toUpperCase();
  return String(ticker || 'VD').slice(0, 2).toUpperCase();
}

function avatarTone(stock) {
  if (stock.risk_tier === 'volatile') return 'is-volatile';
  if (stock.category === 'teachers') return 'is-teacher';
  if (stock.category === 'players') return 'is-player';
  return 'is-student';
}

function timeAgo(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 8) return 'Just now';
  if (diff < 60) return `${diff}s ago`;
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function showSdToast(message) {
  let toast = document.getElementById('sd-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'sd-toast';
    Object.assign(toast.style, {
      position: 'fixed',
      left: '50%',
      bottom: 'calc(94px + env(safe-area-inset-bottom))',
      transform: 'translateX(-50%) translateY(10px)',
      background: '#16181d',
      color: '#ffffff',
      padding: '10px 16px',
      borderRadius: '999px',
      fontSize: '0.84rem',
      fontWeight: '600',
      boxShadow: '0 10px 26px rgba(22, 24, 29, 0.24)',
      zIndex: '240',
      opacity: '0',
      pointerEvents: 'none',
      whiteSpace: 'nowrap',
      maxWidth: '90vw',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      transition: 'opacity 160ms ease, transform 160ms ease'
    });
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateX(-50%) translateY(0)';
  });

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(-50%) translateY(10px)';
  }, 2400);
}

/* ---------------------------------------------------------
   Local Persistence for Armed TP/SL Exits & Order Tape
   --------------------------------------------------------- */
function exitsKey(userId, stockId) {
  return `void_exits_${userId || 'guest'}_${stockId}`;
}

function loadExits(userId, stockId) {
  try {
    const arr = JSON.parse(localStorage.getItem(exitsKey(userId, stockId)) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveExits(userId, stockId, list) {
  try {
    localStorage.setItem(exitsKey(userId, stockId), JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

/* ---------------------------------------------------------
   TradingView Lightweight Charts Loader & Seeded Candles
   --------------------------------------------------------- */
function ensureLwcLoaded() {
  if (window.LightweightCharts?.createChart) return Promise.resolve(window.LightweightCharts);
  if (lwcLoadPromise) return lwcLoadPromise;

  lwcLoadPromise = new Promise((resolve, reject) => {
    let script = document.querySelector('script[src*="lightweight-charts"]');
    if (!script) {
      script = document.createElement('script');
      script.src = LWC_CDN;
      script.async = true;
      document.head.appendChild(script);
    }

    const onReady = () => {
      if (window.LightweightCharts?.createChart) {
        resolve(window.LightweightCharts);
      } else {
        lwcLoadPromise = null;
        reject(new Error('Chart library failed to initialize.'));
      }
    };

    const onFail = () => {
      lwcLoadPromise = null;
      reject(new Error('Could not load chart library.'));
    };

    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', onFail, { once: true });

    setTimeout(() => {
      if (window.LightweightCharts?.createChart) resolve(window.LightweightCharts);
    }, 300);
  });

  return lwcLoadPromise;
}

// Deterministic PRNG so each ticker + timeframe keeps a consistent chart shape
function makeRng(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSeededCandles(stock, tf) {
  const cfg = TF_CONFIG[tf] || TF_CONFIG['1h'];
  const rng = makeRng(`${stock.id}:${tf}`);
  const nowSec = Math.floor(Date.now() / 1000);
  const currentBucket = Math.floor(nowSec / cfg.sec) * cfg.sec;

  const spark = Array.isArray(stock.sparkline) && stock.sparkline.length >= 2
    ? stock.sparkline.map(Number).filter(Number.isFinite)
    : [stock.prev_close || stock.price, stock.price];

  const livePrice = Number(stock.price || 100);
  const anchorClose = Number(spark[0] || stock.prev_close || livePrice);
  const sigma = Math.max(0.008, Number(stock.volatility || 0.03));
  const tfScale = Math.min(2.6, Math.max(0.45, Math.sqrt(cfg.sec / 3600)));
  const stepVol = sigma * tfScale * 0.52;

  const totalBars = cfg.bars;
  const tailLen = Math.min(spark.length, Math.max(6, Math.floor(totalBars / 4)));
  const prefixLen = totalBars - tailLen;

  // Build organic path before the live sparkline tail
  const closes = new Array(totalBars);
  let cursor = anchorClose * (0.94 + rng() * 0.12);
  for (let i = 0; i < prefixLen; i++) {
    const pull = (anchorClose - cursor) * 0.09;
    const shock = (rng() - 0.5) * 2 * stepVol * cursor;
    cursor = Math.max(1, cursor + pull + shock);
    closes[i] = cursor;
  }

  // Stitch the exact sparkline points into the rightmost bars so hub sparkline === graph tail
  for (let j = 0; j < tailLen; j++) {
    const sparkIdx = Math.min(
      spark.length - 1,
      Math.round((j / Math.max(1, tailLen - 1)) * (spark.length - 1))
    );
    closes[prefixLen + j] = spark[sparkIdx];
  }
  closes[totalBars - 1] = livePrice;

  const candles = [];
  for (let i = 0; i < totalBars; i++) {
    const time = currentBucket - (totalBars - 1 - i) * cfg.sec;
    const close = Number(closes[i].toFixed(2));
    const open = i === 0
      ? Number((close * (1 + (rng() - 0.5) * stepVol * 0.6)).toFixed(2))
      : candles[i - 1].close;

    const bodyMax = Math.max(open, close);
    const bodyMin = Math.min(open, close);
    const wickScale = Math.max(0.15, Math.abs(close - open) + close * stepVol * 0.35);

    const high = Number((bodyMax + rng() * wickScale * 0.72).toFixed(2));
    const low = Math.max(0.5, Number((bodyMin - rng() * wickScale * 0.72).toFixed(2)));
    const volume = Math.max(
      12,
      Math.round((140 + rng() * 520) * (1 + Math.abs(close - open) / Math.max(1, open) * 24))
    );

    candles.push({ time, open, high, low, close, volume });
  }

  return candles;
}

function computeEma(candles, period = 9) {
  if (!candles.length) return [];
  const k = 2 / (period + 1);
  let prev = candles[0].close;
  return candles.map((c, idx) => {
    prev = idx === 0 ? c.close : c.close * k + prev * (1 - k);
    return { time: c.time, value: Number(prev.toFixed(2)) };
  });
}

function buildDemoTape(stock) {
  const rng = makeRng(`tape:${stock.id}`);
  const handles = ['@aarav_9', '@zain_xi', '@kabir_k', '@rohan_7', '@sana_m', '@ali_trade'];
  const now = Date.now();
  const rows = [];

  for (let i = 0; i < 6; i++) {
    const side = rng() > 0.44 ? 'BUY' : 'SELL';
    const price = Number((stock.price * (0.985 + rng() * 0.03)).toFixed(2));
    const shares = Number((0.5 + rng() * 7.5).toFixed(2));
    rows.push({
      id: `demo-tape-${i}`,
      side,
      who: handles[Math.floor(rng() * handles.length)],
      isMine: false,
      price,
      shares,
      total: Number((price * shares).toFixed(2)),
      ts: now - (i + 1) * (45000 + Math.floor(rng() * 140000))
    });
  }
  return rows;
}

async function fetchCandlesForStock(stock, tf) {
  if (!sd.isDemoMode) {
    try {
      const cfg = TF_CONFIG[tf] || TF_CONFIG['1h'];
      const { data, error } = await sb
        .from('stock_candles')
        .select('bucket_time, open, high, low, close, volume')
        .eq('stock_id', stock.id)
        .eq('timeframe', tf)
        .order('bucket_time', { ascending: true })
        .limit(cfg.bars);

      if (!error && Array.isArray(data) && data.length >= 6) {
        const mapped = data.map((r) => ({
          time: Math.floor(new Date(r.bucket_time).getTime() / 1000),
          open: Number(r.open),
          high: Number(r.high),
          low: Number(r.low),
          close: Number(r.close),
          volume: Number(r.volume || 0)
        }));
        const last = mapped[mapped.length - 1];
        if (last) {
          last.close = stock.price;
          last.high = Math.max(last.high, stock.price);
          last.low = Math.min(last.low, stock.price);
        }
        return mapped;
      }
    } catch {
      // Fallback to seeded candles cleanly if stock_candles table doesn't exist yet
    }
  }
  return buildSeededCandles(stock, tf);
}

/* ---------------------------------------------------------
   1:1 TradingView Lightweight Chart Lifecycle
   --------------------------------------------------------- */
function destroyChart() {
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  activePriceLines = [];
  if (chart) {
    chart.remove();
    chart = null;
  }
  mainSeries = null;
  emaSeries = null;
  volSeries = null;
}

function updateOhlcBar(container, bar) {
  if (!container || !bar) return;
  const set = (sel, text) => {
    const el = container.querySelector(sel);
    if (el) el.textContent = text;
  };
  set('#sd-ohlc-o', fmtPrice(bar.open ?? bar.value));
  set('#sd-ohlc-h', fmtPrice(bar.high ?? bar.value));
  set('#sd-ohlc-l', fmtPrice(bar.low ?? bar.value));
  set('#sd-ohlc-c', fmtPrice(bar.close ?? bar.value));
  set('#sd-ohlc-v', NUM_FMT.format(Math.round(bar.volume || 0)));
}

function syncChartExitLines() {
  if (!mainSeries) return;

  activePriceLines.forEach((line) => {
    try {
      mainSeries.removePriceLine(line);
    } catch {
      // Ignore already-removed lines
    }
  });
  activePriceLines = [];

  if (!sd.opts.exits) return;

  // Draw Avg Entry line if user holds shares
  if (sd.holding && Number(sd.holding.quantity) > 0 && Number(sd.holding.avg_price) > 0) {
    activePriceLines.push(
      mainSeries.createPriceLine({
        price: Number(sd.holding.avg_price),
        color: '#6d28d9',
        lineWidth: 1,
        lineStyle: 2, // Dashed
        axisLabelVisible: true,
        title: 'AVG'
      })
    );
  }

  // Draw Armed TP / SL horizontal exit lines
  sd.exits.forEach((ex) => {
    const isTp = ex.type === 'TP';
    activePriceLines.push(
      mainSeries.createPriceLine({
        price: Number(ex.price),
        color: isTp ? '#059669' : '#e11d48',
        lineWidth: 1.5,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `${ex.type} ${fmtShares(ex.shares)}sh`
      })
    );
  });
}

async function renderChart(container) {
  const canvas = container.querySelector('#sd-chart-canvas');
  const loader = container.querySelector('#sd-chart-loader');
  const jumpLiveBtn = container.querySelector('#btn-sd-jump-live');
  if (!canvas || !sd.stock) return;

  loader?.classList.remove('hidden');

  try {
    const LWC = await ensureLwcLoaded();
    const candles = await fetchCandlesForStock(sd.stock, sd.timeframe);
    if (!sd.stock) return;

    sd.candles = candles;
    destroyChart();

    const rect = canvas.getBoundingClientRect();
    const width = Math.max(260, Math.floor(rect.width || 340));
    const height = Math.max(260, Math.floor(rect.height || width));

    chart = LWC.createChart(canvas, {
      width,
      height,
      layout: {
        background: { type: 'solid', color: '#fbfcfa' },
        textColor: '#5f6672',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontSize: 11
      },
      grid: {
        vertLines: { color: 'rgba(22, 24, 29, 0.045)' },
        horzLines: { color: 'rgba(22, 24, 29, 0.055)' }
      },
      crosshair: {
        mode: LWC.CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(22, 24, 29, 0.3)',
          width: 1,
          style: 3,
          labelBackgroundColor: '#16181d'
        },
        horzLine: {
          color: 'rgba(22, 24, 29, 0.3)',
          width: 1,
          style: 3,
          labelBackgroundColor: '#16181d'
        }
      },
      rightPriceScale: {
        borderColor: 'rgba(22, 24, 29, 0.07)',
        scaleMargins: { top: 0.1, bottom: sd.opts.vol ? 0.24 : 0.08 }
      },
      timeScale: {
        borderColor: 'rgba(22, 24, 29, 0.07)',
        timeVisible: ['1m', '5m', '15m', '1h', '4h', '8h'].includes(sd.timeframe),
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 7
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false // Keeps vertical page scroll smooth on Android
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true
      }
    });

    // 1. Volume Histogram (Lower 20% of 1:1 Stage)
    if (sd.opts.vol) {
      volSeries = chart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: '',
        lastValueVisible: false,
        priceLineVisible: false
      });
      volSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 }
      });
      volSeries.setData(
        candles.map((c) => ({
          time: c.time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(5, 150, 105, 0.22)' : 'rgba(225, 29, 72, 0.2)'
        }))
      );
    }

    // 2. Main Series: Candlesticks OR Smooth Area
    if (sd.chartMode === 'candles') {
      mainSeries = chart.addCandlestickSeries({
        upColor: '#059669',
        downColor: '#e11d48',
        borderUpColor: '#059669',
        borderDownColor: '#e11d48',
        wickUpColor: '#059669',
        wickDownColor: '#e11d48',
        priceLineColor: '#16181d',
        priceLineStyle: 2
      });
      mainSeries.setData(
        candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }))
      );
    } else {
      const isUp = sd.stock.price >= sd.stock.prev_close;
      const lineColor = isUp ? '#059669' : '#e11d48';
      mainSeries = chart.addAreaSeries({
        lineColor,
        topColor: isUp ? 'rgba(5, 150, 105, 0.28)' : 'rgba(225, 29, 72, 0.24)',
        bottomColor: 'rgba(255, 255, 255, 0)',
        lineWidth: 2.5,
        priceLineColor: '#16181d',
        priceLineStyle: 2
      });
      mainSeries.setData(candles.map(({ time, close }) => ({ time, value: close })));
    }

    // 3. EMA 9 Overlay Line
    if (sd.opts.ma) {
      emaSeries = chart.addLineSeries({
        color: '#f59e0b',
        lineWidth: 1.6,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: false
      });
      emaSeries.setData(computeEma(candles, 9));
    }

    // 4. Avg Entry & TP/SL Price Lines
    syncChartExitLines();

    chart.timeScale().fitContent();

    // Update OHLCV Strip on Crosshair Scrub
    const latest = candles[candles.length - 1];
    updateOhlcBar(container, latest);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !mainSeries) {
        updateOhlcBar(container, sd.candles[sd.candles.length - 1]);
        return;
      }
      const match = sd.candles.find((c) => c.time === param.time);
      if (match) updateOhlcBar(container, match);
    });

    // Show floating "Live →" button whenever user pans back into history
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      if (!chart || !jumpLiveBtn) return;
      const scrollPos = chart.timeScale().scrollPosition();
      jumpLiveBtn.classList.toggle('hidden', scrollPos >= -3);
    });

    // Responsive 1:1 Resize Handling
    if (window.ResizeObserver) {
      resizeObserver = new ResizeObserver((entries) => {
        if (!chart || !entries[0]) return;
        const { width: w, height: h } = entries[0].contentRect;
        if (w > 100 && h > 100) {
          chart.applyOptions({ width: Math.floor(w), height: Math.floor(h) });
        }
      });
      resizeObserver.observe(canvas);
    }

    renderSessionPulse(container);
    renderKeyStats(container);
    loader?.classList.add('hidden');
  } catch (err) {
    console.error('Chart init error:', err);
    if (loader) {
      loader.innerHTML = `<span style="color:#e11d48;text-align:center;padding:16px;">Chart unavailable offline. Tap a timeframe to retry.</span>`;
    }
  }
}

/* ---------------------------------------------------------
   Live Header, Position, Pulse, Stats & Order Tape Rendering
   --------------------------------------------------------- */
function renderHeaderAndButtons(container, flashDir = null) {
  const stock = sd.stock;
  if (!container || !stock) return;

  const pct = stock.prev_close ? ((stock.price - stock.prev_close) / stock.prev_close) * 100 : 0;
  const absDelta = stock.price - stock.prev_close;
  const dir = trendClass(pct);

  const liveLbl = container.querySelector('#sd-live-label');
  if (liveLbl) liveLbl.textContent = sd.isDemoMode ? 'Live Sync · Preview' : 'Live Sync 24/7';

  const avatar = container.querySelector('#sd-avatar');
  if (avatar) avatar.className = `sd-avatar ${avatarTone(stock)}`;

  const set = (sel, txt) => {
    const el = container.querySelector(sel);
    if (el) el.textContent = txt;
  };

  set('#sd-initials', getInitials(stock.name, stock.ticker));
  set('#sd-name', stock.name);
  set('#sd-ticker', `($${stock.ticker})`);
  set('#sd-subtitle', stock.subtitle || TAG_LABELS[stock.award_tag] || '');

  const tagEl = container.querySelector('#sd-award-tag');
  if (tagEl) {
    tagEl.textContent = stock.award_tag;
    tagEl.classList.toggle('is-otm', stock.period === 'otm');
  }

  const volEl = container.querySelector('#sd-vol-tag');
  if (volEl) {
    volEl.classList.toggle('hidden', stock.risk_tier !== 'volatile' && stock.volatility < 0.05);
  }

  const priceEl = container.querySelector('#sd-price');
  if (priceEl) {
    priceEl.textContent = fmtCash(stock.price);
    if (flashDir) {
      priceEl.classList.remove('flash-up', 'flash-down');
      void priceEl.offsetWidth;
      priceEl.classList.add(flashDir === 'up' ? 'flash-up' : 'flash-down');
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        priceEl.classList.remove('flash-up', 'flash-down');
      }, 450);
    }
  }

  const pillEl = container.querySelector('#sd-change-pill');
  if (pillEl) {
    pillEl.textContent = fmtPct(pct);
    pillEl.className = `sd-change-pill ${dir}`;
  }
  set('#sd-change-abs', fmtSignedCash(absDelta));

  // Star state
  const starBtn = container.querySelector('#btn-sd-star');
  if (starBtn) {
    starBtn.classList.toggle('is-saved', sd.isSaved);
    starBtn.setAttribute('aria-pressed', String(sd.isSaved));
  }

  // Buy / Sell Button Hints
  const sharesHeld = Number(sd.holding?.quantity || 0);
  set('#sd-buy-hint', `Ask ${fmtCash(stock.price)}`);
  set('#sd-sell-hint', `${fmtShares(sharesHeld)} sh held`);
}

function renderPositionCard(container) {
  const stock = sd.stock;
  if (!container || !stock) return;

  const qty = Number(sd.holding?.quantity || 0);
  const avg = Number(sd.holding?.avg_price || stock.price);
  const cash = Number(sd.profile?.cash_balance || 0);
  const mktVal = qty * stock.price;
  const cost = qty * avg;
  const pnl = mktVal - cost;
  const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;

  const pnlBadge = container.querySelector('#sd-pos-pnl-badge');
  const emptyEl = container.querySelector('#sd-pos-empty');
  const gridEl = container.querySelector('#sd-pos-grid');
  const exitsWrap = container.querySelector('#sd-exits-wrap');

  if (pnlBadge) {
    pnlBadge.textContent = `${fmtSignedCash(pnl)} (${fmtPct(pnlPct)})`;
    pnlBadge.className = `sd-change-pill ${trendClass(pnl)}`;
  }

  if (qty <= 0) {
    emptyEl?.classList.remove('hidden');
    gridEl?.classList.add('hidden');
    const emptyTicker = container.querySelector('#sd-pos-empty-ticker');
    const emptyCash = container.querySelector('#sd-pos-cash-val');
    if (emptyTicker) emptyTicker.textContent = `$${stock.ticker}`;
    if (emptyCash) emptyCash.textContent = fmtCash(cash);
  } else {
    emptyEl?.classList.add('hidden');
    gridEl?.classList.remove('hidden');

    const totalPortfolio = Math.max(1, cash + mktVal);
    const weight = (mktVal / totalPortfolio) * 100;

    container.querySelector('#sd-pos-shares').textContent = fmtShares(qty);
    container.querySelector('#sd-pos-avg').textContent = fmtCash(avg);
    container.querySelector('#sd-pos-value').textContent = fmtCash(mktVal);
    container.querySelector('#sd-pos-weight').textContent = `${weight.toFixed(1)}%`;
  }

  // Armed TP / SL Exits list
  if (exitsWrap) {
    const showExits = qty > 0 || sd.exits.length > 0;
    exitsWrap.classList.toggle('hidden', !showExits);

    const listEl = container.querySelector('#sd-exits-list');
    const tpl = container.querySelector('#tpl-sd-exit-row');
    if (listEl && tpl) {
      listEl.innerHTML = '';
      if (sd.exits.length === 0) {
        listEl.innerHTML =
          '<div class="sd-tape-empty" style="padding:10px;">No TP/SL exits armed yet.</div>';
      } else {
        sd.exits.forEach((ex) => {
          const node = tpl.content.cloneNode(true);
          const pill = node.querySelector('.sd-exit-pill');
          pill.textContent = ex.type;
          pill.classList.toggle('is-sl', ex.type === 'SL');
          node.querySelector('.sd-exit-item-price').textContent = fmtCash(ex.price);
          node.querySelector('.sd-exit-item-meta').textContent =
            `${fmtShares(ex.shares)} sh · Auto-sell ${ex.type === 'TP' ? 'above' : 'below'}`;
          node.querySelector('.sd-exit-cancel').dataset.cancelExitId = ex.id;
          listEl.appendChild(node);
        });
      }
    }
  }
}

function renderSessionPulse(container) {
  if (!container || !sd.stock) return;
  const cfg = TF_CONFIG[sd.timeframe] || TF_CONFIG['1h'];
  const badge = container.querySelector('#sd-tf-badge');
  if (badge) badge.textContent = cfg.label;

  const lows = sd.candles.map((c) => c.low);
  const highs = sd.candles.map((c) => c.high);
  const low = lows.length ? Math.min(...lows) : sd.stock.price;
  const high = highs.length ? Math.max(...highs) : sd.stock.price;
  const span = Math.max(0.01, high - low);
  const posPct = Math.min(100, Math.max(0, ((sd.stock.price - low) / span) * 100));

  container.querySelector('#sd-range-low').textContent = fmtCash(low);
  container.querySelector('#sd-range-high').textContent = fmtCash(high);
  container.querySelector('#sd-range-fill').style.width = `${posPct.toFixed(1)}%`;
  container.querySelector('#sd-range-dot').style.left = `${posPct.toFixed(1)}%`;

  // Derive live Bullish/Bearish sentiment from recent green candles + order tape
  const recent = sd.candles.slice(-16);
  const greenBars = recent.filter((c) => c.close >= c.open).length;
  const buyTrades = sd.tape.filter((t) => t.side === 'BUY').length;
  const bullRatio =
    recent.length > 0
      ? (greenBars / recent.length) * 0.65 +
        (sd.tape.length ? buyTrades / sd.tape.length : 0.5) * 0.35
      : 0.5;
  const bullPct = Math.min(92, Math.max(8, Math.round(bullRatio * 100)));
  const bearPct = 100 - bullPct;

  container.querySelector('#sd-bull-pct').textContent = `${bullPct}%`;
  container.querySelector('#sd-bear-pct').textContent = `${bearPct}%`;
  container.querySelector('#sd-sentiment-bull').style.width = `${bullPct}%`;
}

function renderKeyStats(container) {
  const stock = sd.stock;
  if (!container || !stock) return;

  const totalVol = sd.candles.reduce((sum, c) => sum + (c.volume || 0), 0);
  const isVolatile = stock.risk_tier === 'volatile' || stock.volatility >= 0.05;

  container.querySelector('#sd-risk-pill').textContent = isVolatile ? 'Volatile' : 'Blue-Chip';
  container.querySelector('#sd-stat-open').textContent = fmtCash(stock.prev_close);
  container.querySelector('#sd-stat-vol').textContent = NUM_FMT.format(Math.round(totalVol));
  container.querySelector('#sd-stat-sigma').textContent = `${(stock.volatility * 100).toFixed(1)}%`;
  container.querySelector('#sd-stat-period').textContent = stock.period.toUpperCase();
  container.querySelector('#sd-stat-cat').textContent =
    stock.category.charAt(0).toUpperCase() + stock.category.slice(1);

  // About spotlight card
  const aboutTag = container.querySelector('#sd-about-tag');
  if (aboutTag) {
    aboutTag.textContent = stock.award_tag;
    aboutTag.classList.toggle('is-otm', stock.period === 'otm');
  }
  const aboutDesc = container.querySelector('#sd-about-desc');
  if (aboutDesc) {
    const fullAward = TAG_LABELS[stock.award_tag] || stock.award_tag;
    aboutDesc.textContent =
      `${stock.name} ($${stock.ticker}) is listed under ${fullAward}. ` +
      `${stock.subtitle ? `${stock.subtitle}. ` : ''}` +
      `Prices move continuously 24/7 and respond dynamically to Void trading activity and weekly campus hype.`;
  }
}

function renderOrderTape(container) {
  const listEl = container.querySelector('#sd-tape-list');
  const tpl = container.querySelector('#tpl-sd-tape-row');
  if (!listEl || !tpl) return;

  const rows = sd.tapeFilter === 'mine'
    ? sd.tape.filter((t) => t.isMine)
    : sd.tape;

  listEl.innerHTML = '';

  if (rows.length === 0) {
    listEl.innerHTML = `<div class="sd-tape-empty">${
      sd.tapeFilter === 'mine'
        ? 'No trades placed on this ticker yet.'
        : 'Waiting for market activity...'
    }</div>`;
    return;
  }

  rows.slice(0, 12).forEach((item) => {
    const node = tpl.content.cloneNode(true);
    const sideEl = node.querySelector('.sd-tape-side');
    sideEl.textContent = item.side;
    sideEl.classList.toggle('is-sell', item.side === 'SELL');

    node.querySelector('.sd-tape-who').textContent = item.who;
    node.querySelector('.sd-tape-time').textContent = timeAgo(item.ts);
    node.querySelector('.sd-tape-total').textContent = fmtCash(item.total);
    node.querySelector('.sd-tape-qty').textContent =
      `${fmtShares(item.shares)} sh @ ${fmtCash(item.price)}`;
    listEl.appendChild(node);
  });
}

/* ---------------------------------------------------------
   Cinematic Minimized Trade Ticket (Vice-Versa $ <-> Units + TP/SL)
   --------------------------------------------------------- */
function getEffectiveOrderPrice(container) {
  if (!sd.stock) return 0;
  if (sd.orderType === 'limit') {
    const lim = parseCleanNum(container.querySelector('#sd-limit-input')?.value);
    return lim > 0 ? lim : sd.stock.price;
  }
  return sd.stock.price;
}

function computeTicketValues(container) {
  const execPrice = getEffectiveOrderPrice(container);
  const raw = parseCleanNum(container.querySelector('#sd-primary-input')?.value);

  let usd = 0;
  let shares = 0;

  if (execPrice > 0 && raw > 0) {
    if (sd.inputMode === 'usd') {
      usd = raw;
      shares = raw / execPrice;
    } else {
      shares = raw;
      usd = raw * execPrice;
    }
  }

  return { execPrice, usd, shares };
}

function refreshTicketUI(container) {
  if (!container || !sd.stock) return;
  const ticket = container.querySelector('#sd-ticket-card');
  const cash = Number(sd.profile?.cash_balance || 0);
  const heldShares = Number(sd.holding?.quantity || 0);
  const { execPrice, usd, shares } = computeTicketValues(container);

  if (ticket) ticket.dataset.side = sd.side;

  container.querySelector('#sd-ticket-badge').textContent = `$${sd.stock.ticker}`;
  container.querySelector('#sd-ticket-title').textContent =
    `${sd.side === 'buy' ? 'Buy' : 'Sell'} ${sd.stock.name}`;
  container.querySelector('#sd-ticket-price').textContent = fmtCash(sd.stock.price);

  // Sync Side & Order Type pills
  container.querySelectorAll('.sd-side-btn').forEach((btn) => {
    const active = btn.dataset.tradeSide === sd.side;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  container.querySelectorAll('.sd-type-btn').forEach((btn) => {
    const active = btn.dataset.orderType === sd.orderType;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  container.querySelector('#sd-limit-row')?.classList.toggle('hidden', sd.orderType !== 'limit');

  // Vice-Versa Labels & Readouts
  const isUsd = sd.inputMode === 'usd';
  container.querySelector('#sd-primary-lbl').textContent =
    isUsd ? 'Order Amount (USD)' : `Order Quantity ($${sd.stock.ticker})`;
  container.querySelector('#sd-swap-label').textContent =
    isUsd ? 'Enter Units' : 'Enter USD';
  container.querySelector('#sd-input-prefix').textContent = isUsd ? '$' : '#';

  container.querySelector('#sd-mirror-readout').textContent = isUsd
    ? `≈ ${fmtShares(shares)} shares`
    : `≈ ${fmtCash(usd)}`;

  container.querySelector('#sd-avail-readout').textContent =
    sd.side === 'buy'
      ? `Avail: ${fmtCash(cash)}`
      : `Held: ${fmtShares(heldShares)} sh`;

  // Auto Exits (TP / SL) visibility & live profit/loss previews
  const exitsBox = container.querySelector('.sd-exits-box');
  exitsBox?.classList.toggle('hidden', sd.side === 'sell' && heldShares <= 0);

  const toggleBtn = container.querySelector('#btn-sd-exits-toggle');
  toggleBtn?.setAttribute('aria-checked', String(sd.exitsEnabled));
  container.querySelector('#sd-exits-fields')?.classList.toggle('hidden', !sd.exitsEnabled);

  const basisShares = shares > 0 ? shares : heldShares;
  const tpVal = parseCleanNum(container.querySelector('#sd-tp-input')?.value);
  const slVal = parseCleanNum(container.querySelector('#sd-sl-input')?.value);

  const tpEstEl = container.querySelector('#sd-tp-est');
  if (tpEstEl) {
    const estProfit = tpVal > 0 && execPrice > 0 ? (tpVal - execPrice) * basisShares : 0;
    tpEstEl.textContent = fmtSignedCash(estProfit);
    tpEstEl.className = `sd-exit-est ${estProfit >= 0 ? 'is-up' : 'is-down'}`;
  }

  const slEstEl = container.querySelector('#sd-sl-est');
  if (slEstEl) {
    const estLoss = slVal > 0 && execPrice > 0 ? (slVal - execPrice) * basisShares : 0;
    slEstEl.textContent = fmtSignedCash(estLoss);
    slEstEl.className = `sd-exit-est ${estLoss < 0 ? 'is-down' : 'is-up'}`;
  }

  // Receipt Summary
  container.querySelector('#sd-rec-total').textContent = fmtCash(usd);
  const balAfter = sd.side === 'buy' ? cash - usd : cash + usd;
  container.querySelector('#sd-rec-after').textContent = fmtCash(Math.max(0, balAfter));

  const submitBtn = container.querySelector('#btn-sd-submit-order');
  if (submitBtn && !sd.submitting) {
    const verb = sd.side === 'buy' ? 'Buy' : 'Sell';
    const suffix = sd.orderType === 'limit' ? ' Limit' : '';
    submitBtn.textContent =
      usd > 0 ? `Confirm ${verb}${suffix} · ${fmtCash(usd)}` : `Confirm ${verb}${suffix}`;
  }
}

function openTradeModal(container, side = 'buy', openWithExits = false) {
  if (!container || !sd.stock) return;
  haptic(10);

  sd.ticketOpen = true;
  sd.side = side;
  sd.orderType = 'market';
  sd.exitsEnabled = Boolean(openWithExits);

  const primaryInp = container.querySelector('#sd-primary-input');
  const limitInp = container.querySelector('#sd-limit-input');
  const tpInp = container.querySelector('#sd-tp-input');
  const slInp = container.querySelector('#sd-sl-input');
  const msgEl = container.querySelector('#sd-order-msg');

  if (primaryInp) primaryInp.value = '';
  if (limitInp) limitInp.value = fmtPrice(sd.stock.price);
  if (tpInp) tpInp.value = openWithExits ? fmtPrice(sd.stock.price * 1.15) : '';
  if (slInp) slInp.value = openWithExits ? fmtPrice(sd.stock.price * 0.9) : '';
  if (msgEl) {
    msgEl.className = 'sd-order-msg';
    msgEl.textContent = '';
  }

  container.querySelectorAll('.sd-pct-chip, .sd-preset-chip').forEach((c) => {
    c.classList.remove('active');
  });

  refreshTicketUI(container);
  container.querySelector('#sd-trade-modal')?.classList.remove('hidden');

  setTimeout(() => primaryInp?.focus(), 60);
}

function closeTradeModal(container) {
  sd.ticketOpen = false;
  container?.querySelector('#sd-trade-modal')?.classList.add('hidden');
}

/* ---------------------------------------------------------
   Trade Execution + Live Auto-Exit (TP/SL) Engine
   --------------------------------------------------------- */
async function executeOrder(container, { side, shares, price, tpPrice, slPrice, reason }) {
  const stock = sd.stock;
  const profile = sd.profile;
  if (!stock || !profile) return;

  const total = Number((shares * price).toFixed(2));
  let nextCash = Number(profile.cash_balance || 0);
  const prevQty = Number(sd.holding?.quantity || 0);
  const prevAvg = Number(sd.holding?.avg_price || price);
  let nextQty = prevQty;
  let nextAvg = prevAvg;

  if (side === 'buy') {
    nextCash = Number((nextCash - total).toFixed(2));
    nextQty = Number((prevQty + shares).toFixed(6));
    nextAvg = nextQty > 0 ? Number(((prevQty * prevAvg + total) / nextQty).toFixed(4)) : price;
  } else {
    nextCash = Number((nextCash + total).toFixed(2));
    nextQty = Number(Math.max(0, prevQty - shares).toFixed(6));
    if (nextQty < 0.0001) nextQty = 0;
  }

  // Attempt live atomic Supabase trade RPC when connected to real public.stocks
  if (!sd.isDemoMode) {
    try {
      const { data, error } = await sb.rpc('execute_trade', {
        p_stock_id: stock.id,
        p_side: side,
        p_quantity: shares
      });
      if (!error && data) {
        if (data.cash_balance !== undefined) nextCash = Number(data.cash_balance);
        if (data.quantity !== undefined) nextQty = Number(data.quantity);
        if (data.avg_price !== undefined) nextAvg = Number(data.avg_price);
      }
    } catch {
      // Fallback smoothly to client state if execute_trade RPC isn't deployed yet
    }
  }

  sd.profile = { ...profile, cash_balance: nextCash };
  sd.holding = nextQty > 0 ? { quantity: nextQty, avg_price: nextAvg } : null;

  // Arm optional TP / SL exits on Buy (or standalone exit set)
  if (side === 'buy' && (tpPrice > 0 || slPrice > 0)) {
    const exitQty = Math.min(nextQty, shares);
    if (tpPrice > 0) {
      sd.exits.push({
        id: `ex-tp-${Date.now()}`,
        stockId: stock.id,
        type: 'TP',
        price: Number(tpPrice.toFixed(2)),
        shares: exitQty,
        createdAt: Date.now()
      });
    }
    if (slPrice > 0) {
      sd.exits.push({
        id: `ex-sl-${Date.now() + 1}`,
        stockId: stock.id,
        type: 'SL',
        price: Number(slPrice.toFixed(2)),
        shares: exitQty,
        createdAt: Date.now()
      });
    }
    saveExits(profile.id, stock.id, sd.exits);
  }

  // Trim any remaining exits if user sold down their shares
  if (side === 'sell') {
    sd.exits = sd.exits
      .map((ex) => ({ ...ex, shares: Math.min(ex.shares, nextQty) }))
      .filter((ex) => ex.shares >= 0.0001);
    saveExits(profile.id, stock.id, sd.exits);
  }

  // Push to live Order Tape
  sd.tape.unshift({
    id: `tr-${Date.now()}`,
    side: side.toUpperCase(),
    who: reason ? `${reason} · @${profile.username}` : `@${profile.username}`,
    isMine: true,
    price,
    shares,
    total,
    ts: Date.now()
  });

  // Gentle organic price impact in preview mode so users feel market feedback + sparkline sync
  if (sd.isDemoMode) {
    const impact = Math.min(0.015, (total / 25000) * (stock.volatility * 14));
    const dir = side === 'buy' ? 1 : -1;
    const nudged = Math.max(1, Number((stock.price * (1 + dir * impact)).toFixed(2)));
    if (nudged !== stock.price) {
      stock.price = nudged;
      stock.sparkline = [...stock.sparkline.slice(-11), nudged];
      syncStockDetailTick(stock);
    }
  }

  renderHeaderAndButtons(container);
  renderPositionCard(container);
  renderOrderTape(container);
  renderSessionPulse(container);
  syncChartExitLines();

  if (detailContext?.onTradeExecuted) {
    detailContext.onTradeExecuted({
      profile: sd.profile,
      stock: sd.stock,
      holding: sd.holding
    });
  }
}

function checkArmedExits(container, livePrice) {
  if (!sd.stock || !sd.holding || sd.exits.length === 0) return;
  const held = Number(sd.holding.quantity || 0);
  if (held <= 0) return;

  const triggered = sd.exits.find(
    (ex) => (ex.type === 'TP' && livePrice >= ex.price) || (ex.type === 'SL' && livePrice <= ex.price)
  );
  if (!triggered) return;

  const sellQty = Math.min(held, Number(triggered.shares || held));
  sd.exits = sd.exits.filter((ex) => ex.id !== triggered.id);
  saveExits(sd.profile?.id, sd.stock.id, sd.exits);

  haptic(18);
  executeOrder(container, {
    side: 'sell',
    shares: sellQty,
    price: livePrice,
    tpPrice: 0,
    slPrice: 0,
    reason: triggered.type
  });

  showSdToast(
    `${triggered.type} triggered · Sold ${fmtShares(sellQty)} $${sd.stock.ticker} @ ${fmtCash(livePrice)}`
  );
}

/* ---------------------------------------------------------
   Live Tick Sync (Called by js/market.js -> Syncs Graph + Sparkline)
   --------------------------------------------------------- */
export function syncStockDetailTick(updatedStock) {
  if (!detailContainer || !sd.stock || !updatedStock) return;
  if (String(updatedStock.id) !== String(sd.stock.id)) return;

  const prevPrice = sd.stock.price;
  const nextPrice = Number(updatedStock.price);
  const flashDir = nextPrice > prevPrice ? 'up' : nextPrice < prevPrice ? 'down' : null;

  sd.stock = { ...sd.stock, ...updatedStock };

  // Update rightmost live candle (or open a new bucket candle cleanly)
  if (sd.candles.length > 0) {
    const cfg = TF_CONFIG[sd.timeframe] || TF_CONFIG['1h'];
    const nowBucket = Math.floor(Date.now() / 1000 / cfg.sec) * cfg.sec;
    const last = sd.candles[sd.candles.length - 1];
    let targetBar = last;

    if (nowBucket > last.time) {
      targetBar = {
        time: nowBucket,
        open: last.close,
        high: Math.max(last.close, nextPrice),
        low: Math.min(last.close, nextPrice),
        close: nextPrice,
        volume: Math.max(8, Math.round(18 + Math.random() * 40))
      };
      sd.candles.push(targetBar);
    } else {
      last.close = nextPrice;
      last.high = Math.max(last.high, nextPrice);
      last.low = Math.min(last.low, nextPrice);
      last.volume = (last.volume || 0) + Math.round(4 + Math.random() * 14);
    }

    if (mainSeries) {
      if (sd.chartMode === 'candles') {
        mainSeries.update({
          time: targetBar.time,
          open: targetBar.open,
          high: targetBar.high,
          low: targetBar.low,
          close: targetBar.close
        });
      } else {
        mainSeries.update({ time: targetBar.time, value: targetBar.close });
      }
    }

    if (volSeries && sd.opts.vol) {
      volSeries.update({
        time: targetBar.time,
        value: targetBar.volume,
        color:
          targetBar.close >= targetBar.open
            ? 'rgba(5, 150, 105, 0.22)'
            : 'rgba(225, 29, 72, 0.2)'
      });
    }

    if (emaSeries && sd.opts.ma) {
      const emaPts = computeEma(sd.candles, 9);
      const lastEma = emaPts[emaPts.length - 1];
      if (lastEma) emaSeries.update(lastEma);
    }

    updateOhlcBar(detailContainer, targetBar);

    // Push exact synchronized sparkline tail back to Stocks Hub cards
    if (detailContext?.onSparklineSync) {
      const syncedTail = sd.candles.slice(-12).map((c) => c.close);
      detailContext.onSparklineSync(sd.stock.id, syncedTail);
    }
  }

  renderHeaderAndButtons(detailContainer, flashDir);
  renderPositionCard(detailContainer);
  renderSessionPulse(detailContainer);
  if (sd.ticketOpen) refreshTicketUI(detailContainer);

  checkArmedExits(detailContainer, nextPrice);
}

/* ---------------------------------------------------------
   Event Binding (Single-Bind Guard)
   --------------------------------------------------------- */
function bindDetailEvents(container) {
  const root = container.querySelector('#sd-page');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';

  // Top Bar: Watchlist Star
  container.querySelector('#btn-sd-star')?.addEventListener('click', () => {
    if (!sd.stock) return;
    haptic(8);
    sd.isSaved = !sd.isSaved;
    renderHeaderAndButtons(container);
    if (detailContext?.onToggleWatchlist) {
      detailContext.onToggleWatchlist(sd.stock.id, sd.isSaved);
    }
    showSdToast(sd.isSaved ? `Saved $${sd.stock.ticker} to Watchlist` : `Removed $${sd.stock.ticker}`);
  });

  // Top Bar: Share / Copy Ticker
  container.querySelector('#btn-sd-share')?.addEventListener('click', async () => {
    if (!sd.stock) return;
    haptic(8);
    const summary = `$${sd.stock.ticker} (${sd.stock.name}) · ${fmtCash(sd.stock.price)} on Void`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
        showSdToast(`Copied $${sd.stock.ticker} snapshot`);
        return;
      }
    } catch {
      // Fallback below
    }
    showSdToast(summary);
  });

  // Top Timeframe Pills (1m .. ALL)
  container.querySelector('#sd-tf-bar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.sd-tf-btn');
    if (!btn) return;
    const nextTf = btn.dataset.tf;
    if (!nextTf || nextTf === sd.timeframe) return;

    haptic(8);
    sd.timeframe = nextTf;
    container.querySelectorAll('.sd-tf-btn').forEach((b) => {
      const active = b.dataset.tf === nextTf;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    renderChart(container);
  });

  // Toggle Candles <-> Smooth Area Chart
  const btnChartType = container.querySelector('#btn-sd-chart-type');
  btnChartType?.addEventListener('click', () => {
    haptic(8);
    sd.chartMode = sd.chartMode === 'candles' ? 'area' : 'candles';
    btnChartType.dataset.mode = sd.chartMode;
    renderChart(container);
  });

  // Toggle Chart Indicators Tray
  const btnOpts = container.querySelector('#btn-sd-chart-opts');
  const optsTray = container.querySelector('#sd-opts-tray');
  btnOpts?.addEventListener('click', () => {
    haptic(8);
    const opening = optsTray.classList.contains('hidden');
    optsTray.classList.toggle('hidden', !opening);
    btnOpts.setAttribute('aria-expanded', String(opening));
  });

  optsTray?.addEventListener('click', (e) => {
    if (e.target.closest('#btn-sd-fit-chart')) {
      haptic(8);
      chart?.timeScale().fitContent();
      return;
    }
    const chip = e.target.closest('.sd-opt-chip[data-opt]');
    if (!chip) return;
    haptic(8);
    const key = chip.dataset.opt;
    sd.opts[key] = !sd.opts[key];
    chip.classList.toggle('active', sd.opts[key]);
    chip.setAttribute('aria-pressed', String(sd.opts[key]));

    if (key === 'exits') {
      syncChartExitLines();
    } else {
      renderChart(container);
    }
  });

  // Jump Back to Latest Candle
  container.querySelector('#btn-sd-jump-live')?.addEventListener('click', () => {
    haptic(8);
    chart?.timeScale().scrollToRealTime();
  });

  // Primary Buy & Sell Buttons
  container.querySelector('#btn-sd-buy')?.addEventListener('click', () => {
    openTradeModal(container, 'buy', false);
  });

  container.querySelector('#btn-sd-sell')?.addEventListener('click', () => {
    openTradeModal(container, 'sell', false);
  });

  // Quick "+ Set Exit" link inside Your Position card
  container.querySelector('#btn-sd-add-exit')?.addEventListener('click', () => {
    openTradeModal(container, 'buy', true);
  });

  // Cancel Armed Exit Row
  container.querySelector('#sd-exits-list')?.addEventListener('click', (e) => {
    const cancelBtn = e.target.closest('[data-cancel-exit-id]');
    if (!cancelBtn || !sd.stock) return;
    haptic(8);
    const id = cancelBtn.dataset.cancelExitId;
    sd.exits = sd.exits.filter((ex) => ex.id !== id);
    saveExits(sd.profile?.id, sd.stock.id, sd.exits);
    renderPositionCard(container);
    syncChartExitLines();
    showSdToast('Exit order canceled');
  });

  // Order Tape Filter (Market / Mine)
  container.querySelectorAll('.sd-seg-mini-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic(6);
      sd.tapeFilter = btn.dataset.tape || 'all';
      container.querySelectorAll('.sd-seg-mini-btn').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      renderOrderTape(container);
    });
  });

  // Trade Ticket: Close Controls
  container.querySelectorAll('[data-close-trade]').forEach((el) => {
    el.addEventListener('click', () => closeTradeModal(container));
  });

  // Trade Ticket: Buy / Sell Switch
  container.querySelectorAll('.sd-side-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic(8);
      sd.side = btn.dataset.tradeSide;
      container.querySelector('#sd-primary-input').value = '';
      container.querySelectorAll('.sd-pct-chip').forEach((c) => c.classList.remove('active'));
      container.querySelector('#sd-order-msg').textContent = '';
      refreshTicketUI(container);
    });
  });

  // Trade Ticket: Market / Limit Switch
  container.querySelectorAll('.sd-type-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic(8);
      sd.orderType = btn.dataset.orderType;
      const limitInp = container.querySelector('#sd-limit-input');
      if (sd.orderType === 'limit' && limitInp && !limitInp.value && sd.stock) {
        limitInp.value = fmtPrice(sd.stock.price);
      }
      refreshTicketUI(container);
    });
  });

  // Trade Ticket: Vice-Versa USD <-> Units Swap
  const primaryInp = container.querySelector('#sd-primary-input');
  container.querySelector('#btn-sd-swap-unit')?.addEventListener('click', () => {
    haptic(8);
    const { usd, shares } = computeTicketValues(container);
    sd.inputMode = sd.inputMode === 'usd' ? 'units' : 'usd';
    if (primaryInp) {
      if (sd.inputMode === 'units') {
        primaryInp.value = shares > 0 ? fmtShares(shares) : '';
      } else {
        primaryInp.value = usd > 0 ? usd.toFixed(2) : '';
      }
    }
    refreshTicketUI(container);
  });

  // Live Input Sync inside Ticket
  [primaryInp, container.querySelector('#sd-limit-input'), container.querySelector('#sd-tp-input'), container.querySelector('#sd-sl-input')].forEach(
    (inp) => {
      inp?.addEventListener('input', () => {
        sanitizeDecimalInput(inp);
        if (inp === primaryInp) {
          container.querySelectorAll('.sd-pct-chip').forEach((c) => c.classList.remove('active'));
        }
        container.querySelector('#sd-order-msg').textContent = '';
        refreshTicketUI(container);
      });
    }
  );

  // Allocation Quick Chips (25%, 50%, 75%, MAX)
  container.querySelectorAll('.sd-pct-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (!sd.stock) return;
      haptic(8);
      const pct = Number(chip.dataset.pct || 0) / 100;
      const execPrice = getEffectiveOrderPrice(container);
      if (execPrice <= 0) return;

      container.querySelectorAll('.sd-pct-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });

      if (sd.side === 'buy') {
        const cash = Number(sd.profile?.cash_balance || 0);
        const allocUsd = Math.floor(cash * pct * 100) / 100;
        primaryInp.value =
          sd.inputMode === 'usd'
            ? (allocUsd > 0 ? allocUsd.toFixed(2) : '')
            : (allocUsd > 0 ? fmtShares(allocUsd / execPrice) : '');
      } else {
        const held = Number(sd.holding?.quantity || 0);
        const allocShares = pct >= 1 ? held : Number((held * pct).toFixed(4));
        primaryInp.value =
          sd.inputMode === 'units'
            ? (allocShares > 0 ? fmtShares(allocShares) : '')
            : (allocShares > 0 ? (allocShares * execPrice).toFixed(2) : '');
      }

      refreshTicketUI(container);
    });
  });

  // Auto Exits Switch (TP / SL)
  container.querySelector('#btn-sd-exits-toggle')?.addEventListener('click', () => {
    haptic(8);
    sd.exitsEnabled = !sd.exitsEnabled;
    if (sd.exitsEnabled && sd.stock) {
      const base = getEffectiveOrderPrice(container) || sd.stock.price;
      const tpInp = container.querySelector('#sd-tp-input');
      const slInp = container.querySelector('#sd-sl-input');
      if (tpInp && !tpInp.value) tpInp.value = fmtPrice(base * 1.15);
      if (slInp && !slInp.value) slInp.value = fmtPrice(base * 0.9);
    }
    refreshTicketUI(container);
  });

  // TP / SL Percentage Preset Chips
  container.querySelectorAll('[data-tp-pct]').forEach((chip) => {
    chip.addEventListener('click', () => {
      haptic(6);
      const base = getEffectiveOrderPrice(container);
      const mult = 1 + Number(chip.dataset.tpPct) / 100;
      container.querySelector('#sd-tp-input').value = fmtPrice(base * mult);
      container.querySelectorAll('[data-tp-pct]').forEach((c) => c.classList.toggle('active', c === chip));
      refreshTicketUI(container);
    });
  });

  container.querySelectorAll('[data-sl-pct]').forEach((chip) => {
    chip.addEventListener('click', () => {
      haptic(6);
      const base = getEffectiveOrderPrice(container);
      const mult = 1 - Number(chip.dataset.slPct) / 100;
      container.querySelector('#sd-sl-input').value = fmtPrice(Math.max(0.5, base * mult));
      container.querySelectorAll('[data-sl-pct]').forEach((c) => c.classList.toggle('active', c === chip));
      refreshTicketUI(container);
    });
  });

  // Trade Ticket Submit
  container.querySelector('#sd-order-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!sd.stock || !sd.profile || sd.submitting) return;

    const msgEl = container.querySelector('#sd-order-msg');
    const submitBtn = container.querySelector('#btn-sd-submit-order');
    const { execPrice, usd, shares } = computeTicketValues(container);

    const cash = Number(sd.profile.cash_balance || 0);
    const held = Number(sd.holding?.quantity || 0);

    const tpPrice = sd.exitsEnabled ? parseCleanNum(container.querySelector('#sd-tp-input')?.value) : 0;
    const slPrice = sd.exitsEnabled ? parseCleanNum(container.querySelector('#sd-sl-input')?.value) : 0;

    // Allow arming TP/SL exits directly on existing shares if amount is blank
    if (shares <= 0 && sd.exitsEnabled && held > 0 && (tpPrice > 0 || slPrice > 0)) {
      if (tpPrice > 0 && tpPrice <= sd.stock.price) {
        msgEl.className = 'sd-order-msg error';
        msgEl.textContent = 'Take Profit must be above current price.';
        return;
      }
      if (slPrice > 0 && slPrice >= sd.stock.price) {
        msgEl.className = 'sd-order-msg error';
        msgEl.textContent = 'Stop Loss must be below current price.';
        return;
      }
      if (tpPrice > 0) {
        sd.exits.push({
          id: `ex-tp-${Date.now()}`,
          stockId: sd.stock.id,
          type: 'TP',
          price: Number(tpPrice.toFixed(2)),
          shares: held,
          createdAt: Date.now()
        });
      }
      if (slPrice > 0) {
        sd.exits.push({
          id: `ex-sl-${Date.now() + 1}`,
          stockId: sd.stock.id,
          type: 'SL',
          price: Number(slPrice.toFixed(2)),
          shares: held,
          createdAt: Date.now()
        });
      }
      saveExits(sd.profile.id, sd.stock.id, sd.exits);
      renderPositionCard(container);
      syncChartExitLines();
      closeTradeModal(container);
      showSdToast(`Armed TP/SL exits for $${sd.stock.ticker}`);
      return;
    }

    if (usd < 1 || shares <= 0) {
      msgEl.className = 'sd-order-msg error';
      msgEl.textContent = 'Enter at least $1.00 or a valid share count.';
      return;
    }

    if (sd.side === 'buy' && usd > cash + 0.005) {
      msgEl.className = 'sd-order-msg error';
      msgEl.textContent = 'Insufficient buying power.';
      return;
    }

    if (sd.side === 'sell' && shares > held + 0.0005) {
      msgEl.className = 'sd-order-msg error';
      msgEl.textContent = `You only hold ${fmtShares(held)} shares.`;
      return;
    }

    if (sd.side === 'buy' && sd.exitsEnabled) {
      if (tpPrice > 0 && tpPrice <= execPrice) {
        msgEl.className = 'sd-order-msg error';
        msgEl.textContent = 'Take Profit must be higher than entry price.';
        return;
      }
      if (slPrice > 0 && slPrice >= execPrice) {
        msgEl.className = 'sd-order-msg error';
        msgEl.textContent = 'Stop Loss must be lower than entry price.';
        return;
      }
    }

    // If Limit price isn't met yet on a Sell order, arm it cleanly as a TP/SL auto-exit
    if (sd.orderType === 'limit' && sd.side === 'sell' && execPrice !== sd.stock.price) {
      const exitType = execPrice > sd.stock.price ? 'TP' : 'SL';
      sd.exits.push({
        id: `ex-lim-${Date.now()}`,
        stockId: sd.stock.id,
        type: exitType,
        price: Number(execPrice.toFixed(2)),
        shares: Math.min(held, shares),
        createdAt: Date.now()
      });
      saveExits(sd.profile.id, sd.stock.id, sd.exits);
      renderPositionCard(container);
      syncChartExitLines();
      closeTradeModal(container);
      showSdToast(`Limit Sell (${exitType}) armed at ${fmtCash(execPrice)}`);
      return;
    }

    sd.submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Executing...';

    try {
      await executeOrder(container, {
        side: sd.side,
        shares: sd.side === 'sell' ? Math.min(held, shares) : shares,
        price: execPrice,
        tpPrice: sd.side === 'buy' ? tpPrice : 0,
        slPrice: sd.side === 'buy' ? slPrice : 0
      });
      haptic(14);
      closeTradeModal(container);
      showSdToast(
        `${sd.side === 'buy' ? 'Bought' : 'Sold'} ${fmtShares(shares)} $${sd.stock.ticker} @ ${fmtCash(execPrice)}`
      );
    } catch (err) {
      msgEl.className = 'sd-order-msg error';
      msgEl.textContent = err?.message || 'Order failed.';
    } finally {
      sd.submitting = false;
      submitBtn.disabled = false;
      refreshTicketUI(container);
    }
  });

  if (!escapeBound) {
    escapeBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sd.ticketOpen && detailContainer) {
        closeTradeModal(detailContainer);
      }
    });
  }
}

/* ---------------------------------------------------------
   Public Mount & Unmount Entry Points (Called by js/market.js)
   --------------------------------------------------------- */
export async function mountStockDetail(container, stock, context = {}) {
  detailContainer = container;
  detailContext = context;

  if (!pageHtmlCache) {
    const res = await fetch('pages/stock-detail.html');
    if (!res.ok) throw new Error('Failed to load pages/stock-detail.html');
    pageHtmlCache = await res.text();
  }

  if (!container.querySelector('#sd-page')) {
    container.innerHTML = pageHtmlCache;
    bindDetailEvents(container);
  }

  sd.stock = { ...stock };
  sd.profile = context.profile ? { ...context.profile } : null;
  sd.holding = context.holding ? { ...context.holding } : null;
  sd.isSaved = Boolean(context.isSaved);
  sd.isDemoMode = context.isDemoMode !== false;
  sd.exits = loadExits(sd.profile?.id, stock.id);
  sd.tape = buildDemoTape(stock);
  sd.tapeFilter = 'all';

  // Reset UI toggles for clean entry
  closeTradeModal(container);
  container.querySelector('#sd-opts-tray')?.classList.add('hidden');
  container.querySelector('#btn-sd-chart-opts')?.setAttribute('aria-expanded', 'false');
  container.querySelectorAll('.sd-seg-mini-btn').forEach((b) => {
    const active = b.dataset.tape === 'all';
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });

  renderHeaderAndButtons(container);
  renderPositionCard(container);
  renderOrderTape(container);
  await renderChart(container);
}

export function unmountStockDetail() {
  destroyChart();
  sd.stock = null;
  sd.ticketOpen = false;
}
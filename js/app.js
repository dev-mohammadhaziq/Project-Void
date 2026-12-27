import { sb } from './supabase.js';
import {
  bindLoginEvents,
  showAuthView,
  showOnboardingView,
  openEditProfileModal
} from './login.js';

const screens = {
  splash: document.getElementById('screen-splash'),
  auth: document.getElementById('screen-auth'),
  app: document.getElementById('screen-app')
};

const modalRoot = document.getElementById('modal-root');
const pageCache = new Map();

let authPagePromise = null;
let currentProfile = null;
let activeScreen = 'splash';
let activeAuthView = null;
let routeQueue = Promise.resolve();

// Reusable 0ms page loader (caches separate pages/*.html files in memory)
export async function loadPage(path, container) {
  if (!pageCache.has(path)) {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`Failed to load ${path}`);
    pageCache.set(path, await res.text());
  }
  container.innerHTML = pageCache.get(path);
}

function showScreen(name) {
  activeScreen = name;
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle('active', key === name);
  });
}

// Single-flight loader: prevents concurrent boot events from injecting HTML twice
function ensureLoginPageLoaded() {
  if (!authPagePromise) {
    authPagePromise = (async () => {
      await loadPage('pages/login.html', screens.auth);
      if (!screens.auth.querySelector('#auth-form')) {
        throw new Error('pages/login.html is empty or not found.');
      }
      bindLoginEvents(screens.auth);
    })().catch((err) => {
      authPagePromise = null;
      throw err;
    });
  }
  return authPagePromise;
}

function renderPlaceholderTabs(profile) {
  const tabs = {
    'tab-market': { title: 'Market Exchange', desc: `Signed in as ${profile.display_name} (@${profile.username}). Live charts plug in here.` },
    'tab-quests': { title: 'Side Quests', desc: 'Group bounties and proof voting plug in here.' },
    'tab-prompt': { title: 'Daily Prompt', desc: 'Today’s group prompt plugs in here.' },
    'tab-camera': { title: 'Disposable Camera', desc: 'Weekly Sunday film roll plugs in here.' },
    'tab-vault':  { title: 'Time Capsules', desc: 'Locked friend-group vault plugs in here.' }
  };

  Object.entries(tabs).forEach(([id, info]) => {
    const panel = document.getElementById(id);
    if (!panel.dataset.mounted) {
      panel.innerHTML = `
        <div class="card">
          <h3 style="margin-bottom:8px;">${info.title}</h3>
          <p class="muted" id="${id}-desc">${info.desc}</p>
        </div>
      `;
      panel.dataset.mounted = '1';
    }
  });

  const marketDesc = document.getElementById('tab-market-desc');
  if (marketDesc) {
    marketDesc.textContent = `Signed in as ${profile.display_name} (@${profile.username}). Live charts plug in here.`; } }  function updateProfileUI(profile) { currentProfile = profile; document.getElementById('hdr-cash').textContent = `$${Number(profile.cash_balance).toLocaleString()}`;
  renderPlaceholderTabs(profile);
}

function enterApp(profile) {
  activeAuthView = null;
  updateProfileUI(profile);
  showScreen('app');
}

async function routeUser(session) {
  if (!session) {
    currentProfile = null;
    await ensureLoginPageLoaded();

    // Avoid redundant re-mount if login screen is already active
    if (activeScreen === 'auth' && activeAuthView === 'login') return;

    // Show auth screen FIRST so Google button measures real container width
    showScreen('auth');
    activeAuthView = 'login';
    showAuthView(screens.auth);
    return;
  }

  if (currentProfile && currentProfile.id === session.user.id) return;

  const { data: profile, error } = await sb
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .maybeSingle();

  if (error) {
    console.error('Profile load error:', error);
    await ensureLoginPageLoaded();
    showScreen('auth');
    activeAuthView = 'login';
    showAuthView(screens.auth);
    return;
  }

  if (!profile) {
    await ensureLoginPageLoaded();
    showScreen('auth');
    activeAuthView = 'onboarding';
    showOnboardingView(screens.auth, session.user, enterApp);
  } else {
    enterApp(profile);
  }
}

// Instant 0ms tab switcher
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (navigator.vibrate) navigator.vibrate(10);
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

document.getElementById('btn-edit-profile').addEventListener('click', () => {
  if (currentProfile) openEditProfileModal(modalRoot, currentProfile, updateProfileUI);
});

document.getElementById('btn-logout').addEventListener('click', async () => {
  localStorage.removeItem('void_ephemeral');
  await sb.auth.signOut();
});

function showBootError(err) {
  const el = document.querySelector('#screen-splash .splash-mark');
  if (el) {
    el.innerHTML = `<div style="color:#e11d48;text-align:center;padding:20px;max-width:320px;">
      <strong>Boot error:</strong><br>${err?.message || err}
    </div>`;
  }
}

// Serialize all route calls so overlapping auth events never race
function safeRoute(session) {
  routeQueue = routeQueue
    .then(() => routeUser(session))
    .catch((err) => {
      console.error(err);
      showBootError(err);
    });
  return routeQueue;
}

async function boot() {
  try {
    if (localStorage.getItem('void_ephemeral') === '1' && !sessionStorage.getItem('void_alive')) {
      localStorage.removeItem('void_ephemeral');
      await sb.auth.signOut();
    }

    sb.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => safeRoute(session), 0);
    });

    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    await safeRoute(data.session);
  } catch (err) {
    console.error(err);
    showBootError(err);
  }
}

boot();
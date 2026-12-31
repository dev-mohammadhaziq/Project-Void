import { sb } from './supabase.js';
import {
  bindLoginEvents,
  showAuthView,
  showOnboardingView
} from './login.js';
import {
  bindHomeEvents,
  renderHomeProfile
} from './home.js';
import {
  bindMarketEvents,
  renderMarket
} from './market.js';

const screens = {
  splash: document.getElementById('screen-splash'),
  auth: document.getElementById('screen-auth'),
  app: document.getElementById('screen-app')
};

const tabStage = document.getElementById('tab-stage');
const homePanel = document.getElementById('tab-home');
const marketPanel = document.getElementById('tab-market');
const pageCache = new Map();

let authPagePromise = null;
let homePagePromise = null;
let marketPagePromise = null;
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

function switchTab(tabId) {
  const targetPanel = document.getElementById(tabId);
  if (!targetPanel) return;

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === tabId);
  });

  if (tabStage) tabStage.scrollTop = 0;

  if (tabId === 'tab-market' && currentProfile) {
    ensureMarketPageLoaded()
      .then(() => renderMarket(marketPanel, currentProfile))
      .catch((err) => console.error(err));
  }
}

async function handleLogout() {
  await sb.auth.signOut();
}

function handleProfileUpdated(updatedProfile) {
  currentProfile = updatedProfile;
  if (marketPanel?.querySelector('#mkt-page')) {
    renderMarket(marketPanel, updatedProfile);
  }
}

// Single-flight loader for pages/login.html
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

// Single-flight loader for pages/home.html
function ensureHomePageLoaded() {
  if (!homePagePromise) {
    homePagePromise = (async () => {
      await loadPage('pages/home.html', homePanel);
      if (!homePanel.querySelector('#home-page')) {
        throw new Error('pages/home.html is empty or not found.');
      }
      bindHomeEvents(homePanel, {
        onNavigate: switchTab,
        onProfileUpdated: handleProfileUpdated,
        onLogout: handleLogout
      });
    })().catch((err) => {
      homePagePromise = null;
      throw err;
    });
  }
  return homePagePromise;
}

// Single-flight loader for pages/market.html
function ensureMarketPageLoaded() {
  if (!marketPagePromise) {
    marketPagePromise = (async () => {
      await loadPage('pages/market.html', marketPanel);
      if (!marketPanel.querySelector('#mkt-page')) {
        throw new Error('pages/market.html is empty or not found.');
      }
      bindMarketEvents(marketPanel, {
        onBack: () => switchTab('tab-home'),
        onProfileUpdated: (updatedProfile) => {
          currentProfile = updatedProfile;
          renderHomeProfile(homePanel, updatedProfile);
        }
      });
    })().catch((err) => {
      marketPagePromise = null;
      throw err;
    });
  }
  return marketPagePromise;
}

// Temporary cards for tabs we haven't built yet
function renderPlaceholderTabs() {
  const tabs = {
    'tab-quests': {
      badge: 'Side Quests',
      title: 'Group Bounties',
      desc: 'Post challenges, submit proof, and vote to award Void cash bounties.'
    },
    'tab-prompt': {
      badge: 'Daily Prompt',
      title: 'Today’s Drop',
      desc: 'Answer the daily prompt to unlock everyone else’s responses.'
    },
    'tab-camera': {
      badge: 'Film Roll',
      title: 'Disposable Camera',
      desc: 'Snap moments through the week — the shared roll develops every Sunday.'
    },
    'tab-vault': {
      badge: 'Time Capsules',
      title: 'Locked Group Vault',
      desc: 'Seal predictions and memories that unlock together on a future date.'
    }
  };

  Object.entries(tabs).forEach(([id, info]) => {
    const panel = document.getElementById(id);
    if (!panel) return;

    if (!panel.dataset.mounted) {
      panel.innerHTML = `
        <div class="subpage-wrap">
          <button type="button" class="subpage-back" data-go-home>← Back to Home</button>
          <div class="subpage-card">
            <span class="subpage-badge">${info.badge}</span>
            <h2>${info.title}</h2>
            <p id="${id}-desc">${info.desc}</p>
          </div>
        </div>
      `;
      panel.dataset.mounted = '1';
    }
  });
}

async function enterApp(profile) {
  activeAuthView = null;
  currentProfile = profile;

  await ensureHomePageLoaded();
  renderHomeProfile(homePanel, profile);
  renderPlaceholderTabs();
  switchTab('tab-home');
  showScreen('app');
}

async function routeUser(session) {
  if (!session) {
    currentProfile = null;
    await ensureLoginPageLoaded();

    if (activeScreen === 'auth' && activeAuthView === 'login') return;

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
    showOnboardingView(screens.auth, session.user, (newProfile) => {
      enterApp(newProfile).catch((err) => {
        console.error(err);
        showBootError(err);
      });
    });
  } else {
    await enterApp(profile);
  }
}

// Instant 0ms bottom-nav switcher
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (navigator.vibrate) navigator.vibrate(10);
    switchTab(btn.dataset.tab);
  });
});

// Delegated "Back to Home" button on placeholder tabs
tabStage?.addEventListener('click', (e) => {
  if (e.target.closest('[data-go-home]')) {
    if (navigator.vibrate) navigator.vibrate(8);
    switchTab('tab-home');
  }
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
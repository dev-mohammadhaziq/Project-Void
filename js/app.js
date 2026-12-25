import { sb } from './supabase.js';
import { renderAuthScreen, renderOnboardingScreen, openEditProfileModal } from './views/auth.js';

const screens = {
  splash: document.getElementById('screen-splash'),
  auth: document.getElementById('screen-auth'),
  onboarding: document.getElementById('screen-onboarding'),
  app: document.getElementById('screen-app')
};

const modalProfile = document.getElementById('modal-profile');
let currentProfile = null;

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle('active', key === name);
  });
}

function updateProfileUI(profile) {
  currentProfile = profile;
  document.getElementById('home-name').textContent = profile.display_name;
  document.getElementById('home-handle').textContent = `@${profile.username}`;
  document.getElementById('hdr-cash').textContent = `$${Number(profile.cash_balance).toLocaleString()}`;
}

function enterApp(profile) {
  updateProfileUI(profile);
  showScreen('app');
}

async function routeUser(session) {
  if (!session) {
    currentProfile = null;
    renderAuthScreen(screens.auth);
    showScreen('auth');
    return;
  }

  if (currentProfile && currentProfile.id === session.user.id) return;

  const { data: profile } = await sb
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .maybeSingle();

  if (!profile) {
    renderOnboardingScreen(screens.onboarding, session.user, enterApp);
    showScreen('onboarding');
  } else {
    enterApp(profile);
  }
}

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
  if (currentProfile) openEditProfileModal(modalProfile, currentProfile, updateProfileUI);
});

document.getElementById('btn-logout').addEventListener('click', async () => {
  await sb.auth.signOut();
});

sb.auth.onAuthStateChange((_event, session) => {
  setTimeout(() => routeUser(session), 0);
});
import { sb } from './supabase.js';

const GOOGLE_CLIENT_ID = '429874784825-qf0nsce4ceruu7i5q9j79hhg0d08kml3.apps.googleusercontent.com';
const USER_REGEX = /^[a-z0-9_]{3,16}$/;

const EYE_OPEN_SVG = `
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"></path>
    <circle cx="12" cy="12" r="3"></circle>
  </svg>
`;

const EYE_OFF_SVG = `
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94"></path>
    <path d="M9.9 4.24A10.94 10.94 0 0 1 12 5c7 0 11 7 11 7a21.8 21.8 0 0 1-3.17 4.49"></path>
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"></path>
    <line x1="1" y1="1" x2="23" y2="23"></line>
  </svg>
`;

let authMode = 'login';
let activeUser = null;
let onProfileDone = null;
let currentRawNonce = null;
let googleMountSeq = 0;

async function createNoncePair() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const rawNonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
  const hashedNonce = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  return { rawNonce, hashedNonce };
}

function ensureGsiLoaded(forceReload = false, timeoutMs = 10000) {
  if (window.google?.accounts?.id) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      resolve(ok);
    };

    let script = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    const needsFreshScript =
      forceReload ||
      !script ||
      script.dataset.failed === '1' ||
      document.readyState === 'complete';

    if (needsFreshScript) {
      if (script) script.remove();
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    script.addEventListener('load', () => {
      if (window.google?.accounts?.id) finish(true);
    }, { once: true });

    script.addEventListener('error', () => {
      script.dataset.failed = '1';
      finish(false);
    }, { once: true });

    const pollTimer = setInterval(() => {
      if (window.google?.accounts?.id) finish(true);
    }, 100);

    const timeoutTimer = setTimeout(() => {
      finish(Boolean(window.google?.accounts?.id));
    }, timeoutMs);
  });
}

function attachUsernameChecker(inputEl, msgEl, currentUsername = null) {
  let timer = null;
  inputEl.addEventListener('input', () => {
    clearTimeout(timer);
    const val = inputEl.value.toLowerCase().trim();
    inputEl.value = val;

    if (currentUsername && val === currentUsername) {
      msgEl.className = 'status-msg ok';
      msgEl.textContent = 'Current username';
      return;
    }

    if (!USER_REGEX.test(val)) {
      msgEl.className = 'status-msg error';
      msgEl.textContent = 'Use 3–16 lowercase letters, numbers, or _';
      return;
    }

    msgEl.className = 'status-msg';
    msgEl.textContent = 'Checking availability...';
    timer = setTimeout(async () => {
      const { data: available } = await sb.rpc('is_username_available', { p_username: val });
      msgEl.className = available ? 'status-msg ok' : 'status-msg error';
      msgEl.textContent = available ? `@${val} is available` : `@${val} is already taken`;
    }, 350);
  });
}

async function mountGoogleButton(container, forceReload = false) {
  const wrap = container.querySelector('#google-btn-wrap');
  const msg = container.querySelector('#auth-msg');
  if (!wrap) return;

  const seq = ++googleMountSeq;

  // crypto.subtle requires HTTPS or localhost
  if (!window.crypto?.subtle) {
    wrap.innerHTML = `<span class="muted" style="font-size:0.82rem;">Google Sign-In activates on your live HTTPS link</span>`;
    return;
  }

  wrap.innerHTML = `<span class="muted" style="font-size:0.84rem;">Loading Google Sign-In...</span>`;

  const loaded = await ensureGsiLoaded(forceReload);
  if (seq !== googleMountSeq) return;

  if (!loaded || !window.google?.accounts?.id) {
    const reason = navigator.onLine
      ? 'Google Sign-In blocked or slow —'
      : 'Offline —';
    wrap.innerHTML = `
      <span class="muted" style="font-size:0.84rem;">
        ${reason} <button type="button" id="btn-retry-google" class="link-btn">Retry</button>
      </span>
    `;
    const retryBtn = wrap.querySelector('#btn-retry-google');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => mountGoogleButton(container, true));
    }
    return;
  }

  const { rawNonce, hashedNonce } = await createNoncePair();
  if (seq !== googleMountSeq) return;
  currentRawNonce = rawNonce;

  window.google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: hashedNonce,
    use_fedcm_for_prompt: true,
    callback: async (response) => {
      msg.className = 'status-msg';
      msg.textContent = 'Signing in with Google...';
      try {
        localStorage.removeItem('void_ephemeral');
        const { error } = await sb.auth.signInWithIdToken({
          provider: 'google',
          token: response.credential,
          nonce: currentRawNonce
        });
        if (error) throw error;
      } catch (err) {
        msg.className = 'status-msg error';
        msg.textContent = err.message || 'Google sign-in failed.';
      }
    }
  });

  wrap.innerHTML = '';
  const btnWidth = Math.min(Math.max(Math.floor(wrap.clientWidth || 320), 240), 360);
  window.google.accounts.id.renderButton(wrap, {
    theme: 'outline',
    size: 'large',
    shape: 'pill',
    text: 'continue_with',
    logo_alignment: 'center',
    width: btnWidth
  });
}

function setPasswordVisibility(inpPass, btnTogglePass, show) {
  inpPass.type = show ? 'text' : 'password';
  btnTogglePass.classList.toggle('active', show);
  btnTogglePass.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  btnTogglePass.setAttribute('aria-pressed', String(show));
  btnTogglePass.innerHTML = show ? EYE_OFF_SVG : EYE_OPEN_SVG;
}

export function bindLoginEvents(container) {
  const authForm = container.querySelector('#auth-form');
  if (!authForm || authForm.dataset.bound === '1') return;
  authForm.dataset.bound = '1';

  const heading = container.querySelector('#auth-heading');
  const switchText = container.querySelector('#auth-switch-text');
  const btnToggleMode = container.querySelector('#btn-toggle-mode');
  const lblId = container.querySelector('#lbl-id');
  const inpId = container.querySelector('#inp-id');
  const inpPass = container.querySelector('#inp-pass');
  const btnTogglePass = container.querySelector('#btn-toggle-pass');
  const rememberRow = container.querySelector('.remember-row');
  const chkRemember = container.querySelector('#chk-remember');
  const authMsg = container.querySelector('#auth-msg');
  const btnAuthSubmit = container.querySelector('#btn-auth-submit');

  // Toggle between Sign in and Join now
  btnToggleMode.addEventListener('click', () => {
    authMode = authMode === 'login' ? 'signup' : 'login';
    authMsg.className = 'status-msg';
    authMsg.textContent = '';

    if (authMode === 'login') {
      heading.textContent = 'Sign in';
      switchText.textContent = 'New to Void?';
      btnToggleMode.textContent = 'Join now';
      lblId.textContent = 'Username or email';
      inpId.type = 'text';
      inpId.autocomplete = 'username';
      inpId.placeholder = 'username or you@email.com';
      inpPass.autocomplete = 'current-password';
      btnAuthSubmit.textContent = 'Sign in';
      rememberRow.classList.remove('hidden');
    } else {
      heading.textContent = 'Create account';
      switchText.textContent = 'Already have an account?';
      btnToggleMode.textContent = 'Sign in';
      lblId.textContent = 'Email address';
      inpId.type = 'email';
      inpId.autocomplete = 'email';
      inpId.placeholder = 'you@email.com';
      inpPass.autocomplete = 'new-password';
      btnAuthSubmit.textContent = 'Join now';
      rememberRow.classList.add('hidden');
    }
  });

  // Show / Hide password eye button
  btnTogglePass.addEventListener('click', () => {
    setPasswordVisibility(inpPass, btnTogglePass, inpPass.type === 'password');
  });

  // Email / Username Sign In & Sign Up
  authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const identifier = inpId.value.trim();
    const password = inpPass.value;

    if (!identifier) {
      authMsg.className = 'status-msg error';
      authMsg.textContent = authMode === 'signup' ? 'Enter your email address.' : 'Enter your username or email.';
      return;
    }
    if (authMode === 'signup' && !identifier.includes('@')) {
      authMsg.className = 'status-msg error';
      authMsg.textContent = 'Enter a valid email address.';
      return;
    }
    if (password.length < 6) {
      authMsg.className = 'status-msg error';
      authMsg.textContent = 'Password must be at least 6 characters.';
      return;
    }

    authMsg.className = 'status-msg';
    authMsg.textContent = authMode === 'signup' ? 'Creating account...' : 'Signing in...';
    btnAuthSubmit.disabled = true;

    try {
      if (authMode === 'signup') {
        localStorage.removeItem('void_ephemeral');
        const { data, error } = await sb.auth.signUp({ email: identifier, password });
        if (error) throw error;
        if (!data.session) {
          authMsg.className = 'status-msg ok';
          authMsg.textContent = 'Account created! Check your email to confirm.';
        }
      } else {
        let email = identifier;
        if (!identifier.includes('@')) {
          const cleanUsername = identifier.replace(/^@/, '').toLowerCase();
          const { data: found, error: rpcErr } = await sb.rpc('get_email_by_username', {
            p_username: cleanUsername
          });
          if (rpcErr || !found) throw new Error('Username not found.');
          email = found;
        }

        if (chkRemember.checked) {
          localStorage.removeItem('void_ephemeral');
        } else {
          localStorage.setItem('void_ephemeral', '1');
          sessionStorage.setItem('void_alive', '1');
        }

        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) {
      authMsg.className = 'status-msg error';
      authMsg.textContent = err.message || 'Authentication failed.';
    } finally {
      btnAuthSubmit.disabled = false;
    }
  });

  // First-time Onboarding Profile Form
  const inpName = container.querySelector('#inp-name');
  const inpUser = container.querySelector('#inp-username');
  const checkMsg = container.querySelector('#user-check');
  const btnSave = container.querySelector('#btn-save-profile');

  attachUsernameChecker(inpUser, checkMsg);

  container.querySelector('#btn-onboard-logout').addEventListener('click', async () => {
    localStorage.removeItem('void_ephemeral');
    await sb.auth.signOut();
  });

  container.querySelector('#onboarding-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeUser) return;

    const displayName = inpName.value.trim();
    const username = inpUser.value.toLowerCase().trim();

    if (!displayName) {
      checkMsg.className = 'status-msg error';
      checkMsg.textContent = 'Enter a display name.';
      return;
    }
    if (!USER_REGEX.test(username)) {
      checkMsg.className = 'status-msg error';
      checkMsg.textContent = 'Use 3–16 lowercase letters, numbers, or _.';
      return;
    }

    btnSave.disabled = true;
    checkMsg.className = 'status-msg';
    checkMsg.textContent = 'Creating your profile...';

    const { data, error } = await sb
      .from('profiles')
      .insert({ id: activeUser.id, display_name: displayName, username })
      .select()
      .single();

    if (error) {
      checkMsg.className = 'status-msg error';
      checkMsg.textContent = error.code === '23505' ? 'Username already taken.' : error.message;
      btnSave.disabled = false;
      return;
    }

    btnSave.disabled = false;
    if (onProfileDone) onProfileDone(data);
  });
}

export function showAuthView(container) {
  container.querySelector('#view-auth').classList.remove('hidden');
  container.querySelector('#view-onboarding').classList.add('hidden');

  const authMsg = container.querySelector('#auth-msg');
  const inpPass = container.querySelector('#inp-pass');
  const btnTogglePass = container.querySelector('#btn-toggle-pass');

  authMsg.className = 'status-msg';
  authMsg.textContent = '';
  inpPass.value = '';
  setPasswordVisibility(inpPass, btnTogglePass, false);

  mountGoogleButton(container);
}

export function showOnboardingView(container, user, onComplete) {
  activeUser = user;
  onProfileDone = onComplete;

  container.querySelector('#view-auth').classList.add('hidden');
  container.querySelector('#view-onboarding').classList.remove('hidden');

  const inpName = container.querySelector('#inp-name');
  const inpUser = container.querySelector('#inp-username');
  const checkMsg = container.querySelector('#user-check');

  inpName.value = user.user_metadata?.full_name || '';
  inpUser.value = '';
  checkMsg.className = 'status-msg';
  checkMsg.textContent = '';
}

export function openEditProfileModal(modalRoot, profile, onUpdated) {
  modalRoot.innerHTML = `
    <div class="auth-shell">
      <div class="auth-card">
        <h2 class="auth-title" style="font-size:1.4rem;">Edit profile</h2>
        <p class="auth-sub">Your changes sync everywhere across Void.</p>

        <form id="edit-profile-form" novalidate>
          <div class="field">
            <label for="edit-name">Display name</label>
            <input id="edit-name" type="text" maxlength="24" required />
          </div>
          <div class="field">
            <label for="edit-username">Username</label>
            <input id="edit-username" type="text" minlength="3" maxlength="16" required />
          </div>
          <div id="edit-msg" class="status-msg"></div>
          <button type="submit" id="btn-update-profile" class="btn-pill-primary">Save changes</button>
          <button type="button" id="btn-cancel-edit" class="btn-pill-ghost">Cancel</button>
        </form>
      </div>
    </div>
  `;

  const inpName = modalRoot.querySelector('#edit-name');
  const inpUser = modalRoot.querySelector('#edit-username');
  const msg = modalRoot.querySelector('#edit-msg');
  const btnSave = modalRoot.querySelector('#btn-update-profile');

  inpName.value = profile.display_name;
  inpUser.value = profile.username;
  attachUsernameChecker(inpUser, msg, profile.username);

  modalRoot.classList.remove('hidden');

  const onBackdropClick = (e) => {
    if (e.target === modalRoot) closeModal();
  };

  const closeModal = () => {
    modalRoot.removeEventListener('click', onBackdropClick);
    modalRoot.classList.add('hidden');
  };

  modalRoot.querySelector('#btn-cancel-edit').addEventListener('click', closeModal);
  modalRoot.addEventListener('click', onBackdropClick);

  modalRoot.querySelector('#edit-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const displayName = inpName.value.trim();
    const username = inpUser.value.toLowerCase().trim();

    if (!displayName || !USER_REGEX.test(username)) {
      msg.className = 'status-msg error';
      msg.textContent = 'Check your display name and username format.';
      return;
    }

    btnSave.disabled = true;
    msg.className = 'status-msg';
    msg.textContent = 'Saving...';

    const { data, error } = await sb
      .from('profiles')
      .update({ display_name: displayName, username })
      .eq('id', profile.id)
      .select()
      .single();

    if (error) {
      msg.className = 'status-msg error';
      msg.textContent = error.code === '23505' ? 'Username already taken.' : error.message;
      btnSave.disabled = false;
      return;
    }

    closeModal();
    onUpdated(data);
  });
}
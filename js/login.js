import { sb } from './supabase.js';

const GOOGLE_CLIENT_ID = '429874784825-qf0nsce4ceruu7i5q9j79hhg0d08kml3.apps.googleusercontent.com';
const USER_REGEX = /^[a-z0-9_]{3,16}$/;

let isBound = false;
let authMode = 'login';
let activeUser = null;
let onProfileDone = null;
let currentRawNonce = null;

async function createNoncePair() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const rawNonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
  const hashedNonce = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  return { rawNonce, hashedNonce };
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

async function mountGoogleButton(container) {
  const wrap = container.querySelector('#google-btn-wrap');
  const msg = container.querySelector('#auth-msg');
  if (!wrap) return;

  // crypto.subtle requires HTTPS or localhost (Google Sign-In works on your live GitHub Pages URL)
  if (!window.crypto?.subtle) {
    wrap.innerHTML = `<span class="muted" style="font-size:0.82rem;">Google Sign-In activates on your live HTTPS link</span>`;
    return;
  }

  let tries = 0;
  while (!window.google?.accounts?.id && tries < 25) {
    await new Promise((r) => setTimeout(r, 150));
    tries++;
  }

  if (!window.google?.accounts?.id) {
    wrap.innerHTML = `<span class="muted" style="font-size:0.82rem;">Google Sign-In unavailable offline</span>`;
    return;
  }

  const { rawNonce, hashedNonce } = await createNoncePair();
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

export function bindLoginEvents(container) {
  if (isBound) return;
  isBound = true;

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
    authMsg.textContent = '';

    if (authMode === 'login') {
      heading.textContent = 'Sign in';
      switchText.textContent = 'New to Project Void?';
      btnToggleMode.textContent = 'Join now';
      lblId.textContent = 'Username or email';
      inpId.type = 'text';
      inpId.placeholder = 'username or you@email.com';
      btnAuthSubmit.textContent = 'Sign in';
      rememberRow.classList.remove('hidden');
    } else {
      heading.textContent = 'Create account';
      switchText.textContent = 'Already have an account?';
      btnToggleMode.textContent = 'Sign in';
      lblId.textContent = 'Email address';
      inpId.type = 'email';
      inpId.placeholder = 'you@email.com';
      btnAuthSubmit.textContent = 'Join now';
      rememberRow.classList.add('hidden');
    }
  });

  // Show / Hide password eye button
  btnTogglePass.addEventListener('click', () => {
    const isHidden = inpPass.type === 'password';
    inpPass.type = isHidden ? 'text' : 'password';
    btnTogglePass.classList.toggle('active', isHidden);
  });

  // Email / Username Sign In & Sign Up
  container.querySelector('#auth-form').addEventListener('submit', async (e) => {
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
        const { error } = await sb.auth.signUp({ email: identifier, password });
        if (error) throw error;
      } else {
        let email = identifier;
        if (!identifier.includes('@')) {
          const { data: found, error: rpcErr } = await sb.rpc('get_email_by_username', {
            p_username: identifier.replace(/^@/, '')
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
  container.querySelector('#auth-msg').textContent = '';
  container.querySelector('#inp-pass').value = '';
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
  checkMsg.textContent = '';
}

export function openEditProfileModal(modalRoot, profile, onUpdated) {
  modalRoot.innerHTML = `
    <div class="auth-shell">
      <div class="auth-card">
        <h2 class="auth-title" style="font-size:1.4rem;">Edit profile</h2>
        <p class="auth-sub">Your changes sync everywhere across Project Void.</p>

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

  const closeModal = () => modalRoot.classList.add('hidden');
  modalRoot.querySelector('#btn-cancel-edit').addEventListener('click', closeModal);
  modalRoot.addEventListener('click', (e) => {
    if (e.target === modalRoot) closeModal();
  }, { once: true });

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
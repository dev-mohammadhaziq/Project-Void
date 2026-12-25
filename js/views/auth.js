import { sb } from '../supabase.js';

const USER_REGEX = /^[a-z0-9_]{3,16}$/;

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
      msgEl.textContent = 'Use 3-16 lowercase letters, numbers, or _';
      return;
    }

    msgEl.className = 'status-msg';
    msgEl.textContent = 'Checking handle...';
    timer = setTimeout(async () => {
      const { data: available } = await sb.rpc('is_username_available', { p_username: val });
      msgEl.className = available ? 'status-msg ok' : 'status-msg error';
      msgEl.textContent = available ? `@${val} is available` : `@${val} is already taken`;
    }, 350);
  });
}

export function renderAuthScreen(container) {
  let mode = 'login';

  container.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <h2 class="auth-title">VOID<span style="color:var(--accent)">//ACCESS</span></h2>
        <p class="auth-sub">Sign in to trade, drop capsules, and claim bounties.</p>

        <div class="mode-tabs">
          <button class="mode-tab active" data-mode="login">LOG IN</button>
          <button class="mode-tab" data-mode="signup">SIGN UP</button>
        </div>

        <form id="auth-form">
          <div class="field">
            <label id="lbl-id" for="inp-id">Username or Email</label>
            <input id="inp-id" type="text" required placeholder="e.g. shadow_01 or you@mail.com" />
          </div>
          <div class="field">
            <label for="inp-pass">Password</label>
            <input id="inp-pass" type="password" minlength="6" required placeholder="At least 6 characters" />
          </div>
          <button type="submit" id="btn-auth-submit" class="btn-primary">ENTER TERMINAL</button>
        </form>

        <div class="divider">OR</div>
        <button id="btn-google" class="btn-google" type="button">Continue with Google</button>
        <div id="auth-msg" class="status-msg"></div>
      </div>
    </div>
  `;

  const tabs = container.querySelectorAll('.mode-tab');
  const lblId = container.querySelector('#lbl-id');
  const inpId = container.querySelector('#inp-id');
  const btn = container.querySelector('#btn-auth-submit');
  const msg = container.querySelector('#auth-msg');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      mode = tab.dataset.mode;
      tabs.forEach((t) => t.classList.toggle('active', t === tab));
      msg.textContent = '';
      if (mode === 'login') {
        lblId.textContent = 'Username or Email';
        inpId.type = 'text';
        inpId.placeholder = 'e.g. shadow_01 or you@mail.com';
        btn.textContent = 'ENTER TERMINAL';
      } else {
        lblId.textContent = 'Email Address';
        inpId.type = 'email';
        inpId.placeholder = 'you@mail.com';
        btn.textContent = 'CREATE ACCOUNT';
      }
    });
  });

  container.querySelector('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.className = 'status-msg';
    msg.textContent = 'Authenticating...';
    btn.disabled = true;

    const identifier = inpId.value.trim();
    const password = container.querySelector('#inp-pass').value;

    try {
      if (mode === 'signup') {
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
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) {
      msg.className = 'status-msg error';
      msg.textContent = err.message || 'Authentication failed.';
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('#btn-google').addEventListener('click', async () => {
    msg.className = 'status-msg';
    msg.textContent = 'Redirecting to Google...';
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname }
    });
    if (error) {
      msg.className = 'status-msg error';
      msg.textContent = error.message;
    }
  });
}

export function renderOnboardingScreen(container, user, onComplete) {
  container.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <h2 class="auth-title">CREATE IDENTITY</h2>
        <p class="auth-sub">Pick your name & handle. Starting cash: <strong style="color:var(--accent)">$10,000</strong>.</p>

        <form id="onboarding-form">
          <div class="field">
            <label for="inp-name">Display Name</label>
            <input id="inp-name" type="text" maxlength="24" required placeholder="How friends know you" />
          </div>
          <div class="field">
            <label for="inp-username">Unique Username</label>
            <input id="inp-username" type="text" minlength="3" maxlength="16" required placeholder="e.g. wolf_01" />
          </div>
          <div id="user-check" class="status-msg"></div>
          <button type="submit" id="btn-save-profile" class="btn-primary">ACTIVATE ACCOUNT</button>
        </form>
      </div>
    </div>
  `;

  const inpName = container.querySelector('#inp-name');
  const inpUser = container.querySelector('#inp-username');
  const checkMsg = container.querySelector('#user-check');
  const btnSave = container.querySelector('#btn-save-profile');

  inpName.value = user.user_metadata?.full_name || '';
  attachUsernameChecker(inpUser, checkMsg);

  container.querySelector('#onboarding-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const displayName = inpName.value.trim();
    const username = inpUser.value.toLowerCase().trim();

    if (!USER_REGEX.test(username)) {
      checkMsg.className = 'status-msg error';
      checkMsg.textContent = 'Invalid username format.';
      return;
    }

    btnSave.disabled = true;
    checkMsg.className = 'status-msg';
    checkMsg.textContent = 'Saving profile...';

    const { data, error } = await sb
      .from('profiles')
      .insert({ id: user.id, display_name: displayName, username })
      .select()
      .single();

    if (error) {
      checkMsg.className = 'status-msg error';
      checkMsg.textContent = error.code === '23505' ? 'Username already taken.' : error.message;
      btnSave.disabled = false;
      return;
    }

    onComplete(data);
  });
}

export function openEditProfileModal(modalEl, profile, onUpdated) {
  modalEl.innerHTML = `
    <div class="auth-card">
      <h2 class="auth-title">EDIT IDENTITY</h2>
      <p class="auth-sub">Changes save permanently across the whole app.</p>

      <form id="edit-profile-form">
        <div class="field">
          <label for="edit-name">Display Name</label>
          <input id="edit-name" type="text" maxlength="24" required />
        </div>
        <div class="field">
          <label for="edit-username">Username</label>
          <input id="edit-username" type="text" minlength="3" maxlength="16" required />
        </div>
        <div id="edit-msg" class="status-msg"></div>
        <button type="submit" id="btn-update-profile" class="btn-primary">SAVE CHANGES</button>
        <button type="button" id="btn-cancel-edit" class="btn-secondary">CANCEL</button>
      </form>
    </div>
  `;

  const inpName = modalEl.querySelector('#edit-name');
  const inpUser = modalEl.querySelector('#edit-username');
  const msg = modalEl.querySelector('#edit-msg');
  const btnSave = modalEl.querySelector('#btn-update-profile');

  inpName.value = profile.display_name;
  inpUser.value = profile.username;
  attachUsernameChecker(inpUser, msg, profile.username);

  modalEl.classList.remove('hidden');

  modalEl.querySelector('#btn-cancel-edit').addEventListener('click', () => {
    modalEl.classList.add('hidden');
  });

  modalEl.querySelector('#edit-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const displayName = inpName.value.trim();
    const username = inpUser.value.toLowerCase().trim();

    if (!USER_REGEX.test(username)) {
      msg.className = 'status-msg error';
      msg.textContent = 'Invalid username format.';
      return;
    }

    btnSave.disabled = true;
    msg.className = 'status-msg';
    msg.textContent = 'Updating...';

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

    modalEl.classList.add('hidden');
    onUpdated(data);
  });
}
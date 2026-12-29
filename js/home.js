import { sb } from './supabase.js';

const USER_REGEX = /^[a-z0-9_]{3,16}$/;
const MAX_AVATAR_FILE_BYTES = 10 * 1024 * 1024; // 10 MB raw upload cap
const AVATAR_SIZE = 256; // Saved as crisp 256x256 square JPEG

const cashFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

let currentProfile = null;
let homeCallbacks = {};
let pendingAvatar = undefined; // undefined = unchanged, null = removed, string = new data URL
let userCheckTimer = null;
let userCheckSeq = 0;
let rankReqSeq = 0;
let toastTimer = null;
let activeSheetCloser = null;
let escapeBound = false;

/* ---------------------------------------------------------
   Helpers: Local Fallback, Toast, Haptics & PFP Compression
   --------------------------------------------------------- */
function haptic(ms = 10) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

function getLocalExtras(userId) {
  try {
    return JSON.parse(localStorage.getItem(`void_profile_extra_${userId}`) || '{}');
  } catch {
    return {};
  }
}

function saveLocalExtras(userId, extras) {
  try {
    localStorage.setItem(`void_profile_extra_${userId}`, JSON.stringify(extras));
  } catch {
    // Ignore storage quota errors
  }
}

function hydrateProfile(profile) {
  if (!profile) return null;
  const local = getLocalExtras(profile.id);
  return {
    ...profile,
    bio: profile.bio !== undefined && profile.bio !== null ? profile.bio : (local.bio || ''),
    avatar_url:
      profile.avatar_url !== undefined && profile.avatar_url !== null
        ? profile.avatar_url
        : (local.avatar_url || '')
  };
}

function showHomeToast(message) {
  let toast = document.getElementById('home-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'home-toast';
    Object.assign(toast.style, {
      position: 'fixed',
      left: '50%',
      bottom: 'calc(92px + env(safe-area-inset-bottom))',
      transform: 'translateX(-50%) translateY(10px)',
      background: '#16181d',
      color: '#ffffff',
      padding: '10px 16px',
      borderRadius: '999px',
      fontSize: '0.84rem',
      fontWeight: '600',
      boxShadow: '0 10px 26px rgba(22, 24, 29, 0.24)',
      zIndex: '220',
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
  }, 2200);
}

function compressAvatarToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please choose a valid image file.'));
      return;
    }
    if (file.size > MAX_AVATAR_FILE_BYTES) {
      reject(new Error('Image is too large (max 10 MB).'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const minSide = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - minSide) / 2;
        const sy = (img.naturalHeight - minSide) / 2;

        const canvas = document.createElement('canvas');
        canvas.width = AVATAR_SIZE;
        canvas.height = AVATAR_SIZE;

        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, AVATAR_SIZE, AVATAR_SIZE);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(dataUrl);
      } catch {
        reject(new Error('Could not process that image.'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read that image file.'));
    };

    img.src = objectUrl;
  });
}

/* ---------------------------------------------------------
   Avatar & Profile Rendering
   --------------------------------------------------------- */
function setAvatarPair(imgEl, fallbackEl, url) {
  if (!imgEl || !fallbackEl) return;

  if (url) {
    imgEl.src = url;
    imgEl.classList.remove('hidden');
    fallbackEl.classList.add('hidden');
  } else {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
    fallbackEl.classList.remove('hidden');
  }
}

async function refreshUserRank(container, profile) {
  const rankEl = container.querySelector('#home-rank');
  if (!rankEl || !profile) return;

  const seq = ++rankReqSeq;
  try {
    const { count, error } = await sb
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .gt('cash_balance', profile.cash_balance);

    if (seq !== rankReqSeq || error) return;
    rankEl.textContent = `#${(count || 0) + 1}`;
  } catch {
    // Keep previous rank display silently if offline
  }
}

export function renderHomeProfile(container, rawProfile) {
  const profile = hydrateProfile(rawProfile);
  if (!profile) return;

  currentProfile = profile;

  const nameEl = container.querySelector('#home-display-name');
  const userEl = container.querySelector('#home-username');
  const cashEl = container.querySelector('#home-cash');
  const roleEl = container.querySelector('#home-role');
  const bioEl = container.querySelector('#home-bio');
  const avatarImg = container.querySelector('#home-avatar-img');
  const avatarFallback = container.querySelector('#home-avatar-fallback');

  if (nameEl) nameEl.textContent = profile.display_name || 'Void Member';
  if (userEl) userEl.textContent = `@${profile.username}`;
  if (cashEl) cashEl.textContent = cashFormatter.format(Number(profile.cash_balance || 0));

  if (roleEl) {
    const roleLabel = profile.role
      ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1)
      : 'Member';
    roleEl.textContent = roleLabel;
  }

  if (bioEl) {
    const cleanBio = (profile.bio || '').trim();
    bioEl.textContent = cleanBio || 'Tap edit to add a status line';
  }

  setAvatarPair(avatarImg, avatarFallback, profile.avatar_url);
  refreshUserRank(container, profile);
}

/* ---------------------------------------------------------
   Bind All Home Page Events (Single-Bind Guard)
   --------------------------------------------------------- */
export function bindHomeEvents(container, callbacks = {}) {
  homeCallbacks = callbacks;

  const root = container.querySelector('#home-page');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';

  const sheet = container.querySelector('#home-edit-sheet');
  const pfpInput = container.querySelector('#home-pfp-input');
  const editPreview = container.querySelector('#home-edit-pfp-preview');
  const editFallback = container.querySelector('#home-edit-pfp-fallback');
  const btnUploadPfp = container.querySelector('#btn-home-upload-pfp');
  const btnRemovePfp = container.querySelector('#btn-home-remove-pfp');

  const editForm = container.querySelector('#home-edit-form');
  const inpName = container.querySelector('#home-edit-name');
  const inpUser = container.querySelector('#home-edit-username');
  const inpBio = container.querySelector('#home-edit-bio');
  const userCheckMsg = container.querySelector('#home-user-check');
  const editMsg = container.querySelector('#home-edit-msg');
  const btnSave = container.querySelector('#btn-home-save-profile');

  function syncSheetAvatar(url) {
    setAvatarPair(editPreview, editFallback, url);
    btnRemovePfp.classList.toggle('hidden', !url);
  }

  function openEditSheet() {
    if (!currentProfile) return;
    haptic(8);

    pendingAvatar = undefined;
    inpName.value = currentProfile.display_name || '';
    inpUser.value = currentProfile.username || '';
    inpBio.value = currentProfile.bio || '';

    userCheckMsg.className = 'home-field-msg';
    userCheckMsg.textContent = '';
    editMsg.className = 'home-field-msg';
    editMsg.textContent = '';
    btnSave.disabled = false;

    syncSheetAvatar(currentProfile.avatar_url);
    sheet.classList.remove('hidden');
  }

  function closeEditSheet() {
    clearTimeout(userCheckTimer);
    sheet.classList.add('hidden');
  }

  activeSheetCloser = () => {
    if (!sheet.classList.contains('hidden')) closeEditSheet();
  };

  if (!escapeBound) {
    escapeBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeSheetCloser) activeSheetCloser();
    });
  }

  // Top Bar: Void Pass (Copies @username for easy sharing)
  const btnPass = container.querySelector('#btn-home-pass');
  if (btnPass) {
    btnPass.addEventListener('click', async () => {
      haptic(10);
      if (!currentProfile) return;
      const handle = `@${currentProfile.username}`;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(handle);
          showHomeToast(`Void ID · Copied ${handle}`);
          return;
        }
      } catch {
        // Fallback toast below
      }
      showHomeToast(`Void ID · ${handle}`);
    });
  }

  // Top Bar: Sign Out
  const btnLogout = container.querySelector('#btn-home-logout');
  if (btnLogout) {
    btnLogout.addEventListener('click', async () => {
      haptic(12);
      if (homeCallbacks.onLogout) {
        await homeCallbacks.onLogout();
      } else {
        await sb.auth.signOut();
      }
    });
  }

  // Open Edit Profile Sheet from Avatar or Inline Pencil
  container.querySelector('#btn-home-edit-pfp')?.addEventListener('click', openEditSheet);
  container.querySelector('#btn-home-inline-edit')?.addEventListener('click', openEditSheet);

  // Close Edit Sheet Controls
  container.querySelectorAll('[data-close-sheet]').forEach((el) => {
    el.addEventListener('click', closeEditSheet);
  });

  // PFP Picker & Remove Controls
  btnUploadPfp?.addEventListener('click', () => {
    haptic(8);
    pfpInput.click();
  });

  btnRemovePfp?.addEventListener('click', () => {
    haptic(8);
    pendingAvatar = null;
    syncSheetAvatar('');
    editMsg.className = 'home-field-msg';
    editMsg.textContent = 'Photo removed — tap Save changes to apply.';
  });

  pfpInput?.addEventListener('change', async () => {
    const file = pfpInput.files?.[0];
    pfpInput.value = ''; // Allow selecting same photo again if needed
    if (!file) return;

    editMsg.className = 'home-field-msg';
    editMsg.textContent = 'Optimizing photo...';
    btnSave.disabled = true;

    try {
      const compressed = await compressAvatarToDataUrl(file);
      pendingAvatar = compressed;
      syncSheetAvatar(compressed);
      editMsg.className = 'home-field-msg ok';
      editMsg.textContent = 'Photo ready — tap Save changes.';
    } catch (err) {
      editMsg.className = 'home-field-msg error';
      editMsg.textContent = err.message || 'Could not load photo.';
    } finally {
      btnSave.disabled = false;
    }
  });

  // Live @username Checker inside Edit Sheet
  inpUser?.addEventListener('input', () => {
    clearTimeout(userCheckTimer);
    const val = inpUser.value.toLowerCase().trim();
    inpUser.value = val;

    if (currentProfile && val === currentProfile.username) {
      userCheckMsg.className = 'home-field-msg ok';
      userCheckMsg.textContent = 'Current username';
      return;
    }

    if (!USER_REGEX.test(val)) {
      userCheckMsg.className = 'home-field-msg error';
      userCheckMsg.textContent = 'Use 3–16 lowercase letters, numbers, or _';
      return;
    }

    userCheckMsg.className = 'home-field-msg';
    userCheckMsg.textContent = 'Checking availability...';

    const seq = ++userCheckSeq;
    userCheckTimer = setTimeout(async () => {
      const { data: available, error } = await sb.rpc('is_username_available', {
        p_username: val
      });
      if (seq !== userCheckSeq) return;
      if (error) {
        userCheckMsg.className = 'home-field-msg';
        userCheckMsg.textContent = '';
        return;
      }
      userCheckMsg.className = available ? 'home-field-msg ok' : 'home-field-msg error';
      userCheckMsg.textContent = available ? `@${val} is available` : `@${val} is already taken`;
    }, 350);
  });

  // Save Profile & PFP Changes
  editForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentProfile) return;

    const displayName = inpName.value.trim();
    const username = inpUser.value.toLowerCase().trim();
    const bio = inpBio.value.trim();

    if (!displayName) {
      editMsg.className = 'home-field-msg error';
      editMsg.textContent = 'Enter a display name.';
      return;
    }
    if (!USER_REGEX.test(username)) {
      editMsg.className = 'home-field-msg error';
      editMsg.textContent = 'Username must be 3–16 lowercase letters, numbers, or _.';
      return;
    }

    const nextAvatar =
      pendingAvatar === undefined
        ? (currentProfile.avatar_url || '')
        : (pendingAvatar || '');

    btnSave.disabled = true;
    editMsg.className = 'home-field-msg';
    editMsg.textContent = 'Saving changes...';

    try {
      const fullPayload = {
        display_name: displayName,
        username,
        bio,
        avatar_url: nextAvatar
      };

      let { data, error } = await sb
        .from('profiles')
        .update(fullPayload)
        .eq('id', currentProfile.id)
        .select()
        .single();

      // Graceful fallback if bio/avatar_url columns haven't been added in Supabase SQL yet
      const isMissingCol =
        error && (error.code === '42703' || error.code === 'PGRST204');

      if (isMissingCol) {
        const retry = await sb
          .from('profiles')
          .update({ display_name: displayName, username })
          .eq('id', currentProfile.id)
          .select()
          .single();

        if (retry.error) throw retry.error;
        saveLocalExtras(currentProfile.id, { bio, avatar_url: nextAvatar });
        data = { ...retry.data, bio, avatar_url: nextAvatar };
      } else if (error) {
        throw error;
      } else {
        saveLocalExtras(currentProfile.id, { bio, avatar_url: nextAvatar });
      }

      haptic(12);
      renderHomeProfile(container, data);
      if (homeCallbacks.onProfileUpdated) homeCallbacks.onProfileUpdated(data);
      closeEditSheet();
      showHomeToast('Profile updated');
    } catch (err) {
      editMsg.className = 'home-field-msg error';
      editMsg.textContent =
        err.code === '23505' ? 'Username already taken.' : (err.message || 'Save failed.');
    } finally {
      btnSave.disabled = false;
    }
  });

  // 4 Circular Quick Actions Inside Profile Card
  container.querySelectorAll('[data-home-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic(10);
      const action = btn.dataset.homeAction;

      if (action === 'edit-profile') {
        openEditSheet();
      } else if (action === 'open-portfolio') {
        if (homeCallbacks.onNavigate) homeCallbacks.onNavigate('tab-market');
      } else if (action === 'open-leaderboard') {
        showHomeToast('Leaderboard opens with Stocks');
      } else if (action === 'open-perks') {
        showHomeToast('Perks shop coming soon');
      }
    });
  });

  // Yellow Hub Navigation Cards
  container.querySelectorAll('[data-nav-tab]').forEach((card) => {
    card.addEventListener('click', () => {
      haptic(10);
      const targetTab = card.dataset.navTab;
      if (targetTab && homeCallbacks.onNavigate) {
        homeCallbacks.onNavigate(targetTab);
      }
    });
  });
}
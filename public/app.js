let selectedFile = null;
let instagramConnected = false;

// Check auth on load
window.addEventListener('DOMContentLoaded', async () => {
  await checkAuth();
  loadCategories();
  setupCharCounters();
  setupDragDrop();
  checkUrlError();
});

function checkUrlError() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get('error');
  if (error) {
    const messages = {
      no_facebook_pages_found: 'No Facebook Pages found. You need at least one Facebook Page linked to your Instagram account.',
      no_instagram_business_account: 'No Instagram Business or Creator account found linked to your Facebook Page.',
      login_youtube_first: 'Please connect YouTube first.',
      instagram_auth_failed: 'Instagram authentication failed. Please try again.',
    };
    showToast(messages[error] || 'Error: ' + error, 'error');
    window.history.replaceState({}, '', '/');
  }
}

async function checkAuth() {
  try {
    const res = await fetch('/auth/status');
    const data = await res.json();
    if (data.authenticated) {
      showLoggedIn(data.user);
      updateInstagramState(data.instagram);
    } else {
      showLoggedOut();
    }
  } catch {
    showLoggedOut();
  }
}

function showLoggedIn(user) {
  document.getElementById('login-btn').classList.add('hidden');
  document.getElementById('user-info').classList.remove('hidden');
  document.getElementById('user-name').textContent = user.name;
  document.getElementById('user-avatar').src = user.picture || '';
  document.getElementById('auth-notice').classList.add('hidden');
  document.getElementById('upload-section').classList.remove('hidden');
}

function showLoggedOut() {
  document.getElementById('login-btn').classList.remove('hidden');
  document.getElementById('user-info').classList.add('hidden');
  document.getElementById('auth-notice').classList.remove('hidden');
  document.getElementById('upload-section').classList.add('hidden');
  instagramConnected = false;
}

function updateInstagramState(instagram) {
  instagramConnected = instagram && instagram.connected;

  if (instagramConnected) {
    document.getElementById('ig-not-connected').classList.add('hidden');
    document.getElementById('ig-connected').classList.remove('hidden');
    document.getElementById('ig-username-display').textContent = '@' + instagram.username;
    document.getElementById('ig-chip').classList.remove('hidden');
    document.getElementById('upload-btn-label').textContent = 'Post to YouTube & Instagram';
  } else {
    document.getElementById('ig-not-connected').classList.remove('hidden');
    document.getElementById('ig-connected').classList.add('hidden');
    document.getElementById('ig-chip').classList.add('hidden');
    document.getElementById('upload-btn-label').textContent = 'Post to YouTube';
  }
}

function login() {
  window.location.href = '/auth/login';
}

async function logout() {
  await fetch('/auth/logout');
  showLoggedOut();
  showToast('Logged out successfully', 'success');
}

function connectInstagram() {
  window.location.href = '/auth/instagram';
}

async function disconnectInstagram() {
  await fetch('/auth/instagram/disconnect');
  updateInstagramState({ connected: false });
  showToast('Instagram disconnected', 'success');
}

async function loadCategories() {
  try {
    const res = await fetch('/api/categories');
    const categories = await res.json();
    if (categories.length > 0) {
      const select = document.getElementById('category');
      select.innerHTML = '';
      categories.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.name;
        if (c.id === '22') opt.selected = true;
        select.appendChild(opt);
      });
    }
  } catch {}
}

function setupCharCounters() {
  const titleInput = document.getElementById('title');
  const descInput = document.getElementById('description');

  titleInput.addEventListener('input', () => {
    document.getElementById('title-count').textContent = `${titleInput.value.length}/100`;
  });

  descInput.addEventListener('input', () => {
    document.getElementById('desc-count').textContent = `${descInput.value.length}/5000`;
  });
}

function setupDragDrop() {
  const dropZone = document.getElementById('drop-zone');

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('drag-over');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) processFile(file);
  });
}

function handleFileSelect(input) {
  if (input.files[0]) processFile(input.files[0]);
}

function processFile(file) {
  const allowedTypes = /^video\//;
  if (!allowedTypes.test(file.type)) {
    showToast('Please select a valid video file', 'error');
    return;
  }
  selectedFile = file;
  document.getElementById('drop-content').classList.add('hidden');
  document.getElementById('file-selected').classList.remove('hidden');
  document.getElementById('file-name').textContent = file.name;
  document.getElementById('file-size').textContent = formatBytes(file.size);

  const titleInput = document.getElementById('title');
  if (!titleInput.value) {
    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ');
    titleInput.value = baseName;
    document.getElementById('title-count').textContent = `${baseName.length}/100`;
  }
}

function clearFile(e) {
  e.stopPropagation();
  selectedFile = null;
  document.getElementById('video-input').value = '';
  document.getElementById('drop-content').classList.remove('hidden');
  document.getElementById('file-selected').classList.add('hidden');
}

async function uploadVideo() {
  if (!selectedFile) {
    showToast('Please select a video file first', 'error');
    return;
  }

  const title = document.getElementById('title').value.trim();
  if (!title) {
    showToast('Please enter a video title', 'error');
    document.getElementById('title').focus();
    return;
  }

  const description = document.getElementById('description').value;
  const tags = document.getElementById('tags').value;
  const privacy = document.getElementById('privacy').value;
  const category = document.getElementById('category').value;

  const formData = new FormData();
  formData.append('video', selectedFile);
  formData.append('title', title);
  formData.append('description', description);
  formData.append('tags', tags);
  formData.append('privacy', privacy);
  formData.append('category', category);

  document.getElementById('upload-btn').disabled = true;
  document.getElementById('progress-card').classList.remove('hidden');
  document.getElementById('success-card').classList.add('hidden');
  animateProgress(instagramConnected);

  try {
    const res = await fetch('/api/upload', {
      method: 'POST',
      body: formData,
    });

    const data = await res.json();
    stopProgress();

    if (!res.ok) {
      throw new Error(data.error || 'Upload failed');
    }

    // Show success card
    document.getElementById('progress-card').classList.add('hidden');
    document.getElementById('success-card').classList.remove('hidden');

    // YouTube result
    document.getElementById('video-title-result').textContent = data.youtube.title;
    document.getElementById('video-link').href = data.youtube.videoUrl;

    // Instagram result
    const igRow = document.getElementById('ig-result-row');
    if (data.instagram) {
      igRow.classList.remove('hidden');
      const igText = document.getElementById('ig-result-text');
      const igLink = document.getElementById('ig-profile-link');

      if (data.instagram.success) {
        igText.textContent = 'Posted as a Reel';
        igLink.href = data.instagram.profileUrl;
        igLink.classList.remove('hidden');
      } else {
        igText.textContent = 'Failed: ' + (data.instagram.error || 'Unknown error');
        igLink.classList.add('hidden');
      }
    } else {
      igRow.classList.add('hidden');
    }

  } catch (err) {
    stopProgress();
    document.getElementById('progress-card').classList.add('hidden');
    showToast(err.message || 'Upload failed. Please try again.', 'error');
  } finally {
    document.getElementById('upload-btn').disabled = false;
  }
}

let progressInterval = null;
let currentProgress = 0;

function animateProgress(includesInstagram) {
  currentProgress = 0;
  const fill = document.getElementById('progress-fill');
  const text = document.getElementById('progress-text');
  const progressTitle = document.getElementById('progress-title');
  fill.style.width = '0%';
  progressTitle.textContent = includesInstagram ? 'Uploading to YouTube & Instagram...' : 'Uploading...';

  progressInterval = setInterval(() => {
    const increment = currentProgress < 30 ? 3 : currentProgress < 60 ? 1.5 : currentProgress < 85 ? 0.5 : 0.1;
    currentProgress = Math.min(currentProgress + increment, 90);
    fill.style.width = currentProgress + '%';

    if (currentProgress < 30) {
      text.textContent = 'Uploading video...';
    } else if (currentProgress < 65) {
      text.textContent = 'Posting to YouTube...';
    } else if (includesInstagram) {
      text.textContent = 'Posting to Instagram (this may take a minute)...';
    } else {
      text.textContent = 'Almost there...';
    }
  }, 200);
}

function stopProgress() {
  if (progressInterval) {
    clearInterval(progressInterval);
    progressInterval = null;
  }
  document.getElementById('progress-fill').style.width = '100%';
}

function resetForm() {
  selectedFile = null;
  document.getElementById('video-input').value = '';
  document.getElementById('title').value = '';
  document.getElementById('description').value = '';
  document.getElementById('tags').value = '';
  document.getElementById('privacy').value = 'public';
  document.getElementById('title-count').textContent = '0/100';
  document.getElementById('desc-count').textContent = '0/5000';
  document.getElementById('drop-content').classList.remove('hidden');
  document.getElementById('file-selected').classList.add('hidden');
  document.getElementById('success-card').classList.add('hidden');
  document.getElementById('progress-card').classList.add('hidden');
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function showToast(message, type = 'error') {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast ${type === 'success' ? 'success' : ''}`;
  toast.innerHTML = `
    <span>${message}</span>
    <span class="toast-close" onclick="this.parentElement.remove()">✕</span>
  `;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 6000);
}

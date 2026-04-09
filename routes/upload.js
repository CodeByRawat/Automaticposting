const express = require('express');
const multer = require('multer');
const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');
const { getOAuthClient } = require('./auth');

const router = express.Router();

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '..', 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueName = Date.now() + '-' + file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 * 1024 }, // 10 GB
  fileFilter: (req, file, cb) => {
    const allowed = /mp4|mov|avi|mkv|wmv|flv|webm|mpeg|mpg/;
    const ext = path.extname(file.originalname).toLowerCase().slice(1);
    if (allowed.test(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only video files are allowed'));
    }
  },
});

// Middleware to check YouTube auth
function requireAuth(req, res, next) {
  if (!req.session.tokens) {
    return res.status(401).json({ error: 'Not authenticated. Please login with YouTube first.' });
  }
  next();
}

// Post video to Instagram as a Reel.
// Returns { mediaId, profileUrl } on success.
// NOTE: videoPath must be publicly accessible via APP_BASE_URL/uploads/<filename>.
async function postToInstagram(instagram, videoPath, caption) {
  const { userId, accessToken } = instagram;
  const baseUrl = (process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const videoUrl = `${baseUrl}/uploads/${path.basename(videoPath)}`;

  console.log('[instagram] creating container for:', videoUrl);

  // Step 1: Create a Reels media container
  const containerRes = await fetch(`https://graph.instagram.com/v19.0/${userId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: 'REELS',
      video_url: videoUrl,
      caption,
      access_token: accessToken,
    }),
  });
  const containerData = await containerRes.json();

  if (containerData.error) {
    throw new Error(`Instagram container error: ${containerData.error.message}`);
  }

  const containerId = containerData.id;
  console.log('[instagram] container created:', containerId);

  // Step 2: Poll until the container finishes processing
  let attempts = 0;
  while (attempts < 36) { // up to 3 minutes (36 × 5s)
    await new Promise((r) => setTimeout(r, 5000));
    const statusRes = await fetch(
      `https://graph.instagram.com/v19.0/${containerId}?fields=status_code&access_token=${accessToken}`
    );
    const statusData = await statusRes.json();
    console.log('[instagram] container status:', statusData.status_code);

    if (statusData.status_code === 'FINISHED') break;
    if (statusData.status_code === 'ERROR') {
      throw new Error('Instagram video processing failed');
    }
    attempts++;

    if (attempts === 36) {
      throw new Error('Instagram video processing timed out');
    }
  }

  // Step 3: Publish
  const publishRes = await fetch(`https://graph.instagram.com/v19.0/${userId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: containerId, access_token: accessToken }),
  });
  const publishData = await publishRes.json();

  if (publishData.error) {
    throw new Error(`Instagram publish error: ${publishData.error.message}`);
  }

  console.log('[instagram] published:', publishData.id);
  return {
    mediaId: publishData.id,
    profileUrl: `https://www.instagram.com/${instagram.username}/`,
  };
}

// Upload and post video to YouTube (and optionally Instagram)
router.post('/upload', requireAuth, upload.single('video'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No video file provided' });
  }

  const { title, description, tags, privacy, category } = req.body;

  if (!title) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Video title is required' });
  }

  const filePath = req.file.path;
  let youtubeResult = null;
  let instagramResult = null;
  let instagramError = null;

  try {
    // ── YouTube upload ──────────────────────────────────────────────────────
    const oauth2Client = getOAuthClient();
    oauth2Client.setCredentials(req.session.tokens);

    oauth2Client.on('tokens', (tokens) => {
      if (tokens.refresh_token) req.session.tokens.refresh_token = tokens.refresh_token;
      req.session.tokens.access_token = tokens.access_token;
    });

    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

    const tagList = tags
      ? tags.split(',').map((t) => t.trim()).filter(Boolean)
      : [];

    const ytResponse = await youtube.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title: title.trim(),
          description: description || '',
          tags: tagList,
          categoryId: category || '22',
        },
        status: {
          privacyStatus: privacy || 'public',
          selfDeclaredMadeForKids: false,
        },
      },
      media: { body: fs.createReadStream(filePath) },
    });

    youtubeResult = {
      videoId: ytResponse.data.id,
      videoUrl: `https://www.youtube.com/watch?v=${ytResponse.data.id}`,
      title: ytResponse.data.snippet.title,
    };

    console.log('[youtube] uploaded:', youtubeResult.videoId);

    // ── Instagram upload (optional) ─────────────────────────────────────────
    if (req.session.instagram) {
      const caption = description
        ? `${title.trim()}\n\n${description}`
        : title.trim();

      try {
        instagramResult = await postToInstagram(req.session.instagram, filePath, caption);
      } catch (igErr) {
        console.error('Instagram upload error:', igErr.message);
        instagramError = igErr.message;
      }
    }
  } catch (err) {
    console.error('YouTube upload error:', err);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    const message = err.errors?.[0]?.message || err.message || 'Upload failed';
    return res.status(500).json({ error: message });
  }

  // Clean up temp file after both uploads
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  res.json({
    success: true,
    youtube: youtubeResult,
    instagram: instagramResult
      ? { success: true, ...instagramResult }
      : req.session.instagram
      ? { success: false, error: instagramError || 'Not posted' }
      : null,
  });
});

// Get YouTube categories
router.get('/categories', requireAuth, async (req, res) => {
  try {
    const oauth2Client = getOAuthClient();
    oauth2Client.setCredentials(req.session.tokens);
    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
    const response = await youtube.videoCategories.list({
      part: ['snippet'],
      regionCode: 'US',
    });
    const categories = response.data.items
      .filter((c) => c.snippet.assignable)
      .map((c) => ({ id: c.id, name: c.snippet.title }));
    res.json(categories);
  } catch (err) {
    res.json([]);
  }
});

module.exports = router;

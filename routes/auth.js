const express = require('express');
const { google } = require('googleapis');
const router = express.Router();

function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/auth/callback'
  );
}

// Start Google/YouTube OAuth flow
router.get('/login', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/auth/callback';

  console.log('[auth] client_id:', clientId ? clientId.slice(0, 20) + '...' : 'MISSING');
  console.log('[auth] redirect_uri:', redirectUri);

  if (!clientId) {
    return res.status(500).send('GOOGLE_CLIENT_ID is not set. Check your .env file.');
  }

  const scopes = [
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
  ].join(' ');

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes,
    access_type: 'offline',
    prompt: 'consent',
  });

  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString();
  console.log('[auth] redirecting to:', url.slice(0, 80) + '...');
  res.redirect(url);
});

// Google/YouTube OAuth callback
router.get('/callback', async (req, res) => {
  const { code, error } = req.query;

  if (error) {
    return res.redirect('/?error=' + encodeURIComponent(error));
  }

  try {
    const oauth2Client = getOAuthClient();
    const { tokens } = await oauth2Client.getToken({
      code,
      redirect_uri: process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/auth/callback',
    });
    oauth2Client.setCredentials(tokens);

    // Get user info
    const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
    const { data: userInfo } = await oauth2.userinfo.get();

    req.session.tokens = tokens;
    req.session.user = {
      name: userInfo.name,
      email: userInfo.email,
      picture: userInfo.picture,
    };

    res.redirect('/');
  } catch (err) {
    console.error('OAuth callback error:', err);
    res.redirect('/?error=auth_failed');
  }
});

// ─── Instagram OAuth (Instagram Login flow) ─────────────────────────────────

// Start Instagram OAuth flow (requires YouTube login first)
router.get('/instagram', (req, res) => {
  if (!req.session.tokens) {
    return res.redirect('/?error=login_youtube_first');
  }

  const appId = process.env.INSTAGRAM_APP_ID;
  if (!appId || appId === 'your_instagram_app_id') {
    return res.status(500).send('INSTAGRAM_APP_ID is not configured in .env');
  }

  const redirectUri = process.env.INSTAGRAM_REDIRECT_URI || 'http://localhost:3000/auth/instagram/callback';

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    scope: 'instagram_basic,instagram_content_publish',
    response_type: 'code',
  });

  res.redirect('https://api.instagram.com/oauth/authorize?' + params.toString());
});

// Instagram OAuth callback
router.get('/instagram/callback', async (req, res) => {
  const { code, error } = req.query;

  if (error) {
    return res.redirect('/?error=' + encodeURIComponent(error));
  }

  try {
    const appId = process.env.INSTAGRAM_APP_ID;
    const appSecret = process.env.INSTAGRAM_APP_SECRET;
    const redirectUri = process.env.INSTAGRAM_REDIRECT_URI || 'http://localhost:3000/auth/instagram/callback';

    // Exchange code for short-lived token
    const tokenRes = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: appId, client_secret: appSecret, grant_type: 'authorization_code', redirect_uri: redirectUri, code }),
    });
    const tokenData = await tokenRes.json();

    if (tokenData.error_type || tokenData.error) {
      throw new Error(tokenData.error_message || tokenData.error?.message || 'Token exchange failed');
    }

    const shortLivedToken = tokenData.access_token;
    const userId = String(tokenData.user_id);

    // Exchange for long-lived token (60-day expiry)
    const longTokenRes = await fetch(
      'https://graph.instagram.com/access_token?' +
        new URLSearchParams({ grant_type: 'ig_exchange_token', client_id: appId, client_secret: appSecret, access_token: shortLivedToken })
    );
    const longTokenData = await longTokenRes.json();
    const accessToken = longTokenData.access_token || shortLivedToken;

    // Get Instagram username
    const userRes = await fetch(`https://graph.instagram.com/me?fields=id,username&access_token=${accessToken}`);
    const userData = await userRes.json();

    req.session.instagram = { userId, username: userData.username, accessToken };
    console.log('[instagram] connected:', userData.username);
    res.redirect('/');
  } catch (err) {
    console.error('Instagram OAuth error:', err);
    res.redirect('/?error=instagram_auth_failed');
  }
});

// Disconnect Instagram
router.get('/instagram/disconnect', (req, res) => {
  delete req.session.instagram;
  res.json({ success: true });
});

// ─── Status & Logout ────────────────────────────────────────────────────────

// Check auth status for both platforms
router.get('/status', (req, res) => {
  if (req.session.tokens && req.session.user) {
    res.json({
      authenticated: true,
      user: req.session.user,
      instagram: req.session.instagram
        ? { connected: true, username: req.session.instagram.username }
        : { connected: false },
    });
  } else {
    res.json({ authenticated: false, instagram: { connected: false } });
  }
});

// Logout (clears both YouTube and Instagram sessions)
router.get('/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

module.exports = router;
module.exports.getOAuthClient = getOAuthClient;

(() => {
  const video = document.getElementById('video');
  const videoContainer = document.getElementById('video-container');
  const iframePlayer = document.getElementById('iframe-player');
  const form = document.getElementById('player-form');
  const streamUrlInput = document.getElementById('stream-url');
  const iframeInput = document.getElementById('iframe-input');
  const iframeFileInput = document.getElementById('iframe-file');
  const iframePlaylistWrap = document.getElementById('iframe-playlist-wrap');
  const iframePlaylistEl = document.getElementById('iframe-playlist');
  const iframeCountEl = document.getElementById('iframe-count');
  const keyRowsEl = document.getElementById('key-rows');
  const licenseUrlInput = document.getElementById('license-url');
  const licenseHeadersInput = document.getElementById('license-headers');
  const jsonKeysInput = document.getElementById('json-keys-input');
  const useProxyCheckbox = document.getElementById('use-proxy');
  const logBox = document.getElementById('log-box');

  const statStatus = document.getElementById('stat-status');
  const statDrm = document.getElementById('stat-drm');
  const statResolution = document.getElementById('stat-resolution');
  const statAudio = document.getElementById('stat-audio');

  let player = null;
  let ui = null;
  let drmMode = 'static'; // 'static' | 'license' | 'none'
  let sourceType = 'stream'; // 'stream' | 'iframe'
  let parsedIframes = [];

  function log(level, message, detail = null) {
    const time = new Date().toLocaleTimeString();
    const extra = detail ? ` | ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : '';
    logBox.textContent += `[${time}] [${level}] ${message}${extra}\n`;
    logBox.scrollTop = logBox.scrollHeight;
  }

  function setStatus(text) {
    statStatus.textContent = text;
  }

  function setBadge(id, text, variant) {
    const el = document.getElementById(id);
    el.textContent = text;
    el.className = `badge badge-${variant}`;
  }

  /**
   * Normalizes a 16-byte Key ID or Key from either 32-char hex (with/without dashes)
   * or Base64/Base64URL into lowercase 32-char hex for Shaka Player's clearKeys map.
   */
  function normalizeKeyToHex(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return '';

    const hexCandidate = trimmed.replace(/[-\s]/g, '').toLowerCase();
    if (/^[0-9a-f]{32}$/.test(hexCandidate)) {
      return hexCandidate;
    }

    // Try Base64URL / Base64
    try {
      const b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
      const binary = atob(b64 + pad);
      if (binary.length === 16) {
        return Array.from(binary, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
      }
    } catch (_) {
      // Fall through to error
    }

    throw new Error(`Invalid Key/KeyID "${trimmed}". Expected 32-char hex or 16-byte Base64/Base64URL.`);
  }

  function addKeyRow(kid = '', key = '') {
    const row = document.createElement('div');
    row.className = 'key-row';
    row.innerHTML = `
      <input type="text" class="kid-input" placeholder="Key ID (hex or base64)" value="${kid}" />
      <input type="text" class="key-input" placeholder="Key (hex or base64)" value="${key}" />
      <button type="button" class="btn btn-ghost btn-sm btn-remove" title="Remove">&times;</button>
    `;
    row.querySelector('.btn-remove').addEventListener('click', () => {
      if (keyRowsEl.children.length > 1) {
        row.remove();
      } else {
        row.querySelector('.kid-input').value = '';
        row.querySelector('.key-input').value = '';
      }
    });
    keyRowsEl.appendChild(row);
  }

  function switchSource(type) {
    sourceType = type;
    document.querySelectorAll('.source-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.source === type);
    });
    document.getElementById('source-stream').classList.toggle('hidden', type !== 'stream');
    document.getElementById('source-iframe').classList.toggle('hidden', type !== 'iframe');
    streamUrlInput.required = type === 'stream';
  }

  function extractTitleFromUrl(src) {
    try {
      const parsed = new URL(src);
      const movie = parsed.searchParams.get('movie');
      if (movie) {
        return decodeURIComponent(movie).replace(/\./g, ' ');
      }
      return parsed.hostname + parsed.pathname;
    } catch {
      return src;
    }
  }

  function parseIframes(rawText) {
    const results = [];
    const iframeRegex = /<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi;
    let match;
    while ((match = iframeRegex.exec(rawText)) !== null) {
      const src = (match[1] || match[2] || match[3] || '').trim();
      if (src) {
        results.push({ src, title: extractTitleFromUrl(src) });
      }
    }

    if (results.length === 0) {
      rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^https?:\/\//i.test(l))
        .forEach((src) => {
          results.push({ src, title: extractTitleFromUrl(src) });
        });
    }

    return results;
  }

  async function showIframeMode(item, activeIndex = 0) {
    if (player) {
      await player.unload();
    }
    videoContainer.classList.add('hidden');
    iframePlayer.classList.remove('hidden');
    iframePlayer.src = item.src;

    setStatus('Playing (Iframe)');
    statDrm.textContent = 'Iframe Embed';
    statResolution.textContent = 'Embed';
    statAudio.textContent = item.title;
    log('INFO', `Loaded iframe: ${item.title}`, { src: item.src });

    iframePlaylistEl.querySelectorAll('.iframe-item').forEach((el, idx) => {
      el.classList.toggle('active', idx === activeIndex);
    });
  }

  function renderIframePlaylist(items) {
    parsedIframes = items;
    iframeCountEl.textContent = String(items.length);
    iframePlaylistEl.innerHTML = '';

    if (items.length === 0) {
      iframePlaylistWrap.classList.add('hidden');
      return;
    }

    iframePlaylistWrap.classList.remove('hidden');
    items.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'iframe-item';
      btn.textContent = `${idx + 1}. ${item.title}`;
      btn.title = item.src;
      btn.addEventListener('click', () => showIframeMode(item, idx));
      iframePlaylistEl.appendChild(btn);
    });
  }

  function switchMode(mode) {
    drmMode = mode;
    document.querySelectorAll('.tab:not(.source-tab)').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    document.getElementById('mode-static').classList.toggle('hidden', mode !== 'static');
    document.getElementById('mode-license').classList.toggle('hidden', mode !== 'license');
    document.getElementById('mode-none').classList.toggle('hidden', mode !== 'none');
  }

  async function checkCapabilities() {
    if (window.location.protocol === 'file:') {
      document.getElementById('origin-warning').classList.remove('hidden');
      setBadge('badge-origin', 'file:// (EME Blocked)', 'err');
    } else if (window.isSecureContext) {
      setBadge('badge-origin', 'Secure Context OK', 'ok');
    } else {
      setBadge('badge-origin', 'Insecure Origin', 'warn');
    }

    if (typeof navigator.requestMediaKeySystemAccess === 'function') {
      try {
        await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [
          {
            initDataTypes: ['cenc', 'keyids', 'webm'],
            videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
            audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
          },
        ]);
        setBadge('badge-eme', 'DRM EME Supported', 'ok');
      } catch (err) {
        setBadge('badge-eme', 'DRM EME Unavailable', 'err');
        log('WARN', 'DRM EME check failed', err.message);
      }
    } else {
      setBadge('badge-eme', 'EME Not Supported', 'err');
    }

    const hevcSupported =
      window.MediaSource &&
      (MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"') ||
        MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L120.90"'));

    if (hevcSupported) {
      setBadge('badge-hevc', 'HEVC/x265 Supported', 'ok');
    } else {
      setBadge('badge-hevc', 'HEVC/x265 Not Supported', 'warn');
      log(
        'WARN',
        'This browser does not report HEVC (x265) MSE support. If the stream uses HEVC, try Edge/Chrome with HEVC hardware/extension or Safari.'
      );
    }
  }

  function updateTrackStats() {
    if (!player) return;
    const tracks = player.getVariantTracks();
    const active = tracks.find((t) => t.active);
    if (active) {
      statResolution.textContent = active.width && active.height ? `${active.width}x${active.height}` : 'Audio/Auto';
      statAudio.textContent = active.language ? `${active.language} (${active.audioCodec || 'audio'})` : (active.audioCodec || '—');
    }
    const drmInfo = player.drmInfo();
    statDrm.textContent = drmInfo ? drmInfo.keySystem : (drmMode === 'none' ? 'None / HLS Key' : drmMode);
  }

  async function initPlayer() {
    shaka.polyfill.installAll();

    if (!shaka.Player.isBrowserSupported()) {
      setStatus('Unsupported Browser');
      log('ERROR', 'Shaka Player is not supported in this browser.');
      return;
    }

    player = new shaka.Player();
    await player.attach(video);

    ui = new shaka.ui.Overlay(player, videoContainer, video);
    ui.configure({
      controlPanelElements: [
        'play_pause',
        'time_and_duration',
        'spacer',
        'mute',
        'volume',
        'language',
        'captions',
        'quality',
        'playback_rate',
        'picture_in_picture',
        'fullscreen',
      ],
    });

    player.addEventListener('error', (event) => {
      const err = event.detail;
      setStatus(`Error (${err.code})`);
      log('ERROR', `Shaka Error ${err.code} (category ${err.category})`, err.data || err.message);
    });

    player.addEventListener('adaptation', updateTrackStats);
    player.addEventListener('trackschanged', updateTrackStats);
    player.addEventListener('drmsessionupdate', () => {
      log('INFO', 'DRM session updated (license/keys applied)');
      updateTrackStats();
    });
    player.addEventListener('manifestparsed', () => {
      const tracks = player.getVariantTracks();
      const langs = [...new Set(tracks.map((t) => t.language).filter(Boolean))];
      log('INFO', `Manifest parsed: ${tracks.length} variant(s)`, { audioLanguages: langs });
    });

    log('INFO', `Shaka Player ${shaka.Player.version} initialized.`);
  }

  async function loadStream() {
    if (!player) return;

    iframePlayer.classList.add('hidden');
    iframePlayer.src = 'about:blank';
    videoContainer.classList.remove('hidden');

    const url = streamUrlInput.value.trim();
    if (!url) {
      log('ERROR', 'Please enter a stream URL.');
      return;
    }

    // Reset previous DRM config & network filters
    player.resetConfiguration();
    player.getNetworkingEngine().clearAllRequestFilters();

    if (useProxyCheckbox && useProxyCheckbox.checked && window.location.protocol.startsWith('http')) {
      player.getNetworkingEngine().registerRequestFilter((type, request) => {
        request.uris = request.uris.map((uri) => {
          if (/^https?:\/\//i.test(uri) && !uri.startsWith(window.location.origin)) {
            return `${window.location.origin}/proxy?url=${encodeURIComponent(uri)}`;
          }
          return uri;
        });
      });
    }

    const drmConfig = {};

    try {
      if (drmMode === 'static') {
        const clearKeys = {};
        document.querySelectorAll('.key-row').forEach((row) => {
          const kidRaw = row.querySelector('.kid-input').value;
          const keyRaw = row.querySelector('.key-input').value;
          if (kidRaw.trim() || keyRaw.trim()) {
            const kidHex = normalizeKeyToHex(kidRaw);
            const keyHex = normalizeKeyToHex(keyRaw);
            if (!kidHex || !keyHex) {
              throw new Error('Both Key ID and Key are required for each row.');
            }
            clearKeys[kidHex] = keyHex;
          }
        });

        if (Object.keys(clearKeys).length > 0) {
          drmConfig.clearKeys = clearKeys;
          log('INFO', `Configured ${Object.keys(clearKeys).length} static key pair(s).`);
        } else {
          log('WARN', 'No static key pairs entered; attempting playback without key overrides.');
        }
      } else if (drmMode === 'license') {
        const licenseUrl = licenseUrlInput.value.trim();
        if (!licenseUrl) {
          throw new Error('Please enter a License Server URL.');
        }
        drmConfig.servers = { 'org.w3.clearkey': licenseUrl };

        const headersRaw = licenseHeadersInput.value.trim();
        if (headersRaw) {
          const headers = JSON.parse(headersRaw);
          player.getNetworkingEngine().registerRequestFilter((type, request) => {
            if (type === shaka.net.NetworkingEngine.RequestType.LICENSE) {
              Object.assign(request.headers, headers);
            }
          });
        }
        log('INFO', `Configured license server: ${licenseUrl}`);
      }
    } catch (err) {
      setStatus('Config Error');
      log('ERROR', err.message);
      return;
    }

    player.configure({
      drm: drmConfig,
      streaming: {
        bufferingGoal: 30,
        rebufferingGoal: 2,
      },
    });

    setStatus('Loading...');
    statDrm.textContent = '—';
    statResolution.textContent = '—';
    statAudio.textContent = '—';
    log('INFO', `Loading stream: ${url}`);

    try {
      await player.load(url);
      setStatus('Playing');
      updateTrackStats();
      log('INFO', 'Stream loaded successfully.');
    } catch (err) {
      setStatus(`Load Failed (${err.code || 'Error'})`);
      log('ERROR', `Failed to load stream: ${err.message || err.code}`, err.data || null);
    }
  }

  // Event listeners
  document.querySelectorAll('.source-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchSource(btn.dataset.source));
  });

  document.querySelectorAll('.tab:not(.source-tab)').forEach((btn) => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
  });

  iframeFileInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const text = await file.text();
    iframeInput.value = text;
    const items = parseIframes(text);
    renderIframePlaylist(items);
    if (items.length > 0) {
      await showIframeMode(items[0], 0);
    } else {
      log('ERROR', `No valid <iframe> src or URL found in ${file.name}.`);
    }
  });

  document.getElementById('btn-add-key').addEventListener('click', () => addKeyRow());

  document.getElementById('btn-import-json').addEventListener('click', () => {
    try {
      const parsed = JSON.parse(jsonKeysInput.value.trim());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Expected a JSON object mapping keyId -> key.');
      }
      keyRowsEl.innerHTML = '';
      Object.entries(parsed).forEach(([kid, key]) => addKeyRow(kid, key));
      if (keyRowsEl.children.length === 0) addKeyRow();
      log('INFO', `Imported ${Object.keys(parsed).length} key pair(s) from JSON.`);
    } catch (err) {
      log('ERROR', `JSON import failed: ${err.message}`);
    }
  });

  document.getElementById('btn-unload').addEventListener('click', async () => {
    if (player) {
      await player.unload();
    }
    iframePlayer.src = 'about:blank';
    iframePlayer.classList.add('hidden');
    videoContainer.classList.remove('hidden');
    setStatus('Idle');
    statDrm.textContent = '—';
    statResolution.textContent = '—';
    statAudio.textContent = '—';
    log('INFO', 'Player unloaded.');
  });

  document.getElementById('btn-clear-logs').addEventListener('click', () => {
    logBox.textContent = '';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sourceType === 'iframe') {
      const items = parseIframes(iframeInput.value);
      renderIframePlaylist(items);
      if (items.length === 0) {
        setStatus('Config Error');
        log('ERROR', 'Paste at least one <iframe> snippet or https:// URL.');
        return;
      }
      await showIframeMode(items[0], 0);
      return;
    }
    loadStream();
  });

  // Boot
  addKeyRow();
  checkCapabilities();
  initPlayer();
})();

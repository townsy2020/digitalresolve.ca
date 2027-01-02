(function () {
  'use strict';

  var GATEWAY = (typeof window.GATEWAY === 'string' && window.GATEWAY) ? window.GATEWAY : 'https://wake.digitalresolve.ca';
  var LAN_GATEWAY = 'https://wake-lan.digitalresolve.ca';
  var RC_FALLBACK_URL = 'https://antigravity.google.com';
  var STORAGE_CID_KEY = 'dr_agy_selected_cid';
  var STORAGE_CONV_CACHE_KEY = 'dr_agy_cache_convs_v1';
  var STORAGE_TX_CACHE_KEY = 'dr_agy_cache_tx_v1';
  var STORAGE_MODEL_KEY = 'dr_agy_model_pref';
  var TX_CACHE_MAX_CHATS = 8;
  var DEFAULT_TAIL = 60;
  var UUID_RE = /^[0-9a-fA-F-]{8,64}$/;
  var POLL_ACTIVE_MS = 850;
  var POLL_IDLE_MS = 5000;
  var CONV_REFRESH_MS = 10000;

  var state = {
    authenticated: false,
    authEmail: '',
    gatewayBase: GATEWAY,
    lastRttMs: null,
    conversations: [],
    convRev: '',
    txRevByCid: {},
    memTxCache: {},
    prefetchAtByCid: {},
    tailByCid: {},
    remoteControl: { daemonRunning: false, instanceName: '', webUrl: RC_FALLBACK_URL },
    jobs: { byId: {}, byCid: {} },
    selectedCid: '',
    newConvMode: false,
    newConvWorkspace: 'website',
    modelPref: 'Gemini Helium (Low)',
    searchQuery: '',
    currentJob: null,
    activeMsgId: '',
    activeJobCid: '',
    activeJobIsNew: false,
    trackedJobs: {},
    trackedTimer: null,
    readyParallelCid: '',
    runningJobs: [],
    jobsOpen: false,
    recentParallelJobs: [],
    pendingPrompt: null,
    lastFailedPrompt: null,
    desktopOnline: true,
    sending: false,
    workingStartedMs: 0,
    workingElapsedTimer: null,
    unreadBelow: false,
    transcriptTimer: null,
    jobTimer: null,
    convTimer: null,
    burnTicker: null,
    lastSteps: [],
    lastStepsSig: '',
    lastConvListSig: '',
    lastQuickbarSig: '',
    txAbortCtrl: null,
    txReqSeq: 0,
    txReqCid: '',
    fetchInFlight: false,
    jobInFlight: false,
    convInFlight: false,
    modalBound: false,
    modalConvLoaded: false,
    modalRefreshWrapped: false,
    usageData: null,
    usageOpen: false,
    usageInFlight: false,
    usageFetchedAt: '',
    statusData: null,
    statusOpen: false,
    statusInFlight: false,
    statusFetchedAt: '',
    servicesHealthData: null,
    findMatchIndex: 0,
    soundEnabled: false,
    promptHistory: [],
    histIndex: -1,
    histDraftBackup: '',
    scrollPosByCid: {},
    isTouchScrolling: false,
    lastUserScrollMs: 0,
    programmaticScroll: false,
    deferredSteps: null,
    scrollSettleTimer: null,
    loadingOlder: false,
    expandedSteps: {},
    openTools: {},
    fontSize: 'md',
    helpOpen: false,
    deferredInstallPrompt: null,
    installModalOpen: false,
    convLabels: {},
    customMacros: [],
    slashMatches: [],
    slashIndex: 0,
    hideToolOnly: false,
    inChatQuery: '',
    pinnedCids: [],
    toastTimer: null,
    speechRec: null,
    listening: false,
    lastSeenByCid: {},
    unreadCids: {},
    authCheckError: ''
  };

  var STORAGE_HIDE_TOOLS_KEY = 'dr_agy_hide_tools';
  var STORAGE_PINS_KEY = 'dr_agy_pinned_cids';
  var STORAGE_DRAFTS_KEY = 'dr_agy_drafts_v1';
  var STORAGE_SOUND_KEY = 'dr_agy_sound_pref';
  var STORAGE_HIST_KEY = 'dr_agy_prompt_hist_v1';
  var STORAGE_FONT_KEY = 'dr_agy_font_size';
  var STORAGE_LABELS_KEY = 'dr_agy_conv_labels_v1';
  var STORAGE_MACROS_KEY = 'dr_agy_custom_macros_v1';

  function loadConvLabels() {
    var obj = readJsonStorage(STORAGE_LABELS_KEY);
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
  }

  function getConvDisplayTitle(conv) {
    if (!conv) return '';
    var cid = conv.conversationId || '';
    if (cid && state.convLabels && typeof state.convLabels[cid] === 'string' && state.convLabels[cid].trim()) {
      return state.convLabels[cid].trim();
    }
    return conv.title || ('Session (' + (conv.shortId || cid.slice(0, 8)) + ')');
  }

  function setConvLabel(cid, label) {
    if (!UUID_RE.test(String(cid || ''))) return;
    var clean = String(label || '').trim().slice(0, 48);
    if (clean) state.convLabels[cid] = clean;
    else delete state.convLabels[cid];
    writeJsonStorage(STORAGE_LABELS_KEY, state.convLabels);
    state.lastConvListSig = '';
    state.lastQuickbarSig = '';
    renderConversationList(true);
    updateHeaderUI();
    showToast(clean ? ('Renamed to "' + clean + '"') : 'Conversation name reset');
  }

  function loadCustomMacros() {
    var arr = readJsonStorage(STORAGE_MACROS_KEY);
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (m) {
      return m && typeof m.id === 'string' && typeof m.label === 'string' && typeof m.prompt === 'string' && m.prompt.trim();
    }).slice(0, 10);
  }

  function saveCustomMacros() {
    writeJsonStorage(STORAGE_MACROS_KEY, state.customMacros);
  }

  function renderCustomMacros() {
    var host = el('agy-chat-custom-macros');
    if (!host) return;
    host.innerHTML = '';
    state.customMacros.forEach(function (m) {
      var wrap = document.createElement('span');
      wrap.className = 'agy-chat-macro-wrap';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-chat-macro-btn';
      btn.setAttribute('data-macro-prompt', m.prompt);
      btn.title = m.prompt;
      btn.textContent = m.label;
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'agy-chat-macro-del';
      del.setAttribute('data-macro-del', m.id);
      del.setAttribute('aria-label', 'Delete ' + m.label);
      del.textContent = '\u00D7';
      wrap.appendChild(btn);
      wrap.appendChild(del);
      host.appendChild(wrap);
    });
  }

  function addCustomMacro(label, prompt) {
    var p = String(prompt || '').trim();
    if (!p) return;
    var lbl = String(label || '').trim() || (p.length > 24 ? (p.slice(0, 22) + '...') : p);
    if (lbl.length > 28) lbl = lbl.slice(0, 26) + '..';
    var next = state.customMacros.filter(function (m) { return m.prompt !== p; });
    next.unshift({ id: 'm' + Date.now() + Math.floor(Math.random() * 100), label: lbl, prompt: p });
    state.customMacros = next.slice(0, 10);
    saveCustomMacros();
    renderCustomMacros();
    showToast('Saved quick prompt');
  }

  function removeCustomMacro(id) {
    state.customMacros = state.customMacros.filter(function (m) { return m.id !== id; });
    saveCustomMacros();
    renderCustomMacros();
    showToast('Removed quick prompt');
  }

  function isStandaloneApp() {
    try {
      return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    } catch (e) {
      return false;
    }
  }

  function hideInstallButtons() {
    var b1 = el('agy-chat-install-btn');
    var b2 = el('agy-chat-sso-install-btn');
    if (b1) b1.hidden = true;
    if (b2) b2.hidden = true;
  }

  function openInstallModal() {
    var modal = el('agy-chat-install-modal');
    if (!modal) return;
    var nativeBtn = el('agy-chat-install-native-btn');
    if (nativeBtn) nativeBtn.hidden = !state.deferredInstallPrompt;
    setDrawerOpen(false);
    modal.hidden = false;
    state.installModalOpen = true;
  }

  function closeInstallModal() {
    var modal = el('agy-chat-install-modal');
    if (modal) modal.hidden = true;
    state.installModalOpen = false;
  }

  async function triggerInstallApp() {
    if (state.deferredInstallPrompt) {
      try {
        await state.deferredInstallPrompt.prompt();
        var choice = await state.deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          state.deferredInstallPrompt = null;
          hideInstallButtons();
          closeInstallModal();
          showToast('AGY Chat added to Home Screen!');
          return;
        }
        return;
      } catch (e) {
        openInstallModal();
        return;
      }
    }
    openInstallModal();
  }

  function loadFontPref() {
    try {
      var v = localStorage.getItem(STORAGE_FONT_KEY);
      if (v === 'sm' || v === 'md' || v === 'lg') return v;
    } catch (e) {}
    return 'md';
  }

  function setFontPref(size, silent) {
    var clean = (size === 'sm' || size === 'md' || size === 'lg') ? size : 'md';
    state.fontSize = clean;
    try { localStorage.setItem(STORAGE_FONT_KEY, clean); } catch (e) {}
    var app = el('agy-chat-app');
    if (app) app.setAttribute('data-font-size', clean);
    if (!silent) {
      var lbl = clean === 'sm' ? 'Small' : (clean === 'lg' ? 'Large' : 'Medium');
      showToast('Text size: ' + lbl);
    }
  }

  function playChime() {
    try {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      var ctx = new AudioCtx();
      var now = ctx.currentTime;
      var notes = [523.25, 659.25];
      notes.forEach(function (freq, idx) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.05, now + idx * 0.09 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.1);
      });
      setTimeout(function () { try { ctx.close(); } catch (e) {} }, 400);
    } catch (e) {}
  }

  function loadSoundPref() {
    try { return localStorage.getItem(STORAGE_SOUND_KEY) === '1'; } catch (e) { return false; }
  }

  function setSoundPref(val) {
    state.soundEnabled = Boolean(val);
    try { localStorage.setItem(STORAGE_SOUND_KEY, state.soundEnabled ? '1' : '0'); } catch (e) {}
    showToast(state.soundEnabled ? 'Completion chime ON' : 'Completion chime OFF');
    if (state.soundEnabled) playChime();
  }

  function loadPromptHistory() {
    var arr = readJsonStorage(STORAGE_HIST_KEY);
    return Array.isArray(arr) ? arr.filter(function (s) { return typeof s === 'string' && s.trim(); }).slice(0, 25) : [];
  }

  function pushPromptHistory(text) {
    var clean = String(text || '').trim();
    if (!clean) return;
    var next = state.promptHistory.filter(function (item) { return item !== clean; });
    next.unshift(clean);
    state.promptHistory = next.slice(0, 25);
    writeJsonStorage(STORAGE_HIST_KEY, state.promptHistory);
  }

  function stepFindMatch(delta) {
    var marks = document.querySelectorAll('#agy-chat-messages mark.agy-chat-mark');
    var fc = el('agy-chat-find-count');
    if (!marks || marks.length === 0) return;
    marks.forEach(function (m) { m.classList.remove('is-current'); });
    state.findMatchIndex = (state.findMatchIndex + delta + marks.length) % marks.length;
    var active = marks[state.findMatchIndex];
    active.classList.add('is-current');
    if (typeof active.scrollIntoView === 'function') {
      try { active.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    }
    if (fc) {
      fc.textContent = (state.findMatchIndex + 1) + ' / ' + marks.length;
      fc.hidden = false;
    }
  }

  function saveDraft(cid, text) {
    var key = state.newConvMode ? '__new__' : (cid || '');
    if (!key) return;
    var map = readJsonStorage(STORAGE_DRAFTS_KEY) || {};
    var val = typeof text === 'string' ? text : '';
    if (val) map[key] = val;
    else delete map[key];
    writeJsonStorage(STORAGE_DRAFTS_KEY, map);
  }

  function loadDraft(cid) {
    var key = state.newConvMode ? '__new__' : (cid || '');
    if (!key) return '';
    var map = readJsonStorage(STORAGE_DRAFTS_KEY) || {};
    return (typeof map[key] === 'string') ? map[key] : '';
  }

  function showToast(msg) {
    var t = el('agy-chat-toast');
    if (!t || !msg) return;
    t.textContent = msg;
    t.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { t.hidden = true; }, 2200);
  }

  function loadPinnedCids() {
    var arr = readJsonStorage(STORAGE_PINS_KEY);
    return Array.isArray(arr) ? arr.filter(function (c) { return UUID_RE.test(String(c)); }) : [];
  }

  function togglePinCid(cid) {
    if (!UUID_RE.test(String(cid || ''))) return;
    var idx = state.pinnedCids.indexOf(cid);
    if (idx === -1) {
      state.pinnedCids.unshift(cid);
      showToast('Conversation pinned');
    } else {
      state.pinnedCids.splice(idx, 1);
      showToast('Conversation unpinned');
    }
    writeJsonStorage(STORAGE_PINS_KEY, state.pinnedCids);
    state.lastConvListSig = '';
    state.lastQuickbarSig = '';
    renderConversationList(true);
  }

  function loadHideToolsPref() {
    try { return localStorage.getItem(STORAGE_HIDE_TOOLS_KEY) === '1'; } catch (e) { return false; }
  }

  function setHideToolsPref(val) {
    state.hideToolOnly = Boolean(val);
    try { localStorage.setItem(STORAGE_HIDE_TOOLS_KEY, state.hideToolOnly ? '1' : '0'); } catch (e) {}
    var btn = el('agy-chat-tools-toggle');
    if (btn) {
      btn.classList.toggle('is-hidden-mode', state.hideToolOnly);
      btn.setAttribute('aria-pressed', state.hideToolOnly ? 'false' : 'true');
      btn.title = state.hideToolOnly ? 'Tool bubbles hidden (tap to show)' : 'Hide tool-only bubbles for cleaner reading';
    }
    state.lastStepsSig = '';
    renderMessages(state.lastSteps || [], false);
    showToast(state.hideToolOnly ? 'Clean reading mode (tools hidden)' : 'Showing all tool calls');
  }

  function fallbackCopyText(val) {
    try {
      var ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok ? Promise.resolve() : Promise.reject(new Error('Copy failed'));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  function copyTextToClipboard(txt) {
    var val = String(txt || '');
    if (!val) return Promise.reject(new Error('Empty'));
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(val).catch(function () {
        return fallbackCopyText(val);
      });
    }
    return fallbackCopyText(val);
  }

  function copyLastAgentReply() {
    var steps = Array.isArray(state.lastSteps) ? state.lastSteps : [];
    for (var i = steps.length - 1; i >= 0; i--) {
      var st = steps[i];
      if (!st) continue;
      var src = String(st.source || '').toUpperCase();
      var type = String(st.type || '').toUpperCase();
      var isUser = src === 'USER' || type === 'USER_INPUT' || type === 'USER_EXPLICIT';
      var txt = String(st.text || '').trim();
      if (!isUser && txt) {
        copyTextToClipboard(txt).then(function () {
          showToast('Copied last reply');
        }).catch(function () { showToast('Copy blocked by browser'); });
        return;
      }
    }
    showToast('No reply to copy yet');
  }

  function haptic(ms) {
    try {
      if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(ms || 10);
    } catch (e) {}
  }

  function exportCurrentChatMarkdown() {
    var steps = Array.isArray(state.lastSteps) ? state.lastSteps : [];
    if (steps.length === 0) {
      showToast('No messages to export');
      return;
    }
    var conv = state.conversations.find(function (c) { return c.conversationId === state.selectedCid; });
    var title = conv ? getConvDisplayTitle(conv) : ('Antigravity Chat ' + (state.selectedCid || '').slice(0, 8));
    var lines = ['# ' + title, '', '- Conversation ID: `' + (state.selectedCid || 'new') + '`', '- Exported: ' + new Date().toISOString(), ''];
    steps.forEach(function (step) {
      if (!step) return;
      var src = String(step.source || '').toUpperCase();
      var type = String(step.type || '').toUpperCase();
      var isUser = src === 'USER' || type === 'USER_INPUT' || type === 'USER_EXPLICIT';
      var text = String(step.text || '').trim();
      var tools = Array.isArray(step.toolCalls) ? step.toolCalls : [];
      if (/^(?:The following is a\s+)?<SYSTEM_MESSAGE>[\s\S]*<\/SYSTEM_MESSAGE>\s*$/i.test(text) && tools.length === 0) return;
      if (!text && tools.length === 0) return;
      var when = formatTimeShort(step.time || step.createdAt);
      lines.push('## ' + (isUser ? 'You' : 'Antigravity') + (when ? (' (' + when + ')') : ''));
      lines.push('');
      if (text) {
        lines.push(text);
        lines.push('');
      }
      if (!isUser && tools.length > 0 && !state.hideToolOnly) {
        lines.push('_Tools: ' + tools.map(function (t) { return t && (t.name || t.tool || String(t)); }).filter(Boolean).join(', ') + '_');
        lines.push('');
      }
    });
    try {
      var blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'agy-chat-' + ((state.selectedCid || 'export').slice(0, 8)) + '.md';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showToast('Exported Markdown');
      haptic(12);
    } catch (e) {
      showToast('Export unavailable');
    }
  }

  var SLASH_COMMANDS = [
    { cmd: '/usage', desc: 'Show live Gemini / Claude quota & tokens (instant)', local: true },
    { cmd: '/quota', desc: 'Alias for /usage', local: true },
    { cmd: '/burn', desc: 'Check quota burn window & reset countdown', local: true },
    { cmd: '/status', desc: 'Show live homelab, tasks & DR health (instant)', local: true },
    { cmd: '/health', desc: 'Alias for /status', local: true },
    { cmd: '/tools', desc: 'Toggle tool-only bubbles for clean reading', local: true },
    { cmd: '/find', desc: 'Search inside this conversation', local: true },
    { cmd: '/pin', desc: 'Pin or unpin current conversation', local: true },
    { cmd: '/copy', desc: 'Copy latest Antigravity reply', local: true },
    { cmd: '/export', desc: 'Download this conversation as Markdown (.md)', local: true },
    { cmd: '/sound', desc: 'Toggle soft audio chime when agent finishes', local: true },
    { cmd: '/font', desc: 'Text size: /font sm|md|lg (or cycles)', local: true },
    { cmd: '/install', desc: 'Add AGY Chat icon to your phone home screen', local: true },
    { cmd: '/rename ', desc: 'Nickname current chat: /rename Bedtime Ops (blank resets)', local: true },
    { cmd: '/macro ', desc: 'Save 1-tap prompt: /macro Label | Prompt text', local: true },
    { cmd: '/new', desc: 'Start a new conversation (optional: /new home)', local: true },
    { cmd: '/parallel ', desc: 'Run prompt immediately in a parallel conversation', local: true },
    { cmd: '/jobs', desc: 'View or stop background parallel tasks', local: true },
    { cmd: '/switch', desc: 'Open conversation drawer', local: true },
    { cmd: '/refresh', desc: 'Force refresh chats, transcript & quota', local: true },
    { cmd: '/model', desc: 'Switch model: /model fast|balanced|neon|opus|sonnet|deep|auto', local: true },
    { cmd: '/wake', desc: 'Send Wake-on-LAN packet to Desktop PC', local: true },
    { cmd: '/help', desc: 'Show available slash commands', local: true },
    { cmd: '/boost ', desc: 'Send prompt to agent with /boost orchestration', local: false },
    { cmd: '/plan ', desc: 'Send prompt to agent with /plan mode', local: false },
    { cmd: '/compact', desc: 'Send /compact to agent conversation', local: false }
  ];

  function hideSlashMenu() {
    var menu = el('agy-chat-slash-menu');
    if (menu) menu.hidden = true;
    state.slashMatches = [];
    state.slashIndex = 0;
  }

  function renderSlashMenu(rawVal) {
    var menu = el('agy-chat-slash-menu');
    if (!menu || !state.authenticated) return;
    var val = String(rawVal || '');
    if (!val.startsWith('/') || val.indexOf(' ') !== -1) {
      hideSlashMenu();
      return;
    }
    var q = val.toLowerCase();
    var matches = SLASH_COMMANDS.filter(function (item) {
      return item.cmd.toLowerCase().indexOf(q) === 0;
    });
    if (matches.length === 0) {
      hideSlashMenu();
      return;
    }
    state.slashMatches = matches;
    if (state.slashIndex >= matches.length) state.slashIndex = 0;
    menu.innerHTML = '';
    matches.forEach(function (item, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-chat-slash-item' + (idx === state.slashIndex ? ' is-active' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === state.slashIndex ? 'true' : 'false');
      btn.setAttribute('data-cmd', item.cmd);
      var cSpan = document.createElement('span');
      cSpan.className = 'agy-chat-slash-cmd';
      cSpan.textContent = item.cmd.trim();
      var dSpan = document.createElement('span');
      dSpan.className = 'agy-chat-slash-desc';
      dSpan.textContent = item.desc;
      btn.appendChild(cSpan);
      btn.appendChild(dSpan);
      menu.appendChild(btn);
    });
    menu.hidden = false;
  }

  function applySlashSelection(cmd) {
    var ta = el('agy-chat-textarea');
    if (!ta) return;
    hideSlashMenu();
    var entry = SLASH_COMMANDS.find(function (c) { return c.cmd === cmd; });
    if (entry && entry.local && cmd !== '/model' && cmd !== '/rename ' && cmd !== '/macro ' && cmd !== '/parallel ') {
      ta.value = cmd;
      sendChatPrompt();
      return;
    }
    ta.value = cmd === '/model' ? '/model ' : cmd;
    autoResizeTextarea(ta);
    ta.focus();
  }

  function handleLocalSlashCommand(text) {
    var parts = text.trim().split(/\s+/);
    var head = (parts[0] || '').toLowerCase();
    var arg = (parts[1] || '').toLowerCase();

    if (head === '/usage' || head === 'usage' || head === '/quota' || head === 'quota' || head === '/burn') {
      fetchUsage(true);
      return true;
    }
    if (head === '/status' || head === 'status' || head === '/health' || head === 'health') {
      fetchClusterStatus(true, false);
      return true;
    }
    if (head === '/sound' || head === '/chime') {
      setSoundPref(!state.soundEnabled);
      return true;
    }
    if (head === '/tools') {
      setHideToolsPref(!state.hideToolOnly);
      return true;
    }
    if (head === '/find') {
      var fb = el('agy-chat-findbar');
      var fi = el('agy-chat-find-input');
      var rest = text.trim().slice(head.length).trim();
      if (fb) fb.hidden = false;
      if (fi) {
        fi.value = rest;
        fi.focus();
      }
      state.inChatQuery = rest;
      state.lastStepsSig = '';
      renderMessages(state.lastSteps || [], false);
      return true;
    }
    if (head === '/pin') {
      if (state.selectedCid) togglePinCid(state.selectedCid);
      return true;
    }
    if (head === '/copy') {
      copyLastAgentReply();
      return true;
    }
    if (head === '/export') {
      exportCurrentChatMarkdown();
      return true;
    }
    if (head === '/new') {
      enterNewConversationMode(arg === 'home' ? 'home' : 'website');
      return true;
    }
    if (head === '/parallel') {
      var pRest = text.trim().slice(head.length).trim();
      var pWs = inferSelectedWorkspaceAlias();
      enterNewConversationMode(pWs);
      if (pRest) {
        setTimeout(function () {
          var taEl = el('agy-chat-textarea');
          if (taEl) {
            taEl.value = pRest;
            autoResizeTextarea(taEl);
            sendChatPrompt();
          }
        }, 10);
      }
      return true;
    }
    if (head === '/switch' || head === '/chats') {
      setDrawerOpen(true);
      return true;
    }
    if (head === '/jobs' || head === '/tasks') {
      state.jobsOpen = true;
      renderJobsPanel();
      return true;
    }
    if (head === '/refresh') {
      state.convRev = '';
      if (state.selectedCid) delete state.txRevByCid[state.selectedCid];
      fetchConversations(false);
      fetchUsage(false);
      if (state.selectedCid && !state.newConvMode) fetchTranscript(true, false);
      return true;
    }
    if (head === '/wake') {
      triggerWakeDesktop();
      return true;
    }
    if (head === '/model') {
      var modelMap = {
        fast: 'Gemini Helium (Low)',
        low: 'Gemini Helium (Low)',
        'helium-low': 'Gemini Helium (Low)',
        balanced: 'Gemini Helium (Medium)',
        helium: 'Gemini Helium (Medium)',
        'helium-med': 'Gemini Helium (Medium)',
        'helium-high': 'Gemini Helium (High)',
        'helium-xhigh': 'Gemini Helium (XHigh)',
        'neon-low': 'Gemini Neon (Low)',
        'neon-med': 'Gemini Neon (Medium)',
        neon: 'Gemini Neon (High)',
        'neon-high': 'Gemini Neon (High)',
        'neon-xhigh': 'Gemini Neon (XHigh)',
        max: 'Gemini Neon (XHigh)',
        'hydrogen-low': 'Gemini Hydrogen (Low)',
        'hydrogen-med': 'Gemini Hydrogen (Medium)',
        hydrogen: 'Gemini Hydrogen (High)',
        'hydrogen-high': 'Gemini Hydrogen (High)',
        'hydrogen-xhigh': 'Gemini Hydrogen (XHigh)',
        'carbon-low': 'Gemini Carbon (Low)',
        'carbon-med': 'Gemini Carbon (Medium)',
        carbon: 'Gemini Carbon (High)',
        'carbon-high': 'Gemini Carbon (High)',
        deep: 'Orchestrator (Neon)',
        orch: 'Orchestrator (Neon)',
        orchestrator: 'Orchestrator (Neon)',
        'orch-carbon': 'Orchestrator (Carbon)',
        'sonnet-low': 'Claude Sonnet 5.5 (Low)',
        'sonnet-med': 'Claude Sonnet 5.5 (Medium)',
        sonnet: 'Claude Sonnet 5.5 (High)',
        'sonnet-high': 'Claude Sonnet 5.5 (High)',
        'opus-low': 'Claude Opus 5.5 (Low)',
        'opus-med': 'Claude Opus 5.5 (Medium)',
        opus: 'Claude Opus 5.5 (High)',
        'opus-high': 'Claude Opus 5.5 (High)',
        auto: '',
        default: ''
      };
      if (Object.prototype.hasOwnProperty.call(modelMap, arg)) {
        saveModelPref(modelMap[arg]);
        var mSel = el('agy-chat-model-select');
        if (mSel) mSel.value = modelMap[arg];
        showErrorBar('');
        showToast('Model: ' + (modelMap[arg] || 'Auto (Default)'));
      } else {
        showToast('Usage: /model fast | balanced | neon | opus | sonnet | deep | auto');
      }
      return true;
    }
    if (head === '/font') {
      var fMap = { sm: 'sm', small: 'sm', md: 'md', medium: 'md', lg: 'lg', large: 'lg' };
      var nextSize = Object.prototype.hasOwnProperty.call(fMap, arg)
        ? fMap[arg]
        : (state.fontSize === 'md' ? 'lg' : (state.fontSize === 'lg' ? 'sm' : 'md'));
      setFontPref(nextSize, false);
      return true;
    }
    if (head === '/install') {
      triggerInstallApp();
      return true;
    }
    if (head === '/rename') {
      if (!state.selectedCid) {
        showToast('Select a conversation first');
        return true;
      }
      var newLbl = text.trim().slice(head.length).trim();
      setConvLabel(state.selectedCid, newLbl);
      return true;
    }
    if (head === '/macro') {
      var mRest = text.trim().slice(head.length).trim();
      if (!mRest) {
        showToast('Usage: /macro Label | Prompt text');
        return true;
      }
      var pipeIdx = mRest.indexOf('|');
      var mLbl = '';
      var mPrompt = '';
      if (pipeIdx !== -1) {
        mLbl = mRest.slice(0, pipeIdx).trim();
        mPrompt = mRest.slice(pipeIdx + 1).trim();
      } else {
        mPrompt = mRest;
        mLbl = mRest.length > 24 ? (mRest.slice(0, 22) + '...') : mRest;
      }
      if (!mPrompt) {
        showToast('Usage: /macro Label | Prompt text');
        return true;
      }
      addCustomMacro(mLbl, mPrompt);
      return true;
    }
    if (head === '/help') {
      var panel = el('agy-chat-usage-panel');
      state.statusOpen = false;
      renderStatusPanel('');
      state.jobsOpen = false;
      renderJobsPanel();
      state.usageOpen = false;
      state.helpOpen = true;
      if (panel) {
        panel.innerHTML = '<div class="agy-chat-usage-head"><span class="agy-chat-usage-title">Slash Commands</span>' +
          '<button type="button" class="agy-chat-usage-mini-btn" id="agy-chat-help-close">&times;</button></div>' +
          '<div class="agy-chat-usage-foot" style="margin-top:0;padding-top:0;border-top:0;">' +
          SLASH_COMMANDS.map(function (c) {
            return '<span><strong>' + escapeHtml(c.cmd.trim()) + '</strong> \u2014 ' + escapeHtml(c.desc) + '</span>';
          }).join('') + '</div>';
        panel.hidden = false;
        var hc = el('agy-chat-help-close');
        if (hc) hc.addEventListener('click', function () {
          state.helpOpen = false;
          panel.hidden = true;
          updateJumpButton();
        });
      }
      updateJumpButton();
      return true;
    }
    return false;
  }

  function clearCaches() {
    try {
      localStorage.removeItem(STORAGE_CONV_CACHE_KEY);
      localStorage.removeItem(STORAGE_TX_CACHE_KEY);
    } catch (e) {}
    state.convRev = '';
    state.txRevByCid = {};
    state.memTxCache = {};
    state.prefetchAtByCid = {};
    state.lastConvListSig = '';
    state.lastQuickbarSig = '';
    state.expandedSteps = {};
  }

  function readJsonStorage(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeJsonStorage(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      // Ignore quota errors cleanly.
    }
  }

  function loadModelPref() {
    try {
      var saved = localStorage.getItem(STORAGE_MODEL_KEY);
      if (saved !== null) return saved;
    } catch (e) {}
    return 'Gemini Helium (Low)';
  }

  function saveModelPref(val) {
    state.modelPref = String(val || '');
    try { localStorage.setItem(STORAGE_MODEL_KEY, state.modelPref); } catch (e) {}
  }

  function saveConvCache() {
    writeJsonStorage(STORAGE_CONV_CACHE_KEY, {
      conversations: state.conversations.slice(0, 30),
      remoteControl: state.remoteControl,
      desktopOnline: state.desktopOnline,
      savedAt: Date.now()
    });
  }

  function loadConvCache() {
    var cached = readJsonStorage(STORAGE_CONV_CACHE_KEY);
    if (!cached || !Array.isArray(cached.conversations) || cached.conversations.length === 0) return false;
    state.conversations = cached.conversations;
    if (cached.remoteControl) state.remoteControl = cached.remoteControl;
    if (typeof cached.desktopOnline === 'boolean') state.desktopOnline = cached.desktopOnline;
    return true;
  }

  function saveTxCache(cid, steps) {
    if (!UUID_RE.test(String(cid || '')) || !Array.isArray(steps)) return;
    state.memTxCache[cid] = { steps: steps, ts: Date.now() };
    var memKeys = Object.keys(state.memTxCache);
    if (memKeys.length > 16) {
      memKeys.sort(function (a, b) { return (state.memTxCache[a].ts || 0) - (state.memTxCache[b].ts || 0); });
      while (memKeys.length > 16) {
        delete state.memTxCache[memKeys.shift()];
      }
    }
    var map = readJsonStorage(STORAGE_TX_CACHE_KEY) || {};
    var slim = steps.slice(-40).map(function (st) {
      var txt = String(st.text || '');
      if (txt.length > 2500) txt = txt.slice(0, 2497) + '...';
      return {
        step: st.step,
        time: st.time,
        createdAt: st.createdAt,
        source: st.source,
        type: st.type,
        text: txt,
        toolCalls: Array.isArray(st.toolCalls) ? st.toolCalls.slice(0, 6) : []
      };
    });
    map[cid] = { steps: slim, ts: Date.now() };
    var keys = Object.keys(map);
    if (keys.length > TX_CACHE_MAX_CHATS) {
      keys.sort(function (a, b) { return (map[a].ts || 0) - (map[b].ts || 0); });
      while (keys.length > TX_CACHE_MAX_CHATS) {
        delete map[keys.shift()];
      }
    }
    try {
      var serialized = JSON.stringify(map);
      if (serialized.length < 220000) localStorage.setItem(STORAGE_TX_CACHE_KEY, serialized);
    } catch (e) {}
  }

  function loadTxCache(cid) {
    if (!UUID_RE.test(String(cid || ''))) return null;
    if (state.memTxCache[cid] && Array.isArray(state.memTxCache[cid].steps)) {
      return state.memTxCache[cid].steps;
    }
    var map = readJsonStorage(STORAGE_TX_CACHE_KEY);
    if (!map || !map[cid] || !Array.isArray(map[cid].steps)) return null;
    return map[cid].steps;
  }

  function updateConnHint() {
    var hint = el('agy-chat-conn-hint');
    if (!hint) return;
    if (!state.authenticated) {
      hint.textContent = '';
      return;
    }
    var via = state.gatewayBase === LAN_GATEWAY ? 'LAN' : 'WAN';
    var base = state.lastRttMs !== null ? (via + ' \u00B7 ' + state.lastRttMs + 'ms') : via;
    var ta = el('agy-chat-textarea');
    hint.textContent = (ta && ta.value.length > 200) ? (ta.value.length + ' chars \u00B7 ' + base) : base;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeHttpsUrl(rawUrl) {
    var s = String(rawUrl || '').trim();
    if (/^https:\/\/[^\s<>"']+$/i.test(s)) return s;
    return '';
  }

  function formatInlineMarkdown(escapedText) {
    var tokens = [];
    var text = escapedText.replace(/`([^`\n]+)`/g, function (_, code) {
      var idx = tokens.length;
      tokens.push('<code class="agy-chat-inline-code" title="Tap to copy">' + code + '</code>');
      return '\u0000CODE' + idx + '\u0000';
    });

    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
    text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    text = text.replace(/\[([^\]]+)\]\((file:\/\/\/[^\s)]+)\)/gi, function (_, label, rawFileUrl) {
      var cleanUrl = rawFileUrl.replace(/&amp;/g, '&');
      var lineRef = '';
      var hashIdx = cleanUrl.indexOf('#');
      var pathPart = hashIdx !== -1 ? cleanUrl.slice(0, hashIdx) : cleanUrl;
      var fragPart = hashIdx !== -1 ? cleanUrl.slice(hashIdx + 1) : '';
      var mLine = /^L(\d+)(?:-L?(\d+))?$/i.exec(fragPart);
      if (mLine) {
        lineRef = ':' + mLine[1] + (mLine[2] ? ('-' + mLine[2]) : '');
      }
      var decodedPath = pathPart.replace(/^file:\/\/\//i, '');
      try { decodedPath = decodeURIComponent(decodedPath); } catch (e) {}
      if (/^[A-Za-z]:\//.test(decodedPath)) {
        decodedPath = decodedPath.replace(/\//g, '\\');
      }
      var copyTarget = decodedPath + lineRef;
      var dispLabel = label;
      if (lineRef && dispLabel.indexOf(lineRef) === -1 && dispLabel.indexOf('#L') === -1) {
        dispLabel = dispLabel + lineRef;
      }
      return '<button type="button" class="agy-chat-file-pill" data-file-path="' + escapeHtml(copyTarget) + '" title="Tap to copy: ' + escapeHtml(copyTarget) + '">' + dispLabel + '</button>';
    });

    text = text.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/gi, function (_, label, url) {
      var safe = sanitizeHttpsUrl(url.replace(/&amp;/g, '&'));
      if (!safe) return label;
      return '<a href="' + escapeHtml(safe) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });

    text = text.replace(/(^|[\s(])(https:\/\/[^\s<)]+)/gi, function (match, prefix, url) {
      var clean = url.replace(/[.,;:!?]+$/, '');
      var trail = url.slice(clean.length);
      var safe = sanitizeHttpsUrl(clean.replace(/&amp;/g, '&'));
      if (!safe) return match;
      return prefix + '<a href="' + escapeHtml(safe) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(clean) + '</a>' + trail;
    });

    text = text.replace(/\u0000CODE(\d+)\u0000/g, function (_, idx) {
      return tokens[Number(idx)] || '';
    });

    return text;
  }

  function splitPipeRow(line) {
    var s = String(line || '').trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }

  function isTableSepRow(line) {
    return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(String(line || ''));
  }

  function renderTextBlock(rawBlock) {
    var escaped = escapeHtml(rawBlock);
    var lines = escaped.split(/\r?\n/);
    var out = [];
    var listMode = '';
    var inQuote = false;

    function closeBlocks() {
      if (listMode === 'ul') out.push('</ul>');
      else if (listMode === 'ol') out.push('</ol>');
      listMode = '';
      if (inQuote) {
        out.push('</blockquote>');
        inQuote = false;
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];

      if (line.indexOf('|') !== -1 && i + 1 < lines.length && isTableSepRow(lines[i + 1])) {
        closeBlocks();
        var headCells = splitPipeRow(line);
        var sepCells = splitPipeRow(lines[i + 1]);
        var aligns = sepCells.map(function (cell) {
          var leftC = cell.charAt(0) === ':';
          var rightC = cell.charAt(cell.length - 1) === ':';
          if (leftC && rightC) return 'center';
          if (rightC) return 'right';
          return 'left';
        });
        var theadHtml = '<tr>' + headCells.map(function (cell, idx) {
          var al = aligns[idx] || 'left';
          return '<th style="text-align:' + al + '">' + formatInlineMarkdown(cell) + '</th>';
        }).join('') + '</tr>';
        var bodyRows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('|') !== -1) {
          var rCells = splitPipeRow(lines[i]);
          var trHtml = '<tr>' + headCells.map(function (_, idx) {
            var al = aligns[idx] || 'left';
            var val = idx < rCells.length ? rCells[idx] : '';
            return '<td style="text-align:' + al + '">' + formatInlineMarkdown(val) + '</td>';
          }).join('') + '</tr>';
          bodyRows.push(trHtml);
          i++;
        }
        i--;
        out.push('<div class="agy-chat-table-wrap"><table class="agy-chat-md-table"><thead>' + theadHtml + '</thead><tbody>' + bodyRows.join('') + '</tbody></table></div>');
        continue;
      }

      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        closeBlocks();
        out.push('<hr class="agy-chat-md-hr">');
        continue;
      }

      var quoteMatch = line.match(/^\s*&gt;\s?(.*)$/);
      if (quoteMatch) {
        if (listMode === 'ul') { out.push('</ul>'); listMode = ''; }
        else if (listMode === 'ol') { out.push('</ol>'); listMode = ''; }
        if (!inQuote) {
          out.push('<blockquote class="agy-chat-md-quote">');
          inQuote = true;
        }
        if (quoteMatch[1].trim() !== '') {
          out.push('<p class="agy-chat-md-p">' + formatInlineMarkdown(quoteMatch[1]) + '</p>');
        }
        continue;
      }

      var headingMatch = line.match(/^\s{0,3}(#{1,3})\s+(.*)$/);
      var bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
      var orderedMatch = line.match(/^\s*\d+\.\s+(.*)$/);
      if (headingMatch) {
        closeBlocks();
        var lvl = headingMatch[1].length;
        out.push('<div class="agy-chat-md-h agy-chat-md-h' + lvl + '">' + formatInlineMarkdown(headingMatch[2]) + '</div>');
      } else if (bulletMatch) {
        if (inQuote) { out.push('</blockquote>'); inQuote = false; }
        if (listMode === 'ol') { out.push('</ol>'); listMode = ''; }
        if (listMode !== 'ul') {
          out.push('<ul class="agy-chat-md-list">');
          listMode = 'ul';
        }
        out.push('<li>' + formatInlineMarkdown(bulletMatch[1]) + '</li>');
      } else if (orderedMatch) {
        if (inQuote) { out.push('</blockquote>'); inQuote = false; }
        if (listMode === 'ul') { out.push('</ul>'); listMode = ''; }
        if (listMode !== 'ol') {
          out.push('<ol class="agy-chat-md-ol">');
          listMode = 'ol';
        }
        out.push('<li>' + formatInlineMarkdown(orderedMatch[1]) + '</li>');
      } else {
        closeBlocks();
        if (line.trim() === '') {
          if (out.length > 0 && out[out.length - 1] !== '<div class="agy-chat-md-gap"></div>') {
            out.push('<div class="agy-chat-md-gap"></div>');
          }
        } else {
          out.push('<p class="agy-chat-md-p">' + formatInlineMarkdown(line) + '</p>');
        }
      }
    }
    closeBlocks();
    return out.join('');
  }

  function highlightCodeSafe(escapedCode) {
    if (!escapedCode || escapedCode.length > 12000) return escapedCode;
    var re = /(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;|&#39;(?:\\.|[^&]|&(?!#39;))*?&#39;|\/\/[^\n]*|(^|[ \t])(#[^\n]*)|\$[a-zA-Z_][a-zA-Z0-9_]*|\b(?:const|let|var|function|return|async|await|if|else|elseif|for|foreach|while|try|catch|finally|param|switch|break|continue|true|false|null|import|from|export|class|new|def|in|and|or|not|elif|Write-Host|Invoke-RestMethod|Get-Content|Set-Content|Test-Path)\b|\b\d+(?:\.\d+)?\b)/gm;
    return escapedCode.replace(re, function (m, _full, leadWs, hashCmt) {
      if (hashCmt) return leadWs + '<span class="tok-cmt">' + hashCmt + '</span>';
      if (m.indexOf('//') === 0) return '<span class="tok-cmt">' + m + '</span>';
      if (m.indexOf('&quot;') === 0 || m.indexOf('&#39;') === 0) return '<span class="tok-str">' + m + '</span>';
      if (m.charAt(0) === '$') return '<span class="tok-var">' + m + '</span>';
      if (/^\d/.test(m)) return '<span class="tok-num">' + m + '</span>';
      return '<span class="tok-kw">' + m + '</span>';
    });
  }

  // Strictly XSS-safe Markdown: split fenced code blocks, escape HTML before formatting.
  function renderSafeMarkdown(raw) {
    var src = String(raw || '');
    if (!src) return '';
    var parts = src.split(/(```[\s\S]*?```)/g);
    var html = [];

    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      if (part.indexOf('```') === 0 && part.lastIndexOf('```') > 2) {
        var inner = part.slice(3, -3);
        var nl = inner.indexOf('\n');
        var lang = '';
        var code = inner;
        if (nl !== -1) {
          var firstLine = inner.slice(0, nl).trim();
          if (/^[a-zA-Z0-9_+-]{1,20}$/.test(firstLine)) {
            lang = firstLine;
            code = inner.slice(nl + 1);
          }
        }
        code = code.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
        var lineCount = code ? code.split(/\r?\n/).length : 0;
        var langBadge = lang ? '<span class="agy-chat-code-lang">' + escapeHtml(lang) + '</span>' : '';
        var linesBadge = lineCount >= 4 ? '<span class="agy-chat-code-lines">' + lineCount + ' lines</span>' : '';
        var wrapBtn = '<button type="button" class="agy-chat-wrap-btn" aria-pressed="false" aria-label="Toggle line wrap">Wrap</button>';
        var copyBtn = '<button type="button" class="agy-chat-copy-btn" aria-label="Copy code">Copy</button>';
        html.push('<pre class="agy-chat-code-block"><div class="agy-chat-code-head">' + langBadge + linesBadge + '<span class="agy-chat-code-actions">' + wrapBtn + copyBtn + '</span></div><code>' + highlightCodeSafe(escapeHtml(code)) + '</code></pre>');
      } else {
        html.push(renderTextBlock(part));
      }
    }
    return html.join('');
  }

  function makeSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      try { return AbortSignal.timeout(ms); } catch (e) {}
    }
    return undefined;
  }

  function getAdminKey() {
    try {
      return sessionStorage.getItem('dr_admin_key') || '';
    } catch (e) {
      return '';
    }
  }

  function getAuthHeaders(extra) {
    if (typeof window.getAdminAuthHeaders === 'function') {
      return window.getAdminAuthHeaders(extra || {});
    }
    var h = Object.assign({}, extra || {});
    var k = getAdminKey();
    if (k) h['X-Admin-Key'] = k;
    return h;
  }

  function isLocalAuth() {
    if (typeof window.isSSOAuthenticated === 'function') {
      try { return Boolean(window.isSSOAuthenticated()); } catch (e) {}
    }
    return Boolean(state.authenticated || getAdminKey());
  }

  function parseJsonResponse(res) {
    var ct = '';
    try {
      if (res.headers && typeof res.headers.get === 'function') {
        ct = (res.headers.get('content-type') || '').toLowerCase();
      }
    } catch (e) {}
    if (!res.ok) {
      var httpErr = new Error('HTTP ' + res.status);
      httpErr.status = res.status;
      throw httpErr;
    }
    if (ct && ct.indexOf('application/json') === -1) {
      var authErr = new Error('CF Access HTML Redirect');
      authErr.status = 401;
      throw authErr;
    }
    return res.json();
  }

  function isAuthFailure(err) {
    if (!err) return false;
    var msg = String(err.message || '');
    return err.status === 401 || err.status === 403 || err.name === 'SyntaxError' || /CF Access HTML Redirect/i.test(msg);
  }

  function isNetworkFailure(err) {
    if (!err) return false;
    var msg = String(err.message || '');
    return err.name === 'TypeError' || err.name === 'AbortError' || err.name === 'TimeoutError' || /Failed to fetch|NetworkError|timed out/i.test(msg);
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || /The operation was aborted|aborted/i.test(String(err.message || ''))));
  }

  async function apiFetch(path, options, timeoutMs) {
    var externalSignal = (options && options.signal) ? options.signal : null;
    var opts = Object.assign({
      credentials: 'include',
      headers: getAuthHeaders()
    }, options || {});
    if (options && options.headers) {
      opts.headers = getAuthHeaders(options.headers);
    }
    delete opts.signal;

    var bases = state.gatewayBase === LAN_GATEWAY ? [LAN_GATEWAY, GATEWAY] : [GATEWAY, LAN_GATEWAY];
    var lastErr = null;
    for (var i = 0; i < bases.length; i++) {
      if (externalSignal && externalSignal.aborted) {
        var abErr = new Error('Request aborted');
        abErr.name = 'AbortError';
        throw abErr;
      }
      var base = bases[i];
      var fetchOpts = Object.assign({}, opts);
      if (base === LAN_GATEWAY && !getAdminKey()) {
        fetchOpts.credentials = 'include';
      }
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = null;
      var onExtAbort = null;
      var attemptTimeout = (base === LAN_GATEWAY && i === 0) ? Math.min(timeoutMs || 10000, 1800) : (timeoutMs || 10000);
      if (ctrl) {
        timer = setTimeout(function () {
          try { ctrl.abort(); } catch (e) {}
        }, attemptTimeout);
        if (externalSignal) {
          onExtAbort = function () { try { ctrl.abort(); } catch (e) {} };
          if (externalSignal.aborted) onExtAbort();
          else externalSignal.addEventListener('abort', onExtAbort, { once: true });
        }
        fetchOpts.signal = ctrl.signal;
      } else {
        fetchOpts.signal = makeSignal(attemptTimeout);
      }
      try {
        var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        var res = await fetch(base + path, fetchOpts);
        var data = await parseJsonResponse(res);
        var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        state.lastRttMs = Math.max(1, Math.round(t1 - t0));
        state.gatewayBase = base;
        updateConnHint();
        return data;
      } catch (err) {
        lastErr = err;
        if (externalSignal && externalSignal.aborted) {
          throw err;
        }
        if (isAuthFailure(err) || (err && err.status >= 400 && err.status < 500)) {
          throw err;
        }
        if (!isNetworkFailure(err)) {
          throw err;
        }
      } finally {
        if (timer) clearTimeout(timer);
        if (externalSignal && onExtAbort) {
          try { externalSignal.removeEventListener('abort', onExtAbort); } catch (e) {}
        }
      }
    }
    throw lastErr || new Error('Gateway unreachable');
  }

  function getRelativeTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    var ms = d.getTime();
    if (!Number.isFinite(ms)) return '';
    var diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 45) return 'now';
    if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm ago';
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h ago';
    return Math.floor(diffSec / 86400) + 'd ago';
  }

  function formatTimeShort(value) {
    if (!value) return '';
    var s = String(value);
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return s.slice(0, 5);
    var d = new Date(s);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function workspaceLabel(ws) {
    var s = String(ws || '').trim();
    if (!s) return '';
    var parts = s.replace(/[\\/]+$/, '').split(/[\\/]/);
    return parts[parts.length - 1] || s;
  }

  function getJobForCid(cid) {
    if (!cid) return null;
    if (state.currentJob && state.currentJob.conversationId === cid) {
      return state.currentJob;
    }
    if (state.jobs && state.jobs.byCid && state.jobs.byCid[cid]) {
      return state.jobs.byCid[cid];
    }
    return null;
  }

  function isJobActive(job) {
    if (!job || !job.status) return false;
    var s = String(job.status).toLowerCase();
    return s === 'queued' || s === 'running';
  }

  function getUrlCid() {
    try {
      var params = new URLSearchParams(window.location.search);
      var c = (params.get('cid') || '').trim();
      return UUID_RE.test(c) ? c : '';
    } catch (e) {
      return '';
    }
  }

  function getStoredCid() {
    try {
      var c = (localStorage.getItem(STORAGE_CID_KEY) || '').trim();
      return UUID_RE.test(c) ? c : '';
    } catch (e) {
      return '';
    }
  }

  function persistCid(cid) {
    var clean = UUID_RE.test(String(cid || '')) ? String(cid) : '';
    state.selectedCid = clean;
    try {
      if (clean) localStorage.setItem(STORAGE_CID_KEY, clean);
      else localStorage.removeItem(STORAGE_CID_KEY);
    } catch (e) {}
    try {
      var url = new URL(window.location.href);
      if (clean) url.searchParams.set('cid', clean);
      else url.searchParams.delete('cid');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch (e) {}
  }

  function triggerSsoLogin() {
    if (typeof window.unlockSSO === 'function') {
      window.unlockSSO('m365');
      return;
    }
    var returnUrl = encodeURIComponent(window.location.href);
    window.location.href = GATEWAY + '/api/sso/login?next=' + returnUrl;
  }

  function triggerSsoLock() {
    clearCaches();
    if (typeof window.lockSSO === 'function') {
      window.lockSSO();
      return;
    }
    try { sessionStorage.removeItem('dr_admin_key'); } catch (e) {}
    state.authenticated = false;
    state.authEmail = '';
    if (state.txAbortCtrl) {
      try { state.txAbortCtrl.abort(); } catch (e) {}
      state.txAbortCtrl = null;
    }
    stopPolling();
    renderChatAuthState();
  }

  async function verifySession() {
    if (getAdminKey()) {
      state.authenticated = true;
      state.authCheckError = '';
      return true;
    }
    try {
      var data = await apiFetch('/api/auth/verify', { method: 'GET' }, 6000);
      if (data && data.status === 'authorized') {
        state.authenticated = true;
        state.authEmail = data.email || '';
        state.authCheckError = '';
        return true;
      }
      state.authenticated = false;
      state.authCheckError = '';
      return false;
    } catch (err) {
      state.authenticated = false;
      if (isAuthFailure(err)) {
        state.authCheckError = '';
      } else {
        state.authCheckError = 'Gateway is currently unreachable. Ensure you are online or try again.';
      }
      return false;
    }
  }

  function setDrawerOpen(open) {
    var sidebar = el('agy-chat-sidebar');
    var backdrop = el('agy-chat-backdrop');
    var toggle = el('agy-chat-drawer-toggle');
    if (sidebar) sidebar.classList.toggle('is-open', Boolean(open));
    if (backdrop) backdrop.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function showErrorBar(msg, showRetry) {
    var bar = el('agy-chat-error-bar');
    if (!bar) return;
    if (!msg) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = '';
    var span = document.createElement('span');
    span.className = 'agy-chat-error-msg';
    span.textContent = msg;
    bar.appendChild(span);
    if (showRetry && state.lastFailedPrompt) {
      var retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'agy-chat-btn-ghost agy-chat-retry-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', function () {
        var fp = state.lastFailedPrompt;
        if (!fp) return;
        var ta = el('agy-chat-textarea');
        if (ta) {
          ta.value = fp.text;
          autoResizeTextarea(ta);
        }
        showErrorBar('');
        sendChatPrompt();
      });
      bar.appendChild(retryBtn);
    }
    bar.hidden = false;
  }

  function updateWakeBannerUI() {
    var banner = el('agy-chat-wake-banner');
    if (!banner) return;
    banner.hidden = state.desktopOnline !== false;
  }

  async function triggerWakeDesktop() {
    var btn = el('agy-chat-wake-btn');
    var detail = el('agy-chat-wake-detail');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Waking...';
    }
    if (detail) detail.textContent = 'Sending Wake-on-LAN packet to desktop...';
    try {
      var res = await apiFetch('/api/wake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'desktop' })
      }, 12000);
      if (detail) detail.textContent = (res && res.message) ? res.message : 'Magic packet sent. Waiting for desktop to come online...';
      if (btn) btn.textContent = 'Sent';
      setTimeout(function () {
        if (btn) { btn.disabled = false; btn.textContent = 'Wake PC'; }
        fetchConversations(true);
      }, 4500);
    } catch (err) {
      if (detail) detail.textContent = 'Wake request failed: ' + (err.message || 'Gateway error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Wake PC';
      }
    }
  }

  function updateRemoteControlUI() {
    var rc = state.remoteControl || {};
    var url = sanitizeHttpsUrl(rc.webUrl) || RC_FALLBACK_URL;
    var running = Boolean(rc.daemonRunning);
    var dot = el('agy-chat-rc-dot');
    var link = el('agy-chat-rc-link');
    var lockedBtn = el('agy-chat-locked-rc-btn');
    var inst = el('agy-chat-rc-instance');
    if (dot) dot.classList.toggle('is-online', running);
    if (link) {
      link.href = url;
      link.title = running
        ? ('Remote Control online' + (rc.instanceName ? ' (' + rc.instanceName + ')' : ''))
        : 'Open Antigravity Remote Control (daemon offline)';
    }
    if (lockedBtn) lockedBtn.href = url;
    if (inst) {
      inst.textContent = running
        ? ('Remote Control: ' + (rc.instanceName || 'Online'))
        : 'Remote Control: standby';
    }
  }

  function getSelectedConversation() {
    for (var i = 0; i < state.conversations.length; i++) {
      if (state.conversations[i].conversationId === state.selectedCid) {
        return state.conversations[i];
      }
    }
    return null;
  }

  function updateHeaderUI() {
    var titleEl = el('agy-chat-title');
    var shortEl = el('agy-chat-shortid');
    var pillEl = el('agy-chat-status-pill');
    var hostEl = el('agy-chat-host-meta');
    var ssoBtn = el('agy-chat-sso-btn');

    if (ssoBtn) {
      ssoBtn.textContent = state.authenticated ? 'Lock SSO' : 'Unlock SSO';
      ssoBtn.classList.toggle('is-unlocked', state.authenticated);
    }

    if (!state.authenticated) {
      if (titleEl) titleEl.textContent = 'Antigravity Chat';
      if (shortEl) shortEl.hidden = true;
      if (pillEl) {
        pillEl.textContent = 'Locked';
        pillEl.className = 'agy-chat-status-pill';
      }
      if (hostEl) hostEl.textContent = 'M365 Zero Trust Gateway';
      return;
    }

    if (state.newConvMode) {
      if (titleEl) titleEl.textContent = 'New Conversation';
      if (shortEl) {
        shortEl.textContent = state.newConvWorkspace;
        shortEl.hidden = false;
      }
      if (pillEl) {
        pillEl.textContent = 'Draft';
        pillEl.className = 'agy-chat-status-pill is-cyan';
      }
      if (hostEl) hostEl.textContent = 'Headless desktop start';
      return;
    }

    var conv = getSelectedConversation();
    var job = getJobForCid(state.selectedCid);
    if (conv) {
      if (titleEl) titleEl.textContent = getConvDisplayTitle(conv);
      if (shortEl) {
        shortEl.textContent = conv.shortId || conv.conversationId.slice(0, 8);
        shortEl.hidden = false;
      }
      if (hostEl) {
        var ws = workspaceLabel(conv.workspace);
        var host = conv.hostNode ? conv.hostNode.toUpperCase() : 'DESKTOP';
        hostEl.textContent = ws ? (host + ' \u00B7 ' + ws) : host;
      }
    } else if (state.selectedCid) {
      if (titleEl) titleEl.textContent = 'Session (' + state.selectedCid.slice(0, 8) + ')';
      if (shortEl) {
        shortEl.textContent = state.selectedCid.slice(0, 8);
        shortEl.hidden = false;
      }
      if (hostEl) hostEl.textContent = 'DESKTOP';
    } else {
      if (titleEl) titleEl.textContent = 'Antigravity Chat';
      if (shortEl) shortEl.hidden = true;
      if (hostEl) hostEl.textContent = state.conversations.length + ' conversations';
    }

    if (pillEl) {
      if (isJobActive(job) || (conv && conv.busy)) {
        pillEl.textContent = 'Working';
        pillEl.className = 'agy-chat-status-pill is-working';
      } else if (job && job.status === 'locked') {
        pillEl.textContent = 'Locked on Desktop';
        pillEl.className = 'agy-chat-status-pill is-warn';
      } else if (conv && conv.isActive) {
        pillEl.textContent = 'Active';
        pillEl.className = 'agy-chat-status-pill is-active';
      } else if (conv || state.selectedCid) {
        pillEl.textContent = 'Ready';
        pillEl.className = 'agy-chat-status-pill is-cyan';
      } else {
        pillEl.textContent = 'Connected';
        pillEl.className = 'agy-chat-status-pill is-active';
      }
    }
  }

  function renderConvCard(conv) {
    var btn = document.createElement('div');
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');
    btn.className = 'agy-chat-conv-item';
    if (!state.newConvMode && conv.conversationId === state.selectedCid) {
      btn.classList.add('is-selected');
    }
    btn.setAttribute('data-cid', conv.conversationId);

    var job = getJobForCid(conv.conversationId);
    var running = Boolean(conv.busy || isJobActive(job));

    var dot = document.createElement('span');
    dot.className = running ? 'agy-chat-spinner agy-chat-item-spin' : ('agy-chat-dot' + (conv.isActive ? ' is-active-pulse' : ''));
    dot.setAttribute('aria-hidden', 'true');

    var body = document.createElement('div');
    body.className = 'agy-chat-conv-body';

    var top = document.createElement('div');
    top.className = 'agy-chat-conv-top';
    var name = document.createElement('span');
    name.className = 'agy-chat-conv-title';
    name.textContent = getConvDisplayTitle(conv);
    var age = document.createElement('span');
    age.className = 'agy-chat-conv-time';
    age.textContent = getRelativeTime(conv.lastActivityUtc);
    var renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'agy-chat-rename-btn';
    renBtn.setAttribute('data-rename-cid', conv.conversationId);
    renBtn.setAttribute('aria-label', 'Rename conversation');
    renBtn.title = 'Rename';
    renBtn.textContent = '\u270E';
    var pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    var isPinned = state.pinnedCids.indexOf(conv.conversationId) !== -1;
    pinBtn.className = 'agy-chat-pin-btn' + (isPinned ? ' is-pinned' : '');
    pinBtn.setAttribute('data-pin-cid', conv.conversationId);
    pinBtn.setAttribute('aria-label', isPinned ? 'Unpin conversation' : 'Pin conversation');
    pinBtn.title = isPinned ? 'Unpin' : 'Pin to top';
    pinBtn.textContent = isPinned ? '\u2605' : '\u2606';
    top.appendChild(name);
    top.appendChild(age);
    top.appendChild(renBtn);
    top.appendChild(pinBtn);

    var meta = document.createElement('div');
    meta.className = 'agy-chat-conv-meta';
    var shortId = conv.shortId || conv.conversationId.slice(0, 8);
    var ws = workspaceLabel(conv.workspace);
    meta.textContent = ws ? (shortId + ' \u00B7 ' + ws) : shortId;

    body.appendChild(top);
    body.appendChild(meta);

    if (conv.lastMessagePreview) {
      var prev = document.createElement('div');
      prev.className = 'agy-chat-conv-preview';
      prev.textContent = conv.lastMessagePreview;
      body.appendChild(prev);
    }

    btn.appendChild(dot);
    btn.appendChild(body);
    return btn;
  }

  function updateDrawerUnreadBadge() {
    var btn = el('agy-chat-drawer-toggle');
    if (!btn) return;
    var count = 0;
    Object.keys(state.unreadCids).forEach(function (cid) {
      if (state.unreadCids[cid] && cid !== state.selectedCid) count++;
    });
    var existing = btn.querySelector('.agy-chat-unread-badge');
    if (count > 0) {
      if (!existing) {
        existing = document.createElement('span');
        existing.className = 'agy-chat-unread-badge';
        existing.setAttribute('aria-hidden', 'true');
        btn.appendChild(existing);
      }
      existing.textContent = count > 9 ? '9+' : String(count);
      btn.setAttribute('aria-label', 'Open conversations drawer (' + count + ' unread)');
    } else {
      if (existing) existing.remove();
      btn.setAttribute('aria-label', 'Open conversations drawer');
    }
    document.title = count > 0
      ? ('(' + count + ') Antigravity Chat \u2014 Digital Resolve')
      : 'Antigravity Chat \u2014 Digital Resolve';
  }

  function updateSelectedIndicators() {
    document.querySelectorAll('.agy-chat-conv-item').forEach(function (item) {
      var itemCid = item.getAttribute('data-cid') || '';
      var sel = !state.newConvMode && itemCid === state.selectedCid;
      item.classList.toggle('is-selected', sel);
      item.classList.toggle('has-unread', Boolean(itemCid && state.unreadCids[itemCid] && !sel));
    });
    document.querySelectorAll('.agy-chat-qpill').forEach(function (pill) {
      var pCid = pill.getAttribute('data-cid') || '';
      var sel = !state.newConvMode && pCid === state.selectedCid;
      pill.classList.toggle('is-selected', sel);
      pill.classList.toggle('has-unread', Boolean(pCid && state.unreadCids[pCid] && !sel));
      pill.setAttribute('aria-selected', sel ? 'true' : 'false');
    });
    updateDrawerUnreadBadge();
  }

  function renderQuickSwitchBar() {
    var bar = el('agy-chat-quickbar');
    if (!bar) return;
    if (!state.authenticated) {
      bar.hidden = true;
      return;
    }
    var active = state.conversations.filter(function (c) { return Boolean(c.isActive) || state.pinnedCids.indexOf(c.conversationId) !== -1; });
    active.sort(function (a, b) {
      var ap = state.pinnedCids.indexOf(a.conversationId) !== -1 ? 1 : 0;
      var bp = state.pinnedCids.indexOf(b.conversationId) !== -1 ? 1 : 0;
      return bp - ap;
    });
    if (active.length === 0) {
      active = state.conversations.slice(0, 6);
    }
    if (active.length <= 1) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    var sig = active.map(function (c) {
      var cBusy = Boolean(c.busy || isJobActive(getJobForCid(c.conversationId)));
      return c.conversationId + '|' + getConvDisplayTitle(c) + '|' + (cBusy ? '1' : '0');
    }).join(';;');
    if (sig === state.lastQuickbarSig && bar.childNodes.length === active.length) {
      updateSelectedIndicators();
      return;
    }
    state.lastQuickbarSig = sig;
    bar.innerHTML = '';
    active.forEach(function (c) {
      var pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'agy-chat-qpill' + (!state.newConvMode && c.conversationId === state.selectedCid ? ' is-selected' : '');
      pill.setAttribute('data-cid', c.conversationId);
      pill.setAttribute('role', 'tab');
      pill.setAttribute('aria-selected', (!state.newConvMode && c.conversationId === state.selectedCid) ? 'true' : 'false');
      var dispTitle = getConvDisplayTitle(c);
      pill.title = dispTitle;

      var dot = document.createElement('span');
      var job = getJobForCid(c.conversationId);
      dot.className = (c.busy || isJobActive(job)) ? 'agy-chat-spinner' : 'agy-chat-qpill-dot';
      dot.setAttribute('aria-hidden', 'true');

      var lbl = document.createElement('span');
      lbl.className = 'agy-chat-qpill-label';
      lbl.textContent = dispTitle.replace(/^Antigravity Session \(/, '').replace(/\)$/, '');

      pill.appendChild(dot);
      pill.appendChild(lbl);
      bar.appendChild(pill);
    });
  }

  function renderConversationList(forceRebuild) {
    var activeBox = el('agy-chat-active-group');
    var recentBox = el('agy-chat-recent-group');
    if (!activeBox || !recentBox) return;

    var q = state.searchQuery.trim().toLowerCase();
    var filtered = state.conversations.filter(function (c) {
      if (!q) return true;
      return getConvDisplayTitle(c).toLowerCase().indexOf(q) !== -1 ||
        String(c.title || '').toLowerCase().indexOf(q) !== -1 ||
        String(c.shortId || '').toLowerCase().indexOf(q) !== -1 ||
        String(c.workspace || '').toLowerCase().indexOf(q) !== -1 ||
        String(c.lastMessagePreview || '').toLowerCase().indexOf(q) !== -1;
    });

    var listSig = q + '||' + filtered.map(function (c) {
      var job = getJobForCid(c.conversationId);
      var running = (c.busy || isJobActive(job)) ? '1' : '0';
      return c.conversationId + '|' + (c.isActive ? '1' : '0') + '|' + running + '|' + getConvDisplayTitle(c) + '|' + (c.lastMessagePreview || '') + '|' + (c.lastActivityUtc || '');
    }).join(';;');

    if (!forceRebuild && listSig === state.lastConvListSig) {
      updateSelectedIndicators();
      renderQuickSwitchBar();
      return;
    }
    state.lastConvListSig = listSig;

    var active = filtered.filter(function (c) { return Boolean(c.isActive); });
    var recent = filtered.filter(function (c) { return !c.isActive; });

    activeBox.innerHTML = '';
    recentBox.innerHTML = '';

    if (active.length === 0) {
      var emptyA = document.createElement('div');
      emptyA.className = 'agy-chat-empty-note';
      emptyA.textContent = q ? 'No active matches.' : 'No active desktop sessions.';
      activeBox.appendChild(emptyA);
    } else {
      active.forEach(function (c) { activeBox.appendChild(renderConvCard(c)); });
    }

    if (recent.length === 0) {
      var emptyR = document.createElement('div');
      emptyR.className = 'agy-chat-empty-note';
      emptyR.textContent = q ? 'No recent matches.' : 'No recent conversations.';
      recentBox.appendChild(emptyR);
    } else {
      recent.forEach(function (c) { recentBox.appendChild(renderConvCard(c)); });
    }
    renderQuickSwitchBar();
  }

  function renderLockedBanner(job) {
    var banner = el('agy-chat-locked-banner');
    var detail = el('agy-chat-locked-detail');
    if (!banner) return;
    if (job && String(job.status || '').toLowerCase() === 'locked') {
      if (detail) {
        detail.textContent = job.message || 'This conversation is open in a standalone Desktop terminal. Use Remote Control to continue it live, or close that terminal tab.';
      }
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  function updateJumpButton() {
    var wrap = el('agy-chat-stream-wrap');
    var jumpBtn = el('agy-chat-jump-btn');
    if (!wrap || !jumpBtn) return;
    if (!state.authenticated || state.newConvMode || state.statusOpen || state.usageOpen || state.helpOpen || state.jobsOpen) {
      jumpBtn.hidden = true;
      return;
    }
    var dist = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight;
    var show = dist > 180;
    jumpBtn.hidden = !show;
    if (!show) {
      state.unreadBelow = false;
      jumpBtn.classList.remove('has-new');
      jumpBtn.textContent = '\u2193 Latest';
    } else if (state.unreadBelow) {
      jumpBtn.classList.add('has-new');
      jumpBtn.textContent = '\u2193 New reply';
    } else {
      jumpBtn.classList.remove('has-new');
      jumpBtn.textContent = '\u2193 Latest';
    }
  }

  function updateElapsedText() {
    var elEl = el('agy-chat-working-elapsed');
    if (!elEl) return;
    if (!state.workingStartedMs) {
      elEl.textContent = '';
      return;
    }
    var sec = Math.max(0, Math.floor((Date.now() - state.workingStartedMs) / 1000));
    if (sec < 60) elEl.textContent = sec + 's';
    else elEl.textContent = Math.floor(sec / 60) + 'm ' + (sec % 60) + 's';
  }

  function probeFastestGateway() {
    if (state.gatewayBase === LAN_GATEWAY) return;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 900) : null;
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    fetch(LAN_GATEWAY + '/api/auth/verify', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: getAuthHeaders(),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json();
    }).then(function (data) {
      if (data && data.status === 'authorized') {
        var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        state.gatewayBase = LAN_GATEWAY;
        state.lastRttMs = Math.max(1, Math.round(t1 - t0));
        updateConnHint();
      }
    }).catch(function () {}).then(function () {
      if (timer) clearTimeout(timer);
    });
  }

  function inferSelectedWorkspaceAlias() {
    var conv = getSelectedConversation();
    if (conv && conv.workspace) {
      var low = String(conv.workspace).toLowerCase();
      if (low.indexOf('website') !== -1) return 'website';
      return 'home';
    }
    return state.newConvWorkspace || 'website';
  }

  function updateRunningPill() {
    var pill = el('agy-chat-running-pill');
    if (!pill) return;
    var activeSet = {};
    if (Array.isArray(state.runningJobs)) {
      state.runningJobs.forEach(function (rj) {
        if (rj && rj.id) activeSet[rj.id] = true;
      });
    }
    Object.keys(state.trackedJobs).forEach(function (jid) {
      var tj = state.trackedJobs[jid];
      if (tj && !tj.isSameConvQueue && (tj.status === 'queued' || tj.status === 'running')) activeSet[jid] = true;
    });
    var cnt = Object.keys(activeSet).length;
    if (cnt > 0) {
      pill.textContent = '\u26A1 ' + cnt;
      pill.hidden = false;
      pill.setAttribute('aria-label', cnt + ' parallel run' + (cnt === 1 ? '' : 's') + ' active');
    } else {
      pill.hidden = true;
    }
  }

  function showParallelReadyBanner(cid, label) {
    var bar = el('agy-chat-parallel-ready');
    var txt = el('agy-chat-parallel-ready-text');
    if (!bar) return;
    state.readyParallelCid = cid || '';
    if (txt) txt.textContent = label || 'Parallel reply ready';
    bar.hidden = false;
  }

  function scheduleTrackedJobsPoll() {
    if (state.trackedTimer) {
      clearTimeout(state.trackedTimer);
      state.trackedTimer = null;
    }
    var pendingIds = Object.keys(state.trackedJobs).filter(function (k) {
      var t = state.trackedJobs[k];
      return t && (t.status === 'queued' || t.status === 'running');
    });
    if (pendingIds.length === 0 || !state.authenticated || document.hidden) return;
    state.trackedTimer = setTimeout(async function () {
      for (var i = 0; i < pendingIds.length; i++) {
        var jid = pendingIds[i];
        try {
          var res = await apiFetch('/api/agy/job-status?id=' + encodeURIComponent(jid), { method: 'GET' }, 7000);
          var job = (res && res.job) ? res.job : null;
          if (!job) continue;
          var prevSt = state.trackedJobs[jid] ? state.trackedJobs[jid].status : '';
          var isSameConv = Boolean(state.trackedJobs[jid] && state.trackedJobs[jid].isSameConvQueue);
          var st = String(job.status || '').toLowerCase();
          state.trackedJobs[jid].status = st;
          if (job.conversationId) state.trackedJobs[jid].conversationId = job.conversationId;
          if (isSameConv && st === 'running' && prevSt !== 'running') {
            if (!job.conversationId || job.conversationId === state.selectedCid) {
              fetchTranscript(true, false);
            }
          }
          if (st === 'done' || st === 'error' || st === 'cancelled' || st === 'locked') {
            var pLabel = state.trackedJobs[jid].prompt ? state.trackedJobs[jid].prompt.slice(0, 42) : 'Parallel chat';
            if (!isSameConv && (st === 'done' || st === 'error' || st === 'cancelled')) {
              state.recentParallelJobs.unshift({
                id: jid,
                prompt: pLabel,
                status: st,
                conversationId: job.conversationId || '',
                finishedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              });
              if (state.recentParallelJobs.length > 5) state.recentParallelJobs.length = 5;
            }
            delete state.trackedJobs[jid];
            fetchConversations(true);
            if (isSameConv) {
              if (!job.conversationId || job.conversationId === state.selectedCid) {
                fetchTranscript(true, false);
              }
              if (st === 'done' && state.soundEnabled) playChime();
              else if (st === 'error') showToast('Queued turn failed: ' + (job.message || pLabel));
            } else if (st === 'done' && job.conversationId) {
              if (state.soundEnabled) playChime();
              showParallelReadyBanner(job.conversationId, 'Parallel done: ' + pLabel);
            } else if (st === 'error') {
              showToast('Parallel failed: ' + (job.message || pLabel));
            }
          }
        } catch (e) {}
      }
      updateRunningPill();
      if (state.jobsOpen) renderJobsPanel();
      scheduleTrackedJobsPoll();
    }, 1500);
  }

  function renderJobsPanel() {
    var panel = el('agy-chat-jobs-panel');
    if (!panel) return;
    if (state.jobsOpen) {
      state.usageOpen = false;
      state.statusOpen = false;
      state.helpOpen = false;
      var uPanel = el('agy-chat-usage-panel');
      var uBtn = el('agy-chat-usage-btn');
      var sPanel = el('agy-chat-status-panel');
      if (uPanel) uPanel.hidden = true;
      if (uBtn) uBtn.setAttribute('aria-expanded', 'false');
      if (sPanel) sPanel.hidden = true;
    }
    panel.hidden = !state.jobsOpen;
    updateJumpButton();
    if (!state.jobsOpen) return;

    var items = [];
    var seenIds = {};
    var currentPrimaryId = (state.currentJob && state.currentJob.id) ? state.currentJob.id : (state.activeMsgId || '');

    Object.keys(state.trackedJobs).forEach(function (jid) {
      var tj = state.trackedJobs[jid];
      if (!tj) return;
      if (currentPrimaryId && jid === currentPrimaryId && !tj.isSameConvQueue) return;
      seenIds[jid] = true;
      items.push({
        id: jid,
        prompt: tj.prompt || 'Parallel task',
        status: String(tj.status || 'queued').toLowerCase(),
        conversationId: tj.conversationId || '',
        sub: tj.isSameConvQueue ? 'Queued follow-up' : 'Parallel run'
      });
    });

    if (Array.isArray(state.runningJobs)) {
      state.runningJobs.forEach(function (rj) {
        if (!rj || !rj.id || seenIds[rj.id]) return;
        if (currentPrimaryId && rj.id === currentPrimaryId) return;
        seenIds[rj.id] = true;
        items.push({
          id: rj.id,
          prompt: rj.prompt || rj.title || 'Background task',
          status: String(rj.status || 'running').toLowerCase(),
          conversationId: rj.conversationId || '',
          sub: rj.workspace ? getWorkspaceBaseName(rj.workspace) : 'Background run'
        });
      });
    }

    if (Array.isArray(state.recentParallelJobs)) {
      state.recentParallelJobs.forEach(function (rec) {
        if (!rec || !rec.id || seenIds[rec.id]) return;
        seenIds[rec.id] = true;
        items.push({
          id: rec.id,
          prompt: rec.prompt || 'Parallel task',
          status: String(rec.status || 'done').toLowerCase(),
          conversationId: rec.conversationId || '',
          sub: rec.finishedAt ? ('Finished ' + rec.finishedAt) : 'Recent'
        });
      });
    }

    var head = '<div class="agy-chat-usage-head">' +
      '<span class="agy-chat-usage-title">Background &amp; Parallel Tasks</span>' +
      '<div class="agy-chat-usage-actions">' +
      '<button type="button" class="agy-chat-usage-mini-btn" id="agy-chat-jobs-close" aria-label="Close background tasks">&times;</button>' +
      '</div></div>';

    if (items.length === 0) {
      panel.innerHTML = head + '<div class="agy-chat-jobs-empty">No background parallel tasks running. Send any new task while a chat is busy to run it in parallel automatically.</div>';
    } else {
      var rowsHtml = items.map(function (item) {
        var st = item.status || 'running';
        var badgeCls = st === 'running' ? 'is-running' : (st === 'queued' ? 'is-queued' : (st === 'done' ? 'is-done' : 'is-err'));
        var badgeTxt = st.toUpperCase();
        var btns = '';
        if (st === 'running' || st === 'queued') {
          btns += '<button type="button" class="agy-chat-usage-mini-btn" data-cancel-jid="' + escapeHtml(item.id) + '" data-cancel-cid="' + escapeHtml(item.conversationId || '') + '">Stop</button>';
        }
        if (item.conversationId && UUID_RE.test(item.conversationId)) {
          btns += '<button type="button" class="agy-chat-usage-mini-btn" data-open-cid="' + escapeHtml(item.conversationId) + '">Open</button>';
        }
        return '<div class="agy-chat-jobs-row">' +
          '<span class="agy-chat-job-badge ' + badgeCls + '">' + escapeHtml(badgeTxt) + '</span>' +
          '<div class="agy-chat-jobs-meta"><div class="agy-chat-jobs-prompt">' + escapeHtml(item.prompt) + '</div>' +
          (item.sub ? '<div class="agy-chat-jobs-sub">' + escapeHtml(item.sub) + '</div>' : '') + '</div>' +
          (btns ? '<div class="agy-chat-jobs-actions">' + btns + '</div>' : '') +
          '</div>';
      }).join('');
      panel.innerHTML = head + '<div class="agy-chat-jobs-list">' + rowsHtml + '</div>';
    }

    var closeBtn = el('agy-chat-jobs-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        state.jobsOpen = false;
        renderJobsPanel();
      });
    }
    panel.querySelectorAll('[data-open-cid]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cid = btn.getAttribute('data-open-cid') || '';
        if (cid && UUID_RE.test(cid)) {
          selectConversation(cid);
          state.jobsOpen = false;
          renderJobsPanel();
        }
      });
    });
    panel.querySelectorAll('[data-cancel-jid]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var jid = btn.getAttribute('data-cancel-jid') || '';
        var cid = btn.getAttribute('data-cancel-cid') || '';
        if (!jid && !cid) return;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          await apiFetch('/api/agy/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jobId: jid, conversationId: cid })
          }, 8000);
          if (jid && state.trackedJobs[jid]) delete state.trackedJobs[jid];
          if (Array.isArray(state.runningJobs)) {
            state.runningJobs = state.runningJobs.filter(function (r) { return r && r.id !== jid; });
          }
          updateRunningPill();
          renderJobsPanel();
          showToast('Stopped background task');
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Stop';
          showErrorBar('Stop failed: ' + (err.message || 'Gateway error'));
        }
      });
    });
  }

  function getLatestActiveToolLabel() {
    var steps = Array.isArray(state.lastSteps) ? state.lastSteps : [];
    for (var i = steps.length - 1; i >= Math.max(0, steps.length - 5); i--) {
      var st = steps[i];
      if (!st) continue;
      var src = String(st.source || '').toUpperCase();
      if (src === 'USER') break;
      var tools = Array.isArray(st.toolCalls) ? st.toolCalls : [];
      if (tools.length > 0) {
        var lastTc = tools[tools.length - 1] || {};
        var lbl = String(lastTc.summary || lastTc.name || '').trim();
        if (lbl) return lbl.length > 42 ? (lbl.slice(0, 39) + '...') : lbl;
      }
    }
    return '';
  }

  function renderWorkingIndicator(job) {
    var box = el('agy-chat-working');
    var txt = el('agy-chat-working-text');
    var taEl = el('agy-chat-textarea');
    if (!box) return;
    if (state.sending || isJobActive(job)) {
      if (txt) {
        var activeTool = getLatestActiveToolLabel();
        if (job && String(job.status || '').toLowerCase() === 'queued') {
          txt.textContent = job.message || 'Queued behind active turn...';
        } else {
          var whoModel = (job && job.model) ? String(job.model).replace(/^Gemini\s+/i, '') : 'Agent';
          txt.textContent = activeTool ? (whoModel + ' \u00B7 ' + activeTool) : (whoModel + ' is working...');
        }
      }
      if (taEl) {
        taEl.placeholder = 'Send runs in parallel...';
      }
      if (!state.workingStartedMs) {
        var parsedStart = (job && job.startedAt) ? new Date(job.startedAt).getTime() : NaN;
        state.workingStartedMs = Number.isFinite(parsedStart) ? parsedStart : Date.now();
      }
      updateElapsedText();
      if (!state.workingElapsedTimer) {
        state.workingElapsedTimer = setInterval(updateElapsedText, 1000);
      }
      box.hidden = false;
    } else {
      state.workingStartedMs = 0;
      if (state.workingElapsedTimer) {
        clearInterval(state.workingElapsedTimer);
        state.workingElapsedTimer = null;
      }
      if (taEl) {
        taEl.placeholder = 'Message or /';
      }
      updateElapsedText();
      box.hidden = true;
    }
  }

  function highlightTextNodes(rootEl, query) {
    if (!rootEl || !query) return;
    var qLower = String(query).toLowerCase();
    if (!qLower) return;
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null, false);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) {
      var parent = node.parentElement;
      if (!parent) continue;
      if (parent.closest('button, .agy-chat-code-head, mark')) continue;
      if (node.nodeValue && node.nodeValue.toLowerCase().indexOf(qLower) !== -1) {
        nodes.push(node);
      }
    }
    var qLen = qLower.length;
    nodes.forEach(function (tn) {
      var raw = tn.nodeValue;
      var lower = raw.toLowerCase();
      var idx = lower.indexOf(qLower);
      if (idx === -1) return;
      var frag = document.createDocumentFragment();
      var pos = 0;
      while (idx !== -1) {
        if (idx > pos) frag.appendChild(document.createTextNode(raw.slice(pos, idx)));
        var mark = document.createElement('mark');
        mark.className = 'agy-chat-mark';
        mark.textContent = raw.slice(idx, idx + qLen);
        frag.appendChild(mark);
        pos = idx + qLen;
        idx = lower.indexOf(qLower, pos);
      }
      if (pos < raw.length) frag.appendChild(document.createTextNode(raw.slice(pos)));
      if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
    });
  }

  function formatDayDivider(value) {
    if (!value) return null;
    var d = new Date(value);
    if (isNaN(d.getTime())) return null;
    var y = d.getFullYear();
    var m = d.getMonth();
    var day = d.getDate();
    var key = y + '-' + (m < 9 ? '0' : '') + (m + 1) + '-' + (day < 10 ? '0' : '') + day;
    var now = new Date();
    var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var targetStart = new Date(y, m, day).getTime();
    var diffDays = Math.round((todayStart - targetStart) / 86400000);
    var label;
    if (diffDays === 0) label = 'Today';
    else if (diffDays === 1) label = 'Yesterday';
    else label = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return { key: key, label: label };
  }

  function renderMessages(steps, forceScroll) {
    var box = el('agy-chat-messages');
    if (!box) return;

    var pending = state.pendingPrompt;
    var pendingApplies = Boolean(
      pending && pending.text && (
        (state.newConvMode && pending.isNew) ||
        (!state.newConvMode && (!pending.cid || pending.cid === state.selectedCid))
      )
    );

    if (state.newConvMode && !pendingApplies) {
      box.innerHTML = '<div class="agy-chat-welcome"><h3>Start a new conversation</h3><p>Workspace: <strong>' + escapeHtml(state.newConvWorkspace) + '</strong>. Type your first prompt below to launch a headless Antigravity turn.</p></div>';
      state.lastStepsSig = '__NEW__';
      return;
    }

    if (!state.selectedCid && !pendingApplies) {
      box.innerHTML = '<div class="agy-chat-welcome"><h3>Select or start a conversation</h3><p>Choose an active desktop session or a recent conversation from the sidebar, or tap <strong>+ New Conversation</strong>.</p></div>';
      state.lastStepsSig = '';
      return;
    }

    var list = Array.isArray(steps) ? steps : [];
    var matchedPending = false;
    if (pendingApplies) {
      var targetText = pending.text.trim();
      for (var k = list.length - 1; k >= Math.max(0, list.length - 40); k--) {
        var st = list[k];
        if (!st) continue;
        var stSrc = String(st.source || '').toUpperCase();
        var stType = String(st.type || '').toUpperCase();
        if ((stSrc === 'USER' || stType === 'USER_INPUT' || stType === 'USER_EXPLICIT') && String(st.text || '').trim() === targetText) {
          matchedPending = true;
          break;
        }
      }
      if (matchedPending) {
        state.pendingPrompt = null;
        pendingApplies = false;
      }
    }

    var totalStepChars = 0;
    for (var sci = 0; sci < list.length; sci++) {
      if (list[sci] && list[sci].text) totalStepChars += String(list[sci].text).length;
    }
    var sig = state.selectedCid + '|' + (state.hideToolOnly ? 'HT' : 'ST') + '|' + state.inChatQuery + '|' + list.length + ':' + totalStepChars + '|' + (pendingApplies ? ('P:' + (pending.msgId || pending.text.length)) : 'NP') + '|' + (list.length ? JSON.stringify(list[list.length - 1]) : '');
    if (!forceScroll && sig === state.lastStepsSig) return;

    var wrap = el('agy-chat-stream-wrap');
    var prevScrollTop = wrap ? wrap.scrollTop : 0;
    var prevScrollHeight = wrap ? wrap.scrollHeight : 0;
    var distFromBottom = wrap ? (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight) : 0;
    var isNearBottom = !wrap || (distFromBottom < 120);

    // Freeze DOM rebuilds while the user is actively touch/momentum scrolling or scrolled up reading history!
    if (!forceScroll && !state.loadingOlder && !state.inChatQuery && box.children.length > 0 && !box.querySelector('.agy-chat-welcome')) {
      var activelyScrolling = Boolean(state.isTouchScrolling || (Date.now() - state.lastUserScrollMs < 1100));
      if (distFromBottom > 140 || activelyScrolling) {
        state.deferredSteps = list;
        if (distFromBottom > 120) state.unreadBelow = true;
        updateJumpButton();
        if (activelyScrolling && distFromBottom <= 140 && !state.scrollSettleTimer) {
          state.scrollSettleTimer = setTimeout(function () {
            state.scrollSettleTimer = null;
            if (state.deferredSteps && !state.isTouchScrolling) {
              var ds = state.deferredSteps;
              state.deferredSteps = null;
              renderMessages(ds, false);
            }
          }, 1150);
        }
        return;
      }
    }
    state.deferredSteps = null;

    box.innerHTML = '';
    if (list.length === 0 && !pendingApplies) {
      box.innerHTML = '<div class="agy-chat-welcome"><h3>No messages yet</h3><p>Send a prompt below to continue this conversation.</p></div>';
      var emptyFc = el('agy-chat-find-count');
      if (emptyFc) emptyFc.hidden = true;
      state.lastStepsSig = sig;
      return;
    }

    var findCountEl = el('agy-chat-find-count');
    var activeFindQ = state.inChatQuery ? state.inChatQuery.trim().toLowerCase() : '';
    var visibleCount = 0;
    var lastDayKey = '';
    var lastVisibleIdx = -1;
    for (var vi = 0; vi < list.length; vi++) {
      var vst = list[vi];
      if (!vst) continue;
      var vSrc = String(vst.source || '').toUpperCase();
      var vType = String(vst.type || '').toUpperCase();
      var vIsUser = vSrc === 'USER' || vType === 'USER_INPUT' || vType === 'USER_EXPLICIT';
      var vt = String(vst.text || '').trim();
      if (vIsUser) vt = vt.replace(/^<AGY_HANDOFF_CONTEXT>[\s\S]*?<\/AGY_HANDOFF_CONTEXT>\s*/i, '');
      var vtools = Array.isArray(vst.toolCalls) ? vst.toolCalls : [];
      if (/^(?:The following is a\s+)?<SYSTEM_MESSAGE>[\s\S]*<\/SYSTEM_MESSAGE>\s*$/i.test(vt) && vtools.length === 0) continue;
      if (state.hideToolOnly && !vt && vtools.length > 0) continue;
      if (activeFindQ && vt.toLowerCase().indexOf(activeFindQ) === -1) continue;
      if (!vt && vtools.length === 0) continue;
      lastVisibleIdx = vi;
    }

    var curTail = (state.selectedCid && state.tailByCid[state.selectedCid]) ? state.tailByCid[state.selectedCid] : DEFAULT_TAIL;
    if (!activeFindQ && state.selectedCid && list.length >= curTail && curTail < 240) {
      var olderWrap = document.createElement('div');
      olderWrap.className = 'agy-chat-load-older-wrap';
      var olderBtn = document.createElement('button');
      olderBtn.type = 'button';
      olderBtn.className = 'agy-chat-load-older-btn';
      olderBtn.textContent = '\u2191 Load older messages';
      olderWrap.appendChild(olderBtn);
      box.appendChild(olderWrap);
    }

    list.forEach(function (step, stepIdx) {
      if (!step) return;
      var src = String(step.source || '').toUpperCase();
      var type = String(step.type || '').toUpperCase();
      var isUser = src === 'USER' || type === 'USER_INPUT' || type === 'USER_EXPLICIT';
      var text = String(step.text || '').trim();
      if (isUser) {
        text = text.replace(/^<AGY_HANDOFF_CONTEXT>[\s\S]*?<\/AGY_HANDOFF_CONTEXT>\s*/i, '');
      }
      var tools = Array.isArray(step.toolCalls) ? step.toolCalls : [];

      if (/^(?:The following is a\s+)?<SYSTEM_MESSAGE>[\s\S]*<\/SYSTEM_MESSAGE>\s*$/i.test(text) && tools.length === 0) return;
      if (state.hideToolOnly && !text && tools.length > 0) return;
      if (activeFindQ && text.toLowerCase().indexOf(activeFindQ) === -1) return;
      if (!text && tools.length === 0) return;
      visibleCount++;

      var stepTs = step.time || step.createdAt || step.timestamp;
      var dayInfo = formatDayDivider(stepTs);
      if (dayInfo && dayInfo.key !== lastDayKey) {
        lastDayKey = dayInfo.key;
        var sep = document.createElement('div');
        sep.className = 'agy-chat-day-sep';
        sep.setAttribute('role', 'separator');
        var sepSpan = document.createElement('span');
        sepSpan.textContent = dayInfo.label;
        sep.appendChild(sepSpan);
        box.appendChild(sep);
      }

      var row = document.createElement('div');
      row.className = 'agy-chat-msg ' + (isUser ? 'user' : 'agent');

      var bubble = document.createElement('div');
      bubble.className = 'agy-chat-bubble';

      var meta = document.createElement('div');
      meta.className = 'agy-chat-msg-meta';
      var who = document.createElement('span');
      who.className = 'agy-chat-msg-role';
      who.textContent = isUser ? 'You' : 'Antigravity';
      var ts = document.createElement('span');
      ts.className = 'agy-chat-msg-time';
      ts.textContent = formatTimeShort(stepTs);
      meta.appendChild(who);
      if (ts.textContent) meta.appendChild(ts);
      if (text) {
        var actions = document.createElement('span');
        actions.className = 'agy-chat-msg-actions';
        if (isUser) {
          var reuseBtn = document.createElement('button');
          reuseBtn.type = 'button';
          reuseBtn.className = 'agy-chat-msg-copy-btn agy-chat-msg-reuse-btn';
          reuseBtn.textContent = 'Reuse';
          reuseBtn.setAttribute('aria-label', 'Reuse prompt');
          actions.appendChild(reuseBtn);
        } else {
          var replyBtn = document.createElement('button');
          replyBtn.type = 'button';
          replyBtn.className = 'agy-chat-msg-copy-btn agy-chat-msg-reply-btn';
          replyBtn.textContent = 'Reply';
          replyBtn.setAttribute('aria-label', 'Quote reply');
          actions.appendChild(replyBtn);
          var mCopy = document.createElement('button');
          mCopy.type = 'button';
          mCopy.className = 'agy-chat-msg-copy-btn';
          mCopy.textContent = 'Copy';
          mCopy.setAttribute('aria-label', 'Copy message');
          mCopy.setAttribute('data-copy-msg', '1');
          actions.appendChild(mCopy);
        }
        meta.appendChild(actions);
      }
      bubble.appendChild(meta);

      if (text) {
        var content = document.createElement('div');
        content.className = 'agy-chat-msg-content';
        var isLongOlder = !isUser && !activeFindQ && stepIdx < lastVisibleIdx && text.length > 1400;
        var stepKey = isLongOlder ? ((state.selectedCid || '') + '|' + (step.step != null ? step.step : (stepTs || stepIdx)) + '|' + text.slice(0, 48)) : '';
        var isExpanded = Boolean(stepKey && state.expandedSteps[stepKey]);
        if (isUser) {
          if (/^>\s+/.test(text)) {
            var uLines = text.split(/\r?\n/);
            var qLines = [];
            var li = 0;
            while (li < uLines.length && /^>\s?/.test(uLines[li])) {
              qLines.push(uLines[li].replace(/^>\s?/, ''));
              li++;
            }
            var bq = document.createElement('blockquote');
            bq.className = 'agy-chat-md-quote';
            bq.textContent = qLines.join('\n').trim();
            content.appendChild(bq);
            var restUser = uLines.slice(li).join('\n').trim();
            if (restUser) {
              var rp = document.createElement('p');
              rp.className = 'agy-chat-md-p';
              rp.textContent = restUser;
              content.appendChild(rp);
            }
          } else {
            content.textContent = text;
          }
        } else {
          content.innerHTML = renderSafeMarkdown(text);
          if (isLongOlder && !isExpanded) content.classList.add('is-clamped');
        }
        if (activeFindQ) {
          highlightTextNodes(content, activeFindQ);
        }
        bubble.appendChild(content);
        if (isLongOlder) {
          var expBtn = document.createElement('button');
          expBtn.type = 'button';
          expBtn.className = 'agy-chat-expand-btn';
          expBtn.setAttribute('data-step-key', stepKey);
          expBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
          expBtn.textContent = isExpanded ? 'Collapse reply' : 'Show full reply';
          bubble.appendChild(expBtn);
        }
      }

      if (tools.length > 0) {
        var toolKey = (state.selectedCid || '') + '|t|' + (step.step != null ? step.step : (stepTs || stepIdx));
        var det = document.createElement('details');
        det.className = 'agy-chat-tools';
        det.setAttribute('data-tool-key', toolKey);
        if (state.openTools[toolKey]) det.open = true;
        var sum = document.createElement('summary');
        if (tools.length === 1) {
          var t0 = tools[0] || {};
          var t0Name = String(t0.name || 'call');
          var t0Sum = String(t0.summary || '').trim();
          sum.textContent = (t0Sum && t0Sum.toLowerCase() !== t0Name.toLowerCase()) ? t0Sum : ('Tool: ' + t0Name);
        } else {
          var firstSum = '';
          for (var ti = 0; ti < tools.length; ti++) {
            var sCand = String((tools[ti] && tools[ti].summary) || '').trim();
            if (sCand && sCand !== tools[ti].name) {
              firstSum = sCand;
              break;
            }
          }
          sum.textContent = firstSum
            ? (tools.length + ' tools \u00B7 ' + (firstSum.length > 38 ? firstSum.slice(0, 35) + '...' : firstSum))
            : (tools.length + ' tool calls');
        }
        det.appendChild(sum);

        var tList = document.createElement('div');
        tList.className = 'agy-chat-tools-list';
        tools.forEach(function (tc) {
          var item = document.createElement('div');
          item.className = 'agy-chat-tool-chip';
          var label = document.createElement('strong');
          label.textContent = tc.name || 'tool';
          item.appendChild(label);
          if (tc.summary) {
            var sm = document.createElement('span');
            sm.textContent = ' \u2014 ' + tc.summary;
            item.appendChild(sm);
          }
          if (tc.command) {
            var cmd = document.createElement('code');
            cmd.textContent = tc.command;
            item.appendChild(cmd);
          }
          tList.appendChild(item);
        });
        det.appendChild(tList);
        bubble.appendChild(det);
      }

      row.appendChild(bubble);
      box.appendChild(row);
    });

    if (pendingApplies && pending) {
      var pRow = document.createElement('div');
      pRow.className = 'agy-chat-msg user is-optimistic';
      var pBubble = document.createElement('div');
      pBubble.className = 'agy-chat-bubble';
      var pMeta = document.createElement('div');
      pMeta.className = 'agy-chat-msg-meta';
      var pWho = document.createElement('span');
      pWho.className = 'agy-chat-msg-role';
      pWho.textContent = 'You';
      var pTime = document.createElement('span');
      pTime.className = 'agy-chat-msg-time';
      pTime.textContent = (state.currentJob && state.currentJob.status === 'running') ? 'running' : 'queued';
      pMeta.appendChild(pWho);
      pMeta.appendChild(pTime);
      var pContent = document.createElement('div');
      pContent.className = 'agy-chat-msg-content';
      pContent.textContent = pending.text;
      pBubble.appendChild(pMeta);
      pBubble.appendChild(pContent);
      pRow.appendChild(pBubble);
      box.appendChild(pRow);
    }

    var findPrevBtn = el('agy-chat-find-prev');
    var findNextBtn = el('agy-chat-find-next');
    var marks = activeFindQ ? box.querySelectorAll('mark.agy-chat-mark') : [];
    if (findPrevBtn) findPrevBtn.hidden = !activeFindQ || marks.length < 2;
    if (findNextBtn) findNextBtn.hidden = !activeFindQ || marks.length < 2;
    if (findCountEl) {
      if (activeFindQ) {
        if (marks.length > 0) {
          if (state.findMatchIndex < 0 || state.findMatchIndex >= marks.length) state.findMatchIndex = 0;
          marks[state.findMatchIndex].classList.add('is-current');
          findCountEl.textContent = (state.findMatchIndex + 1) + ' / ' + marks.length;
        } else {
          findCountEl.textContent = '0 matches';
        }
        findCountEl.hidden = false;
      } else {
        findCountEl.hidden = true;
      }
    }
    if (activeFindQ && visibleCount === 0 && !pendingApplies) {
      var noMatch = document.createElement('div');
      noMatch.className = 'agy-chat-welcome';
      var nh = document.createElement('h3');
      nh.textContent = 'No matches';
      var np = document.createElement('p');
      np.textContent = 'No messages match "' + state.inChatQuery.trim() + '".';
      noMatch.appendChild(nh);
      noMatch.appendChild(np);
      box.appendChild(noMatch);
    }

    state.lastStepsSig = sig;
    var wasLoadingOlder = Boolean(state.loadingOlder);
    state.loadingOlder = false;
    var savedScroll = (!activeFindQ && state.selectedCid && Number.isFinite(state.scrollPosByCid[state.selectedCid]))
      ? state.scrollPosByCid[state.selectedCid]
      : null;
    state.programmaticScroll = true;
    if (wasLoadingOlder && wrap && prevScrollHeight > 0) {
      wrap.scrollTop = Math.max(0, wrap.scrollHeight - prevScrollHeight + prevScrollTop);
      state.unreadBelow = (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight) > 120;
    } else if (forceScroll && savedScroll !== null && wrap) {
      wrap.scrollTop = Math.min(savedScroll, Math.max(0, wrap.scrollHeight - wrap.clientHeight));
      state.unreadBelow = (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight) > 120;
    } else if (forceScroll || isNearBottom) {
      state.unreadBelow = false;
      if (wrap) wrap.scrollTop = wrap.scrollHeight;
    } else if (list.length > 0) {
      if (wrap) wrap.scrollTop = prevScrollTop;
      state.unreadBelow = true;
    }
    setTimeout(function () { state.programmaticScroll = false; }, 60);
    updateJumpButton();
  }

  function renderChatAuthState() {
    var gate = el('agy-chat-sso-gate');
    var stream = el('agy-chat-stream-wrap');
    var composer = el('agy-chat-composer');
    var quickbar = el('agy-chat-quickbar');
    var note = el('agy-chat-sso-note');

    if (gate) gate.hidden = state.authenticated;
    if (stream) stream.hidden = !state.authenticated;
    if (composer) composer.hidden = !state.authenticated;
    if (quickbar && !state.authenticated) quickbar.hidden = true;
    if (note) {
      note.textContent = state.authCheckError || '';
      note.hidden = !state.authCheckError;
    }
    updateHeaderUI();
    updateRemoteControlUI();
  }

  function stopPolling() {
    if (state.transcriptTimer) {
      clearTimeout(state.transcriptTimer);
      state.transcriptTimer = null;
    }
    if (state.jobTimer) {
      clearTimeout(state.jobTimer);
      state.jobTimer = null;
    }
    if (state.convTimer) {
      clearInterval(state.convTimer);
      state.convTimer = null;
    }
    if (state.burnTicker) {
      clearInterval(state.burnTicker);
      state.burnTicker = null;
    }
    if (state.trackedTimer) {
      clearTimeout(state.trackedTimer);
      state.trackedTimer = null;
    }
    if (state.workingElapsedTimer) {
      clearInterval(state.workingElapsedTimer);
      state.workingElapsedTimer = null;
    }
  }

  function scheduleJobPoll(customDelayMs) {
    if (state.jobTimer) {
      clearTimeout(state.jobTimer);
      state.jobTimer = null;
    }
    if (!state.authenticated || document.hidden || !state.activeMsgId) return;
    var waitMs = (typeof customDelayMs === 'number' && customDelayMs >= 100) ? customDelayMs : POLL_ACTIVE_MS;
    state.jobTimer = setTimeout(function () {
      pollJobStatus();
    }, waitMs);
  }

  async function pollJobStatus() {
    if (state.jobInFlight || !state.authenticated || !state.activeMsgId) return;
    state.jobInFlight = true;
    var reqMsgId = state.activeMsgId;
    try {
      var data = await apiFetch('/api/agy/job-status?id=' + encodeURIComponent(reqMsgId), { method: 'GET' }, 8000);
      if (reqMsgId !== state.activeMsgId) return;
      var job = (data && data.job) ? data.job : null;
      if (!job) {
        scheduleJobPoll();
        return;
      }
      state.currentJob = job;

      if (job.conversationId && UUID_RE.test(job.conversationId)) {
        if (state.activeJobIsNew) {
          state.activeJobIsNew = false;
          state.activeJobCid = job.conversationId;
          state.newConvMode = false;
          persistCid(job.conversationId);
          if (state.pendingPrompt) state.pendingPrompt.cid = job.conversationId;
          fetchConversations(true);
          fetchTranscript(true, true);
        } else if (state.selectedCid && job.conversationId !== state.selectedCid) {
          if (state.activeJobCid === state.selectedCid) {
            // Backend forked/re-homed this job onto a new conversation — track it cleanly instead of sticking spinner!
            var rehomedStatus = String(job.status || 'running').toLowerCase();
            state.pendingPrompt = null;
            state.activeMsgId = '';
            state.activeJobCid = '';
            renderWorkingIndicator(null);
            if (rehomedStatus === 'queued' || rehomedStatus === 'running') {
              state.trackedJobs[reqMsgId] = {
                id: reqMsgId,
                prompt: job.promptPreview || 'Parallel task',
                status: rehomedStatus,
                conversationId: job.conversationId
              };
              updateRunningPill();
              scheduleTrackedJobsPoll();
            }
            renderMessages(state.lastSteps || [], false);
            fetchConversations(true);
            return;
          }
          // User switched away — never yank selectedCid back to an older job!
          state.activeMsgId = '';
          state.activeJobCid = '';
          return;
        }
      }

      var status = String(job.status || '').toLowerCase();
      renderWorkingIndicator(job);
      renderLockedBanner(job);
      updateHeaderUI();

      if (status === 'error') {
        state.activeMsgId = '';
        state.activeJobCid = '';
        state.activeJobIsNew = false;
        state.pendingPrompt = null;
        renderWorkingIndicator(null);
        showErrorBar(job.message || 'Antigravity job failed.', true);
        fetchTranscript(true, false);
        return;
      }

      if (status === 'done' || status === 'locked' || status === 'cancelled') {
        state.activeMsgId = '';
        state.activeJobCid = '';
        state.activeJobIsNew = false;
        state.pendingPrompt = null;
        if (status !== 'cancelled') state.lastFailedPrompt = null;
        renderWorkingIndicator(null);
        if (status === 'locked') renderLockedBanner(job);
        if (status === 'cancelled') showToast('Turn stopped');
        fetchTranscript(true, false);
        fetchConversations(true);
        return;
      }

      scheduleJobPoll();
    } catch (err) {
      if (isAuthFailure(err)) {
        state.authenticated = false;
        stopPolling();
        renderChatAuthState();
        return;
      }
      scheduleJobPoll();
    } finally {
      state.jobInFlight = false;
    }
  }

  function scheduleTranscriptPoll() {
    if (state.transcriptTimer) {
      clearTimeout(state.transcriptTimer);
      state.transcriptTimer = null;
    }
    if (!state.authenticated || document.hidden || !state.selectedCid || state.newConvMode) return;
    var job = getJobForCid(state.selectedCid);
    var delay = (state.sending || isJobActive(job)) ? POLL_ACTIVE_MS : POLL_IDLE_MS;
    state.transcriptTimer = setTimeout(function () {
      fetchTranscript(false);
    }, delay);
  }

  function startConvPolling() {
    if (state.convTimer) clearInterval(state.convTimer);
    state.convTimer = setInterval(function () {
      if (!document.hidden && state.authenticated) {
        fetchConversations(true);
      }
    }, CONV_REFRESH_MS);
    if (state.burnTicker) clearInterval(state.burnTicker);
    state.burnTicker = setInterval(function () {
      if (!document.hidden && state.authenticated && state.usageData) {
        updateUsageChip();
        if (state.usageOpen && !state.usageInFlight) renderUsagePanel('');
      }
    }, 30000);
  }

  function prefetchTranscript(cid) {
    var cleanCid = String(cid || '');
    if (!state.authenticated || !UUID_RE.test(cleanCid) || cleanCid === state.selectedCid) return;
    var now = Date.now();
    if (now - (state.prefetchAtByCid[cleanCid] || 0) < 12000) return;
    state.prefetchAtByCid[cleanCid] = now;
    var curTail = state.tailByCid[cleanCid] || DEFAULT_TAIL;
    var prevRev = (state.memTxCache[cleanCid] && state.txRevByCid[cleanCid]) ? state.txRevByCid[cleanCid] : '';
    var qs = '?cid=' + encodeURIComponent(cleanCid) + '&tail=' + curTail + (prevRev ? ('&rev=' + encodeURIComponent(prevRev)) : '');
    apiFetch('/api/agy/transcript' + qs, { method: 'GET' }, 6000).then(function (data) {
      if (!data || data.status !== 'success') return;
      if (data.rev) state.txRevByCid[cleanCid] = data.rev;
      if (data.unchanged !== true && Array.isArray(data.steps)) {
        saveTxCache(cleanCid, data.steps);
      }
    }).catch(function () {});
  }

  async function fetchConversations(silent) {
    if (state.convInFlight || !state.authenticated) return;
    state.convInFlight = true;
    try {
      var revQs = (silent && state.convRev) ? ('?rev=' + encodeURIComponent(state.convRev)) : '';
      var data = await apiFetch('/api/agy/conversations' + revQs, { method: 'GET' }, 10000);
      if (data && data.unchanged === true) {
        if (data.rev) state.convRev = data.rev;
        return;
      }
      if (data && data.rev) state.convRev = data.rev;
      if (data && Array.isArray(data.conversations)) {
        var hadSeen = Object.keys(state.lastSeenByCid).length > 0;
        var newlyUnread = false;
        data.conversations.forEach(function (c) {
          var cId = c && c.conversationId;
          var act = c && c.lastActivityUtc ? String(c.lastActivityUtc) : '';
          if (!cId || !act) return;
          var prev = state.lastSeenByCid[cId];
          if (hadSeen && prev && act > prev && cId !== state.selectedCid) {
            if (!state.unreadCids[cId]) newlyUnread = true;
            state.unreadCids[cId] = true;
          }
          state.lastSeenByCid[cId] = act;
        });
        if (newlyUnread && state.soundEnabled) playChime();
        state.conversations = data.conversations;
      }
      if (data && data.remoteControl) {
        state.remoteControl = data.remoteControl;
      }
      if (data && data.jobs) {
        state.jobs = data.jobs;
      }
      if (data && Array.isArray(data.runningJobs)) {
        state.runningJobs = data.runningJobs;
      }
      if (data && typeof data.desktopOnline === 'boolean') {
        state.desktopOnline = data.desktopOnline;
      }
      updateRunningPill();
      saveConvCache();
      updateWakeBannerUI();
      updateRemoteControlUI();

      // Auto-select initial conversation if none selected.
      if (!state.newConvMode && !state.selectedCid && state.conversations.length > 0) {
        var firstActive = state.conversations.find(function (c) { return c.isActive; });
        persistCid((firstActive || state.conversations[0]).conversationId);
        var cachedSteps = loadTxCache(state.selectedCid);
        if (cachedSteps && cachedSteps.length > 0) {
          state.lastSteps = cachedSteps;
          renderMessages(cachedSteps, true);
        }
        fetchTranscript(true, true);
      }

      renderConversationList();
      updateHeaderUI();
      showErrorBar('');
      populateModalConvSelect();
    } catch (err) {
      if (isAuthFailure(err)) {
        clearCaches();
        state.authenticated = false;
        stopPolling();
        renderChatAuthState();
      } else if (!silent) {
        showErrorBar('Unable to load conversations: ' + (err.message || 'Gateway offline'));
      }
    } finally {
      state.convInFlight = false;
    }
  }

  async function fetchTranscript(forceFetch, snapToBottom) {
    if (!state.authenticated || !state.selectedCid || state.newConvMode) {
      scheduleTranscriptPoll();
      return;
    }
    var reqCid = state.selectedCid;
    var doForce = Boolean(forceFetch);
    var doSnap = (snapToBottom === undefined) ? doForce : Boolean(snapToBottom);
    // Background poll skips only if a request for the SAME conversation is already in flight.
    if (!doForce && state.fetchInFlight && state.txReqCid === reqCid) {
      scheduleTranscriptPoll();
      return;
    }
    // User-triggered switch or refresh: immediately abort any prior stale request!
    if (state.txAbortCtrl) {
      try { state.txAbortCtrl.abort(); } catch (e) {}
      state.txAbortCtrl = null;
    }
    var mySeq = ++state.txReqSeq;
    var myCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    state.txAbortCtrl = myCtrl;
    state.txReqCid = reqCid;
    state.fetchInFlight = true;

    try {
      var curTail = state.tailByCid[reqCid] || DEFAULT_TAIL;
      var prevRev = (!doForce && state.lastSteps && state.lastSteps.length > 0 && state.txRevByCid[reqCid]) ? state.txRevByCid[reqCid] : '';
      var qs = '?cid=' + encodeURIComponent(reqCid) + '&tail=' + curTail + (prevRev ? ('&rev=' + encodeURIComponent(prevRev)) : '');
      var data = await apiFetch('/api/agy/transcript' + qs, {
        method: 'GET',
        signal: myCtrl ? myCtrl.signal : undefined
      }, 10000);
      if (mySeq !== state.txReqSeq || reqCid !== state.selectedCid || state.newConvMode) return;
      if (data && data.rev) state.txRevByCid[reqCid] = data.rev;
      var prevBusy = isJobActive(state.currentJob);
      if (data && data.job !== undefined) {
        state.currentJob = data.job || null;
        if (state.currentJob && state.currentJob.id && isJobActive(state.currentJob) && !state.activeMsgId) {
          state.activeMsgId = state.currentJob.id;
          state.activeJobCid = reqCid;
          state.activeJobIsNew = false;
          scheduleJobPoll();
        }
      }
      if (data && data.unchanged === true) {
        renderLockedBanner(state.currentJob);
        renderWorkingIndicator(state.currentJob);
        updateHeaderUI();
        return;
      }
      state.lastSteps = (data && Array.isArray(data.steps)) ? data.steps : [];
      saveTxCache(reqCid, state.lastSteps);
      renderLockedBanner(state.currentJob);
      renderWorkingIndicator(state.currentJob);
      renderMessages(state.lastSteps, doSnap);
      updateHeaderUI();
      if (prevBusy !== isJobActive(state.currentJob)) {
        if (prevBusy && !isJobActive(state.currentJob) && state.soundEnabled) playChime();
        renderConversationList();
      }
      showErrorBar('');
    } catch (err) {
      if (mySeq !== state.txReqSeq || isAbortError(err)) return;
      if (isAuthFailure(err)) {
        clearCaches();
        state.authenticated = false;
        stopPolling();
        renderChatAuthState();
        return;
      }
      if (err && err.status !== 404) {
        showErrorBar('Transcript refresh paused: ' + (err.message || 'Gateway offline'));
      }
    } finally {
      if (mySeq === state.txReqSeq) {
        state.fetchInFlight = false;
        state.txAbortCtrl = null;
        scheduleTranscriptPoll();
      }
    }
  }

  function selectConversation(cid) {
    if (!UUID_RE.test(String(cid || ''))) return;
    if (!state.newConvMode && cid === state.selectedCid) {
      setDrawerOpen(false);
      return;
    }
    var wrap = el('agy-chat-stream-wrap');
    if (wrap && state.selectedCid && !state.newConvMode) {
      var dist = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight;
      if (dist > 120) state.scrollPosByCid[state.selectedCid] = wrap.scrollTop;
      else delete state.scrollPosByCid[state.selectedCid];
    }
    var ta = el('agy-chat-textarea');
    if (ta) saveDraft(state.selectedCid, ta.value);
    var targetHadUnread = Boolean(state.unreadCids[cid]);
    var cachedSteps = loadTxCache(cid);
    if (state.jobTimer) {
      clearTimeout(state.jobTimer);
      state.jobTimer = null;
    }
    state.activeMsgId = '';
    state.activeJobCid = '';
    state.activeJobIsNew = false;
    state.newConvMode = false;
    state.currentJob = null;
    state.deferredSteps = null;
    state.loadingOlder = false;
    if (state.scrollSettleTimer) {
      clearTimeout(state.scrollSettleTimer);
      state.scrollSettleTimer = null;
    }
    state.lastSteps = (cachedSteps && cachedSteps.length > 0) ? cachedSteps : [];
    state.lastStepsSig = '';
    if (!cachedSteps || cachedSteps.length === 0 || targetHadUnread) {
      delete state.txRevByCid[cid];
    }
    delete state.unreadCids[cid];
    if (targetHadUnread) delete state.scrollPosByCid[cid];
    persistCid(cid);
    if (ta) {
      ta.value = loadDraft(cid);
      autoResizeTextarea(ta);
      updateConnHint();
    }
    var targetJob = getJobForCid(cid);
    if (targetJob && targetJob.id && isJobActive(targetJob)) {
      state.activeMsgId = targetJob.id;
      state.activeJobCid = cid;
      state.activeJobIsNew = false;
      scheduleJobPoll(300);
    }
    updateSelectedIndicators();
    updateHeaderUI();
    renderLockedBanner(targetJob);
    renderWorkingIndicator(targetJob);
    setDrawerOpen(false);
    if (cachedSteps && cachedSteps.length > 0) {
      state.lastSteps = cachedSteps;
      renderMessages(cachedSteps, true);
    } else {
      var box = el('agy-chat-messages');
      if (box) box.innerHTML = '<div class="agy-chat-welcome"><p>Loading transcript...</p></div>';
    }
    fetchTranscript(true);
  }

  function enterNewConversationMode(ws) {
    state.newConvMode = true;
    state.newConvWorkspace = ws || 'website';
    state.currentJob = null;
    state.lastStepsSig = '';
    renderConversationList();
    updateHeaderUI();
    renderLockedBanner(null);
    renderWorkingIndicator(null);
    renderMessages([], true);
    setDrawerOpen(false);
    var ta = el('agy-chat-textarea');
    if (ta) setTimeout(function () { ta.focus(); }, 60);
  }

  function autoResizeTextarea(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    var nextH = Math.min(ta.scrollHeight, 160);
    ta.style.height = nextH + 'px';
    ta.style.overflowY = ta.scrollHeight > 160 ? 'auto' : 'hidden';
  }

  function formatTokCompact(n) {
    var num = Number(n);
    if (!Number.isFinite(num) || num < 0) return '--';
    if (num >= 1e9) return (num / 1e9).toFixed(2) + 'B';
    if (num >= 1e6) return (num / 1e6).toFixed(1) + 'M';
    if (num >= 1e3) return (num / 1e3).toFixed(0) + 'K';
    return String(Math.round(num));
  }

  function usageTierClass(pct) {
    var p = Number(pct);
    if (!Number.isFinite(p)) return '';
    if (p < 20) return 'is-low';
    if (p < 50) return 'is-warn';
    return '';
  }

  function resolveResetCountdown(rawRefresh, resetIso) {
    if (resetIso) {
      var ms = new Date(resetIso).getTime();
      if (Number.isFinite(ms)) {
        var diffSec = Math.floor((ms - Date.now()) / 1000);
        if (diffSec <= 0) {
          return { text: '', inBurnWindow: false, localTime: '' };
        }
        var label;
        if (diffSec >= 86400) {
          var d = Math.floor(diffSec / 86400);
          var h = Math.floor((diffSec % 86400) / 3600);
          label = d + 'd ' + h + 'h';
        } else {
          var hrs = Math.floor(diffSec / 3600);
          var mins = Math.floor((diffSec % 3600) / 60);
          label = hrs > 0 ? (hrs + 'h ' + mins + 'm') : (Math.max(1, mins) + 'm');
        }
        var localClock = '';
        try {
          localClock = new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        } catch (e) {}
        return { text: label, inBurnWindow: diffSec > 0 && diffSec <= 14400, localTime: localClock };
      }
    }
    var raw = String(rawRefresh || '').trim();
    if (!raw || /^0+\s*m(?:in)?$/i.test(raw)) {
      return { text: '', inBurnWindow: false, localTime: '' };
    }
    var inBurn = /^(?:[1-3]h(?:\s*\d+m)?|0h\s*[1-9]\d*m|[1-9]\d*\s*m(?:in)?)$/i.test(raw);
    return { text: raw, inBurnWindow: inBurn, localTime: '' };
  }

  function updateUsageChip() {
    var btn = el('agy-chat-usage-btn');
    var txt = el('agy-chat-usage-chip-text');
    if (!btn || !txt) return;
    var u = state.usageData;
    if (!u || !Number.isFinite(Number(u.weeklyLimitRemaining))) {
      txt.textContent = 'Usage';
      btn.classList.remove('is-warn', 'is-low', 'is-burn');
      return;
    }
    var wk = Math.max(0, Math.min(100, Math.round(Number(u.weeklyLimitRemaining))));
    var wkInfo = resolveResetCountdown(u.weeklyRefresh, u.weeklyResetTime);
    btn.classList.remove('is-warn', 'is-low', 'is-burn');
    var tier = usageTierClass(wk);
    if (tier) btn.classList.add(tier);
    if (wkInfo.inBurnWindow && wk >= 10) {
      txt.textContent = wk + '% wk \u00B7 ' + wkInfo.text;
      btn.classList.add('is-burn');
    } else {
      txt.textContent = wk + '% wk';
    }
  }

  function renderUsageBarRow(label, pct, rawRefresh, resetIso) {
    var p = Number.isFinite(Number(pct)) ? Math.max(0, Math.min(100, Number(pct))) : 0;
    var tier = usageTierClass(p);
    var info = resolveResetCountdown(rawRefresh, resetIso);
    var clockSuffix = (info.inBurnWindow && info.localTime) ? (' (' + info.localTime + ')') : '';
    var hint = info.text ? (' \u00B7 ' + escapeHtml(info.text + clockSuffix)) : '';
    var burnBadge = (info.inBurnWindow && p >= 5) ? ' <span class="agy-chat-burn-badge">Burn window</span>' : '';
    return '<div class="agy-chat-usage-row">' +
      '<div class="agy-chat-usage-label"><span>' + escapeHtml(label) + hint + burnBadge + '</span><strong>' + p.toFixed(0) + '%</strong></div>' +
      '<div class="agy-chat-usage-bar"><div class="agy-chat-usage-fill ' + tier + '" style="width:' + p.toFixed(1) + '%"></div></div>' +
      '</div>';
  }

  function renderUsagePanel(errMsg) {
    var panel = el('agy-chat-usage-panel');
    var btn = el('agy-chat-usage-btn');
    if (!panel) return;
    if (btn) btn.setAttribute('aria-expanded', state.usageOpen ? 'true' : 'false');
    panel.hidden = !state.usageOpen;
    updateJumpButton();
    if (!state.usageOpen) return;

    var rLabel = state.usageInFlight ? 'Refreshing...' : 'Refresh';
    var rDis = state.usageInFlight ? ' disabled' : '';
    var head = '<div class="agy-chat-usage-head">' +
      '<span class="agy-chat-usage-title">Antigravity Usage &amp; Quota</span>' +
      '<div class="agy-chat-usage-actions">' +
      '<button type="button" class="agy-chat-usage-mini-btn" id="agy-chat-usage-refresh"' + rDis + '>' + rLabel + '</button>' +
      '<button type="button" class="agy-chat-usage-mini-btn" id="agy-chat-usage-close" aria-label="Close usage panel">&times;</button>' +
      '</div></div>';

    if (errMsg) {
      panel.innerHTML = head + '<div style="font-size:0.78rem;color:#fca5a5;">' + escapeHtml(errMsg) + '</div>';
      bindUsagePanelButtons();
      return;
    }

    var u = state.usageData;
    if (!u) {
      panel.innerHTML = head + '<div style="font-size:0.78rem;color:#94a3b8;">Loading live quota...</div>';
      bindUsagePanelButtons();
      return;
    }

    var gemWk = Number(u.weeklyLimitRemaining);
    var gem5h = Number(u.fiveHourLimitRemaining);
    var clWk = Number(u.claudeWeeklyRemaining);
    var cl5h = Number(u.claudeFiveHourRemaining);

    var gemHtml = '<div class="agy-chat-usage-group">' +
      '<div class="agy-chat-usage-gtitle">Gemini Models</div>' +
      renderUsageBarRow('Weekly', gemWk, u.weeklyRefresh || '', u.weeklyResetTime || '') +
      renderUsageBarRow('5-Hour', gem5h, u.fiveHourRefresh || '', u.fiveHourResetTime || '') +
      '</div>';

    var clHtml = '<div class="agy-chat-usage-group">' +
      '<div class="agy-chat-usage-gtitle">Claude &amp; GPT</div>' +
      renderUsageBarRow('Weekly', clWk, u.claudeWeeklyRefresh || '', u.claudeWeeklyResetTime || '') +
      renderUsageBarRow('5-Hour', cl5h, u.claudeFiveHourRefresh || '', u.claudeFiveHourResetTime || '') +
      '</div>';

    var sessTok = (u.activeSession && u.activeSession.sessionTokens) ? u.activeSession.sessionTokens : null;
    var footParts = [
      '<span>All-time AGY: <strong>' + formatTokCompact(u.total) + '</strong> (In ' + formatTokCompact(u.input) + ' \u00B7 Out ' + formatTokCompact(u.output) + ' \u00B7 Cache ' + formatTokCompact(u.cache) + ')</span>'
    ];
    if (sessTok && Number.isFinite(Number(sessTok.total))) {
      footParts.push('<span>Active session: <strong>' + formatTokCompact(sessTok.total) + '</strong></span>');
    }
    if (u.account) {
      footParts.push('<span>Account: <strong>' + escapeHtml(u.account) + '</strong></span>');
    }
    if (state.usageFetchedAt) {
      footParts.push('<span>Updated: <strong>' + escapeHtml(state.usageFetchedAt) + '</strong></span>');
    }

    panel.innerHTML = head + '<div class="agy-chat-usage-grid">' + gemHtml + clHtml + '</div>' +
      '<div class="agy-chat-usage-foot">' + footParts.join('') + '</div>';
    bindUsagePanelButtons();
  }

  function bindUsagePanelButtons() {
    var rBtn = el('agy-chat-usage-refresh');
    var cBtn = el('agy-chat-usage-close');
    if (rBtn) rBtn.addEventListener('click', function () { fetchUsage(true, true); });
    if (cBtn) cBtn.addEventListener('click', function () {
      state.usageOpen = false;
      renderUsagePanel('');
    });
  }

  async function fetchUsage(openPanel, isManual) {
    if (!state.authenticated) return;
    if (state.usageInFlight) return;
    state.usageInFlight = true;
    if (openPanel) {
      state.helpOpen = false;
      state.statusOpen = false;
      renderStatusPanel('');
      state.jobsOpen = false;
      renderJobsPanel();
      state.usageOpen = true;
      renderUsagePanel('');
    }
    try {
      var data = await apiFetch('/api/tokens?_=' + Date.now(), { method: 'GET', cache: 'no-store' }, 8000);
      state.usageData = data || null;
      state.usageFetchedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      updateUsageChip();
      if (isManual) showToast('Usage refreshed (' + state.usageFetchedAt + ')');
    } catch (err) {
      if (isAuthFailure(err)) {
        clearCaches();
        state.authenticated = false;
        stopPolling();
        renderChatAuthState();
        return;
      }
      if (state.usageOpen) {
        state.usageInFlight = false;
        renderUsagePanel('Failed to load usage: ' + (err.message || 'Gateway error'));
        return;
      }
    } finally {
      state.usageInFlight = false;
      if (state.usageOpen) renderUsagePanel('');
    }
  }

  function renderStatusPanel(errMsg) {
    var panel = el('agy-chat-status-panel');
    if (!panel) return;
    panel.hidden = !state.statusOpen;
    updateJumpButton();
    if (!state.statusOpen) return;

    var rLabel = state.statusInFlight ? 'Refreshing...' : 'Refresh';
    var rDis = state.statusInFlight ? ' disabled' : '';
    var head = '<div class="agy-chat-usage-head">' +
      '<span class="agy-chat-usage-title">Homelab &amp; Cluster Health</span>' +
      '<div class="agy-chat-usage-actions">' +
      '<button type="button" class="agy-chat-usage-mini-btn" id="agy-chat-status-refresh"' + rDis + '>' + rLabel + '</button>' +
      '<button type="button" class="agy-chat-usage-mini-btn" id="agy-chat-status-close" aria-label="Close status panel">&times;</button>' +
      '</div></div>';

    if (errMsg) {
      panel.innerHTML = head + '<div style="font-size:0.78rem;color:#fca5a5;">' + escapeHtml(errMsg) + '</div>';
      bindStatusPanelButtons();
      return;
    }

    var d = state.statusData;
    if (!d) {
      panel.innerHTML = head + '<div style="font-size:0.78rem;color:#94a3b8;">Loading cluster status...</div>';
      bindStatusPanelButtons();
      return;
    }

    var rawStatus = String(d.status || 'healthy').toLowerCase();
    var overallLabel = rawStatus === 'healthy' || rawStatus === 'ok' ? 'HEALTHY' : (rawStatus === 'degraded' || rawStatus === 'warn' || rawStatus === 'warning' ? 'DEGRADED' : 'ERROR');
    var overallCls = overallLabel === 'HEALTHY' ? 'is-ok' : (overallLabel === 'DEGRADED' ? 'is-warn' : 'is-err');

    var deskOk = Boolean(state.desktopOnline);
    var rcOk = Boolean(state.remoteControl && state.remoteControl.daemonRunning);
    var gwKind = state.gatewayBase === LAN_GATEWAY ? 'LAN' : 'WAN';
    var gwLabel = gwKind + (state.lastRttMs != null ? (' \u00B7 ' + state.lastRttMs + 'ms') : '');

    var failedTasks = Number(d.failedTaskCount || 0);
    var tasksScanned = Number(d.tasksScanned || 0);
    var tasksCls = failedTasks > 0 ? 'is-err' : 'is-ok';

    var drPass = Number(d.drPass || 0);
    var drFail = Number(d.drFail || 0);
    var drWarn = Number(d.drWarn || 0);
    var drTotal = drPass + drFail + drWarn;
    var drStatus = String(d.drStatus || 'ok').toUpperCase();
    var drCls = drFail > 0 ? 'is-err' : (drWarn > 0 ? 'is-warn' : 'is-ok');

    function kpiCard(label, val, cls) {
      return '<div class="agy-chat-status-kpi">' +
        '<div class="agy-chat-status-kpi-label">' + escapeHtml(label) + '</div>' +
        '<div class="agy-chat-status-kpi-val' + (cls ? (' ' + cls) : '') + '">' + escapeHtml(val) + '</div>' +
        '</div>';
    }

    var kpis = '<div class="agy-chat-status-kpis">' +
      kpiCard('Overall', overallLabel, overallCls) +
      kpiCard('Desktop', deskOk ? 'Online' : 'Offline', deskOk ? 'is-ok' : 'is-err') +
      kpiCard('Remote Control', rcOk ? 'Running' : 'Offline', rcOk ? 'is-ok' : 'is-warn') +
      kpiCard('Gateway', gwLabel, '') +
      kpiCard('Tasks', failedTasks + ' failed / ' + tasksScanned, tasksCls) +
      kpiCard('DR Backups', drStatus + ' (' + drPass + '/' + drTotal + ')', drCls) +
      '</div>';

    var svcHtml = '';
    if (state.servicesHealthData && state.servicesHealthData.services) {
      var svcs = state.servicesHealthData.services;
      var svcPills = Object.keys(svcs).map(function (key) {
        var s = svcs[key] || {};
        var dotCls = s.online ? 'is-ok' : (s.statusText === 'Standby' ? 'is-warn' : 'is-err');
        var tip = (s.statusText || (s.online ? 'Online' : 'Offline')) + (s.latencyMs != null ? (' \u00B7 ' + s.latencyMs + 'ms') : '');
        return '<span class="agy-chat-svc-pill" title="' + escapeHtml(tip) + '">' +
          '<span class="agy-chat-svc-dot ' + dotCls + '" aria-hidden="true"></span>' +
          '<span>' + escapeHtml(key) + '</span>' +
          '</span>';
      }).join('');
      if (svcPills) svcHtml = '<div class="agy-chat-svc-pills">' + svcPills + '</div>';
    }

    var summaryHtml = d.summary ? ('<div class="agy-chat-status-summary">' + escapeHtml(String(d.summary)) + '</div>') : '';

    var errsHtml = '';
    if (Array.isArray(d.logErrors) && d.logErrors.length > 0) {
      var sortedErrs = d.logErrors.slice().sort(function (a, b) {
        var ar = a && a.recovered ? 1 : 0;
        var br = b && b.recovered ? 1 : 0;
        return ar - br;
      }).slice(0, 3);
      var errItems = sortedErrs.map(function (e) {
        var where = ((e.host || '') ? (e.host + '/') : '') + (e.log || 'log');
        var when = e.lastAt ? (' [' + e.lastAt + ']') : '';
        var sample = String(e.sample || '');
        if (sample.length > 110) sample = sample.slice(0, 107) + '...';
        var recTag = e.recovered ? ' <span class="is-recovered">[recovered]</span>' : '';
        return '<div class="agy-chat-status-err-item"><strong>' + escapeHtml(where + when) + '</strong>' + recTag + '<br>' + escapeHtml(sample) + '</div>';
      }).join('');
      errsHtml = '<div class="agy-chat-status-errors">' + errItems + '</div>';
    }

    var footParts = [];
    if (d.generatedAt) footParts.push('<span>Digest: <strong>' + escapeHtml(getRelativeTime(d.generatedAt) || d.generatedAt) + '</strong></span>');
    if (state.statusFetchedAt) footParts.push('<span>Updated: <strong>' + escapeHtml(state.statusFetchedAt) + '</strong></span>');

    panel.innerHTML = head + kpis + svcHtml + summaryHtml + errsHtml + '<div class="agy-chat-usage-foot">' + footParts.join('') + '</div>';
    bindStatusPanelButtons();
  }

  function bindStatusPanelButtons() {
    var rBtn = el('agy-chat-status-refresh');
    var cBtn = el('agy-chat-status-close');
    if (rBtn) rBtn.addEventListener('click', function () { fetchClusterStatus(true, true); });
    if (cBtn) cBtn.addEventListener('click', function () {
      state.statusOpen = false;
      renderStatusPanel('');
    });
  }

  async function fetchClusterStatus(openPanel, isManual) {
    if (!state.authenticated) return;
    if (state.statusInFlight) return;
    state.statusInFlight = true;
    if (openPanel) {
      state.helpOpen = false;
      state.usageOpen = false;
      renderUsagePanel('');
      state.jobsOpen = false;
      renderJobsPanel();
      state.statusOpen = true;
      renderStatusPanel('');
    }
    try {
      var ts = Date.now();
      var results = await Promise.allSettled([
        apiFetch('/api/health-digest?_=' + ts, { method: 'GET', cache: 'no-store' }, 8000),
        apiFetch('/api/services-health?_=' + ts, { method: 'GET', cache: 'no-store' }, 4500)
      ]);
      var digRes = results[0];
      var svcRes = results[1];
      if (svcRes && svcRes.status === 'fulfilled' && svcRes.value && svcRes.value.services) {
        state.servicesHealthData = svcRes.value;
      }
      if (!digRes || digRes.status !== 'fulfilled') {
        throw (digRes && digRes.reason) ? digRes.reason : new Error('Gateway error');
      }
      state.statusData = digRes.value || null;
      state.statusFetchedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (isManual) showToast('Status refreshed (' + state.statusFetchedAt + ')');
    } catch (err) {
      if (isAuthFailure(err)) {
        clearCaches();
        state.authenticated = false;
        stopPolling();
        renderChatAuthState();
        return;
      }
      if (state.statusOpen) {
        state.statusInFlight = false;
        renderStatusPanel('Failed to load status: ' + (err.message || 'Gateway error'));
        return;
      }
    } finally {
      state.statusInFlight = false;
      if (state.statusOpen) renderStatusPanel('');
    }
  }

  async function sendChatPrompt() {
    var ta = el('agy-chat-textarea');
    var sendBtn = el('agy-chat-send-btn');
    if (!ta || state.sending || (sendBtn && sendBtn.disabled) || !state.authenticated) return;
    var text = ta.value.trim();
    if (!text) return;
    hideSlashMenu();

    // Intercept local slash commands immediately (instant, zero tokens burned)
    if (handleLocalSlashCommand(text)) {
      ta.value = '';
      saveDraft(state.selectedCid, '');
      autoResizeTextarea(ta);
      return;
    }

    if (!state.newConvMode && !state.selectedCid) {
      showErrorBar('Select a conversation or tap + New Conversation first.');
      return;
    }

    pushPromptHistory(text);
    state.histIndex = -1;
    state.histDraftBackup = '';

    var existingJob = (!state.newConvMode && state.selectedCid) ? getJobForCid(state.selectedCid) : null;
    var wasConvBusy = Boolean(existingJob && isJobActive(existingJob));

    if (wasConvBusy) {
      if (sendBtn) sendBtn.disabled = true;
      showErrorBar('');
      var busyPayload = { conversationId: state.selectedCid, prompt: text };
      if (state.modelPref) busyPayload.model = state.modelPref;
      ta.value = '';
      saveDraft(state.selectedCid, '');
      autoResizeTextarea(ta);
      updateConnHint();
      try {
        var busyRes = await apiFetch('/api/agy/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(busyPayload)
        }, 15000);
        if (!busyRes || busyRes.status !== 'success') {
          throw new Error((busyRes && busyRes.message) || 'Dispatch failed');
        }
        if (sendBtn) sendBtn.disabled = false;
        if (busyRes.parallel || busyRes.autoParallel || busyRes.routeMode === 'parallel') {
          if (busyRes.messageId) {
            state.trackedJobs[busyRes.messageId] = {
              id: busyRes.messageId,
              prompt: text,
              status: 'queued',
              conversationId: busyRes.conversationId || ''
            };
            updateRunningPill();
            scheduleTrackedJobsPoll();
          }
          showToast('\u26A1 Running in parallel \u2014 no wait');
          setTimeout(function () { fetchConversations(true); }, 600);
          return;
        }
        if (busyRes.messageId) {
          state.trackedJobs[busyRes.messageId] = {
            id: busyRes.messageId,
            prompt: text,
            status: 'queued',
            conversationId: busyRes.conversationId || state.selectedCid || '',
            isSameConvQueue: true
          };
          scheduleTrackedJobsPoll();
        }
        state.pendingPrompt = {
          cid: state.selectedCid,
          text: text,
          msgId: busyRes.messageId || '',
          isNew: false
        };
        renderMessages(state.lastSteps || [], true);
        showToast('Queued follow-up for next turn');
        setTimeout(function () { fetchTranscript(true, false); }, 400);
        return;
      } catch (busyErr) {
        if (sendBtn) sendBtn.disabled = false;
        if (!ta.value) {
          ta.value = text;
          autoResizeTextarea(ta);
        }
        if (isAuthFailure(busyErr)) {
          state.authenticated = false;
          stopPolling();
          renderChatAuthState();
        } else {
          showErrorBar('Failed to send prompt: ' + (busyErr.message || 'Gateway offline'), true);
        }
        return;
      }
    }

    state.sending = true;
    if (sendBtn) sendBtn.disabled = true;
    state.pendingPrompt = {
      cid: state.newConvMode ? '' : state.selectedCid,
      text: text,
      msgId: '',
      isNew: Boolean(state.newConvMode)
    };
    state.lastFailedPrompt = { text: text, isNew: Boolean(state.newConvMode), workspace: state.newConvWorkspace };
    renderWorkingIndicator({ status: 'queued' });
    showErrorBar('');

    var payload = state.newConvMode
      ? { newConversation: true, prompt: text, workspace: state.newConvWorkspace }
      : { conversationId: state.selectedCid, prompt: text };
    if (state.modelPref) {
      payload.model = state.modelPref;
    }

    ta.value = '';
    saveDraft(state.selectedCid, '');
    if (state.selectedCid) delete state.scrollPosByCid[state.selectedCid];
    autoResizeTextarea(ta);
    updateConnHint();

    renderMessages(state.lastSteps || [], true);

    try {
      var res = await apiFetch('/api/agy/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 15000);

      if (!res || res.status !== 'success') {
        throw new Error((res && res.message) || 'Dispatch failed');
      }

      if (!state.newConvMode && (res.parallel || res.autoParallel || res.routeMode === 'parallel')) {
        state.pendingPrompt = null;
        state.sending = false;
        if (sendBtn) sendBtn.disabled = false;
        renderWorkingIndicator(getJobForCid(state.selectedCid));
        renderMessages(state.lastSteps || [], false);
        if (res.messageId) {
          state.trackedJobs[res.messageId] = {
            id: res.messageId,
            prompt: text,
            status: 'queued',
            conversationId: res.conversationId || ''
          };
          updateRunningPill();
          scheduleTrackedJobsPoll();
        }
        showToast('\u26A1 Desktop busy \u2014 running in parallel');
        setTimeout(function () { fetchConversations(true); }, 600);
        return;
      }

      state.activeMsgId = res.messageId || '';
      state.activeJobIsNew = Boolean(state.newConvMode);
      state.activeJobCid = state.newConvMode ? '' : state.selectedCid;
      if (state.pendingPrompt) state.pendingPrompt.msgId = state.activeMsgId;
      if (state.newConvMode && res.conversationId && UUID_RE.test(res.conversationId)) {
        state.newConvMode = false;
        state.activeJobIsNew = false;
        state.activeJobCid = res.conversationId;
        persistCid(res.conversationId);
        if (state.pendingPrompt) {
          state.pendingPrompt.cid = res.conversationId;
          state.pendingPrompt.isNew = false;
        }
      }

      state.currentJob = (res && res.job) ? res.job : {
        id: res.messageId || '',
        conversationId: state.selectedCid,
        status: 'queued',
        model: state.modelPref || ''
      };
      state.sending = false;
      if (sendBtn) sendBtn.disabled = false;
      renderWorkingIndicator(state.currentJob);
      updateHeaderUI();
      if (state.activeMsgId) scheduleJobPoll(350);
      setTimeout(function () { fetchConversations(true); }, 550);
      setTimeout(function () { fetchTranscript(true); }, 300);
    } catch (err) {
      state.sending = false;
      state.pendingPrompt = null;
      if (sendBtn) sendBtn.disabled = false;
      renderWorkingIndicator(null);
      if (!ta.value) {
        ta.value = text;
        autoResizeTextarea(ta);
      }
      if (isAuthFailure(err)) {
        state.authenticated = false;
        stopPolling();
        renderChatAuthState();
      } else {
        showErrorBar('Failed to send prompt: ' + (err.message || 'Gateway offline'), true);
      }
    }
  }

  function bindChatEvents() {
    var toggle = el('agy-chat-drawer-toggle');
    var closeBtn = el('agy-chat-drawer-close');
    var backdrop = el('agy-chat-backdrop');
    if (toggle) toggle.addEventListener('click', function () { setDrawerOpen(true); });
    if (closeBtn) closeBtn.addEventListener('click', function () { setDrawerOpen(false); });
    if (backdrop) backdrop.addEventListener('click', function () { setDrawerOpen(false); });

    // Tap-proof delegated conversation switching (survives background DOM updates!)
    var convList = el('agy-chat-conv-list');
    if (convList) {
      convList.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        if (ev.target && ev.target.tagName === 'BUTTON') return;
        var card = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-conv-item') : null;
        if (!card) return;
        ev.preventDefault();
        var cid = card.getAttribute('data-cid') || '';
        if (cid) selectConversation(cid);
      });
      convList.addEventListener('click', function (ev) {
        var ren = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-rename-btn') : null;
        if (ren) {
          ev.stopPropagation();
          var rCid = ren.getAttribute('data-rename-cid') || '';
          if (rCid && rCid !== state.selectedCid) selectConversation(rCid);
          setDrawerOpen(false);
          var rTa = el('agy-chat-textarea');
          if (rTa) {
            var curLbl = state.convLabels[rCid] || '';
            rTa.value = '/rename ' + curLbl;
            autoResizeTextarea(rTa);
            rTa.focus();
            showToast('Type new name and press Send');
          }
          return;
        }
        var pin = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-pin-btn') : null;
        if (pin) {
          ev.stopPropagation();
          var pCid = pin.getAttribute('data-pin-cid') || '';
          if (pCid) togglePinCid(pCid);
          return;
        }
        var btn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-conv-item') : null;
        if (!btn) return;
        var cid = btn.getAttribute('data-cid') || '';
        if (cid) selectConversation(cid);
      });
      var onConvPrefetch = function (ev) {
        var card = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-conv-item') : null;
        if (!card) return;
        var pCid = card.getAttribute('data-cid') || '';
        if (pCid) prefetchTranscript(pCid);
      };
      convList.addEventListener('pointerover', onConvPrefetch, { passive: true });
      convList.addEventListener('touchstart', onConvPrefetch, { passive: true });
    }
    var quickbar = el('agy-chat-quickbar');
    if (quickbar) {
      quickbar.addEventListener('click', function (ev) {
        var pill = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-qpill') : null;
        if (!pill) return;
        var cid = pill.getAttribute('data-cid') || '';
        if (cid) selectConversation(cid);
      });
      var onQuickPrefetch = function (ev) {
        var pill = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-qpill') : null;
        if (!pill) return;
        var pCid = pill.getAttribute('data-cid') || '';
        if (pCid) prefetchTranscript(pCid);
      };
      quickbar.addEventListener('pointerover', onQuickPrefetch, { passive: true });
      quickbar.addEventListener('touchstart', onQuickPrefetch, { passive: true });
    }

    var ssoUnlock = el('agy-chat-sso-unlock');
    var ssoBtn = el('agy-chat-sso-btn');
    if (ssoUnlock) ssoUnlock.addEventListener('click', triggerSsoLogin);
    if (ssoBtn) {
      ssoBtn.addEventListener('click', function () {
        if (state.authenticated) triggerSsoLock();
        else triggerSsoLogin();
      });
    }

    var search = el('agy-chat-search');
    if (search) {
      search.addEventListener('input', function () {
        state.searchQuery = search.value || '';
        renderConversationList();
      });
    }

    // New conversation workspace picker
    var newBtn = el('agy-chat-new-btn');
    var newPanel = el('agy-chat-new-panel');
    var wsChips = document.querySelectorAll('.agy-chat-ws-chip');
    var customWs = el('agy-chat-custom-ws');
    var newConfirm = el('agy-chat-new-confirm');
    var newCancel = el('agy-chat-new-cancel');
    var pickedWs = 'website';

    if (newBtn && newPanel) {
      newBtn.addEventListener('click', function () {
        newPanel.hidden = !newPanel.hidden;
      });
    }
    wsChips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        wsChips.forEach(function (c) { c.classList.remove('is-selected'); });
        chip.classList.add('is-selected');
        pickedWs = chip.getAttribute('data-ws') || 'website';
        if (customWs) {
          customWs.hidden = pickedWs !== 'custom';
          if (pickedWs === 'custom') customWs.focus();
        }
      });
    });
    if (newCancel && newPanel) {
      newCancel.addEventListener('click', function () { newPanel.hidden = true; });
    }
    if (newConfirm && newPanel) {
      newConfirm.addEventListener('click', function () {
        var ws = pickedWs === 'custom'
          ? (customWs ? customWs.value.trim() : '')
          : pickedWs;
        newPanel.hidden = true;
        enterNewConversationMode(ws || 'website');
      });
    }

    // Composer
    var ta = el('agy-chat-textarea');
    var sendBtn = el('agy-chat-send-btn');
    var slashMenu = el('agy-chat-slash-menu');
    if (slashMenu) {
      slashMenu.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-slash-item') : null;
        if (!btn) return;
        var cmd = btn.getAttribute('data-cmd') || '';
        if (cmd) applySlashSelection(cmd);
      });
    }
    if (ta) {
      ta.addEventListener('input', function () {
        autoResizeTextarea(ta);
        renderSlashMenu(ta.value);
        saveDraft(state.selectedCid, ta.value);
        updateConnHint();
      });
      ta.addEventListener('keydown', function (ev) {
        if (slashMenu && !slashMenu.hidden && state.slashMatches.length > 0) {
          if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            state.slashIndex = (state.slashIndex + 1) % state.slashMatches.length;
            renderSlashMenu(ta.value);
            return;
          }
          if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            state.slashIndex = (state.slashIndex - 1 + state.slashMatches.length) % state.slashMatches.length;
            renderSlashMenu(ta.value);
            return;
          }
          if (ev.key === 'Escape') {
            ev.preventDefault();
            hideSlashMenu();
            return;
          }
          if (ev.key === 'Tab' || (ev.key === 'Enter' && !ev.shiftKey)) {
            ev.preventDefault();
            applySlashSelection(state.slashMatches[state.slashIndex].cmd);
            return;
          }
        }
        if (ev.key === 'ArrowUp' && state.promptHistory.length > 0 && ta.selectionStart === 0 && ta.selectionEnd === 0) {
          ev.preventDefault();
          if (state.histIndex === -1) state.histDraftBackup = ta.value;
          if (state.histIndex < state.promptHistory.length - 1) state.histIndex++;
          ta.value = state.promptHistory[state.histIndex];
          autoResizeTextarea(ta);
          return;
        }
        if (ev.key === 'ArrowDown' && state.histIndex >= 0 && ta.selectionEnd === ta.value.length) {
          ev.preventDefault();
          state.histIndex--;
          ta.value = state.histIndex === -1 ? state.histDraftBackup : state.promptHistory[state.histIndex];
          autoResizeTextarea(ta);
          return;
        }
        if (ev.key === 'Enter' && !ev.shiftKey && window.innerWidth > 768) {
          ev.preventDefault();
          sendChatPrompt();
        }
      });
    }
    if (sendBtn) sendBtn.addEventListener('click', sendChatPrompt);

    // Quick-prompt chips toggle
    var chipsToggle = el('agy-chat-chips-toggle');
    var chipsRow = el('agy-chat-chips-row');
    if (chipsToggle && chipsRow) {
      chipsToggle.addEventListener('click', function () {
        var nextHidden = !chipsRow.hidden;
        chipsRow.hidden = nextHidden;
        chipsToggle.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
      });
    }
    var usageBtn = el('agy-chat-usage-btn');
    if (usageBtn) {
      usageBtn.addEventListener('click', function () {
        if (!state.authenticated) return;
        state.usageOpen = !state.usageOpen;
        if (state.usageOpen) {
          state.statusOpen = false;
          renderStatusPanel('');
          fetchUsage(true);
        } else {
          renderUsagePanel('');
        }
      });
    }

    document.querySelectorAll('.agy-chat-quick-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        var cmd = chip.getAttribute('data-cmd') || '';
        if (cmd === 'usage') {
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
          fetchUsage(true);
          return;
        }
        if (cmd === 'status') {
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
          fetchClusterStatus(true, false);
          return;
        }
        if (cmd === 'sound') {
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
          setSoundPref(!state.soundEnabled);
          return;
        }
        if (cmd === 'find') {
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
          var fbChip = el('agy-chat-findbar');
          var fiChip = el('agy-chat-find-input');
          if (fbChip) fbChip.hidden = false;
          if (fiChip) fiChip.focus();
          return;
        }
        if (cmd === 'export') {
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
          exportCurrentChatMarkdown();
          return;
        }
        var prompt = chip.getAttribute('data-prompt') || '';
        if (ta && prompt) {
          ta.value = prompt;
          autoResizeTextarea(ta);
          ta.focus();
        }
        if (chipsRow) chipsRow.hidden = true;
        if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
      });
    });

    var saveMacroBtn = el('agy-chat-save-macro-btn');
    if (saveMacroBtn) {
      saveMacroBtn.addEventListener('click', function () {
        var draft = ta ? ta.value.trim() : '';
        if (draft) {
          var lbl = draft.length > 24 ? (draft.slice(0, 22) + '...') : draft;
          addCustomMacro(lbl, draft);
        } else if (ta) {
          ta.value = '/macro ';
          autoResizeTextarea(ta);
          ta.focus();
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
          showToast('Type /macro Label | Prompt text');
        }
      });
    }
    var customMacrosHost = el('agy-chat-custom-macros');
    if (customMacrosHost) {
      customMacrosHost.addEventListener('click', function (ev) {
        var del = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-macro-del') : null;
        if (del) {
          ev.stopPropagation();
          var dId = del.getAttribute('data-macro-del') || '';
          if (dId) removeCustomMacro(dId);
          return;
        }
        var mBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-macro-btn') : null;
        if (mBtn && ta) {
          var prompt = mBtn.getAttribute('data-macro-prompt') || '';
          if (prompt) {
            ta.value = prompt;
            autoResizeTextarea(ta);
            saveDraft(state.selectedCid, ta.value);
            ta.focus();
          }
          if (chipsRow) chipsRow.hidden = true;
          if (chipsToggle) chipsToggle.setAttribute('aria-expanded', 'false');
        }
      });
    }

    var toolsToggle = el('agy-chat-tools-toggle');
    if (toolsToggle) {
      toolsToggle.addEventListener('click', function () {
        setHideToolsPref(!state.hideToolOnly);
      });
    }

    var findToggle = el('agy-chat-find-toggle');
    if (findToggle) {
      findToggle.addEventListener('click', function () {
        var fb = el('agy-chat-findbar');
        var fi = el('agy-chat-find-input');
        if (!fb) return;
        var nextHidden = !fb.hidden;
        fb.hidden = nextHidden;
        findToggle.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
        if (!nextHidden && fi) fi.focus();
        else if (nextHidden) {
          if (fi) fi.value = '';
          state.inChatQuery = '';
          state.lastStepsSig = '';
          renderMessages(state.lastSteps || [], false);
        }
      });
    }

    var findInput = el('agy-chat-find-input');
    var findPrev = el('agy-chat-find-prev');
    var findNext = el('agy-chat-find-next');
    var findClear = el('agy-chat-find-clear');
    if (findInput) {
      findInput.addEventListener('input', function () {
        state.inChatQuery = findInput.value || '';
        state.findMatchIndex = 0;
        state.lastStepsSig = '';
        renderMessages(state.lastSteps || [], false);
      });
      findInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          stepFindMatch(ev.shiftKey ? -1 : 1);
        }
      });
    }
    if (findPrev) findPrev.addEventListener('click', function () { stepFindMatch(-1); });
    if (findNext) findNext.addEventListener('click', function () { stepFindMatch(1); });
    if (findClear) {
      findClear.addEventListener('click', function () {
        var fb = el('agy-chat-findbar');
        if (fb) fb.hidden = true;
        if (findInput) findInput.value = '';
        state.inChatQuery = '';
        state.findMatchIndex = 0;
        state.lastStepsSig = '';
        renderMessages(state.lastSteps || [], true);
      });
    }

    // Native browser voice dictation (iOS Safari / Android Chrome / Edge)
    var micBtn = el('agy-chat-mic-btn');
    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (micBtn && SpeechRec) {
      micBtn.hidden = false;
      micBtn.addEventListener('click', function () {
        if (state.listening && state.speechRec) {
          try { state.speechRec.stop(); } catch (e) {}
          return;
        }
        try {
          var rec = new SpeechRec();
          rec.lang = 'en-US';
          rec.interimResults = true;
          rec.continuous = false;
          var baseText = ta ? ta.value.trim() : '';
          rec.onstart = function () {
            state.listening = true;
            micBtn.classList.add('is-listening');
            micBtn.setAttribute('aria-pressed', 'true');
            showToast('Listening...');
          };
          rec.onresult = function (ev) {
            var transcript = '';
            for (var ri = 0; ri < ev.results.length; ri++) {
              transcript += ev.results[ri][0].transcript;
            }
            if (ta) {
              ta.value = baseText ? (baseText + ' ' + transcript.trim()) : transcript.trim();
              autoResizeTextarea(ta);
            }
          };
          rec.onerror = function () {
            showToast('Voice input unavailable');
          };
          rec.onend = function () {
            state.listening = false;
            micBtn.classList.remove('is-listening');
            micBtn.setAttribute('aria-pressed', 'false');
          };
          state.speechRec = rec;
          rec.start();
        } catch (e) {
          showToast('Voice input unavailable');
        }
      });
    }

    var refreshBtn = el('agy-chat-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        if (!state.authenticated) return;
        state.convRev = '';
        if (state.selectedCid) delete state.txRevByCid[state.selectedCid];
        fetchConversations(false);
        if (state.selectedCid && !state.newConvMode) fetchTranscript(true, false);
      });
    }

    var wakeBtn = el('agy-chat-wake-btn');
    if (wakeBtn) {
      wakeBtn.addEventListener('click', triggerWakeDesktop);
    }

    var modelSel = el('agy-chat-model-select');
    if (modelSel) {
      modelSel.value = state.modelPref;
      modelSel.addEventListener('change', function () {
        saveModelPref(modelSel.value);
        showToast('Model: ' + (modelSel.value || 'Auto (Default)'));
        haptic(8);
      });
    }

    var titleWrap = document.querySelector('.agy-chat-title-wrap');
    if (titleWrap) {
      titleWrap.addEventListener('click', function () {
        if (window.innerWidth <= 860) setDrawerOpen(true);
      });
    }

    var streamWrap = el('agy-chat-stream-wrap');
    if (streamWrap) {
      streamWrap.addEventListener('touchstart', function () {
        state.isTouchScrolling = true;
      }, { passive: true });
      var onTouchEndStream = function () {
        state.isTouchScrolling = false;
        state.lastUserScrollMs = Date.now();
      };
      streamWrap.addEventListener('touchend', onTouchEndStream, { passive: true });
      streamWrap.addEventListener('touchcancel', onTouchEndStream, { passive: true });
      streamWrap.addEventListener('wheel', function () {
        state.lastUserScrollMs = Date.now();
      }, { passive: true });
      streamWrap.addEventListener('scroll', function () {
        if (!state.programmaticScroll) {
          state.lastUserScrollMs = Date.now();
        }
        updateJumpButton();
        if (state.deferredSteps && !state.isTouchScrolling) {
          var dist = streamWrap.scrollHeight - streamWrap.scrollTop - streamWrap.clientHeight;
          if (dist < 100) {
            var ds = state.deferredSteps;
            state.deferredSteps = null;
            renderMessages(ds, false);
          }
        }
      }, { passive: true });
    }

    var runningPill = el('agy-chat-running-pill');
    if (runningPill) {
      runningPill.addEventListener('click', function () {
        state.jobsOpen = !state.jobsOpen;
        renderJobsPanel();
      });
    }

    var parReadyOpen = el('agy-chat-parallel-ready-open');
    var parReadyClose = el('agy-chat-parallel-ready-close');
    var parReadyBar = el('agy-chat-parallel-ready');
    if (parReadyOpen && parReadyBar) {
      parReadyOpen.addEventListener('click', function () {
        parReadyBar.hidden = true;
        if (state.readyParallelCid && UUID_RE.test(state.readyParallelCid)) {
          selectConversation(state.readyParallelCid);
        }
      });
    }
    if (parReadyClose && parReadyBar) {
      parReadyClose.addEventListener('click', function () { parReadyBar.hidden = true; });
    }

    var stopBtn = el('agy-chat-stop-btn');
    if (stopBtn) {
      stopBtn.addEventListener('click', async function () {
        var cidToStop = state.selectedCid || state.activeJobCid || '';
        var jidToStop = state.activeMsgId || (state.currentJob && state.currentJob.id) || '';
        if (!cidToStop && !jidToStop) return;
        stopBtn.disabled = true;
        stopBtn.textContent = 'Stopping...';
        try {
          await apiFetch('/api/agy/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversationId: cidToStop, jobId: jidToStop })
          }, 8000);
          state.activeMsgId = '';
          state.activeJobCid = '';
          state.activeJobIsNew = false;
          state.pendingPrompt = null;
          renderWorkingIndicator(null);
          showToast('Stop signal sent');
          setTimeout(function () { fetchTranscript(true, false); fetchConversations(true); }, 600);
        } catch (err) {
          showErrorBar('Stop failed: ' + (err.message || 'Gateway error'));
        } finally {
          stopBtn.disabled = false;
          stopBtn.textContent = '\u25A0 Stop';
        }
      });
    }

    var jumpBtn = el('agy-chat-jump-btn');
    if (jumpBtn && streamWrap) {
      jumpBtn.addEventListener('click', function () {
        if (state.selectedCid) delete state.scrollPosByCid[state.selectedCid];
        state.isTouchScrolling = false;
        state.lastUserScrollMs = 0;
        if (state.deferredSteps) {
          var ds = state.deferredSteps;
          state.deferredSteps = null;
          renderMessages(ds, true);
        } else {
          streamWrap.scrollTo({ top: streamWrap.scrollHeight, behavior: 'smooth' });
        }
        state.unreadBelow = false;
        updateJumpButton();
      });
    }

    var msgBox = el('agy-chat-messages');
    if (msgBox) {
      msgBox.addEventListener('toggle', function (ev) {
        var det = ev.target;
        if (!det || !det.classList || !det.classList.contains('agy-chat-tools')) return;
        var tKey = det.getAttribute('data-tool-key') || '';
        if (!tKey) return;
        if (det.open) state.openTools[tKey] = true;
        else delete state.openTools[tKey];
      }, true);
      msgBox.addEventListener('click', function (ev) {
        var filePill = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-file-pill') : null;
        if (filePill) {
          var fp = filePill.getAttribute('data-file-path') || filePill.textContent || '';
          if (fp) {
            copyTextToClipboard(fp).then(function () {
              haptic(8);
              showToast('Copied path: ' + (filePill.textContent || fp));
            }).catch(function () { showToast('Copy blocked by browser'); });
          }
          return;
        }
        var inlineCode = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-inline-code') : null;
        if (inlineCode && !ev.target.closest('a, button')) {
          var selText = window.getSelection ? String(window.getSelection()) : '';
          if (!selText) {
            var codeTxt = (inlineCode.textContent || '').trim();
            if (codeTxt.length >= 2) {
              copyTextToClipboard(codeTxt).then(function () {
                haptic(8);
                showToast('Copied: ' + (codeTxt.length > 28 ? codeTxt.slice(0, 25) + '...' : codeTxt));
              }).catch(function () { showToast('Copy blocked by browser'); });
              return;
            }
          }
        }
        var olderBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-load-older-btn') : null;
        if (olderBtn) {
          if (state.selectedCid) {
            state.tailByCid[state.selectedCid] = 220;
            state.loadingOlder = true;
            delete state.txRevByCid[state.selectedCid];
            olderBtn.textContent = 'Loading...';
            olderBtn.disabled = true;
            fetchTranscript(true, false);
          }
          return;
        }
        var expBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-expand-btn') : null;
        if (expBtn) {
          var eBubble = expBtn.closest('.agy-chat-bubble');
          var eContent = eBubble ? eBubble.querySelector('.agy-chat-msg-content') : null;
          if (!eContent) return;
          var sKey = expBtn.getAttribute('data-step-key') || '';
          var nowClamped = eContent.classList.toggle('is-clamped');
          if (sKey) {
            if (nowClamped) delete state.expandedSteps[sKey];
            else state.expandedSteps[sKey] = true;
          }
          expBtn.textContent = nowClamped ? 'Show full reply' : 'Collapse reply';
          expBtn.setAttribute('aria-expanded', nowClamped ? 'false' : 'true');
          return;
        }
        var wrapBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-wrap-btn') : null;
        if (wrapBtn) {
          var wPre = wrapBtn.closest('.agy-chat-code-block');
          if (!wPre) return;
          var nowWrapped = wPre.classList.toggle('is-wrapped');
          wrapBtn.classList.toggle('is-wrapped', nowWrapped);
          wrapBtn.setAttribute('aria-pressed', nowWrapped ? 'true' : 'false');
          haptic(6);
          return;
        }
        var btn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-copy-btn') : null;
        if (btn) {
          var pre = btn.closest('.agy-chat-code-block');
          var codeEl = pre ? pre.querySelector('code') : null;
          if (!codeEl) return;
          var text = codeEl.textContent || '';
          copyTextToClipboard(text).then(function () {
            btn.textContent = 'Copied';
            showToast('Code copied');
            haptic(10);
            setTimeout(function () { btn.textContent = 'Copy'; }, 1600);
          }).catch(function () { showToast('Copy blocked by browser'); });
          return;
        }
        var replyBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-msg-reply-btn') : null;
        if (replyBtn) {
          var rBubble = replyBtn.closest('.agy-chat-bubble');
          var rContent = rBubble ? rBubble.querySelector('.agy-chat-msg-content') : null;
          if (!rContent || !ta) return;
          var rRaw = (rContent.innerText || rContent.textContent || '').replace(/\s+/g, ' ').trim();
          if (!rRaw) return;
          var rSnippet = rRaw.length > 140 ? (rRaw.slice(0, 137) + '...') : rRaw;
          ta.value = '> ' + rSnippet + '\n\n' + ta.value;
          autoResizeTextarea(ta);
          saveDraft(state.selectedCid, ta.value);
          ta.focus();
          haptic(8);
          showToast('Quoted in composer');
          return;
        }
        var reuseBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-msg-reuse-btn') : null;
        if (reuseBtn) {
          var uBubble = reuseBtn.closest('.agy-chat-bubble');
          var uContent = uBubble ? uBubble.querySelector('.agy-chat-msg-content') : null;
          if (!uContent || !ta) return;
          var uRaw = (uContent.innerText || uContent.textContent || '').trim();
          if (!uRaw) return;
          ta.value = uRaw;
          autoResizeTextarea(ta);
          saveDraft(state.selectedCid, ta.value);
          ta.focus();
          haptic(8);
          showToast('Prompt loaded in composer');
          return;
        }
        var mBtn = ev.target && ev.target.closest ? ev.target.closest('.agy-chat-msg-copy-btn') : null;
        if (mBtn) {
          var bubble = mBtn.closest('.agy-chat-bubble');
          var contentEl = bubble ? bubble.querySelector('.agy-chat-msg-content') : null;
          if (!contentEl) return;
          var mText = contentEl.innerText || contentEl.textContent || '';
          copyTextToClipboard(mText).then(function () {
            mBtn.textContent = 'Copied';
            showToast('Message copied');
            haptic(10);
            setTimeout(function () { mBtn.textContent = 'Copy'; }, 1600);
          }).catch(function () { showToast('Copy blocked by browser'); });
        }
      });
    }

    document.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setDrawerOpen(true);
        var s = el('agy-chat-search');
        if (s) setTimeout(function () { s.focus(); }, 60);
        return;
      }
      if (ev.key === 'Escape') {
        if (state.installModalOpen) {
          closeInstallModal();
        } else if (slashMenu && !slashMenu.hidden) {
          hideSlashMenu();
        } else if (state.jobsOpen) {
          state.jobsOpen = false;
          renderJobsPanel();
        } else if (state.statusOpen) {
          state.statusOpen = false;
          renderStatusPanel('');
        } else if (state.usageOpen) {
          state.usageOpen = false;
          renderUsagePanel('');
        } else if (state.helpOpen) {
          state.helpOpen = false;
          var hp = el('agy-chat-usage-panel');
          if (hp) hp.hidden = true;
          updateJumpButton();
        } else {
          var fb = el('agy-chat-findbar');
          if (fb && !fb.hidden) {
            fb.hidden = true;
            var fi = el('agy-chat-find-input');
            if (fi) fi.value = '';
            state.inChatQuery = '';
            state.lastStepsSig = '';
            renderMessages(state.lastSteps || [], false);
          } else {
            setDrawerOpen(false);
          }
        }
      }
    });

    var touchStartX = 0;
    var touchStartY = 0;
    var touchEligible = false;
    document.addEventListener('touchstart', function (ev) {
      if (!ev.touches || ev.touches.length !== 1 || window.innerWidth > 860) {
        touchEligible = false;
        return;
      }
      var target = ev.target;
      if (target && target.closest && target.closest('.agy-chat-quickbar, .agy-chat-code-block, .agy-chat-table-wrap, .agy-chat-chips-row, textarea, input, select')) {
        touchEligible = false;
        return;
      }
      touchStartX = ev.touches[0].clientX;
      touchStartY = ev.touches[0].clientY;
      touchEligible = true;
    }, { passive: true });
    document.addEventListener('touchend', function (ev) {
      if (!touchEligible || !ev.changedTouches || ev.changedTouches.length !== 1) return;
      touchEligible = false;
      var dx = ev.changedTouches[0].clientX - touchStartX;
      var dy = ev.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dy) > 48) return;
      var sidebar = el('agy-chat-sidebar');
      var isOpen = Boolean(sidebar && sidebar.classList.contains('is-open'));
      if (!isOpen && touchStartX < 36 && dx > 64) {
        haptic(8);
        setDrawerOpen(true);
      } else if (isOpen && dx < -56) {
        haptic(8);
        setDrawerOpen(false);
      }
    }, { passive: true });

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    }

    window.addEventListener('beforeinstallprompt', function (ev) {
      ev.preventDefault();
      state.deferredInstallPrompt = ev;
      var nativeBtn = el('agy-chat-install-native-btn');
      if (nativeBtn && state.installModalOpen) nativeBtn.hidden = false;
    });

    window.addEventListener('appinstalled', function () {
      state.deferredInstallPrompt = null;
      hideInstallButtons();
      closeInstallModal();
      showToast('AGY Chat added to Home Screen!');
    });

    var installBtn = el('agy-chat-install-btn');
    var ssoInstallBtn = el('agy-chat-sso-install-btn');
    var installClose = el('agy-chat-install-close');
    var installNative = el('agy-chat-install-native-btn');
    var installModal = el('agy-chat-install-modal');
    if (installBtn) installBtn.addEventListener('click', triggerInstallApp);
    if (ssoInstallBtn) ssoInstallBtn.addEventListener('click', triggerInstallApp);
    if (installClose) installClose.addEventListener('click', closeInstallModal);
    if (installNative) installNative.addEventListener('click', triggerInstallApp);
    if (installModal) {
      installModal.addEventListener('click', function (ev) {
        if (ev.target === installModal) closeInstallModal();
      });
    }

    function handlePhoneWakeSync() {
      if (!state.authenticated || document.hidden) return;
      showErrorBar('');
      probeFastestGateway();
      fetchConversations(true);
      if (state.selectedCid && !state.newConvMode) fetchTranscript(false);
      if (state.activeMsgId) scheduleJobPoll(250);
      scheduleTrackedJobsPoll();
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (state.transcriptTimer) {
          clearTimeout(state.transcriptTimer);
          state.transcriptTimer = null;
        }
        if (state.jobTimer) {
          clearTimeout(state.jobTimer);
          state.jobTimer = null;
        }
        if (state.trackedTimer) {
          clearTimeout(state.trackedTimer);
          state.trackedTimer = null;
        }
      } else if (state.authenticated) {
        handlePhoneWakeSync();
      }
    });

    window.addEventListener('online', handlePhoneWakeSync);
    window.addEventListener('pageshow', function (ev) {
      if (ev && ev.persisted) handlePhoneWakeSync();
    });
  }

  async function initChatPage() {
    state.modelPref = loadModelPref();
    state.pinnedCids = loadPinnedCids();
    state.hideToolOnly = loadHideToolsPref();
    state.soundEnabled = loadSoundPref();
    state.promptHistory = loadPromptHistory();
    state.convLabels = loadConvLabels();
    state.customMacros = loadCustomMacros();
    renderCustomMacros();
    setFontPref(loadFontPref(), true);
    if (isStandaloneApp()) hideInstallButtons();
    var wantNew = false;
    try {
      wantNew = new URLSearchParams(window.location.search).get('new') === '1';
    } catch (e) {}
    var tBtn = el('agy-chat-tools-toggle');
    if (tBtn) {
      tBtn.classList.toggle('is-hidden-mode', state.hideToolOnly);
      tBtn.setAttribute('aria-pressed', state.hideToolOnly ? 'false' : 'true');
    }
    bindChatEvents();
    var initialCid = getUrlCid() || getStoredCid();
    if (wantNew) {
      state.newConvMode = true;
      state.newConvWorkspace = 'website';
    } else if (initialCid) {
      state.selectedCid = initialCid;
    }

    // Instant 0ms cache paint + 1-RTT parallel boot when a key or cached session exists
    var hasCache = loadConvCache();
    var hasKey = Boolean(getAdminKey());
    if (hasKey || hasCache) {
      state.authenticated = true;
      probeFastestGateway();
      renderChatAuthState();
      if (hasCache) {
        renderConversationList();
        updateRemoteControlUI();
        updateWakeBannerUI();
        updateHeaderUI();
      }
      if (!state.selectedCid && state.conversations.length > 0) {
        var firstAct = state.conversations.find(function (c) { return c.isActive; });
        persistCid((firstAct || state.conversations[0]).conversationId);
      }
      var hadBootCache = false;
      if (state.selectedCid) {
        var cachedTx = loadTxCache(state.selectedCid);
        if (cachedTx && cachedTx.length > 0) {
          hadBootCache = true;
          state.lastSteps = cachedTx;
          renderMessages(cachedTx, true);
        }
      }
      // Fire conversations + transcript simultaneously (1 RTT instead of 3!)
      var jobs = [fetchConversations(false), fetchUsage(false)];
      if (state.selectedCid) jobs.push(fetchTranscript(true, !hadBootCache));
      await Promise.all(jobs);
      if (state.authenticated) startConvPolling();
      return;
    }

    var ok = await verifySession();
    renderChatAuthState();
    if (!ok) return;
    probeFastestGateway();

    if (state.selectedCid) {
      await Promise.all([fetchConversations(false), fetchTranscript(true), fetchUsage(false)]);
    } else {
      await Promise.all([fetchConversations(false), fetchUsage(false)]);
    }
    startConvPolling();
  }

  // Progressive enhancement for the existing AGY modal on index.html
  function populateModalConvSelect() {
    var sel = el('agy-modal-conv-select');
    var link = el('agy-modal-mobile-chat-link');
    if (!sel) return;

    var current = (typeof window.AGY_SESSION_ID === 'string' && window.AGY_SESSION_ID) ? window.AGY_SESSION_ID : state.selectedCid;
    sel.innerHTML = '';

    var defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'Auto (Latest active session)';
    sel.appendChild(defaultOpt);

    state.conversations.forEach(function (c) {
      var opt = document.createElement('option');
      opt.value = c.conversationId;
      var prefix = c.isActive ? '\u25CF ' : '';
      var label = (c.title || ('Session ' + (c.shortId || c.conversationId.slice(0, 8))));
      if (label.length > 48) label = label.slice(0, 47) + '\u2026';
      opt.textContent = prefix + label + ' (' + (c.shortId || c.conversationId.slice(0, 8)) + ')';
      if (c.conversationId === current) opt.selected = true;
      sel.appendChild(opt);
    });

    if (link) {
      link.href = current && UUID_RE.test(current) ? ('chat.html?cid=' + encodeURIComponent(current)) : 'chat.html';
    }
  }

  async function refreshModalConversations() {
    if (!isLocalAuth()) return;
    state.authenticated = true;
    try {
      var data = await apiFetch('/api/agy/conversations', { method: 'GET' }, 8000);
      if (data && Array.isArray(data.conversations)) {
        state.conversations = data.conversations;
        if (data.remoteControl) state.remoteControl = data.remoteControl;
        if (data.jobs) state.jobs = data.jobs;
        state.modalConvLoaded = true;
        populateModalConvSelect();
      }
    } catch (e) {
      // Non-invasive enhancement: fail silently on modal if unavailable.
    }
  }

  async function loadModalTranscript(cid) {
    var screen = el('agy-console-screen');
    var metaCid = el('agy-meta-cid');
    var metaName = el('agy-meta-name');
    if (!screen || !UUID_RE.test(String(cid || ''))) return;
    try {
      var data = await apiFetch('/api/agy/transcript?cid=' + encodeURIComponent(cid) + '&tail=120', { method: 'GET' }, 10000);
      if (metaCid) metaCid.textContent = cid.slice(0, 8);
      if (metaName && data && data.sessionName) metaName.textContent = data.sessionName;
      var steps = (data && Array.isArray(data.steps)) ? data.steps : [];
      screen.innerHTML = '';
      if (steps.length === 0) {
        screen.innerHTML = '<div class="agy-line system" style="color:#94a3b8;">[No messages in this conversation yet]</div>';
        return;
      }
      steps.forEach(function (step) {
        if (!step) return;
        var src = String(step.source || '').toUpperCase();
        var type = String(step.type || '').toUpperCase();
        var isUser = src === 'USER' || type === 'USER_INPUT' || type === 'USER_EXPLICIT';
        var div = document.createElement('div');
        div.className = 'agy-line ' + (isUser ? 'user' : 'model');
        var tag = isUser
          ? '<span style="color:#38bdf8; font-weight:700;">[USER]</span> '
          : '<span style="color:#60a5fa; font-weight:700;">[AGENT]</span> ';
        div.innerHTML = tag + escapeHtml(String(step.text || ''));
        screen.appendChild(div);
      });
      screen.scrollTop = screen.scrollHeight;
    } catch (e) {
      // Fall back to default modal refresh if transcript call fails.
    }
  }

  function enhanceIndexModal() {
    var metaBar = el('agy-session-meta-bar');
    if (!metaBar || el('agy-modal-conv-bar')) return;

    var bar = document.createElement('div');
    bar.id = 'agy-modal-conv-bar';
    bar.className = 'agy-modal-conv-bar';

    var lbl = document.createElement('label');
    lbl.setAttribute('for', 'agy-modal-conv-select');
    lbl.className = 'agy-modal-conv-label';
    lbl.textContent = 'Conversation:';

    var sel = document.createElement('select');
    sel.id = 'agy-modal-conv-select';
    sel.className = 'agy-modal-conv-select';
    sel.setAttribute('aria-label', 'Switch active Antigravity conversation');
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Auto (Latest active session)';
    sel.appendChild(placeholder);

    var chatLink = document.createElement('a');
    chatLink.id = 'agy-modal-mobile-chat-link';
    chatLink.className = 'meta-link-btn agy-modal-chat-link';
    chatLink.href = 'chat.html';
    chatLink.textContent = 'Open Mobile Chat \u2197';

    sel.addEventListener('change', function () {
      var nextCid = sel.value || '';
      window.AGY_SESSION_ID = nextCid;
      chatLink.href = nextCid && UUID_RE.test(nextCid) ? ('chat.html?cid=' + encodeURIComponent(nextCid)) : 'chat.html';
      if (nextCid && UUID_RE.test(nextCid)) {
        loadModalTranscript(nextCid);
      } else if (typeof window.refreshAgyConsole === 'function') {
        window.refreshAgyConsole(false);
      }
    });

    bar.appendChild(lbl);
    bar.appendChild(sel);
    bar.appendChild(chatLink);
    metaBar.parentNode.insertBefore(bar, metaBar.nextSibling);

    if (!state.modalRefreshWrapped && typeof window.refreshAgyConsole === 'function') {
      state.modalRefreshWrapped = true;
      var origRefresh = window.refreshAgyConsole;
      window.refreshAgyConsole = function (isSilent) {
        var activeSel = el('agy-modal-conv-select');
        var picked = activeSel ? (activeSel.value || '') : '';
        if (picked && UUID_RE.test(picked)) {
          loadModalTranscript(picked);
          return;
        }
        return origRefresh.call(this, isSilent);
      };
    }

    if (!state.modalBound) {
      state.modalBound = true;
      var modal = el('agy-console-modal-overlay');
      if (modal && typeof MutationObserver === 'function') {
        var obs = new MutationObserver(function () {
          if (modal.classList.contains('active') && isLocalAuth()) {
            refreshModalConversations();
          }
        });
        obs.observe(modal, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    }

    if (isLocalAuth()) {
      refreshModalConversations();
    }
  }

  function boot() {
    if (el('agy-chat-app')) {
      initChatPage();
    }
    if (el('agy-session-meta-bar')) {
      enhanceIndexModal();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

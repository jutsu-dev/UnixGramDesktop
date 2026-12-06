(() => {
  if (window.top !== window || !['https://unixgram.com', 'https://www.unixgram.com'].includes(location.origin)) return;
  if (window.__ugdRuntime) return;
  const originalFetch = window.fetch.bind(window);
  let options = { reconnectEnabled: true, trayUnreadBadge: true, windowsNotifications: true };
  let count = null;
  let websiteTitle;
  let ownedTitle = null;
  let observedTitle;
  let timer;
  let timerAt;
  let request;
  let lastCompletedAt = null;
  let nextAllowed = 0;
  let hiddenAt = null;
  let route;
  let lastRecovery = null;
  let lastQrRefresh = null;
  let qrTimer;
  let qrBody;
  let started = false;

  const isAccountPage = () => /^\/(dashboard(?:\/|$)|u\/|post\/|communities(?:\/|$))/.test(location.pathname);
  const unreadEnabled = () => options.trayUnreadBadge || options.windowsNotifications;
  const canPoll = () => started && unreadEnabled() && navigator.onLine && isAccountPage();
  const canScanQr = () => !document.hidden && !location.pathname.startsWith('/dashboard');

  function paintTitle() {
    const current = document.title;
    if (current !== ownedTitle) {
      ownedTitle = null;
      websiteTitle = current;
    }
    if (count === null || !isAccountPage()) return;
    const base = websiteTitle.replace(/^\(\d+\)\s*/, '') || 'UnixGram';
    const wanted = `${count > 0 ? `(${count}) ` : ''}${base}`;
    if (current !== wanted) {
      ownedTitle = wanted;
      document.title = wanted;
    }
  }

  function clearUnread() {
    count = null;
    if (ownedTitle !== null && document.title === ownedTitle) document.title = websiteTitle;
    ownedTitle = null;
  }

  const titleObserver = new MutationObserver(observeTitle);
  function observeTitle() {
    const title = document.head?.querySelector('title');
    if (title !== observedTitle) {
      observedTitle = title;
      titleObserver.disconnect();
      if (document.head) titleObserver.observe(document.head, { childList: true });
      if (title) titleObserver.observe(title, { childList: true, characterData: true, subtree: true });
    }
    paintTitle();
  }

  function readCount(payload) {
    if (payload?.success !== true || !payload.data || typeof payload.data !== 'object') return null;
    const value = payload.data.unreadChats ?? payload.data.count ?? payload.data.unreadCount;
    return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 999) : null;
  }

  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
    timerAt = undefined;
  }

  function schedulePoll() {
    if (!canPoll()) {
      cancelTimer();
      request?.abort();
      return;
    }
    if (request) return;
    const now = Date.now();
    const interval = document.hidden ? 60000 : 30000;
    const due = Math.max(nextAllowed, lastCompletedAt === null ? now : lastCompletedAt + interval);
    if (timerAt === due) return;
    cancelTimer();
    if (due <= now) {
      void poll();
    } else {
      timerAt = due;
      timer = setTimeout(() => {
        cancelTimer();
        schedulePoll();
      }, Math.min(due - now, 2147483647));
    }
  }

  async function poll() {
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await originalFetch('/api/social/messages/unread-count', {
        credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        clearUnread();
        nextAllowed = Date.now() + 120000;
      } else if (response.status === 429) {
        const raw = response.headers.get('Retry-After');
        const seconds = Number(raw);
        const delay = raw && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(raw || '') - Date.now();
        nextAllowed = Date.now() + Math.max(30000, Number.isFinite(delay) ? delay : 60000);
      } else if (response.ok) {
        const value = readCount(await response.json());
        if (!controller.signal.aborted && value !== null) {
          count = value;
          paintTitle();
        }
      }
    } catch { /* Keep the last confirmed count during network failures. */ }
    finally {
      clearTimeout(timeout);
      request = undefined;
      lastCompletedAt = Date.now();
      schedulePoll();
    }
  }

  function offerRefresh() {
    if (!options.reconnectEnabled || !document.body || document.hidden || !navigator.onLine) return;
    const now = Date.now();
    if (lastRecovery !== null && now - lastRecovery < 15000) return;
    lastRecovery = now;
    // The website owns realtime and all in-flight actions. Never reload a call,
    // pending invoice, upload or unsaved composer merely because connectivity changed.
    if (document.getElementById('unixgram-desktop-recovery-notice')) return;
    const notice = document.createElement('div');
    notice.id = 'unixgram-desktop-recovery-notice';
    notice.setAttribute('role', 'status');
    notice.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:calc(100vw - 32px);padding:12px;display:flex;gap:12px;align-items:center;border-radius:14px;background:var(--ugd-panel,#15151a);color:var(--ugd-text,#fff);border:1px solid var(--ugd-line,#444);font:13px system-ui;box-shadow:0 8px 24px #0003';
    const text = document.createElement('span');
    text.textContent = 'Связь восстановлена. Если данные устарели, обновите страницу.';
    const refresh = document.createElement('button');
    refresh.textContent = 'Обновить';
    refresh.type = 'button';
    refresh.onclick = () => {
      if (window.confirm('Обновить страницу? Незавершённая отправка, звонок и несохранённый текст могут прерваться.')) location.reload();
    };
    const close = document.createElement('button');
    close.textContent = '×';
    close.type = 'button';
    close.setAttribute('aria-label', 'Закрыть уведомление');
    close.onclick = () => notice.remove();
    for (const button of [refresh, close]) button.style.cssText = 'font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:8px;padding:8px;cursor:pointer';
    notice.append(text, refresh, close);
    document.body.append(notice);
  }

  function refreshExpiredQr() {
    if (!canScanQr()) return;
    const now = Date.now();
    if (lastQrRefresh !== null && now - lastQrRefresh < 10000) return;
    for (const button of document.querySelectorAll('button')) {
      const text = (button.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const expired = text.includes('qr-код истёк') && text.includes('обновить');
      const expiredEnglish = text.includes('qr code expired') && text.includes('refresh');
      if ((expired || expiredEnglish) && !button.disabled && button.getClientRects().length > 0) {
        lastQrRefresh = now;
        button.click();
        return;
      }
    }
  }

  function includesButton(node) {
    return node.nodeType === Node.ELEMENT_NODE && (node.matches('button') || node.querySelector('button') !== null);
  }

  const qrObserver = new MutationObserver(records => {
    if (qrTimer !== undefined || !records.some(record => {
      const element = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      return element?.closest('button') || Array.from(record.addedNodes).some(includesButton);
    })) return;
    qrTimer = setTimeout(() => {
      qrTimer = undefined;
      refreshExpiredQr();
    }, 250);
  });

  function watchQr() {
    const body = canScanQr() ? document.body : null;
    if (body === qrBody) return;
    clearTimeout(qrTimer);
    qrTimer = undefined;
    qrObserver.disconnect();
    qrBody = body;
    if (body) {
      qrObserver.observe(body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
      refreshExpiredQr();
    }
  }

  function syncRoute() {
    if (route === location.pathname) return;
    route = location.pathname;
    const root = document.documentElement;
    const page = route.includes('/messages') ? 'messages' : 'default';
    if (root.dataset.ugdPage !== page) root.dataset.ugdPage = page;
    if (!isAccountPage()) clearUnread();
    watchQr();
    schedulePoll();
  }

  function start() {
    started = true;
    observeTitle();
    if (window.navigation?.addEventListener) {
      window.navigation.addEventListener('currententrychange', syncRoute);
    } else {
      // Retain route detection on older WebView2 without changing site history methods.
      setInterval(syncRoute, 1000);
    }
    window.addEventListener('popstate', syncRoute);
    syncRoute();
  }

  window.__ugdRuntime = {
    configure(value) {
      options = { ...options, ...value };
      if (!options.reconnectEnabled) document.getElementById('unixgram-desktop-recovery-notice')?.remove();
      schedulePoll();
    },
    recover() {
      offerRefresh();
      schedulePoll();
    },
  };
  window.addEventListener('online', () => window.__ugdRuntime.recover());
  window.addEventListener('offline', schedulePoll);
  document.addEventListener('visibilitychange', () => {
    if (!started) return;
    if (document.hidden) {
      hiddenAt = Date.now();
    } else {
      if (hiddenAt !== null && Date.now() - hiddenAt > 60000) offerRefresh();
      hiddenAt = null;
    }
    watchQr();
    schedulePoll();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();

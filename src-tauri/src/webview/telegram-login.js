(() => {
  if (window.top !== window || !['https://unixgram.com', 'https://www.unixgram.com'].includes(location.origin)) return;

  const open = window.open.bind(window);
  const isLoginPage = () => location.pathname === '/auth/login';
  let allowedUntil = 0;

  // The website waits for a network response before calling window.open.
  // Remember one explicit click, including keyboard activation of the button.
  window.addEventListener('click', event => {
    if (!isLoginPage() || !event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
    const button = event.target.closest('button:not(:disabled)');
    const label = button?.getAttribute('aria-label') || button?.textContent || '';
    if (/telegram|телеграм/i.test(label)) allowedUntil = performance.now() + 15000;
  }, true);

  function telegramLoginUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      if (url.origin === 'https://t.me' && url.pathname === '/unixgrampay_bot'
          && !url.username && !url.password && !url.href.includes('#')
          && /^\?start=login_[A-Za-z0-9_-]{1,58}$/.test(url.search)) {
        return url;
      }
    } catch { /* Leave unrecognized links to the normal popup policy. */ }
    return null;
  }

  window.open = function (value, target) {
    if (!isLoginPage()) return open(...arguments);
    const url = telegramLoginUrl(value);
    if (!url || target !== '_blank') return open(...arguments);
    if (!allowedUntil || performance.now() > allowedUntil) return null;
    allowedUntil = 0;

    // Rust cancels this navigation and asks before opening it in the browser.
    // The website only checks the return value and clears its opener before polling.
    window.location.assign(url.href);
    return { opener: null };
  };
})();

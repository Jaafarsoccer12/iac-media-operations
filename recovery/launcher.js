(() => {
  let activeNav = null, checking = false, authorized = false, retryAt = 0;
  let opened = false, loadPromise = null;
  function closeMixer() {
    if (!opened) return;
    opened = false;
    document.body.classList.remove('iac-mixer-open');
    document.querySelector('[data-iac-mixer]')?.classList.remove('active');
    window.iacMixerUnmount?.();
    document.getElementById('iac-mixer-content')?.remove();
    document.getElementById('iac-mixer-breadcrumb')?.remove();
  }
  function loadMixer() {
    if (loadPromise) return loadPromise;
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = '/iac-mixer/mixer.css';
    document.head.append(css);
    loadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/iac-mixer/mixer.js';
      script.onload = resolve;
      script.onerror = () => { loadPromise = null; reject(new Error('Could not load the mixer')); };
      document.head.append(script);
    });
    return loadPromise;
  }
  async function openMixer() {
    const main = document.querySelector('main.main-content');
    if (!main || opened) return;
    opened = true;
    document.body.classList.add('iac-mixer-open');
    document.querySelector('[data-iac-mixer]')?.classList.add('active');
    const breadcrumb = document.querySelector('.topbar-left .breadcrumb');
    if (breadcrumb) {
      const replacement = document.createElement('span');
      replacement.id = 'iac-mixer-breadcrumb'; replacement.className = 'breadcrumb';
      replacement.innerHTML = 'IAC <span>/</span> Audio Mixer'; breadcrumb.after(replacement);
    }
    const content = document.createElement('main');
    content.id = 'iac-mixer-content';
    content.innerHTML = '<p>Connecting to the mixer…</p>';
    main.after(content);
    try {
      await loadMixer();
      if (opened && content.isConnected) window.iacMixerMount(content, true);
    } catch {
      content.textContent = 'Could not load the mixer. Please try again.';
    }
    const sidebar = document.getElementById('app-sidebar');
    if (sidebar && innerWidth <= 1000) document.querySelector('.sidebar-toggle')?.click();
    window.scrollTo(0, 0);
  }
  function addLink(nav) {
    if (!authorized || nav.querySelector('[data-iac-mixer]')) return;
    const link = document.createElement('a');
    link.href = '/iac-mixer/'; link.className = 'nav-link'; link.title = 'Audio Mixer';
    link.setAttribute('aria-label', 'Audio Mixer'); link.setAttribute('data-iac-mixer', '');
    link.style.textDecoration = 'none';
    link.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4v16M10 4v16M16 4v16M22 4v16M2 9h4M8 15h4M14 8h4M20 13h4"/></svg><span>Audio Mixer</span>';
    link.addEventListener('click', (event) => { event.preventDefault(); void openMixer(); });
    nav.append(link);
  }
  document.addEventListener('click', (event) => {
    const element = event.target instanceof Element ? event.target : null;
    if (opened && element?.closest('nav.primary-nav') && !element.closest('[data-iac-mixer]')) closeMixer();
  }, true);
  function update() {
    const nav = document.querySelector('nav.primary-nav[aria-label="Main navigation"]');
    if (!nav) { closeMixer(); activeNav = null; authorized = false; return; }
    if (nav !== activeNav) { activeNav = nav; authorized = false; retryAt = 0; }
    if (authorized) { addLink(nav); return; }
    if (checking || Date.now() < retryAt) return;
    checking = true;
    fetch('/api/mixer', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}', cache: 'no-store' })
      .then((response) => { authorized = response.ok && nav.isConnected && activeNav === nav; retryAt = Date.now() + 30000; })
      .catch(() => { retryAt = Date.now() + 30000; })
      .finally(() => { checking = false; if (authorized) addLink(nav); });
  }
  const style = document.createElement('style');
  style.textContent = 'body.iac-mixer-open main.main-content,body.iac-mixer-open .topbar-left .breadcrumb:not(#iac-mixer-breadcrumb){display:none}#iac-mixer-content{min-width:0;padding:24px}#iac-mixer-content .recovery-mixer-page>header h1{margin:0 0 20px;font-size:24px}@media(max-width:680px){#iac-mixer-content{padding:12px}}';
  document.head.append(style);
  new MutationObserver(update).observe(document.documentElement, { childList: true, subtree: true });
  window.setInterval(update, 10000); update();
})();

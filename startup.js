(() => {
  const root = document.getElementById('auth-root');

  function isStartupReady() {
    if (!root) return false;
    if (root.querySelector('#auth-form, #workspace-identity-gate')) return true;
    if (root.querySelector('.customer-page h1')) return true;
    const app = document.getElementById('app-content');
    return !!app?.firstElementChild && !document.body.classList.contains('auth-pending');
  }

  function showStartupError() {
    if (!root || isStartupReady() || root.querySelector('.startup-error')) return;
    document.body.classList.add('auth-pending');
    root.innerHTML = '<main class="auth-screen"><section class="auth-card startup-error"><a class="brand auth-brand" href="/workspace" aria-label="Sunwise home"><span class="brand-mark">☼</span><span>sunwise<span class="brand-dot">.</span></span></a><div class="eyebrow">INSTALLER WORKSPACE</div><h1>Workspace did not open</h1><p>Sunwise could not finish loading. Reload the workspace to try again.</p><a class="button-primary" href="/workspace">Reload workspace</a></section></main>';
  }

  window.addEventListener('error', showStartupError, true);
  window.addEventListener('unhandledrejection', showStartupError);
  window.setTimeout(showStartupError, 10000);
})();

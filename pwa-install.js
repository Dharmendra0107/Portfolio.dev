/* ==========================================================================
   DK Portfolio — Progressive Web App Install & Update Controller
   Handles SW registration, safe updates, Chromium beforeinstallprompt, and iOS A2HS UX
   ========================================================================== */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var DISMISS_KEY = 'dk_pwa_dismissed_at';
  var INSTALLED_KEY = 'dk_pwa_installed';
  var DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

  var deferredPrompt = null;
  var waitingWorker = null;
  var refreshing = false;

  function isStandalone() {
    return (
      (window.matchMedia && (
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches
      )) ||
      window.navigator.standalone === true
    );
  }

  function isIosSafari() {
    var ua = window.navigator.userAgent || '';
    var isIos = /iPad|iPhone|iPod/.test(ua) ||
      (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1);
    var isWebkit = /WebKit/i.test(ua);
    var isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua);
    return isIos && isWebkit && !isOtherBrowser;
  }

  function wasDismissedRecently() {
    try {
      var ts = parseInt(localStorage.getItem(DISMISS_KEY) || '0', 10);
      return ts > 0 && (Date.now() - ts) < DISMISS_TTL_MS;
    } catch (e) {
      return false;
    }
  }

  function markDismissed() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) {}
  }

  function injectStyles() {
    if (document.getElementById('dkPwaStyles')) return;
    var style = document.createElement('style');
    style.id = 'dkPwaStyles';
    style.textContent = [
      '.dk-pwa-banner{position:fixed;left:24px;bottom:calc(94px + env(safe-area-inset-bottom));z-index:9996;',
      'display:none;align-items:center;gap:12px;max-width:min(360px,calc(100vw - 32px));',
      'padding:10px 12px 10px 10px;border-radius:16px;background:rgba(12,12,16,.95);',
      'border:1.5px solid rgba(255,194,0,.35);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);',
      'color:#fff;font-family:var(--font,"Maven Pro",sans-serif);animation:dkPwaIn .28s ease}',
      '.dk-pwa-banner.show{display:flex}',
      '@keyframes dkPwaIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}',
      '.dk-pwa-icon{width:42px;height:42px;border-radius:11px;border:1.5px solid rgba(255,194,0,.45);flex-shrink:0;object-fit:cover;background:#000}',
      '.dk-pwa-copy{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
      '.dk-pwa-copy strong{font-size:.82rem;font-weight:800;line-height:1.2;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dk-pwa-copy span{font-size:.7rem;color:rgba(255,255,255,.64);line-height:1.25}',
      '.dk-pwa-actions{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}',
      '.dk-pwa-btn{border:1.5px solid #ffc200;background:#ffc200;color:#181818;font-family:inherit;font-size:.74rem;font-weight:800;',
      'padding:6px 12px;border-radius:999px;cursor:pointer;white-space:nowrap;transition:background .2s,color .2s}',
      '.dk-pwa-btn:hover{background:transparent;color:#ffc200}',
      '.dk-pwa-close{width:28px;height:28px;border-radius:50%;border:1px solid rgba(255,255,255,.18);background:transparent;',
      'color:rgba(255,255,255,.68);display:inline-flex;align-items:center;justify-content:center;font-size:.82rem;cursor:pointer;flex-shrink:0}',
      '.dk-pwa-close:hover{border-color:#ffc200;color:#ffc200}',
      '.dk-pwa-ios-overlay{position:fixed;inset:0;z-index:10050;display:none;align-items:flex-end;justify-content:center;',
      'padding:16px 12px calc(18px + env(safe-area-inset-bottom));background:rgba(0,0,0,.78);backdrop-filter:blur(8px)}',
      '.dk-pwa-ios-overlay.open{display:flex}',
      '.dk-pwa-ios-sheet{width:100%;max-width:410px;background:#0c0c10;border:1.5px solid rgba(255,194,0,.35);border-radius:20px;padding:18px 18px 16px;color:#fff;font-family:var(--font,"Maven Pro",sans-serif)}',
      '.dk-pwa-ios-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}',
      '.dk-pwa-ios-head h3{font-size:1rem;font-weight:800;margin:0;color:#fff}',
      '.dk-pwa-ios-head h3 span{color:#ffc200}',
      '.dk-pwa-ios-steps{list-style:none;padding:0;margin:10px 0 0;display:flex;flex-direction:column;gap:9px;font-size:.82rem;color:rgba(255,255,255,.84)}',
      '.dk-pwa-ios-steps li{display:flex;align-items:flex-start;gap:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:9px 11px}',
      '.dk-pwa-step-num{width:22px;height:22px;border-radius:50%;background:#ffc200;color:#181818;font-size:.72rem;font-weight:800;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}',
      '.dk-pwa-update{position:fixed;right:18px;top:calc(16px + env(safe-area-inset-top));z-index:9996;',
      'display:none;align-items:center;gap:10px;padding:8px 10px 8px 14px;border-radius:999px;background:#0c0c10;',
      'border:1.5px solid #ffc200;color:#fff;font-family:var(--font,"Maven Pro",sans-serif);font-size:.76rem;font-weight:700}',
      '.dk-pwa-update.show{display:inline-flex}',
      '@media(max-width:991px){',
      '.dk-pwa-banner{left:12px;right:12px;max-width:none;bottom:calc(140px + env(safe-area-inset-bottom))}',
      '}'
    ].join('');
    document.head.appendChild(style);
  }

  function ensureBanner() {
    var existing = document.getElementById('dkPwaBanner');
    if (existing) return existing;
    injectStyles();
    var el = document.createElement('aside');
    el.id = 'dkPwaBanner';
    el.className = 'dk-pwa-banner';
    el.setAttribute('aria-label', 'Install DK Portfolio application');
    el.innerHTML =
      '<img class="dk-pwa-icon" src="images/icons/icon-192.png" alt="DK App Icon" width="42" height="42" />' +
      '<div class="dk-pwa-copy">' +
        '<strong>Install DK Portfolio</strong>' +
        '<span id="dkPwaSubtitle">Add to Home Screen for instant access</span>' +
      '</div>' +
      '<div class="dk-pwa-actions">' +
        '<button type="button" class="dk-pwa-btn" id="dkPwaInstallBtn">Install</button>' +
        '<button type="button" class="dk-pwa-close" id="dkPwaDismissBtn" aria-label="Dismiss install prompt">&times;</button>' +
      '</div>';
    document.body.appendChild(el);

    document.getElementById('dkPwaDismissBtn').addEventListener('click', function () {
      markDismissed();
      el.classList.remove('show');
    });

    document.getElementById('dkPwaInstallBtn').addEventListener('click', function () {
      if (deferredPrompt) {
        var promptEvent = deferredPrompt;
        deferredPrompt = null;
        promptEvent.prompt();
        if (promptEvent.userChoice && typeof promptEvent.userChoice.then === 'function') {
          promptEvent.userChoice.then(function (choice) {
            if (choice && choice.outcome === 'accepted') {
              try { localStorage.setItem(INSTALLED_KEY, '1'); } catch (e) {}
            } else {
              markDismissed();
            }
            el.classList.remove('show');
          }).catch(function () {
            el.classList.remove('show');
          });
        } else {
          el.classList.remove('show');
        }
      } else if (isIosSafari()) {
        openIosGuide();
      }
    });

    return el;
  }

  function openIosGuide() {
    var overlay = document.getElementById('dkPwaIosGuide');
    if (!overlay) {
      injectStyles();
      overlay = document.createElement('div');
      overlay.id = 'dkPwaIosGuide';
      overlay.className = 'dk-pwa-ios-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'dkIosGuideTitle');
      overlay.innerHTML =
        '<div class="dk-pwa-ios-sheet">' +
          '<div class="dk-pwa-ios-head">' +
            '<h3 id="dkIosGuideTitle">Install on <span>iPhone / iPad</span></h3>' +
            '<button type="button" class="dk-pwa-close" id="dkIosCloseBtn" aria-label="Close install instructions">&times;</button>' +
          '</div>' +
          '<p style="font-size:.8rem;color:rgba(255,255,255,.68);margin:0">Open this app directly from your Home Screen without browser toolbars:</p>' +
          '<ol class="dk-pwa-ios-steps">' +
            '<li><span class="dk-pwa-step-num">1</span><span>Tap Safari\'s <strong>Share</strong> button (square with upward arrow) in the toolbar.</span></li>' +
            '<li><span class="dk-pwa-step-num">2</span><span>Scroll down the menu and tap <strong>Add to Home Screen</strong>.</span></li>' +
            '<li><span class="dk-pwa-step-num">3</span><span>Confirm the name <strong>DK Portfolio</strong> and tap <strong>Add</strong>.</span></li>' +
          '</ol>' +
        '</div>';
      document.body.appendChild(overlay);

      document.getElementById('dkIosCloseBtn').addEventListener('click', function () {
        overlay.classList.remove('open');
      });
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) overlay.classList.remove('open');
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && overlay.classList.contains('open')) {
          overlay.classList.remove('open');
        }
      });
    }
    overlay.classList.add('open');
  }

  function showInstallBanner(subtitleText) {
    if (isStandalone() || wasDismissedRecently()) return;
    var banner = ensureBanner();
    var sub = document.getElementById('dkPwaSubtitle');
    if (sub && subtitleText) sub.textContent = subtitleText;
    banner.classList.add('show');
  }

  function showUpdateToast(worker) {
    waitingWorker = worker;
    injectStyles();
    var toast = document.getElementById('dkPwaUpdate');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'dkPwaUpdate';
      toast.className = 'dk-pwa-update';
      toast.setAttribute('role', 'status');
      toast.innerHTML =
        '<span>Update ready</span>' +
        '<button type="button" class="dk-pwa-btn" id="dkPwaRefreshBtn">Refresh</button>' +
        '<button type="button" class="dk-pwa-close" id="dkPwaUpdateClose" aria-label="Dismiss update notification">&times;</button>';
      document.body.appendChild(toast);

      document.getElementById('dkPwaRefreshBtn').addEventListener('click', function () {
        if (waitingWorker) {
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        }
      });
      document.getElementById('dkPwaUpdateClose').addEventListener('click', function () {
        toast.classList.remove('show');
      });
    }
    toast.classList.add('show');
  }

  // Chromium / Android Chrome / Edge / Desktop Chromium native install prompt capture
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    try { localStorage.removeItem(INSTALLED_KEY); } catch (err) {}
    showInstallBanner('Install app for quick standalone launch');
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    try { localStorage.setItem(INSTALLED_KEY, '1'); } catch (e) {}
    var banner = document.getElementById('dkPwaBanner');
    if (banner) banner.classList.remove('show');
  });

  // iOS Safari guided Add-to-Home-Screen prompt (only when Safari on iOS and not standalone)
  window.addEventListener('DOMContentLoaded', function () {
    if (!isStandalone() && isIosSafari() && !wasDismissedRecently()) {
      showInstallBanner('Tap Install for Safari Home Screen steps');
    }
  });

  // Production Service Worker registration & safe update lifecycle
  if ('serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).then(function (reg) {
        if (reg.waiting && navigator.serviceWorker.controller) {
          showUpdateToast(reg.waiting);
        }
        reg.addEventListener('updatefound', function () {
          var nextWorker = reg.installing;
          if (!nextWorker) return;
          nextWorker.addEventListener('statechange', function () {
            if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateToast(nextWorker);
            }
          });
        });
      }).catch(function () {
        // Silent failure if SW registration is blocked by browser privacy policy
      });

      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });
    });
  }
})();

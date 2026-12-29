/**
 * DarsVoice 2.2 — Zero-Dependency CSP-Safe Motion & Interaction Engine.
 *
 * Includes:
 *   1. Gold-to-emerald scroll progress bar (`.dv-scroll-progress`)
 *   2. Unmistakable staggered IntersectionObserver scroll reveals
 *      (`translateY(48px) scale(0.96) -> 0 / 1`, 0.78s ease-out)
 *   3. Clamped ±18px scroll-linked parallax on `[data-parallax]` layers
 *   4. Accessible Copy Button controller (Async Clipboard + legacy execCommand
 *      fallback + live `role="status"` bubble + VoiceOver repeat-announcement fix)
 *   5. Outside-click light-dismiss fallback for `<dialog closedby="any">`
 *
 * Strictly honors `prefers-reduced-motion: reduce` (elements remain visible).
 */
(function () {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 1. Scroll Progress Bar
  function initScrollProgress() {
    if (reduced) return;
    let bar = document.querySelector('.dv-scroll-progress');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'dv-scroll-progress';
      bar.setAttribute('aria-hidden', 'true');
      document.body.prepend(bar);
    }
    let ticking = false;
    const update = () => {
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      const ratio = Math.max(0, Math.min(1, window.scrollY / max));
      bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }, { passive: true });
    update();
  }

  // 2. Staggered Scroll Reveals (visible by default under reduced motion)
  function initScrollReveals() {
    const items = Array.from(document.querySelectorAll('.reveal-on-scroll'));
    if (items.length === 0) return;

    if (reduced || !('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('dv-reveal-in'));
      return;
    }

    // Apply stagger delays per sibling group
    const groupCounts = new WeakMap();
    items.forEach((el) => {
      const parent = el.parentElement;
      if (parent) {
        const idx = groupCounts.get(parent) || 0;
        el.style.setProperty('--dv-stagger-delay', `${Math.min(idx, 5) * 90}ms`);
        groupCounts.set(parent, idx + 1);
      }
    });

    const vh = window.innerHeight || 900;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < vh * 0.98) {
            entry.target.classList.remove('dv-reveal-pending');
            entry.target.classList.add('dv-reveal-in');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -4% 0px' }
    );

    items.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.92) {
        el.classList.add('dv-reveal-in');
      } else {
        el.classList.add('dv-reveal-pending');
        io.observe(el);
      }
    });
  }

  // 3. Clamped ±18px Scroll Parallax
  function initParallax() {
    if (reduced) return;
    const nodes = Array.from(document.querySelectorAll('[data-parallax]'));
    if (nodes.length === 0) return;

    let ticking = false;
    const update = () => {
      const vh = window.innerHeight || 900;
      for (const el of nodes) {
        const speed = Number(el.dataset.parallax) || 1;
        const rect = el.getBoundingClientRect();
        const progress = ((rect.top + rect.height / 2) - vh / 2) / (vh / 2);
        const shift = Math.max(-18, Math.min(18, -progress * 18 * speed));
        el.style.transform = `translate3d(0, ${shift.toFixed(2)}px, 0)`;
      }
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }, { passive: true });
    update();
  }

  // 4. Accessible Copy Button Controller (bKash recipient number, etc.)
  const copyTimers = new WeakMap();
  let lastAnnouncedMessage = '';

  function legacyCopy(text) {
    const prevFocus = document.activeElement;
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0;pointer-events:none';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } finally {
      field.remove();
      prevFocus?.focus?.({ preventScroll: true });
    }
  }

  function reportCopy(btn, ok) {
    const bubbleId = btn.getAttribute('data-copy-status');
    const bubble = bubbleId ? document.getElementById(bubbleId) : btn.nextElementSibling;
    const labelEl = btn.querySelector('[data-copy-label]');
    const origLabel = btn.getAttribute('data-copy-orig-label') || labelEl?.textContent || '';
    if (!btn.hasAttribute('data-copy-orig-label') && labelEl) {
      btn.setAttribute('data-copy-orig-label', origLabel);
    }

    clearTimeout(copyTimers.get(btn));
    btn.removeAttribute('data-copied');
    btn.removeAttribute('data-failed');

    let message = ok ? 'Copied 01643844182' : 'Copy failed — select manually';
    if (message === lastAnnouncedMessage) message += '\u00A0';
    lastAnnouncedMessage = message;

    if (bubble) bubble.textContent = '';
    void btn.offsetWidth;
    btn.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    if (labelEl) labelEl.textContent = ok ? 'Copied!' : 'Failed';
    requestAnimationFrame(() => {
      if (bubble) bubble.textContent = message;
    });

    copyTimers.set(btn, setTimeout(() => {
      btn.removeAttribute('data-copied');
      btn.removeAttribute('data-failed');
      if (labelEl && origLabel) labelEl.textContent = origLabel;
      if (bubble) bubble.textContent = '';
    }, 2400));
  }

  async function handleCopyClick(btn) {
    const targetId = btn.getAttribute('data-copy-target');
    const directVal = btn.getAttribute('data-copy-value');
    const targetEl = targetId ? document.getElementById(targetId) : null;
    const raw = directVal || (targetEl ? (targetEl.value ?? targetEl.innerText) : '');
    const text = String(raw || '').replace(/\s+/g, '').trim();
    if (!text) return;

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        reportCopy(btn, true);
        return;
      }
      throw new Error('Clipboard API unavailable');
    } catch {
      const ok = legacyCopy(text);
      reportCopy(btn, ok);
    }
  }

  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest?.('[data-copy-btn]');
    if (!btn) return;
    ev.preventDefault();
    handleCopyClick(btn);
  });

  // 5. Fallback light-dismiss for <dialog closedby="any"> where unsupported
  function initDialogLightDismiss() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, dlg) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dlg.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dlg); });
      dlg.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dlg)) dlg.close(); });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initScrollProgress();
      initScrollReveals();
      initParallax();
      initDialogLightDismiss();
    });
  } else {
    initScrollProgress();
    initScrollReveals();
    initParallax();
    initDialogLightDismiss();
  }
})();

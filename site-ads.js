/* Website display ads.
   Paste the numeric "data-ad-slot" id of each Display ad unit below (AdSense >
   Ads > By ad unit > Display ads > Create, copy the data-ad-slot number).
   Units are only requested when they scroll near the viewport, so a long guide
   does not load every banner at once. While a slot is '' the page relies on
   Auto ads only and no broken unit is requested. */
window.SITE_AD_SLOTS = {
  top:    '2048798319',   // top of the page, above the launcher art (the art keeps it well away from PLAY)
  side:   '',             // the 180 px sidebar is too narrow for this unit
  wide:   '2048798319',   // content feed, after the gameplay showcase
  infeed: '2048798319',   // content feed, after the guide cards
  grid:   '2048798319',   // ad card inside the Discover grid (hidden until filled)
  rail:   '2048798319',   // wide desktop: sticky rail beside the launcher (hidden below 1380 px)
  page:   '2048798319',   // guide and article pages, and between long article sections
  wait:   '',             // no ad gate: Play launches directly
  hud:    ''              // no ad inside the game HUD
};
/* In-feed (fluid) units need their layout key. Slots listed here are rendered
   with data-ad-format="fluid" and data-ad-layout-key instead of the display format. */
window.SITE_AD_LAYOUTS = {
  '2048798319': '-5x+c5+s-27+gr'
};
(function () {
  var CLIENT = 'ca-pub-5025566183652379';
  var FORMAT = { top: 'auto', side: 'rectangle', wide: 'auto', infeed: 'horizontal', page: 'auto', wait: 'rectangle', hud: 'horizontal' };

  function fill(el, slot) {
    if (window.__mwNoAds) return;   // automated browser or the owner's own device
    if (!slot || el.getAttribute('data-ad-done')) return;
    el.setAttribute('data-ad-done', '1');
    var key = el.getAttribute('data-ad') || '';
    var ins = document.createElement('ins');
    ins.className = 'adsbygoogle';
    ins.style.display = 'block';
    ins.setAttribute('data-ad-client', CLIENT);
    ins.setAttribute('data-ad-slot', slot);
    if (window.__mwAdTest) ins.setAttribute('data-adtest', 'on');
    var layout = (window.SITE_AD_LAYOUTS || {})[slot];
    if (layout) {
      ins.setAttribute('data-ad-format', 'fluid');
      ins.setAttribute('data-ad-layout-key', layout);
    } else {
      ins.setAttribute('data-ad-format', FORMAT[key] || 'auto');
      ins.setAttribute('data-full-width-responsive', 'true');
    }
    el.innerHTML = '';
    el.appendChild(ins);
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {}
  }

  function whenVisible(el, cb) {
    if (!('IntersectionObserver' in window)) { cb(); return; }
    if (el.getClientRects().length === 0) {
      /* Hidden until a dialog opens: fill it when it is shown. */
      var mo = new MutationObserver(function () {
        if (el.getClientRects().length) { mo.disconnect(); cb(); }
      });
      mo.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) { io.disconnect(); cb(); return; }
      }
    }, { rootMargin: '1000px 0px' });
    io.observe(el);
  }

  /* Long articles get an in-content unit before every third section heading (at most
     MAX_INLINE per page), never in the launcher, feed cards, code, tables or navigation,
     and never right next to another ad. */
  var MAX_INLINE = 4;
  var SKIP = '.feed, .hero, .bar, .gate, nav, header, footer, aside, pre, table, [data-ad]';
  function nearAd(node) {
    for (var n = node.previousElementSibling, i = 0; n && i < 2; n = n.previousElementSibling, i++) {
      if (n.hasAttribute('data-ad') || n.querySelector('[data-ad]')) return true;
    }
    return false;
  }
  function inlineAds() {
    var slot = window.SITE_AD_SLOTS.page;
    if (!slot) return;
    var root = document.querySelector('.info') || document.querySelector('main') || document.body;
    var heads = Array.prototype.filter.call(root.querySelectorAll('h2'), function (h) {
      return !(h.parentElement && h.parentElement.closest(SKIP));
    });
    var added = 0;
    for (var i = 2; i < heads.length && added < MAX_INLINE; i += 3) {
      var h = heads[i];
      var at = h.closest('section') || h;
      if (!at.parentNode || nearAd(at)) continue;
      var d = document.createElement('div');
      d.setAttribute('data-ad', 'page');
      d.setAttribute('aria-label', 'Advertisement');
      d.style.cssText = 'margin:22px auto;min-height:90px;max-width:800px';
      at.parentNode.insertBefore(d, at);
      added++;
    }
  }

  function run() {
    /* An unfilled unit collapses instead of leaving a blank box. */
    try {
      var st = document.createElement('style');
      st.textContent = 'ins.adsbygoogle[data-ad-status="unfilled"]{display:none!important}';
      document.head.appendChild(st);
    } catch (e) {}
    inlineAds();
    document.querySelectorAll('[data-ad]').forEach(function (el) {
      var key = el.getAttribute('data-ad');
      var slot = window.SITE_AD_SLOTS[key];
      if (!slot) return;
      /* Spots in or near the first screen load straight away (the top one is
         display:none while empty, so waiting for it to be visible would never fire).
         The rest load a screen ahead of the reader, so they are ready when seen. */
      if (key === 'top' || key === 'side' || key === 'wide') { fill(el, slot); return; }
      whenVisible(el, function () { fill(el, slot); });
    });
    if (window.SITE_AD_SLOTS.page && !document.querySelector('[data-ad]')) {
      var main = document.querySelector('main');
      if (main) {
        var d = document.createElement('div');
        d.setAttribute('data-ad', 'page');
        d.style.margin = '20px 0';
        var s = main.querySelector('section');
        main.insertBefore(d, s && s.nextSibling);
        whenVisible(d, function () { fill(d, window.SITE_AD_SLOTS.page); });
      }
    }
  }

  /* Used by the launcher gate, which is hidden when the page first loads. */
  window.mwFillAd = function (el, key) {
    if (!el) return;
    fill(el, window.SITE_AD_SLOTS[key]);
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();

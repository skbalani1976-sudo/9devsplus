(() => {
  const STYLE_ID = "shieldguard-cosmetic-style";
  const CUSTOM_STYLE_ID = "shieldguard-custom-style";
  const HOSTNAME = window.location.hostname.replace(/^www\./, "").toLowerCase();

  const AD_SELECTORS = [
    "ins.adsbygoogle",
    "[id^='google_ads_']",
    "[id^='div-gpt-ad']",
    "[id^='yandex_rtb_']",
    "[data-ads]",
    "img[src*='ads_banner']",
    "object[type='application/x-shockwave-flash'][data*='ads_banner']",
    "embed[type='application/x-shockwave-flash'][src*='ads_banner']",
    "iframe[src*='doubleclick.net']",
    "iframe[src*='googlesyndication.com']",
    "iframe[src*='amazon-adsystem.com']",
    "iframe[src*='taboola.com']",
    "iframe[src*='outbrain.com']",
    ".adsbygoogle",
    ".ad-banner",
    ".ad-container",
    ".ad-wrapper",
    ".ad-slot",
    ".ad-unit",
    ".advertisement",
    ".sponsored-ad",
    ".sponsored-content",
    ".taboola-widget",
    ".outbrain-widget",
    "#taboola-below-article-thumbnails",
    "#outbrain_widget_0",
    "ytd-ad-slot-renderer",
    "ytd-banner-promo-renderer",
    "ytd-promoted-sparkles-web-renderer",
    "ytd-display-ad-renderer",
    ".ytp-ad-overlay-container",
    ".ytp-ad-text-overlay",
    "#player-ads",
    "#masthead-ad"
  ];

  const COSMETIC_CSS = `
    ${AD_SELECTORS.join(",\n    ")} {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
      height: 0 !important;
      min-height: 0 !important;
      max-height: 0 !important;
    }
  `;

  let isActive = false;
  let observer = null;
  let scanScheduled = false;
  const countedElements = new WeakSet();

  function injectStyle(id, cssText) {
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement("style");
      style.id = id;
      (document.head || document.documentElement).appendChild(style);
    }
    if (style.textContent !== cssText) {
      style.textContent = cssText;
    }
  }

  function removeStyle(id) {
    const style = document.getElementById(id);
    if (style) style.remove();
  }

  function applyCustomSelectors(customSelectorsMap) {
    const selectors = customSelectorsMap?.[HOSTNAME] || [];
    if (selectors.length === 0) {
      removeStyle(CUSTOM_STYLE_ID);
      return;
    }
    const css = `${selectors.join(",\n")} { display: none !important; }`;
    injectStyle(CUSTOM_STYLE_ID, css);
  }

  function handleYouTubeAds() {
    if (!HOSTNAME.endsWith("youtube.com")) return;

    const skipBtn = document.querySelector(
      ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern"
    );
    if (skipBtn) {
      skipBtn.click();
    }

    const adShowing = document.querySelector(".ad-showing");
    const video = document.querySelector("video.html5-main-video");
    if (adShowing && video && Number.isFinite(video.duration) && video.duration > 0) {
      video.muted = true;
      video.currentTime = video.duration;
    }
  }

  function scanAndCountAds() {
    if (!isActive) return;
    let newlyBlocked = 0;

    try {
      const matches = document.querySelectorAll(AD_SELECTORS.join(","));
      for (const el of matches) {
        if (!countedElements.has(el)) {
          countedElements.add(el);
          newlyBlocked++;
        }
      }
      handleYouTubeAds();
    } catch {
      // Ignore invalid selector or detached DOM errors
    }

    if (newlyBlocked > 0) {
      try {
        chrome.runtime.sendMessage({
          type: "COSMETIC_BLOCKED",
          count: newlyBlocked
        });
      } catch {
        // Extension context invalidated during reload
      }
    }
  }

  function scheduleScan() {
    if (scanScheduled || !isActive) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      scanAndCountAds();
    });
  }

  function startBlocking(customSelectorsMap) {
    if (!isActive) {
      isActive = true;
      injectStyle(STYLE_ID, COSMETIC_CSS);
      scanAndCountAds();

      if (!observer) {
        observer = new MutationObserver(scheduleScan);
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true
        });
      }
    }
    applyCustomSelectors(customSelectorsMap);
  }

  function stopBlocking() {
    isActive = false;
    removeStyle(STYLE_ID);
    removeStyle(CUSTOM_STYLE_ID);
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function evaluateState(state) {
    const enabled = state.enabled !== false;
    const cosmeticEnabled = state.categories?.cosmetic !== false;
    const whitelist = Array.isArray(state.whitelist) ? state.whitelist : [];
    const isWhitelisted = whitelist.some(
      (domain) => HOSTNAME === domain || HOSTNAME.endsWith(`.${domain}`)
    );

    if (enabled && cosmeticEnabled && !isWhitelisted) {
      startBlocking(state.customSelectors);
    } else {
      stopBlocking();
    }
  }

  chrome.storage.local.get(
    ["enabled", "whitelist", "categories", "customSelectors"],
    evaluateState
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (
      changes.enabled ||
      changes.whitelist ||
      changes.categories ||
      changes.customSelectors
    ) {
      chrome.storage.local.get(
        ["enabled", "whitelist", "categories", "customSelectors"],
        evaluateState
      );
    }
  });

  // Interactive Element Zapper
  let pickerActive = false;
  let overlay = null;
  let hud = null;
  let hoveredEl = null;

  function buildSelector(el) {
    if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const parts = [];
    let curr = el;
    while (curr && curr.nodeType === 1 && curr !== document.body && curr !== document.documentElement) {
      let part = curr.tagName.toLowerCase();
      if (curr.classList.length > 0) {
        const validClasses = Array.from(curr.classList)
          .filter((c) => c && !c.startsWith("shieldguard-"))
          .slice(0, 2)
          .map((c) => `.${CSS.escape(c)}`);
        if (validClasses.length > 0) {
          part += validClasses.join("");
        }
      }
      const parent = curr.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (child) => child.tagName === curr.tagName
        );
        if (siblings.length > 1) {
          const index = siblings.indexOf(curr) + 1;
          part += `:nth-of-type(${index})`;
        }
      }
      parts.unshift(part);
      const candidate = parts.join(" > ");
      try {
        if (document.querySelectorAll(candidate).length === 1) {
          return candidate;
        }
      } catch {
        // continue building
      }
      curr = curr.parentElement;
    }
    return parts.join(" > ");
  }

  function stopPicker() {
    pickerActive = false;
    hoveredEl = null;
    if (overlay) {
      overlay.remove();
      overlay = null;
    }
    if (hud) {
      hud.remove();
      hud = null;
    }
    document.removeEventListener("mousemove", onPickerMove, true);
    document.removeEventListener("click", onPickerClick, true);
    document.removeEventListener("keydown", onPickerKey, true);
  }

  function onPickerMove(e) {
    if (!pickerActive) return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target || target === overlay || target === hud || hud?.contains(target)) return;
    hoveredEl = target;
    const rect = target.getBoundingClientRect();
    Object.assign(overlay.style, {
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      display: "block"
    });
  }

  function onPickerClick(e) {
    if (!pickerActive) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (hoveredEl && hoveredEl !== document.body && hoveredEl !== document.documentElement) {
      const selector = buildSelector(hoveredEl);
      if (selector) {
        chrome.runtime.sendMessage({
          type: "ADD_CUSTOM_SELECTOR",
          domain: HOSTNAME,
          selector
        });
      }
    }
    stopPicker();
  }

  function onPickerKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      stopPicker();
    }
  }

  function startPicker() {
    if (pickerActive || window !== window.top) return;
    pickerActive = true;

    overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "fixed",
      zIndex: "2147483646",
      pointerEvents: "none",
      border: "2px solid #10b981",
      backgroundColor: "rgba(16, 185, 129, 0.22)",
      borderRadius: "4px",
      display: "none",
      transition: "all 0.05s ease"
    });

    hud = document.createElement("div");
    hud.textContent = "ShieldGuard Zapper: Click any ad or popup to hide it â€¢ ESC to cancel";
    Object.assign(hud.style, {
      position: "fixed",
      top: "14px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      background: "#0f172a",
      color: "#10b981",
      border: "1px solid #10b981",
      padding: "10px 18px",
      borderRadius: "999px",
      fontFamily: "system-ui, sans-serif",
      fontSize: "13px",
      fontWeight: "600",
      boxShadow: "0 10px 25px rgba(0,0,0,0.45)"
    });

    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(hud);

    document.addEventListener("mousemove", onPickerMove, true);
    document.addEventListener("click", onPickerClick, true);
    document.addEventListener("keydown", onPickerKey, true);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "START_PICKER") {
      startPicker();
      sendResponse({ ok: true });
    }
  });
})();



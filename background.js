const DEFAULT_STATE = {
  enabled: true,
  categories: {
    ads: true,
    trackers: true,
    annoyances: true,
    cosmetic: true
  },
  whitelist: [],
  customBlocks: [],
  customSelectors: {},
  totalBlocked: 0,
  bytesSaved: 0,
  isPro: false
};

const WHITELIST_RULE_OFFSET = 5000;
const CUSTOM_RULE_OFFSET = 6000;

const tabCosmeticCounts = new Map();

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_STATE));
  const initial = {
    ...DEFAULT_STATE,
    ...stored,
    categories: { ...DEFAULT_STATE.categories, ...(stored.categories || {}) }
  };
  await chrome.storage.local.set(initial);
  await syncBlockingRules(initial);
  await configureBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  await syncBlockingRules(state);
  await configureBadge();
});

async function getState() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_STATE));
  return {
    ...DEFAULT_STATE,
    ...stored,
    categories: { ...DEFAULT_STATE.categories, ...(stored.categories || {}) }
  };
}

async function configureBadge() {
  try {
    await chrome.declarativeNetRequest.setExtensionActionOptions({
      displayActionCountAsBadgeText: true
    });
  } catch (err) {
    console.warn("Badge option setup failed:", err);
  }
}

if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async () => {
    const { totalBlocked = 0, bytesSaved = 0 } = await chrome.storage.local.get([
      "totalBlocked",
      "bytesSaved"
    ]);
    await chrome.storage.local.set({
      totalBlocked: totalBlocked + 1,
      bytesSaved: bytesSaved + 46000
    });
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  tabCosmeticCounts.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    tabCosmeticCounts.set(tabId, 0);
  }
});

async function syncBlockingRules(state) {
  const { enabled, categories, whitelist, customBlocks } = state;

  const enableRulesetIds = [];
  const disableRulesetIds = [];

  const rulesetMap = [
    ["ruleset_ads", categories.ads],
    ["ruleset_trackers", categories.trackers],
    ["ruleset_annoyances", categories.annoyances]
  ];

  for (const [id, active] of rulesetMap) {
    if (enabled && active) {
      enableRulesetIds.push(id);
    } else {
      disableRulesetIds.push(id);
    }
  }

  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds,
    disableRulesetIds
  });

  const existingDynamic = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existingDynamic.map((r) => r.id);
  const addRules = [];

  if (enabled) {
    whitelist.forEach((domain, idx) => {
      if (!domain) return;
      addRules.push({
        id: WHITELIST_RULE_OFFSET + idx,
        priority: 10,
        action: { type: "allowAllRequests" },
        condition: {
          requestDomains: [domain],
          resourceTypes: ["main_frame", "sub_frame"]
        }
      });
    });

    customBlocks.forEach((domain, idx) => {
      if (!domain) return;
      addRules.push({
        id: CUSTOM_RULE_OFFSET + idx,
        priority: 2,
        action: { type: "block" },
        condition: {
          urlFilter: `||${domain}^`,
          resourceTypes: [
            "script",
            "image",
            "xmlhttprequest",
            "sub_frame",
            "media",
            "other"
          ]
        }
      });
    });
  }

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules
  });
}

function normalizeDomain(input) {
  if (!input) return "";
  const value = String(input).trim();
  if (!value || value.length > 253 || /[\s/@?#]/.test(value)) return "";
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    if (!/^https?:$/.test(url.protocol) || url.port) return "";
    const domain = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!/^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)(?:\.(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?))*$/i.test(domain)) return "";
    return domain;
  } catch {
    return "";
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const state = await getState();

    if (msg.type === "COSMETIC_BLOCKED" && sender.tab?.id != null) {
      const tabId = sender.tab.id;
      const prev = tabCosmeticCounts.get(tabId) || 0;
      const added = Number(msg.count) || 0;
      tabCosmeticCounts.set(tabId, prev + added);
      await chrome.storage.local.set({
        totalBlocked: (state.totalBlocked || 0) + added,
        bytesSaved: (state.bytesSaved || 0) + added * 12000
      });
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "GET_STATUS") {
      const tabId = msg.tabId;
      let tabNetworkCount = 0;
      if (tabId != null && chrome.declarativeNetRequest.getMatchedRules) {
        try {
          const matched = await chrome.declarativeNetRequest.getMatchedRules({
            tabId
          });
          tabNetworkCount = matched.rulesMatchedInfo?.length || 0;
        } catch {
          tabNetworkCount = 0;
        }
      }
      sendResponse({
        enabled: state.enabled,
        categories: state.categories,
        whitelist: state.whitelist,
        customBlocks: state.customBlocks,
        customSelectors: state.customSelectors,
        totalBlocked: state.totalBlocked || 0,
        bytesSaved: state.bytesSaved || 0,
        isPro: state.isPro || false,
        tabCosmeticCount: tabCosmeticCounts.get(tabId) || 0,
        tabNetworkCount
      });
      return;
    }

    if (msg.type === "TOGGLE_GLOBAL") {
      const nextEnabled = !state.enabled;
      const nextState = { ...state, enabled: nextEnabled };
      await chrome.storage.local.set({ enabled: nextEnabled });
      await syncBlockingRules(nextState);
      sendResponse({ enabled: nextEnabled });
      return;
    }

    if (msg.type === "TOGGLE_CATEGORY") {
      const key = msg.category;
      if (!(key in state.categories)) {
        sendResponse({ ok: false });
        return;
      }
      const categories = {
        ...state.categories,
        [key]: !state.categories[key]
      };
      const nextState = { ...state, categories };
      await chrome.storage.local.set({ categories });
      await syncBlockingRules(nextState);
      sendResponse({ ok: true, categories });
      return;
    }

    if (msg.type === "TOGGLE_WHITELIST") {
      const domain = normalizeDomain(msg.domain);
      if (!domain) {
        sendResponse({ ok: false });
        return;
      }
      const exists = state.whitelist.includes(domain);
      const whitelist = exists
        ? state.whitelist.filter((d) => d !== domain)
        : [...state.whitelist, domain];
      const nextState = { ...state, whitelist };
      await chrome.storage.local.set({ whitelist });
      await syncBlockingRules(nextState);
      sendResponse({ ok: true, whitelisted: !exists, whitelist });
      return;
    }

    if (msg.type === "ADD_CUSTOM_BLOCK") {
      const domain = normalizeDomain(msg.domain);
      if (!domain || state.customBlocks.includes(domain)) {
        sendResponse({ ok: false, customBlocks: state.customBlocks });
        return;
      }
      const customBlocks = [...state.customBlocks, domain];
      const nextState = { ...state, customBlocks };
      await chrome.storage.local.set({ customBlocks });
      await syncBlockingRules(nextState);
      sendResponse({ ok: true, customBlocks });
      return;
    }

    if (msg.type === "REMOVE_CUSTOM_BLOCK") {
      const domain = normalizeDomain(msg.domain);
      const customBlocks = state.customBlocks.filter((d) => d !== domain);
      const nextState = { ...state, customBlocks };
      await chrome.storage.local.set({ customBlocks });
      await syncBlockingRules(nextState);
      sendResponse({ ok: true, customBlocks });
      return;
    }

    if (msg.type === "ADD_CUSTOM_SELECTOR") {
      const domain = normalizeDomain(msg.domain);
      const selector = typeof msg.selector === "string" ? msg.selector.trim() : "";
      if (!domain || !selector || selector.length > 512 || /[{}]/.test(selector)) {
        sendResponse({ ok: false });
        return;
      }
      const existing = state.customSelectors[domain] || [];
      if (!existing.includes(selector)) {
        const customSelectors = {
          ...state.customSelectors,
          [domain]: [...existing, selector]
        };
        await chrome.storage.local.set({ customSelectors });
        sendResponse({ ok: true, customSelectors });
      } else {
        sendResponse({ ok: true, customSelectors: state.customSelectors });
      }
      return;
    }

    if (msg.type === "REMOVE_CUSTOM_SELECTOR") {
      const domain = normalizeDomain(msg.domain);
      const selector = msg.selector;
      const existing = state.customSelectors[domain] || [];
      const updated = existing.filter((s) => s !== selector);
      const customSelectors = { ...state.customSelectors };
      if (updated.length > 0) {
        customSelectors[domain] = updated;
      } else {
        delete customSelectors[domain];
      }
      await chrome.storage.local.set({ customSelectors });
      sendResponse({ ok: true, customSelectors });
      return;
    }

    if (msg.type === "RESET_STATS") {
      await chrome.storage.local.set({ totalBlocked: 0, bytesSaved: 0 });
      sendResponse({ ok: true });
      return;
    }
  })().catch((err) => {
    console.error("ShieldGuard request failed:", err);
    sendResponse({ ok: false, error: "The setting could not be saved." });
  });

  return true;
});





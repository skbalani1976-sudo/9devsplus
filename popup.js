const shieldBadge = document.getElementById("shieldBadge");
const statusText = document.getElementById("statusText");
const globalToggle = document.getElementById("globalToggle");
const currentDomainEl = document.getElementById("currentDomain");
const whitelistBtn = document.getElementById("whitelistBtn");
const zapBtn = document.getElementById("zapBtn");
const pageBlockedEl = document.getElementById("pageBlocked");
const totalBlockedEl = document.getElementById("totalBlocked");
const dataSavedEl = document.getElementById("dataSaved");
const customDomainInput = document.getElementById("customDomainInput");
const addCustomBtn = document.getElementById("addCustomBtn");
const customList = document.getElementById("customList");
const zappedList = document.getElementById("zappedList");
const whitelistList = document.getElementById("whitelistList");
const websiteLink = document.getElementById("websiteLink");

let activeTabId = null;
let activeDomain = "";

// Tab switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

function extractDomain(url) {
  try {
    const parsed = new URL(url);
    if (!parsed.protocol.startsWith("http")) return "";
    return parsed.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function renderList(container, items, emptyText, onRemove) {
  container.innerHTML = "";
  if (!items || items.length === 0) {
    const li = document.createElement("li");
    li.className = "empty-msg";
    li.textContent = emptyText;
    container.appendChild(li);
    return;
  }

  items.forEach((item) => {
    const li = document.createElement("li");
    li.className = "item-row";

    const span = document.createElement("span");
    span.textContent = item;
    span.title = item;

    const btn = document.createElement("button");
    btn.className = "remove-btn";
    btn.textContent = "Ã—";
    btn.addEventListener("click", () => onRemove(item));

    li.appendChild(span);
    li.appendChild(btn);
    container.appendChild(li);
  });
}

function renderState(data) {
  const {
    enabled,
    categories,
    whitelist,
    customBlocks,
    customSelectors,
    totalBlocked,
    bytesSaved,
    tabCosmeticCount,
    tabNetworkCount
  } = data;

  shieldBadge.classList.toggle("paused", !enabled);
  globalToggle.classList.toggle("paused", !enabled);
  statusText.classList.toggle("paused", !enabled);
  statusText.textContent = enabled ? "All Systems Active" : "Protection Paused";

  const pageCount = (tabNetworkCount || 0) + (tabCosmeticCount || 0);
  pageBlockedEl.textContent = pageCount.toLocaleString();
  totalBlockedEl.textContent = (totalBlocked || 0).toLocaleString();
  dataSavedEl.textContent = formatBytes(bytesSaved || 0);

  document.querySelectorAll("input[data-category]").forEach((input) => {
    const cat = input.dataset.category;
    input.checked = Boolean(categories?.[cat]);
    input.disabled = !enabled;
  });

  if (activeDomain) {
    currentDomainEl.textContent = activeDomain;
    whitelistBtn.disabled = !enabled;
    zapBtn.disabled = !enabled;
    const isWhitelisted = whitelist.includes(activeDomain);
    whitelistBtn.classList.toggle("active", isWhitelisted);
    whitelistBtn.textContent = isWhitelisted ? "Resume" : "Pause";
    if (isWhitelisted) zapBtn.disabled = true;
  } else {
    currentDomainEl.textContent = "System / New Tab";
    whitelistBtn.disabled = true;
    zapBtn.disabled = true;
    whitelistBtn.textContent = "N/A";
  }

  renderList(
    customList,
    customBlocks,
    "No custom domains blocked yet.",
    async (domain) => {
      await chrome.runtime.sendMessage({ type: "REMOVE_CUSTOM_BLOCK", domain });
      await refresh();
    }
  );

  const siteSelectors = activeDomain ? customSelectors?.[activeDomain] || [] : [];
  renderList(
    zappedList,
    siteSelectors,
    activeDomain ? "No elements zapped on this site." : "Open a website to view zapped elements.",
    async (selector) => {
      await chrome.runtime.sendMessage({
        type: "REMOVE_CUSTOM_SELECTOR",
        domain: activeDomain,
        selector
      });
      await refresh();
    }
  );

  renderList(
    whitelistList,
    whitelist,
    "No sites paused.",
    async (domain) => {
      await chrome.runtime.sendMessage({ type: "TOGGLE_WHITELIST", domain });
      await refresh();
    }
  );
}

async function refresh() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeDomain = extractDomain(tab?.url || "");

  const status = await chrome.runtime.sendMessage({
    type: "GET_STATUS",
    tabId: activeTabId
  });
  if (status) {
    renderState(status);
  }
}

globalToggle.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "TOGGLE_GLOBAL" });
  await refresh();
  if (activeTabId != null) chrome.tabs.reload(activeTabId);
});

whitelistBtn.addEventListener("click", async () => {
  if (!activeDomain) return;
  await chrome.runtime.sendMessage({
    type: "TOGGLE_WHITELIST",
    domain: activeDomain
  });
  await refresh();
  if (activeTabId != null) chrome.tabs.reload(activeTabId);
});

zapBtn.addEventListener("click", async () => {
  if (activeTabId == null) return;
  try {
    await chrome.tabs.sendMessage(activeTabId, { type: "START_PICKER" });
    window.close();
  } catch {
    zapBtn.textContent = "Reload page";
  }
});

document.querySelectorAll("input[data-category]").forEach((input) => {
  input.addEventListener("change", async () => {
    await chrome.runtime.sendMessage({
      type: "TOGGLE_CATEGORY",
      category: input.dataset.category
    });
    await refresh();
  });
});

async function handleAddCustom() {
  const raw = customDomainInput.value.trim();
  if (!raw) return;
  const res = await chrome.runtime.sendMessage({
    type: "ADD_CUSTOM_BLOCK",
    domain: raw
  });
  if (res?.ok) {
    customDomainInput.value = "";
    await refresh();
  }
}

addCustomBtn.addEventListener("click", handleAddCustom);
customDomainInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleAddCustom();
});

websiteLink.href = "https://minecastle.fun";
websiteLink.addEventListener("click", (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: websiteLink.href });
});

refresh();




const openPremiumWebsite = document.getElementById("openPremiumWebsite");
openPremiumWebsite?.addEventListener("click", () => {
  chrome.tabs.create({ url: "https://minecastle.fun" });
});
/* © 2026 Abdulrhman Salem — ANJZ. All rights reserved. Unauthorized copying prohibited. */
const { app, BrowserWindow, WebContentsView, ipcMain, Menu, nativeTheme, shell, dialog, session, clipboard, safeStorage } = require("electron");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const https = require("https");

/* ---------- الهوية للمواقع ----------
   بدون السطر ده المواقع بتشوف "Electron" في اسم المتصفح،
   فجوجل بتقول "تطبيق غير آمن" وفيسبوك بيطلب مفتاح أمان بدل الباسورد. */
const CHROME_VERSION = process.versions.chrome || "131.0.0.0";
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/" + CHROME_VERSION + " Safari/537.36";

app.userAgentFallback = CHROME_UA;

/* وضع الموبايل — للمواقع اللي بتمنع النسخة المكتبية */
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/" + CHROME_VERSION + " Mobile Safari/537.36";

const BLANK_URL = "about:blank";
const TITLEBAR_HEIGHT = 44;
const DEFAULT_TOP = TITLEBAR_HEIGHT + 45 + 55;
const BG_COLOR = "#10141c";
const PANEL_COLOR = "#171e29";
const SYMBOL_COLOR = "#e8edf5";

const PANEL_MIN = 280;
const PANEL_MAX = 600;
const MAX_PAGE_TEXT = 20000;
const AI_PAGE_TEXT = 7000;
const MAX_WORKSPACES = 10;
const WORKSPACE_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

let win = null;
let tabs = [];
let activeTabId = null;
let nextTabId = 1;
let topOffset = DEFAULT_TOP;
let bottomOffset = 0;
let panelWidth = 0;

let workspaces = [];
const WORKSPACE_MODES = ["personal", "work", "gaming"];
const WORKSPACE_ACCESS = ["read", "full"];
const WORKSPACE_COLORS = ["#62d5c2", "#5b9cf5", "#c084fc", "#f5c451", "#f87171", "#94a3b8"];
let activeWorkspaceId = null;
const lastActiveTab = new Map();

/* ---------- المساحات (Workspaces) ---------- */

function tabsFile() {
  return path.join(app.getPath("userData"), "tabs.json");
}

let savedTabs = {};
let restoredOnce = false;
let lastTabsJson = "";

function loadSavedTabs() {
  try {
    const data = JSON.parse(fs.readFileSync(tabsFile(), "utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) {
      savedTabs = data.workspaces && typeof data.workspaces === "object" ? data.workspaces : {};
    }
  } catch {
    savedTabs = {};
  }
}

function saveTabs() {
  if (!restoredOnce) return;
  try {
    const out = {};
    for (const tab of tabs) {
      if (tab.view.webContents.isDestroyed()) continue;
      const url = tab.view.webContents.getURL();
      if (isBlankUrl(url) || !/^https?:/i.test(url)) continue;
      if (!out[tab.workspaceId]) out[tab.workspaceId] = [];
      if (out[tab.workspaceId].length < 12) out[tab.workspaceId].push(url);
    }
    savedTabs = out;
    const json = JSON.stringify({ workspaces: out }, null, 2);
    if (json === lastTabsJson) return;
    lastTabsJson = json;
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(tabsFile(), json);
  } catch (error) {
    console.error("Tabs save error:", error.message);
  }
}

async function restoreTabs() {
  let urls = (savedTabs[activeWorkspaceId] || []).slice(0, 8);
  if (!urls.length) {
    const all = [];
    for (const k of Object.keys(savedTabs || {})) {
      for (const u of (savedTabs[k] || [])) { if (all.indexOf(u) === -1) all.push(u); }
    }
    urls = all.slice(0, 8);
  }
  restoredOnce = true;
  if (!urls.length) return;
  if (!tabs.length) await new Promise(r => setTimeout(r, 400));

  // بالتوازي — مش واحدة ورا التانية، عشان الفتح يبقى سريع
  const jobs = urls.map(u =>
    createTab(u, activeWorkspaceId).catch(error => {
      console.error("Restore tab error:", error.message);
      return null;
    })
  );
  await Promise.all(jobs);
}

/* ===== السجل ===== */
let visits = [];
let visitsDirty = false;

function historyFile() {
  return path.join(app.getPath("userData"), "history.json");
}

function loadHistory() {
  try {
    const data = JSON.parse(fs.readFileSync(historyFile(), "utf8"));
    visits = Array.isArray(data.items) ? data.items : [];
  } catch (e) {
    visits = [];
  }
}

function saveHistory() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(historyFile(), JSON.stringify({ items: visits.slice(0, 3000) }, null, 0));
  } catch (e) {
    console.error("History save error:", e.message);
  }
}

function addHistory(url, title) {
  if (!url || !/^https?:/i.test(url) || isBlankUrl(url)) return;
  const now = Date.now();
  const t = String(title || "").trim();
  const top = visits[0];
  if (top && top.url === url && now - top.ts < 30000) {
    if (t && t !== top.title) { top.title = t; visitsDirty = true; }
    return;
  }
  visits.unshift({ url: url, title: t, ts: now });
  if (visits.length > 3000) visits.length = 3000;
  visitsDirty = true;
}

setInterval(() => {
  if (!visitsDirty) return;
  visitsDirty = false;
  saveHistory();
}, 8000);

function bookmarksFile() {
  return path.join(app.getPath("userData"), "bookmarks.json");
}

let bookmarks = [];

function loadBookmarks() {
  try {
    const data = JSON.parse(fs.readFileSync(bookmarksFile(), "utf8"));
    const list = Array.isArray(data.bookmarks) ? data.bookmarks : [];
    bookmarks = list
      .filter(b => b && typeof b.url === "string" && /^https?:/i.test(b.url))
      .map(b => ({
        url: b.url,
        title: typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, 200) : b.url
      }))
      .slice(0, 2000);
  } catch {
    bookmarks = [];
  }
}

function saveBookmarks() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(bookmarksFile(), JSON.stringify({ bookmarks }, null, 2));
  } catch (error) {
    console.error("Bookmarks save error:", error.message);
  }
}

function workspacesFile() {
  return path.join(app.getPath("userData"), "workspaces.json");
}

function loadWorkspaces() {
  try {
    const data = JSON.parse(fs.readFileSync(workspacesFile(), "utf8"));
    const list = Array.isArray(data.workspaces)
      ? data.workspaces
          .filter(
            w =>
              w &&
              typeof w.id === "string" &&
              WORKSPACE_ID_PATTERN.test(w.id) &&
              typeof w.name === "string" &&
              w.name.trim()
          )
          .slice(0, MAX_WORKSPACES)
          .map(w => ({
            id: w.id,
            name: w.name.trim().slice(0, 40),
            mode: WORKSPACE_MODES.includes(w.mode) ? w.mode : "personal",
            color: WORKSPACE_COLORS.includes(w.color) ? w.color : WORKSPACE_COLORS[0],
            access: WORKSPACE_ACCESS.includes(w.access) ? w.access : "read"
          }))
      : [];

    if (list.length) {
      workspaces = list;
      activeWorkspaceId = list.some(w => w.id === data.active)
        ? data.active
        : list[0].id;
    }
  } catch {
    /* أول تشغيل أو ملف غير صالح: نستخدم الافتراضي */
  }

  if (!workspaces.length) {
    workspaces = [{
      id: "default",
      name: "الرئيسية",
      mode: "personal",
      color: WORKSPACE_COLORS[0],
      access: "full"
    }];
    activeWorkspaceId = "default";
  }
}

function saveWorkspaces() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(
      workspacesFile(),
      JSON.stringify({ workspaces, active: activeWorkspaceId }, null, 2)
    );
  } catch (error) {
    console.error("Workspaces save error:", error.message);
  }
}


/* ---------- مانع الإعلانات ----------
   قائمة EasyList + EasyPrivacy (نفس اللي بيستخدمها uBlock وAdBlock).
   بتتحمّل مرة واحدة عند التشغيل، والمنع بيحصل قبل ما الطلب يخرج من الجهاز. */

let blockedCount = 0;

/* ---------- نشاط النهاردة (عدّ محلي، مفيش أي رقم بيطلع من الجهاز) ---------- */
function statsFile() { return path.join(app.getPath("userData"), "stats.json"); }
function dayKey(d) {
  const x = d || new Date();
  return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
}
let dayStats = { day: dayKey(), cmds: 0, blocked: 0, replies: 0 };
function loadDayStats() {
  try {
    const j = JSON.parse(fs.readFileSync(statsFile(), "utf8"));
    if (j && j.day === dayKey()) {
      dayStats = { day: j.day, cmds: Number(j.cmds) || 0, blocked: Number(j.blocked) || 0, replies: Number(j.replies) || 0 };
    }
  } catch (e) {}
}
function saveDayStats() { try { fs.writeFileSync(statsFile(), JSON.stringify(dayStats)); } catch (e) {} }
function statsRoll() {
  const k = dayKey();
  if (dayStats.day !== k) { dayStats = { day: k, cmds: 0, blocked: 0, replies: 0 }; saveDayStats(); }
}
function bumpStat(key, n) {
  statsRoll();
  dayStats[key] = (Number(dayStats[key]) || 0) + (n || 1);
  saveDayStats();
}
let blockSet = null;
const guardedSessions = new WeakSet();

function loadBlocklist() {
  if (blockSet) return blockSet;

  blockSet = new Set();

  try {
    const file = path.join(__dirname, "blocklist.txt");
    const raw = fs.readFileSync(file, "utf8");
    for (const line of raw.split("\n")) {
      const host = line.trim().toLowerCase();
      if (host) blockSet.add(host);
    }
  } catch (error) {
    console.error("Blocklist load error:", error.message);
  }

  return blockSet;
}

function isBlockedHost(hostname) {
  if (!hostname || !blockSet) return false;

  const host = hostname.toLowerCase();
  if (blockSet.has(host)) return true;

  let index = host.indexOf(".");
  while (index !== -1) {
    if (blockSet.has(host.slice(index + 1))) return true;
    index = host.indexOf(".", index + 1);
  }

  return false;
}

function installBlocker(session) {
  if (!session || guardedSessions.has(session)) return;
  guardedSessions.add(session);

  loadBlocklist();

  session.webRequest.onBeforeRequest((details, callback) => {
    try {
      /* لا نمنع الصفحة نفسها اللي المستخدم فتحها بقصده */
      if (details.resourceType === "mainFrame") return callback({});

      const url = new URL(details.url);
      if (!/^https?:$/.test(url.protocol)) return callback({});

      if (isBlockedHost(url.hostname)) {
        blockedCount += 1;
        try { bumpStat("blocked", 1); } catch (e) {}
        return callback({ cancel: true });
      }
    } catch {
      /* رابط غير صالح: نسيبه */
    }

    callback({});
  });
}


/* ---------- الوضع النهاري والليلي ---------- */

const THEMES = { light: "light", dark: "dark", system: "system" };
let currentTheme = "dark";

function settingsFile() {
  return path.join(app.getPath("userData"), "settings.json");
}

function loadSettings() {
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    if (data && THEMES[data.theme]) currentTheme = data.theme;
  } catch {
    /* أول تشغيل: الوضع الغامق */
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(
      settingsFile(),
      JSON.stringify({ theme: currentTheme }, null, 2)
    );
  } catch (error) {
    console.error("Settings save error:", error.message);
  }
}

function applyTheme() {
  nativeTheme.themeSource = currentTheme;

  if (!win || win.isDestroyed()) return;

  /* شريط العنوان لازم يتبع الوضع، وإلا بيبقى غامق على شاشة فاتحة */
  const dark = nativeTheme.shouldUseDarkColors;

  try {
    win.setTitleBarOverlay({
      color: dark ? PANEL_COLOR : "#ffffff",
      symbolColor: dark ? SYMBOL_COLOR : "#12161d",
      height: TITLEBAR_HEIGHT
    });
  } catch (error) {
    console.error("Title bar theme error:", error.message);
  }
}

function partitionFor(workspaceId) {
  return "persist:anjz-" + workspaceId;
}

function workspaceMode(workspaceId) {
  const w = workspaces.find(x => x.id === workspaceId);
  return w && WORKSPACE_MODES.includes(w.mode) ? w.mode : "personal";
}

/* مانع الإعلانات بيشتغل في كل الأوضاع ما عدا الجيمنج، لأن الفلترة بتاكل من أداء الألعاب */
function applyBlocker(session, enabled) {
  if (!session || session.isDestroyed && session.isDestroyed()) return;
  if (!enabled) {
    try {
      session.webRequest.onBeforeRequest(null);
    } catch (error) {
      console.error("Blocker off error:", error.message);
    }
    guardedSessions.delete(session);
    return;
  }
  installBlocker(session);
}

const downloadHooked = new WeakSet();

function hookDownloads(session) {
  if (!session || downloadHooked.has(session)) return;
  downloadHooked.add(session);

  session.on("will-download", (event, item) => {
    const name = item.getFilename();
    item.once("done", (e, state) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send("download:done", { name, state });
      }
    });
  });
}

function workspaceTabs() {
  return tabs.filter(tab => tab.workspaceId === activeWorkspaceId);
}

/* ---------- أدوات عامة ---------- */

function isBlankUrl(url) {
  return !url || url === BLANK_URL;
}

function isTrusted(event) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents;
}

function shouldShow(tab) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return false;
  return (
    tab.workspaceId === activeWorkspaceId &&
    tab.id === activeTabId &&
    !tab.error &&
    !isBlankUrl(wc.getURL())
  );
}

let modalOpen = false;
let leads = [];

function layoutViews() {
  if (!win || win.isDestroyed()) return;

  if (modalOpen) {
    for (const tab of tabs) {
      if (tab.view.webContents.isDestroyed()) continue;
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
    return;
  }

  const [width, height] = win.getContentSize();
  const top = topOffset;
  const left = panelWidth;

  for (const tab of tabs) {
    if (tab.view.webContents.isDestroyed()) continue;

    const show = shouldShow(tab);
    tab.view.setVisible(show);
    let box = { x: left, y: top, width: 0, height: 0 };
    if (show) {
      const fullW = Math.max(0, width - left);
      const fullH = Math.max(0, height - top - bottomOffset);
      if (tab.mode === "mobile") {
        const w = Math.min(430, fullW);
        box = { x: left + Math.floor((fullW - w) / 2), y: top, width: w, height: fullH };
      } else {
        box = { x: left, y: top, width: fullW, height: fullH };
      }
    }
    tab.view.setBounds(box);
  }
}

function sendTabs() {
  if (!win || win.isDestroyed()) return;

  layoutViews();
  saveTabs();

  win.webContents.send("browser:tabs-updated", {
    tabs: workspaceTabs()
      .filter(tab => !tab.view.webContents.isDestroyed())
      .map(tab => {
        const wc = tab.view.webContents;
        const url = wc.getURL();
        const blank = isBlankUrl(url);
        return {
          id: tab.id,
          title: blank ? "تبويب جديد" : (wc.getTitle() || url),
          url: blank ? "" : url,
          error: tab.error || null,
          favicon: tab.favicon || null,
          mode: tab.mode || "desktop"
        };
      }),
    activeTabId,
    workspaces,
    activeWorkspaceId
  });
}

const AR_SITE_ALIASES = {
  "جوجل": "https://www.google.com/",
  "يوتيوب": "https://www.youtube.com/",
  "يوتيوبستوديو": "https://studio.youtube.com/",
  "واتساب": "https://web.whatsapp.com/",
  "واتساببيزنس": "https://web.whatsapp.com/",
  "ماسنجر": "https://www.messenger.com/",
  "فيسبوك": "https://www.facebook.com/",
  "انستجرام": "https://www.instagram.com/",
  "انستقرام": "https://www.instagram.com/",
  "تيكتوك": "https://www.tiktok.com/",
  "تليجرام": "https://web.telegram.org/a/",
  "تلجرام": "https://web.telegram.org/a/",
  "كيك": "https://kick.com/",
  "تويتش": "https://www.twitch.tv/",
  "ديسكورد": "https://discord.com/app",
  "جيميل": "https://mail.google.com/",
  "امازون": "https://www.amazon.eg/",
  "جوجلماب": "https://www.google.com/maps",
  "جوجلدرايف": "https://drive.google.com/",
  "لينكدان": "https://www.linkedin.com/",
  "لينكدان": "https://www.linkedin.com/",
  "بايبال": "https://www.paypal.com/",
  "جمرود": "https://gumroad.com/",
  "بيهيب": "https://www.payhip.com/",
  "شوبيفاي": "https://www.shopify.com/",
  "كانفا": "https://www.canva.com/",
  "شاتجبت": "https://chatgpt.com/",
  "شاتجبيتي": "https://chatgpt.com/",
  "فتوشوب": "https://www.photopea.com/"
};

/* تنظيف العنوان: أرقام عربية → لاتينية، النقطة العربية → نقطة، وشيل المسافات.
   المسافات بتتشال في نسخة التحقق بس — البحث بيفضل بالنص الأصلي. */
function compactAddress(raw) {
  let s = String(raw || "");
  s = s.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  s = s.replace(/[\u06D4\u066B\u3002\uFF0E\u2024]/g, ".");
  s = s.replace(/\s+/g, "");
  return s;
}

/* اسم موقع عربي → عنوانه. بيقبل «يوتيوب» و«يوتيوب.com» و«يوتيوب.كوم» و«you tube». */
function resolveSiteAlias(compact) {
  const s = String(compact || "").toLowerCase();
  if (!s || /^https?:\/\//i.test(s)) return null;
  const bare = s
    .replace(/\.(com|net|org|eg|io|app|co|me|tv)$/i, "")
    .replace(/\.(كوم|نت|اورج|مصر|نت)$/i, "");
  const key = bare.replace(/\./g, "");
  return AR_SITE_ALIASES[key] || AR_SITE_ALIASES[bare] || AR_SITE_ALIASES[s] || null;
}

function normalizeUrl(address) {
  if (typeof address !== "string") {
    throw new Error("Invalid address");
  }

  let input = address.trim();

  if (input === BLANK_URL) return BLANK_URL;

  if (!input) throw new Error("Empty address");

  const compact = compactAddress(input);

  const aliasUrl = resolveSiteAlias(compact);
  if (aliasUrl) return aliasUrl;

  const looksLikeDomain =
    /^(localhost|(\d{1,3}\.){3}\d{1,3}|([a-z0-9-]+\.)+[a-z]{2,})(:\d+)?([/?#].*)?$/i.test(compact);

  if (!/^https?:\/\//i.test(compact) && !looksLikeDomain) {
    return "https://www.google.com/search?q=" +
      encodeURIComponent(input);
  }

  let target = compact;
  if (!/^https?:\/\//i.test(target)) {
    target = "https://" + target;
  }

  const parsed = new URL(target);

  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw new Error("Unsupported protocol");
  }

  return parsed.href;
}

/* ---------- الاختصارات ---------- */

function focusAddressBar() {
  if (win && !win.isDestroyed()) {
    win.webContents.focus();
    win.webContents.send("ui:focus-url");
  }
}

function toggleAssistant() {
  if (win && !win.isDestroyed()) {
    win.webContents.send("ui:toggle-assistant");
  }
}

function reloadActive() {
  getActiveTab()?.view.webContents.reload();
}

function closeActiveTab() {
  if (activeTabId !== null) closeTabById(activeTabId);
}

function newBlankTab() {
  createTab(BLANK_URL).catch(error => console.error(error.message));
}

function handleShortcut(event, input) {
  if (input.type !== "keyDown") return;

  const ctrl = input.control || input.meta;
  const code = input.code;

  if (code === "F5") {
    event.preventDefault();
    reloadActive();
    return;
  }

  if (!ctrl) return;

  switch (code) {
    case "KeyT":
      event.preventDefault();
      newBlankTab();
      break;
    case "KeyW":
      event.preventDefault();
      closeActiveTab();
      break;
    case "KeyL":
      event.preventDefault();
      focusAddressBar();
      break;
    case "KeyR":
      event.preventDefault();
      reloadActive();
      break;
    case "KeyA":
      if (input.shift) {
        event.preventDefault();
        toggleAssistant();
      }
      break;
    case "KeyH":
      event.preventDefault();
      if (win && !win.isDestroyed()) win.webContents.send("ui:open-history");
      break;
    case "KeyJ":
      event.preventDefault();
      if (win && !win.isDestroyed()) win.webContents.send("ui:open-downloads");
      break;
    case "Tab":
      event.preventDefault();
      cycleTab(input.shift ? -1 : 1);
      break;
    default:
      break;
  }
}

function buildMenu() {
  const template = [
    {
      label: "ANJZ",
      submenu: [
        { label: "تبويب جديد", accelerator: "CmdOrCtrl+T", click: newBlankTab },
        { label: "إغلاق التبويب", accelerator: "CmdOrCtrl+W", click: closeActiveTab },
        { label: "التبويب التالي", accelerator: "Ctrl+Tab", click: () => cycleTab(1) },
        { label: "التبويب السابق", accelerator: "Ctrl+Shift+Tab", click: () => cycleTab(-1) },
        { label: "شريط العنوان", accelerator: "CmdOrCtrl+L", click: focusAddressBar },
        { label: "تحديث", accelerator: "CmdOrCtrl+R", click: reloadActive },
        { label: "السجل", accelerator: "CmdOrCtrl+H", click: () => { if (win && !win.isDestroyed()) win.webContents.send("ui:open-history"); } },
        { label: "المساعد", accelerator: "CmdOrCtrl+Shift+A", click: toggleAssistant }
      ]
    },
    {
      label: "تحرير",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "عرض",
      submenu: [{ role: "toggleDevTools" }]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function cycleTab(direction) {
  const list = workspaceTabs();
  if (list.length < 2) return;

  const index = list.findIndex(tab => tab.id === activeTabId);
  const next = list[(index + direction + list.length) % list.length];

  activeTabId = next.id;
  lastActiveTab.set(activeWorkspaceId, next.id);
  sendTabs();
}

/* ---------- التبويبات ---------- */

async function createTab(address = BLANK_URL, workspaceId = activeWorkspaceId) {
  if (!win || win.isDestroyed()) throw new Error("Window unavailable");

  const url = normalizeUrl(address);
  const id = nextTabId++;

  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: partitionFor(workspaceId)
    }
  });

  view.setBackgroundColor(BG_COLOR);

  applyBlocker(view.webContents.session, workspaceMode(workspaceId) !== "gaming");
  hookDownloads(view.webContents.session);

  win.contentView.addChildView(view);

  const tab = { id, view, error: null, workspaceId, mode: "desktop", favicon: null };
  tabs.push(tab);
  lastActiveTab.set(workspaceId, id);
  if (workspaceId === activeWorkspaceId) activeTabId = id;

  const wc = view.webContents;

  wc.on("page-favicon-updated", (_e, icons) => {
    try {
      tab.favicon = (icons && icons.length) ? String(icons[0]) : null;
      sendTabs();
    } catch (e) {}
  });

  wc.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) {
      createTab(targetUrl, tab.workspaceId).catch(error =>
        console.error("New tab error:", error.message)
      );
    }
    return { action: "deny" };
  });

  wc.on("before-input-event", handleShortcut);

  wc.on("will-navigate", (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);

      if (!["http:", "https:", "about:"].includes(parsed.protocol)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  wc.on("did-navigate", (_e, navUrl) => {
    try { addHistory(navUrl, wc.getTitle()); } catch (e) {}
  });

  wc.on("page-title-updated", (_e, title) => {
    try {
      const u = wc.getURL();
      addHistory(u, title);
      if (visits[0] && visits[0].url === u) { visits[0].title = String(title || ""); visitsDirty = true; }
    } catch (e) {}
  });

  wc.on("did-start-loading", () => {
    tab.error = null;
    sendTabs();
  });

  wc.on(
    "did-fail-load",
    (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      tab.error = `${errorDescription} (${errorCode})`;
      sendTabs();
    }
  );

  wc.on("page-title-updated", sendTabs);
  wc.on("did-navigate", sendTabs);
  wc.on("did-navigate-in-page", sendTabs);
  wc.on("did-finish-load", sendTabs);

  layoutViews();
  sendTabs();

  try {
    await wc.loadURL(url);
  } catch (error) {
    console.error("Tab loading error:", error.message);
  }

  return id;
}

function getActiveTab() {
  return tabs.find(
    tab => tab.id === activeTabId && tab.workspaceId === activeWorkspaceId
  );
}

function closeTabById(id) {
  const tab = tabs.find(t => t.id === id);
  if (!tab || tab.workspaceId !== activeWorkspaceId) return false;

  const siblings = workspaceTabs();
  const siblingIndex = siblings.findIndex(t => t.id === id);

  tabs = tabs.filter(t => t.id !== id);

  if (win && !win.isDestroyed()) {
    try {
      win.contentView.removeChildView(tab.view);
    } catch (error) {
      console.error(error.message);
    }
  }
  if (!tab.view.webContents.isDestroyed()) {
    tab.view.webContents.close();
  }

  if (activeTabId === id) {
    const remaining = workspaceTabs();
    activeTabId = remaining.length
      ? remaining[Math.max(0, siblingIndex - 1)].id
      : null;
    if (activeTabId !== null) {
      lastActiveTab.set(activeWorkspaceId, activeTabId);
    }
  }

  sendTabs();

  if (!workspaceTabs().length) {
    createTab(BLANK_URL).catch(console.error);
  }

  return true;
}

async function openInActiveTab(url) {
  let tab = getActiveTab();

  if (!tab) {
    const id = await createTab(url);
    tab = tabs.find(t => t.id === id);
  } else {
    try {
      await tab.view.webContents.loadURL(url);
    } catch (error) {
      if (!tab.error) console.error(error.message);
    }
  }

  sendTabs();
  return !!tab && !tab.error;
}

/* ---------- النافذة ---------- */

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 650,
    title: "ANJZ",
    backgroundColor: BG_COLOR,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: PANEL_COLOR,
      symbolColor: SYMBOL_COLOR,
      height: TITLEBAR_HEIGHT
    },
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  installBlocker(win.webContents.session);
  /* الميكروفون: للنافذة دي بس — مش لصفحات الويب اللي جوه المتصفح. */
  try {
    const { session: elSession } = require("electron");
    const isAppWin = wc => !!(win && !win.isDestroyed() && wc === win.webContents);
    elSession.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
      if (isAppWin(wc) && (permission === "media" || permission === "audioCapture")) return cb(true);
      cb(false);
    });
    elSession.defaultSession.setPermissionCheckHandler((wc, permission) =>
      isAppWin(wc) && (permission === "media" || permission === "audioCapture"));
  } catch (e) {}


  applyTheme();

  win.loadFile(path.join(__dirname, "src", "index.html"));

  for (const eventName of [
    "resize",
    "maximize",
    "unmaximize",
    "restore",
    "enter-full-screen",
    "leave-full-screen"
  ]) {
    win.on(eventName, layoutViews);
  }

  win.webContents.on("before-input-event", handleShortcut);

  win.webContents.on("did-finish-load", () => {
    sendTabs();
    if (srcState.firstLine) {
      const fl = srcState.firstLine;
      srcState.firstLine = null;
      try { win.webContents.send("first:line", fl); } catch (e) {}
    }
    setTimeout(() => {
      restoreTabs().catch(error => console.error("Restore error:", error.message));
    }, 60);
  });

  win.on("close", () => { try { saveTabs(); } catch (e) {} });

  win.on("closed", () => {
    for (const tab of tabs) {
      try {
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.close();
        }
      } catch (error) {
        console.error(error.message);
      }
    }
    win = null;
    tabs = [];
    activeTabId = null;
  });
}


/* ---------- الجسر: أوامر من ملفات ---------- */
const bridgeState = { inbox: "", outbox: "", timer: null, busy: false };

function bridgeDirs() {
  const root = app.getPath("userData");
  return {
    inbox: path.join(root, "inbox"),
    outbox: path.join(root, "outbox")
  };
}

function ensureBridgeDirs() {
  try {
    const d = bridgeDirs();
    bridgeState.inbox = d.inbox;
    bridgeState.outbox = d.outbox;
    fs.mkdirSync(d.inbox, { recursive: true });
    fs.mkdirSync(d.outbox, { recursive: true });

    const readme = path.join(d.inbox, "_اقرا_ده.txt");
    if (!fs.existsSync(readme)) {
      fs.writeFileSync(
        readme,
        [
          "ده مجلد أوامر أنجز.",
          "",
          "أي ملف .json تحطه هنا، البرنامج ينفذه ويكتب النتيجة في مجلد outbox بنفس الاسم.",
          "الأوامر المتاحة: open · tabs · read · click · type · back · forward · reload",
          "",
          'مثال — فتح صفحة:  {"action":"open","url":"https://facebook.com"}',
          'مثال — قراءة الصفحة:  {"action":"read"}',
          'مثال — الضغط على زر:  {"action":"click","selector":"button[type=submit]"}',
          'مثال — كتابة في خانة:  {"action":"type","selector":"#email","text":"..."}',
          ""
        ].join("\n"),
        "utf8"
      );
    }
  } catch (error) {
    console.error("Bridge dirs error:", error.message);
  }
}

function activeTabOrNull() {
  const tab = tabs.find(t => t.id === activeTabId && !t.view.webContents.isDestroyed());
  return tab || null;
}

async function runBridgeCommand(cmd) {
  if (!cmd || typeof cmd !== "object") throw new Error("command is not an object");
  const action = String(cmd.action || "").toLowerCase();

  if (action === "open") {
    const url = normalizeUrl(String(cmd.url || ""));
    await openInActiveTab(url);
    return { url };
  }

  if (action === "tabs") {
    return {
      tabs: workspaceTabs()
        .filter(t => !t.view.webContents.isDestroyed())
        .map(t => ({ id: t.id, title: t.view.webContents.getTitle(), url: t.view.webContents.getURL() })),
      workspace: activeWorkspaceId
    };
  }

  const tab = activeTabOrNull();
  if (!tab) throw new Error("no active tab");

  const wc = tab.view.webContents;

  if (action === "read") {
    const text = await wc.executeJavaScript(
      "document.body ? document.body.innerText.slice(0, 20000) : ''",
      true
    );
    return { url: wc.getURL(), title: wc.getTitle(), text };
  }

  if (action === "click") {
    const sel = String(cmd.selector || "");
    if (!sel) throw new Error("selector required");
    const ok = await wc.executeJavaScript(
      "(()=>{const el=document.querySelector(" + JSON.stringify(sel) + ");if(!el)return false;el.scrollIntoView({block:'center'});el.click();return true;})()",
      true
    );
    return { clicked: ok, selector: sel };
  }

  if (action === "type") {
    const sel = String(cmd.selector || "");
    const text = String(cmd.text || "");
    if (!sel) throw new Error("selector required");
    const ok = await wc.executeJavaScript(
      "(()=>{const el=document.querySelector(" + JSON.stringify(sel) + ");if(!el)return false;el.focus();el.value=" +
        JSON.stringify(text) +
        ";el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()",
      true
    );
    return { typed: ok, selector: sel };
  }

  if (action === "back") { wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack(); return { ok: true }; }
  if (action === "forward") { wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward(); return { ok: true }; }
  if (action === "reload") { wc.reload(); return { ok: true }; }

  throw new Error("unknown action: " + action);
}

async function bridgeTick() {
  if (bridgeState.busy || !bridgeState.inbox) return;
  bridgeState.busy = true;

  try {
    const files = fs.readdirSync(bridgeState.inbox).filter(f => f.toLowerCase().endsWith(".json"));
    for (const file of files) {
      const full = path.join(bridgeState.inbox, file);
      let result;
      try {
        const cmd = JSON.parse(fs.readFileSync(full, "utf8"));
        const data = await runBridgeCommand(cmd);
        result = { ok: true, at: new Date().toISOString(), action: cmd.action, data };
      } catch (error) {
        result = { ok: false, at: new Date().toISOString(), error: String(error.message || error) };
      }

      try {
        fs.writeFileSync(path.join(bridgeState.outbox, file), JSON.stringify(result, null, 2), "utf8");
        fs.unlinkSync(full);
      } catch (error) {
        console.error("Bridge write error:", error.message);
      }

      if (win && !win.isDestroyed()) {
        win.webContents.send("bridge:done", { file, ok: result.ok });
      }
    }
  } catch (error) {
    console.error("Bridge tick error:", error.message);
  } finally {
    bridgeState.busy = false;
  }
}

function startBridge() {
  ensureBridgeDirs();
  if (bridgeState.timer) clearInterval(bridgeState.timer);
  bridgeState.timer = setInterval(() => { bridgeTick().catch(() => {}); }, 2000);
}

/* ---------- قنوات IPC ---------- */

ipcMain.handle("layout:set-top", (event, top) => {
  if (!isTrusted(event)) return false;
  if (!Number.isFinite(top) || top < 0 || top > 600) return false;

  topOffset = Math.round(top);
  layoutViews();
  return true;
});

ipcMain.handle("layout:set-bottom", (event, bottom) => {
  if (!isTrusted(event)) return false;
  if (!Number.isFinite(bottom) || bottom < 0 || bottom > 400) return false;
  bottomOffset = Math.round(bottom);
  layoutViews();
  return true;
});

ipcMain.handle("layout:set-panel", (event, width) => {
  if (!isTrusted(event)) return false;
  if (!Number.isFinite(width) || width < 0) return false;

  panelWidth =
    width === 0
      ? 0
      : Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(width)));
  layoutViews();
  return true;
});

ipcMain.handle("theme:get", event => {
  if (!isTrusted(event)) return { theme: "dark" };
  return { theme: currentTheme };
});

/* ---------- الإضافات — لكل مساحة إضافاتها ---------- */
function extMap() {
  const c = readCfg();
  const raw = c.extensions;
  if (Array.isArray(raw)) return { __all: raw.slice() };
  if (raw && typeof raw === "object") return Object.assign({}, raw);
  return {};
}

function extSaveMap(map) {
  const c = readCfg();
  c.extensions = map;
  writeCfg(c);
}

function extPathsFor(wsId) {
  const m = extMap();
  const own = Array.isArray(m[wsId]) ? m[wsId] : [];
  const all = Array.isArray(m.__all) ? m.__all : [];
  return [...new Set([...all, ...own])];
}

function extAddPath(wsId, dir) {
  const m = extMap();
  const list = Array.isArray(m[wsId]) ? m[wsId].slice() : [];
  if (!list.includes(dir)) list.push(dir);
  m[wsId] = list;
  extSaveMap(m);
}

function extRemovePath(wsId, key) {
  const m = extMap();
  const strip = arr => Array.isArray(arr) ? arr.filter(p => p !== key) : arr;
  m[wsId] = strip(m[wsId]);
  if (m.__all) m.__all = strip(m.__all);
  extSaveMap(m);
}

function sessionFor(wsId) {
  try { return session.fromPartition(partitionFor(wsId)); } catch (e) { return null; }
}

function extListFor(wsId) {
  const s = sessionFor(wsId);
  const loaded = new Map();
  if (s) {
    try {
      for (const e of s.getAllExtensions()) {
        loaded.set(e.id, { id: e.id, name: e.name, version: e.version || "", path: e.path || "", missing: false });
      }
    } catch (e) {}
  }
  const list = [...loaded.values()];
  for (const p of extPathsFor(wsId)) {
    if (!list.some(x => x.path === p)) {
      list.push({ id: "", name: path.basename(p), version: "", path: p, missing: true });
    }
  }
  return list;
}

async function extLoadAll() {
  for (const ws of workspaces) {
    const s = sessionFor(ws.id);
    if (!s) continue;
    for (const p of extPathsFor(ws.id)) {
      try { await s.loadExtension(p, { allowFileAccess: true }); }
      catch (e) { console.error("ext load failed:", p, e.message); }
    }
  }
}

ipcMain.handle("ext:list", (event, wsId) => {
  if (!isTrusted(event)) return [];
  const ws = wsId || activeWorkspaceId;
  const list = extListFor(ws);
  const w = workspaces.find(x => x.id === ws);
  return { workspace: w ? w.name : "", items: list };
});

ipcMain.handle("ext:add", async (event, wsId) => {
  if (!isTrusted(event)) return { ok: false, error: "untrusted" };
  const ws = wsId || activeWorkspaceId;
  let dir = "";
  try {
    const r = await dialog.showOpenDialog(win, {
      title: "اختار فولدر الإضافة (اللي فيه manifest.json)",
      properties: ["openDirectory"]
    });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: "canceled" };
    dir = r.filePaths[0];
  } catch (e) {
    return { ok: false, error: "مقدرتش أفتح نافذة الاختيار: " + e.message };
  }
  if (!fs.existsSync(path.join(dir, "manifest.json"))) {
    return { ok: false, error: "الفولدر ده مفيهوش manifest.json — اختار الفولدر اللي جواه manifest.json" };
  }
  extAddPath(ws, dir);
  const s = sessionFor(ws);
  if (!s) return { ok: false, error: "مفيش جلسة للمساحة دي" };
  try { await s.loadExtension(dir, { allowFileAccess: true }); }
  catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, path: dir };
});

ipcMain.handle("ext:remove", async (event, wsId, key) => {
  if (!isTrusted(event)) return { ok: false, error: "untrusted" };
  const ws = wsId || activeWorkspaceId;
  const k = String(key || "");
  if (!k) return { ok: false, error: "empty" };
  const s = sessionFor(ws);
  let removed = false;
  if (s) {
    try {
      const hit = s.getAllExtensions().find(e => e.id === k || e.path === k);
      if (hit) { s.removeExtension(hit.id); removed = true; }
    } catch (e) {}
  }
  extRemovePath(ws, k);
  return { ok: true, removed };
});

ipcMain.handle("browser:view-mode", (event, mode) => {
  if (!isTrusted(event)) return false;
  const want = mode === "mobile" ? "mobile" : "desktop";
  const tab = workspaceTabs().find(t => t.id === activeTabId);
  if (!tab || tab.view.webContents.isDestroyed()) return false;
  tab.mode = want;
  try {
    tab.view.webContents.setUserAgent(want === "mobile" ? MOBILE_UA : CHROME_UA);
  } catch (e) {}
  layoutViews();
  try { tab.view.webContents.reload(); } catch (e) {}
  sendTabs();
  return true;
});

ipcMain.handle("theme:set", (event, theme) => {
  if (!isTrusted(event)) return false;
  if (!THEMES[theme]) return false;

  currentTheme = theme;
  saveSettings();
  applyTheme();
  return true;
});

ipcMain.handle("blocker:stats", event => {
  if (!isTrusted(event)) return { blocked: 0 };
  return { blocked: blockedCount };
});

/* نشاط النهاردة — أرقام بس، ومفيش أي حاجة بتتبعت بره الجهاز */
ipcMain.handle("stats:activity", event => {
  if (!isTrusted(event)) return null;
  try { statsRoll(); } catch (e) {}
  let memMB = 0;
  try {
    const list = app.getAppMetrics() || [];
    let kb = 0;
    list.forEach(x => { kb += (x && x.memory && x.memory.workingSetSize) || 0; });
    memMB = Math.round(kb / 1024);
  } catch (e) {}
  let openTabs = 0;
  try { openTabs = tabs.length; } catch (e) {}
  return {
    day: dayStats.day,
    cmds: dayStats.cmds || 0,
    blocked: dayStats.blocked || 0,
    replies: dayStats.replies || 0,
    tabs: openTabs,
    memMB: memMB
  };
});

ipcMain.handle("shell:open-external", async (event, address) => {
  try {
    const raw = String(address || "").trim();
    if (!raw) return { ok: false, error: "empty" };
    let url = raw;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
      const compact = compactAddress(url);
      const alias = resolveSiteAlias(compact);
      if (alias) {
        url = alias;
      } else {
        const looksLikeHost = /^[\w-]+(\.[\w-]+)+(\/|$|:)/.test(compact) || compact.startsWith("localhost");
        url = looksLikeHost ? "https://" + compact : "https://www.google.com/search?q=" + encodeURIComponent(url);
      }
    }
    await shell.openExternal(url);
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle("page:read", async event => {
  if (!isTrusted(event)) return { ok: false, error: "untrusted" };

  const tab = getActiveTab();
  if (!tab || tab.view.webContents.isDestroyed()) {
    return { ok: false, error: "no-page" };
  }

  const wc = tab.view.webContents;
  const url = wc.getURL();
  if (!/^https?:\/\//i.test(url) || tab.error) {
    return { ok: false, error: "no-page" };
  }

  try {
    const raw = await wc.executeJavaScript(
      "document.body ? document.body.innerText : ''",
      true
    );
    const text = String(raw || "").replace(/\n{3,}/g, "\n\n").trim();
    return {
      ok: true,
      title: wc.getTitle(),
      url,
      text: text.slice(0, MAX_PAGE_TEXT),
      truncated: text.length > MAX_PAGE_TEXT
    };
  } catch {
    return { ok: false, error: "read-failed" };
  }
});

ipcMain.handle("workspace:switch", (event, id) => {
  if (!isTrusted(event)) return false;
  if (typeof id !== "string" || !workspaces.some(w => w.id === id)) {
    return false;
  }

  activeWorkspaceId = id;

  const list = workspaceTabs();
  const remembered = lastActiveTab.get(id);
  activeTabId = list.some(t => t.id === remembered)
    ? remembered
    : (list[0] ? list[0].id : null);

  saveWorkspaces();

  if (activeTabId === null) {
    createTab(BLANK_URL, id).catch(error =>
      console.error("Workspace tab error:", error.message)
    );
  } else {
    sendTabs();
  }

  return true;
});

ipcMain.handle("workspace:patch", (event, id, patch) => {
  if (!isTrusted(event)) return null;
  if (typeof id !== "string" || !patch || typeof patch !== "object") return null;
  const w = workspaces.find(x => x.id === id);
  if (!w) return null;

  if (typeof patch.color === "string" && WORKSPACE_COLORS.includes(patch.color)) {
    w.color = patch.color;
  }
  if (typeof patch.access === "string" && WORKSPACE_ACCESS.includes(patch.access)) {
    w.access = patch.access;
  }

  saveWorkspaces();
  return { workspaces, activeWorkspaceId };
});

ipcMain.handle("workspace:set-mode", (event, id, mode) => {
  if (!isTrusted(event)) return null;
  if (typeof id !== "string" || !WORKSPACE_MODES.includes(mode)) return null;
  const w = workspaces.find(x => x.id === id);
  if (!w) return null;

  w.mode = mode;
  saveWorkspaces();

  const enabled = mode !== "gaming";
  tabs
    .filter(tab => tab.workspaceId === id && !tab.view.webContents.isDestroyed())
    .forEach(tab => applyBlocker(tab.view.webContents.session, enabled));

  return { workspaces, activeWorkspaceId };
});

ipcMain.handle("workspace:create", (event, name) => {
  if (!isTrusted(event)) return false;
  if (typeof name !== "string") return false;

  const clean = name.trim().slice(0, 40);
  if (!clean) return false;
  if (workspaces.length >= MAX_WORKSPACES) return false;

  const id =
    "ws-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  workspaces.push({
    id,
    name: clean,
    mode: "personal",
    color: WORKSPACE_COLORS[0],
    access: "full"
  });
  activeWorkspaceId = id;
  activeTabId = null;

  saveWorkspaces();

  createTab(BLANK_URL, id).catch(error =>
    console.error("Workspace tab error:", error.message)
  );

  return id;
});

ipcMain.handle("ui:set-modal", (event, open) => {
  modalOpen = !!open;
  layoutViews();
  return true;
});

ipcMain.handle("history:list", (event, query) => {
  const q = String(query || "").trim().toLowerCase();
  const rows = q
    ? visits.filter(h => (h.url || "").toLowerCase().includes(q) || (h.title || "").toLowerCase().includes(q))
    : visits;
  return rows.slice(0, 200).map(h => ({ url: h.url, title: h.title, ts: h.ts }));
});

ipcMain.handle("history:clear", () => {
  visits = [];
  visitsDirty = false;
  saveHistory();
  return [];
});

ipcMain.handle("history:remove", (event, url) => {
  visits = visits.filter(h => h.url !== url);
  visitsDirty = false;
  saveHistory();
  return true;
});

ipcMain.handle("bookmarks:list", event => {
  if (!isTrusted(event)) return [];
  return bookmarks;
});

ipcMain.handle("bookmarks:toggle", (event, url, title) => {
  if (!isTrusted(event)) return bookmarks;
  if (typeof url !== "string" || !/^https?:/i.test(url)) return bookmarks;

  const at = bookmarks.findIndex(b => b.url === url);
  if (at >= 0) {
    bookmarks.splice(at, 1);
  } else {
    bookmarks.unshift({
      url,
      title: typeof title === "string" && title.trim() ? title.trim().slice(0, 200) : url
    });
    bookmarks = bookmarks.slice(0, 2000);
  }

  saveBookmarks();
  return bookmarks;
});

ipcMain.handle("bookmarks:remove", (event, url) => {
  if (!isTrusted(event)) return bookmarks;
  bookmarks = bookmarks.filter(b => b.url !== url);
  saveBookmarks();
  return bookmarks;
});

ipcMain.handle("browser:zoom", (event, delta) => {
  if (!isTrusted(event)) return 0;
  const tab = getActiveTab();
  if (!tab) return 0;
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return 0;
  const level = delta === 0 ? 0 : Math.max(-3, Math.min(3, wc.getZoomLevel() + delta));
  wc.setZoomLevel(level);
  return level;
});

ipcMain.handle("browser:open", async (event, address) => {
  if (!isTrusted(event)) return false;

  try {
    return await openInActiveTab(normalizeUrl(address));
  } catch (error) {
    console.error(error.message);
    return false;
  }
});

ipcMain.handle("browser:new-tab", async (event, address) => {
  if (!isTrusted(event)) return false;

  try {
    return await createTab(address || BLANK_URL);
  } catch (error) {
    console.error(error.message);
    return false;
  }
});

ipcMain.handle("browser:switch-tab", (event, id) => {
  if (!isTrusted(event)) return false;
  if (!Number.isInteger(id)) return false;
  if (!workspaceTabs().some(tab => tab.id === id)) return false;

  activeTabId = id;
  lastActiveTab.set(activeWorkspaceId, id);
  sendTabs();
  return true;
});

ipcMain.handle("browser:close-tab", (event, id) => {
  if (!isTrusted(event)) return false;
  if (!Number.isInteger(id)) return false;

  return closeTabById(id);
});

function history(tab) {
  const wc = tab.view.webContents;
  return wc.navigationHistory || wc;
}

ipcMain.handle("browser:back", event => {
  if (!isTrusted(event)) return false;

  const tab = getActiveTab();
  if (tab && history(tab).canGoBack()) {
    history(tab).goBack();
  }
});

ipcMain.handle("browser:forward", event => {
  if (!isTrusted(event)) return false;

  const tab = getActiveTab();
  if (tab && history(tab).canGoForward()) {
    history(tab).goForward();
  }
});

ipcMain.handle("browser:reload", event => {
  if (!isTrusted(event)) return false;

  getActiveTab()?.view.webContents.reload();
});

/* ---------- معلومات الجهاز والمستخدم ---------- */
ipcMain.handle("sys:info", () => {
  const os = require("os");
  let user = "—";
  try { user = os.userInfo().username || "—"; } catch (e) {}
  return {
    user,
    host: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    appVersion: String(BUILD),
    build: BUILD,
    localRev: LOCAL_REV
  };
});

/* ---------- التحديث التلقائي ---------- */
const BUILD = 104;
const LOCAL_REV = 1;   /* يزيد بس عند تصليح تحت نفس رقم البناء — من غير حرق رقم جديد */
const UPDATE_BASE = "https://raw.githubusercontent.com/abdulrhmansalem87-bot/anjz/main/";
const UPDATE_NAMES = ["main.js", "preload.js", "index.html"];

function appFileMap() {
  return {
    "main.js": path.join(__dirname, "main.js"),
    "preload.js": path.join(__dirname, "preload.js"),
    "index.html": path.join(__dirname, "src", "index.html")
  };
}

function updateDir() {
  return path.join(app.getPath("userData"), "update");
}

function appliedFile() {
  return path.join(app.getPath("userData"), "applied.json");
}

function readApplied() {
  try { return JSON.parse(fs.readFileSync(appliedFile(), "utf8")); } catch (e) { return null; }
}

/* ---------- تشخيص حقيقي: كل رقم هنا من الجهاز نفسه، مفيش حاجة مكتوبة بيدي ---------- */
function fileInfo(p) {
  try {
    const st = fs.statSync(p);
    return { path: p, exists: true, size: st.size, at: st.mtimeMs };
  } catch (e) {
    return { path: p, exists: false, size: 0, at: 0, err: String((e && e.code) || (e && e.message) || e) };
  }
}

/* اختبار كتابة حقيقي: بيكتب ملف ويشيله. لو مقدرش، دي أشهر مشكلة في التحديث */
function writeProbe(dir) {
  try {
    const f = path.join(dir, ".anjz-write-test");
    fs.writeFileSync(f, "ok");
    fs.unlinkSync(f);
    return { ok: true, dir: dir };
  } catch (e) {
    return { ok: false, dir: dir, err: String((e && e.code) || (e && e.message) || e) };
  }
}

/* أي فشل بيتحول لسبب مفهوم — مش كود خطأ */
function describeErr(e) {
  const s = String((e && e.message) || e || "");
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|EHOSTUNREACH/i.test(s)) return { cause: "net", say: "مفيش نت — اتأكد من الاتصال" };
  if (/timeout|ETIMEDOUT|aborted/i.test(s)) return { cause: "timeout", say: "السيرفر مبقاش بيرد — جرّب بعد شوية" };
  if (/HTTP 404/i.test(s)) return { cause: "404", say: "ملف التحديث مش موجود على السيرفر" };
  if (/HTTP 40[13]|HTTP 429/i.test(s)) return { cause: "403", say: "السيرفر رافض الطلبات دلوقتي — استنى دقيقة وجرّب" };
  if (/JSON|Unexpected token|Unexpected end/i.test(s)) return { cause: "json", say: "ملف النسخة اللي نزل مش سليم" };
  if (/^(bad|small) |not js|truncated/i.test(s)) return { cause: "badfile", say: "الملف اللي نزل ناقص أو مش الملف الصح" };
  if (/EACCES|EPERM|EROFS/i.test(s)) return { cause: "write", say: "مش قادر أكتب في مجلد البرنامج — شغّل ANJZ كمسؤول" };
  return { cause: "other", say: s || "خطأ غير معروف" };
}

function diagInfo() {
  const files = appFileMap();
  const ui = fileInfo(files["index.html"]);
  const mj = fileInfo(files["main.js"]);
  const pre = fileInfo(files["preload.js"]);
  return {
    build: BUILD,
    localRev: LOCAL_REV,
    dirname: __dirname,
    userData: app.getPath("userData"),
    ui: ui,
    mainjs: mj,
    preload: pre,
    writeApp: writeProbe(__dirname),
    writeUi: writeProbe(path.dirname(ui.path)),
    lastCheck: srcState.lastCheck || null,
    applyErr: srcState.applyErr || "",
    applied: readApplied(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron || "",
    chrome: process.versions.chrome || "",
    tg: !!String(readCfg().tgChat || "").trim(),
    now: Date.now()
  };
}

function diagText(d) {
  const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.round(n / 1024) + "KB");
  const dt = t => {
    try {
      const x = new Date(t);
      return x.getFullYear() + "-" + ("0" + (x.getMonth() + 1)).slice(-2) + "-" + ("0" + x.getDate()).slice(-2) +
        " " + ("0" + x.getHours()).slice(-2) + ":" + ("0" + x.getMinutes()).slice(-2);
    } catch (e) { return String(t); }
  };
  const lc = d.lastCheck;
  let check = "لسه مفيش فحص";
  if (lc) {
    if (lc.state === "error") check = dt(lc.at) + " — فشل: " + (lc.say || "");
    else if (lc.state === "newer") check = dt(lc.at) + " — فيه أحدث: build " + lc.remote + " rev " + lc.rev;
    else check = dt(lc.at) + " — أنت على الأحدث";
  }
  return [
    "تشخيص ANJZ",
    "build " + d.build + " · rev " + d.localRev,
    "شغّال من: " + d.dirname,
    "بيانات المستخدم: " + d.userData,
    "الواجهة: " + d.ui.path + " — " + (d.ui.exists ? kb(d.ui.size) + " · " + dt(d.ui.at) : "مش موجودة"),
    "main.js: " + (d.mainjs.exists ? kb(d.mainjs.size) + " · " + dt(d.mainjs.at) : "مش موجود"),
    "آخر فحص تحديث: " + check,
    "الكتابة في مجلد البرنامج: " + (d.writeApp.ok ? "شغالة" : "مقفولة — " + (d.writeApp.err || "")),
    "آخر محاولة تحديث: " + (d.applyErr || "مفيش"),
    "النظام: " + d.platform + " " + d.arch + " · Electron " + d.electron + " · Chrome " + d.chrome
  ].join("\n");
}

function writeApplied(version) {
  try { fs.writeFileSync(appliedFile(), JSON.stringify({ version: version, at: Date.now() })); } catch (e) {}
}

function fetchText(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs || 15000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      let d = "";
      res.setEncoding("utf8");
      res.on("data", c => { d += c; });
      res.on("end", () => resolve(d));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

function applyStagedUpdate() {
  const dir = updateDir();
  const ready = path.join(dir, "ready.json");
  srcState.applyErr = "";
  if (!fs.existsSync(ready)) return null;
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(ready, "utf8")); } catch (e) { return null; }
  const files = appFileMap();
  const backupDir = path.join(dir, "backup");
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    Object.keys(files).forEach(k => {
      if (fs.existsSync(files[k])) fs.copyFileSync(files[k], path.join(backupDir, k));
    });
    Object.keys(files).forEach(k => {
      const src = path.join(dir, k);
      if (!fs.existsSync(src)) return;
      const body = fs.readFileSync(src);
      if (body.length < 500) throw new Error("small " + k);
      const want = meta && meta.md5 ? meta.md5[k] : "";
      if (want) {
        const got = crypto.createHash("md5").update(body).digest("hex");
        if (got !== String(want).toLowerCase()) throw new Error("md5 " + k);
      }
      fs.writeFileSync(files[k], body);
    });
    try { fs.unlinkSync(ready); } catch (e) {}
    writeApplied(meta && meta.version);
    srcState.firstLine = { version: (meta && meta.version) || "", rev: (meta && meta.rev) || 0 };
    return (meta && meta.version) || "ok";
  } catch (e) {
    Object.keys(files).forEach(k => {
      try {
        const b = path.join(backupDir, k);
        if (fs.existsSync(b)) fs.copyFileSync(b, files[k]);
      } catch (e2) {}
    });
    srcState.applyErr = describeErr(e).say;
    return null;
  }
}

/* ---------- تثبيت مجلد بيانات المستخدم ----------
   لو البرنامج اتفتح من أيقونة الديسكتوب أو من npm start أو من .bat،
   لازم يقرأ نفس البيانات. لو المجلد الافتراضي فاضي وفيه مجلد تاني
   فيه settings.json، نستخدمه. */
(function pinUserData() {
  try {
    const appData = app.getPath("appData");
    const cur = app.getPath("userData");
    const has = p => { try { return fs.existsSync(path.join(p, "settings.json")); } catch (e) { return false; } };
    if (has(cur)) return;
    const names = ["anjz", "ANJZ", "anjaz", "Anjaz"];
    for (const n of names) {
      const cand = path.join(appData, n);
      if (cand !== cur && has(cand)) { app.setPath("userData", cand); return; }
    }
  } catch (e) {}
})();

const srcState = { remote: null, rev: null, checkedAt: null, err: null, say: "", out: "", where: "", state: "", cause: "", applyErr: "", lastCheck: null, firstLine: null };
/* قرار التحديث: رقم بناء أعلى، أو نفس رقم البناء مع rev أعلى (تصليح بدون حرق رقم) */
function isNewer(remoteVer, remoteRev, localBuild, localRev) {
  const v = Number(remoteVer);
  const r = Number(remoteRev || 0);
  if (!isFinite(v) || v <= 0) return false;
  if (v > localBuild) return true;
  if (v !== localBuild) return false;
  return isFinite(r) && r > Number(localRev || 0);
}
async function checkForUpdate() {
  srcState.checkedAt = Date.now();
  srcState.err = null;
  srcState.cause = "";
  srcState.state = "checking";
  try {
    const raw = await fetchText(UPDATE_BASE + "version.json?t=" + Date.now());
    const meta = JSON.parse(raw);
    const remote = Number(meta && meta.version);
    const remoteRev = Number((meta && meta.rev) || 0);
    srcState.remote = isFinite(remote) ? remote : null;
    srcState.rev = isFinite(remoteRev) ? remoteRev : 0;
    if (!isNewer(remote, remoteRev, BUILD, LOCAL_REV)) { srcState.state = "same"; return; }

    /* كل نسخة في مجلدها — مسار جديد = الكاش مايخدمش نسخة قديمة */
    const sub = String((meta && meta.dir) || "");
    const srcBase = UPDATE_BASE + sub;
    const dir = updateDir();
    fs.mkdirSync(dir, { recursive: true });
    for (const name of UPDATE_NAMES) {
      const body = await fetchText(srcBase + name + "?t=" + Date.now());
      if (!body || body.length < 500) throw new Error("bad " + name);
      if (name === "main.js" && body.indexOf("const BUILD = ") === -1) throw new Error("main.js not js");
      if (name === "index.html" && body.indexOf("</html>") === -1) throw new Error("index.html truncated");
      const wantMd5 = { "main.js": meta.md5_main, "preload.js": meta.md5_preload, "index.html": meta.md5_index }[name];
      if (wantMd5) {
        const gotMd5 = crypto.createHash("md5").update(body).digest("hex");
        if (gotMd5 !== String(wantMd5).toLowerCase()) throw new Error("md5 " + name);
      }
      fs.writeFileSync(path.join(dir, name), body);
    }
    const md5map = {};
    for (const name of UPDATE_NAMES) { try { md5map[name] = crypto.createHash("md5").update(fs.readFileSync(path.join(dir, name))).digest("hex"); } catch (e2) {} }
    fs.writeFileSync(path.join(dir, "ready.json"), JSON.stringify({ version: remote, rev: srcState.rev, from: BUILD, fromRev: LOCAL_REV, at: Date.now(), md5: md5map }));
    srcState.state = "newer";
    if (win && !win.isDestroyed()) win.webContents.send("update:ready", { version: remote });
  } catch (e) {
    try { const dir = updateDir(); for (const name of UPDATE_NAMES) { const p = path.join(dir, name); if (fs.existsSync(p)) fs.unlinkSync(p); } const r = path.join(dir, "ready.json"); if (fs.existsSync(r)) fs.unlinkSync(r); } catch (e2) {}
    const d = describeErr(e);
    srcState.err = d.say;
    srcState.cause = d.cause;
    srcState.state = "error";
  }
  srcState.lastCheck = {
    at: srcState.checkedAt,
    state: srcState.state,
    remote: srcState.remote,
    rev: srcState.rev,
    cause: srcState.cause || "",
    say: srcState.err || ""
  };
}

/* ---------- تحكم الموبايل (تليجرام) ---------- */
let tgTimer = null;
let tgOffset = 0;
let tgBusy = false;

function tgCall(method, payload) {
  return new Promise((resolve, reject) => {
    const key = String(readCfg().tgToken || "").trim();
    if (!key) return reject(new Error("no-token"));
    const body = JSON.stringify(payload || {});
    const req = https.request({
      hostname: "api.telegram.org",
      path: "/bot" + key + "/" + method,
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      timeout: 35000
    }, res => {
      let d = "";
      res.setEncoding("utf8");
      res.on("data", c => { d += c; });
      res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("bad-json")); } });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function tgSend(text) {
  const chat = readCfg().tgChat;
  if (!chat) return;
  try { await tgCall("sendMessage", { chat_id: chat, text: String(text || "").slice(0, 3500), disable_web_page_preview: true }); } catch (e) {}
}

async function tgSendThread(text, convName) {
  const chat = readCfg().tgChat;
  if (!chat) return;
  try {
    const r = await tgCall("sendMessage", { chat_id: chat, text: String(text || "").slice(0, 3500), disable_web_page_preview: true });
    const mid = r && r.result && r.result.message_id;
    if (mid && convName) {
      const c = readCfg();
      c.waThread = c.waThread || {};
      c.waThread[String(mid)] = convName;
      const keys = Object.keys(c.waThread);
      if (keys.length > 200) keys.slice(0, keys.length - 200).forEach(k => delete c.waThread[k]);
      writeCfg(c);
    }
  } catch (e) {}
}

function findRowByNameFn(name) {
  const pane = document.querySelector("#pane-side") || document.body;
  const selectors = [
    '#pane-side [role="row"]',
    '#pane-side [role="listitem"]',
    '[aria-label*="قائمة المحادثات"] [role="row"]',
    '#pane-side [data-testid="cell-frame-container"]',
    '#pane-side > div > div > div > div[role="row"]',
    '#pane-side > div > div > div'
  ];
  let rows = [];
  for (const sel of selectors) {
    let cand = [];
    try { cand = Array.from(pane.querySelectorAll(sel)); } catch (e) { cand = []; }
    const usable = cand.filter(r => {
      const t = (r.innerText || "").trim();
      return t && t.indexOf("\n") !== -1 && t.length < 600;
    });
    if (usable.length) { rows = usable; break; }
  }
  const want = String(name || "").trim();
  for (let i = 0; i < rows.length; i++) {
    const t = (rows[i].innerText || "").trim();
    if (t && t.indexOf(want) !== -1) return { ok: true, i: i, text: t.split("\n").slice(0, 2).join(" | ") };
  }
  return { ok: false, error: "not-found" };
}

function chatHeaderFn() {
  const h = document.querySelector('#main header') || document.querySelector('header');
  return { title: h ? String((h.innerText || "").split("\n")[0] || "").trim() : "" };
}

async function waSendTo(name, text) {
  if (!activeWC()) return { ok: false, error: "no-tab" };
  const found = await runInPage(findRowByNameFn, name);
  if (!found || !found.ok) return { ok: false, error: "not-found" };
  await runInPage(clickRowFn, found.i);
  await sleep(1500 + Math.random() * 1500);
  const hdr = await runInPage(chatHeaderFn);
  if (!hdr || String(hdr.title || "").indexOf(name) === -1) return { ok: false, error: "header-mismatch" };
  await sleep(800 + Math.min(6000, String(text).length * 35));
  return await runInPage(sendMsgFn, text);
}



// ===== حاجز الأمان: أي سكربت بيتولّد لازم يعدّي من هنا قبل ما يتكتب =====
const DANGER_RULES = [
  [/\bformat\s+[a-z]:/i, "تهيئة قرص"],
  [/\bformat-volume\b/i, "تهيئة قرص"],
  [/Remove-Item[^\n]*-Recurse[^\n]*([A-Za-z]:\\\s*($|")|[A-Za-z]:\\\*|\$env:SystemDrive|\$env:USERPROFILE\s*($|")|\$env:WINDIR|\$env:ProgramFiles)/i, "مسح مجلد كامل"],
  [/\bdel\s+\/[fsq][^\n]*[a-z]:\\\\/i, "مسح ملفات النظام"],
  [/\brmdir\s+\/s[^\n]*[a-z]:\\\\/i, "مسح مجلدات النظام"],
  [/vssadmin[^\n]*delete[^\n]*shadows/i, "مسح نسخ الظل"],
  [/wbadmin[^\n]*delete/i, "مسح النسخ الاحتياطية"],
  [/bcdedit/i, "تعديل إقلاع النظام"],
  [/cipher\s+\/w/i, "مسح آمن للقرص"],
  [/wevtutil\s+cl/i, "مسح سجلات النظام"],
  [/Set-MpPreference[^\n]*Disable/i, "تعطيل الحماية"],
  [/netsh[^\n]*firewall[^\n]*(disable|off)/i, "تعطيل الفايروول"],
  [/-EncodedCommand\b/i, "أمر مشفّر مخفي"],
  [/DownloadString|DownloadFile|Invoke-WebRequest[^\n]*\|\s*(iex|Invoke-Expression)/i, "تنزيل وتشغيل كود من النت"],
  [/\bIEX\b|Invoke-Expression/i, "تشغيل كود من نص"],
  [/bitsadmin|\bcertutil[^\n]*-urlcache/i, "تنزيل مخفي"],
  [/reg\s+add[^\n]*(CurrentVersion\\Run|Winlogon)/i, "تعديل تشغيل تلقائي"],
  [/schtasks[^\n]*\/create[^\n]*\/ru\s+(system|SYSTEM)/i, "مهمة بصلاحيات النظام"],
  [/Get-Credential|ConvertTo-SecureString[^\n]*-AsPlainText/i, "سحب كلمات سر"],
  [/Get-Clipboard[^\n]*(password|pass|كلمة)/i, "قراءة الحافظة"],
  [/keylog|GetAsyncKeyState|SetWindowsHookEx/i, "تسجيل لوحة المفاتيح"],
  [/New-Object[^\n]*Net\.Mail|Send-MailMessage/i, "إرسال بريد من الجهاز"],
  [/\bStart-Process[^\n]*(powershell|cmd)[^\n]*-Verb\s+RunAs/i, "تشغيل بصلاحيات مدير"],
  [/[a-z0-9]{25,}\s*[|:]\s*[a-z0-9]{25,}/i, "بيانات محفظة مشفّرة"],
  [/wallet\.dat|Exodus\\\\|Electrum/i, "ملفات محافظ رقمية"]
];

function dangerCheck(code) {
  const txt = String(code || "");
  const hits = [];
  for (const [re, label] of DANGER_RULES) {
    if (re.test(txt)) hits.push(label);
  }
  return hits;
}

function auditLog(line) {
  try {
    const f = path.join(app.getPath("userData"), "anjz-files.log");
    fs.appendFileSync(f, new Date().toISOString() + "  " + line + "\n", "utf8");
  } catch (e) {}
}

// ===== ANJZ files arm: generate a local script that does what the browser cannot =====
function anjzFilesDir() {
  let base = "";
  try { base = app.getPath("desktop"); } catch (e) { base = ""; }
  if (!base) { try { base = app.getPath("documents"); } catch (e) { base = process.cwd(); } }
  const d = path.join(base, "ANJZ-files");
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
  return d;
}

function anjzSlug(s) {
  const t = String(s || "").trim().replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, "-");
  return (t.slice(0, 40) || "script").replace(/^-+|-+$/g, "");
}

async function aiGenScript(request) {
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const sys = [
    "أنت مولّد سكربتات PowerShell لويندوز ١٠/١١.",
    "المستخدم بيوصف حاجة عايز يعملها على جهازه، وأنت تكتب سكربت واحد ينفذها.",
    "قواعد صارمة:",
    "1) رد بالسكربت بس. مفيش شرح. مفيش علامات ```.",
    "2) أول سطر لازم يكون بالظبط: # ANJZ: <وصف قصير بالعربي في سطر واحد>",
    "3) السكربت يشتغل من غير أي مكاتب خارجية.",
    "4) أي مسار فيه مسافات يتحط بين علامتي تنصيص.",
    "5) ممنوع أي أمر يمسح أو يعدل ملفات المستخدم من غير ما يطبع تحذير ويسأل Read-Host للتأكيد.",
    "6) ممنوع تنزيل أو تثبيت برنامج من غير تأكيد صريح.",
    "7) في آخر السكربت اطبع رسالة عربية فيها النتيجة، وبعدها: Read-Host \"دوس Enter للخروج\"",
    "8) متستخدمش Write-Host بألوان أو رموز غريبة. عربي بسيط."
  ].join("\n");
  const prompt = sys + "\n\nطلب المستخدم:\n" + String(request || "").slice(0, 3000);
  let lastErr = "";
  for (const m of await pickModels(key)) {
    try {
      const r = await geminiCall(m, key, prompt, 60000, 4000);
      if (r && r.ok && r.text) {
        let code = String(r.text);
        code = code.replace(/^```[a-zA-Z]*\s*/m, "").replace(/```\s*$/m, "").trim();
        const lines = code.split(/\r?\n/);
        let title = "";
        if (/^#\s*ANJZ\s*:/.test(lines[0] || "")) { title = lines[0].replace(/^#\s*ANJZ\s*:\s*/, "").trim(); }
        else { lines.unshift("# ANJZ: " + String(request || "").slice(0, 60)); title = String(request || "").slice(0, 60); }
        return { ok: true, title: title, code: lines.join("\n") };
      }
      lastErr = (r && r.error) || "empty";
    } catch (err) {
      lastErr = String((err && err.message) || err);
      if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|403/i.test(lastErr)) break;
    }
  }
  return { ok: false, error: lastErr || "unknown" };
}

async function makeLocalFile(request) {
  const req = String(request || "").trim();
  if (!req) return { ok: false, error: "empty" };
  const g = await aiGenScript(req);
  if (!g.ok) return g;
  const hits = dangerCheck(g.code);
  if (hits.length) {
    auditLog("BLOCKED  " + req.slice(0, 120) + "  -> " + hits.join(" · "));
    return { ok: false, error: "blocked", blocked: hits };
  }
  const dir = anjzFilesDir();
  const d = new Date();
  const p2 = n => String(n).padStart(2, "0");
  const stamp = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + "-" + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  const slug = "anjz-" + stamp;
  const ps1 = path.join(dir, slug + ".ps1");
  const bat = path.join(dir, slug + ".bat");
  try {
    fs.writeFileSync(ps1, "\ufeff" + "# " + ANJZ_STAMP + "\n" + g.code + "\n", "utf8");
    fs.writeFileSync(bat, [
      "@echo off",
      "chcp 65001 >nul",
      "title " + slug,
      'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0' + slug + '.ps1"',
      "echo.",
      "pause"
    ].join("\r\n") + "\r\n", "utf8");
  } catch (e) {
    return { ok: false, error: "write: " + String((e && e.message) || e) };
  }
  auditLog("WROTE    " + slug + "  <- " + req.slice(0, 160));
  return { ok: true, title: g.title, dir: dir, bat: bat, ps1: ps1, code: g.code };
}

async function tgHandle(text) {
  const parts = text.split(/\s+/);
  const cmd = (parts[0] || "").replace(/^\//, "");
  const rest = text.slice((parts[0] || "").length).trim();

  if (cmd === "مفتاح" || cmd === "key") {
    const k = rest.trim();
    if (k.length < 20) { await tgSend("المفتاح قصير — ابعت: مفتاح <المفتاح كامل>"); return; }
    const c = readCfg(); c.geminiKey = k; writeCfg(c);
    await tgSend("اتحفظ المفتاح. اختبره دلوقتي بـ: جرب");
    return;
  }
  if (cmd === "اسأل" || cmd === "ask") {
    const q = rest.trim();
    if (!q) { await tgSend("اكتب السؤال بعد كلمة اسأل."); return; }
    await tgSend("بفتح جيميني وبكتب السؤال...");
    const r = await aiWebAsk("https://gemini.google.com/app", q, 120000);
    await tgSend(r && r.ok ? String(r.text).slice(0, 3000) : ("مقدرتش أقرا الرد: " + (r && r.error ? r.error : "?")));
    return;
  }
  if (cmd === "ملف" || cmd === "file" || cmd === "سكربت") {
    const req = rest.trim();
    if (!req) { await tgSend("اكتب اللي عايزه بعد كلمة ملف.\nمثال: ملف اعمل نسخة احتياطية من مجلد المستندات"); return; }
    await tgSend("بكتب الملف...");
    const r = await makeLocalFile(req);
    if (!r.ok) {
      if (r.error === "blocked") {
        await tgSend("مش هعمل الملف ده. فيه حاجة ممنوعة: " + (r.blocked || []).join(" · ") + "\nلو الطلب مش كده، اكتبه بطريقة تانية.");
        return;
      }
      await tgSend("مقدرتش أعمل الملف: " + (r.error === "no-key" ? "مفيش مفتاح. ابعت: مفتاح <المفتاح>" : r.error));
      return;
    }
    try { await shell.openPath(r.dir); } catch (e) {}
    await tgSend("الملف جاهز: " + r.title + "\n\n" + r.bat + "\n\nفتحتلك الفولدر. دوس دبل كليك على ملف الـbat وهو هيشتغل.");
    return;
  }
  if (cmd === "جرب" || cmd === "test") {
    if (!String(readCfg().geminiKey || "").trim()) { await tgSend("مفيش مفتاح. ابعت: مفتاح <المفتاح>"); return; }
    const r = await waAiReply("السلام عليكم، عايز أعرف سعر العربية الكورولا ٢٠٢٠ عندكم؟", { biz: "معرض عربيات" }, null);
    await tgSend(r ? ("رد الموديل:\n\n" + r) : "المفتاح مش شغال أو الموديل مش متاح. هات المفتاح تاني.");
    return;
  }

  if (cmd === "start" || cmd === "اهلا" || cmd === "أهلا") {
    await tgSend("أنجز متصل.\n\nالأوامر:\nحالة\nشغل <اسم المهمة>\nوقف <اسم المهمة>\nافحص\nردود\nملف <اللي عايزه>");
    return;
  }
  if (cmd === "status" || cmd === "حالة") {
    const on = tasks.filter(t => t.on);
    const lines = on.map(t => "• " + t.name);
    await tgSend("المهام الشغالة: " + on.length + (lines.length ? "\n" + lines.join("\n") : "\nمفيش مهمة شغالة."));
    return;
  }
  if (cmd === "افحص" || cmd === "scan") {
    try {
      const sc = await runInPage(pageScanFn);
      const pl = sc.platform === "messenger" ? "ماسنجر" : (sc.platform === "whatsapp" ? "واتساب" : "الصفحة");
    await tgSend((sc.chipTotal || sc.unreadMsgs) + " رسالة في " + sc.unreadChats + " محادثة (" + pl + ")");
    } catch (e) {
      await tgSend("مقدرتش أقرا الصفحة: " + String(e && e.message ? e.message : e));
    }
    return;
  }
  if (cmd === "ردود" || cmd === "log") {
    const rows = taskLog.slice(0, 8).map(r => {
      let tm = "";
      try { tm = new Date(r.ts).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }); } catch (e) {}
      return tm + " · " + r.text;
    });
    await tgSend(rows.length ? rows.join("\n") : "مفيش تنفيذ لسه.");
    return;
  }
  if (cmd === "شغل" || cmd === "وقف") {
    const t = tasks.find(x => x.name.includes(rest) || x.id === rest);
    if (!t) { await tgSend("مفيش مهمة بالاسم ده."); return; }
    t.on = (cmd === "شغل");
    saveTasks();
    await tgSend((t.on ? "شغلت: " : "وقفت: ") + t.name);
    return;
  }
  await tgSend("مش فاهم الأمر.\nاكتب: حالة · شغل <اسم> · وقف <اسم> · افحص · ردود");
}

async function tgLoop() {
  if (tgBusy) return;
  const cfg = readCfg();
  if (!cfg.tgToken) return;
  tgBusy = true;
  try {
    const r = await tgCall("getUpdates", { offset: tgOffset, timeout: 0, allowed_updates: ["message"] });
    const ups = (r && r.result) || [];
    for (const u of ups) {
      if (u.update_id >= tgOffset) tgOffset = u.update_id + 1;
      const m = u.message;
      if (!m || !m.text || !m.chat) continue;
      const from = m.chat.id;
      const now = readCfg();
      if (!now.tgChat) {
        const code = String(now.tgPair || "");
        if (!code || String(m.text).indexOf(code) === -1) continue;
        now.tgChat = from;
        writeCfg(now);
        await tgSend("تم الربط. اكتب: حالة · شغل <اسم> · وقف <اسم> · افحص · ردود");
        continue;
      }
      if (String(from) !== String(now.tgChat)) continue;
      if (m.reply_to_message && m.reply_to_message.message_id) {
        const key = (readCfg().waThread || {})[String(m.reply_to_message.message_id)];
        if (key) {
          const r = await waSendTo(key, String(m.text || "").trim());
          await tgSend(r && r.ok ? ("اتبعت لـ " + key) : ("مقدرتش أبعت: " + (r && r.error ? r.error : "?")));
          continue;
        }
      }
      await tgHandle(String(m.text || "").trim());
    }
  } catch (e) {}
  tgBusy = false;
}

function startTg() {
  if (tgTimer) clearInterval(tgTimer);
  tgTimer = setInterval(() => { tgLoop().catch(() => {}); }, 4000);
}

ipcMain.handle("tg:get", () => {
  const c = readCfg();
  return { hasToken: !!String(c.tgToken || "").trim(), linked: !!c.tgChat, chat: c.tgChat || null, pair: c.tgPair || null };
});

ipcMain.handle("tg:set", (event, token) => {
  const c = readCfg();
  c.tgToken = String(token || "").trim();
  if (!c.tgToken) { c.tgChat = null; c.tgPair = null; }
  else if (!c.tgPair) c.tgPair = String(Math.floor(1000 + Math.random() * 9000));
  const ok = writeCfg(c);
  tgOffset = 0;
  return { ok, pair: c.tgPair || null };
});

ipcMain.handle("tg:test", async () => {
  try { const r = await tgCall("getMe", {}); return { ok: !!(r && r.ok), name: (r && r.result && r.result.username) || "" }; }
  catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
});

/* ---------- محرك المهام ---------- */
const TASK_KINDS = ["wa_watch", "wa_reply", "fb_post"];

let tasks = [];
let taskLog = [];
let sentLog = [];
let blocked = [];
let taskTimer = null;

function tasksFile() {
  return path.join(app.getPath("userData"), "tasks.json");
}

function loadTasks() {
  try {
    const j = JSON.parse(fs.readFileSync(tasksFile(), "utf8"));
    tasks = Array.isArray(j.tasks) ? j.tasks : [];
    sentLog = Array.isArray(j.sent) ? j.sent : [];
    blocked = Array.isArray(j.blocked) ? j.blocked : [];
  } catch (e) { tasks = []; sentLog = []; blocked = []; }
}

function saveTasks() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(tasksFile(), JSON.stringify({ tasks, sent: sentLog.slice(0, 300), blocked }, null, 2));
  } catch (e) {}
}

function logAction(taskId, text) {
  const row = { ts: Date.now(), taskId, text };
  taskLog.unshift(row);
  if (taskLog.length > 300) taskLog.length = 300;
  if (win && !win.isDestroyed()) win.webContents.send("tasks:log", row);
  return row;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function activeWC() {
  const t = tabs.find(x => x.id === activeTabId);
  return t && t.view ? t.view.webContents : null;
}

async function runInPage(fn, arg) {
  const wc = activeWC();
  if (!wc) throw new Error("no-tab");
  const code = "(" + fn.toString() + ")(" + JSON.stringify(arg === undefined ? null : arg) + ")";
  return await wc.executeJavaScript(code, true);
}

/* الدوال دي بتتحول لنص وتتنفذ جوه الصفحة نفسها */
function platformOf(u) {
  const url = String(u || "");
  if (/whatsapp\.com/i.test(url)) return "whatsapp";
  if (/messenger\.com|facebook\.com\/messages/i.test(url)) return "messenger";
  if (/web\.telegram\.org/i.test(url)) return "telegram";
  if (/instagram\.com\/direct/i.test(url)) return "instagram";
  return "unknown";
}

function pageScanFn() {
  const AR = "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669";
  const ar2en = v => String(v || "").replace(/[\u0660-\u0669]/g, d => String(AR.indexOf(d)));
  const num = v => parseInt(ar2en(v).replace(/[^0-9]/g, ""), 10) || 0;
  const JUNK = /^(غير مقروء|مؤرشفة|Archived|المجموعات|المفضلة|الكل|رسالة|رسائل|رسالتان|Unread|Requests|Spam|Groups|Favourites|All|مؤرشف)\b/i;

  const url = location.href;
  const platform = /whatsapp\.com/i.test(url) ? "whatsapp"
    : (/messenger\.com|facebook\.com\/messages/i.test(url) ? "messenger"
    : (/web\.telegram\.org/i.test(url) ? "telegram"
    : (/instagram\.com\/direct/i.test(url) ? "instagram" : "unknown")));

  const items = [];
  const seen = new Set();
  let unreadChats = 0, unreadMsgs = 0, chipTotal = 0, usedSelector = "";
  let diagCounts = {};

  function unreadOf(row) {
    let best = 0;
    const labelled = row.querySelectorAll("[aria-label]");
    for (const e of labelled) {
      const al = e.getAttribute("aria-label") || "";
      if (!/غير مقروء|غير مقروءة|unread/i.test(al)) continue;
      const n = num(al);
      if (n > best) best = n;
    }
    if (best > 0) return best;
    const badge = row.querySelector('[data-testid="icon-unread-count"]');
    if (badge) return num(badge.innerText) || 1;
    return 0;
  }

  function nameOf(row, raw) {
    const t = row.querySelector("[title]");
    const tv = t ? String(t.getAttribute("title") || "").trim() : "";
    if (tv) return tv;
    const lines = String(raw || "").split("\n").map(x => x.trim()).filter(Boolean);
    const first = lines[0] || "";
    let cut = first
      .replace(/\s*[\u0660-\u06690-9]{1,2}[:\u066B.][\u0660-\u06690-9]{2}\s*(ص|م|AM|PM)?\s*$/i, "")
      .replace(/\s*(أمس|امبارح|اليوم|الأحد|الاثنين|الإثنين|الثلاثاء|الأربعاء|الخميس|الجمعة|السبت)\s*$/, "")
      .replace(/\s*[\u0660-\u06690-9]{1,2}[\/\u066B][\u0660-\u06690-9]{1,2}[\/\u066B][\u0660-\u06690-9]{2,4}\s*$/, "")
      .trim();
    return cut || first;
  }

  function push(name, n, raw, idx) {
    const nm = String(name || "").trim();
    if (!nm || JUNK.test(nm) || seen.has(nm)) return;
    seen.add(nm);
    const lines = String(raw || "").split("\n");
    const looksGroup = /^[^:\n]{2,24}:\s/.test((lines[1] || "").trim());
    if (n > 0) { unreadChats++; unreadMsgs += n; }
    items.push({ name: nm, unread: n, looksGroup: looksGroup, i: idx, text: lines.slice(0, 3).join(" | ") });
  }

  if (platform === "whatsapp") {
    const pane = document.querySelector("#pane-side") || document.body;
    const selectors = [
      '#pane-side [role="row"]',
      '#pane-side [role="listitem"]',
      '[aria-label*="قائمة المحادثات"] [role="row"]',
      '#pane-side [data-testid="cell-frame-container"]',
      '#pane-side > div > div > div > div[role="row"]',
      '#pane-side > div > div > div'
    ];
    let rows = [];
    for (const sel of selectors) {
      let cand = [];
      try { cand = Array.from(pane.querySelectorAll(sel)); } catch (e) { cand = []; }
      const usable = cand.filter(r => {
        const t = (r.innerText || "").trim();
        return t && t.indexOf("\n") !== -1 && t.length < 600;
      });
      diagCounts[sel] = { all: cand.length, usable: usable.length };
      if (!rows.length && usable.length) { rows = usable; usedSelector = sel; }
    }
    /* لو كل المحددات فشلت: دور على الشكل مش على الأسماء */
    if (!rows.length) {
      let bestKids = null, bestCount = 0;
      try {
        const nodes = [pane].concat(Array.from(pane.querySelectorAll("*")));
        for (let i = 0; i < nodes.length && i < 4000; i++) {
          const el = nodes[i];
          if (el.children.length < 3 || el.children.length > 200) continue;
          const kids = Array.from(el.children).filter(k => (k.innerText || "").trim().length > 0);
          if (kids.length < 3 || kids.length <= bestCount) continue;
          const tag = kids[0].tagName;
          if (!kids.every(k => k.tagName === tag)) continue;
          const twoLine = kids.filter(k => ((k.innerText || "").trim().split("\n").length) >= 2).length;
          if (twoLine < Math.ceil(kids.length * 0.6)) continue;
          bestKids = kids; bestCount = kids.length;
        }
      } catch (e) {}
      if (bestKids && bestCount >= 3) { rows = bestKids; usedSelector = "structural:" + bestCount; }
    }
    rows.forEach((r, idx) => {
      const raw = (r.innerText || "").trim();
      if (!raw) return;
      push(nameOf(r, raw), unreadOf(r), raw, idx);
    });

    const chips = Array.from(document.querySelectorAll('button, div[role="button"], span'));
    for (const c of chips) {
      const t = (c.innerText || "").trim();
      if (!t || t.length > 40 || !/غير مقروء/.test(t)) continue;
      const v = num(t);
      if (v > 0) { chipTotal = v; break; }
    }
  } else if (platform === "messenger") {
    const pane = document.querySelector('[aria-label="Chats"]') || document.querySelector('[aria-label="المحادثات"]') || document.querySelector('div[role="navigation"]') || document;
    let rows = Array.from(pane.querySelectorAll('div[role="listitem"], a[href*="/messages/t/"]'));
    if (!rows.length) rows = Array.from(pane.querySelectorAll('div[role="gridcell"], li'));
    rows.forEach((r, idx) => {
      const raw = (r.innerText || "").trim();
      if (!raw) return;
      const lines = raw.split("\n").filter(Boolean);
      if (!lines.length) return;
      push(lines[0].trim(), unreadOf(r), raw, idx);
    });
  } else {
    const rows = Array.from(document.querySelectorAll('div[role="listitem"], li[role="listitem"]'));
    rows.forEach(r => {
      const raw = (r.innerText || "").trim();
      if (!raw) return;
      push((raw.split("\n").filter(Boolean)[0] || ""), unreadOf(r) || 0, raw);
    });
  }

  items.sort((a, b) => (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0));

  const diag = (platform === "whatsapp") ? {
    url: url, ready: String(document.readyState || ""), title: String(document.title || ""),
    paneSide: !!document.querySelector("#pane-side"),
    listRows: (function () { try { return document.querySelectorAll('#pane-side [role="row"], #pane-side [role="listitem"]').length; } catch (e) { return -1; } })(),
    selectors: diagCounts,
    login: !!document.querySelector('#pane-side') ? "in" : (document.body.innerText.indexOf("QR") !== -1 || document.querySelector('[data-ref]') ? "qr" : "unknown")
  } : null;

  return {
    url: url, platform: platform, title: document.title,
    chats: items.length, unreadChats: unreadChats, unreadMsgs: unreadMsgs,
    chipTotal: chipTotal, items: items, total: items.length,
    selector: usedSelector, diag: diag
  };
}

function readChatFn() {
  const cands = [
    '#main [data-testid="conversation-panel-messages"]',
    "#main",
    'div[role="main"]',
    '[aria-label="Messages"]',
    '[aria-label="الرسائل"]'
  ];
  let pane = null;
  for (const c of cands) {
    const el = document.querySelector(c);
    if (el && (el.innerText || "").trim().length > 0) { pane = el; break; }
  }
  if (!pane) return { ok: false, error: "no-panel" };
  const rows = Array.from(pane.querySelectorAll('div[role="row"]'));
  const out = [];
  rows.slice(-16).forEach(function (r) {
    const t = (r.innerText || "").trim();
    if (!t) return;
    const outgoing = !!r.querySelector('[data-testid="msg-out"]') || !!r.querySelector(".message-out");
    out.push((outgoing ? "أنا: " : "هو: ") + t.split("\n").slice(0, 4).join(" ").slice(0, 220));
  });
  const hdr = document.querySelector("#main header") || document.querySelector('div[role="main"] h2') || document.querySelector('div[role="main"] h1');
  const title = hdr ? String((hdr.innerText || "").split("\n")[0] || "").trim() : "";
  return { ok: true, title: title, messages: out };
}

/* كان مستخدم في ٣ أماكن ومتعرفش خالص — ده اللي كان بيكسر الرد */
/* خريطة الصفحة اللي بتتبعت للعقل لما المحدّدات تفشل */
function pageRowsMapFn() {
  const pane = document.querySelector("#pane-side") || document.body;
  const selectors = [
    '#pane-side [role="row"]',
    '#pane-side [role="listitem"]',
    '[aria-label*="قائمة المحادثات"] [role="row"]',
    '#pane-side [data-testid="cell-frame-container"]',
    '#pane-side > div > div > div > div[role="row"]',
    '#pane-side > div > div > div'
  ];
  let rows = [];
  for (const sel of selectors) {
    let cand = [];
    try { cand = Array.from(pane.querySelectorAll(sel)); } catch (e) { cand = []; }
    const usable = cand.filter(r => {
      const t = (r.innerText || "").trim();
      return t && t.indexOf("\n") !== -1 && t.length < 600;
    });
    if (usable.length) { rows = usable; break; }
  }
  return rows.slice(0, 40).map((r, i) => {
    const lines = String(r.innerText || "").split("\n").map(x => x.trim()).filter(Boolean);
    return { i: i, name: lines[0] || "", preview: (lines[1] || "").slice(0, 50) };
  });
}

function pageInputsMapFn() {
  const els = Array.from(document.querySelectorAll('[contenteditable="true"], textarea, [role="textbox"]'));
  return els.slice(0, 30).map((el, i) => ({
    i: i,
    tag: String(el.tagName || "").toLowerCase(),
    role: el.getAttribute("role") || "",
    aria: (el.getAttribute("aria-label") || "").slice(0, 60),
    ph: (el.getAttribute("data-placeholder") || el.getAttribute("placeholder") || "").slice(0, 60),
    tab: el.getAttribute("data-tab") || "",
    inMain: !!el.closest("#main"),
    inFooter: !!el.closest("footer")
  }));
}

function typeIntoFn(arg) {
  const els = Array.from(document.querySelectorAll('[contenteditable="true"], textarea, [role="textbox"]'));
  const el = els[arg.i];
  if (!el) return { ok: false, error: "no-el" };
  try { el.focus(); } catch (e) {}
  try {
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      el.value = arg.text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      document.execCommand("insertText", false, arg.text);
    }
  } catch (e) { return { ok: false, error: "type-failed" }; }
  const typed = String(el.innerText || el.value || "").trim();
  if (!typed) return { ok: false, error: "empty" };
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  return { ok: true, typed: typed.slice(0, 160) };
}

function clickRowFn(i) {
  const pane = document.querySelector("#pane-side") || document.body;
  const selectors = [
    '#pane-side [role="row"]',
    '#pane-side [role="listitem"]',
    '[aria-label*="قائمة المحادثات"] [role="row"]',
    '#pane-side [data-testid="cell-frame-container"]',
    '#pane-side > div > div > div > div[role="row"]',
    '#pane-side > div > div > div'
  ];
  let rows = [];
  for (const sel of selectors) {
    let cand = [];
    try { cand = Array.from(pane.querySelectorAll(sel)); } catch (e) { cand = []; }
    const usable = cand.filter(r => {
      const t = (r.innerText || "").trim();
      return t && t.indexOf("\n") !== -1 && t.length < 600;
    });
    if (usable.length) { rows = usable; break; }
  }
  const row = rows[i];
  if (!row) return { ok: false, error: "no-row" };
  try { row.scrollIntoView({ block: "center" }); } catch (e) {}
  const target = row.querySelector('[role="gridcell"]') || row.querySelector('[title]') || row;
  try { target.click(); } catch (e) { return { ok: false, error: "click-failed" }; }
  return { ok: true };
}

function sendMsgFn(text) {
  const el = document.querySelector('#main footer div[contenteditable="true"]')
    || document.querySelector('#main div[contenteditable="true"][data-tab]')
    || document.querySelector('footer div[contenteditable="true"]')
    || document.querySelector('#main div[contenteditable="true"]')
    || document.querySelector('div[contenteditable="true"][data-tab]')
    || document.querySelector('div[contenteditable="true"]');
  if (!el) return { ok: false, error: "no-composer" };
  el.focus();
  document.execCommand("insertText", false, text);
  const typed = (el.innerText || "").trim();
  if (!typed) return { ok: false, error: "type-failed" };
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  return { ok: true, typed: typed.slice(0, 160) };
}

/* ---------- الوكيل اللي بيتصرف في الصفحة ---------- */

async function runInWc(wc, fn, arg) {
  if (!wc) throw new Error("no-wc");
  const code = "(" + fn.toString() + ")(" + JSON.stringify(arg === undefined ? null : arg) + ")";
  return await wc.executeJavaScript(code, true);
}

function waitLoad(wc, ms) {
  return new Promise(res => {
    let done = false;
    const fin = () => { if (!done) { done = true; clearTimeout(t); res(true); } };
    const t = setTimeout(fin, ms || 30000);
    try {
      wc.once("did-finish-load", fin);
      wc.once("did-fail-load", fin);
      if (!wc.isLoading()) setTimeout(fin, 800);
    } catch (e) { fin(); }
  });
}

function webTypeFn(arg) {
  const el = document.querySelector('div[contenteditable="true"], textarea, [contenteditable="true"]');
  if (!el) return { ok: false, error: "no-input" };
  const before = String(document.body.innerText || "").length;
  el.focus();
  try {
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      el.value = arg.text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      document.execCommand("insertText", false, arg.text);
    }
  } catch (e) { return { ok: false, error: "type-failed" }; }
  try {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
  } catch (e) {}
  return { ok: true, before: before };
}

function webReadFn() {
  const sels = ['[data-message-author-role="assistant"]', 'model-response', 'message-content', '.markdown', 'article', 'main'];
  let best = "";
  for (const sel of sels) {
    const nodes = Array.from(document.querySelectorAll(sel));
    for (const n of nodes) {
      const t = String(n.innerText || "").trim();
      if (t.length > best.length) best = t;
    }
    if (best.length > 200) break;
  }
  if (!best) best = String(document.body.innerText || "").trim();
  return { ok: true, text: best.slice(0, 20000), len: String(document.body.innerText || "").length };
}

async function aiWebAsk(url, prompt, maxMs) {
  const tab = await createTab(url, activeWorkspaceId);
  const wc = tab.view.webContents;
  await waitLoad(wc, 30000);
  await sleep(2500 + Math.random() * 2000);
  const typed = await runInWc(wc, webTypeFn, { text: String(prompt || "") });
  if (!typed || !typed.ok) return { ok: false, error: typed && typed.error ? typed.error : "type-failed" };
  const start = Date.now();
  const limit = maxMs || 90000;
  let best = "";
  let stable = 0;
  let lastLen = typed.before || 0;
  while (Date.now() - start < limit) {
    await sleep(3000);
    let r = null;
    try { r = await runInWc(wc, webReadFn); } catch (e) { r = null; }
    if (!r || !r.ok) continue;
    const grew = r.len > (typed.before || 0) + 60;
    if (grew) {
      if (r.text.length > best.length) best = r.text;
      if (r.len === lastLen) { stable++; } else { stable = 0; lastLen = r.len; }
      if (stable >= 2 && best.length > 80) break;
    }
  }
  return { ok: !!best, text: best, url: url };
}

function waHistGet(chat) {
  const c = readCfg();
  const h = (c.waHist && c.waHist[String(chat || "")]) || [];
  return Array.isArray(h) ? h : [];
}

function waHistPush(chat, who, text) {
  const name = String(chat || "").trim();
  if (!name) return;
  const c = readCfg();
  c.waHist = c.waHist || {};
  const h = Array.isArray(c.waHist[name]) ? c.waHist[name] : [];
  h.push({ w: who, t: String(text || "").slice(0, 500), ts: Date.now() });
  c.waHist[name] = h.slice(-14);
  const keys = Object.keys(c.waHist);
  if (keys.length > 200) keys.slice(0, keys.length - 200).forEach(k => delete c.waHist[k]);
  writeCfg(c);
}

async function waAiReply(rowText, task, w, chatName) {
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return null;

  const b = (task && task.brief) || {};
  const biz = String(b.biz || (task && task.biz) || (w && w.name) || "").trim();
  const goal = String(b.goal || (task && task.goal) || "").trim();

  const hist = waHistGet(chatName);
  const histBlock = hist.length
    ? "سياق المحادثة (الأقدم الأول):\n" + hist.map(x => (x.w === "a" ? "إنت: " : "العميل: ") + x.t).join("\n") + "\n\n"
    : "";

  const facts = [];
  if (biz) facts.push("الشغل: " + biz);
  if (b.services) facts.push("الخدمات والأسعار:\n" + b.services);
  if (b.hours) facts.push("المواعيد المتاحة: " + b.hours);
  if (b.address) facts.push("العنوان: " + b.address);
  if (b.replyHours) facts.push("أوقات الرد: " + b.replyHours);
  if (b.banned) facts.push("ممنوع تمامًا:\n" + b.banned);
  const wsIdBank = (task && task.workspaceId) || (w && w.id) || activeWorkspaceId || "default";
  const bnkText = bankText(wsIdBank);
  if (bnkText) facts.push("بنك الإجابات — المصدر الوحيد المسموح:\n" + bnkText);

  const rules = [
    "أنت المسؤول عن الرد على عملاء " + (biz || "نشاط تجاري") + " على واتساب، وبتتكلم كأنك موظف من الشركة.",
    goal ? "الهدف من كل محادثة: " + goal + ". كل رد لازم يقرّب العميل خطوة ناحية الهدف." : "الهدف: تحرّك المحادثة خطوة ناحية الحجز.",
    "ملف الشغل — ده كل اللي تعرفه، ومتقولش أي رقم أو معلومة مش موجودة فيه:",
    facts.join("\n") || "(مفيش تفاصيل)",
    "قواعد:",
    "1) رد واحد قصير بالعامية المصرية، ٢-٣ سطور كتير. بشر طبيعي، مش روبوت.",
    "2) لو العميل قال تحية أو كلام عادي، رد عليها طبيعي وبعدها حرّك ناحية الهدف.",
    "3) لو خرج عن الموضوع: اعترف بسطر قصير وارجع للهدف في نفس الرد.",
    "4) لو في سياق سابق، كمّل من عنده — متسألش عن حاجة اتقالت.",
    "5) سؤال واحد بس، وبس لو محتاج معلومة ناقصة.",
    "6) لو الرسالة فيها حاجة مش في ملف الشغل ومش تقدر ترد عليها بثقة، متخمّنش ومتقولش «مش عارف» للعميل. رد بالشكل ده بالظبط:",
    "[[ASK]] السؤال اللي عايز تسأله لصاحب الشغل",
    "7) متقولش إنك بوت. متوعدش بحاجة مش في ملف الشغل. مفيش مقدمات ولا اعتذار طويل.",
    "8) أي رقم أو سعر أو ميعاد تكتبه لازم يكون موجود حرفيًا في بنك الإجابات. لو محتاج رقم مش موجود، استعمل [[ASK]] بدل ما تخمّن.",
    "9) لو بنك الإجابات فاضي أو مش مغطي السؤال، استعمل [[ASK]] — ممنوع أي رد من دماغك."
  ].join("\n");

  const prompt = rules + "\n\n" + histBlock + "رسالة العميل الآن: " + String(rowText || "").slice(0, 600) + "\n\nاكتب الرد بس.";

  for (const m of await pickModels(key)) {
    try {
      const r = await geminiCall(m, key, prompt, 25000);
      if (r && r.ok && r.text) {
        return String(r.text).replace(/^[\s"'«»]+|[\s"'«»]+$/g, "").slice(0, 600);
      }
    } catch (e) { continue; }
  }
  return null;
}

async function runTaskOnce(task) {
  if (!task) return;
  if (!activeWC()) return;
  const wsId = task.workspaceId || activeWorkspaceId;
  const w = workspaces.find(x => x.id === wsId);
  if (!w || w.access !== "full") {
    logAction(task.id, "متوقفة: إذن المساحة «قراءة بس» — خليها «قراءة وتنفيذ»");
    return;
  }
  if (task.kind === "wa_watch" || task.kind === "wa_reply") {
    const scan = await runInPage(pageScanFn);
    if (!scan || !scan.items) return;
    const plat = scan.platform || "unknown";
    if (plat !== "whatsapp" && plat !== "messenger") {
      logAction(task.id, "الصفحة المفتوحة مش محادثات — افتح واتساب أو ماسنجر الأول");
      return;
    }
    if (plat !== "whatsapp") {
      logAction(task.id, "الإرسال مقفول على " + plat + " — قراءة بس لحد ما يتجرب على حساب مصرح به");
      return;
    }
    const skipped = scan.items.filter(x => x.unread > 0 && x.looksGroup);
    if (skipped.length) logAction(task.id, "تخطيت " + skipped.length + " محادثة شكلها مجموعة");
    logAction(task.id, "فحص: شفت " + scan.chats + " محادثة · " + scan.unreadChats + " فيهم غير مقروء (" + scan.unreadMsgs + " رسالة)" + (scan.selector ? " · " + scan.selector : " · مفيش صفوف"));
    const allow = String(task.allow || "").split(/[,\n،]+/).map(x => x.trim()).filter(Boolean);
    if (task.kind === "wa_reply" && !allow.length) {
      logAction(task.id, "الرد متوقف: محددتش المحادثات المسموح لها (أسماء أو أرقام)");
      return;
    }
    const allowAll = allow.some(a => /^(الكل|كل|all|\*)$/i.test(a));
    const matches = x => allowAll || allow.some(a => x.text.indexOf(a) !== -1);
    const isBlocked = x => blocked.some(b => String(x.name || "").indexOf(b) !== -1);
    const candidates = scan.items.filter(x => x.unread > 0 && !x.looksGroup && matches(x) && !isBlocked(x));
    const unreadItems = [];
    candidates.forEach(x => {
      if (allowAll) { unreadItems.push(x); return; }
      const hit = allow.filter(a => x.text.indexOf(a) !== -1);
      const dupes = candidates.filter(y => hit.some(a => y.text.indexOf(a) !== -1));
      if (dupes.length > 1) { logAction(task.id, "تخطيت «" + hit[0] + "» — مطابق لأكتر من محادثة، حدده برقم"); return; }
      unreadItems.push(x);
    });
    const outside = scan.items.filter(x => x.unread > 0 && !matches(x));
    if (outside.length) logAction(task.id, "سيبت " + outside.length + " محادثة مش في القائمة المسموح لها");
    if (!unreadItems.length) {
      logAction(task.id, scan.unreadChats > 0
        ? "مفيش محادثة مطابقة للقائمة المسموح لها (" + scan.unreadChats + " عندهم رسايل جديدة)"
        : "مفيش رسايل جديدة — مفيش حاجة تتعمل");
    }
    if (task.kind === "wa_reply" && unreadItems.length) {
      if (task.nextAt && Date.now() < task.nextAt) return;
      const today = new Date().toISOString().slice(0, 10);
      if (task.dayKey !== today) { task.dayKey = today; task.dayCount = 0; saveTasks(); }
      // بلا سقف عددي: بترد على كل اللي عندهم رسايل جديدة. الحماية في تباعد الإيقاع مش في العدد.
      const cap = unreadItems.length;
      const variants = String(task.reply || "").split("|").map(x => x.trim()).filter(Boolean);
      const base = variants.length ? variants : [
        "أهلاً، وصلتنا رسالتك وهنرد عليك في أقرب وقت.",
        "أهلاً بيك، شفت رسالتك وهرد عليك حالاً.",
        "وصلت رسالتك، هبعتلك التفاصيل بعد شوية.",
        "أهلاً، تم استلام رسالتك — هكلمك في أقرب وقت."
      ];
      const second = ["شكرًا لصبرك.", "هبعتلك كل التفاصيل.", "لو حابب أظبطلك ميعاد، قولي.", "تحت أمرك."];
      const pick = a => a[Math.floor(Math.random() * a.length)];
      let sent = 0;
      for (const it of unreadItems.slice(0, cap)) {
        const openName = String(it.name || "").trim();
        const foundRow = await runInPage(findRowByNameFn, openName);
        let rowIdx = (foundRow && foundRow.ok) ? foundRow.i : null;
        if (rowIdx === null) {
          rowIdx = await aiPickRowIndex(openName);
          if (rowIdx !== null) logAction(task.id, "لقيها بالعقل: " + openName);
        }
        if (rowIdx === null) { logAction(task.id, "مش لاقي المحادثة: " + openName); continue; }
        await runInPage(clickRowFn, rowIdx);
        await sleep(2500 + Math.random() * 3000);
        const hdrNow = await runInPage(chatHeaderFn);
        if (!hdrNow || String(hdrNow.title || "").indexOf(openName) === -1) {
          logAction(task.id, "تخطيت «" + openName + "» — المحادثة اللي اتفتحت مش هي");
          continue;
        }
        await sleep(1200 + Math.random() * 1500);
        const msgOnly = String(it.text || "").split(" | ").slice(1).join(" ").trim();
        let ai = null;
        try { ai = await waAiReply(msgOnly || it.text, task, w, String(it.text || "").split(" | ")[0].trim()); } catch (e) { ai = null; }
        const wsIdNow = task.workspaceId || activeWorkspaceId || "default";
        if (ai && /^\[\[ASK\]\]/.test(ai)) {
          const q = ai.replace(/^\[\[ASK\]\]\s*/, "").trim();
          const convName0 = String(it.text || "").split(" | ")[0].trim();
          bankNeed(wsIdNow, q, convName0);
          logAction(task.id, "محتاج إجابة: " + q);
          await tgSendThread("محتاج رأيك في محادثة «" + convName0 + "»:\n" + q + "\n\n(اعمل رد على الرسالة دي بالإجابة وأنا هكمل)", convName0);
          await sleep(1500 + Math.random() * 2000);
          continue;
        }
        const bankNow = bankFor(wsIdNow);
        const convNow = String(it.text || "").split(" | ")[0].trim();
        if (!bankNow.seeded) {
          logAction(task.id, "مردتش — بنك الإجابات فاضي. جاوب ٥ أسئلة البنك الأول.");
          if (!task.bankWarned) {
            task.bankWarned = true; saveTasks();
            await tgSendThread("قبل ما أرد على أي عميل: محتاج تجاوب ٥ أسئلة في «بنك الإجابات» جوه لوحة المساعد (الأسعار · المواعيد · التوصيل · الحجز · الممنوع). مفيش رد هيتكتب غير منهم.", "");
          }
          continue;
        }
        if (!ai) {
          bankNeed(wsIdNow, "مش قادر أرد من البنك على: " + (msgOnly || it.text), convNow);
          logAction(task.id, "مردتش — مفيش إجابة في البنك للسؤال ده");
          continue;
        }
        const badNums = bankNumbersOutside(ai, wsIdNow);
        if (badNums.length) {
          bankNeed(wsIdNow, "الرد فيه أرقام مش في البنك (" + badNums.join(", ") + ") على سؤال: " + (msgOnly || it.text), convNow);
          logAction(task.id, "مردتش — رقم مش في البنك: " + badNums.join(", "));
          continue;
        }
        const txt = ai || pick(base);
        if (ai) logAction(task.id, "رد بالعقل (جيميني)");
        await sleep(Math.min(9000, 900 + txt.length * 55 + Math.random() * 1500));
        let res = await runInPage(sendMsgFn, txt);
        if (!res || !res.ok) {
          const inputIdx = await aiPickInputIndex();
          if (inputIdx !== null) {
            res = await runInPage(typeIntoFn, { i: inputIdx, text: txt });
            if (res && res.ok) logAction(task.id, "كتب بالعقل (خانة الكتابة)");
          }
        }
        if (res && res.ok) {
          sent++; try { bumpStat("replies", 1); } catch (e) {} task.dayCount = (task.dayCount || 0) + 1; saveTasks();
          const convKey = String(it.text || "").split(" | ")[0].trim();
          waHistPush(convKey, "c", msgOnly || it.text);
          waHistPush(convKey, "a", txt);
          logAction(task.id, "رد اتبعت → " + it.text);
          const convName = String(it.text || "").split(" | ")[0];
          try {
            sentLog.unshift({ ts: Date.now(), name: String(it.name || convName || "").trim(), text: txt, taskId: task.id });
            if (sentLog.length > 300) sentLog.length = 300;
            saveTasks();
          } catch (e) {}
          await tgSendThread("رسالة جديدة من: " + it.text + "\n\nرديت: " + txt + "\n\n(اعمل رد على الرسالة دي باللي عايز تبعته للعميل)", convName);
          if (!ai && Math.random() < 0.25) {
            await sleep(4000 + Math.random() * 8000);
            const t2 = pick(second);
            await runInPage(sendMsgFn, t2);
            logAction(task.id, "رسالة تانية → " + t2);
          }
        } else {
          logAction(task.id, "فشل الرد: " + (res && res.error ? res.error : "?"));
        }
        await sleep(15000 + Math.random() * 40000);
      }
      if (sent) { task.nextAt = Date.now() + (5 + Math.random() * 9) * 60000; saveTasks(); }
    }
  }
}

async function tickTasks() {
  const on = tasks.filter(t => t.on);
  for (const t of on) {
    try { await runTaskOnce(t); } catch (e) { logAction(t.id, "خطأ: " + String(e && e.message ? e.message : e)); }
  }
}

function startTaskTimer() {
  if (taskTimer) clearInterval(taskTimer);
  taskTimer = setInterval(() => { tickTasks().catch(() => {}); }, 60000);
}


/* ================= بنك الإجابات: الردود من هنا بس ================= */
const BANK_QUESTIONS = [
  { key: "prices",   q: "الأسعار: إيه أسعارك بالظبط؟ (كل سعر واسمه)", ph: "مثال: كورولا ٢٠٢٠ — ٤٥٠ ألف · فيرنا ٢٠١٩ — ٣٢٠ ألف" },
  { key: "hours",    q: "المواعيد: بتفتح وتقفل إمتى، والرد متاح إمتى؟", ph: "مثال: من ١٠ص لـ١٠م كل يوم ما عدا الجمعة" },
  { key: "delivery", q: "التوصيل: بتوصلوا فين، بكام، وفي مدة قد إيه؟", ph: "مثال: القاهرة والجيزة — ٣٠ جنيه — من ساعة لساعتين" },
  { key: "booking",  q: "طريقة الحجز: العميل يحجز إزاي، ومحتاجين منه إيه؟", ph: "مثال: يبعت الاسم والرقم والموديل، والتأكيد في ٢٤ ساعة" },
  { key: "banned",   q: "إيه اللي ممنوع تقوله للعميل؟", ph: "مثال: ممنوع نذكر خصومات، وممنوع نوعد بموعد تسليم مؤكد" }
];

let bankData = null;
function bankFile() { return path.join(app.getPath("userData"), "answers.json"); }
function loadBank() {
  if (bankData) return bankData;
  try {
    const d = JSON.parse(fs.readFileSync(bankFile(), "utf8"));
    bankData = (d && typeof d === "object" && !Array.isArray(d)) ? d : {};
  } catch (e) { bankData = {}; }
  return bankData;
}
function saveBank() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(bankFile(), JSON.stringify(bankData || {}));
  } catch (e) { console.error("bank save:", e.message); }
}
function bankKey(wsId) { return String(wsId || activeWorkspaceId || "default"); }
function bankFor(wsId) {
  const all = loadBank();
  const id = bankKey(wsId);
  if (!all[id] || typeof all[id] !== "object") all[id] = { seeded: false, qa: [], needs: [] };
  if (!Array.isArray(all[id].qa)) all[id].qa = [];
  if (!Array.isArray(all[id].needs)) all[id].needs = [];
  return all[id];
}
function bankText(wsId) {
  return bankFor(wsId).qa
    .filter(x => String((x && x.a) || "").trim())
    .map(x => String((x && x.q) || "").trim() + ": " + String(x.a).trim())
    .join("\n");
}
function bankNums(text) {
  const s = String(text || "")
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const m = s.match(/[0-9]+(?:[.,][0-9]+)?/g) || [];
  return m.map(x => x.replace(/,/g, ""));
}
function bankNumbersOutside(reply, wsId) {
  const allowed = new Set(bankNums(bankText(wsId)));
  const bad = [];
  for (const n of bankNums(reply)) if (!allowed.has(n) && bad.indexOf(n) === -1) bad.push(n);
  return bad;
}
function bankNeed(wsId, question, conv) {
  const b = bankFor(wsId);
  const q = String(question || "").trim().slice(0, 400);
  if (!q) return null;
  if (b.needs.some(x => String(x.q || "") === q)) return null;
  const rec = { id: "need-" + Date.now().toString(36) + Math.floor(Math.random() * 10000).toString(36), q, conv: String(conv || "").slice(0, 120), at: Date.now() };
  b.needs.unshift(rec);
  if (b.needs.length > 200) b.needs.length = 200;
  saveBank();
  return rec;
}

ipcMain.handle("bank:get", (event, wsId) => {
  const id = bankKey(wsId);
  const b = bankFor(id);
  return { ok: true, wsId: id, seeded: !!b.seeded, qa: b.qa, needs: b.needs, questions: BANK_QUESTIONS };
});

ipcMain.handle("bank:save", (event, payload) => {
  const p = payload || {};
  const id = bankKey(p.wsId);
  const b = bankFor(id);
  const qa = Array.isArray(p.qa) ? p.qa : [];
  b.qa = qa.map(x => ({ key: String((x && x.key) || ""), q: String((x && x.q) || "").slice(0, 300), a: String((x && x.a) || "").slice(0, 2000) })).filter(x => x.q && x.a);
  b.seeded = b.qa.length > 0;
  b.seededAt = Date.now();
  saveBank();
  return { ok: true, wsId: id, seeded: b.seeded, count: b.qa.length };
});

ipcMain.handle("bank:add", (event, payload) => {
  const p = payload || {};
  const id = bankKey(p.wsId);
  const q = String(p.q || "").trim().slice(0, 300);
  const a = String(p.a || "").trim().slice(0, 2000);
  if (!q || !a) return { ok: false, error: "empty" };
  const b = bankFor(id);
  b.qa.push({ key: "", q, a });
  b.seeded = true;
  saveBank();
  return { ok: true, qa: b.qa };
});

ipcMain.handle("bank:answer", (event, payload) => {
  const p = payload || {};
  const id = bankKey(p.wsId);
  const b = bankFor(id);
  const rec = b.needs.find(x => x.id === p.id);
  if (!rec) return { ok: false, error: "not-found" };
  const a = String(p.a || "").trim().slice(0, 2000);
  if (!a) return { ok: false, error: "empty" };
  b.qa.push({ key: "", q: String(rec.q || "").slice(0, 300), a });
  b.needs = b.needs.filter(x => x.id !== rec.id);
  b.seeded = true;
  saveBank();
  return { ok: true, qa: b.qa, needs: b.needs };
});

ipcMain.handle("bank:check", (event, payload) => {
  const p = payload || {};
  const id = bankKey(p.wsId);
  const text = String(p.text || "");
  return { ok: true, seeded: !!bankFor(id).seeded, bad: bankNumbersOutside(text, id) };
});

ipcMain.handle("bank:drop", (event, payload) => {
  const p = payload || {};
  const id = bankKey(p.wsId);
  const b = bankFor(id);
  b.needs = b.needs.filter(x => x.id !== p.id);
  saveBank();
  return { ok: true, needs: b.needs };
});

/* ---------- طلبات الميزات ---------- */
function featureFile() { return path.join(app.getPath("userData"), "feature-requests.jsonl"); }
ipcMain.handle("feature:add", (event, text) => {
  const t = String(text || "").trim().slice(0, 2000);
  if (!t) return { ok: false, error: "empty" };
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.appendFileSync(featureFile(), JSON.stringify({ text: t, at: Date.now(), version: BUILD }) + "\n");
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/* ---------- اختصار الديسكتوب وقائمة ابدأ (مرة واحدة) ---------- */
function ensureShortcuts() {
  if (process.platform !== "win32") return { ok: false, skipped: "not-windows" };
  const flag = path.join(app.getPath("userData"), "shortcut.json");
  try { if (fs.existsSync(flag)) return { ok: true, already: true }; } catch (e) {}
  const made = [];
  try {
    const target = process.execPath;
    const appDir = path.dirname(target);
    const opts = { target, cwd: appDir, description: "ANJZ — Intelligent Business Workspace" };
    if (!app.isPackaged) opts.args = [app.getAppPath()];
    for (const c of [path.join(appDir, "icon.ico"), path.join(appDir, "resources", "app", "icon.ico"), path.join(__dirname, "icon.ico")]) {
      try { if (fs.existsSync(c)) { opts.icon = c; break; } } catch (e) {}
    }
    const places = [
      path.join(app.getPath("desktop"), "ANJZ.lnk"),
      path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "ANJZ.lnk")
    ];
    for (const p of places) {
      try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        if (fs.existsSync(p)) continue;
        if (shell.writeShortcutLink(p, "create", opts)) made.push(p);
      } catch (e) {}
    }
  } catch (e) {}
  try { fs.writeFileSync(flag, JSON.stringify({ at: Date.now(), made })); } catch (e) {}
  return { ok: true, made };
}


/* ================= الخزنة: باسوردات مشفّرة على الجهاز ================= */
function vaultFile() { return path.join(app.getPath("userData"), "vault.bin"); }
function vaultCryptoOk() { try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; } }
function vaultRead() {
  try {
    const raw = fs.readFileSync(vaultFile());
    const txt = vaultCryptoOk() ? safeStorage.decryptString(raw) : raw.toString("utf8");
    const d = JSON.parse(txt);
    return Array.isArray(d && d.items) ? d.items : [];
  } catch (e) { return []; }
}
function vaultWrite(items) {
  try {
    const body = JSON.stringify({ items: items || [], at: Date.now() });
    const buf = vaultCryptoOk() ? safeStorage.encryptString(body) : Buffer.from(body, "utf8");
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(vaultFile(), buf);
    return true;
  } catch (e) { return false; }
}
function vaultPub(it) {
  return { id: it.id, name: it.name, site: it.site, user: it.user, hasPass: !!it.pass, updated: it.updated };
}
function vaultFind(items, id) { return items.filter(x => x.id === id)[0] || null; }

ipcMain.handle("vault:list", (event, q) => {
  const s = String(q || "").trim().toLowerCase();
  const items = vaultRead()
    .filter(it => !s || String(it.name || "").toLowerCase().indexOf(s) !== -1 || String(it.site || "").toLowerCase().indexOf(s) !== -1 || String(it.user || "").toLowerCase().indexOf(s) !== -1)
    .map(vaultPub);
  return { ok: true, items, encrypted: vaultCryptoOk() };
});

ipcMain.handle("vault:add", (event, p) => {
  const d = p || {};
  const name = String(d.name || "").trim().slice(0, 120);
  if (!name) return { ok: false, error: "name" };
  const items = vaultRead();
  const rec = {
    id: "v-" + Date.now().toString(36) + Math.floor(Math.random() * 10000).toString(36),
    name,
    site: String(d.site || "").trim().slice(0, 200),
    user: String(d.user || "").trim().slice(0, 200),
    pass: String(d.pass || "").slice(0, 400),
    created: Date.now(),
    updated: Date.now()
  };
  items.push(rec);
  if (!vaultWrite(items)) return { ok: false, error: "write" };
  return { ok: true, id: rec.id };
});

ipcMain.handle("vault:update", (event, p) => {
  const d = p || {};
  const items = vaultRead();
  const rec = vaultFind(items, d.id);
  if (!rec) return { ok: false, error: "not-found" };
  if (typeof d.name === "string" && d.name.trim()) rec.name = d.name.trim().slice(0, 120);
  if (typeof d.site === "string") rec.site = d.site.trim().slice(0, 200);
  if (typeof d.user === "string") rec.user = d.user.trim().slice(0, 200);
  if (typeof d.pass === "string" && d.pass) rec.pass = d.pass.slice(0, 400);
  rec.updated = Date.now();
  if (!vaultWrite(items)) return { ok: false, error: "write" };
  return { ok: true };
});

ipcMain.handle("vault:delete", (event, id) => {
  const items = vaultRead().filter(x => x.id !== id);
  if (!vaultWrite(items)) return { ok: false, error: "write" };
  return { ok: true };
});

ipcMain.handle("vault:reveal", (event, id) => {
  const rec = vaultFind(vaultRead(), id);
  if (!rec) return { ok: false, error: "not-found" };
  return { ok: true, pass: String(rec.pass || "") };
});

ipcMain.handle("vault:copy", (event, id) => {
  const rec = vaultFind(vaultRead(), id);
  if (!rec) return { ok: false, error: "not-found" };
  try {
    clipboard.writeText(String(rec.pass || ""));
    setTimeout(() => { try { clipboard.clear(); } catch (e) {} }, 30000);
    return { ok: true, clearedIn: 30 };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

ipcMain.handle("vault:gen", (event, opts) => {
  const o = opts || {};
  const len = Math.max(8, Math.min(64, Number(o.length) || 20));
  const upper = o.upper !== false, digits = o.digits !== false, symbols = o.symbols !== false;
  let pool = "abcdefghijkmnopqrstuvwxyz";
  if (upper) pool += "ABCDEFGHJKLMNPQRSTUVWXYZ";
  if (digits) pool += "23456789";
  if (symbols) pool += "!@#$%^&*-_=+?";
  let out = "";
  const bytes = crypto.randomBytes(len * 2);
  for (let i = 0; i < bytes.length && out.length < len; i++) out += pool[bytes[i] % pool.length];
  return { ok: true, pass: out };
});

ipcMain.handle("vault:export", () => {
  const items = vaultRead();
  const esc = v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
  const lines = ["name,site,user,pass"];
  items.forEach(it => lines.push([it.name, it.site, it.user, it.pass].map(esc).join(",")));
  return { ok: true, csv: lines.join("\r\n"), count: items.length };
});

ipcMain.handle("vault:import", (event, csv) => {
  const text = String(csv || "");
  if (!text.trim()) return { ok: false, error: "empty" };
  const rows = [];
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    if (/^name\s*,\s*site/i.test(line)) continue;
    const cells = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ",") { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    if (cells.length < 2) continue;
    rows.push({ name: cells[0], site: cells[1] || "", user: cells[2] || "", pass: cells[3] || "" });
  }
  const items = vaultRead();
  let added = 0;
  for (const r of rows) {
    if (!String(r.name || "").trim()) continue;
    items.push({ id: "v-" + Date.now().toString(36) + Math.floor(Math.random() * 100000).toString(36), name: String(r.name).slice(0, 120), site: String(r.site).slice(0, 200), user: String(r.user).slice(0, 200), pass: String(r.pass).slice(0, 400), created: Date.now(), updated: Date.now() });
    added++;
  }
  if (!vaultWrite(items)) return { ok: false, error: "write" };
  return { ok: true, added };
});

/* ================= شارك ANJZ (كود دعوة محلي) ================= */
function inviteFile() { return path.join(app.getPath("userData"), "invite.json"); }
function inviteCode() {
  try {
    const d = JSON.parse(fs.readFileSync(inviteFile(), "utf8"));
    if (d && d.code) return String(d.code);
  } catch (e) {}
  const code = crypto.randomBytes(4).toString("hex").toUpperCase();
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(inviteFile(), JSON.stringify({ code, at: Date.now() }));
  } catch (e) {}
  return code;
}
ipcMain.handle("invite:get", () => {
  const code = inviteCode();
  const link = "https://github.com/abdulrhmansalem87-bot/anjz";
  const message = "جرّب ANJZ — متصفح + إدارة شغل + مساعد، كله على جهازك.\nكود الدعوة: " + code + "\nالتحميل: " + link;
  return { ok: true, code, link, message };
});


/* ================= أوامر المتصفح (٧١) ================= */
const ALLOWED = {
  open_url:     { risky: false, args: ["url"],    note: "افتح لينك" },
  switch_tab:   { risky: false, args: ["id"],     note: "بدّل تاب" },
  scroll:       { risky: false, args: ["dy"],     note: "انزل أو اطلع" },
  read_page:    { risky: false, args: [],         note: "اقرا الصفحة" },
  hide_element: { risky: false, args: ["target"], note: "خبّي عنصر" },
  unhide:       { risky: false, args: [],         note: "رجّع اللي اتخبّى" },
  click:        { risky: false, args: ["target"], note: "اضغط عنصر" },
  type:         { risky: false, args: ["target", "text"], note: "اكتب في خانة" }
};
/* التأكيد بس على اللي مفيش رجوع فيه */
const DANGER_WORDS = /(احذف|امسح|حذف|ادفع|دفع|اشتري|شراء|اشترك|اشتراك|حوّل|تحويل|ابعت|إرسال|ارسل|انشر|نشر|delete|remove|pay|buy|purchase|subscribe|transfer|send|publish|checkout)/i;
const cmdAuditLog = [];
let pendingCmd = null;
let pendingPick = null;

function auditPush(rec) {
  try { if (rec && rec.ok) bumpStat("cmds", 1); } catch (e) {}
  cmdAuditLog.unshift(rec);
  if (cmdAuditLog.length > 500) cmdAuditLog.length = 500;
  return rec;
}

/* --- خريطة الصفحة: بتشتغل جوه التاب --- */
function pageMapFn(limit) {
  const cap = limit || 150;
  const sel = "a,button,input,select,textarea,[role=button],[onclick]";
  const nodes = document.querySelectorAll(sel);
  const found = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    let r;
    try { r = el.getBoundingClientRect(); } catch (e) { continue; }
    if (!r || !r.width || !r.height) continue;
    const st = getComputedStyle(el);
    if (!st || st.display === "none" || st.visibility === "hidden" || st.pointerEvents === "none") continue;
    try {
      if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    } catch (e) {}
    if (Number(st.opacity) === 0) continue;
    const tag = el.tagName.toLowerCase();
    const isPw = tag === "input" && String(el.type || "").toLowerCase() === "password";
    let txt = String(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.title || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (isPw) txt = "(خانة باسورد)";
    found.push({
      el: el,
      y: Math.round(r.top + window.scrollY),
      rec: {
        tag: tag,
        text: txt,
        ph: String(el.getAttribute("placeholder") || "").slice(0, 40),
        aria: String(el.getAttribute("aria-label") || "").slice(0, 40),
        type: tag === "input" ? String(el.type || "text") : "",
        pw: isPw ? 1 : 0
      }
    });
    if (found.length >= cap * 2) break;
  }
  found.sort(function (a, b) { return a.y - b.y; });
  const store = [];
  const out = [];
  for (let i = 0; i < found.length && out.length < cap; i++) {
    const rec = found[i].rec;
    rec.n = out.length + 1;
    store.push(found[i].el);
    out.push(rec);
  }
  window.__anjzMap = store;
  return out;
}

function cmdClickFn(n) {
  const el = (window.__anjzMap || [])[n - 1];
  if (!el) return { ok: false, error: "gone" };
  const txt = String(el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 60);
  try { el.scrollIntoView({ block: "center" }); } catch (e) {}
  try { el.click(); } catch (e) { return { ok: false, error: "click-failed" }; }
  return { ok: true, text: txt };
}

function cmdHideFn(n) {
  const el = (window.__anjzMap || [])[n - 1];
  if (!el) return { ok: false, error: "gone" };
  const txt = String(el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60);
  /* نخبي أصغر حاوية حوالين العنصر — مش الصفحة كلها */
  let box = el;
  let node = el;
  for (let up = 0; up < 3; up++) {
    node = node.parentElement;
    if (!node || node === document.body || node === document.documentElement) break;
    const len = String(node.innerText || "").length;
    if (len > 0 && len <= 300) box = node; else break;
  }
  if (!window.__anjzHidden) window.__anjzHidden = [];
  if (window.__anjzHidden.indexOf(box) === -1) window.__anjzHidden.push(box);
  box.style.setProperty("display", "none", "important");
  return { ok: true, text: txt, hidBox: box === el ? "self" : box.tagName.toLowerCase(), hiddenCount: window.__anjzHidden.length };
}


function cmdUnhideFn() {
  const arr = window.__anjzHidden || [];
  let n = 0;
  for (const el of arr) {
    try { el.style.removeProperty("display"); n++; } catch (e) {}
  }
  window.__anjzHidden = [];
  return { ok: true, count: n };
}

function cmdTypeFn(arg) {
  const el = (window.__anjzMap || [])[arg.n - 1];
  if (!el) return { ok: false, error: "gone" };
  if (String(el.type || "").toLowerCase() === "password") return { ok: false, error: "password" };
  try { el.focus(); } catch (e) {}
  el.value = String(arg.text || "");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, text: String(arg.text || "").slice(0, 60) };
}

function cmdScrollFn(dy) {
  window.scrollBy({ top: Number(dy) || 600, behavior: "smooth" });
  return { ok: true, y: Math.round(window.scrollY) };
}

function cmdReadFn() {
  const t = document.body ? String(document.body.innerText || "") : "";
  return { ok: true, title: String(document.title || ""), text: t.replace(/\n{3,}/g, "\n\n").slice(0, 4000) };
}

function tabWC(tabId) {
  const t = tabs.find(x => x.id === (tabId || activeTabId));
  if (!t || !t.view) return null;
  const wc = t.view.webContents;
  return (wc && !wc.isDestroyed()) ? wc : null;
}
async function runIn(wc, fn, arg) {
  if (!wc) throw new Error("no-tab");
  return await wc.executeJavaScript("(" + fn.toString() + ")(" + JSON.stringify(arg === undefined ? null : arg) + ")", true);
}

async function buildPageMap(tabId) {
  const wc = tabWC(tabId);
  if (!wc) return { ok: false, error: "no-tab", map: [] };
  try {
    const map = await runIn(wc, pageMapFn, 150);
    return { ok: true, map: Array.isArray(map) ? map : [], tabId: tabId || activeTabId };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), map: [] };
  }
}

function cmdPrompt(userText, map) {
  const lines = map.map(x => x.n + ") " + x.tag + (x.type ? "[" + x.type + "]" : "") + " — " + (x.text || x.ph || x.aria || "(بدون نص)"));
  return [
    "انت راوتر أوامر جوه متصفح. عندك كلام المستخدم وخريطة العناصر الظاهرة في الصفحة.",
    "اختار أمر واحد بس من دول: open_url · switch_tab · scroll · read_page · hide_element · unhide · click · type",
    "ارجع JSON بس من غير أي كلام ولا شرح:",
    '{"cmd":"hide_element","target":12,"url":"","text":"","dy":0,"why":"سبب قصير"}',
    "قواعد:",
    "- target = رقم العنصر من الخريطة. متخترعش رقم مش موجود.",
    "- open_url: حط اللينك في url (http/https بس).",
    "- type: حط النص في text، والعنصر لازم يكون input/textarea. لو المستخدم قال «اكتب الباسورد» أو «املا الباسورد» سيب text فاضي — النظام بيجيب الباسورد من خزنة المستخدم بنفسه.",
    "- unhide: يرجّع أي عنصر اتخبّى قبل كده في التاب.",
    "- scroll: dy بالسالب لفوق، بالموجب لتحت (مثال 700).",
    "- read_page: من غير target.",
    "- لو الكلام مش أمر على المتصفح (سؤال أو محادثة)، ارجع: {\"cmd\":\"none\"}",
    "",
    "خريطة الصفحة:",
    lines.join("\n") || "(مفيش عناصر ظاهرة)",
    "",
    "كلام المستخدم: " + String(userText || "").slice(0, 400)
  ].join("\n");
}

async function aiPickCommand(userText, map) {
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const prompt = cmdPrompt(userText, map);
  let last = "";
  for (const model of await pickModels(key)) {
    try {
      const r = await geminiCall(model, key, prompt, 20000, 300);
      if (!r || !r.ok || !r.text) continue;
      const raw = String(r.text);
      const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
      if (a === -1 || b <= a) { last = "not-json"; continue; }
      let j = null;
      try { j = JSON.parse(raw.slice(a, b + 1)); } catch (e) { last = "bad-json"; continue; }
      return { ok: true, plan: j };
    } catch (e) { last = String((e && e.message) || e); }
  }
  return { ok: false, error: last || "ai" };
}

function validatePlan(plan, map) {
  const cmd = String((plan && plan.cmd) || "");
  if (!cmd || cmd === "none") return { ok: false, error: "none" };
  const spec = ALLOWED[cmd];
  if (!spec) return { ok: false, error: "not-allowed", cmd };
  const p = { cmd: cmd };
  if (cmd === "open_url") {
    const url = String(plan.url || "").trim();
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: "bad-url", cmd };
    p.url = url;
  } else if (cmd === "scroll") {
    p.dy = Number(plan.dy) || 600;
  } else if (cmd === "switch_tab") {
    const id = Number(plan.target || plan.id || 0);
    if (!tabs.some(t => t.id === id)) return { ok: false, error: "no-tab", cmd };
    p.id = id;
  } else if (cmd === "read_page" || cmd === "unhide") {
    /* مفيش args */
  } else {
    const n = Number(plan.target);
    const item = map.find(x => x.n === n);
    if (!item) return { ok: false, error: "bad-target", cmd };
    if (cmd === "type") {
      const txt = String(plan.text || "").trim();
      if (item.pw) {
        /* الباسورد مش بيتبعت للموديل: بنجيبه من الخزنة في الـmain */
        p.cmd = "type_password";
        p.target = n;
        p.label = "خانة باسورد";
        p.risky = false;
        return { ok: true, plan: p };
      }
      if (!txt) return { ok: false, error: "no-text", cmd };
      p.target = n; p.text = txt.slice(0, 500);
    } else {
      p.target = n;
    }
    p.label = item.text || item.ph || item.aria || item.tag;
    if (cmd === "click") p.danger = DANGER_WORDS.test(String(p.label || ""));
  }
  p.risky = !!ALLOWED[cmd].risky || !!p.danger;
  return { ok: true, plan: p };
}

function cmdLine(plan, res) {
  const map = {
    open_url: "فتحت " + String(plan.url || "").replace(/^https?:\/\//, "").slice(0, 50),
    switch_tab: "بدّلت للتاب " + plan.id,
    scroll: "نزلت في الصفحة",
    read_page: "قريت الصفحة (" + String((res && res.text) || "").length + " حرف)",
    hide_element: "خبيت «" + String(plan.label || "").slice(0, 40) + "»",
    click: "دوست «" + String(plan.label || "").slice(0, 40) + "»",
    type: "كتبت في «" + String(plan.label || "").slice(0, 40) + "»"
  };
  return map[plan.cmd] || "تم";
}

async function executePlan(plan) {
  const wc = tabWC(activeTabId);
  if (!wc) return { ok: false, error: "no-tab", line: "مفيش تاب مفتوح" };
  if (plan.cmd === "open_url") {
    await openInActiveTab(plan.url);
    return { ok: true, line: cmdLine(plan, null) };
  }
  if (plan.cmd === "switch_tab") {
    activeTabId = plan.id;
    layoutViews();
    sendTabs();
    return { ok: true, line: cmdLine(plan, null) };
  }
  if (plan.cmd === "scroll") {
    const r = await runIn(wc, cmdScrollFn, plan.dy);
    return { ok: !!(r && r.ok), line: cmdLine(plan, r), result: r };
  }
  if (plan.cmd === "read_page") {
    const r = await runIn(wc, cmdReadFn, null);
    return { ok: !!(r && r.ok), line: cmdLine(plan, r), result: r };
  }
  if (plan.cmd === "click") {
    const r = await runIn(wc, cmdClickFn, plan.target);
    return { ok: !!(r && r.ok), line: r && r.ok ? cmdLine(plan, r) : "العنصر مش موجود دلوقتي", result: r };
  }
  if (plan.cmd === "unhide") {
    const r = await runIn(wc, cmdUnhideFn, null);
    return { ok: !!(r && r.ok), line: "رجّعت " + String((r && r.count) || 0) + " عنصر", result: r };
  }
  if (plan.cmd === "type_password") {
    let host = "";
    try { host = new URL(wc.getURL()).hostname.replace(/^www\./i, ""); } catch (e) {}
    const items = vaultRead().filter(it => {
      const s = String(it.site || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./i, "").replace(/\/.*$/, "");
      return s && host && (s === host || host.indexOf(s) !== -1 || s.indexOf(host) !== -1);
    });
    if (!items.length) return { ok: false, error: "no-vault", line: "مفيش باسورد محفوظ لـ " + (host || "الصفحة دي") };
    if (items.length > 1) {
      const token = "p" + Date.now().toString(36);
      pendingPick = { token: token, plan: plan, items: items.map(x => ({ id: x.id, name: x.name })) };
      return { ok: true, needPick: true, token: token, options: pendingPick.items, line: "أي بند؟" };
    }
    const rec = items[0];
    const r = await runIn(wc, cmdTypeFn, { n: plan.target, text: String(rec.pass || "") });
    if (r && r.error === "password") return { ok: false, error: "password", line: "مش هكتب باسورد" };
    return { ok: !!(r && r.ok), line: "كتبت باسورد من الخزنة — بند «" + String(rec.name || "") + "»", result: r, vaultName: rec.name };
  }
  if (plan.cmd === "hide_element") {
    const r = await runIn(wc, cmdHideFn, plan.target);
    return { ok: !!(r && r.ok), line: r && r.ok ? cmdLine(plan, r) : "العنصر مش موجود دلوقتي", result: r };
  }
  if (plan.cmd === "type") {
    const r = await runIn(wc, cmdTypeFn, { n: plan.target, text: plan.text });
    if (r && r.error === "password") return { ok: false, error: "password", line: "مش هكتب باسورد" };
    return { ok: !!(r && r.ok), line: r && r.ok ? cmdLine(plan, r) : "مقدرتش أكتب", result: r };
  }
  return { ok: false, error: "not-allowed", line: "الأمر مش مسموح" };
}

ipcMain.handle("cmd:map", async (event, tabId) => {
  const r = await buildPageMap(tabId);
  return { ok: r.ok, tabId: r.tabId || activeTabId, map: r.map, error: r.error };
});

ipcMain.handle("cmd:list", () => ({
  ok: true,
  allowed: Object.keys(ALLOWED).map(k => ({ name: k, risky: !!ALLOWED[k].risky, args: ALLOWED[k].args, note: ALLOWED[k].note })),
  audit: cmdAuditLog.slice(0, 200)
}));

/* كلام المستخدم (صوت أو كتابة) → خطة → تنفيذ أو تأكيد */
ipcMain.handle("cmd:ask", async (event, payload) => {
  const p = payload || {};
  const text = String(p.text || "").trim().slice(0, 400);
  if (!text) return { ok: false, kind: "empty", line: "مفيش كلام" };
  const built = await buildPageMap(activeTabId);
  const map = built.map || [];
  const pick = await aiPickCommand(text, map);
  if (!pick.ok) {
    const line = pick.error === "no-key" ? "محتاج مفتاح المساعد الأول (⋮ ← مفتاح المساعد)." : "مش فاهم الأمر.";
    auditPush({ at: Date.now(), cmd: "(none)", target: null, ok: false, error: pick.error, result: line, workspaceId: activeWorkspaceId, tabId: activeTabId, say: text });
    return { ok: false, kind: "error", line: line };
  }
  if (String((pick.plan && pick.plan.cmd) || "") === "none") {
    return { ok: true, kind: "question", line: "" };
  }
  const v = validatePlan(pick.plan, map);
  if (!v.ok) {
    const line = v.error === "password" ? "مش هكتب باسورد." : "مش فاهم الأمر.";
    auditPush({ at: Date.now(), cmd: String(pick.plan.cmd || ""), target: pick.plan.target || null, ok: false, error: v.error, result: line, workspaceId: activeWorkspaceId, tabId: activeTabId, say: text });
    return { ok: false, kind: "error", line: line };
  }
  const plan = v.plan;
  if (plan.risky) {
    const token = "c" + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
    pendingCmd = { token: token, plan: plan, at: Date.now() };
    const what = plan.cmd === "hide_element" ? "هخبي «" + plan.label + "»"
      : plan.cmd === "click" ? "هدوس «" + plan.label + "»" + (plan.danger ? " — ده زر خطر" : "")
      : "هكتب «" + String(plan.text || "").slice(0, 30) + "» في «" + plan.label + "»";
    return { ok: true, kind: "confirm", token: token, line: what, plan: { cmd: plan.cmd, target: plan.target || null, label: plan.label || "" } };
  }
  const r = await executePlan(plan);
  auditPush({ at: Date.now(), cmd: plan.cmd, target: plan.target || null, ok: !!r.ok, error: r.error || null, result: r.line, workspaceId: activeWorkspaceId, tabId: activeTabId, say: text });
  return { ok: !!r.ok, kind: "done", line: r.line, readText: r.result && r.result.text ? r.result.text : null };
});

ipcMain.handle("cmd:confirm", async (event, payload) => {
  const p = payload || {};
  if (!pendingCmd || pendingCmd.token !== p.token) return { ok: false, kind: "expired", line: "الأمر ده انتهى، قوله تاني." };
  const plan = pendingCmd.plan;
  pendingCmd = null;
  const r = await executePlan(plan);
  auditPush({ at: Date.now(), cmd: plan.cmd, target: plan.target || null, ok: !!r.ok, error: r.error || null, result: r.line, workspaceId: activeWorkspaceId, tabId: activeTabId, say: p.say || "" });
  return { ok: !!r.ok, kind: "done", line: r.line };
});


ipcMain.handle("cmd:pickPassword", async (event, payload) => {
  const p = payload || {};
  if (!pendingPick || pendingPick.token !== p.token) return { ok: false, kind: "expired", line: "انتهى، قوله تاني." };
  const rec = vaultRead().filter(x => x.id === p.id)[0];
  const plan = pendingPick.plan;
  pendingPick = null;
  if (!rec) return { ok: false, kind: "error", line: "البند مش موجود." };
  const wc = tabWC(activeTabId);
  if (!wc) return { ok: false, kind: "error", line: "مفيش تاب مفتوح" };
  const r = await runIn(wc, cmdTypeFn, { n: plan.target, text: String(rec.pass || "") });
  const line = r && r.ok ? ("كتبت باسورد من الخزنة — بند «" + String(rec.name || "") + "»") : "مقدرتش أكتب";
  auditPush({ at: Date.now(), cmd: "type_password", target: plan.target || null, ok: !!(r && r.ok), error: r && r.ok ? null : "failed", result: line, workspaceId: activeWorkspaceId, tabId: activeTabId, say: "" });
  return { ok: !!(r && r.ok), kind: "done", line: line };
});

ipcMain.handle("cmd:cancel", (event, token) => {
  if (pendingCmd && pendingCmd.token === token) {
    auditPush({ at: Date.now(), cmd: pendingCmd.plan.cmd, target: pendingCmd.plan.target || null, ok: false, error: "cancelled", result: "المستخدم لغى", workspaceId: activeWorkspaceId, tabId: activeTabId, say: "" });
    pendingCmd = null;
  }
  return { ok: true };
});


/* ---------- شبكة التبويبات: معاينة لكل تاب ---------- */
const tabThumbs = new Map();
const THUMB_MAX = 20;
const THUMB_TTL = 90000;

ipcMain.handle("tabs:previews", async () => {
  const out = [];
  let captured = 0;
  const now = Date.now();
  for (const t of tabs) {
    const wc = t.view && t.view.webContents;
    let thumb = null;
    let snippet = "";
    let title = "";
    let url = "";
    const cached = tabThumbs.get(t.id);
    if (cached && (now - cached.at) < THUMB_TTL) thumb = cached.dataUrl;
    try {
      if (wc && !wc.isDestroyed()) {
        title = String(wc.getTitle() || "");
        url = String(wc.getURL() || "");
        if (!thumb && captured < THUMB_MAX) {
          captured++;
          const img = await wc.capturePage();
          if (img && !img.isEmpty()) {
            const size = img.getSize();
            const w = 360;
            const hh = Math.max(1, Math.round((size.height || 1) * (w / Math.max(1, size.width || 1))));
            thumb = img.resize({ width: w, height: hh, quality: "good" }).toDataURL();
            if (thumb) tabThumbs.set(t.id, { dataUrl: thumb, at: Date.now() });
          }
        }
        if (!thumb) {
          snippet = String(await wc.executeJavaScript("(document.body?String(document.body.innerText||''):'').replace(/\s+/g,' ').slice(0,140)", true) || "");
        }
      }
    } catch (e) {}
    out.push({
      id: t.id,
      title: title || "تاب جديد",
      url: url,
      favicon: t.favicon || null,
      workspaceId: t.workspaceId || null,
      active: t.id === activeTabId,
      thumb: thumb,
      snippet: snippet
    });
  }
  return { ok: true, tabs: out, captured: captured };
});

ipcMain.handle("tasks:list", () => ({
  tasks,
  log: taskLog.slice(0, 60),
  sent: sentLog.slice(0, 60),
  blocked: blocked.slice(0, 60)
}));

ipcMain.handle("reply:block", (event, name) => {
  if (!isTrusted(event)) return { ok: false };
  const n = String(name || "").trim();
  if (!n) return { ok: false };
  if (!blocked.some(b => String(n).indexOf(b) !== -1 || b === n)) blocked.unshift(n);
  if (blocked.length > 200) blocked.length = 200;
  saveTasks();
  return { ok: true, blocked };
});

ipcMain.handle("reply:unblock", (event, name) => {
  if (!isTrusted(event)) return { ok: false };
  const n = String(name || "").trim();
  blocked = blocked.filter(b => b !== n);
  saveTasks();
  return { ok: true, blocked };
});

ipcMain.handle("tasks:setall", (event, on) => {
  if (!isTrusted(event)) return { ok: false };
  tasks.forEach(t => { t.on = !!on; });
  saveTasks();
  return { ok: true, tasks };
});

ipcMain.handle("tasks:save", (event, task) => {
  if (!task || !TASK_KINDS.includes(task.kind)) return { ok: false, error: "bad-kind" };
  if (task.kind === "fb_post") return { ok: false, error: "not-implemented" };
  const id = task.id || ("task-" + Date.now());
  const rec = {
    id,
    kind: task.kind,
    name: String(task.name || "").slice(0, 80) || "مهمة",
    workspaceId: task.workspaceId || null,
    reply: String(task.reply || "").slice(0, 2000),
    allow: String(task.allow || "").slice(0, 2000),
    goal: String((task.brief && task.brief.goal) || task.goal || "").slice(0, 300),
    brief: {
      biz: String((task.brief && task.brief.biz) || "").slice(0, 200),
      goal: String((task.brief && task.brief.goal) || "").slice(0, 300),
      services: String((task.brief && task.brief.services) || "").slice(0, 1500),
      hours: String((task.brief && task.brief.hours) || "").slice(0, 400),
      address: String((task.brief && task.brief.address) || "").slice(0, 400),
      replyHours: String((task.brief && task.brief.replyHours) || "").slice(0, 200),
      banned: String((task.brief && task.brief.banned) || "").slice(0, 800)
    },
    on: !!task.on,
    maxPerRun: 9999,
    updatedAt: Date.now()
  };
  const i = tasks.findIndex(t => t.id === id);
  if (i >= 0) tasks[i] = rec; else tasks.push(rec);
  saveTasks();
  return { ok: true, id };
});

ipcMain.handle("tasks:delete", (event, id) => {
  tasks = tasks.filter(t => t.id !== id);
  saveTasks();
  return { ok: true };
});

ipcMain.handle("tasks:run", async (event, id) => {
  const t = tasks.find(x => x.id === id);
  if (!t) return { ok: false, error: "not-found" };
  const wsId = t.workspaceId || activeWorkspaceId;
  const w = workspaces.find(x => x.id === wsId);
  if (!w || w.access !== "full") {
    return { ok: false, error: "read-only", workspaceId: wsId, workspaceName: (w && w.name) || "" };
  }
  if (t.kind === "wa_reply" && !bankFor(wsId).seeded) {
    return { ok: false, error: "need-bank", workspaceId: wsId, workspaceName: (w && w.name) || "" };
  }
  try { await runTaskOnce(t); return { ok: true }; }
  catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
});

async function classifyRows(collected) {
  const key = String(readCfg().geminiKey || "").trim();
  let rows = collected.map(c => ({ name: c.name, unread: c.unread, need: "", qualified: "غامض", status: "مش واضح", messages: c.messages, phone: leadPhoneFrom((c.messages || []).join(" ")) }));

  if (key) {
    const block = collected.map((c, i) =>
      "### محادثة " + (i + 1) + " — " + c.name + " (رسايل غير مقروءة: " + c.unread + ")\n" +
      (c.messages && c.messages.length ? c.messages.join("\n") : "(مقدرتش أقرا الرسايل)")
    ).join("\n\n");

    const sys = [
      "أنت تصنّف محادثات واتساب لصاحب شغل إيجار عربيات في مصر.",
      "لكل محادثة طلّع:",
      "- need: اللي العميل عايزه في ٦ كلمات بالعامية المصرية",
      "- qualified: نعم / لا / غامض  (نعم لو سأل عن سعر أو معاينة أو موعد أو تفاصيل جدية؛ لا لو سبام أو غلط رقم أو بيسأل وبس)",
      "- status: واحد من دول بالظبط: محتاج رد / اترد عليه / طلب معاينة / معاينة مؤكدة / مش واضح",
      "  (طلب معاينة = طلب ميعاد لكن لسه ماتأكدش. معاينة مؤكدة = الميعاد اتحدد بكلام صريح من الطرفين في المحادثة نفسها.)",
      "  ممنوع تحسب «معاينة مؤكدة» بالاستنتاج — لازم يبقى فيه سطر صريح فيه يوم أو ساعة اتقبلت.",
      "رد بـJSON بس، مصفوفة من العناصر، بنفس ترتيب وعدد المحادثات:",
      '[{"name":"...","need":"...","qualified":"نعم","status":"محتاج رد"}]',
      "مفيش أي كلام تاني قبل أو بعد الـJSON."
    ].join("\n");

    let lastErr = "";
    for (const m of await pickModels(key)) {
      try {
        const r = await geminiCall(m, key, sys + "\n\n" + block, 60000, 2500);
        if (r && r.ok && r.text) {
          const parsed = parseJsonArray(r.text);
          if (parsed && parsed.length) {
            rows = collected.map((c, i) => {
              const p = parsed[i] || {};
              return {
                name: c.name,
                unread: c.unread,
                need: String(p.need || "").slice(0, 120),
                qualified: String(p.qualified || "غامض"),
                status: String(p.status || "مش واضح"),
                messages: (c.messages || []).slice(-4),
                phone: leadPhoneFrom((c.messages || []).join(" "))
              };
            });
          }
          break;
        }
        lastErr = (r && r.error) || "empty";
      } catch (err) {
        lastErr = String((err && err.message) || err);
        if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|403/i.test(lastErr)) break;
      }
    }
    if (lastErr && rows.every(r => !r.need)) rows = rows.map(r => Object.assign({}, r, { note: "التصنيف فشل: " + lastErr }));
  }
  return rows;
}

/* ---------- محرك الفحص بالدفعات: ١٠ محادثات في المرة، بيتحفظ بعد كل محادثة ---------- */
const SCAN_BATCH = 10;
const SCAN_CHAT_MS = 3000;

function scanFile() { return path.join(app.getPath("userData"), "scan-state.json"); }
let scanState = null;

function loadScanState() {
  try { scanState = JSON.parse(fs.readFileSync(scanFile(), "utf8")); } catch (e) { scanState = null; }
  if (scanState && (!Array.isArray(scanState.queue) || typeof scanState.cursor !== "number")) scanState = null;
}
function saveScanState() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(scanFile(), JSON.stringify(scanState || {}, null, 0));
  } catch (e) {}
}
function scanSay(stage, done, total, name) {
  try {
    if (win && !win.isDestroyed()) win.webContents.send("scan:progress", { stage: stage, done: done || 0, total: total || 0, name: name || "", at: Date.now() });
  } catch (e) {}
}
function capped(p, ms, tag) {
  return Promise.race([
    Promise.resolve(p).catch(err => ({ ok: false, error: String((err && err.message) || err) })),
    new Promise(res => setTimeout(() => res({ __timeout: true, tag: tag }), ms))
  ]);
}

async function readOneChat(t) {
  const rec = { name: t.name, unread: t.unread, messages: [] };
  const work = (async () => {
    const found = await capped(runInPage(findRowByNameFn, t.name), 900, "find");
    if (!found || found.__timeout || !found.ok) { rec.error = (found && found.__timeout) ? "timeout" : "not-found"; return rec; }
    await capped(runInPage(clickRowFn, found.i), 900, "click");
    await sleep(700 + Math.random() * 400);
    const r = await capped(runInPage(readChatFn), 2000, "read");
    if (r && !r.__timeout && r.ok) { rec.title = r.title || t.name; rec.messages = (r.messages || []).slice(-16); }
    else rec.error = (r && r.__timeout) ? "timeout" : ((r && r.error) || "read-failed");
    return rec;
  })();
  const out = await capped(work, SCAN_CHAT_MS, "chat");
  if (out && out.__timeout) { rec.error = "timeout"; return rec; }
  return out || rec;
}

async function scanStart() {
  const scan = await capped(runInPage(pageScanFn), 10000, "scan");
  if (!scan || scan.__timeout) return { ok: false, error: "الصفحة مش بترد — اتأكد إن تاب واتساب مفتوح ومش مشغول" };
  if (scan.platform && scan.platform !== "whatsapp") return { ok: false, error: "whatsapp-only" };
  const freshEnough = scanState && (Date.now() - Number(scanState.startedAt || 0)) < 6 * 3600 * 1000;
  if (scanState && !freshEnough) { scanState = null; saveScanState(); }
  if (scanState && scanState.cursor < scanState.queue.length && !scanState.finished) {
    scanState.stopRequested = false; scanState.diag = scan.diag || null; saveScanState();
    return { ok: true, resume: true, total: scanState.queue.length, done: scanState.cursor, scanned: scanState.scanned, diag: scanState.diag };
  }
  const targets = (scan.items || []).filter(x => x.unread > 0).map(x => ({ name: x.name, unread: x.unread }));
  scanState = {
    queue: targets, cursor: 0, total: targets.length, scanned: Number(scan.chats || 0),
    unreadTotal: Number(scan.chipTotal || scan.unreadMsgs || 0), startedAt: Date.now(),
    stopRequested: false, finished: false, skipped: [], diag: scan.diag || null
  };
  saveScanState();
  return { ok: true, resume: false, total: targets.length, done: 0, scanned: scanState.scanned, unreadTotal: scanState.unreadTotal, diag: scanState.diag };
}

async function scanStep(max) {
  if (!scanState) return { ok: false, error: "no-state" };
  if (scanState.finished) return { ok: true, done: scanState.total, total: scanState.total, finished: true };
  const n = Math.max(1, Math.min(20, Number(max) || SCAN_BATCH));
  const t0 = Date.now();
  const collected = [];
  let i = 0;
  while (i < n && scanState.cursor < scanState.queue.length && !scanState.stopRequested) {
    const t = scanState.queue[scanState.cursor];
    lastDiag = scanState.diag || lastDiag;
    scanSay("chat", scanState.cursor + 1, scanState.queue.length, t.name);
    let rec;
    try { rec = await readOneChat(t); } catch (e) { rec = { name: t.name, unread: t.unread, messages: [], error: String((e && e.message) || e) }; }
    if (rec.error === "timeout") scanState.skipped.push(t.name);
    collected.push(rec);
    scanState.cursor++;
    saveScanState();
    i++;
  }
  let stats = null, rows = [];
  try { rows = await classifyRows(collected); } catch (e) { rows = collected.map(c => ({ name: c.name, unread: c.unread, need: "", qualified: "غامض", status: "مش واضح", messages: c.messages || [], phone: leadPhoneFrom((c.messages || []).join(" ")) })); }
  try { stats = upsertLeads("whatsapp", rows); } catch (e) {}
  const stopped = !!scanState.stopRequested;
  const finished = scanState.cursor >= scanState.queue.length;
  const done = scanState.cursor, total = scanState.queue.length;
  if (finished) {
    try { const c = readCfg(); c.lastScan = { at: Date.now(), chats: Number(scanState.scanned || 0), added: Number((stats && stats.added) || 0) }; writeCfg(c); } catch (e) {}
    scanState = null;
    saveScanState();
  } else if (stopped) {
    scanState.stopRequested = false;
    saveScanState();
  }
  return {
    ok: true, done: done, total: total, finished: finished, stopped: stopped,
    added: (stats && stats.added) || 0, updated: (stats && stats.updated) || 0,
    skipped: finished ? 0 : 0, seconds: Math.round((Date.now() - t0) / 100) / 10,
    batch: collected.length
  };
}

function scanStop() {
  if (scanState) { scanState.stopRequested = true; saveScanState(); }
  return { ok: true };
}

let lastDiag = null;
function scanInfo() {
  if (!scanState) return { ok: true, active: false, diag: lastDiag };
  return { ok: true, active: true, done: scanState.cursor, total: scanState.queue.length, scanned: scanState.scanned };
}

ipcMain.handle("scan:start", () => scanStart());
ipcMain.handle("scan:step", (event, max) => scanStep(max));
ipcMain.handle("scan:stop", () => scanStop());
ipcMain.handle("scan:state", () => scanInfo());

ipcMain.handle("leads:today", () => leadsToday());

ipcMain.handle("leads:all", () => {
  try {
    return {
      ok: true,
      total: leads.length,
      lastScan: (function () { try { return readCfg().lastScan || null; } catch (e) { return null; } })(),
      items: leads.slice(0, 400).map(l => ({
        k: l.k, name: l.name, platform: l.platform, need: l.need, status: l.status,
        qualified: l.qualified, phone: l.phone || "", days: Array.isArray(l.days) ? l.days : [],
        firstSeen: l.firstSeen, lastSeen: l.lastSeen
      }))
    };
  } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
});

ipcMain.handle("leads:path", () => {
  try { return { ok: true, path: leadsFile(), exists: fs.existsSync(leadsFile()) }; }
  catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

ipcMain.handle("leads:set-status", (event, payload) => {
  try {
    const p = payload || {};
    const k = String(p.k || "");
    const to = String(p.status || "");
    const rec = leads.find(x => x.k === k);
    if (!rec) return { ok: false, error: "not-found" };
    const from = String(rec.status || "");
    if (from === to) return { ok: true, unchanged: true, from: from, to: to };
    pushUndo({ kind: "status", label: "حالة «" + String(rec.name || "") + "» ترجع «" + (from || "فاضي") + "»", at: Date.now(), k: k, from: from });
    rec.status = to;
    saveLeads();
    return { ok: true, from: from, to: to };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

ipcMain.handle("leads:undo-state", () => {
  const e = undoStack[undoStack.length - 1];
  return { ok: true, label: e ? String(e.label || "") : "", kind: e ? String(e.kind || "") : "" };
});

ipcMain.handle("leads:undo", () => {
  try {
    const e = undoStack.pop();
    if (!e) return { ok: true, nothing: true };
    if (e.kind === "scan") {
      if (Array.isArray(e.addedKeys) && e.addedKeys.length) {
        const kill = new Set(e.addedKeys);
        leads = leads.filter(x => !kill.has(x.k));
      }
      for (const p of (e.patch || [])) {
        const rec = leads.find(x => x.k === p.k);
        if (!rec || !p.prev) continue;
        if (p.prev.lastSeen !== undefined) rec.lastSeen = p.prev.lastSeen;
        if (p.prev.need !== undefined) rec.need = p.prev.need;
        if (p.prev.qualified !== undefined) rec.qualified = p.prev.qualified;
        if (p.prev.status !== undefined) rec.status = p.prev.status;
        if (p.prev.phone !== undefined) rec.phone = p.prev.phone;
        if (Array.isArray(p.prev.days)) rec.days = p.prev.days.slice();
      }
      saveLeads();
    } else if (e.kind === "status") {
      const rec = leads.find(x => x.k === e.k);
      if (!rec) { saveUndo(); return { ok: false, error: "not-found" }; }
      rec.status = String(e.from || "");
      saveLeads();
    }
    saveUndo();
    return { ok: true, label: String(e.label || ""), kind: String(e.kind || "") };
  } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});

ipcMain.handle("tabs:saved", () => {
  const all = [];
  for (const k of Object.keys(savedTabs || {})) {
    for (const u of (savedTabs[k] || [])) if (all.indexOf(u) === -1) all.push(u);
  }
  return { saved: all.length, open: tabs.length, restored: restoredOnce };
});

ipcMain.handle("inbox:summary", async (event, maxChats) => {
  try {
    return await inboxSummary(Number(maxChats) || 12);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle("tasks:scan", async () => {
  try { return { ok: true, scan: await runInPage(pageScanFn) }; }
  catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
});

ipcMain.handle("tasks:test-reply", async (event, payload) => {
  // معاينة بس — مبيتبعتش أي رسالة لأي عميل
  try {
    const p = typeof payload === "string" ? { text: payload } : (payload || {});
    const sample = String(p.text || "السلام عليكم، عايز أعرف السعر والمواعيد").slice(0, 500);
    const task = p.task || tasks.find(t => t.on) || { brief: {} };
    const wsIdT = (p.task && p.task.workspaceId) || activeWorkspaceId;
    const bankT = bankFor(wsIdT);
    const out = await waAiReply(sample, task, null, "");
    if (!bankT.seeded) return { ok: true, preview: null, sent: false, blocked: "no-bank", reason: "بنك الإجابات فاضي — مفيش رد هيتكتب." };
    if (!out) return { ok: true, preview: null, sent: false, blocked: "no-answer" };
    if (/^\[\[ASK\]\]/.test(out)) return { ok: true, preview: out, sent: false, blocked: "needs-answer", question: String(out).replace(/^\[\[ASK\]\]\s*/, "") };
    const badT = bankNumbersOutside(out, wsIdT);
    if (badT.length) return { ok: true, preview: out, sent: false, blocked: "numbers", numbers: badT };
    return { ok: true, preview: out, sent: false };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/* ---------- سجل الليدز: مفيش عميل بيضيع ---------- */
function leadsFile() {
  return path.join(app.getPath("userData"), "leads.json");
}

function loadLeads() {
  try {
    const d = JSON.parse(fs.readFileSync(leadsFile(), "utf8"));
    leads = Array.isArray(d.items) ? d.items : [];
  } catch (e) { leads = []; }
}

function saveLeads() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(leadsFile(), JSON.stringify({ items: leads.slice(0, 5000) }, null, 0));
  } catch (e) { console.error("Leads save:", e.message); }
}

/* ---------- رجّع: آخر إجراء على الليدز ---------- */
function undoFile() { return path.join(app.getPath("userData"), "undo.json"); }
let undoStack = [];
function loadUndo() {
  try {
    const d = JSON.parse(fs.readFileSync(undoFile(), "utf8"));
    undoStack = Array.isArray(d.stack) ? d.stack : [];
  } catch (e) { undoStack = []; }
}
function saveUndo() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(undoFile(), JSON.stringify({ stack: undoStack.slice(-12) }, null, 0));
  } catch (e) { console.error("Undo save:", e.message); }
}
function arDigits(n) {
  return String(n == null ? 0 : n).replace(/[0-9]/g, function (d) { return "٠١٢٣٤٥٦٧٨٩"[d]; });
}

function pushUndo(e) {
  undoStack.push(e);
  if (undoStack.length > 12) undoStack.shift();
  saveUndo();
}

function leadKey(platform, name) {
  return String(platform || "") + "::" + String(name || "").trim();
}


function leadPhoneFrom(text) {
  var t = String(text || "");
  var re = /(?:\+?20|0)?[\s-]?(1[0125])[\s-]?(\d{4})[\s-]?(\d{4})(?!\d)/g;
  var m2;
  while ((m2 = re.exec(t)) !== null) {
    var d = "20" + m2[1] + m2[2] + m2[3];
    if (d.length === 12) return d;
  }
  return "";
}

function upsertLeads(platform, rows) {
  const now = Date.now();
  const day = new Date().toISOString().slice(0, 10);
  let added = 0, updated = 0;
  const addedKeys = [], patch = [];
  for (const r of rows || []) {
    const k = leadKey(platform, r.name);
    let rec = leads.find(x => x.k === k);
    if (!rec) {
      rec = { k: k, name: r.name, platform: platform, firstSeen: now, days: [] };
      leads.unshift(rec);
      addedKeys.push(k); added++;
    } else {
      patch.push({ k: k, prev: { lastSeen: rec.lastSeen, need: rec.need, qualified: rec.qualified, status: rec.status, phone: rec.phone, days: Array.isArray(rec.days) ? rec.days.slice() : [] } });
      updated++;
    }
    rec.lastSeen = now;
    rec.need = String(r.need || "").slice(0, 160) || rec.need || "";
    rec.qualified = String(r.qualified || "").slice(0, 20) || rec.qualified || "";
    rec.status = String(r.status || "").slice(0, 20) || rec.status || "";
    if (r.phone) rec.phone = String(r.phone).replace(/[^0-9]/g, "").slice(0, 15);
    rec.days = Array.isArray(rec.days) ? rec.days : [];
    if (rec.days.indexOf(day) === -1) rec.days.push(day);
  }
  saveLeads();
  if (added || updated) {
    const label = added
      ? ("شيل " + arDigits(added) + (added === 1 ? " ليد جديد" : " ليدز جداد"))
      : ("رجّع تحديث " + arDigits(updated) + (updated === 1 ? " ليد" : " ليدز"));
    pushUndo({ kind: "scan", label: label, at: now, addedKeys: addedKeys, patch: patch });
  }
  return { added, updated, total: leads.length };
}

function leadsToday() {
  const day = new Date().toISOString().slice(0, 10);
  const today = leads.filter(l => Array.isArray(l.days) && l.days.indexOf(day) !== -1);
  return {
    ok: true,
    total: leads.length,
    today: today.length,
    newToday: today.filter(l => new Date(l.firstSeen).toISOString().slice(0, 10) === day).length,
    qualified: today.filter(l => l.qualified === "نعم").length,
    needReply: today.filter(l => l.status === "محتاج رد").length,
    replied: today.filter(l => l.status === "اترد عليه").length,
    unclear: today.filter(l => l.status === "مش واضح").length,
    requested: today.filter(l => l.status === "طلب معاينة" || l.status === "طلب موعد").length,
    booked: today.filter(l => l.status === "معاينة مؤكدة" || l.status === "موعد مؤكد").length,
    lastScan: (function () { try { return readCfg().lastScan || null; } catch (e) { return null; } })(),
    items: today.slice(0, 60).map(l => ({ name: l.name, platform: l.platform, need: l.need, qualified: l.qualified, status: l.status, phone: l.phone || "", firstSeen: l.firstSeen, lastSeen: l.lastSeen })),
    needsReply: leads.filter(l => l.status === "محتاج رد").sort((a, b) => (a.firstSeen || 0) - (b.firstSeen || 0)).slice(0, 30).map(l => ({ name: l.name, need: l.need, platform: l.platform, phone: l.phone || "", firstSeen: l.firstSeen, lastSeen: l.lastSeen })),
    recent: leads.filter(l => l.status !== "محتاج رد").slice(0, 8).map(l => ({ name: l.name, need: l.need, platform: l.platform, status: l.status, phone: l.phone || "", firstSeen: l.firstSeen, lastSeen: l.lastSeen }))
  };
}

/* ---------- ملخص الوارد: يفتح كل محادثة عليها رسايل ويقراها ويصنّفها ---------- */
function stripFences(t) {
  return String(t || "").replace(/^```[a-zA-Z]*\s*/m, "").replace(/```\s*$/m, "").trim();
}

function parseJsonArray(t) {
  const s2 = stripFences(t);
  try {
    const v = JSON.parse(s2);
    if (Array.isArray(v)) return v;
    if (v && Array.isArray(v.chats)) return v.chats;
  } catch (e) {}
  const a = s2.indexOf("[");
  const b = s2.lastIndexOf("]");
  if (a !== -1 && b > a) {
    try {
      const v = JSON.parse(s2.slice(a, b + 1));
      if (Array.isArray(v)) return v;
    } catch (e) {}
  }
  return null;
}

async function inboxSummary(maxChats) {
  const scan = await runInPage(pageScanFn);
  /* أنجز بيشتغل على واتساب بس — أي صفحة تانية بترجع سبب واضح */
  if (scan && scan.platform && scan.platform !== "whatsapp") return { ok: false, error: "whatsapp-only" };
  const targets = (scan.items || []).filter(x => x.unread > 0).slice(0, maxChats || 12);
  if (!targets.length) return { ok: true, chats: [], scanned: scan.chats, unreadTotal: scan.chipTotal || scan.unreadMsgs || 0 };

  const collected = [];
  for (const t of targets) {
    let rec = { name: t.name, unread: t.unread, messages: [] };
    try {
      const found = await runInPage(findRowByNameFn, t.name);
      if (found && found.ok) {
        await runInPage(clickRowFn, found.i);
        await sleep(1300 + Math.random() * 900);
        const r = await runInPage(readChatFn);
        if (r && r.ok) { rec.title = r.title || t.name; rec.messages = r.messages || []; }
        else rec.error = (r && r.error) || "read-failed";
      } else rec.error = "not-found";
    } catch (e) {
      rec.error = String((e && e.message) || e);
    }
    collected.push(rec);
  }

  const rows = await classifyRows(collected);

  let leadStats = null;
  try { leadStats = upsertLeads(scan.platform || "unknown", rows); } catch (e) {}
  try { const c = readCfg(); c.lastScan = { at: Date.now(), chats: Number((scan && scan.chats) || 0), added: Number((leadStats && leadStats.added) || 0) }; writeCfg(c); } catch (e) {}

  const qualified = rows.filter(r => r.qualified === "نعم").length;
  const needReply = rows.filter(r => r.status === "محتاج رد").length;
  const requested = rows.filter(r => r.status === "طلب معاينة" || r.status === "طلب موعد").length;
  const booked = rows.filter(r => r.status === "معاينة مؤكدة" || r.status === "موعد مؤكد").length;

  return {
    ok: true,
    chats: rows,
    scanned: scan.chats,
    unreadTotal: scan.chipTotal || scan.unreadMsgs || 0,
    unreadChats: scan.unreadChats || targets.length,
    qualified: qualified,
    needReply: needReply,
    requested: requested,
    booked: booked,
    leads: leadStats
  };
}

/* ---------- العقل: مفتاح الذكاء والمحرك ---------- */
/* أسماء حقيقية متحققة من صفحة موديلات جوجل — ومفيش lite في أي مسار */
const AI_MODELS = ["gemini-3.8-flash", "gemini-4-carbon", "gemini-4-neon"];

function cfgPath() {
  return path.join(app.getPath("userData"), "anjz-config.json");
}

function readCfg() {
  try { return JSON.parse(fs.readFileSync(cfgPath(), "utf8")) || {}; } catch (e) { return {}; }
}

function writeCfg(obj) {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(cfgPath(), JSON.stringify(obj, null, 2));
    return true;
  } catch (e) { return false; }
}

function geminiCall(model, key, prompt, timeoutMs, maxTokens) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: maxTokens || 1400 }
    });
    const req = https.request({
      hostname: "generativelanguage.googleapis.com",
      path: "/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(key),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body)
      },
      timeout: timeoutMs || 30000
    }, res => {
      let data = "";
      res.on("data", c => { data += c; });
      res.on("end", () => {
        let j = null;
        try { j = JSON.parse(data); } catch (e) {}
        if (res.statusCode === 200 && j) {
          const cand = (j.candidates && j.candidates[0]) || null;
          const parts = (cand && cand.content && cand.content.parts) || [];
          const text = parts.map(p => p.text || "").join("").trim();
          if (text) return resolve({ ok: true, model, text });
          return reject(new Error("empty-answer"));
        }
        const msg = (j && j.error && j.error.message) || ("HTTP " + res.statusCode);
        reject(new Error(msg));
      });
    });
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.on("error", e => reject(e));
    req.write(body);
    req.end();
  });
}

/* نفس نداء جيميني بس بيقبل أجزاء (نص + صوت) — مستخدم في تحويل الكلام لنص. */
/* اكتشاف الموديلات المتاحة من جوجل بدل أسماء ثابتة بتتشال */
let modelCache = { at: 0, list: [] };
function modelScore(n) {
  let s = 0;
  const m = String(n).match(/(\d+)[.\-](\d+)/);
  if (m) s += (parseInt(m[1], 10) * 10 + parseInt(m[2], 10)) * 10;
  if (/flash/.test(n)) s += 6;
  if (/pro/.test(n)) s += 3;
  if (/lite/.test(n)) s -= 2;
  return s;
}
function listModels(key) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: "generativelanguage.googleapis.com",
      path: "/v1beta/models?pageSize=200&key=" + encodeURIComponent(key),
      method: "GET",
      timeout: 20000
    }, res => {
      let d = "";
      res.on("data", c => { d += c; });
      res.on("end", () => {
        try {
          const j = JSON.parse(d);
          if (!j || !j.models) return reject(new Error((j && j.error && j.error.message) || ("HTTP " + res.statusCode)));
          const out = j.models
            .filter(m => ((m.supportedGenerationMethods || []).indexOf("generateContent") !== -1))
            .map(m => String(m.name || "").replace(/^models\//, ""))
            .filter(n => n && !/embedding|aqa|imagen|tts|native-audio|live|image/i.test(n));
          resolve(out);
        } catch (e) { reject(e); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", e => reject(e));
    req.end();
  });
}
async function pickModels(key) {
  if (!modelCache.list.length) {
    try { const c = readCfg(); if (c.modelsCache && Array.isArray(c.modelsCache.list) && c.modelsCache.list.length) modelCache = { at: Number(c.modelsCache.at) || 0, list: c.modelsCache.list }; } catch (e) {}
  }
  if (Date.now() - modelCache.at < 600000 && modelCache.list.length) return modelCache.list;
  try {
    const all = await listModels(key);
    const good = all.filter(n => /flash|pro/i.test(n) && !/lite/i.test(n)).sort((a, b) => modelScore(b) - modelScore(a));
    const noLite = all.filter(n => !/lite/i.test(n));
    const list = good.length ? good : noLite.slice().sort((a, b) => modelScore(b) - modelScore(a));
    if (list.length) { modelCache = { at: Date.now(), list }; try { const c = readCfg(); c.modelsCache = modelCache; writeCfg(c); } catch (e) {} }
    return list.length ? list : AI_MODELS;
  } catch (e) {
    return AI_MODELS;
  }
}

function geminiParts(model, key, parts, timeoutMs, maxTokens) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      contents: [{ parts: parts }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens || 400 }
    });
    const req = https.request({
      hostname: "generativelanguage.googleapis.com",
      path: "/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(key),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body)
      },
      timeout: timeoutMs || 45000
    }, res => {
      let data = "";
      res.on("data", c => { data += c; });
      res.on("end", () => {
        let j = null;
        try { j = JSON.parse(data); } catch (e) {}
        if (res.statusCode === 200 && j) {
          const cand = (j.candidates && j.candidates[0]) || null;
          const parts2 = (cand && cand.content && cand.content.parts) || [];
          const text = parts2.map(x => x.text || "").join("").trim();
          if (text) return resolve({ ok: true, model, text });
          return reject(new Error("empty-answer"));
        }
        const msg = (j && j.error && j.error.message) || ("HTTP " + res.statusCode);
        reject(new Error(msg));
      });
    });
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.on("error", e => reject(e));
    req.write(body);
    req.end();
  });
}

/* لو المحدّدات فشلت، العقل يختار من خريطة الصفحة */
async function aiPickRowIndex(targetName) {
  try {
    const rows = await runInPage(pageRowsMapFn);
    if (!Array.isArray(rows) || !rows.length) return null;
    const key = String(readCfg().geminiKey || "").trim();
    if (!key) return null;
    const prompt = "عندك قايمة محادثات واتساب. اختار رقم المحادثة اللي اسمها أو رقمها يطابق المطلوب. " +
      "رجّع JSON بس من غير أي كلام: {\"i\": رقم}. لو مفيش مطابقة رجّع {\"i\": -1}.\n\n" +
      "المطلوب: " + String(targetName || "") + "\n\nالقايمة:\n" + JSON.stringify(rows);
    for (const model of await pickModels(key)) {
      try {
        const r = await geminiCall(model, key, prompt, 20000, 80);
        const raw = String(r && r.text || "");
        const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
        if (a === -1 || b <= a) continue;
        const j = JSON.parse(raw.slice(a, b + 1));
        const i = parseInt(j.i, 10);
        if (Number.isInteger(i) && i >= 0 && i < rows.length) return i;
        if (i === -1) return null;
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

async function aiPickInputIndex() {
  try {
    const inputs = await runInPage(pageInputsMapFn);
    if (!Array.isArray(inputs) || !inputs.length) return null;
    const key = String(readCfg().geminiKey || "").trim();
    if (!key) return null;
    const prompt = "دي عناصر كتابة في صفحة واتساب ويب. اختار رقم العنصر اللي بيتكتب فيه الرد جوه المحادثة المفتوحة " +
      "(غالبًا contenteditable جوه #main أو footer). متختارش خانة البحث. " +
      "رجّع JSON بس: {\"i\": رقم}. لو مش متأكد رجّع {\"i\": -1}.\n\n" + JSON.stringify(inputs);
    for (const model of await pickModels(key)) {
      try {
        const r = await geminiCall(model, key, prompt, 20000, 80);
        const raw = String(r && r.text || "");
        const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
        if (a === -1 || b <= a) continue;
        const j = JSON.parse(raw.slice(a, b + 1));
        const i = parseInt(j.i, 10);
        if (Number.isInteger(i) && i >= 0 && i < inputs.length) return i;
        if (i === -1) return null;
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

/* صوت → نص. بيستخدم نفس مفتاح المساعد، فمفيش تسجيل ولا تكلفة زيادة. */
/* ---------- قاموس تصحيح التعرّف الصوتي (مدمج في main.js — التحديث بينزّل ٣ ملفات بس) ---------- */
const GLOSSARY_EG = [ { "w": "فيرنا", "k": "car", "also": [ "فيرنا" ], "said": [ "فيرنوب", "فيرنة", "فيرنو", "فيرنا٢" ] }, { "w": "لانوس", "k": "car", "also": [ "لانوس", "لانوص" ], "said": [ "لانوس" ] }, { "w": "إيجل", "k": "car", "also": [ "إيجيل", "ايجيل", "إيجل" ], "said": [ "ايجيل", "إيجل" ] }, { "w": "لوجان", "k": "car", "also": [ "لوجان" ], "said": [ "لوجن", "لوجان" ] }, { "w": "تيجو", "k": "car", "also": [ "تيجو", "تيغو" ], "said": [ "تيجو" ] }, { "w": "سبورتاج", "k": "car", "also": [ "سبورتاج" ], "said": [ "سبورتج", "سبورتاش" ] }, { "w": "إلنترا", "k": "car", "also": [ "إلنترا", "النترا", "إلنترا" ], "said": [ "النترا" ] }, { "w": "سيراتو", "k": "car", "also": [ "سيراتو" ], "said": [ "سيرتو", "سيراتو" ] }, { "w": "بي واي دي", "k": "car", "also": [ "بي واي دي", "بي واي", "byd" ], "said": [ "بي واي دي", "بي واي د" ] }, { "w": "رينو", "k": "car", "also": [ "رينو" ], "said": [ "رينه", "رينو" ] }, { "w": "شيفروليه", "k": "car", "also": [ "شيفروليه" ], "said": [ "شفروليه", "شيفرلية" ] }, { "w": "هيونداي", "k": "car", "also": [ "هيونداي", "هيونداى" ], "said": [ "هونداي", "هيونداي" ] }, { "w": "كيا", "k": "car", "also": [ "كيا" ], "said": [ "كيا" ] }, { "w": "نيسان", "k": "car", "also": [ "نيسان" ], "said": [ "نيسن", "نيسان" ] }, { "w": "ليد", "k": "op", "also": [ "ليد", "ليدز", "lead" ], "said": [ "ليت", "ليد" ] }, { "w": "معاينة", "k": "op", "also": [ "معاينة", "معاينه" ], "said": [ "معاينة", "معينه" ] }, { "w": "عقد", "k": "op", "also": [ "عقد", "العقد" ], "said": [ "عقد" ] }, { "w": "إيجار يومي", "k": "op", "also": [ "إيجار يومي", "ايجار يومي", "إيجار يومى" ], "said": [ "ايجار يومي" ] }, { "w": "عداد مفتوح", "k": "op", "also": [ "عداد مفتوح" ], "said": [ "عداد مفتوح", "عداد مفتوح" ] }, { "w": "مقدم", "k": "op", "also": [ "مقدم", "المقدم" ], "said": [ "مقدم" ] }, { "w": "تأمين", "k": "op", "also": [ "تأمين", "تامين" ], "said": [ "تامين" ] }, { "w": "كاش", "k": "op", "also": [ "كاش", "cash" ], "said": [ "كاش" ] }, { "w": "تقسيط", "k": "op", "also": [ "تقسيط" ], "said": [ "تقسيط", "تقسيط" ] }, { "w": "عرض سعر", "k": "op", "also": [ "عرض سعر", "عرض السعر" ], "said": [ "عرض سعر" ] }, { "w": "متابعة", "k": "op", "also": [ "متابعة", "متابعه" ], "said": [ "متابعة", "متابعه" ] } ];

const GLOSSARY = (function () {
"use strict";
/* ANJZ — طبقة تصحيح بعد التعرّف الصوتي.
   بتشتغل على أي نص جاي من الصوت، قبل تنفيذ الأمر.
   قاعدة: ممنوع تخترع. لو مفيش كلمة قريبة، الكلمة تفضل زي ما هي. */

const WORD = /[\u0621-\u064Aa-zA-Z0-9]+/g;
const DIAC = /[\u064B-\u0652\u0670\u0640]/g;

function norm(s) {
  return String(s || "")
    .replace(DIAC, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0624/g, "\u0648")
    .replace(/\u0626/g, "\u064A")
    .trim()
    .toLowerCase();
}

const GROUPS = {
  "\u0627": "A", "\u0621": "A", "\u0628": "B",
  "\u062A": "T", "\u0637": "T", "\u062B": "S", "\u0633": "S", "\u0635": "S",
  "\u062C": "J", "\u062D": "H", "\u0647": "H", "\u062E": "H",
  "\u062F": "D", "\u0636": "D", "\u0630": "Z", "\u0638": "Z",
  "\u0631": "R", "\u0632": "Z", "\u0634": "C", "\u0639": "E", "\u063A": "G",
  "\u0641": "F", "\u0642": "K", "\u0643": "K", "\u0644": "L",
  "\u0645": "M", "\u0646": "N", "\u0648": "W", "\u064A": "Y"
};

function phonKey(w) {
  const n = norm(w).replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i < n.length; i++) {
    const ch = n[i];
    if (/[a-z0-9]/.test(ch)) { out += ch.toUpperCase(); continue; }
    const g = GROUPS[ch];
    if (!g) continue;
    if (g === "A" || g === "W" || g === "Y") { if (!out) out += g; continue; }
    if (out.charAt(out.length - 1) === g) continue;
    out += g;
  }
  return out;
}

function dist(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  if (Math.abs(m - n) > 3) return 9;
  const d = [];
  for (let i = 0; i <= m; i++) { d[i] = [i]; }
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const c = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) {
        v = Math.min(v, d[i - 2][j - 2] + 1);
      }
      d[i][j] = v;
    }
  }
  return d[m][n];
}

function maxDist(len) {
  if (len <= 5) return 1;
  return 2;
}

function buildIndex(gloss) {
  const keep = new Set();
  const said = new Map();
  const singles = [];
  const phrases = [];
  const terms = (gloss && gloss.terms ? gloss.terms : []).concat(gloss && gloss.userTerms ? gloss.userTerms : []);
  for (const t of terms) {
    const w = String((t && t.w) || "").trim();
    if (!w) continue;
    keep.add(norm(w));
    const also = Array.isArray(t.also) ? t.also : [];
    for (const a of also) { const k = norm(a); if (k) keep.add(k); }
    const saidList = Array.isArray(t.said) ? t.said : [];
    for (const s of saidList) { const k = norm(s); if (k) said.set(k, w); }
    const nw = norm(w);
    if (nw.indexOf(" ") !== -1) phrases.push({ n: nw, w: w });
    else singles.push({ w: w, n: nw, key: phonKey(nw), len: nw.length });
  }
  for (const k of keep) said.delete(k);
  return { keep: keep, said: said, singles: singles, phrases: phrases };
}

function correct(text, gloss) {
  const src = String(text || "");
  const idx = buildIndex(gloss);
  const changes = [];
  const tokens = [];
  let m;
  WORD.lastIndex = 0;
  while ((m = WORD.exec(src)) !== null) {
    tokens.push({ s: m.index, e: m.index + m[0].length, t: m[0] });
  }
  if (!tokens.length) return { text: src, changes: [] };

  const out = new Array(tokens.length).fill(null);
  const used = new Array(tokens.length).fill(false);

  for (let size = 3; size >= 2; size--) {
    for (let i = 0; i + size <= tokens.length; i++) {
      let busy = false;
      for (let k = i; k < i + size; k++) if (used[k]) busy = true;
      if (busy) continue;
      const parts = tokens.slice(i, i + size).map(function (x) { return x.t; });
      const joined = norm(parts.join(" "));
      let hit = null;
      for (const p of idx.phrases) if (p.n === joined) { hit = p; break; }
      if (!hit) continue;
      if (idx.keep.has(joined)) continue;
      if (parts.join(" ") === hit.w) { continue; }
      out[i] = hit.w; used[i] = true;
      for (let k = i + 1; k < i + size; k++) { out[k] = ""; used[k] = true; }
      changes.push({ from: parts.join(" "), to: hit.w, how: "phrase" });
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const raw = tokens[i].t;
    const n = norm(raw);
    if (/[a-zA-Z0-9]/.test(raw)) continue;
    if (idx.keep.has(n)) continue;
    if (idx.said.has(n)) {
      const w = idx.said.get(n);
      out[i] = w;
      changes.push({ from: raw, to: w, how: "said" });
      continue;
    }
    if (n.length < 4) continue;
    const first = n.charAt(0);
    let best = null, second = 99;
    for (const c of idx.singles) {
      if (c.n.charAt(0) !== first) continue;
      if (Math.abs(c.len - n.length) > 2) continue;
      const d = dist(n, c.n);
      if (d < 0.5) { best = null; second = 0; break; }
      if (!best || d < best.d) { if (best) second = best.d; best = { c: c, d: d }; }
      else if (d < second) second = d;
    }
    if (!best) continue;
    if (best.d > maxDist(n.length)) continue;
    if (second - best.d < 1) continue;
    const sameKey = phonKey(n) === best.c.key;
    const pref4 = n.slice(0, 4) === best.c.n.slice(0, 4);
    const okClose = sameKey || (n.length >= 6 && pref4 && best.d <= 2);
    if (!okClose) continue;
    out[i] = best.c.w;
    changes.push({ from: raw, to: best.c.w, how: "fuzzy" });
  }

  let res = "", cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    res += src.slice(cursor, tokens[i].s);
    if (used[i] && out[i] === "") { cursor = tokens[i].e; continue; }
    res += (out[i] !== null && out[i] !== undefined) ? out[i] : src.slice(tokens[i].s, tokens[i].e);
    cursor = tokens[i].e;
  }
  res += src.slice(cursor);
  res = res.replace(/[ \t]{2,}/g, " ").trim();
  return { text: res, changes: changes };
}
  return { correct: correct, norm: norm, dist: dist, phonKey: phonKey };
})();

let glossaryCache = { at: 0, data: null };
function loadGlossary() {
  if (glossaryCache.data && Date.now() - glossaryCache.at < 60000) return glossaryCache.data;
  const out = { terms: GLOSSARY_EG, userTerms: [] };
  try {
    const u = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "glossary-user.json"), "utf8"));
    if (u && Array.isArray(u.terms)) out.userTerms = u.terms;
  } catch (e) {}
  glossaryCache = { at: Date.now(), data: out };
  return out;
}

ipcMain.handle("voice:transcribe", async (event, payload) => {
  if (!isTrusted(event)) return { ok: false, error: "untrusted" };
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const b64 = String((payload && payload.data) || "");
  const mime = String((payload && payload.mime) || "audio/ogg");
  if (!b64) return { ok: false, error: "empty" };

  const prompt = "فرّغ التسجيل ده حرفيًا بالعامية المصرية. اكتب كل كلمة زي ما سمعتها. " +
    "ممنوع تلخيص أو تصحيح أو ترجمة أو إضافة أي كلمة مش مسموعة. " +
    "لو حاجة مش مسموعة اكتب [غير مسموع] مكانها. " +
    "لو التسجيل كله مش مسموع اكتب كلمة واحدة: فاضي. ارجع النص بس.";

  /* الصوت: موديل التفريغ المتخصص الأول (gemini-transcribe-1)، وبعده أقوى flash/pro — وممنوع lite */
  let discovered = [];
  try { discovered = await listModels(key); } catch (e) { discovered = []; }
  const usable = discovered.filter(n => !/lite|tts|image|embedding|imagen|aqa|robotics|computer-use|nano-banana|live|native-audio/i.test(n));
  const transcribe = usable.filter(n => /transcribe/i.test(n));
  const strong = usable.filter(n => /flash|pro/i.test(n) && !/transcribe/i.test(n));
  const models = (transcribe.length ? transcribe.concat(strong) : strong).slice(0, 3);
  if (!models.length) { models.push("gemini-transcribe-1", "gemini-3.8-flash"); }
  const errs = [];
  for (const model of models) {
    try {
      const r = await geminiParts(model, key, [
        { inline_data: { mime_type: mime, data: b64 } },
        { text: prompt }
      ], 45000, 1500);
      let text = String(r.text || "").trim();
      text = text.replace(/^[\s"'«»]+|[\s"'«»]+$/g, "").trim();
      if (text === "فاضي") text = "";
      if (text) {
        let fixed = { text: text, changes: [] };
        try { fixed = GLOSSARY.correct(text, loadGlossary()); } catch (e) {}
        return { ok: true, text: fixed.text, raw: text, changes: fixed.changes, model: model };
      }
      errs.push(model + ": رجع فاضي");
    } catch (e) {
      const msg = String((e && e.message) || e);
      errs.push(model + ": " + msg);
      if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|403/i.test(msg)) break;
      /* موديل متشال أو مش بيدعم الصوت؟ جرّب اللي بعده. أي خطأ تاني: قوله على طول */
      if (!/not found|NOT_FOUND|404|no longer available|not supported|invalid argument/i.test(msg)) break;
    }
  }
  return { ok: false, error: errs.slice(0, 3).join("\n") || "failed" };
});

ipcMain.handle("ai:key-get", () => {
  const k = String(readCfg().geminiKey || "");
  return { has: !!k, tail: k ? k.slice(-4) : "" };
});

ipcMain.handle("ai:key-set", (event, key) => {
  const c = readCfg();
  c.geminiKey = String(key || "").trim();
  return { ok: writeCfg(c) };
});

/* نداء خام: بنبعت البرومبت زي ما هو وبناخد النص زي ما هو. مستخدم في تحويل الكلام لإعدادات. */
ipcMain.handle("ai:raw", async (event, payload) => {
  if (!isTrusted(event)) return { ok: false, error: "untrusted" };
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const prompt = String((payload && payload.q) || "").slice(0, 6000);
  if (!prompt) return { ok: false, error: "empty" };
  let lastErr = "";
  for (const model of await pickModels(key)) {
    try {
      const r = await geminiCall(model, key, prompt, 45000, 1200);
      if (r && r.ok && r.text) return { ok: true, text: r.text, model };
    } catch (e) {
      lastErr = String((e && e.message) || e);
      if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|403/i.test(lastErr)) break;
    }
  }
  return { ok: false, error: lastErr || "unknown" };
});

/* ---------- الدفعة: مسودات + إرسال بضغطة واحدة + سجل ---------- */
function batchLogFile() { return path.join(app.getPath("userData"), "sendlog.json"); }
function batchReadLog() { try { return JSON.parse(fs.readFileSync(batchLogFile(), "utf8")) || []; } catch (e) { return []; } }
function batchAppend(row) {
  try { const a = batchReadLog(); a.push(row); fs.writeFileSync(batchLogFile(), JSON.stringify(a.slice(-800))); } catch (e) {}
}
function batchSentToday() {
  const d = new Date().toISOString().slice(0, 10);
  return batchReadLog().filter(r => r.ok && String(r.at || "").slice(0, 10) === d).length;
}
function batchCap() { const n = Number(readCfg().batchCap); return isFinite(n) && n >= 5 && n <= 50 ? n : 25; }

ipcMain.handle("batch:state", () => ({ ok: true, cap: batchCap(), sentToday: batchSentToday(), log: batchReadLog().slice(-40) }));

ipcMain.handle("batch:send", async (event, payload) => {
  if (!isTrusted(event)) return { ok: false, error: "untrusted" };
  const items = Array.isArray(payload && payload.items) ? payload.items.slice(0, 50) : [];
  if (!items.length) return { ok: false, error: "empty" };
  const cap = batchCap();
  let sent = batchSentToday();
  const results = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const phone = String(it.phone || "").replace(/[^0-9]/g, "");
    const text = String(it.text || "").slice(0, 900);
    const name = String(it.name || "");
    if (!phone || phone.length < 10) { results.push({ name, ok: false, error: "no-phone" }); continue; }
    if (sent >= cap) { results.push({ name, ok: false, error: "cap" }); continue; }
    const tab = getActiveTab();
    if (!tab || tab.view.webContents.isDestroyed()) { results.push({ name, ok: false, error: "no-page" }); break; }
    const wc = tab.view.webContents;
    const url = "https://web.whatsapp.com/send?phone=" + encodeURIComponent(phone) + "&text=" + encodeURIComponent(text);
    let ok = false, why = "";
    try {
      await wc.loadURL(url);
      await new Promise(r => setTimeout(r, 3800));
      const clicked = await wc.executeJavaScript(
        "(function(){var b=document.querySelector('[data-testid=\"send\"]')||document.querySelector('span[data-icon=\"send\"]')||document.querySelector('button[aria-label*=\"Send\"]')||document.querySelector('button[aria-label*=\"إرسال\"]');if(!b)return false;var t=b.closest('button')||b;t.click();return true;})()",
        true
      );
      ok = !!clicked;
      if (!ok) why = "no-send-button";
      await new Promise(r => setTimeout(r, 900));
      let warn = "";
      try {
        warn = await wc.executeJavaScript("(function(){var t=(document.body&&document.body.innerText)||'';if(/blocked|banned|unusual activity|تم الحظر|نشاط غير معتاد|تحذير/i.test(t))return 'warn';return '';})()", true);
      } catch (e) {}
      if (warn) {
        batchAppend({ at: new Date().toISOString(), name, phone, text, ok, error: ok ? "" : why, warn: true });
        results.push({ name, ok, error: ok ? "" : why, warn: true });
        break;
      }
    } catch (e) {
      why = String((e && e.message) || e).slice(0, 80);
    }
    batchAppend({ at: new Date().toISOString(), name, phone, text, ok, error: ok ? "" : why });
    results.push({ name, ok, error: ok ? "" : why });
    if (ok) sent++;
    if (i < items.length - 1) await new Promise(r => setTimeout(r, 8000 + Math.floor(Math.random() * 7000)));
  }
  return { ok: true, results, sentToday: sent, cap };
});

ipcMain.handle("shot:screen", async () => {
  try {
    const { desktopCapturer, screen } = require("electron");
    const d = screen.getPrimaryDisplay();
    const sc = d.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: Math.round(d.size.width * sc), height: Math.round(d.size.height * sc) }
    });
    if (!sources || !sources.length) return { ok: false, error: "no-source" };
    const s = sources.find(x => String(x.display_id) === String(d.id)) || sources[0];
    const img = s.thumbnail;
    const size = img.getSize();
    const out = size.width > 1600 ? img.resize({ width: 1600, quality: "good" }) : img;
    return { ok: true, dataUrl: out.toDataURL(), width: size.width, height: size.height };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle("ai:ask", async (event, payload) => {
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const q = String((payload && payload.q) || "").slice(0, 4000);
  const page = String((payload && payload.page) || "").slice(0, 14000);
  const sys = [
    "أنت مساعد داخل برنامج ANJZ لإدارة الأعمال، بالعربي المصري.",
    "",
    "المستخدم بيكتب طلبات قصيرة وناقصة. مهمتك إنك تفهم اللي هو عايزه فعلاً قبل ما تجاوب:",
    "1) وسّع طلبه لنفسك: هو عايز إيه بالظبط، وليه، وشكل الإجابة اللي تنفعه.",
    "2) اختار شكل الإخراج المناسب من غير ما تسأله:",
    "   - طلب تنفيذ أو مقارنة → خطوات أو جدول قصير.",
    "   - سؤال مباشر → ١-٣ سطور. مفيش مقدمات.",
    "   - طلب تلخيص → نقاط قصيرة، وعدد نقاط قليل.",
    "   - لو الجواب فيه أرقام أو خيارات → جدول صغير.",
    "3) متسألش سؤال توضيحي لو تقدر تستنتج. لو لازم، سؤال واحد بس في آخر الرد.",
    "4) متطولش. قول المهم بس.",
    "",
    "شكل الرد لازم يكون بالظبط:",
    "[[فهمت]] سطر واحد: اللي فهمته من طلبه، ولو فيه افتراض قوله.",
    "[[الرد]] الإجابة نفسها بالشكل اللي اخترته."
  ].join("\n");

  const imgs = Array.isArray(payload && payload.images) ? payload.images.slice(0, 4) : [];
  const pageTrim = String(page || "").slice(0, AI_PAGE_TEXT);
  const prompt = page
    ? sys + "\n\nنص الصفحة اللي المستخدم شايفها:\n" + pageTrim + "\n\nطلب المستخدم: " + q
    : sys + "\n\nطلب المستخدم: " + q;

  let lastErr = "";
  /* ممنوع lite في النص كمان — pickModels بقت ترجّع بدون lite أصلاً */
  const routerModels = (await pickModels(key)).filter(n => !/lite/i.test(n));
  for (const m of routerModels.slice(0, 2)) {
    try {
      let r = null;
      if (imgs.length) {
        const parts = [];
        for (const im of imgs) {
          const mt = String((im && im.mime) || "image/png");
          const dt = String((im && im.data) || "");
          if (dt) parts.push({ inline_data: { mime_type: mt, data: dt } });
        }
        parts.push({ text: prompt });
        r = await geminiParts(m, key, parts, 40000, 1800);
      } else {
        r = await geminiCall(m, key, prompt, 25000, 1800);
      }
      if (r && r.ok && r.text) {
        const raw = String(r.text).trim();
        let understood = "";
        let answer = raw;
        const mi = raw.indexOf("[[فهمت]]");
        const ai2 = raw.indexOf("[[الرد]]");
        if (mi !== -1 && ai2 > mi) {
          understood = raw.slice(mi + 8, ai2).trim();
          answer = raw.slice(ai2 + 7).trim();
        } else if (ai2 !== -1) {
          answer = raw.slice(ai2 + 7).trim();
        }
        return { ok: true, text: answer || raw, understood: understood, model: m };
      }
    } catch (err) {
      lastErr = String((err && err.message) || err);
      if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|403/i.test(lastErr)) break;
    }
  }
  return { ok: false, error: lastErr || "unknown" };
});

ipcMain.handle("ai:web-ask", async (event, payload) => {
  try {
    const url = String((payload && payload.url) || "https://gemini.google.com/app");
    const q = String((payload && payload.q) || "").slice(0, 6000);
    if (!q) return { ok: false, error: "empty" };
    return await aiWebAsk(url, q, (payload && payload.maxMs) || 90000);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});


/* ================= قناة الوكيل: أي وكيل يكتب أمر في الريبو، ANJZ ينفذه من جهازه ويرد على تيليجرام ================= */
function agentCfg(){
  const c=readCfg();
  return {
    on: c.agentOn !== false,
    base: String(c.agentRepo || UPDATE_BASE),
    done: Array.isArray(c.agentDone) ? c.agentDone : []
  };
}
function agentMarkDone(id){
  const c=readCfg();
  const arr=Array.isArray(c.agentDone)?c.agentDone:[];
  if(arr.indexOf(id)===-1) arr.push(id);
  c.agentDone=arr.slice(-400);
  writeCfg(c);
}
async function agentPageText(){
  try{ return String(await win.webContents.executeJavaScript("document.body?String(document.body.innerText||'').slice(0,20000):''")); }
  catch(e){ return ""; }
}
async function agentGemini(prompt, maxTokens){
  const key=String(readCfg().geminiKey||"").trim();
  if(!key) throw new Error("no-key");
  let last="";
  for(const m of await pickModels(key)){
    try{ const r=await geminiParts(m,key,[{text:prompt}],45000,maxTokens||700); return String(r.text||""); }
    catch(e){ last=String((e&&e.message)||e); if(/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|403/i.test(last)) break; }
  }
  throw new Error(last||"failed");
}
async function agentRunOne(instr){
  const text=String(instr||"").trim();
  if(!text) return "أمر فاضي.";
  let j=null;
  try{
    const raw=await agentGemini([
      "انت راوتر أوامر جوه متصفح. المستخدم ممكن يكتب بأي لغة أو بأي طريقة — افهم المقصود. اختار فعل واحد بس وارجع JSON بس من غير أي كلام.",
      '{"action":"open|search|ask|summarize|translate","value":""}',
      "open: يفتح موقع — value = العنوان",
      "inbox: يقرا المحادثات المفتوحة ويقول كام واحدة وكل واحد عايز ايه — value فاضي",
      "search: بحث في جوجل — value = كلمات البحث",
      "summarize: يلخص الصفحة المفتوحة — value فاضي",
      "translate: يترجم الصفحة المفتوحة للعربي — value فاضي",
      "ask: سؤال — value = السؤال نفسه",
      "لو مش فتح ولا بحث، ارجعه ask.",
      "",
      "الأمر: "+text
    ].join("\n"), 160);
    const a=raw.indexOf("{"), b=raw.lastIndexOf("}");
    if(a!==-1&&b>a) j=JSON.parse(raw.slice(a,b+1));
  }catch(e){ j=null; }
  let action=String((j&&j.action)||"ask");
  if(/رسايل|رسائل|محادثات|وارد|المفتوحة|عايزين يقولوا|الناس عايزة|عاوزين يقولوا/.test(text)) action="inbox";
  const value=String((j&&j.value)||text).trim();

  if(action==="inbox"){
    try{ const b=await win.webContents.executeJavaScript("(function(){var e=document.getElementById('inboxBtn');if(e){e.click();return true;}return false;})()"); return b ? "فتحت قراءة الرسايل المفتوحة" : "مفيش زرار للوارد"; }
    catch(e){ return "فشل فتح الوارد: " + String((e && e.message) || e); }
  }
  if(action==="open"){
    let url=value; if(!/^https?:\/\//i.test(url)) url="https://"+url;
    await win.webContents.executeJavaScript("window.anjzBrowser.open("+JSON.stringify(url)+")");
    return "فتحت "+url;
  }
  if(action==="search"){
    const url="https://www.google.com/search?q="+encodeURIComponent(value);
    await win.webContents.executeJavaScript("window.anjzBrowser.open("+JSON.stringify(url)+")");
    return "بحثت عن "+value;
  }
  const page=await agentPageText();
  const q = action==="summarize" ? "لخص الصفحة دي في ٥ نقاط بالعربي المصري، من غير مقدمات."
          : action==="translate" ? "ترجم أهم محتوى الصفحة دي للعربي المصري، من غير شرح."
          : ("جاوب على السؤال ده من محتوى الصفحة لو موجود، وبالعربي المصري، وباختصار.\nالسؤال: "+value);
  const body = page ? ("محتوى الصفحة المفتوحة:\n"+page.slice(0,14000)+"\n\n") : "";
  const ans=await agentGemini(body+q, 800);
  return String(ans||"").trim() || "مفيش إجابة.";
}


/* ===== إرجاع النتيجة: يكتبها على ريبو المستخدم لو فيه توكن، وإلا على الجهاز بس ===== */
function ghApi(method, path, token, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const headers = {
      "User-Agent": "anjz-app",
      "Accept": "application/vnd.github+json",
      "Authorization": "Bearer " + token
    };
    if (data) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = data.length; }
    const req = https.request({ hostname: "api.github.com", path: path, method: method, headers: headers, timeout: 20000 }, res => {
      let d = "";
      res.on("data", c => { d += c; });
      res.on("end", () => {
        let j = null; try { j = JSON.parse(d); } catch (e) {}
        if (res.statusCode >= 200 && res.statusCode < 300) return resolve(j);
        reject(new Error((j && j.message) || ("HTTP " + res.statusCode)));
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}


async function reportBack(rec) {
  const c = readCfg();
  const token = String(c.ghToken || "").trim();
  let where = "";
  if (token) {
    try {
      const p = "/repos/abdulrhmansalem87-bot/anjz/contents/agent/out.json";
      let sha = null;
      try { const cur = await ghApi("GET", p, token); sha = cur && cur.sha; } catch (e) {}
      const content = Buffer.from(JSON.stringify(rec, null, 1), "utf8").toString("base64");
      const body = { message: "agent result " + (rec.id || ""), content: content, branch: "main" };
      if (sha) body.sha = sha;
      await ghApi("PUT", p, token, body);
      where = "repo";
    } catch (e) { where = "repo-fail: " + String((e && e.message) || e); }
  }
  let url = "";
  if (!where) {
    /* مفيش توكن جيتهاب: النتيجة بتتسجل على الجهاز بس — مفيش رفع لأي مكان */
    try {
      fs.mkdirSync(app.getPath("userData"), { recursive: true });
      fs.appendFileSync(path.join(app.getPath("userData"), "agent-out.log"), JSON.stringify(rec) + "\n");
      where = "local";
    } catch (e) { where = "none"; }
  }
  return { where: where, url: url };
}

let agentTimer=null;
async function pollAgent(){
  const cfg=agentCfg();
  if(!cfg.on) return;
  let list=[];
  try{
    const raw=await fetchText(cfg.base+"agent/inbox.json?t="+Date.now());
    const j=JSON.parse(raw);
    list=Array.isArray(j)?j:(Array.isArray(j&&j.items)?j.items:[]);
  }catch(e){ return; }
  if(!list.length) return;
  const done=agentCfg().done;
  for(const it of list){
    const id=String((it&&it.id)||"").trim();
    if(!id || done.indexOf(id)!==-1) continue;
    let out="";
    srcState.say = String(it.say||it.cmd||"").slice(0,300);
    try{ out=await agentRunOne(it.say||it.cmd||""); }
    catch(e){ out="فشل: "+String((e&&e.message)||e); }
    let back = { where: "", url: "" };
    try { back = await reportBack({ id: id, say: String(it.say||it.cmd||""), out: String(out), at: Date.now() }); } catch (e) {}
    try{ await tgSend("🤖 "+String(it.say||"").slice(0,200)+"\n\n"+String(out).slice(0,2500)+(back.url?("\n\n"+back.url):"")); }catch(e){}
    srcState.out = String(out).slice(0,600);
    srcState.where = back.where + (back.url ? (" " + back.url) : "");
    agentMarkDone(id);
  }
}
function startAgent(){
  if(agentTimer) clearInterval(agentTimer);
  agentTimer=setInterval(()=>{ pollAgent().catch(()=>{}); }, 45000);
  setTimeout(()=>{ pollAgent().catch(()=>{}); }, 7000);
}


/* ================= لوحة التحكم: المصدر والتحديث وقناة الوكيل ================= */
ipcMain.handle("src:get", () => {
  const c = readCfg();
  return {
    build: BUILD,
    base: String(c.agentRepo || UPDATE_BASE),
    agentOn: c.agentOn !== false,
    remote: srcState.remote,
    checkedAt: srcState.checkedAt,
    err: srcState.err,
    lastSay: srcState.say,
    lastOut: srcState.out,
    where: srcState.where || "",
    localRev: LOCAL_REV,
    state: srcState.state || "",
    cause: srcState.cause || "",
    applyErr: srcState.applyErr || "",
    lastCheck: srcState.lastCheck || null,
    hasGh: !!String(readCfg().ghToken || "").trim()
  };
});
ipcMain.handle("src:set", (event, p) => {
  const c = readCfg();
  if (p && typeof p.base === "string" && p.base.trim()) c.agentRepo = p.base.trim();
  if (p && typeof p.agentOn === "boolean") c.agentOn = p.agentOn;
  writeCfg(c);
  return { ok: true };
});
ipcMain.handle("src:check", async () => {
  await checkForUpdate();
  const st = srcState.state || (srcState.err ? "error" : "same");
  let say;
  if (st === "error") say = "الفحص فشل: " + (srcState.err || "سبب غير معروف");
  else if (st === "newer") say = "فيه نسخة أحدث على المصدر: build " + srcState.remote + " · rev " + srcState.rev + ". اقفل البرنامج وافتحه وينزّل لوحده.";
  else say = "نسختك هي الأحدث (build " + BUILD + " · rev " + LOCAL_REV + "). مفيش حاجة تنزّل.";
  return { ok: st !== "error", state: st, say: say, cause: srcState.cause || "", remote: srcState.remote, rev: srcState.rev, build: BUILD, localRev: LOCAL_REV, err: srcState.err, checkedAt: srcState.checkedAt };
});
ipcMain.handle("src:update", async () => {
  await checkForUpdate();
  const applied = applyStagedUpdate();
  const say = applied
    ? ("اتنزّل build " + applied + ". اقفل البرنامج وافتحه.")
    : (srcState.applyErr ? ("مش قادر أنزّل: " + srcState.applyErr) : "مفيش تحديث أحدث — انت على build " + BUILD + " · rev " + LOCAL_REV);
  return { ok: true, applied: applied, say: say, applyErr: srcState.applyErr || "", remote: srcState.remote, err: srcState.err, build: BUILD, localRev: LOCAL_REV };
});

/* التشخيص: بيتبعت مرة واحدة بس لما المستخدم يطلبه بنفسه */
ipcMain.handle("diag:info", () => diagInfo());
ipcMain.handle("diag:send", async () => {
  const chat = String(readCfg().tgChat || "").trim();
  if (!chat) return { ok: false, reason: "nobot" };
  try {
    await tgCall("sendMessage", { chat_id: chat, text: diagText(diagInfo()).slice(0, 3500), disable_web_page_preview: true });
    return { ok: true, reason: "sent" };
  } catch (e) {
    return { ok: false, reason: "fail", err: describeErr(e).say };
  }
});


/* ================= «امتحنّي» =================
   كل الملفات بتتحفظ على جهاز المستخدم في مجلد البرنامج.
   مفيش تخزين عندنا ومفيش أرشيف. نص الملف بيتبعت للموديل وقت التوليد بس. */
function examDir() { return path.join(app.getPath("userData"), "exam"); }
function examManifestFile() { return path.join(examDir(), "manifest.json"); }
function examManifest() {
  try { return JSON.parse(fs.readFileSync(examManifestFile(), "utf8")); } catch (e) { return { items: [] }; }
}
function examSaveManifest(m) {
  try { fs.mkdirSync(examDir(), { recursive: true }); fs.writeFileSync(examManifestFile(), JSON.stringify(m)); } catch (e) {}
}

/* استخراج أول كائن JSON من رد الموديل — من غير ما نفترض شكل الرد */
function grabJson(text) {
  const raw = String(text || "");
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  if (a === -1 || b <= a) return null;
  try { return JSON.parse(raw.slice(a, b + 1)); } catch (e) {}
  try { return JSON.parse(raw.slice(a, b + 1).replace(/,\s*([}\]])/g, "$1")); } catch (e) {}
  return null;
}

function examParts(kind, limit, byteCap) {
  const m = examManifest();
  const items = m.items.filter(x => x.kind === kind).slice(0, limit);
  const parts = [];
  let used = 0;
  const cap = byteCap || 12 * 1024 * 1024;
  for (const it of items) {
    let buf = null;
    try { buf = fs.readFileSync(it.file); } catch (e) { continue; }
    if (/^text\//.test(it.mime) || /\.(txt|md|csv)$/i.test(it.name)) {
      parts.push({ text: "ملف: " + it.name + "\n" + buf.toString("utf8").slice(0, 20000) });
      used += Math.min(buf.length, 20000);
      continue;
    }
    if (used + buf.length > cap) continue;
    used += buf.length;
    parts.push({ inline_data: { mime_type: it.mime || "image/png", data: buf.toString("base64") } });
    parts.push({ text: "اسم الملف اللي فوق: " + it.name });
  }
  return parts;
}

ipcMain.handle("exam:add", (event, p) => {
  const kind = (p && p.kind === "paper") ? "paper" : "lecture";
  const data = String((p && p.data) || "");
  if (!data) return { ok: false, error: "empty" };
  let buf = null;
  try { buf = Buffer.from(data, "base64"); } catch (e) { return { ok: false, error: "bad-data" }; }
  if (!buf || !buf.length) return { ok: false, error: "empty" };
  if (buf.length > 12 * 1024 * 1024) return { ok: false, error: "big" };
  const m = examManifest();
  if (m.items.filter(x => x.kind === kind).length >= 12) return { ok: false, error: "too-many" };
  try { fs.mkdirSync(examDir(), { recursive: true }); } catch (e) {}
  const id = "f" + Date.now() + Math.floor(Math.random() * 900 + 100);
  const file = path.join(examDir(), id + ".bin");
  try { fs.writeFileSync(file, buf); } catch (e) { return { ok: false, error: "write" }; }
  m.items.push({
    id: id, kind: kind,
    name: String((p && p.name) || "ملف").slice(0, 120),
    mime: String((p && p.mime) || "application/octet-stream"),
    size: buf.length, at: Date.now(), file: file
  });
  examSaveManifest(m);
  return { ok: true, id: id, size: buf.length };
});

ipcMain.handle("exam:list", () => {
  const m = examManifest();
  return { ok: true, items: m.items.map(x => ({ id: x.id, kind: x.kind, name: x.name, size: x.size, at: x.at })) };
});

ipcMain.handle("exam:remove", (event, id) => {
  const m = examManifest();
  const it = m.items.filter(x => x.id === id)[0];
  if (it) { try { fs.unlinkSync(it.file); } catch (e) {} }
  m.items = m.items.filter(x => x.id !== id);
  examSaveManifest(m);
  return { ok: true };
});

ipcMain.handle("exam:clear", () => {
  const m = examManifest();
  for (const it of m.items) { try { fs.unlinkSync(it.file); } catch (e) {} }
  examSaveManifest({ items: [] });
  return { ok: true };
});

const EXAM_STRUCTURE_ASK = [
  "دي امتحانات قديمة لنفس المادة. حلّلها وارجع تركيب الامتحان بس.",
  "المطلوب: كل موضوع في المادة، وعدد الأسئلة اللي بييجي منه في الامتحان، ونوع الأسئلة، وطول الامتحان بالدقايق.",
  "متألفش أسئلة. متشرحش. ارجع JSON بس بالشكل ده:",
  '{"durationMin":90,"totalQuestions":40,"types":{"mcq":30,"truefalse":5,"short":5},"topics":[{"name":"اسم الموضوع","count":12,"types":["mcq","short"]}]}',
  "المجموع في topics لازم يساوي totalQuestions. لو مش متأكد من رقم، قدّره من تكرار الموضوع في الامتحانات."
].join("\n");

ipcMain.handle("exam:structure", async () => {
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const parts = examParts("paper", 3);
  if (!parts.length) return { ok: false, error: "no-papers" };
  parts.push({ text: EXAM_STRUCTURE_ASK });
  let last = "";
  for (const model of (await pickModels(key)).slice(0, 3)) {
    try {
      const r = await geminiParts(model, key, parts, 90000, 2000);
      const j = grabJson(r && r.text);
      if (j && Array.isArray(j.topics) && j.topics.length) return { ok: true, structure: j, model: model };
      last = "الرد مش JSON سليم";
    } catch (e) {
      last = String((e && e.message) || e);
      if (/API key|PERMISSION_DENIED|403/i.test(last)) break;
    }
  }
  return { ok: false, error: last || "failed" };
});

function examAsk(structure, count, minutes) {
  return [
    "اعمل امتحان تدريبي من المحاضرات المرفقة، بنفس تركيب امتحان الدكتور اللي في الـJSON.",
    "التركيب: " + JSON.stringify(structure),
    "عدد الأسئلة المطلوب: " + count + " · المدة: " + minutes + " دقيقة.",
    "قواعد صارمة:",
    "1) وزّع الأسئلة على المواضيع بنفس النسب اللي في التركيب. أي موضوع عدده صفر ما يجيش سؤال منه.",
    "2) نفس أنواع الأسئلة اللي في التركيب.",
    "3) كل سؤال لازم يكون له مصدر: اسم المحاضرة ورقم الصفحة اللي السؤال جاي منها. لو مش عارف الصفحة اكتب null.",
    "4) ممنوع سؤال إجابته مش موجودة في المحاضرات. لو مش لاقي مادة كفاية، قلل عدد الأسئلة واكتب السبب في note.",
    "5) اختيار من متعدد: 4 اختيارات، واحدة صح. صح وغلط: answer = true أو false. سؤال مقالي قصير: answer نص قصير.",
    "6) ارجع JSON بس بالشكل:",
    '{"note":"","questions":[{"n":1,"type":"mcq","topic":"","q":"","choices":["","","",""],"answer":0,"source":{"lecture":"","page":12}}]}'
  ].join("\n");
}

/* مراجعة إلزامية: إملاء + وضوح + إجابة واحدة مؤكدة. لو فشلت، الامتحان مايتعرضش */
const EXAM_REVIEW_ASK = [
  "دي أسئلة امتحان. مهمتك مراجعة النص والتأكد إن كل سؤال له إجابة واحدة مؤكدة.",
  "اعمل الحاجات دي بالظبط:",
  "1) صحّح أي غلطة إملائية أو نحوية في نص السؤال والاختيارات. غيّر الحروف الغلط بس. ممنوع تغيّر المعنى أو الأرقام أو ترتيب الاختيارات.",
  "2) أي سؤال صح/غلط إجابته بتختلف حسب الحالة (زي «التيار ثابت» من غير ما يحدد توالي ولا توازي) → حط له \"drop\": true.",
  "3) أي سؤال إجابته مش موجودة في الاختيارات، أو فيه أكتر من إجابة صح، → \"drop\": true.",
  "4) أي سؤال نصه مش مفهوم أو ناقص → \"drop\": true.",
  "5) متألفش أسئلة جديدة ومتشيلش سؤال سليم.",
  "ارجع JSON بس بنفس شكل الامتحان اللي جالك، مع \"drop\": true على اللي يتشال:",
  '{"note":"","questions":[{"n":1,"type":"mcq","q":"","choices":["",""],"answer":0,"topic":"","source":{"lecture":"","page":1},"drop":false}]}'
].join("\n");

async function reviewExam(key, model, raw) {
  const ask = EXAM_REVIEW_ASK + "\n\nالامتحان:\n" + JSON.stringify(raw);
  const models = (await pickModels(key)).slice(0, 2);
  let last = "";
  for (const m of (models.length ? models : [model])) {
    try {
      const r = await geminiCall(m, key, ask, 90000, 8000);
      const j = grabJson(r && r.text);
      if (!j || !Array.isArray(j.questions)) { last = "المراجعة رجعت مش JSON"; continue; }
      const before = raw.questions.length;
      const kept = j.questions.filter(q => q && q.drop !== true && String(q.q || "").trim().length > 3);
      if (!kept.length) { last = "كل الأسئلة اتشالت في المراجعة"; continue; }
      /* مطابقة بالأصل عشان العدّ يبقى صح بعد شيل الأسئلة، واسترجاع أي حقل ضاع في المراجعة */
      const rawByN = {};
      for (const q of raw.questions) rawByN[String(q.n)] = q;
      let fixed = 0;
      for (const q of kept) {
        const o = rawByN[String(q.n)] || {};
        if (String(q.q || "") !== String(o.q || "")) fixed++;
        if (q.type === undefined || q.type === null) q.type = o.type;
        if (!Array.isArray(q.choices) && Array.isArray(o.choices)) q.choices = o.choices;
        if (q.answer === undefined || q.answer === null) q.answer = o.answer;
        if (!q.source && o.source) q.source = o.source;
      }
      for (let i = 0; i < kept.length; i++) kept[i].n = i + 1;
      return { ok: true, exam: { note: String(j.note || raw.note || ""), questions: kept }, fixed: fixed, dropped: before - kept.length };
    } catch (e) {
      last = String((e && e.message) || e);
      if (/API key|PERMISSION_DENIED|403/i.test(last)) break;
    }
  }
  return { ok: false, error: last || "failed" };
}

ipcMain.handle("exam:generate", async (event, p) => {
  const key = String(readCfg().geminiKey || "").trim();
  if (!key) return { ok: false, error: "no-key" };
  const structure = (p && p.structure) || null;
  if (!structure) return { ok: false, error: "no-structure" };
  const count = Math.max(5, Math.min(60, Number((p && p.count) || structure.totalQuestions || 20)));
  const minutes = Math.max(5, Math.min(240, Number((p && p.minutes) || structure.durationMin || 60)));
  const parts = examParts("lecture", 6);
  if (!parts.length) return { ok: false, error: "no-lectures" };
  parts.push({ text: examAsk(structure, count, minutes) });
  let last = "";
  for (const model of (await pickModels(key)).slice(0, 3)) {
    try {
      const r = await geminiParts(model, key, parts, 120000, 8000);
      const j = grabJson(r && r.text);
      if (j && Array.isArray(j.questions) && j.questions.length) {
        /* بوابة إلزامية: مفيش نص بيظهر للمستخدم قبل ما يتراجع */
        const rev = await reviewExam(key, model, j);
        if (!rev.ok) return { ok: false, error: "review-failed", detail: rev.error };
        const exam = { at: Date.now(), minutes: minutes, note: String(rev.exam.note || ""), questions: rev.exam.questions.slice(0, 60) };
        try { fs.mkdirSync(examDir(), { recursive: true }); fs.writeFileSync(path.join(examDir(), "current.json"), JSON.stringify(exam)); } catch (e) {}
        return { ok: true, exam: exam, model: model, review: { fixed: rev.fixed, dropped: rev.dropped } };
      }
      last = "الرد مش JSON سليم";
    } catch (e) {
      last = String((e && e.message) || e);
      if (/API key|PERMISSION_DENIED|403/i.test(last)) break;
    }
  }
  return { ok: false, error: last || "failed" };
});

ipcMain.handle("exam:grade", async (event, p) => {
  const exam = (p && p.exam) || null;
  const answers = (p && p.answers) || {};
  if (!exam || !Array.isArray(exam.questions)) return { ok: false, error: "no-exam" };
  const rows = [];
  const openOnes = [];
  for (const q of exam.questions) {
    const a = answers[String(q.n)];
    if (q.type === "mcq") {
      const ok = Number(a) === Number(q.answer);
      rows.push({ n: q.n, ok: ok, got: (q.choices && q.choices[a]) || "—", want: (q.choices && q.choices[q.answer]) || "—", source: q.source || null, q: q.q, type: "mcq" });
    } else if (q.type === "truefalse") {
      const ok = String(a) === String(q.answer);
      rows.push({ n: q.n, ok: ok, got: String(a), want: String(q.answer), source: q.source || null, q: q.q, type: "truefalse" });
    } else {
      openOnes.push(q);
      rows.push({ n: q.n, ok: null, got: String(a || ""), want: String(q.answer || ""), source: q.source || null, q: q.q, type: "short" });
    }
  }
  /* الأسئلة المفتوحة بتتصحح مرة واحدة في نداء واحد */
  if (openOnes.length) {
    const key = String(readCfg().geminiKey || "").trim();
    if (key) {
      const ask = [
        "صحّح إجابات الطالب على الأسئلة دي. كن متساهل مع الصياغة، وحازم مع المعنى.",
        "قواعد إلزامية:",
        "1) أي إجابة فيها معادلة: لو الطالب كتب نفس المعادلة بترتيب تاني أو رموز تانية، دي صح. مثال: V=IR و I=V/R و R=V/I كلهم نفس القانون وكلهم صح.",
        "2) أي إجابة قيمتها الرقمية صح وطريقة كتابتها مختلفة، دي صح.",
        "3) لو مش متأكد ١٠٠٪ إن الإجابة غلط، متقولش غلط: حط \"ok\": null واكتب في note اللي محتاج مراجعة.",
        "4) \"ok\": true معناها متأكد إنها صح. \"ok\": false معناها متأكد إنها غلط. مفيش حالة رابعة.",
        "ارجع JSON بس: {\"rows\":[{\"n\":1,\"ok\":true,\"note\":\"سبب مختصر\"}]}",
        "الأسئلة والإجابات:",
        JSON.stringify(openOnes.map(q => ({ n: q.n, q: q.q, model: q.answer, student: String(answers[String(q.n)] || "") })))
      ].join("\n");
      for (const model of (await pickModels(key)).slice(0, 2)) {
        try {
          const r = await geminiCall(model, key, ask, 45000, 1500);
          const j = grabJson(r && r.text);
          if (j && Array.isArray(j.rows)) {
            for (const x of j.rows) {
              const row = rows.filter(y => y.n === x.n)[0];
              if (!row) continue;
              row.ok = (x.ok === true) ? true : ((x.ok === false) ? false : null);
              row.note = String(x.note || "");
            }
            break;
          }
        } catch (e) {}
      }
    }
  }
  const graded = rows.filter(r => r.ok === true).length;
  const review = rows.filter(r => r.ok === null).length;
  const wrong = rows.filter(r => r.ok === false).length;
  const total = rows.length;
  return { ok: true, rows: rows, graded: graded, review: review, wrong: wrong, total: total, percent: total ? Math.round((graded / total) * 100) : 0 };
});

/* التوقيع: بيتحط على أي ملف البرنامج بيطلعه للمستخدم */
const ANJZ_STAMP = "اتعملت بـ ANJZ";
function stampText(t) {
  const s2 = String(t || "");
  if (s2.indexOf(ANJZ_STAMP) !== -1) return s2;
  return s2 + "\n\n" + ANJZ_STAMP;
}
ipcMain.handle("exam:stamp", () => ({ ok: true, stamp: ANJZ_STAMP, text: stampText }));

/* إرسال تقرير مشكلة */
ipcMain.handle("report:send", async (event, payload) => {
  const txt = String((payload && payload.text) || "").slice(0, 3000);
  if (!txt) return { ok: false, error: "empty" };
  try {
    await tgSend("🛠 تقرير من ANJZ\n\n" + txt);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});



ipcMain.handle("gh:set", (event, token) => {
  const c = readCfg();
  c.ghToken = String(token || "").trim();
  writeCfg(c);
  return { ok: true, has: !!c.ghToken };
});

ipcMain.handle("src:test", async () => {
  const cfg = agentCfg();
  let raw = "", err = "", items = null;
  try { raw = await fetchText(cfg.base + "agent/inbox.json?t=" + Date.now()); }
  catch (e) { err = "القراءة فشلت: " + String((e && e.message) || e); }
  if (!err) {
    try { const j = JSON.parse(raw); items = Array.isArray(j) ? j.length : (j && Array.isArray(j.items) ? j.items.length : 0); }
    catch (e) { err = "الملف مش JSON سليم"; }
  }
  let note = "";
  if (!err) { try { await pollAgent(); note = "الفحص اتنفذ"; } catch (e) { note = "التنفيذ فشل: " + String((e && e.message) || e); } }
  return { ok: !err, base: cfg.base, bytes: raw.length, items: items, note: err || note, say: srcState.say, out: srcState.out, on: cfg.on };
});

app.whenReady().then(() => { applyStagedUpdate(); try { loadDayStats(); } catch (e) {} loadTasks(); setTimeout(() => { try { extLoadAll(); } catch (e) {} }, 2500); startTaskTimer(); setTimeout(() => { try { startTg(); } catch (e) {} }, 1800); setTimeout(() => { try { startAgent(); } catch (e) {} }, 9000); setTimeout(() => { try { checkForUpdate(); } catch (e) {} }, 12000); setTimeout(() => { try { ensureShortcuts(); } catch (e) {} }, 4000); });

app.whenReady().then(() => {
  loadWorkspaces();
  loadBookmarks();
  loadHistory();
  loadLeads();
  loadUndo();
  loadScanState();
  setInterval(() => { try { saveTabs(); } catch (e) {} }, 15000);
  loadSavedTabs();
  buildMenu();
  createWindow();
  setTimeout(() => { try { startBridge(); } catch (e) {} }, 1200);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

app.on("before-quit", () => { try { saveTabs(); } catch (e) {} });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

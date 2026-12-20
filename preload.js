const { contextBridge, ipcRenderer } = require("electron");

/* الجسر الوحيد بين الواجهة والعملية الرئيسية.
   كل دالة هنا لازم يكون لها ipcMain.handle في main.js بنفس الاسم. */

contextBridge.exposeInMainWorld("anjzBrowser", {
  /* التصفح */
  open: address => ipcRenderer.invoke("browser:open", address),
  back: () => ipcRenderer.invoke("browser:back"),
  forward: () => ipcRenderer.invoke("browser:forward"),
  reload: () => ipcRenderer.invoke("browser:reload"),

  captureScreen: () => ipcRenderer.invoke("shot:screen"),

  /* التبويبات */
  newTab: address => ipcRenderer.invoke("browser:new-tab", address),
  switchTab: id => ipcRenderer.invoke("browser:switch-tab", id),
  closeTab: id => ipcRenderer.invoke("browser:close-tab", id),

  /* تكبير/تصغير */
  zoom: delta => ipcRenderer.invoke("browser:zoom", delta),
  viewMode: mode => ipcRenderer.invoke("browser:view-mode", mode),

  /* المحفوظات */
  bookmarksList: () => ipcRenderer.invoke("bookmarks:list"),
  bookmarkToggle: (url, title) => ipcRenderer.invoke("bookmarks:toggle", url, title),
  bookmarkRemove: url => ipcRenderer.invoke("bookmarks:remove", url),

  tabsSaved: () => ipcRenderer.invoke("tabs:saved"),

  /* الليدز */
  leadsToday: () => ipcRenderer.invoke("leads:today"),
  leadsAll: () => ipcRenderer.invoke("leads:all"),
  leadsPath: () => ipcRenderer.invoke("leads:path"),
  leadsSetStatus: (k, status) => ipcRenderer.invoke("leads:set-status", { k: k, status: status }),
  leadsUndo: () => ipcRenderer.invoke("leads:undo"),
  leadsUndoState: () => ipcRenderer.invoke("leads:undo-state"),
  scanStart: () => ipcRenderer.invoke("scan:start"),
  scanStep: max => ipcRenderer.invoke("scan:step", max),
  scanStop: () => ipcRenderer.invoke("scan:stop"),
  scanState: () => ipcRenderer.invoke("scan:state"),
  onScanProgress: cb => ipcRenderer.on("scan:progress", (event, d) => cb(d)),

  /* ملخص الوارد */
  inboxSummary: max => ipcRenderer.invoke("inbox:summary", max),

  /* إخفاء تاب المتصفح وقت أي نافذة منبثقة */
  setModal: open => ipcRenderer.invoke("ui:set-modal", open),

  /* السجل */
  historyList: q => ipcRenderer.invoke("history:list", q),
  historyClear: () => ipcRenderer.invoke("history:clear"),
  historyRemove: url => ipcRenderer.invoke("history:remove", url),

  /* المساحات */
  switchWorkspace: id => ipcRenderer.invoke("workspace:switch", id),
  createWorkspace: name => ipcRenderer.invoke("workspace:create", name),
  setMode: (id, mode) => ipcRenderer.invoke("workspace:set-mode", id, mode),
  patchWorkspace: (id, patch) => ipcRenderer.invoke("workspace:patch", id, patch),

  /* التخطيط واللوحة الجانبية */
  setLayout: top => ipcRenderer.invoke("layout:set-top", top),
  setLayoutBottom: bottom => ipcRenderer.invoke("layout:set-bottom", bottom),
  setPanel: width => ipcRenderer.invoke("layout:set-panel", width),

  /* افتح العنوان ده في المتصفح اللي عندك (كروم ببروفايلاتك) */
  openExternal: address => ipcRenderer.invoke("shell:open-external", address),

  /* قراءة الصفحة الحالية (محليًا، بدون أي خدمة خارجية) */
  readPage: () => ipcRenderer.invoke("page:read"),

  /* عدّاد مانع الإعلانات */
  blockerStats: () => ipcRenderer.invoke("blocker:stats"),

  /* الوضع النهاري والليلي */
  sysInfo: () => ipcRenderer.invoke("sys:info"),
  aiKeyGet: () => ipcRenderer.invoke("ai:key-get"),
  aiKeySet: key => ipcRenderer.invoke("ai:key-set", key),
  srcGet: () => ipcRenderer.invoke("src:get"),
  srcSet: p => ipcRenderer.invoke("src:set", p),
  srcCheck: () => ipcRenderer.invoke("src:check"),
  srcUpdate: () => ipcRenderer.invoke("src:update"),
  reportSend: payload => ipcRenderer.invoke("report:send", payload),
  examAdd: p => ipcRenderer.invoke("exam:add", p),
  examList: () => ipcRenderer.invoke("exam:list"),
  examRemove: id => ipcRenderer.invoke("exam:remove", id),
  examClear: () => ipcRenderer.invoke("exam:clear"),
  examStructure: () => ipcRenderer.invoke("exam:structure"),
  examGenerate: p => ipcRenderer.invoke("exam:generate", p),
  examGrade: p => ipcRenderer.invoke("exam:grade", p),
  examStamp: () => ipcRenderer.invoke("exam:stamp"),
  diagInfo: () => ipcRenderer.invoke("diag:info"),
  diagSend: () => ipcRenderer.invoke("diag:send"),
  srcTest: () => ipcRenderer.invoke("src:test"),
  ghSet: token => ipcRenderer.invoke("gh:set", token),
  aiAsk: payload => ipcRenderer.invoke("ai:ask", payload),
  voiceTranscribe: payload => ipcRenderer.invoke("voice:transcribe", payload),
  statsActivity: () => ipcRenderer.invoke("stats:activity"),
  aiRaw: payload => ipcRenderer.invoke("ai:raw", payload),
  tasksList: () => ipcRenderer.invoke("tasks:list"),
  replyBlock: name => ipcRenderer.invoke("reply:block", name),
  replyUnblock: name => ipcRenderer.invoke("reply:unblock", name),
  tasksSetAll: on => ipcRenderer.invoke("tasks:setall", on),
  tasksSave: task => ipcRenderer.invoke("tasks:save", task),
  tasksDelete: id => ipcRenderer.invoke("tasks:delete", id),
  tasksRun: id => ipcRenderer.invoke("tasks:run", id),
  tasksScan: () => ipcRenderer.invoke("tasks:scan"),
  tasksTestReply: text => ipcRenderer.invoke("tasks:test-reply", text),
  onTaskLog: cb => ipcRenderer.on("tasks:log", (event, row) => cb(row)),
  onUpdateReady: cb => ipcRenderer.on("update:ready", (event, meta) => cb(meta)),
  onFirstLine: cb => ipcRenderer.on("first:line", (event, meta) => cb(meta)),
  tgGet: () => ipcRenderer.invoke("tg:get"),
  tgSet: token => ipcRenderer.invoke("tg:set", token),
  tgTest: () => ipcRenderer.invoke("tg:test"),
  themeGet: () => ipcRenderer.invoke("theme:get"),
  themeSet: theme => ipcRenderer.invoke("theme:set", theme),
  /* الإضافات */
  extList: wsId => ipcRenderer.invoke("ext:list", wsId),
  extAdd: wsId => ipcRenderer.invoke("ext:add", wsId),
  extRemove: (wsId, key) => ipcRenderer.invoke("ext:remove", wsId, key),

  /* بنك الإجابات */
  bankGet: wsId => ipcRenderer.invoke("bank:get", wsId),
  bankSave: payload => ipcRenderer.invoke("bank:save", payload),
  bankAdd: payload => ipcRenderer.invoke("bank:add", payload),
  bankAnswer: payload => ipcRenderer.invoke("bank:answer", payload),
  bankDrop: payload => ipcRenderer.invoke("bank:drop", payload),

  /* طلبات الميزات */
  featureAdd: text => ipcRenderer.invoke("feature:add", text),

  /* الخزنة */
  vaultList: q => ipcRenderer.invoke("vault:list", q),
  vaultAdd: payload => ipcRenderer.invoke("vault:add", payload),
  vaultUpdate: payload => ipcRenderer.invoke("vault:update", payload),
  vaultDelete: id => ipcRenderer.invoke("vault:delete", id),
  vaultReveal: id => ipcRenderer.invoke("vault:reveal", id),
  vaultCopy: id => ipcRenderer.invoke("vault:copy", id),
  vaultGen: opts => ipcRenderer.invoke("vault:gen", opts),
  vaultExport: () => ipcRenderer.invoke("vault:export"),
  vaultImport: csv => ipcRenderer.invoke("vault:import", csv),

  /* شارك ANJZ */
  inviteGet: () => ipcRenderer.invoke("invite:get"),

  /* الأوامر (هيكل) */
  cmdList: () => ipcRenderer.invoke("cmd:list"),
  cmdAsk: payload => ipcRenderer.invoke("cmd:ask", payload),
  cmdConfirm: payload => ipcRenderer.invoke("cmd:confirm", payload),
  cmdPickPassword: payload => ipcRenderer.invoke("cmd:pickPassword", payload),
  cmdCancel: token => ipcRenderer.invoke("cmd:cancel", token),
  cmdMap: tabId => ipcRenderer.invoke("cmd:map", tabId),
  tabsPreviews: () => ipcRenderer.invoke("tabs:previews"),


  /* أحداث من العملية الرئيسية */
  onTabsUpdated: callback => {
    ipcRenderer.removeAllListeners("browser:tabs-updated");
    ipcRenderer.on("browser:tabs-updated", (_, data) => callback(data));
  },
  onBridgeDone: callback => {
    ipcRenderer.removeAllListeners("bridge:done");
    ipcRenderer.on("bridge:done", (_, data) => callback(data));
  },
  onDownloadDone: callback => {
    ipcRenderer.removeAllListeners("download:done");
    ipcRenderer.on("download:done", (_, data) => callback(data));
  },
  onToggleAssistant: callback => {
    ipcRenderer.removeAllListeners("ui:toggle-assistant");
    ipcRenderer.on("ui:toggle-assistant", () => callback());
  },
  onFocusUrl: callback => {
    ipcRenderer.removeAllListeners("ui:focus-url");
    ipcRenderer.on("ui:focus-url", () => callback());
  },
  onOpenHistory: callback => {
    ipcRenderer.removeAllListeners("ui:open-history");
    ipcRenderer.on("ui:open-history", () => callback());
  }
});

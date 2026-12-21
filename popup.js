(() => {
  "use strict";

  const HIDE_PASSWORD_KEY = "qp_hide_password";
  const SEARCH_THRESHOLD = 4;
  const COPY_FEEDBACK_MS = 1400;
  const SVG_NS = "http://www.w3.org/2000/svg";

  const appEl = document.getElementById("app");
  const langSelect = document.getElementById("lang-select");
  const statusPill = document.getElementById("status-pill");
  const statusText = document.getElementById("status-text");

  const form = document.getElementById("proxy-form");
  const input = document.getElementById("proxy-input");
  const toggleMaskBtn = document.getElementById("toggle-mask-btn");
  const iconEyeOpen = document.getElementById("icon-eye-open");
  const iconEyeClosed = document.getElementById("icon-eye-closed");
  const applyBtn = document.getElementById("apply-btn");
  const formError = document.getElementById("form-error");

  const toggleBulkBtn = document.getElementById("toggle-bulk-btn");
  const toggleBypassBtn = document.getElementById("toggle-bypass-btn");
  const bulkDrawer = document.getElementById("bulk-drawer");
  const bulkInput = document.getElementById("bulk-input");
  const bulkImportBtn = document.getElementById("bulk-import-btn");
  const bulkCancelBtn = document.getElementById("bulk-cancel-btn");
  const bulkStatusEl = document.getElementById("bulk-status");

  const bypassDrawer = document.getElementById("bypass-drawer");
  const bypassInput = document.getElementById("bypass-input");
  const bypassSaveBtn = document.getElementById("bypass-save-btn");
  const bypassResetBtn = document.getElementById("bypass-reset-btn");
  const bypassCancelBtn = document.getElementById("bypass-cancel-btn");
  const bypassStatusEl = document.getElementById("bypass-status");

  const rotateBtn = document.getElementById("rotate-btn");
  const refreshIpBtn = document.getElementById("refresh-ip-btn");
  const disableBtn = document.getElementById("disable-btn");
  const exitIpEl = document.getElementById("exit-ip");
  const ipCopiedBadge = document.getElementById("ip-copied-badge");
  const exitLatencyEl = document.getElementById("exit-latency");
  const exitMetaEl = document.getElementById("exit-meta");

  const historyTitleEl = document.getElementById("history-title");
  const exportBtn = document.getElementById("export-btn");
  const clearHistoryBtn = document.getElementById("clear-history-btn");
  const historySearchWrap = document.getElementById("history-search-wrap");
  const historySearchInput = document.getElementById("history-search");
  const historyList = document.getElementById("history-list");
  const historyEmpty = document.getElementById("history-empty");
  const historySearchEmpty = document.getElementById("history-search-empty");
  const footerVersionEl = document.getElementById("footer-version");

  const state = {
    activeProxy: null,
    history: [],
    bypassList: [],
    defaultBypassList: [],
    language: "auto",
    busy: false,
    hidePassword: true,
    rawInput: "",
    isInputMasked: false,
    openDrawer: null, // null | "bulk" | "bypass"
    searchQuery: "",
    editingLabelId: null,
    formError: null, // null | { err, fallbackKey }
    bulkStatus: null, // null | { kind, added, updated, skipped, err }
    bypassStatus: null, // null | { kind, err }
    ipState: {
      status: "idle", // "idle" | "checking" | "connected" | "unreachable" | "failed"
      ip: "",
      countryCode: "",
      location: "",
      org: "",
      latencyMs: null,
      error: null,
    },
    ipCopied: false,
    exportCopied: false,
  };

  let justFocusedMasked = false;
  let ipCopyTimer = null;
  let exportCopyTimer = null;

  function t(key, params) {
    if (globalThis.JadeI18n && typeof globalThis.JadeI18n.t === "function") {
      return globalThis.JadeI18n.t(key, params);
    }
    return key;
  }

  function formatError(err, fallbackKey = "") {
    if (!err) {
      return fallbackKey ? t(fallbackKey) : "";
    }
    if (globalThis.JadeI18n && typeof globalThis.JadeI18n.formatError === "function") {
      const formatted = globalThis.JadeI18n.formatError(err);
      if (formatted) return formatted;
    }
    if (typeof err === "string") return err;
    return err.message || (fallbackKey ? t(fallbackKey) : "");
  }

  function send(message) {
    return chrome.runtime.sendMessage(message);
  }

  function createSvgIcon(paths, viewBox = "0 0 16 16") {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    for (const def of paths) {
      const el = document.createElementNS(SVG_NS, def.tag || "path");
      for (const [k, v] of Object.entries(def.attrs)) {
        el.setAttribute(k, v);
      }
      svg.appendChild(el);
    }
    return svg;
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function setInputValue(raw) {
    const normalized = typeof raw === "string" ? raw : "";
    state.rawInput = normalized;
    if (state.hidePassword && normalized && globalThis.ProxyLineParser?.maskProxyRaw) {
      const masked = globalThis.ProxyLineParser.maskProxyRaw(normalized);
      input.value = masked;
      state.isInputMasked = masked !== normalized;
    } else {
      input.value = normalized;
      state.isInputMasked = false;
    }
  }

  function renderMaskToggle() {
    const isHidden = state.hidePassword;
    iconEyeOpen.hidden = !isHidden;
    iconEyeClosed.hidden = isHidden;
    const tip = t(isHidden ? "toggleMaskShow" : "toggleMaskHide");
    toggleMaskBtn.title = tip;
    toggleMaskBtn.setAttribute("aria-label", tip);
    toggleMaskBtn.setAttribute("aria-pressed", String(isHidden));
  }

  function populateLanguageSelect() {
    const i18n = globalThis.JadeI18n;
    const locales = i18n?.SUPPORTED_LOCALES || ["en"];
    const labels = i18n?.LOCALE_LABELS || { auto: "Auto", en: "English" };

    langSelect.textContent = "";

    const autoOpt = document.createElement("option");
    autoOpt.value = "auto";
    autoOpt.textContent = t("langAuto");
    langSelect.appendChild(autoOpt);

    for (const code of locales) {
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = labels[code] || code;
      langSelect.appendChild(opt);
    }

    langSelect.value = state.language || "auto";
    if (!langSelect.value) {
      langSelect.value = "auto";
    }
  }

  function renderFormError() {
    if (!state.formError) {
      formError.hidden = true;
      formError.textContent = "";
      return;
    }
    const msg = formatError(state.formError.err, state.formError.fallbackKey);
    if (!msg) {
      formError.hidden = true;
      formError.textContent = "";
      return;
    }
    formError.textContent = msg;
    formError.hidden = false;
  }

  function showError(err, fallbackKey = "") {
    state.formError = err || fallbackKey ? { err, fallbackKey } : null;
    renderFormError();
  }

  function renderBulkStatus() {
    const st = state.bulkStatus;
    if (!st) {
      bulkStatusEl.hidden = true;
      bulkStatusEl.textContent = "";
      bulkStatusEl.className = "drawer-status";
      return;
    }
    bulkStatusEl.hidden = false;
    if (st.kind === "empty") {
      bulkStatusEl.className = "drawer-status is-warning";
      bulkStatusEl.textContent = t("bulkEmptyError");
    } else if (st.kind === "error") {
      bulkStatusEl.className = "drawer-status is-error";
      bulkStatusEl.textContent = formatError(st.err);
    } else if (st.kind === "summary") {
      const hasErrors = Boolean(st.err);
      bulkStatusEl.className = hasErrors ? "drawer-status is-warning" : "drawer-status";
      const summary = t("bulkResultSummary", {
        added: st.added,
        updated: st.updated,
        skipped: st.skipped,
      });
      const errText = hasErrors ? formatError(st.err) : "";
      bulkStatusEl.textContent = errText ? `${summary} · ${errText}` : summary;
    }
  }

  function renderBypassStatus() {
    const st = state.bypassStatus;
    if (!st) {
      bypassStatusEl.hidden = true;
      bypassStatusEl.textContent = "";
      bypassStatusEl.className = "drawer-status";
      return;
    }
    bypassStatusEl.hidden = false;
    if (st.kind === "saved") {
      bypassStatusEl.className = "drawer-status";
      bypassStatusEl.textContent = t("bypassSaved");
    } else {
      bypassStatusEl.className = "drawer-status is-error";
      bypassStatusEl.textContent = formatError(st.err);
    }
  }

  function renderDrawers() {
    const isBulk = state.openDrawer === "bulk";
    const isBypass = state.openDrawer === "bypass";

    bulkDrawer.hidden = !isBulk;
    bypassDrawer.hidden = !isBypass;

    toggleBulkBtn.classList.toggle("is-active", isBulk);
    toggleBulkBtn.setAttribute("aria-expanded", String(isBulk));

    toggleBypassBtn.classList.toggle("is-active", isBypass);
    toggleBypassBtn.setAttribute("aria-expanded", String(isBypass));

    appEl.classList.toggle("has-drawer", isBulk || isBypass);
  }

  function setOpenDrawer(name) {
    const next = state.openDrawer === name ? null : name;
    state.openDrawer = next;
    renderDrawers();
    if (next === "bulk") {
      state.bulkStatus = null;
      renderBulkStatus();
      bulkInput.focus();
    } else if (next === "bypass") {
      state.bypassStatus = null;
      renderBypassStatus();
      const lines = Array.isArray(state.bypassList)
        ? state.bypassList
        : state.defaultBypassList || [];
      bypassInput.value = lines.join("\n");
      bypassInput.focus();
    }
  }

  function setBusy(busy) {
    state.busy = busy;
    applyBtn.disabled = busy;
    disableBtn.disabled = busy;
    refreshIpBtn.disabled = busy;
    rotateBtn.disabled = busy || state.history.length < 1;
    bulkImportBtn.disabled = busy;
    bypassSaveBtn.disabled = busy;
    bypassResetBtn.disabled = busy;
  }

  function renderStatus() {
    if (state.activeProxy) {
      statusPill.className = "pill pill-on";
      statusText.textContent = t("statusOn");
      disableBtn.hidden = false;
    } else {
      statusPill.className = "pill pill-off";
      statusText.textContent = t("statusOff");
      disableBtn.hidden = true;
    }
  }

  function renderExportLabel() {
    if (state.exportCopied) {
      exportBtn.textContent = t("copied");
    } else {
      exportBtn.textContent = t("btnExport");
    }
  }

  function renderExitIp() {
    const info = state.ipState;
    ipCopiedBadge.hidden = !state.ipCopied;
    ipCopiedBadge.textContent = t("copied");

    exitIpEl.classList.remove("copyable");
    exitIpEl.disabled = true;
    exitIpEl.removeAttribute("title");
    exitLatencyEl.hidden = true;
    exitMetaEl.hidden = true;

    if (info.status === "idle") {
      exitIpEl.textContent = t("exitIpIdle");
      return;
    }

    if (info.status === "checking") {
      exitIpEl.textContent = t("exitIpChecking");
      return;
    }

    if (info.status === "connected") {
      if (info.ip) {
        exitIpEl.textContent = info.ip;
        exitIpEl.classList.add("copyable");
        exitIpEl.disabled = false;
        exitIpEl.title = t("clickToCopyIp");
      } else {
        exitIpEl.textContent = t("exitIpConnected");
      }

      if (typeof info.latencyMs === "number") {
        exitLatencyEl.textContent = `${info.latencyMs}ms`;
        exitLatencyEl.hidden = false;
      }

      const flag = globalThis.ProxyLineParser?.countryCodeToFlag
        ? globalThis.ProxyLineParser.countryCodeToFlag(info.countryCode)
        : "";
      const locLabel = [flag, info.location].filter(Boolean).join(" ").trim();
      const metaParts = [locLabel, info.org].filter(Boolean);
      if (metaParts.length > 0) {
        exitMetaEl.textContent = metaParts.join(" · ");
        exitMetaEl.hidden = false;
      }
      return;
    }

    if (info.status === "unreachable") {
      exitIpEl.textContent = t("exitIpUnreachable");
      const detail = formatError(info.error, "exitIpCheckHint");
      if (detail) {
        exitMetaEl.textContent = detail;
        exitMetaEl.hidden = false;
      }
      return;
    }

    exitIpEl.textContent = t("exitIpCheckFailed");
    const detail = formatError(info.error);
    if (detail) {
      exitMetaEl.textContent = detail;
      exitMetaEl.hidden = false;
    }
  }

  function getFilteredHistory() {
    const items = state.history || [];
    if (items.length < SEARCH_THRESHOLD) {
      return items;
    }
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const fields = [
        item.label,
        item.host,
        item.port != null ? String(item.port) : "",
        item.username,
        item.location,
        item.countryCode,
      ];
      return fields.some((val) => val && String(val).toLowerCase().includes(q));
    });
  }

  function formatLocationText(item) {
    const flag = globalThis.ProxyLineParser?.countryCodeToFlag
      ? globalThis.ProxyLineParser.countryCodeToFlag(item.countryCode)
      : "";
    if (flag && item.location) return `${flag} ${item.location}`;
    if (item.location) return item.location;
    if (flag && item.countryCode) return `${flag} ${item.countryCode}`;
    return "";
  }

  function renderHistory() {
    historyList.textContent = "";
    const allItems = state.history || [];
    const activeId = state.activeProxy?.id || "";

    historyTitleEl.textContent = t("savedListTitle", { count: allItems.length });
    exportBtn.hidden = allItems.length === 0;
    clearHistoryBtn.hidden = allItems.length === 0;
    rotateBtn.hidden = allItems.length < 1;
    rotateBtn.disabled = state.busy || allItems.length < 1;
    renderExportLabel();

    if (allItems.length < SEARCH_THRESHOLD) {
      historySearchWrap.hidden = true;
      if (state.searchQuery) {
        state.searchQuery = "";
        historySearchInput.value = "";
      }
    } else {
      historySearchWrap.hidden = false;
    }

    const filtered = getFilteredHistory();
    historyEmpty.hidden = allItems.length > 0;
    historySearchEmpty.hidden = !(allItems.length > 0 && filtered.length === 0);

    let editInputToFocus = null;

    for (const item of filtered) {
      const li = document.createElement("li");
      li.className = "history-item";
      if (item.id === activeId) li.classList.add("active");
      if (item.pinned) li.classList.add("pinned");
      li.title = t("itemSwitchTitle");

      const left = document.createElement("div");
      left.className = "item-left";

      const top = document.createElement("div");
      top.className = "item-top";

      const dot = document.createElement("span");
      dot.className = "item-dot";
      top.appendChild(dot);

      if (state.editingLabelId === item.id) {
        const editInput = document.createElement("input");
        editInput.type = "text";
        editInput.className = "label-edit-input";
        editInput.maxLength = 40;
        editInput.value = item.label || "";
        editInput.placeholder = t("itemLabelPlaceholder");
        editInput.setAttribute("aria-label", t("itemEditLabelTitle"));

        let committed = false;
        const finishEdit = async (shouldSave) => {
          if (committed) return;
          committed = true;
          const nextLabel = editInput.value.trim();
          const prevLabel = (item.label || "").trim();
          state.editingLabelId = null;

          if (shouldSave && nextLabel !== prevLabel) {
            const res = await send({
              type: "UPDATE_HISTORY_META",
              id: item.id,
              label: nextLabel,
              pinned: Boolean(item.pinned),
            });
            if (res?.ok) {
              state.history = res.history || [];
            }
          }
          renderHistory();
        };

        editInput.addEventListener("click", (e) => e.stopPropagation());
        editInput.addEventListener("mousedown", (e) => e.stopPropagation());
        editInput.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            finishEdit(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            finishEdit(false);
          }
        });
        editInput.addEventListener("blur", () => {
          finishEdit(true);
        });

        top.appendChild(editInput);
        editInputToFocus = editInput;
      } else {
        if (item.label) {
          const labelPill = document.createElement("span");
          labelPill.className = "item-label-pill";
          labelPill.textContent = item.label;
          labelPill.title = item.label;
          top.appendChild(labelPill);
        }

        const host = document.createElement("span");
        host.className = "item-host";
        host.textContent = `${item.host}:${item.port}`;
        top.appendChild(host);
      }

      const sub = document.createElement("div");
      sub.className = "item-sub";

      const schemeTag = document.createElement("span");
      schemeTag.className = "tag";
      schemeTag.textContent = (item.scheme || "http").toUpperCase();
      sub.appendChild(schemeTag);

      const subParts = [];
      if (item.username) subParts.push(item.username);
      const locText = formatLocationText(item);
      if (locText) subParts.push(locText);

      if (subParts.length > 0) {
        const subText = document.createElement("span");
        subText.className = "item-sub-text";
        subText.textContent = subParts.join(" · ");
        sub.appendChild(subText);
      }

      left.appendChild(top);
      left.appendChild(sub);

      const actions = document.createElement("div");
      actions.className = "item-actions";

      const pinBtn = document.createElement("button");
      pinBtn.type = "button";
      pinBtn.className = "item-action-btn pin-btn" + (item.pinned ? " is-pinned" : "");
      const pinTitle = t(item.pinned ? "itemUnpinTitle" : "itemPinTitle");
      pinBtn.title = pinTitle;
      pinBtn.setAttribute("aria-label", pinTitle);
      pinBtn.appendChild(
        createSvgIcon([
          {
            attrs: {
              d: "M9.8 2.4l3.8 3.8-1.4 1.4-1.2-.3-2.6 2.6.4 1.6-1.1 1.1-2.1-2.1-2.8 2.8-.6-.6 2.8-2.8-2.1-2.1L4 6.7l1.6.4 2.6-2.6-.3-1.2 1.9-.9z",
              stroke: "currentColor",
              "stroke-width": "1.2",
              "stroke-linejoin": "round",
              fill: item.pinned ? "currentColor" : "none",
            },
          },
        ])
      );
      pinBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const res = await send({
          type: "UPDATE_HISTORY_META",
          id: item.id,
          label: item.label || "",
          pinned: !item.pinned,
        });
        if (res?.ok) {
          state.history = res.history || [];
          renderHistory();
        }
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "item-action-btn edit-btn";
      const editTitle = t("itemEditLabelTitle");
      editBtn.title = editTitle;
      editBtn.setAttribute("aria-label", editTitle);
      editBtn.appendChild(
        createSvgIcon([
          {
            attrs: {
              d: "M10.7 2.8l2.5 2.5-7.4 7.4-3.1.6.6-3.1 7.4-7.4z",
              stroke: "currentColor",
              "stroke-width": "1.3",
              "stroke-linejoin": "round",
            },
          },
        ])
      );
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.editingLabelId = item.id;
        renderHistory();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "item-action-btn delete-btn";
      const delTitle = t("itemDeleteTitle");
      delBtn.title = delTitle;
      delBtn.setAttribute("aria-label", delTitle);
      delBtn.appendChild(
        createSvgIcon([
          {
            attrs: {
              d: "M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6",
              stroke: "currentColor",
              "stroke-width": "1.4",
              "stroke-linecap": "round",
            },
          },
        ])
      );
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (state.editingLabelId === item.id) {
          state.editingLabelId = null;
        }
        const res = await send({ type: "REMOVE_HISTORY", id: item.id });
        if (res?.ok) {
          state.history = res.history || [];
          renderHistory();
        }
      });

      actions.appendChild(pinBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);

      li.addEventListener("click", async () => {
        if (state.busy || state.editingLabelId === item.id) return;
        const raw = item.raw || globalThis.ProxyLineParser.formatRaw(item);
        setInputValue(raw);
        await activateProxy(item);
      });

      li.appendChild(left);
      li.appendChild(actions);
      historyList.appendChild(li);
    }

    if (editInputToFocus) {
      editInputToFocus.focus();
      editInputToFocus.select();
    }
  }

  function applyTranslations() {
    if (globalThis.JadeI18n?.applyToDocument) {
      globalThis.JadeI18n.applyToDocument(document);
    }
    populateLanguageSelect();
    renderMaskToggle();
    renderStatus();
    renderExitIp();
    renderHistory();
    renderFormError();
    renderBulkStatus();
    renderBypassStatus();
    renderExportLabel();
  }

  async function refreshExitIp() {
    state.ipState = {
      status: "checking",
      ip: "",
      countryCode: "",
      location: "",
      org: "",
      latencyMs: null,
      error: null,
    };
    renderExitIp();
    refreshIpBtn.disabled = true;

    try {
      const res = await send({ type: "CHECK_IP" });
      if (res?.ok) {
        state.ipState = {
          status: "connected",
          ip: res.ip || "",
          countryCode: res.countryCode || "",
          location: res.location || "",
          org: res.org || "",
          latencyMs: typeof res.latencyMs === "number" ? res.latencyMs : null,
          error: null,
        };
        renderExitIp();

        const latest = await send({ type: "GET_STATE" });
        if (latest?.ok) {
          state.history = latest.history || [];
          renderHistory();
        }
      } else {
        state.ipState = {
          status: "unreachable",
          ip: "",
          countryCode: "",
          location: "",
          org: "",
          latencyMs: null,
          error: res?.error || null,
        };
        renderExitIp();
      }
    } catch (err) {
      state.ipState = {
        status: "failed",
        ip: "",
        countryCode: "",
        location: "",
        org: "",
        latencyMs: null,
        error: err,
      };
      renderExitIp();
    } finally {
      refreshIpBtn.disabled = state.busy;
    }
  }

  async function activateProxy(payload) {
    showError(null);
    setBusy(true);
    try {
      const res = await send({ type: "ENABLE_PROXY", payload });
      if (!res?.ok) {
        showError(res?.error, "errSwitchFailed");
        return;
      }
      state.activeProxy = res.activeProxy;
      state.history = res.history || [];
      if (state.activeProxy?.raw) {
        setInputValue(state.activeProxy.raw);
      }
      renderStatus();
      renderHistory();
      await refreshExitIp();
    } catch (err) {
      showError(err, "errSwitchFailed");
    } finally {
      setBusy(false);
    }
  }

  // Event listeners
  langSelect.addEventListener("change", async () => {
    const nextLang = langSelect.value || "auto";
    try {
      const res = await send({ type: "SET_LANGUAGE", language: nextLang });
      const effectivePref = res?.language || nextLang;
      state.language = effectivePref;
      if (globalThis.JadeI18n?.init) {
        await globalThis.JadeI18n.init(effectivePref);
      }
      applyTranslations();
    } catch {
      langSelect.value = state.language || "auto";
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = state.rawInput.trim();
    try {
      globalThis.ProxyLineParser.parseProxyInput(raw);
    } catch (err) {
      showError(err);
      input.focus();
      return;
    }
    await activateProxy(raw);
  });

  input.addEventListener("focus", () => {
    if (state.isInputMasked) {
      input.select();
      justFocusedMasked = true;
    }
  });

  input.addEventListener("mouseup", (e) => {
    if (justFocusedMasked) {
      e.preventDefault();
      justFocusedMasked = false;
    }
  });

  input.addEventListener("input", () => {
    justFocusedMasked = false;
    state.rawInput = input.value;
    state.isInputMasked = false;
    showError(null);
  });

  toggleMaskBtn.addEventListener("click", async () => {
    state.hidePassword = !state.hidePassword;
    try {
      await chrome.storage.local.set({ [HIDE_PASSWORD_KEY]: state.hidePassword });
    } catch {
      // Ignore storage write errors
    }
    renderMaskToggle();
    setInputValue(state.rawInput);
  });

  toggleBulkBtn.addEventListener("click", () => {
    setOpenDrawer("bulk");
  });

  toggleBypassBtn.addEventListener("click", () => {
    setOpenDrawer("bypass");
  });

  bulkCancelBtn.addEventListener("click", () => {
    state.openDrawer = null;
    state.bulkStatus = null;
    renderBulkStatus();
    renderDrawers();
  });

  bulkImportBtn.addEventListener("click", async () => {
    const text = bulkInput.value.trim();
    if (!text) {
      state.bulkStatus = { kind: "empty" };
      renderBulkStatus();
      bulkInput.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await send({ type: "IMPORT_PROXIES", text });
      if (!res?.ok) {
        state.bulkStatus = { kind: "error", err: res?.error || "" };
        renderBulkStatus();
        return;
      }
      state.history = res.history || state.history;
      renderHistory();
      const firstErr = Array.isArray(res.errors) && res.errors.length > 0 ? res.errors[0] : null;
      state.bulkStatus = {
        kind: "summary",
        added: res.addedCount ?? 0,
        updated: res.updatedCount ?? 0,
        skipped: res.skippedCount ?? 0,
        err: firstErr,
      };
      renderBulkStatus();
      if ((res.addedCount ?? 0) > 0 || (res.updatedCount ?? 0) > 0) {
        bulkInput.value = "";
      }
    } catch (err) {
      state.bulkStatus = { kind: "error", err };
      renderBulkStatus();
    } finally {
      setBusy(false);
    }
  });

  bypassCancelBtn.addEventListener("click", () => {
    state.openDrawer = null;
    state.bypassStatus = null;
    renderBypassStatus();
    renderDrawers();
  });

  bypassSaveBtn.addEventListener("click", async () => {
    const lines = bypassInput.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    setBusy(true);
    try {
      const res = await send({ type: "SET_BYPASS_LIST", bypassList: lines });
      if (!res?.ok) {
        state.bypassStatus = { kind: "error", err: res?.error || "" };
        renderBypassStatus();
        return;
      }
      state.bypassList = res.bypassList || lines;
      bypassInput.value = state.bypassList.join("\n");
      state.bypassStatus = { kind: "saved" };
      renderBypassStatus();
    } catch (err) {
      state.bypassStatus = { kind: "error", err };
      renderBypassStatus();
    } finally {
      setBusy(false);
    }
  });

  bypassResetBtn.addEventListener("click", async () => {
    const defaults = Array.isArray(state.defaultBypassList) ? [...state.defaultBypassList] : [];
    setBusy(true);
    try {
      const res = await send({ type: "SET_BYPASS_LIST", bypassList: defaults });
      if (!res?.ok) {
        state.bypassStatus = { kind: "error", err: res?.error || "" };
        renderBypassStatus();
        return;
      }
      state.bypassList = res.bypassList || defaults;
      bypassInput.value = state.bypassList.join("\n");
      state.bypassStatus = { kind: "saved" };
      renderBypassStatus();
    } catch (err) {
      state.bypassStatus = { kind: "error", err };
      renderBypassStatus();
    } finally {
      setBusy(false);
    }
  });

  bypassInput.addEventListener("input", () => {
    if (state.bypassStatus) {
      state.bypassStatus = null;
      renderBypassStatus();
    }
  });

  rotateBtn.addEventListener("click", async () => {
    if (state.busy) return;
    showError(null);
    setBusy(true);
    try {
      const res = await send({ type: "ROTATE_PROXY" });
      if (!res?.ok) {
        showError(res?.error, "errNoProxiesToRotate");
        return;
      }
      state.activeProxy = res.activeProxy;
      state.history = res.history || state.history;
      if (state.activeProxy?.raw) {
        setInputValue(state.activeProxy.raw);
      }
      renderStatus();
      renderHistory();
      await refreshExitIp();
    } catch (err) {
      showError(err, "errSwitchFailed");
    } finally {
      setBusy(false);
    }
  });

  refreshIpBtn.addEventListener("click", () => {
    refreshExitIp();
  });

  disableBtn.addEventListener("click", async () => {
    showError(null);
    setBusy(true);
    try {
      await send({ type: "DISABLE_PROXY" });
      state.activeProxy = null;
      renderStatus();
      renderHistory();
      await refreshExitIp();
    } finally {
      setBusy(false);
    }
  });

  exitIpEl.addEventListener("click", async () => {
    if (state.ipState.status !== "connected" || !state.ipState.ip) return;
    const copied = await copyText(state.ipState.ip);
    if (!copied) return;
    state.ipCopied = true;
    ipCopiedBadge.textContent = t("copied");
    ipCopiedBadge.hidden = false;
    if (ipCopyTimer) clearTimeout(ipCopyTimer);
    ipCopyTimer = setTimeout(() => {
      state.ipCopied = false;
      ipCopiedBadge.hidden = true;
      ipCopyTimer = null;
    }, COPY_FEEDBACK_MS);
  });

  exportBtn.addEventListener("click", async () => {
    const items = state.history || [];
    if (items.length === 0) return;
    const lines = items
      .map((item) => item.raw || globalThis.ProxyLineParser.formatRaw(item))
      .filter(Boolean);
    const copied = await copyText(lines.join("\n"));
    if (!copied) return;
    state.exportCopied = true;
    renderExportLabel();
    if (exportCopyTimer) clearTimeout(exportCopyTimer);
    exportCopyTimer = setTimeout(() => {
      state.exportCopied = false;
      renderExportLabel();
      exportCopyTimer = null;
    }, COPY_FEEDBACK_MS);
  });

  clearHistoryBtn.addEventListener("click", async () => {
    const res = await send({ type: "CLEAR_HISTORY" });
    if (res?.ok) {
      state.history = [];
      state.editingLabelId = null;
      state.searchQuery = "";
      historySearchInput.value = "";
      renderHistory();
    }
  });

  historySearchInput.addEventListener("input", () => {
    state.searchQuery = historySearchInput.value;
    renderHistory();
  });

  async function init() {
    try {
      const version = chrome.runtime?.getManifest?.().version;
      if (version && footerVersionEl) {
        footerVersionEl.textContent = `v${version}`;
      }
    } catch {
      // Keep default version text
    }

    const [stateRes, storedPrefs] = await Promise.all([
      send({ type: "GET_STATE" }).catch(() => null),
      chrome.storage?.local
        ?.get({ [HIDE_PASSWORD_KEY]: true })
        .catch(() => ({ [HIDE_PASSWORD_KEY]: true })) ||
        Promise.resolve({ [HIDE_PASSWORD_KEY]: true }),
    ]);

    state.hidePassword = storedPrefs?.[HIDE_PASSWORD_KEY] !== false;

    if (stateRes?.ok) {
      state.activeProxy = stateRes.activeProxy || null;
      state.history = stateRes.history || [];
      state.bypassList = Array.isArray(stateRes.bypassList) ? stateRes.bypassList : [];
      state.defaultBypassList = Array.isArray(stateRes.defaultBypassList)
        ? stateRes.defaultBypassList
        : [];
      state.language = stateRes.language || "auto";
      if (stateRes.lastError) {
        state.formError = { err: stateRes.lastError, fallbackKey: "" };
      }
    }

    if (globalThis.JadeI18n?.init) {
      await globalThis.JadeI18n.init(state.language);
    }

    if (state.activeProxy?.raw) {
      setInputValue(state.activeProxy.raw);
    }

    renderDrawers();
    applyTranslations();
    input.focus();
    await refreshExitIp();
  }

  init();
})();

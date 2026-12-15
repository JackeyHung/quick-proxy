(() => {
  "use strict";

  const form = document.getElementById("proxy-form");
  const input = document.getElementById("proxy-input");
  const applyBtn = document.getElementById("apply-btn");
  const formError = document.getElementById("form-error");
  const statusPill = document.getElementById("status-pill");
  const statusText = document.getElementById("status-text");
  const disableBtn = document.getElementById("disable-btn");
  const refreshIpBtn = document.getElementById("refresh-ip-btn");
  const exitIpEl = document.getElementById("exit-ip");
  const exitLatencyEl = document.getElementById("exit-latency");
  const exitMetaEl = document.getElementById("exit-meta");
  const historyList = document.getElementById("history-list");
  const historyEmpty = document.getElementById("history-empty");
  const clearHistoryBtn = document.getElementById("clear-history-btn");

  let state = {
    activeProxy: null,
    history: [],
    busy: false,
  };

  function send(message) {
    return chrome.runtime.sendMessage(message);
  }

  function showError(msg) {
    if (!msg) {
      formError.hidden = true;
      formError.textContent = "";
      return;
    }
    formError.textContent = msg;
    formError.hidden = false;
  }

  function setBusy(busy) {
    state.busy = busy;
    applyBtn.disabled = busy;
    disableBtn.disabled = busy;
    refreshIpBtn.disabled = busy;
  }

  function renderStatus() {
    const active = state.activeProxy;
    if (active) {
      statusPill.className = "pill pill-on";
      statusText.textContent = "代理已开启";
      disableBtn.hidden = false;
    } else {
      statusPill.className = "pill pill-off";
      statusText.textContent = "默认网络";
      disableBtn.hidden = true;
    }
  }

  function renderHistory() {
    historyList.textContent = "";
    const items = state.history || [];
    const activeId = state.activeProxy?.id || "";

    historyEmpty.hidden = items.length > 0;
    clearHistoryBtn.hidden = items.length === 0;

    for (const item of items) {
      const li = document.createElement("li");
      li.className = "history-item" + (item.id === activeId ? " active" : "");
      li.title = "点击切换到此代理";

      const left = document.createElement("div");
      left.className = "item-left";

      const top = document.createElement("div");
      top.className = "item-top";

      const dot = document.createElement("span");
      dot.className = "item-dot";

      const host = document.createElement("span");
      host.className = "item-host";
      host.textContent = `${item.host}:${item.port}`;

      top.appendChild(dot);
      top.appendChild(host);

      const sub = document.createElement("div");
      sub.className = "item-sub";

      const schemeTag = document.createElement("span");
      schemeTag.className = "tag";
      schemeTag.textContent = (item.scheme || "http").toUpperCase();
      sub.appendChild(schemeTag);

      if (item.username) {
        const userSpan = document.createElement("span");
        userSpan.textContent = item.username;
        sub.appendChild(userSpan);
      }

      if (item.location) {
        const locSpan = document.createElement("span");
        locSpan.textContent = `· ${item.location}`;
        sub.appendChild(locSpan);
      }

      left.appendChild(top);
      left.appendChild(sub);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "delete-btn";
      delBtn.title = "删除此条记录";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const res = await send({ type: "REMOVE_HISTORY", id: item.id });
        if (res?.ok) {
          state.history = res.history || [];
          renderHistory();
        }
      });

      li.addEventListener("click", async () => {
        if (state.busy) return;
        input.value = item.raw || globalThis.QuickProxyParser.formatRaw(item);
        await activateProxy(item);
      });

      li.appendChild(left);
      li.appendChild(delBtn);
      historyList.appendChild(li);
    }
  }

  async function refreshExitIp() {
    exitIpEl.textContent = "正在检测出口 IP…";
    exitLatencyEl.hidden = true;
    exitMetaEl.hidden = true;
    refreshIpBtn.disabled = true;

    try {
      const res = await send({ type: "CHECK_IP" });
      if (res?.ok) {
        exitIpEl.textContent = res.ip || "已连接";
        if (typeof res.latencyMs === "number") {
          exitLatencyEl.textContent = `${res.latencyMs}ms`;
          exitLatencyEl.hidden = false;
        }
        const metaParts = [res.location, res.org].filter(Boolean);
        if (metaParts.length > 0) {
          exitMetaEl.textContent = metaParts.join(" · ");
          exitMetaEl.hidden = false;
        }
        // Reload history so newly fetched location tags appear in the list
        const latest = await send({ type: "GET_STATE" });
        if (latest?.ok) {
          state.history = latest.history || [];
          renderHistory();
        }
      } else {
        exitIpEl.textContent = "无法连接";
        exitMetaEl.textContent = res?.error || "请检查代理地址与网络";
        exitMetaEl.hidden = false;
      }
    } catch (err) {
      exitIpEl.textContent = "检测失败";
      exitMetaEl.textContent = err?.message || "";
      exitMetaEl.hidden = false;
    } finally {
      refreshIpBtn.disabled = state.busy;
    }
  }

  async function activateProxy(payload) {
    showError("");
    setBusy(true);
    try {
      const res = await send({ type: "ENABLE_PROXY", payload });
      if (!res?.ok) {
        showError(res?.error || "切换代理失败");
        return;
      }
      state.activeProxy = res.activeProxy;
      state.history = res.history || [];
      renderStatus();
      renderHistory();
      await refreshExitIp();
    } catch (err) {
      showError(err?.message || "切换代理失败");
    } finally {
      setBusy(false);
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = input.value.trim();
    try {
      globalThis.QuickProxyParser.parseProxyInput(raw);
    } catch (err) {
      showError(err.message);
      input.focus();
      return;
    }
    await activateProxy(raw);
  });

  disableBtn.addEventListener("click", async () => {
    showError("");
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

  refreshIpBtn.addEventListener("click", () => {
    refreshExitIp();
  });

  clearHistoryBtn.addEventListener("click", async () => {
    const res = await send({ type: "CLEAR_HISTORY" });
    if (res?.ok) {
      state.history = [];
      renderHistory();
    }
  });

  input.addEventListener("input", () => {
    showError("");
  });

  async function init() {
    const res = await send({ type: "GET_STATE" });
    if (res?.ok) {
      state.activeProxy = res.activeProxy;
      state.history = res.history || [];
      if (state.activeProxy?.raw) {
        input.value = state.activeProxy.raw;
      }
      if (res.lastError) {
        showError(res.lastError);
      }
    }
    renderStatus();
    renderHistory();
    input.focus();
    await refreshExitIp();
  }

  init();
})();

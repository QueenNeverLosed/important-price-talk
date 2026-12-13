(function () {
  "use strict";

  var socket = null;
  var sid = "";
  var handlers = {};
  var connected = false;
  var started = false;
  var reconnectTimer = null;
  var retryDelay = 1000;
  var OUTBOX_KEY = "talk.sync.outbox.v1";
  var outbox = {};

  try { outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "{}") || {}; } catch (e) { outbox = {}; }

  function status(state, text) {
    if (handlers.status) handlers.status(state, text);
  }

  function saveOutbox() {
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox)); } catch (e) {}
  }

  function row(updatedAt) {
    return { updated_at: new Date(updatedAt || Date.now()).toISOString() };
  }

  function endpoint() {
    var scheme = location.protocol === "https:" ? "wss://" : "ws://";
    return scheme + location.host + "/api/live";
  }

  function send(message) {
    if (!connected || !socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      message.clientId = sid;
      socket.send(JSON.stringify(message));
      return true;
    } catch (e) { return false; }
  }

  function flush() {
    if (!connected) return;
    Object.keys(outbox).forEach(function (n) {
      send({ type: "note", page: Number(n), text: outbox[n] });
    });
    if (Object.keys(outbox).length) status("saving", "正在同步未上传的修改…");
  }

  function handleMessage(message) {
    if (!message || typeof message.type !== "string") return;
    if (message.type === "init") {
      var notes = message.notes || {};
      Object.keys(notes).forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(outbox, key)) return;
        var item = notes[key];
        if (item && typeof item.text === "string" && handlers.page) {
          handlers.page(Number(key), item.text, row(item.updatedAt), true);
        }
      });
      if (message.state && handlers.state) handlers.state(message.state.page, row(message.state.updatedAt), true);
      flush();
      return;
    }
    if (message.type === "note") {
      var n = String(message.page);
      if (message.clientId === sid) {
        if (outbox[n] === message.text) {
          delete outbox[n];
          saveOutbox();
          if (handlers.ack) handlers.ack(Number(n), message.text, row(message.updatedAt));
        }
        if (!Object.keys(outbox).length) status("online", "所有修改已同步");
        return;
      }
      if (Object.prototype.hasOwnProperty.call(outbox, n)) return;
      if (handlers.page) handlers.page(Number(n), message.text, row(message.updatedAt), false);
      return;
    }
    if (message.type === "state" && message.clientId !== sid && handlers.state) {
      handlers.state(message.page, row(message.updatedAt), false);
    }
  }

  function connect() {
    if (!started) return;
    clearTimeout(reconnectTimer);
    try {
      socket = new WebSocket(endpoint());
      socket.addEventListener("open", function () {
        connected = true;
        everConnected = true;
        retryDelay = 1000;
        status("online", "云端同步已连接");
        flush();
      });
      socket.addEventListener("message", function (event) {
        try { handleMessage(JSON.parse(event.data)); } catch (e) {}
      });
      socket.addEventListener("close", scheduleReconnect);
      socket.addEventListener("error", function () {
        try { socket.close(); } catch (e) {}
      });
    } catch (e) { scheduleReconnect(); }
  }

  var everConnected = false;
  function scheduleReconnect() {
    if (!started) return;
    connected = false;
    clearTimeout(reconnectTimer);
    if (!everConnected) {
      started = false;
      status("local", "本机保存 · 当前托管不支持实时同步");
      return;
    }
    status("offline", "实时连接中断 · 修改保存在本机");
    reconnectTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(15000, retryDelay * 2);
  }

  function init(options) {
    handlers = options || {};
    sid = handlers.sid || Math.random().toString(36).slice(2);
    if (started) return;
    started = true;
    if (!/^https?:$/.test(location.protocol) || !window.WebSocket) {
      started = false;
      status("local", "仅本机保存");
      return;
    }
    status("connecting", "正在连接云端同步…");
    connect();
  }

  function savePage(n, text) {
    outbox[String(n)] = text;
    saveOutbox();
    var sent = send({ type: "note", page: n, text: text });
    status(sent ? "saving" : "offline", sent ? "正在同步…" : "已保存本机 · 等待同步");
  }

  function saveState(page) {
    send({ type: "state", page: page });
  }

  window.TalkSync = {
    init: init,
    savePage: savePage,
    saveState: saveState,
    isConnected: function () { return connected; }
  };
})();

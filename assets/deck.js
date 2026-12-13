(function () {
  "use strict";

  var slides = window.TALK_NOTES || [];
  var total = slides.length;
  var el = function (id) { return document.getElementById(id); };
  var role = new URLSearchParams(location.search).get("role") === "speaker" ? "speaker" : "projector";
  document.body.dataset.role = role;

  var page = 1;
  var sid = Math.random().toString(36).slice(2);
  var KEY_PAGE = "talk.page.v1";
  var KEY_NOTES = "talk.notes.v1";
  var KEY_TIMES = "talk.notes.times.v1";
  var store = {};
  var localTimes = {};

  try { store = JSON.parse(localStorage.getItem(KEY_NOTES) || "{}") || {}; } catch (e) { store = {}; }
  try { localTimes = JSON.parse(localStorage.getItem(KEY_TIMES) || "{}") || {}; } catch (e) { localTimes = {}; }

  var slide = el("slide");
  var pageCount = el("page-count");
  var progress = el("progress").firstElementChild;
  var hint = el("hint");
  var topbar = el("topbar");
  var panel = el("panel");

  function entry(n) { return slides[n - 1] || { page: n, title: "", image: "", time: "", cue: "", text: "" }; }

  /* ---------- notes storage ---------- */
  function defaultText(n) { return entry(n).text; }
  function textOf(n) { return Object.prototype.hasOwnProperty.call(store, String(n)) ? store[String(n)] : defaultText(n); }
  function isEdited(n) { return textOf(n).trim() !== defaultText(n).trim(); }

  function saveLocal() {
    try { localStorage.setItem(KEY_NOTES, JSON.stringify(store)); } catch (e) {}
    try { localStorage.setItem(KEY_TIMES, JSON.stringify(localTimes)); } catch (e) {}
  }

  function persist(n, value) {
    if (value.trim() === defaultText(n).trim()) delete store[String(n)];
    else store[String(n)] = value;
    localTimes[String(n)] = Date.now();
    saveLocal();
    updateDot(n);
    if (window.TalkSync) window.TalkSync.savePage(n, value);
  }

  /* ---------- navigation state ---------- */
  var chan = null;
  try { chan = new BroadcastChannel("talk-sync-v1"); } catch (e) { chan = null; }

  function publish() {
    var data = { page: page, sid: sid, t: Date.now() };
    if (chan) { try { chan.postMessage(data); } catch (e) {} }
    try { localStorage.setItem(KEY_PAGE, JSON.stringify(data)); } catch (e) {}
    if (window.TalkSync) window.TalkSync.saveState(page);
  }

  function adopt(data) {
    if (!data || typeof data.page !== "number" || data.sid === sid) return;
    var target = Math.min(total, Math.max(1, Math.round(data.page)));
    if (target !== page) go(target, false);
  }

  if (chan) chan.onmessage = function (event) { adopt(event.data); };
  window.addEventListener("storage", function (event) {
    if (event.key !== KEY_PAGE || !event.newValue) return;
    try { adopt(JSON.parse(event.newValue)); } catch (e) {}
  });

  /* ---------- rendering ---------- */
  var dots = el("dots");
  if (dots) {
    for (var i = 1; i <= total; i++) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = String(i);
      b.dataset.page = String(i);
      b.setAttribute("aria-label", "第 " + i + " 页");
      if (isEdited(i)) b.classList.add("edited");
      b.addEventListener("click", function () { go(Number(this.dataset.page), true); });
      dots.appendChild(b);
    }
  }

  function updateDot(n) {
    if (!dots) return;
    var b = dots.querySelector('button[data-page="' + n + '"]');
    if (b) b.classList.toggle("edited", isEdited(n));
  }

  var notesBox = el("notes");
  var saveState = el("save-state");
  var saveTimer = null;

  function render(publishChange) {
    var data = entry(page);
    slide.src = data.image;
    slide.alt = "第 " + page + " 页：" + data.title;
    pageCount.textContent = page + " / " + total;
    progress.style.width = (page / total * 100).toFixed(2) + "%";
    document.title = "第 " + page + " 页 · " + (data.title || "演讲");

    if (role === "speaker") {
      el("page-no").textContent = String(page);
      el("slide-title").textContent = data.title;
      el("cue").textContent = data.cue;
      el("rec-time").textContent = data.time.replace(/。$/, "");
      notesBox.value = textOf(page);
      saveState.textContent = isEdited(page) ? "已修改 · 自动保存" : "已保存";
      saveState.classList.remove("saving");
      Array.prototype.forEach.call(dots.children, function (b) {
        b.setAttribute("aria-current", b.dataset.page === String(page) ? "true" : "false");
      });
    }

    if (publishChange) publish();
    [page + 1, page - 1].forEach(function (n) {
      if (n >= 1 && n <= total) { var img = new Image(); img.src = entry(n).image; }
    });
    restartHint();
  }

  var hintTimer = null;
  function restartHint() {
    if (role !== "projector" || !hint) return;
    hint.classList.remove("gone");
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { hint.classList.add("gone"); }, 3800);
  }

  function go(n, publishChange) {
    var target = Math.min(total, Math.max(1, Math.round(n)));
    if (target === page) { if (publishChange) publish(); return; }
    if (role === "speaker") flushSave();
    page = target;
    render(publishChange !== false);
  }

  function next() { go(page + 1, true); }
  function prev() { go(page - 1, true); }

  /* ---------- editable script ---------- */
  function flushSave() {
    if (!notesBox || saveTimer === null) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    persist(page, notesBox.value);
  }

  function receiveRemoteNote(n, text, row, initial) {
    var stamp = Date.parse(row.updated_at || "") || Date.now();
    store[String(n)] = text;
    localTimes[String(n)] = stamp;
    saveLocal();
    updateDot(n);
    if (role === "speaker" && page === n && saveTimer === null) {
      notesBox.value = text;
      saveState.textContent = initial ? "已载入云端版本" : "已接收远端修改";
    }
  }

  function receiveAck(n, text, row) {
    if (textOf(n) !== text) return;
    localTimes[String(n)] = Date.parse(row.updated_at || "") || Date.now();
    saveLocal();
  }

  function updateSyncStatus(state, text) {
    var node = el("sync-state");
    if (!node) return;
    node.dataset.state = state;
    node.textContent = text;
  }

  function receiveRemoteState(n) {
    var target = Math.min(total, Math.max(1, Math.round(n)));
    if (target !== page) go(target, false);
  }

  if (role === "speaker") {
    notesBox.addEventListener("input", function () {
      var editingPage = page;
      saveState.textContent = "编辑中…";
      saveState.classList.add("saving");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        saveTimer = null;
        persist(editingPage, notesBox.value);
        var now = new Date();
        var pad = function (v) { return String(v).padStart(2, "0"); };
        saveState.textContent = "已保存 " + pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
        saveState.classList.remove("saving");
      }, 500);
    });

    // Ctrl/Cmd + S 立即保存
    document.addEventListener("keydown", function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        clearTimeout(saveTimer);
        saveTimer = null;
        persist(page, notesBox.value);
        saveState.textContent = "已保存";
      }
    });

    el("reset-page").addEventListener("click", function () {
      if (!isEdited(page)) { saveState.textContent = "本页未被修改"; return; }
      if (!confirm("恢复第 " + page + " 页的原稿？本页的修改将被清除，并同步给其他打开此页面的人。")) return;
      persist(page, defaultText(page));
      notesBox.value = defaultText(page);
      saveState.textContent = "已恢复原稿";
      updateDot(page);
    });

    el("export").addEventListener("click", exportScript);

    el("prev").addEventListener("click", prev);
    el("next").addEventListener("click", next);
    el("open-projector").addEventListener("click", function () {
      publish();
      window.open("./deck.html?role=projector", "talk-projector");
    });

    // 计时器
    var startAt = Date.now();
    var pausedAt = 0;
    var accumulated = 0;
    var runningTick = setInterval(tick, 500);
    el("timer-toggle").addEventListener("click", function () {
      if (pausedAt) {
        accumulated += Date.now() - pausedAt;
        pausedAt = 0;
        this.textContent = "暂停";
      } else {
        pausedAt = Date.now();
        this.textContent = "继续";
      }
      tick();
    });
    function tick() {
      var ms = accumulated + (pausedAt ? 0 : Date.now() - startAt);
      var s = Math.floor(ms / 1000);
      var m = Math.floor(s / 60);
      el("clock").textContent = String(m).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    }
    tick();
    window.addEventListener("beforeunload", function () { clearInterval(runningTick); });
  }

  function exportScript() {
    var lines = [
      "重要生产资料价格波动分群与异常识别",
      "演讲逐字稿 · 共 " + total + " 页",
      "导出时间：" + new Date().toLocaleString("zh-CN"),
      ""
    ];
    for (var n = 1; n <= total; n++) {
      var d = entry(n);
      lines.push("第 " + n + " 页  " + d.title);
      if (d.time) lines.push("[" + d.time + "]");
      if (d.cue) lines.push("讲述提示：" + d.cue);
      lines.push(textOf(n).trim());
      lines.push("");
    }
    var blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "重要生产资料价格波动分群与异常识别_演讲稿.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ---------- keyboard & fullscreen ---------- */
  function isEditingTarget(node) {
    return !!node && (node.tagName === "TEXTAREA" || node.tagName === "INPUT" || node.isContentEditable);
  }

  document.addEventListener("keydown", function (event) {
    if (isEditingTarget(event.target)) return;
    var key = event.key;
    if (key === "ArrowRight" || key === "ArrowDown" || key === " " || key === "PageDown") {
      event.preventDefault(); next();
    } else if (key === "ArrowLeft" || key === "ArrowUp" || key === "PageUp") {
      event.preventDefault(); prev();
    } else if (key === "Home") {
      event.preventDefault(); go(1, true);
    } else if (key === "End") {
      event.preventDefault(); go(total, true);
    } else if (key === "f" || key === "F") {
      toggleFullscreen();
    }
  });

  function toggleFullscreen() {
    var active = document.fullscreenElement || document.webkitFullscreenElement;
    var root = role === "speaker" ? document.documentElement : document.documentElement;
    if (active) {
      (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
    } else {
      (root.requestFullscreen || root.webkitRequestFullscreen || function () {}).call(root);
    }
  }
  el("fs").addEventListener("click", toggleFullscreen);

  /* projectors advance on click */
  document.getElementById("stage").addEventListener("click", function (event) {
    if (role === "speaker" || event.target.closest("button")) return;
    if (event.clientX < window.innerWidth * 0.32) prev(); else next();
  });

  /* auto-hide top bar in projector */
  var idleTimer = null;
  function wake() {
    if (role !== "projector") return;
    topbar.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { topbar.classList.add("idle"); }, 3200);
  }
  ["mousemove", "keydown", "touchstart"].forEach(function (type) {
    window.addEventListener(type, wake, { passive: true });
  });
  wake();

  /* mobile swipe */
  var touchX = null, touchY = null;
  window.addEventListener("touchstart", function (e) {
    if (e.touches.length !== 1) return;
    touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
  }, { passive: true });
  window.addEventListener("touchend", function (e) {
    if (touchX === null) return;
    var dx = e.changedTouches[0].clientX - touchX;
    var dy = e.changedTouches[0].clientY - touchY;
    touchX = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { if (dx < 0) next(); else prev(); }
  }, { passive: true });

  /* ---------- start ---------- */
  try {
    var params = new URLSearchParams(location.search);
    if (params.get("start") === "1") page = 1;
    else {
      var saved = JSON.parse(localStorage.getItem(KEY_PAGE) || "null");
      if (saved && typeof saved.page === "number") page = Math.min(total, Math.max(1, saved.page));
    }
  } catch (e) {}

  if (role === "speaker") panel.hidden = false;
  render(true);
  if (role === "speaker") {
    notesBox.addEventListener("blur", flushSave);
    window.addEventListener("beforeunload", flushSave);
  }
  if (window.TalkSync) {
    window.TalkSync.init({
      sid: sid,
      page: receiveRemoteNote,
      state: receiveRemoteState,
      ack: receiveAck,
      status: updateSyncStatus
    });
  }
  if (role === "speaker") notesBox.focus({ preventScroll: true });
})();

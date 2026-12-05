export const FRAME_BRIDGE = `(function () {
  if (window.parent === window || window.__openabsBridge) return;
  window.__openabsBridge = true;
  var up = function (m) {
    try { window.parent.postMessage(m, "*"); } catch (e) {}
  };
  var send = function (m) {
    m.openabs = "canvas";
    up(m);
  };
  var paused = false;
  var since = 0;
  var lost = 0;
  var perf = window.performance;
  var realNow = perf.now.bind(perf);
  try {
    perf.now = function () { return (paused ? since : realNow()) - lost; };
  } catch (e) {}
  var rAF = window.requestAnimationFrame.bind(window);
  var cAF = window.cancelAnimationFrame.bind(window);
  var sT = window.setTimeout.bind(window);
  var cT = window.clearTimeout.bind(window);
  var sI = window.setInterval.bind(window);
  var cI = window.clearInterval.bind(window);
  var nextFrame = 1;
  var frames = new Map();
  var waiting = new Map();
  var schedule = function (id, en) {
    en.real = rAF(function (t) {
      frames.delete(id);
      en.cb(t - lost);
    });
  };
  window.requestAnimationFrame = function (cb) {
    var id = nextFrame++;
    var en = { cb: cb, real: 0 };
    frames.set(id, en);
    if (!paused) schedule(id, en);
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    var en = frames.get(id);
    if (!en) return;
    frames.delete(id);
    if (en.real) cAF(en.real);
  };
  var timer = function (start) {
    return function (fn, ms) {
      if (typeof fn !== "function") return start.apply(window, arguments);
      var args = Array.prototype.slice.call(arguments, 2);
      var run = function () { fn.apply(window, args); };
      var id = start(function () {
        if (paused) waiting.set(id, run);
        else run();
      }, ms);
      return id;
    };
  };
  window.setTimeout = timer(sT);
  window.setInterval = timer(sI);
  window.clearTimeout = function (id) { waiting.delete(id); cT(id); };
  window.clearInterval = function (id) { waiting.delete(id); cI(id); };
  var held = [];
  var freeze = null;
  var stopMotion = function () {
    if (!freeze) {
      freeze = document.createElement("style");
      freeze.textContent = "*,*::before,*::after{animation-play-state:paused!important}";
    }
    (document.head || document.documentElement).appendChild(freeze);
    if (document.getAnimations) document.getAnimations().forEach(function (a) {
      if (a.playState === "running") { a.pause(); held.push(a); }
    });
    document.querySelectorAll("video,audio").forEach(function (v) {
      if (!v.paused) { v.pause(); held.push(v); }
    });
  };
  var startMotion = function () {
    if (freeze && freeze.parentNode) freeze.parentNode.removeChild(freeze);
    var list = held;
    held = [];
    list.forEach(function (a) {
      try {
        var r = a.play();
        if (r && r.catch) r.catch(function () {});
      } catch (e) {}
    });
  };
  var tell = function (win, on) {
    try { win.postMessage({ openabs: "canvas", kind: on ? "pause" : "play" }, "*"); } catch (e) {}
  };
  var setPaused = function (on) {
    if (on !== paused) {
      if (on) {
        since = realNow();
        paused = true;
        frames.forEach(function (en) {
          if (en.real) { cAF(en.real); en.real = 0; }
        });
        stopMotion();
      } else {
        lost += realNow() - since;
        paused = false;
        frames.forEach(function (en, id) { if (!en.real) schedule(id, en); });
        startMotion();
        var due = [];
        waiting.forEach(function (run) { due.push(run); });
        waiting.clear();
        due.forEach(function (run) { sT(run, 0); });
      }
    }
    var kids = document.querySelectorAll("iframe");
    for (var i = 0; i < kids.length; i++) if (kids[i].contentWindow) tell(kids[i].contentWindow, on);
  };
  document.addEventListener("load", function (e) {
    var t = e.target;
    if (paused && t && t.tagName === "IFRAME" && t.contentWindow) tell(t.contentWindow, true);
  }, true);
  window.addEventListener("message", function (e) {
    var m = e.data;
    if (!m || typeof m !== "object" || m.openabs !== "canvas" || !e.source) return;
    if (e.source === window.parent) {
      if (m.kind === "pause" || m.kind === "play") setPaused(m.kind === "pause");
      return;
    }
    var frames = document.querySelectorAll("iframe");
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      if (f.contentWindow !== e.source) continue;
      if (typeof m.x === "number" && typeof m.y === "number") {
        var r = f.getBoundingClientRect();
        var k = f.offsetWidth ? r.width / f.offsetWidth : 1;
        m.x = r.left + (f.clientLeft + m.x) * k;
        m.y = r.top + (f.clientTop + m.y) * k;
      }
      up(m);
      return;
    }
  });
  var typing = function (el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
    if (el.tagName === "INPUT") return ["button", "checkbox", "radio", "range", "color", "file", "image", "reset", "submit"].indexOf(el.type) < 0;
    var role = el.getAttribute("role");
    return role === "textbox" || role === "searchbox" || role === "combobox";
  };
  var isSpace = function (e) {
    return (e.code === "Space" || e.key === " ") && !e.ctrlKey && !e.metaKey && !e.altKey;
  };
  var step = function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
    if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") return 1;
    if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") return -1;
    if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") return 0;
    return null;
  };
  var canScroll = function (el, dx, dy) {
    el = el && el.nodeType === 1 ? el : null;
    while (el) {
      var st = window.getComputedStyle(el);
      var root = el === document.scrollingElement;
      var ox = root ? "auto" : st.overflowX, oy = root ? "auto" : st.overflowY;
      var sx = (ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth;
      var sy = (oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight;
      if (sx && dx !== 0 && (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true;
      if (sy && dy !== 0 && (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
      el = el.parentElement;
    }
    return false;
  };
  window.addEventListener("wheel", function (e) {
    if (e.defaultPrevented) return;
    if (!(e.ctrlKey || e.metaKey)) {
      if (canScroll(e.target, e.deltaX, e.deltaY)) return;
      e.preventDefault();
      send({ kind: "pan", deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, shift: e.shiftKey });
      return;
    }
    e.preventDefault();
    send({ kind: "wheel", x: e.clientX, y: e.clientY, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrl: e.ctrlKey });
  }, { passive: false });
  window.addEventListener("keydown", function (e) {
    if (e.defaultPrevented) return;
    if (isSpace(e) && !typing(e.target)) {
      e.preventDefault();
      if (!e.repeat) send({ kind: "space" });
      return;
    }
    var d = step(e);
    if (d === null) return;
    e.preventDefault();
    send({ kind: "zoom", dir: d });
  });
  window.addEventListener("pointerdown", function (e) {
    if (e.isTrusted) send({ kind: "pointerdown" });
  }, true);
  var inside = false;
  var pinged = 0;
  var ping = function (e) {
    inside = true;
    pinged = realNow();
    send({ kind: "hover", at: perf.timeOrigin + e.timeStamp });
  };
  document.addEventListener("pointerover", function (e) {
    if (!inside) ping(e);
  }, true);
  document.addEventListener("pointermove", function (e) {
    if (!inside || realNow() - pinged > 300) ping(e);
  }, true);
  document.addEventListener("pointerout", function (e) {
    if (!e.relatedTarget) inside = false;
  }, true);
  window.addEventListener("keyup", function (e) {
    if (e.code === "Space" || e.key === " ") send({ kind: "spaceup" });
  });
  ["gesturestart", "gesturechange"].forEach(function (g) {
    window.addEventListener(g, function (e) { e.preventDefault(); }, { passive: false });
  });
})();`;

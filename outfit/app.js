/* stage.js */
/* OmKit.stage — холст 2160 × 3840, вписанный в окно любого размера, и защита киоска. */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  var W = 2160, H = 3840;
  var stage = {
    width: W, height: H, scale: 1, el: null,
    init: function (el) {
      stage.el = el;
      function fit() {
        stage.scale = Math.min(window.innerWidth / W, window.innerHeight / H);
        el.style.transform = "scale(" + stage.scale + ")";
      }
      fit();
      window.addEventListener("resize", fit);
      ["contextmenu", "dragstart", "selectstart", "gesturestart", "gesturechange"].forEach(function (t) {
        document.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false });
      });
      // щипок и прокрутка страницы колесом с Ctrl
      window.addEventListener("wheel", function (e) { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });
      return stage;
    },
    /* координаты окна → координаты холста */
    toCanvas: function (clientX, clientY) {
      var r = stage.el.getBoundingClientRect();
      return { x: (clientX - r.left) / stage.scale, y: (clientY - r.top) / stage.scale };
    },
  };
  K.stage = stage;
})();

;
/* flow.js */
/* OmKit.flow — время сценария, отложенные шаги и бездействие.
   flow = OmKit.flow.create({idleMs, onIdle});  flow.touch() сбрасывает бездействие;
   flow.at(sec, fn) — выполнить на секунде sec от старта;  flow.elapsed() — секунд с начала;  flow.stop(). */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  K.flow = {
    create: function (o) {
      var t0 = performance.now(), idle = null, timers = [], stopped = false;
      function arm() {
        clearTimeout(idle);
        if (stopped || !o.idleMs) return;
        idle = setTimeout(function () { if (!stopped) { o.onIdle && o.onIdle(); arm(); } }, o.idleMs);
      }
      var f = {
        touch: arm,
        elapsed: function () { return (performance.now() - t0) / 1000; },
        at: function (sec, fn) {
          var id = setTimeout(function () { if (!stopped) fn(); }, Math.max(0, sec * 1000 - (performance.now() - t0)));
          timers.push(id); return id;
        },
        cancel: function (id) { clearTimeout(id); },
        stopIdle: function () { clearTimeout(idle); o.idleMs = 0; },
        stop: function () { stopped = true; clearTimeout(idle); timers.forEach(clearTimeout); },
      };
      arm();
      return f;
    },
  };
})();

;
/* offer.js */
/* OmKit.offer — ступени скидки, ссылка для личного QR, склонение слов. Чистая логика. */
(function (root) {
  "use strict";
  var offer = {
    /* tiers: [{min, percent}] — берём ступень с наибольшим min, не превышающим count */
    tier: function (count, tiers) {
      var best = null;
      for (var i = 0; i < tiers.length; i++) {
        var t = tiers[i];
        if (count >= t.min && (!best || t.min > best.min)) best = t;
      }
      if (!best) best = tiers.reduce(function (a, b) { return a.min <= b.min ? a : b; });
      return best;
    },
    /* Ссылка с метками: откуда пришёл человек, что выбрал, какая скидка */
    url: function (base, o) {
      var u = new URL(base);
      u.searchParams.set("utm_source", "ombox");
      u.searchParams.set("utm_medium", "qr");
      u.searchParams.set("utm_campaign", o.demo);
      if (o.choice && o.choice.length) u.searchParams.set("c", o.choice.join(","));
      if (o.percent != null) u.searchParams.set("d", String(o.percent));
      return u.toString().replace(/%2C/g, ",");
    },
    /* forms: [один, два, пять] */
    plural: function (n, forms) {
      var a = Math.abs(n) % 100, b = a % 10;
      if (a > 10 && a < 20) return forms[2];
      if (b === 1) return forms[0];
      if (b >= 2 && b <= 4) return forms[1];
      return forms[2];
    },
  };
  root.OmKit = root.OmKit || {};
  root.OmKit.offer = offer;
  if (typeof module !== "undefined" && module.exports) module.exports = { offer: offer };
})(typeof window !== "undefined" ? window : globalThis);

;
/* qr.js */
/* OmKit.qr — генератор QR-кода без внешних библиотек.
   Байтовый режим, уровень коррекции M, версии 1–10 (до 213 байт — хватает для ссылки с метками).
   OmKit.qr.matrix(text) -> {size, get(x, y)};  OmKit.qr.render(el, text, {dark, light, quiet}) рисует SVG. */
(function (root) {
  "use strict";
  // [кодовых слов коррекции на блок, [число блоков, байт данных в блоке], ...] для уровня M
  var BLOCKS = [null,
    [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
    [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
  var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function rsDivisor(degree) {
    var res = []; for (var i = 0; i < degree - 1; i++) res.push(0); res.push(1);
    var rootv = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < res.length; j++) {
        res[j] = gfMul(res[j], rootv);
        if (j + 1 < res.length) res[j] ^= res[j + 1];
      }
      rootv = gfMul(rootv, 2);
    }
    return res;
  }
  function rsRemainder(data, divisor) {
    var res = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ res.shift(); res.push(0);
      divisor.forEach(function (c, i) { res[i] ^= gfMul(c, factor); });
    });
    return res;
  }
  function utf8(text) {
    var out = [], s = unescape(encodeURIComponent(text));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  function dataCapacity(ver) {
    var b = BLOCKS[ver], n = 0;
    for (var i = 1; i < b.length; i++) n += b[i][0] * b[i][1];
    return n;
  }

  function codewords(text) {
    var bytes = utf8(text), ver = 0;
    for (var v = 1; v <= 10; v++) {
      var need = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
      if (need <= dataCapacity(v) * 8) { ver = v; break; }
    }
    if (!ver) throw new Error("QR: текст длиннее 213 байт");
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    var cap = dataCapacity(ver) * 8;
    put(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    for (var pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) {
      var x = 0; for (var j = 0; j < 8; j++) x = (x << 1) | bits[i + j];
      data.push(x);
    }
    // блоки + коррекция + перемежение
    var spec = BLOCKS[ver], ecLen = spec[0], div = rsDivisor(ecLen), blocks = [], pos = 0;
    for (var g = 1; g < spec.length; g++) {
      for (var n = 0; n < spec[g][0]; n++) {
        var d = data.slice(pos, pos + spec[g][1]); pos += spec[g][1];
        blocks.push({ d: d, e: rsRemainder(d, div) });
      }
    }
    var out = [], maxD = Math.max.apply(null, blocks.map(function (b) { return b.d.length; }));
    for (var a = 0; a < maxD; a++) blocks.forEach(function (b) { if (a < b.d.length) out.push(b.d[a]); });
    for (var c = 0; c < ecLen; c++) blocks.forEach(function (b) { out.push(b.e[c]); });
    return { ver: ver, bytes: out };
  }

  function build(text) {
    var cw = codewords(text), ver = cw.ver, size = ver * 4 + 17;
    var mod = [], fn = [];
    for (var y = 0; y < size; y++) { mod.push(new Uint8Array(size)); fn.push(new Uint8Array(size)); }
    function set(x, y, dark) { mod[y][x] = dark ? 1 : 0; fn[y][x] = 1; }

    for (var i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy)), xx = c[0] + dx, yy = c[1] + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, dist !== 2 && dist !== 4);
      }
    });
    var al = ALIGN[ver], n = al.length;
    for (var p = 0; p < n; p++) for (var q = 0; q < n; q++) {
      if ((p === 0 && q === 0) || (p === 0 && q === n - 1) || (p === n - 1 && q === 0)) continue;
      for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++)
        set(al[p] + ax, al[q] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
    }
    function drawFormat(mask) {
      var data = mask, rem = data; // уровень M = 00
      for (var k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = ((data << 10) | rem) ^ 0x5412;
      function bit(i) { return ((bits >>> i) & 1) !== 0; }
      for (var a = 0; a <= 5; a++) set(8, a, bit(a));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (var b = 9; b < 15; b++) set(14 - b, 8, bit(b));
      for (var c = 0; c < 8; c++) set(size - 1 - c, 8, bit(c));
      for (var d = 8; d < 15; d++) set(8, size - 15 + d, bit(d));
      set(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var rem = ver;
      for (var k = 0; k < 12; k++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      var vbits = (ver << 12) | rem;
      for (var t = 0; t < 18; t++) {
        var on = ((vbits >>> t) & 1) !== 0, va = size - 11 + (t % 3), vb = Math.floor(t / 3);
        set(va, vb, on); set(vb, va, on);
      }
    }
    // данные зигзагом
    var bi = 0, total = cw.bytes.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (var j = 0; j < 2; j++) {
        var x = right - j, upward = ((right + 1) & 2) === 0, yy2 = upward ? size - 1 - vert : vert;
        if (!fn[yy2][x] && bi < total) { mod[yy2][x] = (cw.bytes[bi >>> 3] >>> (7 - (bi & 7))) & 1; bi++; }
      }
    }
    function maskAt(m, x, y) {
      switch (m) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      }
    }
    function applyMask(m) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++)
        if (!fn[y][x] && maskAt(m, x, y)) mod[y][x] ^= 1;
    }
    function penalty() {
      var res = 0, x, y, run, color, dark = 0;
      for (y = 0; y < size; y++) {              // ряды и столбцы одного цвета
        for (var dir = 0; dir < 2; dir++) {
          run = 0; color = -1;
          for (x = 0; x < size; x++) {
            var v = dir ? mod[x][y] : mod[y][x];
            if (v === color) { run++; if (run === 5) res += 3; else if (run > 5) res++; }
            else { color = v; run = 1; }
          }
        }
      }
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) { // блоки 2×2
        var c0 = mod[y][x];
        if (c0 === mod[y][x + 1] && c0 === mod[y + 1][x] && c0 === mod[y + 1][x + 1]) res += 3;
      }
      var pat = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];                   // похожие на «глазок» узоры
      for (y = 0; y < size; y++) for (x = 0; x <= size - 11; x++) {
        var h1 = true, h2 = true, v1 = true, v2 = true;
        for (var k2 = 0; k2 < 11; k2++) {
          if (mod[y][x + k2] !== pat[k2]) h1 = false;
          if (mod[y][x + k2] !== pat[10 - k2]) h2 = false;
          if (mod[x + k2][y] !== pat[k2]) v1 = false;
          if (mod[x + k2][y] !== pat[10 - k2]) v2 = false;
        }
        res += (h1 + h2 + v1 + v2) * 40;
      }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) dark += mod[y][x];
      res += Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
      return res;
    }
    var best = 0, bestP = Infinity;
    for (var m = 0; m < 8; m++) {
      applyMask(m); drawFormat(m);
      var pen = penalty();
      if (pen < bestP) { bestP = pen; best = m; }
      applyMask(m);
    }
    applyMask(best); drawFormat(best);
    return { size: size, version: ver, mask: best, get: function (x, y) { return mod[y][x] === 1; } };
  }

  var qr = {
    matrix: build,
    /* Рисует QR в элемент как SVG. Тёмные модули — тёмные: на прозрачном экране белое прозрачно. */
    render: function (el, text, o) {
      o = o || {};
      var m = build(text), q = o.quiet == null ? 3 : o.quiet, n = m.size + q * 2, path = "";
      for (var y = 0; y < m.size; y++) for (var x = 0; x < m.size; x++)
        if (m.get(x, y)) path += "M" + (x + q) + " " + (y + q) + "h1v1h-1z";
      el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n +
        '" shape-rendering="crispEdges" role="img" aria-label="QR"><rect width="' + n + '" height="' + n +
        '" fill="' + (o.light || "#fff") + '"/><path d="' + path + '" fill="' + (o.dark || "#0b1626") + '"/></svg>';
      el.setAttribute("data-qr", text);
      return m;
    },
  };
  root.OmKit = root.OmKit || {};
  root.OmKit.qr = qr;
  if (typeof module !== "undefined" && module.exports) module.exports = { qr: qr };
})(typeof window !== "undefined" ? window : globalThis);

;
/* sound.js */
/* OmKit.sound — короткие звуки, синтезированные Web Audio (без файлов).
   sound.unlock() — вызвать по первому касанию;  sound.play(name, arg);  sound.rub(on, speed) — звук, пока палец ведёт по стеклу.
   sound.define(name, fn) и sound.rubVoice(make) — свои звуки демо поверх общих. */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  var ctx = null, master = null, rubGain = null, rubOn = false, customRub = null, voice = null;
  function ensure() {
    if (ctx) return true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    } catch (e) { ctx = null; return false; }
    return true;
  }
  function noiseBuffer(sec) {
    var b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function bell(freq, at, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(master); o.start(at); o.stop(at + dur + 0.05);
  }
  var sounds = {
    found: function (t) { [1318, 1760, 2637].forEach(function (f, i) { bell(f, t + i * 0.07, 0.9, 0.22); }); },
    prize: function (t) { [784, 988, 1175, 1568, 1976].forEach(function (f, i) { bell(f, t + i * 0.09, 1.4, 0.2); }); },
    tick: function (t) { bell(880, t, 0.12, 0.08); },
    melt: function (t) {
      var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = noiseBuffer(1.4); f.type = "bandpass"; f.Q.value = 0.8;
      f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(500, t + 1.3);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.18, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
      s.connect(f); f.connect(g); g.connect(master); s.start(t);
    },
  };
  K.sound = {
    unlock: function () { if (ensure() && ctx.state === "suspended") ctx.resume(); },
    play: function (name, arg) {
      if (!ensure() || ctx.state !== "running" || !sounds[name]) return;
      try { sounds[name](ctx.currentTime + 0.01, arg, ctx, master); } catch (e) {}
    },
    /* свой звук демо: fn(t, arg, ctx, out). У каждого демо свой набор, чтобы они не звучали одинаково */
    define: function (name, fn) { sounds[name] = fn; },
    /* свой голос «ведения пальцем» вместо шороха по стеклу: make(ctx, out) -> {set(on, speed)} */
    rubVoice: function (make) { customRub = make; },
    /* шорох по стеклу: включён, пока палец движется */
    isRubbing: function () { return rubOn; },
    rub: function (on, speed) {
      rubOn = !!on;
      if (!ensure() || ctx.state !== "running") return;
      if (customRub) { try { voice = voice || customRub(ctx, master); voice.set(rubOn, speed || 0); } catch (e) {} return; }
      if (!rubGain) {
        var s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
        s.buffer = noiseBuffer(2); s.loop = true; f.type = "bandpass"; f.frequency.value = 2600; f.Q.value = 1.4;
        rubGain = ctx.createGain(); rubGain.gain.value = 0;
        s.connect(f); f.connect(rubGain); rubGain.connect(master); s.start();
      }
      rubGain.gain.setTargetAtTime(on ? 0.1 : 0, ctx.currentTime, on ? 0.03 : 0.12);
    },
  };
})();

;
/* pointers.js */
/* OmKit.pointers — ввод пальцем, проверенный на боксе (плеер на Edge, Windows).
   Ведение одним пальцем Edge забирает себе, поэтому слушаем touch-события напрямую и отменяем жесты браузера;
   мышь и перо идут через pointer-события. Первое касание приходит дважды (pointer и touch) — дубль снимаем.

   OmKit.pointers.bind(root, {
     down(id, x, y, target) — палец коснулся; x, y в координатах холста 2160 × 3840; target — элемент под пальцем
     move(id, x, y), up(id)
   });
   Требует OmKit.stage. На элементах сцены должен стоять touch-action: none (см. kit.css). */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  K.pointers = {
    bind: function (root, h) {
      var sawTouch = false, live = {};
      function pt(cx, cy) { return K.stage.toCanvas(cx, cy); }
      function down(id, cx, cy, target) { var p = pt(cx, cy); live[id] = 1; h.down && h.down(id, p.x, p.y, target); }
      function move(id, cx, cy) { if (!live[id]) return; var p = pt(cx, cy); h.move && h.move(id, p.x, p.y); }
      function up(id) { if (!live[id]) return; delete live[id]; h.up && h.up(id); }

      function eachTouch(e, fn) {
        if (!sawTouch) {                               // первое касание могло уже прийти как pointer: убираем дубль
          sawTouch = true;
          Object.keys(live).forEach(function (k) { if (k.charAt(0) === "p") up(k); });
        }
        if (e.cancelable) e.preventDefault();          // не даём браузеру превратить ведение в прокрутку или жест «назад»
        for (var i = 0; i < e.changedTouches.length; i++) fn(e.changedTouches[i]);
      }
      var opt = { passive: false };
      root.addEventListener("touchstart", function (e) { eachTouch(e, function (t) { down("t" + t.identifier, t.clientX, t.clientY, t.target); }); }, opt);
      root.addEventListener("touchmove", function (e) { eachTouch(e, function (t) { move("t" + t.identifier, t.clientX, t.clientY); }); }, opt);
      function tEnd(e) { eachTouch(e, function (t) { up("t" + t.identifier); }); }
      root.addEventListener("touchend", tEnd, opt); root.addEventListener("touchcancel", tEnd, opt);

      function skip(e) { return sawTouch && e.pointerType !== "mouse"; }
      root.addEventListener("pointerdown", function (e) {
        if (skip(e)) return;
        try { root.setPointerCapture(e.pointerId); } catch (err) {}
        down("p" + e.pointerId, e.clientX, e.clientY, e.target);
      });
      root.addEventListener("pointermove", function (e) { if (!skip(e)) move("p" + e.pointerId, e.clientX, e.clientY); });
      function pEnd(e) { up("p" + e.pointerId); }
      root.addEventListener("pointerup", pEnd); root.addEventListener("pointercancel", pEnd);
      return { active: function () { return Object.keys(live).length; }, sawTouch: function () { return sawTouch; } };
    },
  };
})();

;
/* config.js */
/* Настройки демо «Собери образ» в стиле вымышленной сети ZARYA. Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; вещи, названия и цены условные. */
window.OUTFIT_CONFIG = {
  demo: "outfit",
  text: {
    headline: "Собери образ",
    headlineReward: "Образ собран",
    headlineFinal: "Твой образ",
    belts: ["Верх", "Низ", "Обувь"],
    barTag: "[ Образ ] три вещи · −{p}%",
    barTagStylist: "образ стилиста · −{p}%",
    go: "Забрать",
    bookTitle: "[ Образы стилиста ]",
    bookText: "Собери любой из четырёх — пока он на экране, скидка 15% вместо 10%",
    strip: "Скидка −10% на образ из трёх вещей  ·  [ Образ стилиста −15% ]  ·  Новая коллекция  ·  ",
    dock: "[ Вся коллекция ]<br>наведи камеру телефона",
    shotTag: "[ Твой образ ]",
    shotTagStylist: "[ Look 0{n} · образ стилиста ]",
    billTitle: "[ Твой образ ]",
    billTitleStylist: "[ Твой образ · Look 0{n} ]",
    billSum: "Вместе",
    billDsc: "[ Скидка на образ ]",
    billDscStylist: "[ Образ стилиста ]",
    billTot: "К оплате",
    billScan: "Наведи камеру телефона —<br>образ откроется в корзине",
    whereLine: "— 2 этаж",
    whereSub: "Скидка действует в магазине и на сайте до воскресенья",
  },
  percent: 10,                                  // скидка за любой образ из трёх вещей
  percentStylist: 15,                           // скидка за образ стилиста
  seconds: { hint: 3, idle: 5, autoStep: 3, auto: 19, reward: 2 },   // рука-подсказка; бездействие; шаг автопоказа; оффер сам; длительность награды
  start: [0, 1, 0],                             // с какого образа начинаем (не образ стилиста)
  // Вещи: s — доля от размера рамки в полосе (обувь без голенища мельче), h — высота в собранном образе, px холста
  belts: [
    [
      { id: "coat", name: "Пальто кэмел", price: 12990, img: "img/top-coat.webp", h: 540 },
      { id: "jacket", name: "Косуха", price: 14990, img: "img/top-jacket.webp", h: 520 },
      { id: "sweater", name: "Свитер с косами", price: 5990, img: "img/top-sweater.webp", h: 520 },
      { id: "blazer", name: "Жакет изумруд", price: 8990, img: "img/top-blazer.webp", h: 540 },
    ],
    [
      { id: "jeans", name: "Джинсы прямые", price: 4990, img: "img/bottom-jeans.webp", h: 540 },
      { id: "trousers", name: "Брюки палаццо", price: 5490, img: "img/bottom-trousers.webp", h: 540 },
      { id: "skirt", name: "Юбка плиссе", price: 4490, img: "img/bottom-skirt.webp", h: 500 },
      { id: "mini", name: "Юбка в клетку", price: 3990, img: "img/bottom-mini.webp", h: 400 },
    ],
    [
      { id: "sneakers", name: "Кроссовки ретро", price: 6990, img: "img/shoes-sneakers.webp", h: 190, s: 0.62 },
      { id: "chelsea", name: "Челси", price: 8990, img: "img/shoes-chelsea.webp", h: 240, s: 0.8 },
      { id: "boots", name: "Сапоги коньяк", price: 11990, img: "img/shoes-boots.webp", h: 330 },
      { id: "loafers", name: "Лоферы бордо", price: 7490, img: "img/shoes-loafers.webp", h: 180, s: 0.62 },
    ],
  ],
  // Образы стилиста: номера вещей в лентах [верх, низ, обувь] и фото образа на модели
  stylist: [
    { look: [0, 0, 1], img: "img/look-1.webp" },
    { look: [2, 3, 2], img: "img/look-2.webp" },
    { look: [1, 2, 3], img: "img/look-3.webp" },
    { look: [3, 1, 0], img: "img/look-4.webp" },
  ],
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Собери образ» — свой набор: магазин одежды и фотосъёмка, а не звон и искры, как в других демо.
   Щелчок вешалки при смене вещи, перебор при случайном образе, дверной колокольчик бутика за образ стилиста,
   три вещи встают на место в награде, принтер чека в финале. Всё синтезируется в браузере, файлов нет. */
(function () {
  "use strict";
  var S = window.OmKit.sound;
  function noise(ctx, sec) {
    var b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  /* короткий стук: тон с очень быстрым затуханием */
  function knock(ctx, out, freq, at, dur, vol, type) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || "triangle"; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(freq * 0.6, at + dur);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  /* короткий шумовой щелчок через полосовой фильтр */
  function tick(ctx, out, freq, at, dur, vol, q) {
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx, dur + 0.02); f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q || 2;
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(f); f.connect(g); g.connect(out); s.start(at); s.stop(at + dur + 0.03);
  }
  S.define("step", function (t, i, ctx, out) {                   // вешалка встала на место: деревянный щелчок, чуть разный у каждой ленты
    knock(ctx, out, [520, 440, 370][i || 0], t, 0.07, 0.3); tick(ctx, out, 2400, t, 0.03, 0.18);
  });
  S.define("mix", function (t, a, ctx, out) {                    // перебор вешалок
    for (var i = 0; i < 14; i++) knock(ctx, out, 380 + (i % 4) * 70, t + i * 0.055 + Math.random() * 0.012, 0.045, 0.13);
  });
  S.define("stylist", function (t, a, ctx, out) {                // дверной колокольчик бутика: два мягких тона
    [[659.25, 0], [523.25, 0.16]].forEach(function (n) {
      [1, 2.76].forEach(function (h, k) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.value = n[0] * h;
        g.gain.setValueAtTime(0, t + n[1]); g.gain.linearRampToValueAtTime(k ? 0.05 : 0.2, t + n[1] + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + n[1] + 1.1);
        o.connect(g); g.connect(out); o.start(t + n[1]); o.stop(t + n[1] + 1.2);
      });
    });
  });
  S.define("assemble", function (t, a, ctx, out) {               // образ собирается: три вещи встают на место по очереди, в конце мягкий аккорд
    [392, 494, 587].forEach(function (f, i) { knock(ctx, out, f, t + 0.3 + i * 0.09, 0.09, 0.26); tick(ctx, out, 2000, t + 0.3 + i * 0.09, 0.03, 0.1); });
    [392, 587, 784].forEach(function (f) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + 0.9); g.gain.linearRampToValueAtTime(0.09, t + 0.96); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(g); g.connect(out); o.start(t + 0.9); o.stop(t + 2.5);
    });
  });
  S.define("print", function (t, a, ctx, out) {                  // принтер чека: строчки короткими «жужжаниями», в конце отрыв
    for (var i = 0; i < 22; i++) {
      var at = t + i * 0.086, o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
      o.type = "square"; o.frequency.value = 1150 + (i % 3) * 90; f.type = "lowpass"; f.frequency.value = 2200;
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.035, at + 0.004); g.gain.setValueAtTime(0.035, at + 0.05); g.gain.linearRampToValueAtTime(0, at + 0.062);
      o.connect(f); f.connect(g); g.connect(out); o.start(at); o.stop(at + 0.07);
      tick(ctx, out, 5000, at, 0.05, 0.03, 0.8);
    }
    tick(ctx, out, 1800, t + 22 * 0.086 + 0.05, 0.12, 0.22, 0.6);
  });
})();

;
/* outfit.js */
/* «Собери образ» — сцена: три ленты вещей, одна строка управления, лукбук образов стилиста, награда-кадр, чек.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.OUTFIT_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.OUTFIT_CONFIG, T = C.text;
  var $ = function (id) { return document.getElementById(id); };
  var STEP = 960, N = 4;                       // шаг ленты в px холста; вещей в ленте

  var state = {
    phase: "play",                             // play → reward → final
    touched: false,
    sel: C.start.slice(),                      // выбранные вещи [верх, низ, обувь]
    active: -1,                                // какой образ стилиста собран прямо сейчас (−1 — никакой)
    drag: null,                                // {id, belt, x0, pos0, lastX, lastT, v, moved}
    autoTimer: 0, autoBelt: 0,
  };
  var belts = [], flow, stageEl;

  function money(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽"; }
  function mod(n) { return ((n % N) + N) % N; }
  function item(b, i) { return C.belts[b][mod(i)]; }
  function total() { return item(0, state.sel[0]).price + item(1, state.sel[1]).price + item(2, state.sel[2]).price; }
  function stylistIndex() {
    for (var i = 0; i < C.stylist.length; i++) { var l = C.stylist[i].look; if (l[0] === state.sel[0] && l[1] === state.sel[1] && l[2] === state.sel[2]) return i; }
    return -1;
  }
  function settled() { return belts.every(function (b) { return !b.anim && !b.spin; }) && !state.drag; }

  /* ── лента ───────────────────────────────────────── */
  function render(b) {
    for (var i = 0; i < N; i++) {
      var d = i - b.pos; d -= Math.round(d / N) * N;                 // кратчайшее расстояние по кругу
      var x = d * STEP, near = Math.max(0, 1 - Math.abs(x) / STEP), el = b.els[i];
      if (Math.abs(d) > 1.6) { el.style.visibility = "hidden"; continue; }
      el.style.visibility = "";
      el.style.transform = "translateX(" + x.toFixed(1) + "px) scale(" + ((0.56 + 0.44 * near) * (C.belts[b.i][i].s || 1)).toFixed(4) + ")";
      el.style.opacity = (0.26 + 0.74 * near).toFixed(3);
    }
  }
  function caption(b) {
    var it = item(b.i, state.sel[b.i]), cap = $("cap" + b.i);
    cap.firstChild.textContent = it.name; cap.lastChild.textContent = money(it.price);
    $("num" + b.i).textContent = "0" + (state.sel[b.i] + 1) + " / 0" + N;
  }
  function moving(b, on) { $("cap" + b.i).classList.toggle("is-moving", on); }
  /* плавно довести ленту до цели; ms — длительность */
  function glide(b, target, ms, done) {
    cancelAnimationFrame(b.anim);
    var from = b.pos, t0 = performance.now();
    moving(b, true);
    (function step() {
      var t = Math.min(1, (performance.now() - t0) / ms), e = 1 - Math.pow(1 - t, 3);
      b.pos = from + (target - from) * e; render(b);
      if (t < 1) { b.anim = requestAnimationFrame(step); return; }
      b.anim = 0; b.pos = mod(Math.round(target)); render(b);
      var was = state.sel[b.i]; state.sel[b.i] = b.pos;
      caption(b); moving(b, false);
      if (was !== b.pos || done) K.sound.play("step", b.i);
      done && done(); refresh();
    })();
  }
  function go(b, dir) { if (!b.spin) glide(b, Math.round(b.pos) + dir, 420); }

  /* ── строка управления и образы стилиста ─────────── */
  function refresh() {
    $("sum").textContent = money(total());
    var si = settled() ? stylistIndex() : -1, tag = $("sumTag");
    // образ стилиста подсвечен, только пока на экране стоят все три его вещи; сменил вещь — гаснет
    [].forEach.call($("looks").children, function (el, i) { el.classList.toggle("is-on", i === si); });
    $("bookCount").textContent = si >= 0 ? "Look 0" + (si + 1) : "";
    if (si >= 0) {
      tag.innerHTML = "[ Образ ] <u>" + T.barTagStylist.replace("{p}", C.percentStylist) + "</u>";
      if (state.active !== si) { var c = $("bookCount"); c.classList.remove("is-bump"); void c.offsetWidth; c.classList.add("is-bump"); K.sound.play("stylist"); }
    } else tag.textContent = T.barTag.replace("{p}", C.percent);
    state.active = si;
  }
  /* случайный образ: три ленты крутятся с разной скоростью и останавливаются по очереди */
  function mix() {
    if (state.phase !== "play" || belts.some(function (b) { return b.spin; })) return;
    K.sound.play("mix");
    refresh();                                                       // пока ленты крутятся, образ стилиста не подсвечен
    belts.forEach(function (b, k) {
      cancelAnimationFrame(b.anim);
      b.spin = true; b.el.classList.add("is-spin");
      var turns = 5 + k * 2 + Math.floor(Math.random() * N);
      if (turns % N === 0) turns++;                                  // вещь обязательно меняется
      glide(b, Math.round(b.pos) + turns, 800 + k * 420, function () { b.spin = false; b.el.classList.remove("is-spin"); });
    });
  }

  /* ── автопоказ: ленты сами перелистываются по одной ── */
  function stopAuto() { clearInterval(state.autoTimer); state.autoTimer = 0; }
  function startAuto() {
    if (state.autoTimer || state.touched || state.phase !== "play") return;
    $("hand").classList.remove("is-on");
    var tick = function () { if (state.phase === "play" && !state.touched) { go(belts[state.autoBelt], 1); state.autoBelt = (state.autoBelt + 1) % belts.length; } };
    tick(); state.autoTimer = setInterval(tick, C.seconds.autoStep * 1000);
  }

  /* ── награда и оффер ─────────────────────────────── */
  function finish() {
    if (state.phase !== "play") return;
    state.phase = "reward";
    stopAuto(); flow.stopIdle(); state.drag = null; $("hand").classList.remove("is-on");
    belts.forEach(function (b) {                                     // всё, что едет, — на место
      cancelAnimationFrame(b.anim); b.anim = 0; b.spin = false; b.el.classList.remove("is-spin");
      b.pos = mod(Math.round(b.pos)); state.sel[b.i] = b.pos; render(b); caption(b);
    });
    refresh();
    var si = stylistIndex(), pc = si >= 0 ? C.percentStylist : C.percent, sum = total(), pay = Math.round(sum * (100 - pc) / 100);
    var its = [item(0, state.sel[0]), item(1, state.sel[1]), item(2, state.sel[2])];

    // собранный образ: вещи вылетают из своих полос в центр, растут и встают одна под другой, не перекрываясь
    var look = $("look"), y = [540 - its[0].h, 540 + 26, 540 + 26 + its[1].h + 44], bandY = [667, 1167, 1629], LK = { top: 480, k: 1.12 };
    look.innerHTML = "";
    its.forEach(function (it, k) {
      var im = new Image(); im.src = it.img; im.alt = it.name; im.style.top = y[k] + "px"; im.style.height = it.h + "px"; look.appendChild(im);
      var dy = (bandY[k] - LK.top) / LK.k - (y[k] + it.h / 2), s0 = (k === 2 ? 300 * (it.s || 1) : 420) / (it.h * LK.k);
      im.animate([{ transform: "translateX(-50%) translateY(" + dy + "px) scale(" + s0 + ")" }, { transform: "translateX(-50%)" }],
        { duration: 900, delay: k * 90, easing: "cubic-bezier(.2,.9,.25,1)", fill: "backwards" });
    });

    var hl = $("headline"); hl.textContent = T.headlineReward; hl.classList.remove("is-new"); void hl.offsetWidth; hl.classList.add("is-new");
    $("shotTag").textContent = si >= 0 ? T.shotTagStylist.replace("{n}", si + 1) : T.shotTag; $("shotSum").textContent = money(sum);

    $("billTitle").textContent = si >= 0 ? T.billTitleStylist.replace("{n}", si + 1) : T.billTitle;
    $("billRows").innerHTML = its.map(function (it) { return "<p><span>" + it.name + "</span><span>" + money(it.price) + "</span></p>"; }).join("");
    $("billSumLabel").textContent = T.billSum; $("billSum").textContent = money(sum);
    $("billDscLabel").textContent = si >= 0 ? T.billDscStylist : T.billDsc; $("billDsc").textContent = "−" + pc + "%";
    $("billTotLabel").textContent = T.billTot; $("billTot").textContent = money(pay);
    $("billScan").innerHTML = T.billScan;
    var url = K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: its.map(function (it) { return it.id; }), percent: pc });
    K.qr.render($("finalQr"), url, { dark: "#232323" });

    stageEl.classList.add("is-reward");
    K.sound.play("assemble");
    setTimeout(function () {
      state.phase = "final"; stageEl.classList.add("is-final");
      hl.textContent = T.headlineFinal; hl.classList.remove("is-new"); void hl.offsetWidth; hl.classList.add("is-new");
      setTimeout(function () { K.sound.play("print"); }, 350);
    }, C.seconds.reward * 1000);
  }

  /* ── касания ─────────────────────────────────────── */
  function press(el) { el.classList.add("is-press"); setTimeout(function () { el.classList.remove("is-press"); }, 220); }
  function down(id, x, y, target) {
    K.sound.unlock();
    if (state.phase !== "play") return;
    state.touched = true; flow.touch(); stopAuto(); $("hand").classList.remove("is-on");
    var act = target && target.closest ? target.closest("[data-act]") : null;
    if (act) { press(act); if (act.dataset.act === "mix") mix(); else finish(); return; }
    var bel = target && target.closest ? target.closest("[data-belt]") : null;
    if (!bel || state.drag) return;
    var b = belts[Number(bel.dataset.belt)];
    if (b.spin) return;
    cancelAnimationFrame(b.anim); b.anim = 0;
    state.drag = { id: id, b: b, x0: x, pos0: b.pos, lastX: x, lastT: performance.now(), v: 0, moved: 0 };
    moving(b, true);
  }
  function move(id, x) {
    var d = state.drag;
    if (!d || d.id !== id || state.phase !== "play") return;
    flow.touch();
    var now = performance.now(), dt = Math.max(1, now - d.lastT);
    d.v = d.v * 0.6 + ((x - d.lastX) / dt) * 0.4; d.lastX = x; d.lastT = now;
    d.moved = Math.max(d.moved, Math.abs(x - d.x0));
    d.b.pos = d.pos0 - (x - d.x0) / STEP; render(d.b);
  }
  function up(id) {
    var d = state.drag;
    if (!d || d.id !== id) return;
    state.drag = null;
    var b = d.b, target;
    if (d.moved < 24) {                                              // касание без ведения: по краю полосы — шаг в эту сторону
      b.pos = d.pos0;
      target = d.x0 < 700 ? d.pos0 - 1 : d.x0 > 1460 ? d.pos0 + 1 : d.pos0;
      target = Math.round(target);
    } else {
      target = Math.round(b.pos - d.v * 0.18);                       // бросок пальцем добавляет инерцию
      if (target === Math.round(d.pos0) && Math.abs(b.pos - d.pos0) > 0.18) target = Math.round(d.pos0) + (b.pos > d.pos0 ? 1 : -1);
      target = Math.max(Math.round(d.pos0) - 1, Math.min(Math.round(d.pos0) + 1, target));   // за один жест — одна вещь
    }
    glide(b, target, 380);
  }

  /* ── запуск ──────────────────────────────────────── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    $("headline").textContent = T.headline;
    $("goText").textContent = T.go; $("bookTitle").textContent = T.bookTitle; $("bookText").textContent = T.bookText;
    $("bookCount").textContent = "0 / " + C.stylist.length;
    $("stripRun").textContent = T.strip + T.strip + T.strip + T.strip;
    $("dockText").innerHTML = T.dock; $("whereLine").textContent = T.whereLine; $("whereSub").textContent = T.whereSub;
    K.qr.render($("dockQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo }), { dark: "#232323" });

    C.belts.forEach(function (list, i) {
      var el = $("belt" + i), b = { i: i, el: el, els: [], pos: state.sel[i], anim: 0, spin: false };
      list.forEach(function (it) {
        var d = document.createElement("div"), im = new Image(); d.className = "it"; im.src = it.img; im.alt = it.name; d.appendChild(im); el.appendChild(d); b.els.push(d);
      });
      $("tag" + i).textContent = "[ " + T.belts[i] + " ]";
      belts.push(b); render(b); caption(b);
    });
    C.stylist.forEach(function (s, i) {
      var d = document.createElement("div"); d.className = "lk";
      d.innerHTML = "<i>[ Look 0" + (i + 1) + ' ]</i><u>[ −' + C.percentStylist + '% ]</u><img src="' + s.img + '" alt="">'; $("looks").appendChild(d);
    });
    refresh();
    K.pointers.bind(stageEl, { down: down, move: function (id, x) { move(id, x); }, up: up });

    // ?idle=N и ?auto=N в адресе — секунды до автопоказа и до оффера; для проверок
    var q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    var idle = q("idle", C.seconds.idle), auto = q("auto", C.seconds.auto);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: startAuto });
    flow.at(Math.min(C.seconds.hint, idle - 0.5), function () { if (!state.touched && !state.autoTimer) $("hand").classList.add("is-on"); });
    flow.at(auto, finish);                                           // оффер приходит сам, даже если «Забрать» не нажали
    $("barLine").style.animationDuration = auto + "s"; $("barLine").classList.add("is-run");
  }

  window.Outfit = { debug: { state: state, belts: belts, finish: finish, mix: mix, settled: settled } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();

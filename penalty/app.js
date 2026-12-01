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
/* Настройки демо «Пенальти» в стиле вымышленной сети «Спортпрофи». Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; товары, цены и скидки условные. */
window.PENALTY_CONFIG = {
  demo: "penalty",
  text: {
    headline: "Забей<br><em>пенальти</em>",
    shot: "Удар {n} из {max}", shotsDone: "Серия закончена",
    goal: "Гол!", save: "Сейв!", miss: "Мимо!",
    rulesTitle: "Три удара —<br><em>три шанса</em>", rulesText: "Скидка на всё для футбола",
    steps: ["0–1 гол", "2 гола", "3 гола"],
    // заголовок награды и оффера по числу голов: 0, 1, 2, 3
    headlineReward: ["Вратарь<br><em>в ударе</em>", "1 гол<br><em>из трёх</em>", "2 гола<br><em>из трёх</em>", "Все три —<br><em>в сетке</em>"],
    headlineFinal: ['Твоя скидка<br><em class="r">за три удара</em>', 'Твоя скидка<br><em class="r">за 1 гол</em>', 'Твоя скидка<br><em class="r">за 2 гола</em>', 'Твоя скидка<br><em class="r">за 3 гола</em>'],
    badge: "на всё для футбола",
    boardCap: "матч окончен", you: "ты", keeper: "вратарь", boardWhat: "на всё<br>для футбола",
    boardHow: "Покажи QR на кассе — скидка действует сегодня", scan: "Наведи камеру",
    where: "<b>Спортпрофи — 2 этаж</b> · рядом с эскалатором",
  },
  // рука; бездействие до автопоказа; пауза между ударами автопоказа; срок, после которого удары пробиваются сами;
  // полёт мяча; показ «Гол!/Сейв!» (обычный и ускоренный после срока); награда до оффера
  seconds: { hint: 3, idle: 5, autoGap: 1.1, force: 12, flight: 0.62, result: 1.15, fastResult: 0.7, reward: 2.6 },
  shots: 3,
  /* жест: мяч вылетает, когда палец прошёл trigger px или оторвался; короче tap px — слабый удар по центру.
     Направление = dx / |dy| × angleK; высота = heightBase + скорость (px/мс) / speedK. Подбирать на боксе. */
  swipe: { trigger: 520, tap: 60, angleK: 1.0, heightBase: 0.1, speedK: 7 },
  /* вратарь: |u| меньше center — берёт всегда; больше corner (или больше high при высоком ударе) — не берёт никогда;
     между ними — как угадает сторону (guess — доля угаданных) */
  keeper: { center: 0.28, corner: 0.72, high: 0.5, highFrom: 0.72, guess: 0.5 },
  /* автопоказ: куда летят удары (u: −1 левая штанга … 1 правая; v: 0 низом … 1 под перекладину) и что делает вратарь */
  auto: [{ u: 0.84, v: 0.78 }, { u: -0.08, v: 0.4 }, { u: -0.82, v: 0.3 }],
  tiers: [{ min: 0, percent: 5 }, { min: 2, percent: 10 }, { min: 3, percent: 15 }],
  products: [
    { id: "ball", file: "img/ball.webp", name: "Мяч футбольный, размер 5", price: 2999 },
    { id: "gloves", file: "img/gloves.webp", name: "Перчатки вратарские", price: 3499 },
    { id: "boots", file: "img/boots.webp", name: "Бутсы футбольные", price: 6999 },
  ],
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Пенальти» — свой набор: стадион. Глухой удар по мячу со свистом полёта; гол — шорох сетки и гул трибун;
   сейв — шлепок перчаток; мимо — вздох трибун; награда — судейский свисток, гул и шлепок печати; оффер — сигнал табло.
   Всё синтезируется в браузере, файлов нет. */
(function () {
  "use strict";
  var S = window.OmKit.sound;
  function noise(ctx, sec) {
    var b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function tone(ctx, out, type, f0, f1, at, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, at); if (f1) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + dur + 0.03);
  }
  function hiss(ctx, out, type, f0, f1, at, dur, vol, q, attack) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx, dur + 0.05); fl.type = type; fl.Q.value = q || 0.8;
    fl.frequency.setValueAtTime(f0, at); if (f1) fl.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vol, at + (attack || Math.min(0.05, dur / 4))); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(fl); fl.connect(g); g.connect(out); s.start(at); s.stop(at + dur + 0.05);
  }
  function crowd(ctx, out, at, dur, vol) {                             // гул трибун: полосовой шум с плавным подъёмом
    hiss(ctx, out, "bandpass", 700, 1100, at, dur, vol, 0.6, dur * 0.3); hiss(ctx, out, "bandpass", 1500, 1900, at + 0.05, dur * 0.9, vol * 0.5, 0.9, dur * 0.3);
  }
  function whistle(ctx, out, at, dur, vol) {                           // судейский свисток с трелью
    var o = ctx.createOscillator(), l = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain();
    o.type = "sine"; o.frequency.value = 2850; l.frequency.value = 38; lg.gain.value = 90; l.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.02); g.gain.setValueAtTime(vol, at + dur - 0.05); g.gain.linearRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(out); o.start(at); l.start(at); o.stop(at + dur + 0.02); l.stop(at + dur + 0.02);
  }
  S.define("kick", function (t, v, ctx, out) {                        // глухой удар и свист полёта
    tone(ctx, out, "sine", 150, 55, t, 0.16, 0.6); hiss(ctx, out, "lowpass", 1400, 300, t, 0.07, 0.3);
    hiss(ctx, out, "bandpass", 900, 2600 + 1200 * (v || 0.4), t + 0.05, 0.5, 0.1, 2.5, 0.2);
  });
  S.define("goal", function (t, a, ctx, out) {                        // шорох сетки и гул трибун
    hiss(ctx, out, "highpass", 3200, 1800, t, 0.4, 0.2, 0.7); crowd(ctx, out, t + 0.05, 1.2, 0.2);
    [784, 988, 1175].forEach(function (f, i) { tone(ctx, out, "triangle", f, 0, t + 0.1 + i * 0.07, 0.3, 0.07); });
  });
  S.define("save", function (t, a, ctx, out) { hiss(ctx, out, "bandpass", 1600, 700, t, 0.09, 0.45, 1.2); tone(ctx, out, "sine", 190, 90, t, 0.14, 0.4); });   // шлепок перчаток
  S.define("miss", function (t, a, ctx, out) { hiss(ctx, out, "bandpass", 900, 420, t, 0.7, 0.14, 0.7, 0.2); });   // вздох трибун
  S.define("reward", function (t, a, ctx, out) {
    whistle(ctx, out, t, 0.22, 0.12); whistle(ctx, out, t + 0.3, 0.55, 0.12); crowd(ctx, out, t + 0.2, 1.8, 0.16);
    tone(ctx, out, "sine", 120, 50, t + 0.9, 0.22, 0.6); hiss(ctx, out, "lowpass", 900, 250, t + 0.9, 0.1, 0.3);   // печать шлёпнулась
  });
  S.define("final", function (t, a, ctx, out) { [660, 660, 990].forEach(function (f, i) { tone(ctx, out, "square", f, 0, t + 0.2 + i * 0.16, i === 2 ? 0.45 : 0.1, 0.05); }); });   // сигнал табло
})();

;
/* penalty.js */
/* «Пенальти» — сцена от первого лица: бутсы у пола, мяч, ворота вдали, вместо вратаря — перчатки. Палец смахивает
   мяч: угол жеста — направление, скорость — высота. Три удара, по числу голов — скидка. Проигрыша нет: минимальная
   скидка достаётся всем. Зависит от OmKit.stage, flow, offer, qr, sound, pointers и window.PENALTY_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.PENALTY_CONFIG, T = C.text, SEC = C.seconds;
  var $ = function (id) { return document.getElementById(id); };
  var SPOT = { x: 1080, y: 1830, s: 320 };                            // мяч на точке: центр и размер, px холста
  var GOAL = { cx: 1080, half: 780, ground: 1400, top: 880, s: 170 }; // створ ворот на холсте: центр, полуширина, низ и верх, размер мяча в створе
  var HOME = { x: 1080, y: 1170 };                                    // перчатки в покое
  var ZONE = { top: 1250, bottom: 2130 };                             // где начинается жест удара

  var state = {
    phase: "aim",               // aim → fly → result → (следующий удар) … → reward → final
    touched: false, auto: false, forced: false,
    shots: [],                  // исходы ударов: goal / save / miss
    goals: 0, percent: 0,
    last: null,                 // последний удар: {u, v, out, dive}
    guess: null,                // для проверок: "right" — вратарь угадывает сторону, "wrong" — нет
  };
  var flow, stageEl, q, timers = [], gest = null, tapTimer = 0;
  var ball = { x: SPOT.x, y: SPOT.y, s: SPOT.s, r: 0, o: 1, anim: null };
  var glv = { x: HOME.x, y: HOME.y, r: 0, anim: null };

  function fill(s, o) { return s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }); }
  function money(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }
  function headline(html) { var h = $("headline"); h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }
  function later(fn, sec) { var id = setTimeout(fn, sec * 1000); timers.push(id); return id; }
  function tierOf(goals) { return K.offer.tier(goals, C.tiers); }

  /* ── исход удара. u: −1 левая штанга … 1 правая; v: 0 низом … 1 под перекладину ── */
  function judge(u, v, guess) {
    var a = Math.abs(u), k = C.keeper;
    if (a > 1.04 || v > 1.03) return "miss";                          // мимо ворот или выше
    if (a > k.corner || (a > k.high && v > k.highFrom)) return "goal"; // в угол вратарь не дотягивается
    if (a < k.center) return "save";                                  // по центру берёт всегда
    return guess ? "save" : "goal";                                   // между ними — как угадал сторону
  }
  function target(u, v) { return { x: GOAL.cx + u * GOAL.half, y: GOAL.ground - v * (GOAL.ground - GOAL.top) }; }

  /* ── картинка: мяч и перчатки двигаются по времени, не по кадрам ── */
  function tween(o, to, sec, opt) { opt = opt || {}; o.anim = { t0: performance.now(), ms: sec * 1000, from: { x: o.x, y: o.y, s: o.s, r: o.r, o: o.o }, to: to, arc: opt.arc || 0, ease: opt.ease || "out" }; }
  function step(o, now) {
    var a = o.anim; if (!a) return;
    var k = Math.min(1, (now - a.t0) / a.ms), e = a.ease === "lin" ? k : 1 - Math.pow(1 - k, 2.2);
    ["x", "y", "s", "r", "o"].forEach(function (p) { if (a.to[p] != null && a.from[p] != null) o[p] = a.from[p] + (a.to[p] - a.from[p]) * e; });
    if (a.arc) o.y -= Math.sin(k * Math.PI) * a.arc;
    if (k >= 1) o.anim = null;
  }
  function render(now) {
    step(ball, now); step(glv, now);
    var sway = state.phase === "aim" && !glv.anim ? Math.sin(now / 520) * 90 : 0;   // вратарь переминается
    $("ball").style.transform = "translate3d(" + ball.x.toFixed(1) + "px," + ball.y.toFixed(1) + "px,0) scale(" + (ball.s / SPOT.s).toFixed(4) + ") rotate(" + ball.r.toFixed(1) + "deg)";
    $("ball").style.opacity = ball.o.toFixed(2);
    $("gloves").style.transform = "translate3d(" + (glv.x + sway).toFixed(1) + "px," + (glv.y + Math.abs(sway) * 0.12).toFixed(1) + "px,0) rotate(" + (glv.r + sway * 0.06).toFixed(1) + "deg)";
  }
  function frame(now) { render(now); if (state.phase !== "final") requestAnimationFrame(frame); }

  function lamps() {
    var n = state.shots.length;
    [].forEach.call($("lamps").children, function (b, i) {
      var r = state.shots[i]; b.className = r ? (r === "goal" ? "goal" : "save") : (i === n && n < C.shots ? "now" : ""); b.textContent = r ? (r === "goal" ? "✓" : "×") : "";
    });
    $("shotText").textContent = n >= C.shots ? T.shotsDone : fill(T.shot, { n: n + 1, max: C.shots });
    var ti = C.tiers.indexOf(tierOf(state.goals));
    [].forEach.call($("steps").children, function (d, i) { d.classList.toggle("on", n > 0 && i === ti && !d.classList.contains("top")); });
  }

  /* ── удар ── */
  function shoot(u, v, opt) {
    if (state.phase !== "aim") return false;
    opt = opt || {};
    u = Math.max(-1.5, Math.min(1.5, u)); v = Math.max(0.04, Math.min(1.3, v));
    var g = state.guess ? state.guess === "right" : opt.guess != null ? opt.guess : Math.random() < C.keeper.guess;
    var out = judge(u, v, g), p = target(u, v), side = u >= 0 ? 1 : -1, a = Math.abs(u);
    state.phase = "fly"; state.last = { u: u, v: v, out: out };
    $("hint").classList.remove("is-on"); $("spot").classList.add("is-off");
    var boot = $("bootR"); boot.classList.remove("is-kick"); void boot.offsetWidth; boot.classList.add("is-kick");
    K.sound.play("kick", v);
    tween(ball, { x: p.x, y: p.y, s: GOAL.s, r: ball.r + 320 * side }, SEC.flight, { arc: 90 * (1 - Math.min(1, v)), ease: "lin" });
    // вратарь: берёт — летит к мячу; по центру стоит; в угол прыгает, но не достаёт; между ними не угадал — прыгает в другую сторону
    var kp = C.keeper, corner = a > kp.corner || (a > kp.high && v > kp.highFrom), dir = out === "goal" && !corner ? -side : side;
    var dive = out === "save" ? { x: p.x - side * 60, y: p.y + 40, r: side * Math.min(40, a * 55) }
      : a < kp.center ? { x: HOME.x, y: HOME.y - 60, r: 0 }
      : { x: HOME.x + dir * (corner ? 300 : 420), y: 1230, r: dir * 38 };   // в угол не дотягивается: между перчатками и мячом виден просвет
    state.last.dive = dive.x < HOME.x - 50 ? "left" : dive.x > HOME.x + 50 ? "right" : "stay";
    tween(glv, dive, SEC.flight * 0.9);
    later(land, SEC.flight);
    return out;
  }
  function land() {
    if (state.phase !== "fly") return;
    var l = state.last, out = l.out, side = l.u >= 0 ? 1 : -1;
    state.phase = "result"; state.shots.push(out); if (out === "goal") state.goals++;
    var sh = $("shout"); sh.textContent = T[out]; sh.className = "shout" + (out === "goal" ? "" : " navy"); void sh.offsetWidth; sh.classList.add("is-on");
    if (out === "goal") {                                              // мяч в сетке: она прогибается, мяч сползает вниз
      var b = $("bulge"); b.style.left = ball.x + "px"; b.style.top = (ball.y - 30) + "px"; b.classList.add("is-on");
      tween(ball, { x: ball.x + side * 40, y: GOAL.ground - 30, s: GOAL.s * 0.92, r: ball.r + 80 }, 0.8);
    } else if (out === "save") tween(ball, { x: ball.x - side * 260, y: 1700, s: 250, r: ball.r - 200, o: 0 }, 0.75);   // отскок в поле
    else tween(ball, { x: ball.x + l.u * 260, y: ball.y - 420, s: 120, r: ball.r + 300, o: 0 }, 0.6, { ease: "lin" });   // улетел мимо
    K.sound.play(out); lamps();
    later(next, state.forced ? SEC.fastResult : SEC.result);
  }
  function next() {
    if (state.phase !== "result") return;
    $("bulge").classList.remove("is-on");
    if (state.shots.length >= C.shots) return reward();
    state.phase = "aim";
    ball.anim = null; ball.x = SPOT.x; ball.y = SPOT.y; ball.s = 60; ball.o = 1; tween(ball, { s: SPOT.s, r: 0 }, 0.28);
    tween(glv, { x: HOME.x, y: HOME.y, r: 0 }, 0.3);
    $("spot").classList.remove("is-off");
    if (state.auto) autoShot(state.forced ? 0.25 : SEC.autoGap);
  }

  /* ── автопоказ ── */
  var autoTimer = 0;
  function autoShot(sec) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(function () {
      if (!state.auto || state.phase !== "aim") return;
      var a = C.auto[state.shots.length % C.auto.length]; shoot(a.u, a.v, { guess: false });
    }, sec * 1000);
  }
  function startAuto() {                                              // никто не трогает (или тронул и ушёл): удары идут сами
    if (state.auto || state.phase === "reward" || state.phase === "final") return;
    state.auto = true; $("hint").classList.remove("is-on");
    if (state.phase === "aim") autoShot(0.1);
  }
  function force() { state.forced = true; if (!state.auto) startAuto(); else if (state.phase === "aim") autoShot(0.1); }
  function stopAuto() { if (state.forced) return; state.auto = false; clearTimeout(autoTimer); }

  /* ── награда и оффер ── */
  function reward() {
    if (state.phase === "reward" || state.phase === "final") return;
    state.phase = "reward"; state.auto = false; clearTimeout(autoTimer); flow.stopIdle();
    var t = tierOf(state.goals); state.percent = t.percent;
    ball.anim = null; ball.o = 0;
    $("badgePc").textContent = "−" + t.percent + "%"; $("badgeText").textContent = T.badge;
    headline(T.headlineReward[Math.min(state.goals, T.headlineReward.length - 1)]);
    lamps(); stageEl.classList.add("is-reward"); K.sound.play("reward");
    later(final, q("reward", SEC.reward));
  }
  function final() {
    if (state.phase !== "reward") return;
    var pc = state.percent, g = state.goals;
    $("boardCap").textContent = T.boardCap; $("scoreYou").textContent = T.you; $("scoreKeeper").textContent = T.keeper;
    $("scoreA").textContent = g; $("scoreB").textContent = state.shots.length - g;
    $("boardPc").textContent = "−" + pc + "%"; $("boardWhat").innerHTML = T.boardWhat; $("boardHow").textContent = T.boardHow; $("scan").textContent = T.scan;
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: ["g" + g], percent: pc }), { dark: "#151b2e" });
    $("shelf").innerHTML = C.products.map(function (p) {
      return '<div class="item"><div class="ph"><img src="' + p.file + '" alt=""><u>' + CART + '</u></div><div class="pr">' + money(p.price * (1 - pc / 100)) + " ₽</div><div class=\"old\"><s>" + money(p.price) + " ₽</s>−" + pc + '%</div><div class="nm">' + p.name + "</div></div>";
    }).join("");
    $("where").innerHTML = T.where;
    ball.x = 1620; ball.y = 3420; ball.s = 300; ball.r = 20; ball.o = 1; glv.anim = null;
    headline(T.headlineFinal[Math.min(g, T.headlineFinal.length - 1)]); stageEl.classList.add("is-final"); K.sound.play("final");
    render(performance.now());
    state.phase = "final";
  }

  /* ── касания: жест удара ── */
  function fire(g, x, y, now) {
    var dx = x - g.x0, dy = y - g.y0, len = Math.sqrt(dx * dx + dy * dy), S = C.swipe;
    gest = null;
    if (len < S.tap) return shoot(0, 0.22, {});                        // короткое касание — слабый удар по центру
    var speed = len / Math.max(16, now - g.t0);                        // px холста в миллисекунду
    var u = dx / Math.max(120, Math.abs(dy)) * S.angleK * (dy > 0 ? 0.6 : 1);
    var v = (S.heightBase + speed / S.speedK) * Math.max(0.3, Math.min(1, len / 400));
    return shoot(u, v, {});
  }
  var lastDown = { t: 0, el: null, kind: "" };
  function down(id, x, y, target) {
    var now = performance.now(), kind = String(id).charAt(0);          // первое касание на боксе приходит дважды (pointer, потом touch)
    var dup = kind === "t" && lastDown.kind === "p" && now - lastDown.t < 600;
    lastDown.t = now; lastDown.el = target; lastDown.kind = dup ? "t" : kind;
    K.sound.unlock();
    if (dup) { clearTimeout(tapTimer); tapTimer = 0; }                 // pointer-половина пары не должна стать ударом-касанием
    if (state.phase === "reward" || state.phase === "final") return;
    state.touched = true; flow.touch(); stopAuto(); $("hint").classList.remove("is-on");
    if (state.phase !== "aim" || y < ZONE.top || y > ZONE.bottom) return;
    gest = { id: id, x0: x, y0: y, t0: now, x: x, y: y };
  }
  function move(id, x, y) {
    if (!gest || gest.id !== id || state.phase !== "aim") return;
    flow.touch(); gest.x = x; gest.y = y;
    var dx = x - gest.x0, dy = y - gest.y0;
    if (Math.sqrt(dx * dx + dy * dy) >= C.swipe.trigger) fire(gest, x, y, performance.now());   // мяч вылетает из-под пальца
  }
  function up(id) {
    if (!gest || gest.id !== id) return;
    var g = gest, now = performance.now(); gest = null;
    if (state.phase !== "aim") return;
    var dx = g.x - g.x0, dy = g.y - g.y0;
    if (Math.sqrt(dx * dx + dy * dy) < C.swipe.tap) { clearTimeout(tapTimer); tapTimer = setTimeout(function () { tapTimer = 0; fire(g, g.x, g.y, now); }, 30); }   // ждём: вдруг это дубль первого касания
    else fire(g, g.x, g.y, now);
  }

  /* ── сцена: газон и ворота рисуются кодом ── */
  var CART = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h14l-1.5 9a2 2 0 0 1-2 1.7h-7a2 2 0 0 1-2-1.7z"/><path d="M9 9l3-5 3 5"/></svg>';
  function turfSvg() {
    var h = "", yy = [1440, 1560, 1720, 1930, 2210, 2580, 3070, 3840], i;
    function xl(y) { return 150 - (y - 1440) * 0.42; } function xr(y) { return 2010 + (y - 1440) * 0.42; }
    for (i = 0; i < yy.length - 1; i++) h += '<path d="M' + xl(yy[i]) + " " + yy[i] + "L" + xr(yy[i]) + " " + yy[i] + "L" + xr(yy[i + 1]) + " " + yy[i + 1] + "L" + xl(yy[i + 1]) + " " + yy[i + 1] + 'Z" fill="' + (i % 2 ? "#dcf0d2" : "#e6f5de") + '"/>';
    h += '<path d="M' + xl(1440) + " 1440H" + xr(1440) + '" stroke="#fff" stroke-width="16"/><path d="M520 1440L330 2060H1830L1640 1440" stroke="#fff" stroke-width="18" fill="none" stroke-linejoin="round"/>';
    return '<svg width="2160" height="3840" viewBox="0 0 2160 3840">' + h + "</svg>";
  }
  function goalSvg() {
    var W = 1680, H = 640, h = "", i;
    h += '<path d="M40 30H' + (W - 40) + "L" + (W - 150) + " " + (H - 90) + 'H150Z" fill="#eef3fd"/>';
    for (i = 0; i <= 20; i++) h += '<path d="M' + (40 + (W - 80) * i / 20) + " 30L" + (150 + (W - 300) * i / 20) + " " + (H - 90) + '" stroke="#151b2e" stroke-width="3" opacity=".22"/>';
    for (i = 0; i <= 7; i++) h += '<path d="M' + (40 + 110 * i / 7) + " " + (30 + (H - 120) * i / 7) + "H" + (W - 40 - 110 * i / 7) + '" stroke="#151b2e" stroke-width="3" opacity=".22"/>';
    h += '<path d="M24 ' + H + "V24H" + (W - 24) + "V" + H + '" stroke="#1757e5" stroke-width="48" fill="none" stroke-linejoin="round" stroke-linecap="round"/><path d="M24 ' + H + "V24H" + (W - 24) + "V" + H + '" stroke="#5c8cf5" stroke-width="12" fill="none" stroke-linejoin="round" stroke-linecap="round" transform="translate(-10 -10)"/>';
    return '<svg width="' + W + '" height="' + (H + 20) + '" viewBox="0 0 ' + W + " " + (H + 20) + '">' + h + "</svg>";
  }
  function raySvg() {
    for (var r = "", i = 0; i < 12; i++) { var a = i * Math.PI / 6; r += '<path d="M1080 2360L' + (1080 + Math.cos(a) * 2600) + " " + (2360 + Math.sin(a) * 2600) + "L" + (1080 + Math.cos(a + 0.16) * 2600) + " " + (2360 + Math.sin(a + 0.16) * 2600) + 'Z" fill="#1757e5" opacity=".07"/>'; }
    return '<svg width="2160" height="3840" viewBox="0 0 2160 3840">' + r + "</svg>";
  }

  /* ── запуск ── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    $("headline").innerHTML = T.headline;
    $("turf").innerHTML = turfSvg(); $("goal").innerHTML = goalSvg(); $("ray").innerHTML = raySvg();
    for (var h = "", i = 0; i < C.shots; i++) h += "<b></b>";
    $("lamps").innerHTML = h;
    $("rulesTitle").innerHTML = T.rulesTitle; $("rulesText").textContent = T.rulesText;
    $("steps").innerHTML = C.tiers.map(function (t, i) { return '<div class="' + (i === C.tiers.length - 1 ? "top" : "") + '"><b>−' + t.percent + "%</b>" + T.steps[i] + "</div>"; }).join("");
    lamps(); render(performance.now());

    K.pointers.bind(stageEl, { down: down, move: move, up: up });
    requestAnimationFrame(frame);

    // ?idle=N, ?auto=N — секунды до автопоказа и до срока, после которого удары пробиваются сами; ?reward=N — длительность награды
    var idle = q("idle", SEC.idle), auto = q("auto", SEC.force);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: startAuto });
    flow.at(Math.min(SEC.hint, idle - 0.5), function () { if (!state.touched && !state.auto && state.phase === "aim") $("hint").classList.add("is-on"); });
    flow.at(auto, force);
  }

  window.Penalty = { debug: { state: state, ball: ball, gloves: glv, judge: judge, target: target, shoot: shoot } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();

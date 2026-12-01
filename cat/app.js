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
/* Настройки демо «Лазерная указка» в стиле вымышленной сети «пять хвостов». Всё, что меняется под бренд, лежит здесь.
   Демо некоммерческое, для показа рекламодателям; подарок и цена условные. */
window.CAT_CONFIG = {
  demo: "cat",
  text: {
    brand: "пять <i>хвостов</i>",
    headline: "поиграй<br>с <em>котом</em>",
    headlineReward: "миска<br><em>полная!</em>",
    headlineFinal: "корм твой.<br><em>кот доволен</em>",
    giftTag: "подарок", giftTitle: "пауч корма<br>за игру", giftText: "кот бегает — в миску сыплется корм. полная миска — подарок твой",
    meter: "миска", pop: "поймал!",
    where: "<b>пять хвостов — 1 этаж</b> · рядом с главным входом",
    price: "0 ₽", oldPrice: "96 ₽", product: "влажный корм для кошек, пауч 85 г — за игру с котом", take: "забери на кассе",
    scanTag: "за игру", scanTitle: "наведи<br>камеру", scanText: "покажи QR на кассе зоомагазина сегодня",
  },
  // рука; бездействие до автопоказа; к этой секунде миска полная в любом случае; сколько кот ест до оффера; предел награды
  seconds: { hint: 3, idle: 5, fillMax: 15, eat: 1.6, rewardMax: 5.5 },
  /* миска: сколько кусочков корма; что её наполняет — путь кота (px на полную миску), поимка, время */
  bowl: { x: 1600, y: 3120, pieces: 70, runPx: 26000, perCatch: 0.1, perSecond: 0.015 },
  cat: { x: 700, y: 1380, a: -0.5, sleepAt: [520, 2860] },
  /* автопоказ: точка сама бегает по коврику — то носится, то замирает */
  auto: { cx: 1080, cy: 1400, rx: 720, ry: 520, period: 6, move: 4.2 },
  product: "img/pouch.webp",
  qr: { baseUrl: "https://example.com/" },
};

;
/* sounds.js */
/* Звуки «Лазерной указки» — свой набор: кот. Мягкий топот лап (чем быстрее бежит, тем выше и чаще), «мяу» перед
   прыжком, звоночек поимки, стук корма о миску, мурчание в награду и в оффере. Всё синтезируется в браузере. */
(function () {
  "use strict";
  var S = window.OmKit.sound, lastKib = 0;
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
  function hiss(ctx, out, type, f0, f1, at, dur, vol, q) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx, dur + 0.05); fl.type = type; fl.Q.value = q || 0.8;
    fl.frequency.setValueAtTime(f0, at); if (f1) fl.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vol, at + Math.min(0.03, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(fl); fl.connect(g); g.connect(out); s.start(at); s.stop(at + dur + 0.05);
  }
  function purr(ctx, out, at, dur, vol) {                              // мурчание: низкий тон, дрожащий 24 раза в секунду
    var o = ctx.createOscillator(), l = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = "sawtooth"; o.frequency.value = 52; l.type = "sine"; l.frequency.value = 24; lg.gain.value = vol * 0.5; f.type = "lowpass"; f.frequency.value = 320;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol * 0.5, at + 0.3); g.gain.setValueAtTime(vol * 0.5, at + dur - 0.5); g.gain.linearRampToValueAtTime(0.0001, at + dur);
    l.connect(lg); lg.connect(g.gain); o.connect(f); f.connect(g); g.connect(out); o.start(at); l.start(at); o.stop(at + dur + 0.05); l.stop(at + dur + 0.05);
  }
  S.define("step", function (t, v, ctx, out) { tone(ctx, out, "sine", 110 + Math.min(1, (v || 0) / 3000) * 60, 60, t, 0.07, 0.16); });
  S.define("meow", function (t, a, ctx, out) {                       // «мяу»: пила через полосовой фильтр, тон вверх и вниз
    var o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = "sawtooth"; o.frequency.setValueAtTime(520, t); o.frequency.linearRampToValueAtTime(760, t + 0.12); o.frequency.linearRampToValueAtTime(480, t + 0.34);
    f.type = "bandpass"; f.Q.value = 4; f.frequency.setValueAtTime(900, t); f.frequency.linearRampToValueAtTime(1700, t + 0.14); f.frequency.linearRampToValueAtTime(800, t + 0.34);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.14, t + 0.04); g.gain.setValueAtTime(0.14, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
    o.connect(f); f.connect(g); g.connect(out); o.start(t); o.stop(t + 0.4);
  });
  S.define("catch", function (t, a, ctx, out) { tone(ctx, out, "sine", 1568, 0, t, 0.3, 0.12); tone(ctx, out, "sine", 2093, 0, t + 0.07, 0.4, 0.1); });
  S.define("kib", function (t, a, ctx, out) {                        // корм стукнул о миску; не чаще 12 раз в секунду
    if (t - lastKib < 0.08) return; lastKib = t;
    hiss(ctx, out, "bandpass", 2200 + Math.random() * 1400, 0, t, 0.035, 0.12, 3); tone(ctx, out, "triangle", 700 + Math.random() * 300, 0, t, 0.04, 0.05);
  });
  S.define("reward", function (t, a, ctx, out) { [784, 988, 1175, 1568].forEach(function (f, i) { tone(ctx, out, "sine", f, 0, t + i * 0.08, 0.5, 0.1); }); purr(ctx, out, t + 0.4, 3.2, 0.35); });
  S.define("final", function (t, a, ctx, out) { tone(ctx, out, "sine", 1047, 0, t + 0.1, 0.6, 0.08); tone(ctx, out, "sine", 1319, 0, t + 0.22, 0.7, 0.08); purr(ctx, out, t + 0.5, 4, 0.28); });
})();

;
/* rig.js */
/* CatRig — кот, собранный и анимированный кодом (вид сверху). Картинок и роликов нет: позвоночник — цепочка точек,
   которая тянется за головой; лапы сами переставляются, когда отстают от тела; хвост — цепочка с запаздыванием;
   голова поворачивается к цели раньше тела. Поведение — состояния, а не записанные движения:
   sit (сидит и осматривается) → chase (погоня: галоп, рысь) → stalk (крадётся) → wiggle (замер, виляет задом) →
   pounce (прыжок) → hold (прижал лапами) → снова погоня;  goto → eat (идёт к миске и ест);  sleep (свернулся и спит).

   rig = CatRig.create({x, y, a, bounds});
   rig.step(dt, now, dot)      dot = {on, x, y, vx, vy} или null;  время — в секундах и миллисекундах страницы
   rig.draw(ctx, now)          рисует тень и кота в координатах холста 2160 × 3840
   rig.send(x, y, then)        идти в точку; then: "eat" | "sleep" | "sit"
   rig.cat                     состояние: mode, x, y, v, catches, run (пройденный путь, px), onCatch(fn) */
(function (root) {
  "use strict";
  var SEG = [92, 100, 104, 100, 90, 76];                   // длины звеньев позвоночника: шея → круп
  var RAD = [88, 124, 138, 142, 136, 120, 86];             // полуширина тела в узлах
  var TAILN = 10, TAILSEG = 56, TAU = 6.2832;
  function angDiff(a, b) { var d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function create(o) {
    o = o || {};
    var B = o.bounds || { x0: 170, y0: 520, x1: 1990, y1: 3420 };
    var c = { x: o.x || 1080, y: o.y || 1500, a: o.a == null ? -Math.PI / 2 : o.a, v: 0, head: 0, spine: [], tail: [], feet: [],
      mode: "sit", t: 0, stretch: 0.72, z: 0, stride: 0, blink: 0, wig: 0, catches: 0, caught: 0, run: 0, goal: null, then: "sit", listeners: [] };
    c.head = c.a;
    var i, bx = -Math.cos(c.a), by = -Math.sin(c.a), x = c.x, y = c.y;
    c.spine.push({ x: x, y: y });
    for (i = 0; i < SEG.length; i++) { x += bx * SEG[i] * 0.72; y += by * SEG[i] * 0.72; c.spine.push({ x: x, y: y }); }
    for (i = 0; i < TAILN; i++) { x += bx * TAILSEG; y += by * TAILSEG; c.tail.push({ x: x, y: y }); }
    [[1, -1], [1, 1], [5, -1], [5, 1]].forEach(function (f, n) { var a = c.spine[f[0]]; c.feet.push({ node: f[0], side: f[1], x: a.x - by * f[1] * 70, y: a.y + bx * f[1] * 70, sx: 0, sy: 0, k: 1, dur: 0.15, over: 0, front: n < 2 }); });

    /* ── поведение ── */
    function think(dt, now, dot) {
      var on = !!(dot && dot.on), tx = on ? dot.x : c.goal ? c.goal.x : c.x, ty = on ? dot.y : c.goal ? c.goal.y : c.y;
      var nx = c.x + Math.cos(c.a) * 200, ny = c.y + Math.sin(c.a) * 200;      // нос
      var dx = tx - nx, dy = ty - ny, d = Math.sqrt(dx * dx + dy * dy), want = Math.atan2(dy, dx);
      var ds = on ? Math.sqrt(dot.vx * dot.vx + dot.vy * dot.vy) : 0, m = c.mode;
      c.t += dt;
      if (m === "goto" || m === "eat" || m === "sleep") { if (on && m === "goto" && !c.locked) { m = c.mode = "chase"; c.t = 0; } }
      else if (!on) { if (m !== "sit") { c.idle = (c.idle || 0) + dt; if (c.idle > 0.5) { m = c.mode = "sit"; c.t = 0; } } }
      else { c.idle = 0; if (m === "sit") { m = c.mode = "chase"; c.t = 0; } }

      var vmax = 0, turn = 7, stretch = 1;
      if (m === "sit") stretch = 0.72;
      else if (m === "sleep") stretch = 0.6;
      else if (m === "eat") { stretch = 0.86; }
      else if (m === "goto") {
        vmax = d > 500 ? 1100 : 520; turn = 5;
        if (d < 150) { c.mode = c.then; c.t = 0; c.goal = c.then === "eat" ? c.goal : null; }
      } else if (m === "chase") {
        vmax = d > 900 ? 3000 : d > 420 ? 1500 + (d - 420) * 3 : 520;        // далеко — галоп, ближе — рысь, рядом — крадётся
        if (d < 430 && ds < 500) { c.mode = "stalk"; c.t = 0; }
      } else if (m === "stalk") {                                              // подкрадывается, прижавшись
        vmax = d > 300 ? 360 : 0; stretch = 0.9; turn = 4;
        if (d > 620 || ds > 1500) { c.mode = "chase"; c.t = 0; }
        else if (c.t > 0.35 && d < 420) { c.mode = "wiggle"; c.t = 0; }
      } else if (m === "wiggle") {                                             // замер, виляет задом перед прыжком
        stretch = 0.84; turn = 3; c.wig = Math.sin(c.t * 34) * 20;
        if (d > 700) { c.mode = "chase"; c.t = 0; }
        else if (c.t > 0.42) { c.mode = "pounce"; c.t = 0; c.pd = clamp(d + 40, 200, 620); c.a += clamp(angDiff(want, c.a), -0.5, 0.5); }
      } else if (m === "pounce") {                                             // прыжок: рывок, тело вытянуто, тень отходит
        var T = 0.24, k = clamp(c.t / T, 0, 1);
        c.v = c.pd / T * (1 - k * 0.35); c.z = Math.sin(k * Math.PI); stretch = 1.16;
        if (k >= 1) {                                                          // поимка засчитана в момент приземления, а не пока палец стоит
          c.z = 0; c.mode = "hold"; c.t = 0; c.v = 0;
          if (d < 260) { c.catches++; c.caught = now; c.listeners.forEach(function (fn) { fn(c); }); }
        }
      } else if (m === "hold") {                                               // прижал лапами, смотрит под лапы
        stretch = 0.92;
        if (d > 330 || c.t > 0.9) { c.mode = d > 430 ? "chase" : "stalk"; c.t = 0; }
      }
      m = c.mode;
      if (m !== "wiggle") c.wig *= 0.8;
      // руль: тело поворачивает с ограниченной скоростью — бежит дугой и проскакивает на резком развороте
      if (m === "chase" || m === "stalk" || m === "wiggle" || m === "hold" || m === "goto" || m === "eat") {
        var da = angDiff(want, c.a);
        if (m !== "eat" || d > 120) c.a += clamp(da, -turn * dt, turn * dt);
        if (Math.abs(da) > 1.2) vmax *= 0.45;
      }
      if (m !== "pounce") c.v += (vmax - c.v) * (1 - Math.exp(-dt * (vmax > c.v ? 5 : 9)));
      var px = c.x, py = c.y;
      c.x = clamp(c.x + Math.cos(c.a) * c.v * dt, B.x0, B.x1); c.y = clamp(c.y + Math.sin(c.a) * c.v * dt, B.y0, B.y1);
      c.run += Math.sqrt((c.x - px) * (c.x - px) + (c.y - py) * (c.y - py));
      c.stretch += (stretch - c.stretch) * (1 - Math.exp(-dt * (m === "sleep" ? 3 : 12)));
      c.stride += c.v * dt / 320;
      // голова: смотрит на цель раньше тела; сидя — осматривается; ест — кивает; спит — уткнулась
      var look = m === "sleep" ? 1.0 : m === "eat" ? Math.sin(now / 95) * 0.07
        : (on || c.goal) ? clamp(angDiff(want, c.a), -1.05, 1.05) : Math.sin(now / 900) * 0.5 + Math.sin(now / 370) * 0.12;
      c.head += angDiff(c.a + look, c.head) * (1 - Math.exp(-dt * 16));
      c.nod = m === "eat" ? Math.sin(now / 95) * 9 : 0;
      if (c.blink > 0) c.blink -= dt; else if (Math.random() < dt / 3.5) c.blink = 0.12;
    }

    /* ── тело: позвоночник, хвост, лапы ── */
    function body(dt, now) {
      var s = c.spine, i, gallop = clamp((c.v - 1300) / 1200, 0, 1), pump = 1 + Math.sin(c.stride * TAU) * 0.09 * gallop;
      var px = -Math.sin(c.a), py = Math.cos(c.a), curl = c.mode === "sleep" ? Math.min(1, c.t / 1.6) * 0.47 : 0;
      s[0].x = c.x; s[0].y = c.y;
      for (i = 1; i < s.length; i++) {
        var dx = s[i].x - s[i - 1].x, dy = s[i].y - s[i - 1].y, len = Math.sqrt(dx * dx + dy * dy) || 1, L = SEG[i - 1] * c.stretch * pump;
        var ca = Math.atan2(dy, dx), pa = i > 1 ? Math.atan2(s[i - 1].y - s[i - 2].y, s[i - 1].x - s[i - 2].x) : c.a + Math.PI, lim = i > 1 ? 0.5 : 0.7;
        if (curl) ca += angDiff(pa + curl, ca) * 0.08;                          // засыпая, сворачивается калачиком
        var bend = angDiff(ca, pa); if (Math.abs(bend) > lim) ca = pa + clamp(bend, -lim, lim);   // позвоночник не складывается
        s[i].x = s[i - 1].x + Math.cos(ca) * L; s[i].y = s[i - 1].y + Math.sin(ca) * L;
        if (i >= 4 && Math.abs(c.wig) > 0.5) { s[i].x += px * c.wig * 0.12 * (i - 3); s[i].y += py * c.wig * 0.12 * (i - 3); }   // виляние задом
      }
      // хвост: тянется за крупом и покачивается; сидя и во сне — заворачивается вокруг тела, перед прыжком дёргается
      var prev = s[s.length - 1], prev2 = s[s.length - 2], base = Math.atan2(prev.y - prev2.y, prev.x - prev2.x);
      var tcurl = c.mode === "sit" ? 0.2 : c.mode === "sleep" ? 0.36 : 0, sway = c.mode === "wiggle" || c.mode === "stalk" ? 0.5 : c.mode === "sleep" ? 0.03 : 0.22, sp = c.mode === "wiggle" ? 90 : c.mode === "eat" ? 700 : 420;
      for (i = 0; i < c.tail.length; i++) {
        var n = c.tail[i], q = i ? c.tail[i - 1] : prev, ang = Math.atan2(n.y - q.y, n.x - q.x);
        var goal = base + tcurl * (i + 1) + Math.sin(now / sp - i * 0.55) * sway * (i / c.tail.length);
        ang += angDiff(goal, ang) * (tcurl ? 0.12 : 0.07);
        n.x = q.x + Math.cos(ang) * TAILSEG; n.y = q.y + Math.sin(ang) * TAILSEG; base = ang;
      }
      // лапы: стоят, пока тело не уйдёт вперёд, затем переступают; в галопе — парами: передние, потом задние
      var busy = c.feet.filter(function (f) { return f.k < 1; }).length, rest = c.mode === "sit" || c.mode === "sleep";
      c.feet.forEach(function (f, n) {
        var a = s[f.node], t0 = s[f.node - 1], dirA = f.node === 1 ? c.a : Math.atan2(t0.y - a.y, t0.x - a.x);
        var fx = Math.cos(dirA), fy = Math.sin(dirA), nx = -fy, ny = fx, tuck = rest ? 0.5 : 1;
        var reach = c.mode === "pounce" ? (f.front ? 190 : -150) : c.mode === "hold" && f.front ? 150 : (f.front ? 40 : 10) + c.v * 0.075;
        var hx = a.x + nx * f.side * 132 * tuck + fx * reach, hy = a.y + ny * f.side * 132 * tuck + fy * reach;
        if (c.mode === "pounce" || (c.mode === "hold" && f.front) || c.mode === "sleep") { f.x += (hx - f.x) * 0.5; f.y += (hy - f.y) * 0.5; f.k = 1; return; }
        if (f.k < 1) {
          f.k = Math.min(1, f.k + dt / f.dur); var e = f.k * f.k * (3 - 2 * f.k);
          f.x = f.sx + (hx + fx * f.over - f.sx) * e; f.y = f.sy + (hy + fy * f.over - f.sy) * e; return;
        }
        var off = Math.sqrt((hx - f.x) * (hx - f.x) + (hy - f.y) * (hy - f.y)), limit = 95 + c.v * 0.035, mate = c.feet[gallop > 0.5 ? (f.front ? 1 - n : 5 - n) : 3 - n];
        var free = gallop > 0.5 ? busy < 2 || mate.k < 1 : (busy < 2 && mate.k >= 1) || off > limit * 2.2;
        if (off > limit && free) { f.k = 0; f.sx = f.x; f.sy = f.y; f.dur = clamp(0.2 - c.v * 0.00004, 0.075, 0.2); f.over = c.v * f.dur * 0.9; busy++; }
      });
    }

    /* ── рисунок: силуэт из кругов вдоль сглаженного позвоночника ── */
    function blob(g, pts, rad, ox, oy, sc) {
      for (var i = 0; i < pts.length - 1; i++) for (var k = 0; k < 6; k++) {
        var t = k / 6, x = pts[i].x + (pts[i + 1].x - pts[i].x) * t + ox, y = pts[i].y + (pts[i + 1].y - pts[i].y) * t + oy, r = (rad[i] + (rad[i + 1] - rad[i]) * t) * sc;
        g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU);
      }
    }
    function smooth(p) {
      var out = [p[0]];
      for (var i = 1; i < p.length - 1; i++) out.push({ x: p[i].x * 0.6 + (p[i - 1].x + p[i + 1].x) * 0.2, y: p[i].y * 0.6 + (p[i - 1].y + p[i + 1].y) * 0.2 });
      out.push(p[p.length - 1]); return out;
    }
    function shape(g, ox, oy, color, sc, shadow) {
      var s = smooth(c.spine), hx = Math.cos(c.head), hy = Math.sin(c.head), px = -hy, py = hx;
      var HX = s[0].x + hx * (104 + (c.nod || 0)) + ox, HY = s[0].y + hy * (104 + (c.nod || 0)) + oy;
      g.fillStyle = color; g.strokeStyle = color; g.lineCap = "round";
      c.feet.forEach(function (f) {
        var a = s[f.node], lift = f.k < 1 ? Math.sin(f.k * Math.PI) : 0;
        g.lineWidth = (f.front ? 62 : 72) * sc; g.beginPath(); g.moveTo(a.x + ox, a.y + oy); g.lineTo(f.x + ox, f.y + oy); g.stroke();
        g.beginPath(); g.ellipse(f.x + ox, f.y + oy, (54 + lift * 8) * sc, (42 + lift * 6) * sc, Math.atan2(f.y - a.y, f.x - a.x), 0, TAU); g.fill();
      });
      var tp = [s[s.length - 1]].concat(c.tail), tr = tp.map(function (p, n) { return 46 - 24 * n / tp.length; });
      g.beginPath(); blob(g, tp, tr, ox, oy, sc); g.fill();
      g.beginPath(); blob(g, s, RAD, ox, oy, sc); g.fill();
      g.beginPath(); g.ellipse(HX, HY, 128 * sc, 136 * sc, c.head, 0, TAU); g.fill();
      g.beginPath(); g.arc(HX + hx * 98 * sc, HY + hy * 98 * sc, 50 * sc, 0, TAU); g.fill();
      [-1, 1].forEach(function (sd) {                                          // уши: крупные треугольники в стороны и чуть назад
        g.beginPath(); g.moveTo(HX + (px * sd * 92 + hx * 44) * sc, HY + (py * sd * 92 + hy * 44) * sc);
        g.lineTo(HX + (px * sd * 196 - hx * 36) * sc, HY + (py * sd * 196 - hy * 36) * sc); g.lineTo(HX + (px * sd * 70 - hx * 104) * sc, HY + (py * sd * 70 - hy * 104) * sc); g.closePath(); g.fill();
      });
      if (shadow) return;
      g.lineWidth = 5; g.strokeStyle = "#000";                                 // усы
      [-1, 1].forEach(function (sd) { [-0.35, 0, 0.35].forEach(function (w) { var bx = HX + hx * 112 + px * sd * 36, by = HY + hy * 112 + py * sd * 36, an = c.head + sd * (1.2 + w); g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + Math.cos(an) * 96, by + Math.sin(an) * 96); g.stroke(); }); });
      var open = c.mode === "sleep" ? 0.1 : c.blink > 0 ? 0.12 : c.mode === "wiggle" || c.mode === "stalk" ? 1.25 : 1;
      [-1, 1].forEach(function (sd) {                                          // глаза: жёлтые, зрачок-щёлка; во сне — закрыты
        var ex = HX + hx * 66 + px * sd * 56, ey = HY + hy * 66 + py * sd * 56;
        g.fillStyle = "#ffd62e"; g.beginPath(); g.ellipse(ex, ey, 15 * open, 26, c.head + sd * 0.35, 0, TAU); g.fill();
        if (open > 0.3) { g.fillStyle = "#000"; g.beginPath(); g.ellipse(ex + hx * 4, ey + hy * 4, 15 * open, 7, c.head + sd * 0.35, 0, TAU); g.fill(); }
      });
    }
    return {
      cat: c,
      step: function (dt, now, dot) { think(dt, now, dot); body(dt, now); },
      draw: function (g, now) {
        var lift = c.z * 70;
        shape(g, 18 + lift * 0.5, 26 + lift, "rgba(0,0,0,.10)", 1, true);     // тень: в прыжке отходит от тела
        shape(g, 0, -lift * 0.25, "#000", 1 + c.z * 0.07, false);
      },
      send: function (x, y, then, locked) { c.goal = { x: x, y: y }; c.then = then || "sit"; c.mode = "goto"; c.t = 0; c.locked = !!locked; },
      sleep: function () { c.mode = "sleep"; c.t = 0; c.goal = null; c.v = 0; },
      onCatch: function (fn) { c.listeners.push(fn); },
    };
  }
  root.CatRig = { create: create };
})(typeof window !== "undefined" ? window : globalThis);

;
/* cat.js */
/* «Лазерная указка» — сцена: палец на стекле светит красной точкой, за ней гоняется кот (модуль rig.js: собран и
   анимирован кодом, вид сверху). От беготни и поимок в миску летит корм; полная миска — кот идёт есть, потом оффер,
   а кот сворачивается и спит. Счёта и проигрыша нет: к сроку миска полная у всех.
   Зависит от OmKit.stage, flow, offer, qr, sound, pointers, CatRig и window.CAT_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.CAT_CONFIG, T = C.text, SEC = C.seconds, BW = C.bowl;
  var $ = function (id) { return document.getElementById(id); };
  var W = 2160, H = 3840, RES = 0.6667, TAU = 6.2832;                 // холст кота в 2/3 разрешения: силуэту хватает, кадры дешевле

  var state = {
    phase: "play",              // play → reward → final
    touched: false, auto: false,
    fill: 0,                    // сколько корма заработано, 0…1
    sent: 0, landed: 0,         // кусочков вылетело и упало в миску
    rewardAt: 0, lastRun: 0, lastStep: 0, lastPrint: 0, printSide: 1,
  };
  var flow, stageEl, q, cv, g, rig, cat, finger = null, last = 0, kib = [], mode0 = "sit";
  var dot = { on: false, x: 0, y: 0, vx: 0, vy: 0, tm: 0, trail: [] };

  function headline(html) { var h = $("headline"); h.innerHTML = html; h.classList.remove("is-new"); void h.offsetWidth; h.classList.add("is-new"); }

  /* ── точка ── */
  function setDot(x, y, now) {
    var dtm = Math.max(8, now - (dot.tm || now - 16)); dot.vx = (x - dot.x) / dtm * 1000; dot.vy = (y - dot.y) / dtm * 1000;
    if (!dot.on) { dot.vx = dot.vy = 0; dot.trail = []; }
    dot.x = x; dot.y = y; dot.on = true; dot.tm = now; dot.trail.push({ x: x, y: y, t: now });
  }
  function autoDot(now) {                                             // автопоказ: точка то носится по коврику, то замирает
    var A = C.auto, t = now / 1000;
    if (t % A.period < A.move) setDot(A.cx + Math.sin(t * 1.9) * A.rx, A.cy + Math.sin(t * 2.7 + 1) * A.ry, now); else setDot(dot.x, dot.y, now);
  }

  /* ── миска и корм ── */
  function bowlSvg() {
    for (var h = "", i = 0; i < BW.pieces; i++) { var a = i * 2.39996, r = Math.sqrt((i + 0.5) / BW.pieces) * 214, x = 320 + Math.cos(a) * r, y = 320 + Math.sin(a) * r; h += '<rect x="' + (x - 26).toFixed(1) + '" y="' + (y - 18).toFixed(1) + '" width="52" height="36" rx="15" opacity="0" fill="' + (i % 3 ? "#a8642f" : "#c98447") + '" transform="rotate(' + (i * 47 % 180) + " " + x.toFixed(1) + " " + y.toFixed(1) + ')"/>'; }
    return '<svg viewBox="0 0 680 680"><circle cx="330" cy="344" r="318" fill="#000" opacity=".08"/><circle cx="320" cy="320" r="318" fill="#ff6a00"/><circle cx="320" cy="320" r="246" fill="#d95800"/>' + h + "</svg>";
  }
  function meter() {
    var k = Math.min(1, state.landed / BW.pieces); $("meterNum").textContent = Math.round(k * 100) + "%"; $("meterBar").style.width = (k * 100) + "%";
  }
  function throwKib(now, fromX, fromY) {                              // кусочек летит дугой от кота в миску
    if (state.sent >= BW.pieces) return;
    var i = state.sent++, a = i * 2.39996, r = Math.sqrt((i + 0.5) / BW.pieces) * 214;
    kib.push({ i: i, t0: now, ms: 520 + Math.random() * 260, x0: fromX + (Math.random() - 0.5) * 160, y0: fromY + (Math.random() - 0.5) * 160, x1: BW.x + Math.cos(a) * r, y1: BW.y + Math.sin(a) * r, rot: Math.random() * TAU, light: i % 3 === 0 });
  }
  function feed(now, dt) {
    if (state.phase !== "play") return;
    var started = state.touched || state.auto;
    state.fill += (cat.run - state.lastRun) / BW.runPx + (started ? BW.perSecond * dt : 0); state.lastRun = cat.run;
    var left = SEC.fillMax - flow.elapsed();                          // к сроку миска полная в любом случае: досыпаем сами
    if (left < 1.2) state.fill = Math.max(state.fill, 1 - Math.max(0, left - 0.4) / 0.8 * (1 - state.fill));
    state.fill = Math.min(1, state.fill);
    var want = Math.floor(state.fill * BW.pieces + 0.0001), n = 0;
    while (state.sent < want && n++ < 3) throwKib(now, cat.x, cat.y);
  }

  /* ── кадр ── */
  function draw(now) {
    g.setTransform(RES, 0, 0, RES, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = "round";
    for (var i = 1; i < dot.trail.length; i++) { var a = dot.trail[i - 1], b = dot.trail[i], k = i / dot.trail.length; g.strokeStyle = "rgba(255,42,26," + (k * 0.35).toFixed(3) + ")"; g.lineWidth = 6 + k * 26; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
    rig.draw(g, now);
    if (dot.on) {
      var gr = g.createRadialGradient(dot.x, dot.y, 0, dot.x, dot.y, 90);
      gr.addColorStop(0, "#fff"); gr.addColorStop(0.2, "#ffb3a8"); gr.addColorStop(0.42, "#ff2a1a"); gr.addColorStop(0.6, "rgba(255,42,26,.35)"); gr.addColorStop(1, "rgba(255,42,26,0)");
      g.fillStyle = gr; g.beginPath(); g.arc(dot.x, dot.y, 90, 0, TAU); g.fill();
    }
    for (i = kib.length - 1; i >= 0; i--) {                             // летящий корм
      var p = kib[i], t = (now - p.t0) / p.ms;
      if (t >= 1) { kib.splice(i, 1); state.landed++; var r = $("bowl").querySelectorAll("rect")[p.i]; if (r) r.setAttribute("opacity", 1); meter(); K.sound.play("kib"); continue; }
      var x = p.x0 + (p.x1 - p.x0) * t, y = p.y0 + (p.y1 - p.y0) * t - Math.sin(t * Math.PI) * 300;
      g.save(); g.translate(x, y); g.rotate(p.rot + t * 5); g.fillStyle = p.light ? "#c98447" : "#a8642f"; g.beginPath();
      if (g.roundRect) g.roundRect(-26, -18, 52, 36, 15); else g.rect(-26, -18, 52, 36); g.fill(); g.restore();
    }
    if (cat.caught && now - cat.caught < 700) {                          // плашка «поймал!»
      var u = (now - cat.caught) / 700; g.save(); g.translate(cat.x, cat.y - 330 - u * 60); g.rotate(-0.1); g.globalAlpha = 1 - u * u;
      g.fillStyle = "#ff6a00"; g.fillRect(-190, -62, 380, 124); g.fillStyle = "#fff"; g.font = '700 70px "Golos Text", sans-serif'; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(T.pop, 0, 4); g.restore();
    }
  }
  function frame(now) {
    var dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    if (state.phase === "play") {
      if (state.auto && finger == null) autoDot(now);
      else if (finger != null && now - dot.tm > 60) { dot.vx *= 0.7; dot.vy *= 0.7; }
    }
    while (dot.trail.length && now - dot.trail[0].t > 420) dot.trail.shift();
    rig.step(dt, now, state.phase === "play" ? dot : null);
    if (cat.mode !== mode0) { if (cat.mode === "pounce") K.sound.play("meow"); mode0 = cat.mode; }
    if (cat.run - state.lastStep > 300 && cat.v > 200) { state.lastStep = cat.run; K.sound.play("step", cat.v); }   // топот: чем быстрее, тем чаще
    feed(now, dt);
    if (state.phase === "play" && state.landed >= BW.pieces) reward(now);
    if (state.phase === "reward") {
      if (cat.run - state.lastPrint > 250 && cat.mode === "goto") { state.lastPrint = cat.run; print(); }
      if ((cat.mode === "eat" && cat.t > SEC.eat) || now - state.rewardAt > SEC.rewardMax * 1000) final();
    }
    draw(now);
    if (!(state.phase === "final" && cat.mode === "sleep" && cat.t > 6 && !kib.length)) requestAnimationFrame(frame);   // кот уснул — кадры больше не нужны
    else state.asleep = true;
  }
  var PAW = '<svg viewBox="0 0 40 40" fill="#000"><ellipse cx="20" cy="27" rx="10" ry="8"/><ellipse cx="8" cy="16" rx="4" ry="5.5"/><ellipse cx="16" cy="9" rx="4" ry="5.5"/><ellipse cx="25" cy="9" rx="4" ry="5.5"/><ellipse cx="33" cy="16" rx="4" ry="5.5"/></svg>';
  function print() {                                                  // след лапы за котом, по очереди слева и справа
    var s = cat.spine[5], d = document.createElement("div"), side = (state.printSide = -state.printSide);
    d.className = "paw"; d.innerHTML = PAW;
    d.style.left = (s.x - Math.sin(cat.a) * side * 90) + "px"; d.style.top = (s.y + Math.cos(cat.a) * side * 90) + "px"; d.style.transform = "rotate(" + (cat.a * 57.3 + 90) + "deg)";
    $("prints").appendChild(d);
  }

  /* ── награда и оффер ── */
  function reward(now) {
    if (state.phase !== "play") return;
    state.phase = "reward"; state.rewardAt = now; state.auto = false; finger = null; dot.on = false; flow.stopIdle();
    $("hint").classList.remove("is-on"); state.lastPrint = cat.run;
    rig.send(BW.x - 60, BW.y - 120, "eat", true);                      // кот бросает точку и идёт к миске
    headline(T.headlineReward); K.sound.play("reward");
  }
  function final() {
    if (state.phase !== "reward") return;
    state.phase = "final";
    $("price").innerHTML = T.price + "<s>" + T.oldPrice + "</s>"; $("product").textContent = T.product; $("take").textContent = T.take;
    $("scanTag").textContent = T.scanTag; $("scanTitle").innerHTML = T.scanTitle; $("scanText").textContent = T.scanText;
    K.qr.render($("finalQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: ["pouch", "c" + cat.catches] }), { dark: "#000" });
    [].forEach.call($("bowl").querySelectorAll("rect"), function (r, i) { setTimeout(function () { r.setAttribute("opacity", 0); }, 300 + i * 18); });   // миска пустеет: кот всё съел
    rig.send(C.cat.sleepAt[0], C.cat.sleepAt[1], "sleep", true);       // сытый кот уходит спать
    setTimeout(function () { var z = $("zzz"); z.style.left = (cat.x + 160) + "px"; z.style.top = (cat.y - 430) + "px"; z.classList.add("is-on"); }, 3600);   // «z z z» над уснувшим котом
    headline(T.headlineFinal); stageEl.classList.add("is-final"); K.sound.play("final");
  }

  /* ── касания: последний коснувшийся палец — указка ── */
  function down(id, x, y) {
    K.sound.unlock();
    if (state.phase !== "play") return;
    state.touched = true; state.auto = false; flow.touch(); $("hint").classList.remove("is-on");
    finger = id; setDot(x, y, performance.now());
  }
  function move(id, x, y) { if (id === finger && state.phase === "play") { flow.touch(); setDot(x, y, performance.now()); } }
  function up(id) { if (id === finger) { finger = null; dot.on = false; } }
  function onIdle() {                                                 // никто не трогает (или поиграл и ушёл): точка бегает сама
    if (state.phase !== "play" || finger != null) return;
    state.auto = true; $("hint").classList.remove("is-on");
  }

  /* ── запуск ── */
  function build() {
    stageEl = $("stage"); K.stage.init(stageEl);
    q = function (name, def) { var m = new RegExp("[?&]" + name + "=([\\d.]+)").exec(location.search); return m ? Number(m[1]) : def; };
    cv = $("cv"); g = cv.getContext("2d"); cv.width = Math.round(W * RES); cv.height = Math.round(H * RES);
    $("brand").innerHTML = T.brand; $("headline").innerHTML = T.headline;
    $("giftTag").textContent = T.giftTag; $("cardTag").textContent = T.giftTag; $("giftTitle").innerHTML = T.giftTitle; $("giftText").textContent = T.giftText;
    $("meterWord").textContent = T.meter; $("where").innerHTML = T.where;
    var b = $("bowl"); b.style.left = (BW.x - 320) + "px"; b.style.top = (BW.y - 320) + "px"; b.innerHTML = bowlSvg(); meter();
    rig = window.CatRig.create({ x: C.cat.x, y: C.cat.y, a: C.cat.a }); cat = rig.cat;
    rig.onCatch(function () { if (state.phase !== "play") return; state.fill = Math.min(1, state.fill + BW.perCatch); K.sound.play("catch"); });

    K.pointers.bind(stageEl, { down: down, move: move, up: up });
    requestAnimationFrame(frame);

    // ?idle=N, ?auto=N — секунды до автопоказа и до срока, к которому миска полная
    var idle = q("idle", SEC.idle); SEC.fillMax = q("auto", SEC.fillMax);
    flow = K.flow.create({ idleMs: idle * 1000, onIdle: onIdle });
    flow.at(Math.min(SEC.hint, idle - 0.5), function () { if (!state.touched && !state.auto && state.phase === "play") $("hint").classList.add("is-on"); });
  }

  window.Cat = { debug: { state: state, dot: dot, get cat() { return cat; }, setDot: function (x, y) { state.touched = true; finger = "dbg"; setDot(x, y, performance.now()); }, release: function () { up("dbg"); },
    fill: function (v) { state.fill = v; return v; } } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();

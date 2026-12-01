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
   sound.unlock() — вызвать по первому касанию;  sound.play(name);  sound.rub(on) — шорох, пока палец ведёт по стеклу. */
(function () {
  "use strict";
  var K = (window.OmKit = window.OmKit || {});
  var ctx = null, master = null, rubGain = null, rubOn = false;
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
    play: function (name) {
      if (!ensure() || ctx.state !== "running" || !sounds[name]) return;
      try { sounds[name](ctx.currentTime + 0.01); } catch (e) {}
    },
    /* шорох по стеклу: включён, пока палец движется */
    isRubbing: function () { return rubOn; },
    rub: function (on) {
      rubOn = !!on;
      if (!ensure() || ctx.state !== "running") return;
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
/* config.js */
/* Настройки демо «Морозное стекло». Всё, что меняется под бренд, лежит здесь. */
window.FROST_CONFIG = {
  demo: "frost",
  brand: { name: "ПОЛЮС", tag: "Зимняя распродажа" },
  text: {
    headline: ["Протри стекло", "и найди подарки"],
    headlineFinal: ["Подарки найдены —", "забери скидку"],
    counter: "Найдено {n} из {total}",
    shelf: "Твои находки",
    finalFound: "Ты нашёл {n} {word} из {total}",
    finalAuto: "Мы нашли для тебя {n} {word}",
    finalNone: "Подарки ждут тебя в магазине",
    words: ["подарок", "подарка", "подарков"],
    finalOffer: "на всё найденное до воскресенья",
    finalQr: "Наведи камеру телефона и забери скидку",
    dock: "Каталог распродажи",
    whereLine: "Магазин «Полюс» —<br><b>2 этаж</b>",
    whereSub: "Скидка действует в магазине и на сайте",
  },
  seconds: { start: 3, play: 15, idle: 5 },   // старт таймера не позже 3-й секунды; игра 15 с; бездействие 5 с
  brush: 150,                                  // радиус следа пальца, px холста
  foundAt: 0.5,                                // доля расчистки, после которой товар найден
  autoFind: 3,                                 // сколько товаров находит автопрохождение
  tiers: [{ min: 0, percent: 5 }, { min: 3, percent: 10 }, { min: 5, percent: 15 }],
  qr: { baseUrl: "https://polus.example/sale" },
  frostTexture: "img/frost.webp",
  products: [
    { id: "headphones", name: "Наушники с шумоподавлением", img: "img/headphones.webp", old: 15990, price: 12990 },
    { id: "speaker", name: "Умная колонка", img: "img/speaker.webp", old: 9990, price: 7490 },
    { id: "phone", name: "Смартфон 256 ГБ", img: "img/phone.webp", old: 64990, price: 54990 },
    { id: "dryer", name: "Фен с ионизацией", img: "img/dryer.webp", old: 8990, price: 6490 },
    { id: "console", name: "Игровая приставка", img: "img/console.webp", old: 49990, price: 42990 },
  ],
  // Раскладки: где спрятан каждый товар (x, y, размер). Всё внутри зоны касания 400–2030 px.
  // Пасхалка: секретный подарок в самом низу слева. enabled: false — в сборку для показа не попадает.
  secret: { enabled: true, id: "secret", name: "Секретный подарок", img: "img/secret.webp", pos: [150, 3170, 520], percent: 90, toast: "Секретный подарок −90%" },
  layouts: [
    { headphones: [140, 900, 500], speaker: [1420, 930, 460], phone: [830, 1180, 500], dryer: [210, 1500, 480], console: [1400, 1470, 540] },
    { phone: [170, 900, 480], console: [1320, 900, 540], dryer: [800, 1200, 480], speaker: [210, 1520, 460], headphones: [1430, 1500, 500] },
    { speaker: [840, 900, 460], dryer: [180, 1040, 480], headphones: [1450, 1090, 500], console: [400, 1480, 540], phone: [1310, 1510, 480] },
  ],
};

;
/* frost-mask.js */
/* Frost.Mask — сетка расчистки инея. Чистая логика, без DOM.
   Координаты — в пикселях холста 2160 × 3840. */
(function (root) {
  "use strict";
  function Mask(cols, rows, cell) {
    this.cols = cols || 108;
    this.rows = rows || 192;
    this.cell = cell || 20;
    this.d = new Uint8Array(this.cols * this.rows);
  }
  Mask.prototype.wipe = function (x, y, r) {
    var c = this.cell;
    var x0 = Math.max(0, Math.floor((x - r) / c)), x1 = Math.min(this.cols - 1, Math.floor((x + r) / c));
    var y0 = Math.max(0, Math.floor((y - r) / c)), y1 = Math.min(this.rows - 1, Math.floor((y + r) / c));
    for (var j = y0; j <= y1; j++) {
      for (var i = x0; i <= x1; i++) {
        var dx = (i + 0.5) * c - x, dy = (j + 0.5) * c - y;
        if (dx * dx + dy * dy <= r * r) this.d[j * this.cols + i] = 1;
      }
    }
  };
  Mask.prototype.wipeLine = function (x0, y0, x1, y1, r) {
    var n = Math.min(4000, Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (r / 2))));
    for (var k = 0; k <= n; k++) this.wipe(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, r);
  };
  Mask.prototype.clearedFraction = function (rect) {
    var c = this.cell, total = 0, cleared = 0;
    var x0 = Math.max(0, Math.floor(rect.x / c)), x1 = Math.min(this.cols - 1, Math.ceil((rect.x + rect.w) / c) - 1);
    var y0 = Math.max(0, Math.floor(rect.y / c)), y1 = Math.min(this.rows - 1, Math.ceil((rect.y + rect.h) / c) - 1);
    for (var j = y0; j <= y1; j++) {
      for (var i = x0; i <= x1; i++) { total++; cleared += this.d[j * this.cols + i]; }
    }
    return total ? cleared / total : 0;
  };
  root.Frost = root.Frost || {};
  root.Frost.Mask = Mask;
  if (typeof module !== "undefined" && module.exports) module.exports = { Mask: Mask };
})(typeof window !== "undefined" ? window : globalThis);

;
/* frost.js */
/* «Морозное стекло» — сцена: иней, поиск товаров, полка, финал.
   Зависит от OmKit.stage, OmKit.flow, OmKit.offer, OmKit.qr, OmKit.sound, Frost.Mask и window.FROST_CONFIG. */
(function () {
  "use strict";
  var K = window.OmKit, C = window.FROST_CONFIG, HALF = 1;   // холст инея в полном разрешении 2160 × 3840 (экран 4K, узор не должен быть пиксельным)
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    phase: "intro",        // intro → play → final
    touched: false,        // человек коснулся экрана хотя бы раз
    found: [],             // id найденных товаров по порядку
    timerStart: 0, timerId: 0,
    pointers: {},          // активные касания: id → {x, y}
    autoBusy: false,
  };
  var mask = new window.Frost.Mask();
  var canvas, ctx, flow, products = [], secret = null;

  /* ── рисуем иней ─────────────────────────────────── */
  var frostTex = new Image();

  function paintFrost() {
    var w = canvas.width, h = canvas.height, g = ctx;
    g.clearRect(0, 0, w, h);

    // размытые цветные пятна товаров: под инеем что-то угадывается
    // рисуем на маленьком холсте и растягиваем: размытие на полном 4K-холсте слишком тяжёлое
    var sm = document.createElement("canvas"), k = 0.125; sm.width = w * k; sm.height = h * k;
    var sg = sm.getContext("2d"); sg.filter = "blur(7px) saturate(1.3)";
    products.forEach(function (p) { if (p.imgEl.complete && p.imgEl.naturalWidth) sg.drawImage(p.imgEl, p.x * k, p.y * k, p.size * k, p.size * k); });
    g.imageSmoothingQuality = "high"; g.drawImage(sm, 0, 0, w, h);

    // иней: фотография морозного узора. Чисто белый на экране прозрачен, поэтому узор голубовато-серый
    if (frostTex.complete && frostTex.naturalWidth) {
      g.globalAlpha = 0.9; g.drawImage(frostTex, 0, 0, w, h); g.globalAlpha = 1;
    } else {
      g.fillStyle = "rgba(190, 208, 224, .9)"; g.fillRect(0, 0, w, h);
    }

    // у рамы иней плотнее
    var vg = g.createRadialGradient(w / 2, h * 0.42, h * 0.3, w / 2, h * 0.5, h * 0.74);
    vg.addColorStop(0, "rgba(96, 128, 158, 0)"); vg.addColorStop(1, "rgba(86, 120, 152, .40)");
    g.fillStyle = vg; g.fillRect(0, 0, w, h);

    // верх чуть светлее и ровнее: на нём стоит заголовок
    var top = g.createLinearGradient(0, 0, 0, h * 0.27);   // белая дымка под логотипом и заголовком: оранжевое читается лучше
    top.addColorStop(0, "rgba(246, 250, 253, .92)"); top.addColorStop(0.62, "rgba(240, 246, 251, .74)"); top.addColorStop(1, "rgba(236, 243, 249, 0)");
    g.fillStyle = top; g.fillRect(0, 0, w, h * 0.27);

    // лёгкая белая дымка снизу — для симметрии с верхом; «−15 %» вытравливается поверх неё и остаётся видимым
    var bot = g.createLinearGradient(0, h, 0, h * 0.9);
    bot.addColorStop(0, "rgba(246, 250, 253, .55)"); bot.addColorStop(1, "rgba(240, 246, 251, 0)");
    g.fillStyle = bot; g.fillRect(0, h * 0.9, w, h * 0.1);

    // «−15 %» выведено пальцем по инею внизу: максимальная скидка как температура за окном
    g.save();
    g.globalCompositeOperation = "destination-out";
    g.font = "900 760px Akrobat, sans-serif"; g.textAlign = "left"; g.textBaseline = "middle";
    g.fillStyle = "rgba(0, 0, 0, .62)";
    g.fillText("−15%", 112, h * 0.905);
    g.restore();

    // подсветка «−15 %»: тот же шрифт и те же координаты на своём холсте (холст 2160 × 880 px сцены, сверху 3035), поэтому совпадает точно
    var b = $("big"), bg = b.getContext("2d");
    bg.clearRect(0, 0, b.width, b.height);
    bg.font = "900 380px Akrobat, sans-serif"; bg.textAlign = "left"; bg.textBaseline = "middle";
    bg.lineJoin = "round"; bg.lineWidth = 7; bg.strokeStyle = "#ff5a1f"; bg.shadowColor = "rgba(255, 90, 31, .9)"; bg.shadowBlur = 26;
    bg.strokeText("−15%", 56, (h * 0.905 - 3035) / 2);
  }

  /* ── расчистка ───────────────────────────────────── */
  function stamp(x, y) {            // координаты холста сцены
    var r = C.brush * HALF, cx = x * HALF, cy = y * HALF;
    var gr = ctx.createRadialGradient(cx, cy, r * 0.45, cx, cy, r);
    gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.3); ctx.fill();
  }
  function wipe(x0, y0, x1, y1) {
    ctx.save(); ctx.globalCompositeOperation = "destination-out";
    var n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (C.brush * 0.3)));
    for (var k = 0; k <= n; k++) stamp(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
    ctx.restore();
    mask.wipeLine(x0, y0, x1, y1, C.brush * 0.86);   // чуть меньше видимого следа: мягкий край не считается
    checkFound();
  }
  function checkFound() {
    if (state.phase !== "play") return;
    products.forEach(function (p) {
      if (p.found) return;
      var inset = p.size * 0.14;
      var f = mask.clearedFraction({ x: p.x + inset, y: p.y + inset, w: p.size - inset * 2, h: p.size - inset * 2 });
      if (f > C.foundAt) markFound(p);
    });
    if (secret && !secret.found) {
      var si = secret.size * 0.14;
      if (mask.clearedFraction({ x: secret.x + si, y: secret.y + si, w: secret.size - si * 2, h: secret.size - si * 2 }) > C.foundAt) {
        secret.found = true; secret.el.classList.add("is-found"); K.sound.play("prize");
        $("toast").textContent = C.secret.toast; $("toast").classList.add("is-on");
      }
    }
  }

  /* ── находка ─────────────────────────────────────── */
  function money(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽"; }

  function markFound(p) {
    p.found = true;                                   // необратимо: товар не «мигает»
    state.found.push(p.id);
    var slotIndex = state.found.length - 1, slot = $("slots").children[slotIndex];
    p.el.classList.add("is-found");
    K.sound.play("found");
    updateCounter(true);
    setTimeout(function () {                          // полёт на полку
      p.el.classList.add("is-flying");
      var box = slot.firstChild, sx = 0, sy = 0, n = box;
      while (n && n !== K.stage.el) { sx += n.offsetLeft; sy += n.offsetTop; n = n.offsetParent; }
      var pad = 34, s = (box.offsetWidth - pad * 2) / p.size;
      p.el.animate(
        [{ transform: "translate(0,0) scale(1)" }, { transform: "translate(" + (sx + pad - p.x) + "px," + (sy + pad - p.y) + "px) scale(" + s + ")" }],
        { duration: 750, easing: "cubic-bezier(.55,0,.2,1)", fill: "forwards" }
      ).onfinish = function () {
        slot.classList.add("is-filled");
        p.el.style.zIndex = 5;
        if (state.found.length === products.length) finish();
      };
    }, 1100);
  }
  function updateCounter(bump) {
    var el = $("counter");
    el.textContent = C.text.counter.replace("{n}", state.found.length).replace("{total}", products.length);
    if (bump) { el.classList.remove("is-bump"); void el.offsetWidth; el.classList.add("is-bump"); }
  }

  /* ── таймер ──────────────────────────────────────── */
  function startTimer() {
    if (state.timerStart || state.phase === "final") return;
    state.phase = "play";
    state.timerStart = performance.now();
    $("timer").parentNode.classList.add("is-running");
    state.timerId = setInterval(function () {
      var left = Math.max(0, C.seconds.play - (performance.now() - state.timerStart) / 1000), s = Math.ceil(left);
      $("timer").textContent = "0:" + (s < 10 ? "0" : "") + s;
      if (s <= 5) $("timer").parentNode.classList.add("is-hurry");
      if (left <= 0) finish();
    }, 100);
  }

  /* ── автопрохождение: иней подтаивает сам ────────── */
  function autoWipe(p, ms, done) {
    state.autoBusy = true;
    var t0 = performance.now(), cx = p.x + p.size / 2, cy = p.y + p.size / 2, last = null;
    (function step() {
      if (state.phase === "final") { state.autoBusy = false; return; }
      var t = Math.min(1, (performance.now() - t0) / ms), ang = t * Math.PI * 5, rad = p.size * 0.36 * t;
      var x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad * 0.9;
      wipe(last ? last.x : x, last ? last.y : y, x, y); last = { x: x, y: y };
      if (t < 1 && !p.found) requestAnimationFrame(step); else { state.autoBusy = false; done && done(); }
    })();
  }
  function onIdle() {
    if (state.phase === "final" || state.autoBusy) return;
    startTimer();
    if (state.found.length >= C.autoFind) return;
    var next = products.filter(function (p) { return !p.found; })[0];
    if (next) autoWipe(next, 1500);
  }

  /* ── финал ───────────────────────────────────────── */
  function finish() {
    if (state.phase === "final") return;
    state.phase = "final"; K.stage.el.classList.add("is-final");
    clearInterval(state.timerId); flow.stopIdle(); clearTimeout(rubTimer); K.sound.rub(false);
    $("hint").classList.remove("is-on");
    canvas.classList.add("is-melting"); K.sound.play("melt");
    products.forEach(function (p) { if (!p.found) p.el.classList.add("is-lost"); });

    var n = state.found.length, percent = K.offer.tier(n, C.tiers).percent, T = C.text;
    var tpl = n === 0 ? T.finalNone : state.touched ? T.finalFound : T.finalAuto;
    setHeadline(T.headlineFinal);
    $("finalEyebrow").textContent = tpl.replace("{n}", n).replace("{total}", products.length).replace("{word}", K.offer.plural(n, T.words));
    $("finalPercent").textContent = "−" + percent + "%";
    $("finalOffer").textContent = T.finalOffer;
    $("finalQrText").textContent = T.finalQr;
    var choice = state.found.concat(secret && secret.found ? [secret.id] : []);
    $("toast").classList.remove("is-on"); if (secret && !secret.found) secret.el.classList.add("is-lost");
    var url = K.offer.url(C.qr.baseUrl, { demo: C.demo, choice: choice, percent: percent });
    K.qr.render($("finalQr"), url, { dark: "#0f1c2e" });
    setTimeout(function () {
      $("final").classList.add("is-on"); $("dock").classList.add("is-off"); $("where").classList.add("is-on");
      document.querySelector(".hud").style.opacity = 0; K.sound.play("prize");
    }, 900);
  }

  /* ── касания ─────────────────────────────────────── */
  /* Два пути ввода. На сенсорном экране под Windows браузер плеера может отдавать ведение пальцем
     только touch-событиями (pointermove при этом не приходит, а тап доходит как клик мыши).
     Поэтому слушаем и touch-, и pointer-события; если touch-события пришли, pointer от пальца пропускаем. */
  var sawTouch = false;
  function down(id, cx, cy) {
    K.sound.unlock();
    if (state.phase === "final") return;
    state.touched = true; flow.touch(); startTimer();
    $("hint").classList.remove("is-on");
    var p = K.stage.toCanvas(cx, cy);
    state.pointers[id] = p;
    wipe(p.x, p.y, p.x, p.y);
  }
  /* шорох звучит, только пока палец движется, и сам стихает через 140 мс после последнего движения */
  var rubTimer = 0;
  function rubPulse() {
    K.sound.rub(true);
    clearTimeout(rubTimer);
    rubTimer = setTimeout(function () { K.sound.rub(false); }, 140);
  }
  function move(id, cx, cy) {
    var prev = state.pointers[id];
    if (!prev || state.phase === "final") return;
    flow.touch();
    var p = K.stage.toCanvas(cx, cy);
    if (Math.hypot(p.x - prev.x, p.y - prev.y) > 2) rubPulse();
    wipe(prev.x, prev.y, p.x, p.y);
    state.pointers[id] = p;
  }
  function up(id) {
    delete state.pointers[id];
  }
  function bindPointers(root) {
    function eachTouch(e, fn) {
      if (!sawTouch) {                               // первое касание могло уже прийти как pointer: убираем дубль
        sawTouch = true;
        Object.keys(state.pointers).forEach(function (k) { if (k.charAt(0) === "p") delete state.pointers[k]; });
      }
      if (e.cancelable) e.preventDefault();          // не даём браузеру превратить ведение в прокрутку или жест «назад»
      for (var i = 0; i < e.changedTouches.length; i++) fn(e.changedTouches[i]);
    }
    var opt = { passive: false };
    root.addEventListener("touchstart", function (e) { eachTouch(e, function (t) { down("t" + t.identifier, t.clientX, t.clientY); }); }, opt);
    root.addEventListener("touchmove", function (e) { eachTouch(e, function (t) { move("t" + t.identifier, t.clientX, t.clientY); }); }, opt);
    function tEnd(e) { eachTouch(e, function (t) { up("t" + t.identifier); }); }
    root.addEventListener("touchend", tEnd, opt); root.addEventListener("touchcancel", tEnd, opt);

    function skip(e) { return sawTouch && e.pointerType !== "mouse"; }
    root.addEventListener("pointerdown", function (e) {
      if (skip(e)) return;
      try { root.setPointerCapture(e.pointerId); } catch (err) {}
      down("p" + e.pointerId, e.clientX, e.clientY);
    });
    root.addEventListener("pointermove", function (e) { if (!skip(e)) move("p" + e.pointerId, e.clientX, e.clientY); });
    function pEnd(e) { up("p" + e.pointerId); }
    root.addEventListener("pointerup", pEnd); root.addEventListener("pointercancel", pEnd);
  }

  function setHeadline(lines) {
    $("headline").innerHTML = lines.map(function (l) { return "<span>" + l + "</span>"; }).join("");
  }

  /* ── запуск ──────────────────────────────────────── */
  function build() {
    var stageEl = $("stage"), T = C.text;
    K.stage.init(stageEl);
    canvas = $("frost"); ctx = canvas.getContext("2d");

    $("brandName").textContent = C.brand.name; $("brandTag").textContent = C.brand.tag;
    setHeadline(T.headline);
    $("shelfLabel").textContent = T.shelf; $("dockText").textContent = T.dock;
    $("whereLine").innerHTML = T.whereLine; $("whereSub").textContent = T.whereSub;
    K.qr.render($("dockQr"), K.offer.url(C.qr.baseUrl, { demo: C.demo }), { dark: "#0f1c2e" });

    // ?layout=N в адресе фиксирует раскладку — для проверок; на боксе адрес без параметров, раскладка случайная
    var forced = /[?&]layout=(\d+)/.exec(location.search);
    var layout = C.layouts[forced ? Number(forced[1]) % C.layouts.length : Math.floor(Math.random() * C.layouts.length)], pending = 1;
    function loaded() { if (--pending === 0 && !state.touched && state.phase !== "final") paintFrost(); }
    frostTex.onload = frostTex.onerror = loaded; frostTex.src = C.frostTexture;
    C.products.forEach(function (cfg) {
      var pos = layout[cfg.id], el = document.createElement("div"), img = new Image();
      el.className = "product"; el.dataset.id = cfg.id;
      el.style.cssText = "left:" + pos[0] + "px;top:" + pos[1] + "px;width:" + pos[2] + "px;height:" + pos[2] + "px";
      img.alt = cfg.name; pending++;
      img.onload = img.onerror = loaded;
      img.src = cfg.img;
      el.appendChild(img);
      var tag = document.createElement("div"); tag.className = "tag";
      tag.innerHTML = money(cfg.price) + " <s>" + money(cfg.old) + "</s>";
      el.appendChild(tag);
      $("products").appendChild(el);
      products.push({ id: cfg.id, cfg: cfg, el: el, imgEl: img, x: pos[0], y: pos[1], size: pos[2], found: false });

      var slot = document.createElement("div"); slot.className = "slot";
      slot.innerHTML = '<div class="slot-box"></div><div class="slot-price"></div>';
      $("slots").appendChild(slot);
    });
    // цена в ячейке полки — того товара, который в неё прилетит: проставляем в момент находки
    var origMark = markFound;
    markFound = function (p) {
      $("slots").children[state.found.length].lastChild.textContent = money(p.cfg.price);
      origMark(p);
    };

    if (C.secret && C.secret.enabled) {
      var sp = C.secret.pos, sel = document.createElement("div"), simg = new Image();
      sel.className = "product is-secret";
      sel.style.cssText = "left:" + sp[0] + "px;top:" + sp[1] + "px;width:" + sp[2] + "px;height:" + sp[2] + "px";
      simg.alt = C.secret.name; pending++; simg.onload = simg.onerror = loaded; simg.src = C.secret.img;
      sel.appendChild(simg);
      var stag = document.createElement("div"); stag.className = "tag"; stag.textContent = "−" + C.secret.percent + "%"; sel.appendChild(stag);
      $("products").appendChild(sel);
      secret = { id: C.secret.id, el: sel, imgEl: simg, x: sp[0], y: sp[1], size: sp[2], found: false };
    }
    // иней рисуем один раз — когда готовы и картинки, и шрифты: холст 4K, лишние перерисовки дороги
    pending++;
    (document.fonts && document.fonts.load ? document.fonts.load('900 100px "Akrobat"', "−15%") : Promise.resolve()).then(loaded, loaded);
    canvas.getContext("2d").fillStyle = "rgb(196, 213, 228)"; ctx.fillRect(0, 0, canvas.width, canvas.height);   // пока грузится — ровная дымка
    updateCounter(false);
    bindPointers(stageEl);

    var idleQ = /[?&]idle=(\d+)/.exec(location.search);   // ?idle=N — секунд до автопрохождения, для проверок
    flow = K.flow.create({ idleMs: (idleQ ? Number(idleQ[1]) : C.seconds.idle) * 1000, onIdle: onIdle });
    flow.at(1.2, function () { if (!state.touched) $("hint").classList.add("is-on"); });
    flow.at(C.seconds.start, startTimer);
    // страховка: к 20-й секунде финал показан в любом случае
    flow.at(C.seconds.start + C.seconds.play + 0.5, finish);
  }

  window.Frost.debug = { rubbing: function () { return K.sound.isRubbing(); }, state: state, finish: finish, products: products, mask: mask };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();

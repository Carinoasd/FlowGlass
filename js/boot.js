// 流璃 FlowGlass — 開場同步腳本
// 放在 #fg-defs 與 #wallpaper 之後、#stage 之前同步執行:在第一次繪製前把
//   1. 玻璃/動畫的 class 與 CSS 變數
//   2. SVG 濾鏡參數(位移強度、模糊)與液態透鏡位移圖
//   3. 上一次的桌布底圖、文字明暗與主題色(fg.bootBg)
// 全部就定位,避免 app.js(module,defer)接手前先閃一次黑畫面或預設樣式。
// 這裡只做「畫面外觀」,不碰任何邏輯;app.js 之後會再套一次(冪等)。
(function () {
  var LENS_KEY = 'fg.lensMap.v1';
  var HEX = /^#[\da-f]{6}$/i;
  var g = { blur: 18, opacity: 14, refract: 60, edge: true, parallax: true, entrance: true, engine: 'lens' };
  var dim = 18;
  var autoTheme = true;
  var accent = null;
  var bg = null;

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  function num(v, min, max, def) {
    return typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  }

  var s = read('fg.settings.v1');
  if (s && typeof s === 'object') {
    if (s.glass && typeof s.glass === 'object') {
      for (var k in g) {
        if (Object.prototype.hasOwnProperty.call(s.glass, k) && typeof s.glass[k] === typeof g[k]) g[k] = s.glass[k];
      }
    }
    if (s.wallpaper && typeof s.wallpaper.dim === 'number') dim = s.wallpaper.dim;
    if (s.theme && s.theme.auto === false) {
      autoTheme = false;
      if (HEX.test(s.theme.accent)) accent = s.theme.accent;
    }
  }
  g.blur = num(g.blur, 0, 40, 18);
  g.opacity = num(g.opacity, 2, 45, 14);
  g.refract = num(g.refract, 0, 140, 60);
  dim = num(dim, 0, 70, 18);

  var b = document.body;
  if (g.edge) b.classList.add('edge');
  if (g.entrance) b.classList.add('entrance');
  if (!g.parallax) b.classList.add('no-parallax');
  if (g.refract > 0) b.classList.add('refract');
  if (g.engine === 'noise') b.classList.add('noise');

  var root = document.documentElement.style;
  root.setProperty('--blur', g.blur + 'px');
  root.setProperty('--glass-a', (g.opacity / 100).toFixed(3));
  root.setProperty('--wp-dim', (dim / 100).toFixed(2));

  /* ---- SVG 濾鏡參數:首繪前就定好,折射強度不會閃跳 ---- */
  function attr(id, name, val) {
    var el = document.getElementById(id);
    if (el) el.setAttribute(name, String(val));
  }
  var sd = Math.max(0.01, g.blur * 0.75);
  attr('fg-disp', 'scale', g.refract);
  attr('fg-disp2', 'scale', g.refract);
  attr('fg-blur', 'stdDeviation', sd);
  attr('fg-blur2', 'stdDeviation', sd);

  /* ---- 液態透鏡位移圖 ----
     離屏 Canvas 一次性產生、快取在 localStorage,之後每次開分頁只是讀字串。
     R/G = x/y 位移(128 = 不動)。中心大片平坦清透,越靠近四邊越往內彎折,
     形狀是 superellipse(圓角矩形),剖面用 t²(斜率有限)→ 邊緣折射平滑、不會有色階斷層。
     濾鏡區域是元件外擴 30%(x/y=-30%, 寬高 160%),feImage 不指定子區域時
     會鋪滿整個濾鏡區域,所以元件本體只佔圖中央 1/1.6,外圍保持 128 中性。 */
  function makeLensMap(N) {
    var c = document.createElement('canvas');
    c.width = c.height = N;
    var ctx = c.getContext('2d');
    var img = ctx.createImageData(N, N);
    var d = img.data;
    var half = 0.5 / 1.6;          // 元件半寬(以濾鏡區域為 1)
    var P = 4;                     // superellipse 指數:越大越方
    var FLAT = 0.42;               // 平坦區半徑(0~1)
    for (var j = 0; j < N; j++) {
      for (var i = 0; i < N; i++) {
        var u = ((i + 0.5) / N - 0.5) / half;
        var v = ((j + 0.5) / N - 0.5) / half;
        var au = Math.abs(u), av = Math.abs(v);
        var dx = 0, dy = 0;
        if (au <= 1 && av <= 1) {
          var r = Math.pow(Math.pow(au, P) + Math.pow(av, P), 1 / P);
          if (r > FLAT) {
            var t = Math.min(1, (r - FLAT) / (1 - FLAT));
            var amt = t * t;                               // 前段平緩、越近邊越彎,斜率有限不起斷層
            var gx = (u < 0 ? -1 : 1) * Math.pow(au, P - 1);
            var gy = (v < 0 ? -1 : 1) * Math.pow(av, P - 1);
            var gl = Math.sqrt(gx * gx + gy * gy) || 1;
            dx = -gx / gl * amt;                           // 往中心取樣 = 邊緣向內折射
            dy = -gy / gl * amt;
          }
        }
        var o = (j * N + i) * 4;
        d[o] = Math.round(128 + 127 * dx);
        d[o + 1] = Math.round(128 + 127 * dy);
        d[o + 2] = 128;
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  var map = null;
  try { map = localStorage.getItem(LENS_KEY); } catch (e) { /* 無痕或停用儲存 */ }
  if (typeof map !== 'string' || map.indexOf('data:image/png;base64,') !== 0) {
    try {
      map = makeLensMap(256);
      try { localStorage.setItem(LENS_KEY, map); } catch (e) { /* 滿了就每次重算 */ }
    } catch (e) { map = null; }
  }
  if (map) attr('fg-lensmap', 'href', map);

  /* ---- 上一次的桌布底圖:亮色桌布(晨霧)不再先閃黑 ---- */
  bg = read('fg.bootBg');
  var pre = document.getElementById('wp-preset');
  if (bg && typeof bg === 'object' && pre) {
    if (typeof bg.css === 'string' && bg.css.length < 4000 &&
        /^[a-z0-9\s#%(),.\-]+$/i.test(bg.css) && !/url\s*\(/i.test(bg.css)) {
      pre.style.background = bg.css;
    } else if (typeof bg.thumb === 'string' && bg.thumb.length < 200000 &&
               /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(bg.thumb)) {
      pre.style.background = 'url("' + bg.thumb + '") center / cover no-repeat #0c0e14';
    }
    if (bg.bright === true) b.classList.add('dark-text');
    if (autoTheme && HEX.test(bg.accent)) accent = bg.accent;
  }

  if (accent) {
    root.setProperty('--accent', accent);
    var m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(accent);
    if (m) {
      root.setProperty('--accent-soft', 'rgba(' + parseInt(m[1], 16) + ',' +
        parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',.35)');
    }
  }
})();

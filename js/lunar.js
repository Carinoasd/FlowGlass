// 流璃 FlowGlass — 農曆(使用 Intl chinese calendar,免查表)
// 繁體用 zh-Hant、簡體用 zh-Hans,月名(臘月/腊月、閏/闰)與節日都各自在地化,不再繁簡混雜。
const DAY_NAMES = [
  '初一','初二','初三','初四','初五','初六','初七','初八','初九','初十',
  '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十',
  '廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十',
];

// key = 「數字月-日」。閏月的數字月會是「閏6」這種非純數字,自然不會誤判成節日
const FESTIVALS = {
  hant: { '1-1': '春節', '1-15': '元宵節', '5-5': '端午節', '7-7': '七夕', '7-15': '中元節',
          '8-15': '中秋節', '9-9': '重陽節', '12-8': '臘八', eve: '除夕' },
  hans: { '1-1': '春节', '1-15': '元宵节', '5-5': '端午节', '7-7': '七夕', '7-15': '中元节',
          '8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八', eve: '除夕' },
};

const PREFIX = { hant: '農曆', hans: '农历' };

const fmtCache = {};
function formatters(script) {
  if (!fmtCache[script]) {
    const loc = script === 'hans' ? 'zh-Hans-u-ca-chinese' : 'zh-Hant-u-ca-chinese';
    fmtCache[script] = {
      name: new Intl.DateTimeFormat(loc, { month: 'long', day: 'numeric' }),
      num: new Intl.DateTimeFormat(loc, { month: 'numeric', day: 'numeric' }),
    };
  }
  return fmtCache[script];
}

function partsOf(fmt, date) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(date)) p[type] = value;
  return p;
}

function festivalOf(script, date) {
  const { num } = formatters(script);
  const p = partsOf(num, date);
  const day = parseInt(p.day, 10) || 1;
  const fest = FESTIVALS[script];
  if (/^\d+$/.test(p.month || '')) {
    const hit = fest[`${parseInt(p.month, 10)}-${day}`];
    if (hit) return hit;
  }
  // 除夕:明天是正月初一(臘月可能只有 29 天,所以用「明天」判斷)
  const t = partsOf(num, new Date(date.getTime() + 86400000));
  if (t.month === '1' && parseInt(t.day, 10) === 1) return fest.eve;
  return null;
}

// 回傳 { text: '農曆七月初二', festival: '中秋節'|null }
// simplified = true 時整串改用簡體(农历、腊月、闰六月、春节…)
export function lunarInfo(date = new Date(), simplified = false) {
  const script = simplified ? 'hans' : 'hant';
  try {
    const p = partsOf(formatters(script).name, date);
    const day = parseInt(p.day, 10) || 1;
    return {
      text: `${PREFIX[script]}${p.month || ''}${DAY_NAMES[day - 1] || String(day)}`,
      festival: festivalOf(script, date),
    };
  } catch {
    return { text: '', festival: null };
  }
}

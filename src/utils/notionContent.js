// Conteúdo Digital (Notion): colors and the series behind the chart.

// Notion's option colors.
export const NOTION_COLORS = { default: '#9a8fa6', gray: '#9a8fa6', brown: '#a07a5a', orange: '#e08a3c', yellow: '#d4a72c', green: '#3f9d78', blue: '#4a8fa8', purple: '#8a6fc0', pink: '#d26d8a', red: '#d9534f' };
const FALLBACK = '#b9aec2';
export const notionColor = (name) => NOTION_COLORS[name] || FALLBACK;

const DAY = 86400000;
const dayMs = (key) => Date.parse(`${key}T12:00:00Z`);
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// Daily photos of how many ideas sat in each Status (history from
// /api/notion-tasks?scope=content): { rows, points } for the funnel-style
// chart. Days without a photo repeat the previous one; nothing is drawn
// before the first photo. A status that is gone from Notion but appears in an
// old photo stays at the end of the stack so those days add up.
export function buildContentSeries(statuses, history, today, periodDays) {
  const sorted = [...(history || [])].filter((h) => h.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  const current = statuses.map((s) => ({ id: s.name, label: s.name, color: notionColor(s.color) }));
  const known = new Set(current.map((r) => r.id));
  const gone = [...new Set(sorted.flatMap((h) => Object.keys(h.counts)))].filter((name) => !known.has(name)).map((name) => ({ id: name, label: `${name} (removido)`, color: FALLBACK }));
  const rows = [...current, ...gone];

  const start = keyOf(dayMs(today) - (periodDays - 1) * DAY);
  const before = [...sorted].reverse().find((h) => h.day < start);
  const inside = sorted.filter((h) => h.day >= start);
  const first = before ? start : inside[0]?.day;
  const points = [];
  if (first) {
    const queue = inside.slice();
    let cur = before || null;
    for (let ms = dayMs(first); ms <= dayMs(today); ms += DAY) {
      const day = keyOf(ms);
      while (queue.length && queue[0].day <= day) cur = queue.shift();
      if (cur) points.push({ day, t: ms, stages: Object.fromEntries(rows.map((r) => [r.id, { n: cur.counts[r.id] || 0 }])) });
    }
  }
  return { rows, points };
}

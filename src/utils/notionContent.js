// Conteúdo Digital (Notion): colors and the series behind the chart.

// Notion's option colors.
export const NOTION_COLORS = { default: '#9a8fa6', gray: '#9a8fa6', brown: '#a07a5a', orange: '#e08a3c', yellow: '#d4a72c', green: '#3f9d78', blue: '#4a8fa8', purple: '#8a6fc0', pink: '#d26d8a', red: '#d9534f' };
const FALLBACK = '#b9aec2';
export const notionColor = (name) => NOTION_COLORS[name] || FALLBACK;

const DAY = 86400000;
const dayMs = (key) => Date.parse(`${key}T12:00:00Z`);
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// Items created up to each day of the last `periodDays`, split by their
// status today (Notion keeps no status history): { rows, points } for the
// funnel-style chart. `statuses` comes from /api/notion-tasks?scope=content.
export function buildContentSeries(statuses, today, periodDays) {
  const items = statuses.flatMap((s) => s.items.map((i) => ({ status: s.name, created: i.created || '0000-00-00' })));
  const rows = statuses.map((s) => ({ id: s.name, label: s.name, color: notionColor(s.color) }));
  const points = [];
  for (let ms = dayMs(today) - (periodDays - 1) * DAY; ms <= dayMs(today); ms += DAY) {
    const day = keyOf(ms);
    const stages = Object.fromEntries(statuses.map((s) => [s.name, { n: items.filter((i) => i.status === s.name && i.created <= day).length }]));
    points.push({ day, t: ms, stages });
  }
  return { rows, points };
}

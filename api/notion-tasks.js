// Vercel serverless function. Runs server-side only — the Notion integration
// token never reaches the browser. Pulls tasks due today or overdue from a
// single Notion tasks database, grouped by project.
//
// Grouping reads the *Projetos* database's "[A] Atividades" relation
// (project -> its tasks) rather than the task's own "[A] Projetos" relation
// (task -> its project). Confirmed empirically: the task-side property is
// unreliable via the API (empty even when visibly set in the Notion UI —
// likely a sync-lag quirk of this specific two-way relation), while the
// project-side property reliably lists its related tasks.
//
// With ?scope=backlog it returns instead every open task (any deadline),
// counted per category / project by where its deadline falls — the Backlog
// tab's "Notion - Atividades Abertas" table.

import { summarizeBacklog } from './_lib/notionBacklog.js';
import { readContentPage, statusOptions, summarizeContent } from './_lib/notionContent.js';
import { ownerUserId, supabaseAdmin } from './_lib/vendasSnapshot.js';

const TIMEZONE = process.env.HUBSPOT_TIMEZONE || 'America/Sao_Paulo';
const NO_PROJECT_LABEL = 'Sem Projeto';
// "Conteúdo Digital" database (override with NOTION_CONTENT_DATABASE_ID).
const CONTENT_DATABASE_ID = '41e05418-9644-817d-8830-fb069f3e7c26';
const NOTION_VERSION = '2022-06-28';
const TITLE_PROPERTY = 'Atividades';
const DUE_PROPERTY = 'Prazo';
const STATUS_PROPERTY = 'Status';
const REVERSE_TASKS_PROPERTY = '[A] Atividades';
const CATEGORY_PROPERTY = 'Categoria';
// Prefixes, not full words — matches "concluído"/"concluída"/"concluídos"
// and "cancelado"/"cancelada"/etc. regardless of grammatical gender/plural.
const EXCLUDED_STATUS_PREFIXES = ['conclu', 'cancel'];

const DIACRITICS_RE = new RegExp('[̀-ͯ]', 'g');

function normalize(text) {
  return (text || '')
    .normalize('NFD')
    .replace(DIACRITICS_RE, '')
    .toLowerCase()
    .trim();
}

function isExcludedStatus(status) {
  const n = normalize(status);
  return EXCLUDED_STATUS_PREFIXES.some((prefix) => n.startsWith(prefix));
}

// Looks up a property by exact name first, then falls back to a
// bracket/whitespace/accent-insensitive match, then to any property whose
// name simply contains `hint` — in case the configured property name
// doesn't match the database's actual property name character-for-character.
function findProperty(properties, exactName, hint) {
  if (properties[exactName]) return properties[exactName];
  const target = normalize(exactName).replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
  for (const [key, value] of Object.entries(properties)) {
    const normalizedKey = normalize(key).replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
    if (normalizedKey === target) return value;
  }
  for (const [key, value] of Object.entries(properties)) {
    if (normalize(key).includes(hint)) return value;
  }
  return null;
}

// Works for either a Notion "status" or "select" property type — whichever
// one the database actually uses for STATUS_PROPERTY.
function statusName(page) {
  const prop = findProperty(page.properties || {}, STATUS_PROPERTY, 'status');
  return prop?.status?.name || prop?.select?.name || null;
}

// Every Notion database has exactly one property of type "title" — that's
// the actual page title, regardless of what it's labeled. Prefer the
// property named TITLE_PROPERTY, but fall back to whichever one is really
// type "title" in case the configured name doesn't match (e.g. renamed).
function taskTitle(page) {
  const properties = page.properties || {};
  let prop = properties[TITLE_PROPERTY];
  if (!prop?.title?.length && !prop?.rich_text?.length) {
    prop = Object.values(properties).find((p) => p?.type === 'title') || prop;
  }
  const arr = prop?.title || prop?.rich_text || [];
  return arr.map((t) => t.plain_text).join('') || '(sem título)';
}

function pageTitle(page) {
  const titleProp = Object.values(page.properties || {}).find((p) => p?.type === 'title');
  const arr = titleProp?.title || [];
  return arr.map((t) => t.plain_text).join('') || null;
}

// Notion occasionally returns transient 5xx errors (e.g. "Cross-cell
// memcached access is not allowed") or 429 rate limits that succeed on a
// retry. Retries those with a short backoff, honoring Retry-After on 429.
async function notionFetch(url, options, attempts = 3) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, options);
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || i >= attempts - 1) return res;
    const retryAfter = Number(res.headers.get('retry-after'));
    const delayMs = retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 400 * 2 ** i;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

// Builds the error shown on the card. Notion-side failures (5xx, 429) get a
// plain-language message since there's nothing to fix on our end; the raw
// response still goes to the server log for troubleshooting.
function notionError(label, status, text) {
  console.error(`${label} (${status}): ${text}`);
  if (status === 429) return new Error('o Notion está limitando as requisições agora. Tente de novo em alguns minutos.');
  if (status >= 500) return new Error('o Notion está fora do ar no momento (problema do lado deles). Tente de novo mais tarde.');
  return new Error(`${label} (${status}): ${text}`);
}

// The "query a database" endpoint doesn't reliably return every item of a
// relation property (Notion caps/truncates inline relation values). The
// "retrieve a page property item" endpoint is the reliable, paginated
// source of truth, so every project's task list is re-fetched through it.
async function fetchRelationIds(pageId, propertyId, token) {
  const ids = [];
  let cursor;
  do {
    const url = new URL(`https://api.notion.com/v1/pages/${pageId}/properties/${propertyId}`);
    if (cursor) url.searchParams.set('start_cursor', cursor);
    const res = await notionFetch(url, {
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION },
    });
    if (!res.ok) return ids;
    const data = await res.json();
    for (const item of data.results || []) {
      if (item.relation?.id) ids.push(item.relation.id);
    }
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return ids;
}

// Queries the Projetos database and builds taskPageId -> projectName by
// reading each project's "[A] Atividades" relation, plus projectName -> { category, id }.
async function buildProjectIndex(token, projectsDbId) {
  const map = new Map();
  const projectMeta = new Map();
  let cursor;
  do {
    const res = await notionFetch(`https://api.notion.com/v1/databases/${projectsDbId}/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ page_size: 100, start_cursor: cursor }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw notionError('Projetos database query failed', res.status, text);
    }
    const data = await res.json();
    for (const projectPage of data.results || []) {
      const projectName = pageTitle(projectPage) || NO_PROJECT_LABEL;
      const categoryProp = findProperty(projectPage.properties || {}, CATEGORY_PROPERTY, 'categoria');
      projectMeta.set(projectName, { category: categoryProp?.select?.name || null, id: projectPage.id });
      const reverseProp = findProperty(projectPage.properties || {}, REVERSE_TASKS_PROPERTY, 'atividades');
      if (reverseProp?.type !== 'relation') continue;
      const taskIds = await fetchRelationIds(projectPage.id, reverseProp.id, token);
      for (const taskId of taskIds) map.set(taskId, projectName);
    }
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return { projectByTaskId: map, projectMeta };
}

// True when the task's "Prioridade" (select or status) is "Urgente".
function isUrgent(page) {
  const prop = findProperty(page.properties || {}, 'Prioridade', 'prior'); // the column is named "<emoji> Prior"
  return normalize(prop?.select?.name || prop?.status?.name) === 'urgente';
}

// Day (YYYY-MM-DD) of a task's deadline, or null when it has none.
function dueKey(page) {
  const prop = findProperty(page.properties || {}, DUE_PROPERTY, 'prazo');
  const start = prop?.date?.start;
  return start ? String(start).slice(0, 10) : null;
}

// Every page of a database, whatever its filters (used for "Conteúdo Digital").
async function fetchAllPages(token, databaseId) {
  const results = [];
  let cursor;
  do {
    const response = await notionFetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_size: 100, start_cursor: cursor }),
    });
    if (!response.ok) throw notionError('Notion query failed', response.status, await response.text());
    const data = await response.json();
    results.push(...(data.results || []));
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return results;
}

// Today's photo of the Conteúdo Digital counts (status x owner) goes to
// Supabase (the day's last photo replaces the earlier ones) and the last ~100
// days come back as [{ day, counts: { [status]: n } }]. Never fails the request:
// without the history the chart just has nothing to draw yet.
async function saveContentHistory(summary, todayStr) {
  try {
    const supabase = supabaseAdmin();
    const userId = ownerUserId();
    const takenAt = new Date().toISOString();
    const rows = summary.statuses.flatMap((s) =>
      summary.owners.map((o) => ({ user_id: userId, day: todayStr, status: s.name, owner: o, n: s.byOwner?.[o] || 0, taken_at: takenAt })).filter((r) => r.n > 0)
    );
    if (rows.length) {
      const { error } = await supabase.from('content_snapshots').upsert(rows, { onConflict: 'user_id,day,status,owner' });
      if (error) throw new Error(error.message);
    }
    // Rows of today from an earlier photo (a status that emptied since).
    await supabase.from('content_snapshots').delete().eq('user_id', userId).eq('day', todayStr).lt('taken_at', takenAt);

    const since = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10);
    const byDay = new Map();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('content_snapshots')
        .select('day, status, n')
        .eq('user_id', userId)
        .gte('day', since)
        .order('day', { ascending: true })
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of data) {
        const day = byDay.get(r.day) || {};
        day[r.status] = (day[r.status] || 0) + r.n;
        byDay.set(r.day, day);
      }
      if (data.length < 1000) break;
    }
    return [...byDay.entries()].map(([day, counts]) => ({ day, counts }));
  } catch (err) {
    console.error('Conteúdo Digital: history failed', err);
    return [];
  }
}

// Every task that isn't done or cancelled, whatever its deadline. The Notion
// filter only narrows what is fetched; the status is checked again below, so
// a renamed option can't let finished tasks through.
async function fetchOpenTasks(token, databaseId) {
  const run = async (filter) => {
    const results = [];
    let cursor;
    do {
      const response = await notionFetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(filter ? { filter } : {}), page_size: 100, start_cursor: cursor }),
      });
      if (!response.ok) {
        const text = await response.text();
        throw Object.assign(notionError('Notion query failed', response.status, text), { status: response.status });
      }
      const data = await response.json();
      results.push(...(data.results || []));
      cursor = data.has_more ? data.next_cursor : null;
    } while (cursor);
    return results;
  };
  let pages;
  try {
    pages = await run({
      and: [
        { property: STATUS_PROPERTY, status: { does_not_equal: 'Concluído' } },
        { property: STATUS_PROPERTY, status: { does_not_equal: 'Cancelado' } },
      ],
    });
  } catch (err) {
    if (err.status !== 400) throw err; // filter not accepted (e.g. the property is a select): read all, filter here
    pages = await run(null);
  }
  return pages.filter((page) => !isExcludedStatus(statusName(page)));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const token = process.env.NOTION_TOKEN;
  const databaseId = process.env.NOTION_TASKS_DATABASE_ID;
  const projectsDbId = process.env.NOTION_PROJECTS_DATABASE_ID;
  if (!token || !databaseId) {
    res.status(500).json({ error: 'NOTION_TOKEN / NOTION_TASKS_DATABASE_ID not configured on the server.' });
    return;
  }

  try {
    // A plain "YYYY-MM-DD" string (not a full ISO instant) makes Notion
    // compare calendar dates directly. "Prazo" is a date-only property (no
    // time-of-day), and Notion anchors date-only values at UTC midnight —
    // comparing that against an instant like "23:59 America/Sao_Paulo"
    // (= 02:59 UTC the *next* day) let tomorrow's date-only tasks slip in as
    // "on or before today", which is exactly the stale-looking bug reported.
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date());

    if (req.query?.scope === 'content') {
      const contentDb = process.env.NOTION_CONTENT_DATABASE_ID || CONTENT_DATABASE_ID;
      const pages = await fetchAllPages(token, contentDb);
      // The Status options come from the database itself, so renamed, added and
      // removed statuses show up without touching the code.
      let options = [];
      try {
        const dbRes = await notionFetch(`https://api.notion.com/v1/databases/${contentDb}`, { headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION } });
        if (dbRes.ok) options = statusOptions(await dbRes.json());
      } catch (err) {
        console.error('Conteúdo Digital: could not read the Status options', err);
      }
      const summary = summarizeContent(pages.map(readContentPage), options);
      const history = await saveContentHistory(summary, todayStr);
      res.status(200).json({ updatedAt: new Date().toISOString(), databaseId: contentDb, history, ...summary });
      return;
    }

    if (req.query?.scope === 'backlog') {
      const openPages = await fetchOpenTasks(token, databaseId);
      const index = projectsDbId ? await buildProjectIndex(token, projectsDbId) : { projectByTaskId: new Map(), projectMeta: new Map() };
      const tasks = openPages.map((page) => ({ project: index.projectByTaskId.get(page.id) || NO_PROJECT_LABEL, due: dueKey(page), urgent: isUrgent(page) }));
      res.status(200).json({ updatedAt: new Date().toISOString(), databaseId, ...summarizeBacklog(tasks, index.projectMeta, todayStr) });
      return;
    }

    // A filtered query can return fewer rows than page_size while still
    // reporting has_more: Notion scans the database in chunks and hands back
    // only the matches from each chunk. Reading just the first response
    // silently dropped most tasks (9 of 38), so follow next_cursor to the end.
    const results = [];
    let cursor;
    do {
      const response = await notionFetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          filter: { property: DUE_PROPERTY, date: { on_or_before: todayStr } },
          sorts: [{ property: DUE_PROPERTY, direction: 'ascending' }],
          page_size: 100,
          start_cursor: cursor,
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        throw notionError('Notion query failed', response.status, text);
      }

      const data = await response.json();
      results.push(...(data.results || []));
      cursor = data.has_more ? data.next_cursor : null;
    } while (cursor);

    const openPages = results.filter((page) => !isExcludedStatus(statusName(page)));

    // ?debug=1 — dumps the project -> task-count map built from the
    // Projetos database's reverse relation, for troubleshooting.
    if (req.query?.debug) {
      if (!projectsDbId) {
        res.status(200).json({ debug: 'NOTION_PROJECTS_DATABASE_ID not configured' });
        return;
      }
      const { projectByTaskId } = await buildProjectIndex(token, projectsDbId);
      const counts = {};
      for (const name of projectByTaskId.values()) counts[name] = (counts[name] || 0) + 1;
      const openTaskIds = new Set(openPages.map((p) => p.id));
      const matchedOpenTasks = [...projectByTaskId.keys()].filter((id) => openTaskIds.has(id)).length;
      res.status(200).json({
        debug: {
          totalProjectPages: [...new Set(projectByTaskId.values())].length,
          totalTaskLinksFound: projectByTaskId.size,
          projectTaskCounts: counts,
          openTasksMatchedToAProject: matchedOpenTasks,
          openTasksTotal: openPages.length,
        },
      });
      return;
    }

    const projectByTaskId = projectsDbId ? (await buildProjectIndex(token, projectsDbId)).projectByTaskId : new Map();

    // notion:// opens the page directly in the Notion app instead of a
    // browser tab.
    const groupsByLabel = new Map();
    for (const page of openPages) {
      const project = projectByTaskId.get(page.id) || NO_PROJECT_LABEL;
      if (!groupsByLabel.has(project)) groupsByLabel.set(project, []);
      groupsByLabel.get(project).push({
        id: page.id,
        label: taskTitle(page),
        link: `notion://www.notion.so/${page.id.replace(/-/g, '')}`,
      });
    }

    const groups = [...groupsByLabel.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
      .map(([projectLabel, tasks]) => ({
        projectLabel,
        tasks: [...tasks].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
      }));

    res.status(200).json({ updatedAt: new Date().toISOString(), total: openPages.length, groups });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || 'Unknown error fetching Notion tasks.' });
  }
}

// Vercel serverless function. Receives Apple Health samples pushed by the
// "Sincronizar Saúde" Shortcut on the user's iPhone (Health data has no web
// API — the device is the only way to reach it). Protected by a
// shared-secret bearer token, like api/reminders-webhook.js.
//
//   GET  ?type=weight  → { since } — the newest sample already stored, so the
//                        Shortcut only fetches what's new. A far-past date
//                        when nothing is stored yet, so the first run pulls
//                        the whole history. &full=1 forces that again.
//   POST { type, samples: [{ date, endDate?, value, unit?, source? }] }
//                      → upserts every sample (duplicates are overwritten).
//
// Activity: 'steps' (count), 'energy' (active kcal) and 'exercise' (Apple's
// exercise minutes, the green ring) are sent as daily
// totals or raw samples — either way the dashboard sums them per day — and
// 'workout' is one row per workout (value = minutes, unit = walk / run / str
// / other, energy_kcal = active energy).
//
// Sleep samples ("Análise do Sono") are one row per stage segment: the
// Shortcut sends the stage name as `value` ("Profundo", "REM", ...) plus
// start/end; they're stored as value = minutes, unit = normalized stage.

import { createClient } from '@supabase/supabase-js';

const TYPES = new Set(['weight', 'sleep', 'steps', 'energy', 'exercise', 'workout']);
const FIRST_SYNC_SINCE = '2000-01-01T00:00:00Z';

// Years of Apple Watch sleep stages are tens of thousands of segments — far
// too many for a Shortcut loop — and the dashboard only charts recent
// nights, so the first sleep sync starts this many days back.
const SLEEP_FIRST_SYNC_DAYS = 35;

// Health's sleep stage names, in whatever language the iPhone uses.
const SLEEP_STAGES = [
  ['inbed', ['na cama', 'in bed', 'inbed', 'em repouso']],
  ['awake', ['acordad', 'awake', 'desperto']],
  ['deep', ['profundo', 'deep']],
  ['rem', ['rem']],
  ['core', ['essencial', 'core', 'principal', 'leve']],
  ['asleep', ['dormindo', 'adormecido', 'asleep', 'sono', 'sleep']],
];

// Workout names (Portuguese or English Health app) → the four kinds the
// Atividade card colors.
const WORKOUT_KINDS = [
  ['run', ['corrida', 'run', 'jog']],
  ['walk', ['caminhada', 'walk', 'hiking', 'trilha']],
  ['str', ['forca', 'forca', 'musculacao', 'strength', 'weight', 'funcional', 'functional', 'core']],
];

function workoutKind(raw) {
  const text = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  for (const [kind, words] of WORKOUT_KINDS) {
    if (words.some((w) => text.includes(w))) return kind;
  }
  return 'other';
}

// Daytime naps (segments that start between 11:00 and 18:00, São Paulo) are
// not part of the night's sleep: they'd pull the wake-up time to the
// afternoon. Ignored on import, and again on the dashboard (sleepNights).
// Same window as NAP_FROM_HOUR / NAP_TO_HOUR in src/utils/health.js.
const NAP_FROM_HOUR = 11;
const NAP_TO_HOUR = 18;

function isDaytimeNap(iso) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', hour: '2-digit' }).format(new Date(iso)));
  return hour >= NAP_FROM_HOUR && hour < NAP_TO_HOUR;
}

function sleepStage(raw) {
  const text = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  for (const [stage, words] of SLEEP_STAGES) {
    if (words.some((w) => text.includes(w))) return stage;
  }
  return null;
}
const UPSERT_CHUNK = 500;

// Health hands back whatever unit the iPhone is set to display.
function toKg(value, unit) {
  const u = String(unit || 'kg').trim().toLowerCase();
  if (u === 'lb' || u === 'lbs') return value * 0.45359237;
  if (u === 'g') return value / 1000;
  if (u === 'st') return value * 6.35029318;
  return value;
}

// Shortcuts sends numbers formatted with the device locale ("86,4"), and
// when the whole Health sample ends up in the text instead of just its
// value it comes through as "86,4 kg" — take the first number either way.
function parseNumber(raw) {
  if (typeof raw === 'number') return raw;
  const match = /-?\d+(?:[.,]\d+)?/.exec(String(raw ?? ''));
  return match ? Number(match[0].replace(',', '.')) : NaN;
}

// Shortcuts formats big numbers with the locale's thousands dot ("3.287") —
// read that as 3287, not 3.287. (Only for counts/energy, where a lone
// "3.287" can't be a real decimal.)
function parseCount(raw) {
  const text = String(raw ?? '');
  const grouped = /\d{1,3}(?:\.\d{3})+(?:,\d+)?/.exec(text);
  if (grouped) return Number(grouped[0].replace(/\./g, '').replace(',', '.'));
  return parseNumber(raw);
}

// Energy has decimals ("736.364" = 736.364 kcal, "1.234,5" = 1234.5): a lone
// dot is a decimal point, and only a comma makes the dots thousands marks.
function parseDecimal(raw) {
  const text = String(raw ?? '');
  const match = /-?[\d.]+(?:,\d+)?/.exec(text);
  if (!match) return NaN;
  const num = match[0];
  return Number(num.includes(',') ? num.replace(/\./g, '').replace(',', '.') : num);
}

// São Paulo is UTC-3 year-round (no DST since 2019): midnight of that day.
function saoPauloDayStart(iso) {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
  return `${key}T03:00:00.000Z`;
}

function parseDate(raw) {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const expectedSecret = process.env.HEALTH_WEBHOOK_SECRET;
  const provided = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expectedSecret || provided !== expectedSecret) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const userId = process.env.HEALTH_USER_ID;
  if (!supabaseUrl || !serviceRoleKey || !userId) {
    res.status(500).json({ error: 'VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / HEALTH_USER_ID not configured on the server.' });
    return;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  if (req.method === 'GET') {
    const type = String(req.query.type || 'weight');
    if (!TYPES.has(type)) {
      res.status(400).json({ error: `Unknown type "${type}".` });
      return;
    }
    const { data, error } = await supabase
      .from('health_samples')
      .select('start_at')
      .eq('user_id', userId)
      .eq('type', type)
      .order('start_at', { ascending: false })
      .limit(1);
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    const firstSince =
      type === 'weight' ? FIRST_SYNC_SINCE : new Date(Date.now() - SLEEP_FIRST_SYNC_DAYS * 86400000).toISOString();
    // ?full=1 ignores what's already stored and returns the first-sync date
    // again — for re-pulling the whole window after a partial/test run.
    const full = req.query.full === '1';
    res.status(200).json({ since: (!full && data?.[0]?.start_at) || firstSince });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed, use GET or POST.' });
    return;
  }

  const type = String(req.body?.type || '');
  const samples = Array.isArray(req.body?.samples) ? req.body.samples : null;
  if (!TYPES.has(type) || !samples) {
    res.status(400).json({ error: 'Expected a JSON body shaped like { "type": "weight" | "sleep" | "steps" | "energy" | "exercise" | "workout", "samples": [...] }.' });
    return;
  }

  const rows = [];
  let skipped = 0;
  for (const s of samples) {
    const startAt = parseDate(s?.date);
    const endAt = parseDate(s?.endDate);
    if (type === 'sleep') {
      const stage = sleepStage(s?.value);
      const minutes = startAt && endAt ? (new Date(endAt) - new Date(startAt)) / 60000 : NaN;
      if (!stage || !(minutes > 0) || isDaytimeNap(startAt)) {
        skipped++;
        continue;
      }
      rows.push({ user_id: userId, type, start_at: startAt, end_at: endAt, value: Math.round(minutes * 10) / 10, unit: stage, source: String(s.source || '') });
      continue;
    }
    if (type === 'workout') {
      const minutes = startAt && endAt ? (new Date(endAt) - new Date(startAt)) / 60000 : parseNumber(s?.duration);
      if (!startAt || !(minutes > 0)) {
        skipped++;
        continue;
      }
      const energy = parseNumber(s?.energy);
      rows.push({
        user_id: userId,
        type,
        start_at: startAt,
        end_at: endAt,
        value: Math.round(minutes * 10) / 10,
        unit: workoutKind(s?.unit ?? s?.value),
        energy_kcal: Number.isFinite(energy) ? Math.round(energy * 10) / 10 : null,
        source: String(s.source || ''),
      });
      continue;
    }
    const isDaily = type === 'steps' || type === 'energy' || type === 'exercise';
    let value = type === 'steps' ? parseCount(s?.value) : type === 'energy' || type === 'exercise' ? parseDecimal(s?.value) : parseNumber(s?.value);
    if (!startAt || !Number.isFinite(value)) {
      skipped++;
      continue;
    }
    if (type === 'weight') value = toKg(value, s.unit);
    if (type === 'energy' && /kj|joule/i.test(String(s.unit || ''))) value /= 4.184;
    // Steps / energy are one total per day ("Agrupar por Dia" in the
    // Shortcut). Each group's own start is just its first sample, which moves
    // between runs, so the row is pinned to the day's start and the source
    // blanked — re-sending a day then overwrites it instead of adding a row.
    rows.push({
      user_id: userId,
      type,
      start_at: isDaily ? saoPauloDayStart(startAt) : startAt,
      end_at: isDaily ? null : endAt,
      value: Math.round(value * 1000) / 1000,
      unit: type === 'weight' ? 'kg' : type === 'energy' ? 'kcal' : type === 'steps' ? 'steps' : type === 'exercise' ? 'min' : s.unit || null,
      source: isDaily ? '' : String(s.source || ''),
    });
  }

  // Same sample listed twice in one payload would make the upsert fail
  // ("cannot affect row a second time").
  let unique = [...new Map(rows.map((r) => [`${r.start_at}|${r.source}`, r])).values()];

  // A day's steps/energy only ever grow, but the Shortcut's rolling window
  // sees only part of its oldest day. Never let a smaller (partial) total
  // overwrite a bigger one already stored.
  if ((type === 'steps' || type === 'energy' || type === 'exercise') && unique.length) {
    const { data: existing, error: existingError } = await supabase
      .from('health_samples')
      .select('start_at, value')
      .eq('user_id', userId)
      .eq('type', type)
      .eq('source', '')
      .in('start_at', unique.map((r) => r.start_at));
    if (existingError) {
      res.status(500).json({ error: existingError.message });
      return;
    }
    const stored = new Map((existing || []).map((r) => [new Date(r.start_at).toISOString(), r.value]));
    unique = unique.filter((r) => !(stored.get(new Date(r.start_at).toISOString()) >= r.value));
  }

  try {
    for (let i = 0; i < unique.length; i += UPSERT_CHUNK) {
      const { error } = await supabase
        .from('health_samples')
        .upsert(unique.slice(i, i + UPSERT_CHUNK), { onConflict: 'user_id,type,start_at,source' });
      if (error) throw new Error(error.message);
    }
    res.status(200).json({ ok: true, saved: unique.length, skipped });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || 'Unknown error saving health samples.' });
  }
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDashboardState, saveHistorySnapshot } from './state/useDashboardState';
import { createSeedState } from './data/seedData';
import { useConfirm } from './components/ConfirmContext';
import { useHubspotTasks } from './hooks/useHubspotTasks';
import { useHubspotDealsWithoutTasks } from './hooks/useHubspotDealsWithoutTasks';
import { useCalendarEvents } from './hooks/useCalendarEvents';
import { useReminders } from './hooks/useReminders';
import { useNotionTasks } from './hooks/useNotionTasks';
import { useTickTickTasks } from './hooks/useTickTickTasks';
import { useUsdQuote } from './hooks/useUsdQuote';
import { useAppBadge } from './hooks/useAppBadge';
import { useHealthSamples } from './hooks/useHealthSamples';
import { activityDays } from './utils/activity';
import { dailyWeights, entryKeys, pendingEntryKeys, sleepNights } from './utils/health';
import { buildSaudeSummary } from './utils/saudeSummary';
import { computeAgenda, computeCounts, computeHabitGroup } from './utils/derived';
import { formatTodayLong, formatClock, syncRemindersShortcutUrl, currentWeekResetKey, lastNDateKeys, dateKeySaoPaulo } from './utils/format';
import Header from './components/Header';
import SummaryStrip from './components/SummaryStrip';
import HojeView from './views/HojeView';
import SaudeView from './views/SaudeView';
import VendasView from './views/VendasView';
import { useVendas } from './hooks/useVendas';
import { useInstagramSaved } from './hooks/useInstagramSaved';
import { useNotionBacklog } from './hooks/useNotionBacklog';
import { useNotionContent } from './hooks/useNotionContent';
import { usePhotoAlbums } from './hooks/usePhotoAlbums';
import { daysSince, STALE_AFTER_DAYS } from './utils/instagram';
import BacklogView from './views/BacklogView';
import styles from './App.module.css';

const CARD_BG = {
  hoje: '#fbf7f2',
  saude: '#f2f8f4',
  backlog: '#f6f1fb',
};

export default function DashboardApp({ userId, userEmail, onSignOut }) {
  const [state, dispatch, status, , retryLoad] = useDashboardState(userId);
  const hubspot = useHubspotTasks();
  const dealsWithoutTasks = useHubspotDealsWithoutTasks();
  const calendar = useCalendarEvents();
  const reminders = useReminders();
  const notion = useNotionTasks();
  const ticktick = useTickTickTasks();
  const usdQuote = useUsdQuote();
  // Read here (not in SaudeView) since the Saúde header strip shows it too.
  const weight = useHealthSamples('weight');
  // 35 days so the oldest of the 30 charted nights is complete.
  const sleep = useHealthSamples('sleep', 35);
  const nights = useMemo(() => sleepNights(sleep.samples), [sleep.samples]);
  // Exercício card: steps and active energy per day, plus workouts.
  const steps = useHealthSamples('steps', 35);
  const energy = useHealthSamples('energy', 35);
  const exercise = useHealthSamples('exercise', 35);
  const workouts = useHealthSamples('workout', 35);
  const activity = useMemo(
    () => ({
      days: activityDays(steps.samples, energy.samples, exercise.samples, workouts.samples),
      loading: steps.loading || energy.loading || exercise.loading || workouts.loading,
      error: steps.error || energy.error || exercise.error || workouts.error,
      hasData: steps.samples.length + energy.samples.length + exercise.samples.length + workouts.samples.length > 0,
    }),
    [steps.samples, energy.samples, exercise.samples, workouts.samples, steps.loading, energy.loading, exercise.loading, workouts.loading, steps.error, energy.error, exercise.error, workouts.error]
  );
  const weightDaily = useMemo(() => dailyWeights(weight.samples), [weight.samples]);
  // Every tab loads with the app (and again on "Atualizar tudo"), so nothing
  // waits for a tab to be opened. The backlog call starts after Hoje's Notion
  // call finishes: both build the same project index.
  const vendas = useVendas(90, true);
  const notionBacklog = useNotionBacklog(!notion.loading);
  const notionContent = useNotionContent(!notion.loading);
  const photoAlbums = usePhotoAlbums();
  // Saved Instagram posts (Backlog tab): small read, loaded with the app so the
  // tab can flag a stale count.
  const instagram = useInstagramSaved();
  const instagramAge = daysSince(instagram.imports.at(-1)?.day, dateKeySaoPaulo());
  const instagramStale = !instagram.loading && !instagram.error && instagramAge != null && instagramAge > STALE_AFTER_DAYS;
  const confirm = useConfirm();

  // Fires the Atalho, re-fetches the cache it just filled, and polls a few
  // more times afterward since coming back to this tab doesn't reliably
  // trigger a visibilitychange event on every OS/browser combo.
  const refreshReminders = reminders.refresh;
  const syncReminders = useCallback(() => {
    refreshReminders();
    window.location.href = syncRemindersShortcutUrl();
    // The Atalho loops once per reminder (format date + build dict) before
    // it can POST — with a few dozen+ reminders that loop alone can run
    // past 15s, so the old cutoff could stop polling before the webhook
    // write actually landed, leaving the dashboard stuck on stale data.
    [3000, 6000, 10000, 15000, 20000, 30000, 45000].forEach((delay) => setTimeout(refreshReminders, delay));
  }, [refreshReminders]);

  // Also catches the moment the round-trip to the Atalhos app returns here.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible') refreshReminders();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshReminders]);

  // Force a sync as soon as the dashboard opens, not just on manual clicks.
  // Gated by a localStorage timestamp (not just the ref below) because the
  // Atalho's x-success round-trip can land on a brand-new window/tab (seen
  // on Mac) — a fresh mount there would otherwise re-trigger this effect,
  // re-run the Atalho, and loop forever across new windows.
  const AUTO_SYNC_COOLDOWN_MS = 60000;
  const syncedOnLoadRef = useRef(false);
  useEffect(() => {
    if (syncedOnLoadRef.current) return;
    syncedOnLoadRef.current = true;
    const lastAutoSyncAt = Number(localStorage.getItem('reminders:lastAutoSyncAt') || 0);
    if (Date.now() - lastAutoSyncAt < AUTO_SYNC_COOLDOWN_MS) return;
    localStorage.setItem('reminders:lastAutoSyncAt', String(Date.now()));
    syncReminders();
  }, [syncReminders]);

  // ?forceReset=1 bypasses the "already done today" gate below — a one-off
  // manual trigger, not something meant to stay in a bookmark.
  const forceReset = new URLSearchParams(window.location.search).get('forceReset') === '1';

  // ?forceWeekReset=1 bypasses the "already done this week" gate below —
  // kept separate from forceReset so triggering it doesn't also re-ask the
  // daily Starting/Ending Day prompt (which would risk recapturing today's
  // progress baseline against an already-in-progress day).
  const forceWeekReset = new URLSearchParams(window.location.search).get('forceWeekReset') === '1';

  // ?clearHabitLog=1 wipes every day's habit marks once — a one-off manual
  // trigger, not something meant to stay in a bookmark.
  const clearHabitLog = new URLSearchParams(window.location.search).get('clearHabitLog') === '1';
  const clearedHabitLogRef = useRef(false);
  useEffect(() => {
    if (!clearHabitLog || clearedHabitLogRef.current || status !== 'ready') return;
    clearedHabitLogRef.current = true;
    dispatch({ type: 'CLEAR_HABITOS_LOG' });
  }, [clearHabitLog, status, dispatch]);

  // ?fixOpenState=1 applies the new Hábitos-collapsed/Meu-Dia-expanded
  // defaults to an already-saved session once — the seed defaults below only
  // cover brand-new state, not one that was hydrated from Supabase before
  // these defaults changed.
  const fixOpenState = new URLSearchParams(window.location.search).get('fixOpenState') === '1';
  const fixedOpenStateRef = useRef(false);
  useEffect(() => {
    if (!fixOpenState || fixedOpenStateRef.current || status !== 'ready') return;
    fixedOpenStateRef.current = true;
    dispatch({ type: 'SET_FLAG', key: 'habitosOpen', value: false });
    dispatch({ type: 'SET_FLAG', key: 'meuDiaOpen', value: true });
  }, [fixOpenState, status, dispatch]);

  // First load of the day only — ask before wiping Starting Day/Ending Day.
  // Saying no leaves them exactly as-is until tomorrow's prompt.
  //
  // dailyResetResolvedRef tracks whether this decision is settled yet — the
  // day-progress baseline capture below must not run until it is, otherwise
  // answering the prompt late (the user stepped away) locks in a baseline
  // computed against the stale pre-reset counts instead of the real ones.
  const askedRef = useRef(false);
  const dailyResetResolvedRef = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || askedRef.current) return;
    const todayKey = new Date().toDateString();
    if (!forceReset && state.lastResetDate === todayKey) {
      dailyResetResolvedRef.current = true;
      return;
    }
    askedRef.current = true;
    (async () => {
      const reset = await confirm('Reiniciar as checklists "Starting Day", "Durante o Dia" e "Ending Day" de hoje?', 'Reiniciar', 'Deixar como está');
      dispatch({ type: 'APPLY_DAILY_RESET', reset });
      dailyResetResolvedRef.current = true;
    })();
  }, [status, state.lastResetDate, confirm, dispatch, forceReset]);

  // First load on or after Friday — ask before wiping "Ending Week".
  // Saying no leaves it as-is until next week's prompt.
  const weekAskedRef = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || weekAskedRef.current) return;
    const weekKey = currentWeekResetKey();
    if (!forceWeekReset && state.lastWeekResetDate === weekKey) return;
    weekAskedRef.current = true;
    (async () => {
      const reset = await confirm('Reiniciar a checklist "Ending Week" desta semana?', 'Reiniciar', 'Deixar como está');
      dispatch({ type: 'APPLY_WEEK_RESET', reset, key: weekKey });
    })();
  }, [status, state.lastWeekResetDate, confirm, dispatch, forceWeekReset]);

  const anyLoading =
    status !== 'ready' ||
    hubspot.loading ||
    dealsWithoutTasks.loading ||
    calendar.loading ||
    reminders.loading ||
    notion.loading ||
    ticktick.loading;

  // "Carregando informações..." stays on while any tab is (re)loading.
  const syncing =
    anyLoading ||
    vendas.loading ||
    vendas.refreshing ||
    notionBacklog.loading ||
    notionBacklog.refreshing ||
    notionContent.loading ||
    notionContent.refreshing ||
    instagram.loading ||
    instagram.refreshing ||
    photoAlbums.loading ||
    photoAlbums.refreshing;

  const agenda = computeAgenda(state, calendar);
  const habitDays = lastNDateKeys(7);
  const habitTracker = {
    days: habitDays,
    bons: computeHabitGroup(state.habitosBons, state.habitosLog, habitDays),
    ruins: computeHabitGroup(state.habitosRuins, state.habitosLog, habitDays),
  };
  const counts = computeCounts(
    state,
    hubspot.vencidas + hubspot.hoje + dealsWithoutTasks.total,
    reminders.total,
    notion.total,
    ticktick.total
  );
  // Hábitos: own header card (not part of Geral): what is still open today and the share already marked.
  const habitosPend = habitTracker.bons.pend + habitTracker.ruins.pend;
  const habitosTotal = habitTracker.bons.total + habitTracker.ruins.total;
  const habitos = {
    pend: habitosPend,
    total: habitosTotal,
    percent: habitosTotal ? Math.round(((habitosTotal - habitosPend) / habitosTotal) * 100) : 0,
  };
  useAppBadge(counts.geralTotal);

  // Geral and the progress bar stay frozen at their last stable values while
  // any source is still loading, instead of jumping around as each source
  // resolves at its own pace — they snap to the real total in one move once
  // everything has finished. Other individual tiles (Starting Day, HubSpot,
  // etc.) keep updating live; this only covers the consolidated numbers.
  const [displayGeralTotal, setDisplayGeralTotal] = useState(counts.geralTotal);
  useEffect(() => {
    if (!anyLoading) setDisplayGeralTotal(counts.geralTotal);
  }, [anyLoading, counts.geralTotal]);

  // Freezes today's starting workload the first time every source has
  // finished its first load AND at least 16s have passed since mount —
  // /api/reminders resolves fast regardless of freshness, but the
  // sync-on-load Atalho round-trip (see syncReminders) only lands via its
  // own polling through 15s, so waiting on loading flags alone captures a
  // stale Reminders count. A source that's still genuinely loading (e.g.
  // Notion's multi-database query) keeps blocking past that 16s floor —
  // only the 30s ceiling below overrides a source stuck for real.
  const MIN_WAIT_MS = 16000;
  const MAX_WAIT_MS = 30000;
  const allSourcesLoaded =
    status === 'ready' && !hubspot.loading && !dealsWithoutTasks.loading && !reminders.loading && !notion.loading && !ticktick.loading;
  const baselineCapturedRef = useRef(false);
  const geralTotalRef = useRef(counts.geralTotal);
  geralTotalRef.current = counts.geralTotal;
  const mountedAtRef = useRef(Date.now());

  const captureBaseline = useCallback(() => {
    if (baselineCapturedRef.current) return;
    baselineCapturedRef.current = true;
    const todayKey = new Date().toDateString();
    if (!forceReset && state.dayProgressDate === todayKey) return;
    dispatch({ type: 'SET_DAY_PROGRESS_BASELINE', date: todayKey, baseline: geralTotalRef.current });
  }, [state.dayProgressDate, dispatch, forceReset]);

  useEffect(() => {
    if (baselineCapturedRef.current) return undefined;
    let interval;
    const check = () => {
      if (!dailyResetResolvedRef.current) return;
      const elapsed = Date.now() - mountedAtRef.current;
      if ((allSourcesLoaded && elapsed >= MIN_WAIT_MS) || elapsed >= MAX_WAIT_MS) {
        captureBaseline();
        clearInterval(interval);
      }
    };
    check();
    interval = setInterval(check, 1000);
    return () => clearInterval(interval);
  }, [allSourcesLoaded, captureBaseline]);

  const dayProgressBaseline = state.dayProgressDate === new Date().toDateString() ? state.dayProgressBaseline : 0;
  const dayProgressDone = Math.max(0, dayProgressBaseline - displayGeralTotal);
  const dayProgressPercent =
    dayProgressBaseline > 0 ? Math.max(0, Math.min(100, Math.round((dayProgressDone / dayProgressBaseline) * 100))) : 0;
  const summaryCounts = { ...counts, geralTotal: displayGeralTotal };
  const iahPending = pendingEntryKeys(entryKeys(), state.iahLog, state.iahSkip).length;
  const qualityPending = pendingEntryKeys(entryKeys(), state.qualityLog, state.qualitySkip).length;
  const weightByDay = Object.fromEntries(weightDaily.map((d) => [d.key, d.value]));
  const nightByDay = Object.fromEntries([...nights.keys()].map((key) => [key, true]));
  const weightPending = pendingEntryKeys(entryKeys(), weightByDay, state.weightSkip).length;
  const schedulePending = pendingEntryKeys(entryKeys(), nightByDay, state.scheduleSkip).length;
  const sleepPending = pendingEntryKeys(entryKeys(), nightByDay, state.sleepSkip).length;
  const saudeSummary = buildSaudeSummary({
    weightDaily,
    weightPending,
    schedulePending,
    sleepPending,
    weightLatest: weight.samples.at(-1)?.value ?? null,
    iahLog: state.iahLog,
    iahPending,
    qualityLog: state.qualityLog,
    qualityPending,
    nights,
    activityDays: activity.days,
    habitosLog: state.habitosLog,
    habitIds: [...state.habitosBons, ...state.habitosRuins].map((h) => h.id),
  });
  const entryPending = iahPending + qualityPending + weightPending + schedulePending + sleepPending;

  const todayLong = formatTodayLong();
  // Only moves on dashboard open and "Atualizar tudo" — individual panel
  // refreshes (e.g. the USD quote's hourly auto-refresh) re-render the app
  // but must not bump this timestamp.
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const updatedAt = formatClock(refreshedAt);

  // Manual JSON snapshot of the full saved state — a backup independent of
  // Supabase, since the free tier doesn't include point-in-time recovery.
  const handleExportData = useCallback(() => {
    const filename = `${dateKeySaoPaulo()} Cockpit Produtividade ${userEmail}.json`;
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [state, userEmail]);

  // Restores a JSON exported by "Exportar dados". The current state is
  // snapshotted to the history table first (best-effort), and the file is
  // checked to look like a dashboard export before anything is replaced.
  const handleImportData = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      let imported;
      try {
        imported = JSON.parse(await file.text());
      } catch {
        await confirm('Esse arquivo não é um JSON válido. Nada foi alterado.', 'OK', 'Fechar');
        return;
      }
      const looksValid =
        imported && typeof imported === 'object' && ['manha', 'noite', 'semana'].every((k) => Array.isArray(imported[k]));
      if (!looksValid) {
        await confirm('Esse arquivo não parece um backup do dashboard. Nada foi alterado.', 'OK', 'Fechar');
        return;
      }
      const ok = await confirm(
        `Substituir TODOS os dados atuais pelo backup "${file.name}"?\n` +
          `Backup: ${imported.manha.length} itens no Starting Day, ${imported.noite.length} no Ending Day, ${imported.semana.length} no Ending Week.\n` +
          `Atual: ${state.manha.length}, ${state.noite.length} e ${state.semana.length}. Uma cópia do estado atual é guardada antes.`,
        'Substituir',
        'Cancelar'
      );
      if (!ok) return;
      await saveHistorySnapshot(userId, state, 'before-import');
      dispatch({ type: 'HYDRATE', state: { ...createSeedState(), ...imported, agendaDay: 'hoje' } });
    };
    input.click();
  }, [state, userId, confirm, dispatch]);

  // Manual equivalent of today's first-load flow (see the daily-reset effect
  // above): asks to reset Starting Day/Ending Day, then re-freezes the
  // day-progress baseline against the current total. Dispatched directly
  // instead of reloading with ?forceReset=1 since everything's already
  // loaded by the time the user reaches this menu — no need to wait out the
  // 16-30s source-loading window that a fresh page load has to.
  const handleResetDay = useCallback(async () => {
    const reset = await confirm('Reiniciar as checklists "Starting Day", "Durante o Dia" e "Ending Day" de hoje?', 'Reiniciar', 'Deixar como está');
    dispatch({ type: 'APPLY_DAILY_RESET', reset });
    dispatch({ type: 'SET_DAY_PROGRESS_BASELINE', date: new Date().toDateString(), baseline: counts.geralTotal });
  }, [confirm, dispatch, counts.geralTotal]);

  if (status === 'error') {
    return (
      <div className={styles.card} style={{ background: CARD_BG.hoje }}>
        <div className={styles.loading}>
          Não consegui carregar seus dados salvos. Nada foi alterado nem sobrescrito.
          <div style={{ marginTop: 12 }}>
            <button type="button" onClick={retryLoad}>
              Tentar de novo
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'loading') {
    return (
      <div className={styles.card} style={{ background: CARD_BG.hoje }}>
        <div className={styles.loading}>Carregando seus dados...</div>
      </div>
    );
  }

  return (
    <div className={styles.card} style={{ background: CARD_BG[state.page] }}>
      <Header
        page={state.page}
        todayLong={todayLong}
        updatedAt={updatedAt}
        loading={syncing}
        refreshError={vendas.error && vendas.data ? `Funil não atualizou (${String(vendas.error).slice(0, 80)}): use o ↻ do Funil` : ''}
        userEmail={userEmail}
        onGoPage={(page) => dispatch({ type: 'GO_PAGE', page })}
        saudePending={entryPending}
        backlogStale={instagramStale}
        onRefreshAll={() => {
          setRefreshedAt(Date.now());
          dispatch({ type: 'REFRESH_ALL' });
          // The HubSpot search API is rate-limited per second. The Funil photo is
          // the heaviest (many pages of searches) and the one that matters most,
          // so it goes first, alone; the two HubSpot cards start when it is done.
          vendas.refresh().finally(() => Promise.allSettled([hubspot.refresh(), dealsWithoutTasks.refresh()]));
          calendar.refresh();
          syncReminders();
          notion.refresh().finally(() => {
            notionBacklog.refresh();
            notionContent.refresh();
          });
          ticktick.refresh();
          usdQuote.refresh();
          weight.refresh();
          sleep.refresh();
          steps.refresh();
          energy.refresh();
          exercise.refresh();
          workouts.refresh();
          instagram.refresh();
          photoAlbums.refresh();
        }}
        onSignOut={onSignOut}
        onExportData={handleExportData}
        onImportData={handleImportData}
        onResetDay={handleResetDay}
        badgeCount={counts.geralTotal}
        usd={usdQuote}
      />

      <SummaryStrip
        page={state.page}
        counts={summaryCounts}
        saude={saudeSummary}
        lists={{
          lembretesTotal: reminders.total,
          ticktickTotal: ticktick.total,
          notionTotal: notion.total,
        }}
        dayProgressPercent={dayProgressPercent}
        habitos={habitos}
      />

      {state.page === 'hoje' && (
        <HojeView
          state={state}
          dispatch={dispatch}
          agenda={agenda}
          counts={counts}
          hubspot={hubspot}
          dealsWithoutTasks={dealsWithoutTasks}
          calendar={calendar}
          reminders={reminders}
          onSyncReminders={syncReminders}
          notion={notion}
          ticktick={ticktick}
          habitTracker={habitTracker}
        />
      )}
      {state.page === 'vendas' && <VendasView vendas={vendas} />}
      {state.page === 'saude' && (
        <SaudeView state={state} dispatch={dispatch} weight={weight} sleep={sleep} nights={nights} activity={activity} habitTracker={habitTracker} />
      )}
      {state.page === 'backlog' && <BacklogView state={state} dispatch={dispatch} instagram={instagram} notionBacklog={notionBacklog} notionContent={notionContent} photoAlbums={photoAlbums} />}
    </div>
  );
}

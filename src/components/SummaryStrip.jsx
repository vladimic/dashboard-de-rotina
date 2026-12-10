import { useEffect, useState } from 'react';
import styles from './SummaryStrip.module.css';
import { TREND_UI } from '../utils/health';

// One Saúde header tile, two lines: title and today's value, then the 7 and
// 30-day chips — arrow (green when moving the good way for that metric) and
// that window's average; the first chip is always 7 days, the second 30.
function MetricTile({ metric }) {
  return (
    <div className={`${styles.card} ${styles.saudeCard} ${styles.metric}`}>
      <div className={styles.metricTop}>
        <div className={styles.cardTitle} data-tip={metric.tip} data-tip-align={metric.tipAlign}>
          {metric.title}
          {metric.pending > 0 && (
            <span className={styles.pendingDot} title={`${metric.pending} dia(s) sem registro nos últimos 35 — preencha pelo lápis do card`} />
          )}
        </div>
        <div className={styles.cardValue}>
          {metric.value ?? '–'}
          {metric.value != null && metric.unit && <span className={styles.cardSuffix}>{metric.unit}</span>}
        </div>
      </div>
      <div className={styles.metricTrends}>
        {metric.trends.map((t) => (
          <span
            key={t.days}
            className={styles.metricTrend}
            data-tone={!t.direction || t.direction === 'stable' ? 'flat' : t.direction === metric.good ? 'good' : 'bad'}
            data-tip={t.tip}
            data-tip-align={metric.tipAlign}
          >
            <b>{t.direction ? TREND_UI[t.direction].symbol : '–'}</b>
            {t.label ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}

// Minutes since midnight in São Paulo (the amber alerts of Marcos follow it).
function minutesNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value || 0);
  return get('hour') * 60 + get('minute');
}

const hm = (min) => `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;

// Round % ring (same look in Tarefas and Hábitos).
function Ring({ percent }) {
  return (
    <div className={styles.ring} style={{ background: `conic-gradient(#8fd9b6 ${percent * 3.6}deg, rgba(255,255,255,0.18) 0deg)` }}>
      <div className={styles.ringInner}>{percent}%</div>
    </div>
  );
}

// Header of the Hoje page: three big cards.
//  Tarefas — the day's mandatory work (Lembretes + Notion + HubSpot) and its progress ring.
//  Marcos  — simple checks (Starting, Ending, TickTick), each on its own; a check
//            still open turns amber after its hour (Starting 10h, Ending 17h30).
//  Hábitos — what is still open today and the share already marked (not in Tarefas).
export default function SummaryStrip({ page, counts, saude, lists, dayProgressPercent, habitos }) {
  const isSaude = page === 'saude';
  const [now, setNow] = useState(() => minutesNow());
  useEffect(() => {
    const id = setInterval(() => setNow(minutesNow()), 60000);
    return () => clearInterval(id);
  }, []);

  const marcos = [
    { key: 'starting', label: 'Starting', n: counts.manhaPend, total: counts.manhaTotal, alertFrom: 10 * 60 },
    { key: 'ending', label: 'Ending', n: counts.endingPend, total: counts.noiteTotal + counts.diaTotal, alertFrom: 17 * 60 + 30 },
    { key: 'ticktick', label: 'TickTick', n: lists.ticktickTotal, total: null, alertFrom: null },
  ].map((m) => ({ ...m, state: m.n === 0 ? 'done' : m.alertFrom != null && now >= m.alertFrom ? 'warn' : 'pending' }));
  const marcosState = marcos.every((m) => m.state === 'done') ? 'done' : marcos.some((m) => m.state === 'warn') ? 'warn' : 'pending';

  return (
    <div className={styles.strip} data-page={page}>
      <div className={styles.hojeGroup} data-dim={isSaude}>
        <div className={styles.kpiScroll}>
          <div className={`${styles.bigCard} ${styles.tarefasCard}`} title="Tarefas obrigatórias do dia: Lembretes + Notion + HubSpot">
            <div className={styles.bigTop}>
              <span className={styles.bigTitle}>Tarefas</span>
              <span className={styles.bigNum}>{counts.geralTotal}</span>
              <Ring percent={dayProgressPercent} />
            </div>
            <div className={styles.bigDetail}>
              Lembretes <b>{lists.lembretesTotal}</b> · Notion <b>{lists.notionTotal}</b> · HubSpot <b>{counts.hubspotTotal}</b>
            </div>
          </div>

          <div className={`${styles.bigCard} ${styles.marcosCard}`} data-state={marcosState}>
            <div className={styles.bigTop}>
              <span className={`${styles.bigTitle} ${styles.marcosTitle}`}>Marcos</span>
            </div>
            <div className={styles.chips}>
              {marcos.map((m) => (
                <span
                  key={m.key}
                  className={styles.chip}
                  data-state={m.state}
                  title={
                    m.n === 0
                      ? `${m.label}: tudo feito`
                      : `${m.label}: ${m.n}${m.total ? ` de ${m.total}` : ''} pendente(s)${m.state === 'warn' ? ` — já passou das ${hm(m.alertFrom)}` : ''}`
                  }
                >
                  {m.state === 'done' ? '✓ ' : m.state === 'warn' ? '⚠ ' : ''}
                  {m.label}
                  {m.n > 0 && <b> {m.n}</b>}
                </span>
              ))}
            </div>
          </div>

          <div className={`${styles.bigCard} ${styles.habitosCard}`} title={`Hábitos de hoje: ${habitos.total - habitos.pend} de ${habitos.total} marcados, ${habitos.pend} abertos`}>
            <div className={styles.bigTop}>
              <span className={styles.bigTitle}>Hábitos</span>
              <span className={styles.bigNum}>{habitos.pend}</span>
              <Ring percent={habitos.percent} />
            </div>
            <div className={styles.bigDetail}>
              <b>{habitos.total - habitos.pend}</b> de <b>{habitos.total}</b> marcados
            </div>
          </div>
        </div>
      </div>

      <div className={styles.saudeGroup}>
        {saude.map((m) => (
          <MetricTile key={m.id} metric={m} />
        ))}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import VendasChart from '../components/vendas/VendasChart';
import VendasTable from '../components/vendas/VendasTable';
import { buildFunnel, HOT_STACK_BASE_FIRST, stackRows } from '../utils/vendas';
import { formatClock } from '../utils/format';
import styles from './VendasView.module.css';
import cardStyles from '../components/vendas/Vendas.module.css';

const PERIODS = [7, 30, 90];
const MODES = [
  { key: 'qty', label: 'Qtd' },
  { key: 'pct', label: '%' },
];

// One funnel: the chart (2/3) and its table (1/3).
function Funnel({ title, group, data, period, onPeriod, mode, onMode, onRefresh, refreshing, error }) {
  const { rows, points } = buildFunnel(data, group, period);
  // The hot chart, its legend and the table list the stages in the same order (top of the stack first).
  const chartRows = group === 'hot' ? stackRows(rows, HOT_STACK_BASE_FIRST) : rows;
  return (
    <div className={styles.row}>
      <div className={cardStyles.card}>
        <div className={cardStyles.head}>
          <span className={cardStyles.title}>
            <b>{title}</b> · deals por estágio
          </span>
          <div className={cardStyles.legend}>
            {chartRows.map((s) => (
              <span key={s.id}>
                <i className={cardStyles.dot} style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          </div>
          <div className={cardStyles.headRight}>
            <div className={cardStyles.pills}>
              {MODES.map((m) => (
                <button key={m.key} type="button" className={cardStyles.pill} data-on={mode === m.key} onClick={() => onMode(m.key)} title={m.key === 'qty' ? 'Quantidade de deals' : 'Percentual de cada estágio no funil (fecha em 100%)'}>
                  {m.label}
                </button>
              ))}
            </div>
            <div className={cardStyles.pills}>
            {PERIODS.map((d) => (
              <button key={d} type="button" className={cardStyles.pill} data-on={period === d} onClick={() => onPeriod(d)}>
                {d}d
              </button>
            ))}
            </div>
          </div>
        </div>
        <VendasChart rows={chartRows} points={points} mode={mode} />
      </div>
      <div className={cardStyles.card}>
        <div className={cardStyles.head}>
          <span className={cardStyles.title}>{title} · hoje por estágio</span>
          <span className={cardStyles.refreshBox}>
            {data.takenAt && <span className={cardStyles.updated}>{formatClock(data.takenAt)}</span>}
            <button type="button" className={cardStyles.refresh} data-busy={refreshing} data-error={Boolean(error)} onClick={onRefresh} disabled={refreshing} title={error ? `Falhou: ${error}` : 'Atualizar: tira uma nova foto do funil agora'} aria-label="Atualizar o funil">
              ↻
            </button>
          </span>
        </div>
        <VendasTable rows={chartRows} />
      </div>
    </div>
  );
}

// Vendas tab: a daily photo of the HubSpot funnel — hot (8 stages) above,
// cold (Remarketing, Morno, Frio) below, each with its chart and table.
export default function VendasView({ vendas }) {
  const { data, loading, refreshing, error, refresh } = vendas;
  const [period, setPeriod] = useState(90);
  const [mode, setMode] = useState('qty');

  // Fill the screen under the header: the two funnels split what is left.
  const stackRef = useRef(null);
  const [height, setHeight] = useState(null);
  useEffect(() => {
    const fit = () => {
      const top = stackRef.current?.getBoundingClientRect().top;
      if (top != null) setHeight(Math.max(560, window.innerHeight - top - 14));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [loading, error]);

  if (error && !data) return <div className={cardStyles.card}><div className={cardStyles.error}>Não deu pra carregar o funil: {error}</div></div>;
  if (loading || !data) return <div className={cardStyles.card}><div className={cardStyles.empty}>Carregando o funil…</div></div>;

  return (
    <div className={styles.stack} ref={stackRef} style={height ? { height } : undefined}>
      <Funnel title="Funil quente" group="hot" data={data} period={period} onPeriod={setPeriod} mode={mode} onMode={setMode} onRefresh={refresh} refreshing={refreshing} error={error} />
      <Funnel title="Funil frio" group="cold" data={data} period={period} onPeriod={setPeriod} mode={mode} onMode={setMode} onRefresh={refresh} refreshing={refreshing} error={error} />
    </div>
  );
}

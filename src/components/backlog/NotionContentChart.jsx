import { useState } from 'react';
import ChangeBadge from '../vendas/ChangeBadge';
import VendasChart from '../vendas/VendasChart';
import { dateKeySaoPaulo } from '../../utils/format';
import { buildContentSeries } from '../../utils/notionContent';
import vendas from '../vendas/Vendas.module.css';
import styles from './NotionContentChart.module.css';

const PERIODS = [7, 30, 90];

// Backlog tab, top of the Conteúdo Digital column: a daily photo of how many
// ideas sit in each Status, stacked by date. The photos start the day the
// history was turned on (Notion keeps no status history of its own).
export default function NotionContentChart({ content }) {
  const { data, loading, error } = content;
  const [period, setPeriod] = useState(90);
  const statuses = data?.statuses || [];
  const { rows, points } = buildContentSeries(statuses, data?.history, dateKeySaoPaulo(), period);
  return (
    <div className={`${vendas.card} ${styles.card}`}>
      <div className={vendas.head}>
        <span className={vendas.title}>
          <b>Conteúdo Digital - Itens por Status</b>
        </span>
        <div className={vendas.headRight}>
          <ChangeBadge points={points} period={period} neutral />
          <div className={vendas.pills}>
            {PERIODS.map((d) => (
              <button key={d} type="button" className={vendas.pill} data-on={period === d} onClick={() => setPeriod(d)}>
                {d}d
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className={styles.legend}>
        {rows.map((s) => (
          <span key={s.id}>
            <i className={vendas.dot} style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      {loading && !data ? (
        <div className={vendas.empty}>Carregando…</div>
      ) : error && !data ? (
        <div className={vendas.error}>Não deu pra carregar o Conteúdo Digital: {error}</div>
      ) : statuses.length === 0 ? (
        <div className={vendas.empty}>Nenhum item no Conteúdo Digital.</div>
      ) : points.length === 0 ? (
        <div className={vendas.empty}>Sem histórico ainda: a primeira foto é tirada ao carregar.</div>
      ) : (
        <VendasChart rows={rows} points={points} refined />
      )}
    </div>
  );
}

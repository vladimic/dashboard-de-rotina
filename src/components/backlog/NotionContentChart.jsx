import { useState } from 'react';
import ChangeBadge from '../vendas/ChangeBadge';
import VendasChart from '../vendas/VendasChart';
import { dateKeySaoPaulo } from '../../utils/format';
import { buildContentSeries } from '../../utils/notionContent';
import vendas from '../vendas/Vendas.module.css';
import styles from './NotionContentChart.module.css';

const PERIODS = [7, 30, 90];

// Backlog tab, top of the Conteúdo Digital column: the ideas created up to each
// day, stacked by Status (the status each one has today).
export default function NotionContentChart({ content }) {
  const { data, loading, error } = content;
  const [period, setPeriod] = useState(30);
  const statuses = data?.statuses || [];
  const { rows, points } = buildContentSeries(statuses, dateKeySaoPaulo(), period);
  return (
    <div className={`${vendas.card} ${styles.card}`}>
      <div className={`${vendas.head} ${styles.headWrap}`}>
        <span className={vendas.title} title="Itens criados até cada dia, divididos pelo status que têm hoje (o Notion não guarda o histórico de status)">
          <b>Conteúdo Digital - Itens por Status</b>
        </span>
        <div className={vendas.legend}>
          {rows.map((s) => (
            <span key={s.id}>
              <i className={vendas.dot} style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
        <div className={vendas.headRight}>
          <ChangeBadge points={points} period={period} />
          <div className={vendas.pills}>
            {PERIODS.map((d) => (
              <button key={d} type="button" className={vendas.pill} data-on={period === d} onClick={() => setPeriod(d)}>
                {d}d
              </button>
            ))}
          </div>
        </div>
      </div>
      {loading && !data ? (
        <div className={vendas.empty}>Carregando…</div>
      ) : error && !data ? (
        <div className={vendas.error}>Não deu pra carregar o Conteúdo Digital: {error}</div>
      ) : statuses.length === 0 ? (
        <div className={vendas.empty}>Nenhum item no Conteúdo Digital.</div>
      ) : (
        <VendasChart rows={rows} points={points} refined />
      )}
      <div className={styles.note}>itens criados até o dia, pelo status de hoje</div>
    </div>
  );
}

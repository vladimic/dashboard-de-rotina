import { useElementSize } from '../../hooks/useElementSize';
import vendas from '../vendas/Vendas.module.css';
import styles from './NotionContentChart.module.css';

// One color per Responsável (same palette as the table).
const OWNER_COLORS = { Vladi: '#5a9bd5', Ada: '#e08a3c', Edite: '#d26d8a' };
const NO_OWNER_COLOR = '#b9aec2';
const ownerColor = (name) => OWNER_COLORS[name] || NO_OWNER_COLOR;

const L = 104; // room for the status names
const R = 34; // room for the total at the end of each bar

// Horizontal stacked bars: one per Status of the Conteúdo Digital database (in
// Notion's order), split by Responsável, with the count inside each piece and
// the status total at the end.
function Bars({ statuses, owners }) {
  const [ref, { w: W, h: H }] = useElementSize();
  let body = null;
  if (W > 0 && H > 0 && statuses.length > 0) {
    const max = Math.max(...statuses.map((s) => s.total), 1);
    const rh = H / statuses.length;
    const bh = Math.min(20, rh * 0.62);
    const scale = (W - L - R) / max;
    body = (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className={styles.svg} role="img">
        {statuses.map((s, i) => {
          const y = i * rh + (rh - bh) / 2;
          let x = L;
          return (
            <g key={s.name}>
              <text x={L - 8} y={y + bh / 2 + 4} textAnchor="end" className={styles.cat}>
                {s.name}
              </text>
              {owners.map((o) => {
                const n = s.byOwner?.[o] || 0;
                if (!n) return null;
                const w = n * scale;
                const px = x;
                x += w;
                return (
                  <g key={o}>
                    <title>{`${s.name} · ${o}: ${n}`}</title>
                    <rect x={px} y={y} width={w} height={bh} fill={ownerColor(o)} />
                    {w >= 16 && (
                      <text x={px + w / 2} y={y + bh / 2 + 4} textAnchor="middle" className={styles.val}>
                        {n}
                      </text>
                    )}
                  </g>
                );
              })}
              <text x={Math.max(x, L) + 6} y={y + bh / 2 + 4} className={styles.total}>
                {s.total}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }
  return (
    <div className={vendas.chartBox} ref={ref}>
      {body}
    </div>
  );
}

// Backlog tab, top of the Conteúdo Digital column: how many ideas sit in each
// Status and who is responsible for them.
export default function NotionContentChart({ content }) {
  const { data, loading, error } = content;
  const statuses = data?.statuses || [];
  const owners = data?.owners || [];
  return (
    <div className={`${vendas.card} ${styles.card}`}>
      <div className={`${vendas.head} ${styles.headWrap}`}>
        <span className={vendas.title}>
          <b>Conteúdo Digital - Itens por Status</b>
        </span>
        <div className={vendas.legend}>
          {owners.map((o) => (
            <span key={o}>
              <i className={vendas.dot} style={{ background: ownerColor(o) }} />
              {o}
            </span>
          ))}
        </div>
      </div>
      {loading && !data ? (
        <div className={vendas.empty}>Carregando…</div>
      ) : error && !data ? (
        <div className={vendas.error}>Não deu pra carregar o Conteúdo Digital: {error}</div>
      ) : statuses.length === 0 ? (
        <div className={vendas.empty}>Nenhum item no Conteúdo Digital.</div>
      ) : (
        <Bars statuses={statuses} owners={owners} />
      )}
    </div>
  );
}

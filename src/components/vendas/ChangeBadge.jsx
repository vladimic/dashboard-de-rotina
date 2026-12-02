import { totalChange } from '../../utils/vendas';
import styles from './Vendas.module.css';

const fmt = (n) => Math.abs(n).toLocaleString('pt-BR');

// "−2.919 (−28%) em 30d": the total's change over the chart's period.
export default function ChangeBadge({ points, period, neutral = false }) {
  const c = totalChange(points);
  if (!c) return null;
  const sign = c.diff > 0 ? '+' : c.diff < 0 ? '−' : '';
  const pct = c.pct == null ? '' : ` (${sign}${Math.abs(Math.round(c.pct))}%)`;
  return (
    <span className={styles.change} data-tone={neutral || c.diff === 0 ? 'flat' : c.diff < 0 ? 'good' : 'bad'} title={`Variação do total nos últimos ${period} dias`}>
      {c.diff === 0 ? '0' : `${sign}${fmt(c.diff)}`}
      {pct} em {period}d
    </span>
  );
}

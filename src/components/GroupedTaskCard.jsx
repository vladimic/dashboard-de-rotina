import { useEffect, useRef, useState } from 'react';
import styles from './HubSpotCard.module.css';

const OVERDUE_COLOR = '#b5546b';

function stageLabelStyle(projectLabel) {
  return projectLabel === 'Vencidos' ? { color: OVERDUE_COLOR } : undefined;
}

function TaskRow({ task }) {
  const textStyle = task.overdue ? { color: OVERDUE_COLOR } : undefined;
  return (
    <div className={styles.row}>
      <div className={styles.dot} />
      {task.link ? (
        <a href={task.link} className={styles.label}>
          <div className={styles.dealName} style={textStyle}>{task.label}</div>
        </a>
      ) : (
        <div className={styles.label}>
          <div className={styles.dealName} style={textStyle}>{task.label}</div>
        </div>
      )}
    </div>
  );
}

export default function GroupedTaskCard({
  appName,
  appNameColor,
  groups,
  total,
  loading,
  error,
  onRefresh,
  updatedLabel,
  extraLink,
  webLink,
}) {
  const [collapsed, setCollapsed] = useState({});
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed[g.projectLabel]);

  // Start retracted on first load, and re-retract if the actual set of
  // groups changes (e.g. a stage empties out or a new one appears). A
  // background refresh that returns the same set of labels — which happens
  // often, since reminders re-fetch several times per sync — gets a new
  // `groups` array reference but shouldn't fight the user's manual
  // expand/collapse choices.
  const prevLabelsRef = useRef(null);
  useEffect(() => {
    const labels = groups.map((g) => g.projectLabel).sort().join('|');
    if (labels === prevLabelsRef.current) return;
    prevLabelsRef.current = labels;
    setCollapsed(Object.fromEntries(groups.map((g) => [g.projectLabel, true])));
  }, [groups]);

  function toggleGroup(projectLabel) {
    setCollapsed((c) => ({ ...c, [projectLabel]: !c[projectLabel] }));
  }

  function toggleAll() {
    if (allCollapsed) {
      setCollapsed({});
    } else {
      setCollapsed(Object.fromEntries(groups.map((g) => [g.projectLabel, true])));
    }
  }

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <div className={styles.title} style={{ color: appNameColor }}>
          {appName}
        </div>
        <div className={styles.headerRight}>
          {extraLink && (
            <a href={extraLink.href} className={styles.extraLink} title={extraLink.title}>
              {extraLink.label}
            </a>
          )}
          {webLink && (
            <a href={webLink.href} target="_blank" rel="noreferrer" className={styles.extraLink} title={webLink.title} aria-label={webLink.title}>
              ↗
            </a>
          )}
          {groups.length > 0 && (
            <div
              className={styles.groupToggleIcon}
              onClick={toggleAll}
              title={allCollapsed ? 'Expandir tudo' : 'Recolher tudo'}
            >
              {allCollapsed ? '⊞' : '⊟'}
            </div>
          )}
          <div className={styles.count} style={{ color: appNameColor }}>
            {total}
          </div>
          <div className={styles.refresh} onClick={onRefresh} title={`atualizado às ${updatedLabel}`}>
            ⟳
          </div>
        </div>
      </div>

      {error && <div className={styles.error}>Não deu pra carregar: {error}</div>}
      {!error && loading && groups.length === 0 && <div className={styles.empty}>Carregando tarefas...</div>}
      {!error && !loading && groups.length === 0 && <div className={styles.empty}>Nenhuma tarefa vencida ou de hoje.</div>}

      {groups.map((group) => {
        const isCollapsed = !!collapsed[group.projectLabel];
        return (
          <div key={group.projectLabel} className={styles.group}>
            <div className={styles.stageLabel} onClick={() => toggleGroup(group.projectLabel)}>
              <span style={stageLabelStyle(group.projectLabel)}>
                {group.projectLabel} ({group.tasks.length})
              </span>
              <span className={styles.chevron}>{isCollapsed ? '▸' : '▾'}</span>
            </div>
            {!isCollapsed && group.tasks.map((task) => <TaskRow key={task.id} task={task} />)}
          </div>
        );
      })}
    </div>
  );
}

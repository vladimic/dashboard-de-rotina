import InstagramSaved from '../components/backlog/InstagramSaved';
import NotionBacklog from '../components/backlog/NotionBacklog';
import NotionContent from '../components/backlog/NotionContent';
import NotionContentChart from '../components/backlog/NotionContentChart';
import PhotoHistory from '../components/backlog/PhotoHistory';
import PhotoAlbums from '../components/backlog/PhotoAlbums';
import styles from './BacklogView.module.css';

// Three columns: Fotos (daily chart, then the albums); Instagram (chart, the
// table by collection, then the Notion open activities); Conteúdo Digital (its
// chart, then its table).
export default function BacklogView({ state, dispatch, instagram, notionBacklog, notionContent, photoAlbums }) {
  return (
    <div className={styles.trio}>
      <div className={styles.col}>
        <PhotoHistory photos={photoAlbums} />
        <PhotoAlbums photos={photoAlbums} open={Boolean(state.fotosAlbumsOpen)} onOpenChange={(value) => dispatch({ type: 'SET_FLAG', key: 'fotosAlbumsOpen', value })} />
      </div>
      <InstagramSaved
        instagram={instagram}
        below={
          <NotionBacklog
            notion={notionBacklog}
            opened={state.notionBacklogOpen || {}}
            onOpenedChange={(value) => dispatch({ type: 'SET_FLAG', key: 'notionBacklogOpen', value })}
          />
        }
      />
      <div className={styles.col}>
        <NotionContentChart content={notionContent} />
        <NotionContent
          content={notionContent}
          opened={state.notionContentOpen || {}}
          onOpenedChange={(value) => dispatch({ type: 'SET_FLAG', key: 'notionContentOpen', value })}
        />
      </div>
    </div>
  );
}

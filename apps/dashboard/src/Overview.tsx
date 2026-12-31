import { Link } from 'react-router-dom';
import { useAuth, useTimezone } from './auth';
import {
  Achievements,
  EmptyActivity,
  EmptyLibrary,
  EmptyState,
  PageHeader,
  ReadingRow,
  Resource,
  StatRail,
  WeeklyChart,
} from './components';
import { useResource } from './hooks';
import { periodQuery } from './format';
import { Icon } from './icons';
import type { Achievement, Activity, Page, Stats } from './types';

export function OverviewPage() {
  const { displayName, privacy, unconfirmed } = useAuth();
  const timezone = useTimezone();
  const stats = useResource<Stats>(`/me/stats?${periodQuery('7d', timezone)}`);
  const recent = useResource<Page<Activity>>('/me/activities?limit=12');
  const achievements = useResource<Page<Achievement>>('/me/achievements');
  const isPublic = privacy.data?.profile_public;
  const hideTotals =
    stats.data?.library.recorded_article_count === 0 && !recent.error && !recent.data?.items.length;
  return (
    <>
      <header className="profile-header">
        <h1>Reading journal</h1>
        <div className="profile-line">
          <span className="profile-name">{displayName}</span>
          <Link className="privacy-badge" to="/app/settings/privacy">
            <Icon name={unconfirmed ? 'clock' : isPublic ? 'globe' : 'lock'} />
            {privacy.error || unconfirmed
              ? '公開設定を確認できません'
              : privacy.loading
                ? '公開設定を確認中'
                : isPublic
                  ? '選んだ情報を公開中'
                  : '非公開'}
          </Link>
        </div>
      </header>
      <div className="overview-grid">
        <Resource value={stats}>
          {(data) =>
            !hideTotals && (
              <>
                <section className="overview-summary" aria-label="読書の概要">
                  <StatRail stats={data} period="直近7日" />
                  {data.pending_recalculation && (
                    <p className="warning-note" role="status">
                      再集計しています。数字は更新される場合があります。
                    </p>
                  )}
                </section>
                <section className="insight-chart">
                  <div className="section-heading">
                    <h2>Last 7 days</h2>
                    <Link to="/app/stats">
                      統計を見る <Icon name="arrow" />
                    </Link>
                  </div>
                  <WeeklyChart daily={data.daily} timezone={timezone} />
                </section>
              </>
            )
          }
        </Resource>
        <section className="recent-section">
          <div className="section-heading">
            <h2>Recent reading</h2>
            <Link to="/app/activity">
              すべて見る <Icon name="arrow" />
            </Link>
          </div>
          <Resource value={recent}>
            {(data) => {
              if (!data.items.length) {
                if (stats.loading) return null;
                return hideTotals ? <EmptyLibrary heading="h3" /> : <EmptyActivity heading="h3" />;
              }
              return (
                <div className="reading-list">
                  {data.items.map((item) => (
                    <ReadingRow key={item.session_id} item={item} timezone={timezone} />
                  ))}
                </div>
              );
            }}
          </Resource>
        </section>
        <aside className="insights" aria-label="称号と記録の見方">
          <section>
            <div className="section-heading">
              <h2>Milestones</h2>
              <Link to="/app/achievements" aria-label="称号を見る">
                称号を見る <Icon name="arrow" />
              </Link>
            </div>
            <Resource value={achievements}>
              {(data) =>
                data.items.length ? (
                  <Achievements
                    items={data.items
                      .slice()
                      .sort((a, b) => Number(b.earned) - Number(a.earned))
                      .slice(0, 3)}
                  />
                ) : (
                  <p className="muted">最初の記録から、少しずつ称号が増えていきます。</p>
                )
              }
            </Resource>
          </section>
          <details className="reading-help">
            <summary>
              <Icon name="info" />
              記録の見方
              <Icon name="chevron" />
            </summary>
            <p>
              円は記事の本文を表示した割合です。表示状況と読書時間から読書状態を推定します。手動で状態を変えても、時間と推定文字数は増えません。
            </p>
            <Link to="/app/settings/privacy">
              記録と公開の設定 <Icon name="chevron" />
            </Link>
          </details>
        </aside>
      </div>
    </>
  );
}

export function AchievementsPage() {
  const value = useResource<Page<Achievement>>('/me/achievements');
  const items = value.data?.items ?? [];
  const earned = items.filter((item) => item.earned);
  const pending = items.filter((item) => !item.earned);
  const allEarned = earned.length > 0 && pending.length === 0 && !value.data?.next_cursor;

  return (
    <>
      <PageHeader
        title="Achievements"
        description={
          allEarned
            ? 'すべての称号を獲得しました。'
            : '読書の節目と、次の称号までの進み具合を確認できます。'
        }
      />
      <Resource value={value}>
        {() => (
          <>
            <div className="section-label achievement-heading">
              <h2>これまでの節目</h2>
              {items.length > 0 && (
                <span className="achievement-count">
                  <Icon name={allEarned ? 'check' : 'award'} />
                  {earned.length} / {items.length} 獲得
                </span>
              )}
            </div>
            {earned.length ? (
              <Achievements items={earned} />
            ) : (
              <EmptyState
                heading="h3"
                title="最初の称号はこれからです"
                description="Android Reader や Chrome 拡張で読んだ記録が、称号の対象になります。"
              />
            )}
            {pending.length > 0 && (
              <>
                <h2 className="section-label">次の一歩</h2>
                <Achievements items={pending} />
              </>
            )}
          </>
        )}
      </Resource>
      <p className="caption">
        称号は自動計測した記録が対象です。手動で状態を変えても読書時間や称号の進捗は増えません。
      </p>
    </>
  );
}

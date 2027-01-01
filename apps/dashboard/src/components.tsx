import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ApiError, errorMessage } from './api';
import { useAuth } from './auth';
import {
  coveragePercent,
  achievementProgress,
  dateTime,
  duration,
  localDate,
  number,
  readingDate,
  sourceLabel,
  weekEndingOn,
} from './format';
import { Icon } from './icons';
import journal from './journal.webp';
import type { Achievement, Activity, ReadingState, Stats } from './types';

export const stateLabels: Record<ReadingState, string> = {
  viewed: '○ 閲覧',
  partial: '◐ 途中まで',
  completed: '✓ 読了',
};
export function StatusChip({ state }: { state: ReadingState }) {
  return <span className={`status-chip ${state}`}>{stateLabels[state]}</span>;
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {action}
    </header>
  );
}

type EmptyHeading = { heading?: 'h1' | 'h2' | 'h3' };
export function EmptyState({
  heading: Heading = 'h2',
  title,
  description,
  illustrated = false,
  children,
}: EmptyHeading & {
  title: string;
  description: string;
  illustrated?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {illustrated ? (
        <img className="empty-art" src={journal} width="1536" height="1024" alt="" />
      ) : (
        <span className="empty-mark">
          <Icon name="book" />
        </span>
      )}
      <Heading className="empty-title">{title}</Heading>
      <p>{description}</p>
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

export function EmptyLibrary({ heading }: EmptyHeading) {
  const { collectionEnabled } = useAuth();
  const paused = collectionEnabled === false;
  return (
    <EmptyState
      heading={heading}
      title="まだ読書記録がありません。"
      illustrated
      description={
        paused
          ? '「全端末からのクラウド記録」をオンにして「設定を保存」を押します。次に Chrome 拡張か Android Reader を連携し、端末でも記録を許可してください。'
          : 'Chrome 拡張か Android Reader を連携し、端末でも記録を許可してください。Wikipedia を読むと、ここに記録が表示されます。'
      }
    >
      {paused && (
        <Link className="button" to="/app/settings/privacy#recording">
          記録の設定を確認 <Icon name="arrow" />
        </Link>
      )}
      <Link className="button secondary" to="/app/settings/account#devices">
        端末の設定を見る <Icon name="arrow" />
      </Link>
    </EmptyState>
  );
}

export function EmptyActivity({ heading }: EmptyHeading) {
  return (
    <EmptyState
      heading={heading}
      title="自動計測した読書活動はまだありません。"
      description="手動で読書状態を設定した記事は Library で確認できます。"
    >
      <Link className="button secondary" to="/app/library">
        Library を見る <Icon name="arrow" />
      </Link>
    </EmptyState>
  );
}

export function ErrorNotice({ error, retry }: { error: unknown; retry?: () => void }) {
  const location = useLocation();
  if (error instanceof ApiError && ['invalid_user_code', 'device_link_expired', 'device_link_already_approved'].includes(error.code)) {
    return <p className="error-notice" role="alert">{errorMessage(error)}</p>;
  }
  const reauth = error instanceof ApiError && error.code === 'reauthentication_required';
  const settings = location.pathname.includes('/privacy')
    ? '/app/settings/privacy'
    : '/app/settings/account';
  return (
    <div className={`error-notice ${reauth ? 'reauth-notice' : ''}`} role="alert">
      <Icon name={reauth ? 'shield' : 'globe'} />
      <div>
        <p>{errorMessage(error)}</p>
        <div className="inline">
          {retry && (
            <button className="secondary" onClick={retry}>
              再試行
            </button>
          )}
          <Link to={reauth ? `${settings}?reauth=required#reauthentication` : '/login'}>
            {reauth ? '本人確認へ進む →' : 'ログインを確認'}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function Resource<T>({
  value,
  children,
}: {
  value: { data?: T; error?: unknown; loading: boolean; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  if (value.loading)
    return (
      <div className="skeleton-list" role="status" aria-label="読み込み中">
        <span />
        <span />
        <span />
      </div>
    );
  if (value.error) return <ErrorNotice error={value.error} retry={value.reload} />;
  return value.data !== undefined ? children(value.data) : null;
}

export function MutationNotice({ value }: { value: { error?: unknown; notice: string } }) {
  return (
    <>
      {value.error && <ErrorNotice error={value.error} />}
      {value.notice && (
        <p className="success-notice" role="status">
          ✓ {value.notice}
        </p>
      )}
    </>
  );
}

export function StatRail({ stats, period }: { stats: Stats; period: string }) {
  const { library, activity } = stats;
  const minutes = Math.floor(activity.active_ms / 60_000);
  return (
    <dl className="stat-rail">
      <div>
        <dt>
          <Icon name="book" />
          記録した記事 <span>現在</span>
        </dt>
        <dd>
          {number(library.recorded_article_count)}
          <small>記事</small>
        </dd>
      </div>
      <div>
        <dt>
          <Icon name="check" />
          読了した記事 <span>現在</span>
        </dt>
        <dd>
          {number(library.state_counts.completed)}
          <small>記事</small>
        </dd>
      </div>
      <div>
        <dt>
          <Icon name="clock" />
          読書時間<span>{period}</span>
        </dt>
        <dd className="stat-time">
          {minutes >= 60 && (
            <span>
              {number(Math.floor(minutes / 60))}
              <small>時間</small>
            </span>
          )}
          <span>
            {activity.active_ms > 0 && minutes === 0 ? (
              <>
                1<small>分未満</small>
              </>
            ) : (
              <>
                {minutes % 60}
                <small>分</small>
              </>
            )}
          </span>
        </dd>
      </div>
      <div>
        <dt>
          <Icon name="text" />
          推定文字数<span>{period}</span>
        </dt>
        <dd>
          {number(activity.estimated_unique_read_chars)}
          <small>字</small>
        </dd>
      </div>
    </dl>
  );
}

function Coverage({ value }: { value: number | null | undefined }) {
  if (value == null)
    return (
      <span className="unmeasured" title="本文計測なし">
        <Icon name="book" />
      </span>
    );
  const percent = coveragePercent(value);
  return (
    <span
      className="coverage"
      role="meter"
      aria-label="本文の表示カバー率"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      title={`本文を${percent}%表示`}
    >
      <svg viewBox="0 0 48 48" fill="none" strokeWidth="3.5" aria-hidden="true">
        <circle cx="24" cy="24" r="21" stroke="var(--track)" />
        {value > 0 && (
          <circle
            cx="24"
            cy="24"
            r="21"
            stroke="currentColor"
            pathLength="100"
            strokeDasharray={`${value * 100} 100`}
            strokeLinecap="round"
            transform="rotate(-90 24 24)"
          />
        )}
      </svg>
      <span>
        {percent}
        <small>%</small>
      </span>
    </span>
  );
}

export function ReadingRow({
  item,
  timezone,
  context = 'overview',
}: {
  item: Activity;
  timezone: string;
  context?: 'overview' | 'activity' | 'article';
}) {
  const location = useLocation();
  const inArticle = context === 'article';
  const state = item.article_state ?? item.state;
  const timeOnly = item.measurement_status === 'time_only' || item.coverage == null;
  const differs = item.article_manual_state || state !== item.state;
  return (
    <article className="reading-row">
      <div className={inArticle ? 'reading-main session-row' : 'reading-main'}>
        <Coverage value={timeOnly ? null : item.coverage} />
        <div className="reading-copy">
          <div className="reading-title-line">
            {inArticle ? (
              <time dateTime={item.session_started_at}>
                {dateTime(item.session_started_at, timezone)}
              </time>
            ) : (
              <>
                <Link
                  className="article-title"
                  id={`session-${item.session_id}`}
                  to={`/app/articles/${item.article_id}`}
                  state={{ returnTo: location.pathname + location.search }}
                >
                  {item.article.title}
                </Link>
                <span className="wiki-badge">{item.article.wiki === 'jawiki' ? 'JA' : 'EN'}</span>
              </>
            )}
          </div>
          <div className="reading-meta">
            <StatusChip state={state} />
            {item.article_manual_state && <span className="manual-state-label">手動設定</span>}
            <span>
              <Icon name="clock" />
              {duration(item.active_ms)}
            </span>
            <span>{timeOnly ? '本文計測なし' : `推定 ${number(item.estimated_read_chars)}字`}</span>
            <span>
              <Icon name={item.source === 'android_reader' ? 'phone' : 'globe'} />
              {sourceLabel(item.source)}
            </span>
            {item.pending_sync && <span className="pending-label">同期を確認中</span>}
            {differs && (
              <span className="session-state-label">この回の自動推定　{stateLabels[item.state]}</span>
            )}
          </div>
        </div>
        {!inArticle && (
          <>
            <time
              dateTime={item.session_started_at}
              title={dateTime(item.session_started_at, timezone)}
            >
              {context === 'activity'
                ? dateTime(item.session_started_at, timezone)
                : readingDate(item.session_started_at, timezone)}
            </time>
            <Icon name="chevron" className="row-arrow" />
          </>
        )}
      </div>
      {context !== 'overview' && (
        <details className="measurement">
          <summary>計測の詳細</summary>
          <p>
            推定文字数は表示した本文と時間上限（日本語1,800字/分・英語1,000字/分）の小さい方です。読了は表示カバー率80%以上・アクティブ時間30秒以上です。
          </p>
          <p>
            カバー率 {item.coverage == null ? '計測なし' : coveragePercent(item.coverage) + '%'} ·
            自動推定{timeOnly && ' · 本文を計測できなかったため、時間のみ記録'}
            {item.quarantined && ' · 整合性の確認中'}
          </p>
          <p className="muted">判定ルール　{item.judgement_policy_version || '不明'}</p>
        </details>
      )}
    </article>
  );
}

type ChartProps = { daily: Stats['daily']; timezone: string };

export function WeeklyChart({ daily, timezone }: ChartProps) {
  const today = localDate(new Date(), timezone);
  const days = weekEndingOn(daily, today);
  const maximum = Math.max(1, ...days.map((day) => day.active_ms));
  const weekday = new Intl.DateTimeFormat('ja-JP', { timeZone: 'UTC', weekday: 'short' });
  const shortDate = (day: string) => dateTime(day, 'UTC', true);
  return (
    <figure className="weekly-chart">
      <figcaption>
        {shortDate(days[0].date)} – {shortDate(today)}
        <span>{timezone}</span>
      </figcaption>
      <div
        className="daily-columns"
        role="group"
        aria-label="直近7日間の読書時間。各日を選ぶとその日に読み始めた記事を表示します。"
      >
        {days.map(({ date, active_ms }) => {
          const underMinute = active_ms > 0 && active_ms < 60_000;
          const minutes = `${Math.floor(active_ms / 60_000)}分`;
          const day = weekday.format(new Date(date));
          const label = `${shortDate(date)}（${day}）の読書時間 ${underMinute ? '1分未満' : minutes}。この日に読み始めた記事を見る`;
          return (
            <Link
              className="daily-column"
              key={date}
              to={`/app/activity?from=${date}&to=${date}`}
              title={label}
            >
              <time dateTime={date}>
                <span className="sr-only">{shortDate(date)} </span>
                {day}
                <span className="sr-only">曜日の読書時間 </span>
              </time>
              <span
                className="column-track"
                style={{ '--ratio': active_ms / maximum } as CSSProperties}
              >
                <span />
                <strong>
                  {underMinute ? (
                    <>
                      <span aria-hidden="true">&lt;1分</span>
                      <span className="sr-only">1分未満</span>
                    </>
                  ) : (
                    minutes
                  )}
                </strong>
              </span>
              <span className="sr-only">この日に読み始めた記事を見る</span>
            </Link>
          );
        })}
      </div>
      <p className="chart-help">曜日を選ぶと、その日に読み始めた記事の一覧が開きます。</p>
    </figure>
  );
}

export function DailyBars({ daily, timezone }: ChartProps) {
  const year = localDate(new Date(), timezone).slice(0, 4);
  const includeYear = daily.some((day) => !day.date.startsWith(year));
  const maximum = Math.max(1, ...daily.map((day) => day.active_ms));
  return (
    <div className="daily-bars" role="group" aria-label={`${timezone} の日別読書時間`}>
      {daily.length === 0 ? (
        <p className="muted">この期間の読書時間はまだありません。</p>
      ) : (
        daily.map((day) => (
          <div className="daily-bar" key={day.date}>
            <time dateTime={day.date} title={day.date}>
              {includeYear ? day.date : dateTime(day.date, 'UTC', true)}
            </time>
            <div>
              <span style={{ width: `${(day.active_ms / maximum) * 100}%` }} />
            </div>
            <strong>{duration(day.active_ms)}</strong>
          </div>
        ))
      )}
    </div>
  );
}

export function keepUnitsTogether(text: string) {
  const className = text.includes(',') ? 'keep-together grouped-number' : 'keep-together';
  // Captured amounts occupy the odd positions. Preserve the original text and spacing.
  return text.split(/(\d+(?:,\d{3})*(?:時間|分|記事|件))/).map((part, index) =>
    index % 2 ? <span className={className} key={index}>{part}</span> : part
  );
}

export function Achievements({
  items,
  publicProfile = false,
}: {
  items: Achievement[];
  publicProfile?: boolean;
}) {
  if (!items.length) return null;
  return (
    <div className="achievement-grid">
      {items.map((item) => {
        const progress = achievementProgress(item);
        const icon =
          item.id === 'reading-hour' ? 'clock' : item.id === 'two-languages' ? 'globe' : 'book';
        return (
          <article className={`achievement ${item.earned ? 'earned' : ''}`} key={item.id}>
            <span className="achievement-icon">
              <Icon name={icon} />
            </span>
            <div>
              <h3>{item.name}</h3>
              <p>
                {publicProfile && <strong>達成条件</strong>}
                {publicProfile ? keepUnitsTogether(item.description) : item.description}
              </p>
              {item.earned ? (
                <small className="earned-label">
                  <Icon name="check" />
                  獲得済み
                </small>
              ) : (
                <div className="achievement-progress">
                  <progress
                    aria-label={item.name}
                    value={progress.value}
                    max={progress.target}
                    aria-valuetext={progress.text}
                  />
                  <small>{progress.text}</small>
                  {progress.remaining && <strong>{progress.remaining}</strong>}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function ConfirmDialog({
  title,
  children,
  label = '削除する',
  busy,
  onConfirm,
  onClose,
  requireWord = false,
  destructive = true,
}: {
  title: string;
  children: ReactNode;
  label?: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  requireWord?: boolean;
  destructive?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-copy"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        <h2 id="confirm-title">{title}</h2>
        <div id="confirm-copy" className="dialog-copy">{children}</div>
        {requireWord && (
          <label className="field">
            確認のため DELETE と入力してください
            <input autoComplete="off" pattern="DELETE" required aria-label="削除の確認" />
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose} autoFocus>
            キャンセル
          </button>
          <button className={destructive ? 'danger' : undefined} disabled={busy}>
            {busy ? '処理中…' : label}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function TimezoneSelect({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = [
    ...new Set([
      value,
      browser,
      'Asia/Tokyo',
      'UTC',
      'America/New_York',
      'Europe/London',
      'Europe/Berlin',
      'Australia/Sydney',
    ]),
  ];
  return (
    <label className="field compact">
      タイムゾーン
      <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        {zones.map((zone) => (
          <option key={zone}>{zone}</option>
        ))}
      </select>
    </label>
  );
}

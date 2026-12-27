import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { mutate, safeWikipediaUrl } from './api';
import { useMutation, useResource } from './hooks';
import {
  dateTime,
  duration,
  isCalendarDate,
  localDate,
  number,
  periodQuery,
  shiftDate,
  validTimezone,
  weekEndingOn,
  zonedMidnight,
} from './format';
import {
  ConfirmDialog,
  DailyBars,
  EmptyState,
  MutationNotice,
  PageHeader,
  ReadingRow,
  Resource,
  StatRail,
  StatusChip,
  TimezoneSelect,
  stateLabels,
} from './components';
import { useTimezone } from './auth';
import { Icon } from './icons';
import type { Activity, Page, ReadingRecord, ReadingState, Stats } from './types';

function useFilters() {
  const [params, setParams] = useSearchParams();
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.delete('cursor');
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };
  return { params, setParams, update };
}
function Pagination({
  nextCursor,
  params,
  setParams,
}: {
  nextCursor: string | null;
  params: URLSearchParams;
  setParams: (params: URLSearchParams) => void;
}) {
  return (
    <div className="pagination">
      {params.get('cursor') && (
        <button
          className="secondary"
          onClick={() => {
            const next = new URLSearchParams(params);
            next.delete('cursor');
            setParams(next);
          }}
        >
          最初のページに戻る
        </button>
      )}
      {nextCursor && (
        <button
          className="secondary"
          onClick={() => {
            const next = new URLSearchParams(params);
            next.set('cursor', nextCursor);
            setParams(next);
            window.scrollTo({ top: 0 });
          }}
        >
          次のページ →
        </button>
      )}
    </div>
  );
}
function WikiFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="field compact">
      言語
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">すべての言語</option>
        <option value="jawiki">JA · 日本語</option>
        <option value="enwiki">EN · 英語</option>
      </select>
    </label>
  );
}

function ResultCount({ page, params }: { page?: Page<unknown>; params: URLSearchParams }) {
  const query = params.get('query');
  const paged = page?.next_cursor || params.has('cursor');
  const label = paged ? 'このページ' : query ? `「${query}」の検索結果` : '表示中';
  return (
    <span className="result-count" role="status">
      {page && (
        <>
          {label} <strong>{number(page.items.length)}件</strong>
        </>
      )}
    </span>
  );
}

export function LibraryPage() {
  const location = useLocation();
  const { params, setParams, update } = useFilters();
  const timezone = useTimezone();
  const query = new URLSearchParams(params);
  query.set('limit', '50');
  const value = useResource<Page<ReadingRecord>>(`/me/articles?${query}`);
  const submitted = params.get('query') ?? '';
  const [search, setSearch] = useState(submitted);
  useLayoutEffect(() => setSearch(submitted), [submitted]);
  function clearFilters() {
    setSearch('');
    setParams(new URLSearchParams());
  }
  return (
    <>
      <PageHeader
        title="Library"
        description="読んだ記事をまとめて表示します。再読の記録も同じ記事から確認できます。"
      />
      <form
        role="search"
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          update('query', search.trim());
        }}
      >
        <div className="field search-field">
          <label htmlFor="library-search">自分の Library を検索</label>
          <div className="search-control">
            <Icon name="search" />
            <input
              id="library-search"
              type="search"
              placeholder="記事タイトルを探す"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={200}
            />
            <button className="secondary">検索</button>
          </div>
        </div>
        <WikiFilter value={params.get('wiki') || ''} onChange={(value) => update('wiki', value)} />
        <label className="field compact">
          読書状態
          <select
            value={params.get('state') || ''}
            onChange={(event) => update('state', event.target.value)}
          >
            <option value="">すべての状態</option>
            {Object.entries(stateLabels).map(([state, label]) => (
              <option key={state} value={state}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field compact">
          並び順
          <select
            value={params.get('sort') || 'last_read'}
            onChange={(event) => update('sort', event.target.value)}
          >
            <option value="last_read">最近読んだ順</option>
            <option value="active_ms">読書時間の多い順</option>
            <option value="title">タイトル順</option>
          </select>
        </label>
      </form>
      <div className="filter-notes">
        <ResultCount page={value.data} params={params} />
        {params.size > 0 && (
          <button className="text-button" onClick={clearFilters}>
            検索・絞り込みを解除
          </button>
        )}
      </div>
      <Resource value={value}>
        {(data) =>
          data.items.length ? (
            <>
              <div className="library-list">
                <div className="library-columns" aria-hidden="true">
                  <span>記事</span>
                  <span>読書状態</span>
                  <span>最終閲覧日</span>
                  <span>読書時間</span>
                </div>
                {data.items.map((item) => (
                  <article className="library-row" key={item.article_id}>
                    <div>
                      <Link
                        className="article-title"
                        id={`record-${item.article_id}`}
                        to={`/app/articles/${item.article_id}`}
                        state={{ returnTo: location.pathname + location.search }}
                      >
                        {item.article.title}
                      </Link>
                      <p className="muted small">
                        <span className="wiki-badge">
                          {item.article.wiki === 'jawiki' ? 'JA' : 'EN'}
                        </span>
                        {item.article.wiki === 'jawiki' ? '日本語 Wikipedia' : 'English Wikipedia'}
                      </p>
                    </div>
                    <div>
                      <StatusChip state={item.effective_state} />
                      {item.manual_state && <small>手動設定</small>}
                    </div>
                    <time
                      dateTime={item.last_read_at || undefined}
                      title={dateTime(item.last_read_at, timezone)}
                    >
                      {dateTime(item.last_read_at, timezone, true)}
                    </time>
                    <div>
                      <strong>{duration(item.active_ms)}</strong>
                      <small>
                        {item.coverage === null
                          ? '文字数の計測なし'
                          : `推定 ${number(item.estimated_read_chars)}字`}
                      </small>
                    </div>
                    <Icon name="chevron" className="row-arrow" />
                  </article>
                ))}
              </div>
              <Pagination nextCursor={data.next_cursor} params={params} setParams={setParams} />
            </>
          ) : (
            <EmptyState
              title={params.size ? '条件に合う記事がありません。' : 'まだ Library に記事がありません。'}
              description={
                params.size ? '検索語やフィルターを変えて、もう一度お試しください。' : undefined
              }
              setup={!params.size}
            />
          )
        }
      </Resource>
    </>
  );
}

export function ActivityPage() {
  const { params, setParams, update } = useFilters();
  const timezone = useTimezone();
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const invalid = (from && !isCalendarDate(from)) || (to && !isCalendarDate(to));
  const dateError = invalid
    ? '日付を確認してください。'
    : from && to && from > to
      ? '終了日は開始日以降の日付を選んでください。'
      : '';
  const query = new URLSearchParams(params);
  query.set('limit', '50');
  query.delete('from');
  query.delete('to');
  if (!dateError) {
    if (from) query.set('from', zonedMidnight(from, timezone));
    if (to) query.set('to', zonedMidnight(shiftDate(to, 1), timezone));
  }
  const value = useResource<Page<Activity>>(dateError ? null : `/me/activities?${query}`);
  return (
    <>
      <PageHeader title="Activity" description="同じ記事でも、読むたびに1回の読書として記録します。" />
      <div className="filter-bar activity-filters">
        <label className="field compact">
          開始日
          <input
            type="date"
            value={from}
            aria-invalid={!!dateError}
            aria-describedby="date-info"
            onChange={(event) => update('from', event.target.value)}
          />
        </label>
        <label className="field compact">
          終了日
          <input
            type="date"
            min={from || undefined}
            value={to}
            aria-invalid={!!dateError}
            aria-describedby="date-info"
            onChange={(event) => update('to', event.target.value)}
          />
        </label>
        <label className="field compact">
          計測元
          <select
            value={params.get('source') || ''}
            onChange={(event) => update('source', event.target.value)}
          >
            <option value="">すべての端末</option>
            <option value="android_reader">Android Reader</option>
            <option value="chrome_extension">Chrome Extension</option>
          </select>
        </label>
        <WikiFilter value={params.get('wiki') || ''} onChange={(value) => update('wiki', value)} />
      </div>
      <div className="filter-notes">
        {dateError ? (
          <p id="date-info" className="date-error" role="alert">
            {dateError}
          </p>
        ) : (
          <p id="date-info" className="muted small">
            <ResultCount page={value.data} params={params} />{' '}
            <span>読書を始めた日で集計（{timezone}）</span>
          </p>
        )}
        {params.size > 0 && (
          <button className="text-button" onClick={() => setParams(new URLSearchParams())}>
            検索・絞り込みを解除
          </button>
        )}
      </div>
      {!dateError && (
        <Resource value={value}>
          {(data) =>
            data.items.length ? (
              <>
                <div className="reading-list activity-list">
                  {data.items.map((item) => (
                    <ReadingRow
                      key={item.session_id}
                      item={item}
                      timezone={timezone}
                      context="activity"
                    />
                  ))}
                </div>
                <Pagination nextCursor={data.next_cursor} params={params} setParams={setParams} />
              </>
            ) : (
              <EmptyState
                title="この期間の読書活動はありません。"
                description="別の期間を選ぶか、すべての期間の記録を表示してください。"
                setup={false}
              />
            )
          }
        </Resource>
      )}
    </>
  );
}

const periods = [
  ['today', '今日'],
  ['7d', '直近7日'],
  ['30d', '直近30日'],
  ['all', '全期間'],
];

export function StatsPage() {
  const { params, update } = useFilters();
  const defaultTimezone = useTimezone();
  const timezone = validTimezone(params.get('timezone'), defaultTimezone);
  const [period, label] = periods.find(([key]) => key === params.get('period')) ?? periods[1];
  const wiki = params.get('wiki') || '';
  const query = periodQuery(period, timezone);
  if (wiki) query.set('wiki', wiki);
  const value = useResource<Stats>(`/me/stats?${query}`);

  return (
    <>
      <PageHeader
        title="Statistics"
        description="読書時間や読んだ記事を、期間と言語ごとに振り返れます。"
      />
      <div className="filter-bar stats-filters">
        <fieldset className="period-picker">
          <legend>期間</legend>
          <div className="segments">
            {periods.map(([key, name]) => (
              <label key={key}>
                <input
                  type="radio"
                  name="period"
                  value={key}
                  checked={period === key}
                  onChange={() => update('period', key)}
                />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
        <WikiFilter value={wiki} onChange={(value) => update('wiki', value)} />
        <TimezoneSelect value={timezone} onChange={(value) => update('timezone', value)} />
      </div>
      <Resource value={value}>
        {(data) => (
          <>
            <StatRail stats={data} period={label} />
            <p className="rail-caption">
              記事数と読了数は現在の状態を示します。期間を変えると読書時間と推定文字数が変わります。
            </p>
            {data.pending_recalculation && (
              <p className="warning-note" role="status">
                再集計しています。数字は更新される場合があります。
              </p>
            )}
            <div className="stats-grid">
              <div>
                <section className="panel">
                  <h2>日ごとの読書時間</h2>
                  <DailyBars
                    daily={
                      period === '7d' && data.daily.length
                        ? weekEndingOn(data.daily, localDate(new Date(), timezone))
                        : data.daily
                    }
                    timezone={timezone}
                  />
                </section>
                <section className="panel">
                  <h2>言語別</h2>
                  <dl className="data-list">
                    {Object.entries(data.by_wiki)
                      .filter(([key]) => !wiki || wiki === key)
                      .map(([key, item]) => (
                        <div key={key}>
                          <dt>
                            {key === 'jawiki' ? 'JA · 日本語 Wikipedia' : 'EN · English Wikipedia'}
                          </dt>
                          <dd>
                            {duration(item.active_ms)} · {number(item.activity_count)} 回
                          </dd>
                        </div>
                      ))}
                  </dl>
                </section>
              </div>
              <div>
                <section className="panel">
                  <h2>期間の活動</h2>
                  <dl className="data-list">
                    <div>
                      <dt>読書回数</dt>
                      <dd>{number(data.activity.activity_count)} 回</dd>
                    </div>
                    <div>
                      <dt>計測できた記事</dt>
                      <dd>{number(data.activity.qualified_article_count)} 記事</dd>
                    </div>
                  </dl>
                </section>
                <section className="panel">
                  <h2>現在の読書状態</h2>
                  <div className="state-breakdown">
                    {Object.entries(data.library.state_counts).map(([state, count]) => (
                      <div key={state}>
                        <StatusChip state={state as ReadingState} />
                        <strong>{number(count)}</strong>
                      </div>
                    ))}
                  </div>
                  <p className="muted small">
                    読了のうち自動判定が {number(data.library.completed_inferred_count)} 件、手動設定が{' '}
                    {number(data.library.completed_self_reported_count)}{' '}
                    件です。手動設定だけの記事は自動計測の記事数に含みません。
                  </p>
                </section>
              </div>
            </div>
            <p className="muted small">
              最終集計　{dateTime(data.as_of, data.timezone)} · {data.timezone}
              <br />
              時間は期間内の重複しない活動区間、推定文字数は再読を重複加算しない増分です。
            </p>
          </>
        )}
      </Resource>
    </>
  );
}

export function ArticlePage() {
  const location = useLocation();
  const previous = location.state?.returnTo;
  const returnTo =
    typeof previous === 'string' && /^\/app(?:\/(?:library|activity))?(?:\?|$)/.test(previous)
      ? previous
      : '/app/library';
  const returnLabel = returnTo.startsWith('/app/activity')
    ? 'Activity'
    : returnTo.startsWith('/app/library')
      ? 'Library'
      : 'Overview';
  const { articleId } = useParams();
  const timezone = useTimezone();
  const value = useResource<ReadingRecord>(`/me/articles/${articleId}`);
  const mutation = useMutation();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [selection, setSelection] = useState<ReadingState>('viewed');
  useEffect(() => {
    if (value.data) setSelection(value.data.effective_state);
  }, [value.data]);
  const statePath = `/me/articles/${articleId}/state`;
  function returnToList() {
    navigate(returnTo, { replace: true, state: { restoreScroll: true } });
  }
  async function saveState() {
    if (
      await mutation.run(
        () => mutate(statePath, 'PUT', { state: selection }),
        '読書状態を更新しました。'
      )
    )
      value.reload();
  }
  async function resetState() {
    if (!(await mutation.run(() => mutate(statePath, 'DELETE'), '自動推定に戻しました。'))) return;
    if (value.data?.inferred_state) value.reload();
    else returnToList();
  }
  async function deleteArticleHistory() {
    if (await mutation.run(() => mutate(`/me/articles/${articleId}/history`, 'DELETE'))) {
      setConfirm(false);
      returnToList();
    }
  }
  return (
    <div className="narrow-page">
      <Link className="back-link" to={returnTo} state={{ restoreScroll: true }}>
        ← {returnLabel}
      </Link>
      <Resource value={value}>
        {(data) => (
          <>
            <PageHeader
              title={data.article.title}
              description={`${data.article.wiki === 'jawiki' ? 'Japanese' : 'English'} Wikipedia · page ${data.article.page_id}`}
              action={
                safeWikipediaUrl(data.article.canonical_url) && (
                  <a
                    className="button secondary"
                    href={safeWikipediaUrl(data.article.canonical_url)!}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Wikipedia で読む ↗
                  </a>
                )
              }
            />
            <p className="muted small">
              Chrome Extension または Android Reader で読むと、wikimf に記録されます。
            </p>
            <section className="article-state">
              <StatusChip state={data.effective_state} />
              <span>{data.manual_state ? '手動設定' : '自動推定'}</span>
              <p>
                {data.manual_state
                  ? '表示している状態は、自分で設定したものです。読書時間と推定文字数は、自動計測した記録のままです。'
                  : '表示している状態は、表示状況と読書時間からの自動判定です。手動で変更しても、時間と推定文字数は増えません。'}
              </p>
            </section>
            <div className="article-summary">
              <div>
                <strong>{duration(data.active_ms)}</strong>
                <span>総アクティブ時間</span>
              </div>
              <div>
                <strong>{data.coverage === null ? '—' : number(data.estimated_read_chars)}</strong>
                <span>推定読書文字数</span>
              </div>
              <div>
                <strong>{number(data.activity_count)}</strong>
                <span>読書回数</span>
              </div>
            </div>
            <section className="panel">
              <h2>読書状態を変更</h2>
              <fieldset className="state-options segments" disabled={mutation.busy}>
                <legend className="sr-only">読書状態</legend>
                {Object.entries(stateLabels).map(([state, label]) => (
                  <label key={state}>
                    <input
                      type="radio"
                      name="state"
                      value={state}
                      checked={selection === state}
                      onChange={() => setSelection(state as ReadingState)}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              <div className="inline">
                <button disabled={mutation.busy} onClick={saveState}>
                  手動設定を保存
                </button>
                <button
                  className="secondary"
                  disabled={mutation.busy || !data.manual_state}
                  onClick={resetState}
                >
                  自動推定に戻す
                </button>
              </div>
            </section>
            <MutationNotice value={mutation} />
            <section className="history-section">
              <div className="section-heading">
                <h2>Reading history</h2>
              </div>
              {data.activities?.length ? (
                data.activities.map((item) => (
                  <ReadingRow key={item.session_id} item={item} timezone={timezone} context="article" />
                ))
              ) : (
                <p className="muted">自動計測した読書活動はありません。</p>
              )}
            </section>
            <section className="danger-zone">
              <h2>この記事の履歴を削除</h2>
              <p>自分の読書活動、手動状態、統計への寄与を削除します。Wikipedia の記事は残ります。</p>
              <button className="danger outline" onClick={() => setConfirm(true)}>
                この記事を履歴から削除
              </button>
            </section>
          </>
        )}
      </Resource>
      {confirm && (
        <ConfirmDialog
          title="この記事の履歴を削除しますか？"
          busy={mutation.busy}
          onClose={() => setConfirm(false)}
          onConfirm={deleteArticleHistory}
        >
          <p>
            記事の読書活動、手動状態、時間と推定文字数への寄与が消えます。この操作は取り消せません。削除前の端末の未送信記録は、再送されても復活しません。
          </p>
          <MutationNotice value={mutation} />
        </ConfirmDialog>
      )}
    </div>
  );
}

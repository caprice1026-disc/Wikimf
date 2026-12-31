import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useResource } from './hooks';
import {
  dateTime,
  duration,
  activityDates,
  libraryDate,
  localDate,
  number,
  periodQuery,
  validTimezone,
  weekEndingOn,
} from './format';
import {
  DailyBars,
  EmptyActivity,
  EmptyLibrary,
  EmptyState,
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

function Pagination({ nextCursor }: { nextCursor: string | null }) {
  const { params, update } = useFilters();
  if (!nextCursor && !params.has('cursor')) return null;
  return (
    <div className="pagination">
      {params.has('cursor') && (
        <button className="secondary" onClick={() => update('cursor', '')}>
          最初のページに戻る
        </button>
      )}
      {nextCursor && (
        <button className="secondary" onClick={() => update('cursor', nextCursor)}>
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
  const hasFilters = ['wiki', 'state', 'sort'].some((key) => params.has(key));
  const [filtersOpen, setFiltersOpen] = useState(hasFilters);
  const results = useRef<HTMLDivElement>(null);
  const revealResults = useRef(false);
  useLayoutEffect(() => setSearch(submitted), [submitted]);
  // Move to results only on an explicit search. Changing filters or returning
  // from an article must preserve the user's focus and reading position.
  useEffect(() => {
    if (!revealResults.current || value.loading) return;
    revealResults.current = false;
    const target = results.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }, [location.key, value.loading]);

  function clearFilters() {
    setSearch('');
    setParams(new URLSearchParams());
  }
  const empty = value.data?.items.length === 0;
  const reset = params.size > 0 && (
    <button className={empty ? 'secondary' : 'text-button'} onClick={clearFilters}>
      検索・絞り込みを解除
    </button>
  );
  return (
    <>
      <PageHeader
        title="Library"
        description="記事ごとの読書記録です。記事名を選ぶと、読んだ範囲や再読の記録を確認できます。"
      />
      <form
        role="search"
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          revealResults.current = true;
          setFiltersOpen(false);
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
              autoComplete="off"
              placeholder="記事タイトルを探す"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={200}
            />
            <button className="secondary">検索</button>
          </div>
        </div>
        <button
          type="button"
          className="text-button library-filter-toggle"
          aria-expanded={filtersOpen}
          aria-controls="library-options"
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          絞り込み・並び順{hasFilters ? '（指定中）' : ''}
          <span aria-hidden="true">{filtersOpen ? '−' : '＋'}</span>
        </button>
        <div id="library-options">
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
        </div>
      </form>
      <div className="filter-notes library-results" ref={results} tabIndex={-1}>
        {value.loading && submitted ? (
          <span role="status">検索しています…</span>
        ) : (
          <ResultCount page={value.data} params={params} />
        )}
        {!empty && reset}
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
                      {libraryDate(item.last_read_at, timezone)}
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
              <Pagination nextCursor={data.next_cursor} />
            </>
          ) : params.size ? (
            <EmptyState
              title="条件に合う記事がありません。"
              description="検索語や絞り込みを変えてお試しください。"
            >
              {reset}
            </EmptyState>
          ) : (
            <EmptyLibrary />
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
  const range = activityDates(from, to, timezone);
  const dateError = range.error;
  const query = new URLSearchParams(params);
  query.set('limit', '50');
  query.delete('from');
  query.delete('to');
  if (range.from) query.set('from', range.from);
  if (range.to) query.set('to', range.to);
  const value = useResource<Page<Activity>>(dateError ? null : `/me/activities?${query}`);
  const empty = value.data?.items.length === 0;
  const reset = params.size > 0 && (
    <button
      className={empty ? 'secondary' : 'text-button'}
      onClick={() => setParams(new URLSearchParams())}
    >
      期間と絞り込みを解除
    </button>
  );
  return (
    <>
      <PageHeader
        title="Activity"
        description="読んだ順に1回ずつ記録します。期間や端末で絞り込んで、読み返した日を探せます。"
      />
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
        {!empty && reset}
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
                <Pagination nextCursor={data.next_cursor} />
              </>
            ) : params.size ? (
              <EmptyState
                title="条件に合う読書活動はありません。"
                description="日付、計測元、言語を変えてお試しください。"
              >
                {reset}
              </EmptyState>
            ) : (
              <EmptyActivity />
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
              記事数と読了数は選んだ言語での現在の合計です。期間を変えると、読書時間と推定文字数が変わります。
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
                  {(period === '30d' || period === 'all') && data.daily.length > 0 && (
                    <p className="muted small">読書記録のある日だけを表示しています。</p>
                  )}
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
                  <h2>{label}の活動</h2>
                  <dl className="data-list">
                    <div>
                      <dt>読書回数</dt>
                      <dd>{number(data.activity.activity_count)} 回</dd>
                    </div>
                    <div>
                      <dt>読み始めた記事</dt>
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

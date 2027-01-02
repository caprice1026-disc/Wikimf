import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { mutate, safeWikipediaUrl } from './api';
import { useTimezone } from './auth';
import {
  ConfirmDialog,
  MutationNotice,
  PageHeader,
  ReadingRow,
  Resource,
  StatusChip,
  stateLabels,
} from './components';
import { duration, number } from './format';
import { deviceExpired, useLinkedDevices, useMutation, useResource } from './hooks';
import type { ReadingRecord, ReadingState } from './types';

export function ArticlePage() {
  const location = useLocation();
  const previous = location.state?.returnTo;
  const returnTo =
    typeof previous === 'string' && /^\/app(?:\/(?:library|activity))?(?:\?|$)/.test(previous)
      ? previous
      : '/app/library';
  const returnLabel = returnTo.startsWith('/app/activity')
    ? '読書履歴'
    : returnTo.startsWith('/app/library')
      ? '本棚'
      : 'ホーム';
  const { articleId } = useParams();
  const timezone = useTimezone();
  const value = useResource<ReadingRecord>(`/me/articles/${articleId}`);
  const devices = useLinkedDevices();
  const mutation = useMutation();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [selection, setSelection] = useState<ReadingState>();
  const stateToSave = selection ?? value.data?.effective_state;
  const articleUrl = value.data && safeWikipediaUrl(value.data.article.canonical_url);
  const deletion = useMutation();
  const statePath = `/me/articles/${articleId}/state`;
  function returnToList() {
    navigate(returnTo, { replace: true, state: { restoreScroll: true } });
  }
  async function saveState() {
    if (!stateToSave || mutation.busy) return;
    const saved = await mutation.run(async () => {
      const updated = await mutate<ReadingRecord>(statePath, 'PUT', { state: stateToSave });
      value.replace(updated);
    }, '読書状態を更新しました。');
    if (saved) setSelection(undefined);
  }
  async function resetState() {
    if (!(await mutation.run(() => mutate(statePath, 'DELETE'), '自動推定に戻しました。'))) return;
    setSelection(undefined);
    if (value.data?.inferred_state) value.reload();
    else returnToList();
  }
  async function deleteArticleHistory() {
    if (await deletion.run(() => mutate(`/me/articles/${articleId}/history`, 'DELETE'))) {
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
                articleUrl && (
                  <a
                    className="button secondary"
                    href={articleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Wikipedia で読む ↗
                  </a>
                )
              }
            />
            {devices.data?.every(deviceExpired) && (
              <p className="muted small recording-guide">
                <Link to="/app/settings/privacy#recording">アカウントの記録設定</Link>
                Android アプリか Chrome 拡張を連携し、「全端末からのクラウド記録」をオンにして「設定を保存」を押してください。Chrome 拡張では拡張側でも記録をオンにします。
              </p>
            )}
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
                      checked={stateToSave === state}
                      onChange={() => {
                        mutation.clear();
                        setSelection(state as ReadingState);
                      }}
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
                <h2>この記事の読書履歴</h2>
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
              <button
                className="danger outline"
                disabled={mutation.busy}
                onClick={() => setConfirm(true)}
              >
                この記事を履歴から削除
              </button>
            </section>
          </>
        )}
      </Resource>
      {confirm && (
        <ConfirmDialog
          title="この記事の履歴を削除しますか？"
          busy={deletion.busy}
          onClose={() => {
            deletion.clear();
            setConfirm(false);
          }}
          onConfirm={deleteArticleHistory}
        >
          <p>
            記事の読書活動、手動状態、時間と推定文字数への寄与が消えます。この操作は取り消せません。削除前の端末の未送信記録は、再送されても復活しません。
          </p>
          <MutationNotice value={deletion} />
        </ConfirmDialog>
      )}
    </div>
  );
}

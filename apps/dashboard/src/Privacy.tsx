import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { mutate } from './api';
import { useAuth } from './auth';
import { useMutation } from './hooks';
import { ConfirmDialog, MutationNotice, PageHeader, Resource, TimezoneSelect } from './components';
import { ReauthenticationPanel, SettingsTabs } from './Settings';
import type { Privacy } from './types';

function PrivacyForm({ saved }: { saved: Privacy }) {
  const { savePrivacy, savingPrivacy } = useAuth();
  const mutation = useMutation();
  const [edits, setEdits] = useState<Partial<Privacy>>({});
  const [lastEdited, setLastEdited] = useState<keyof Privacy>();
  const [recordingStarted, setRecordingStarted] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  const draft = { ...saved, ...edits };
  const changed = Object.keys(edits).length > 0;

  // Keep the action next to the edited control, including at large text sizes.
  useLayoutEffect(() => {
    if (mutation.notice || mutation.error) {
      if (document.activeElement === document.body) feedback.current?.focus({ preventScroll: true });
    }
    feedback.current?.scrollIntoView({ block: 'nearest' });
  }, [edits, mutation.error, mutation.notice]);

  // Removing a reverted choice keeps the PATCH limited to intentional changes.
  function update<K extends keyof Privacy>(key: K, value: Privacy[K]) {
    mutation.clear();
    setLastEdited(key);
    setRecordingStarted(false);
    setEdits((current) => {
      const next = { ...current, [key]: value };
      if (value === saved[key]) delete next[key];
      return next;
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || savingPrivacy) return;
    const changes = { ...edits };
    if (changes.collection_enabled) changes.consent_version = 'privacy-v1';
    const success = await mutation.run(() => savePrivacy(changes), 'プライバシー設定を保存しました。');
    if (success) {
      setRecordingStarted(changes.collection_enabled === true);
      setEdits({});
    }
  }

  function saveArea(field: keyof Privacy) {
    if (field !== lastEdited || (!changed && !mutation.notice && !mutation.error)) return null;
    return (
      <div className="privacy-feedback" ref={feedback} tabIndex={-1}>
        {changed && (
          <div className="save-actions">
            <span role="status" className="unsaved">
              {savingPrivacy ? '保存しています…' : '未保存の変更があります'}
            </span>
            <button type="submit" disabled={savingPrivacy}>設定を保存</button>
          </div>
        )}
        <MutationNotice value={mutation} />
        {recordingStarted && (
          <>
            <p>次に Chrome 拡張か Android Reader を連携し、記録したい端末でも記録を許可してください。</p>
            <Link className="button secondary" to="/app/settings/account#devices">端末の設定を見る →</Link>
          </>
        )}
      </div>
    );
  }

  return (
    <form className="privacy-form" onSubmit={save}>
      <fieldset disabled={savingPrivacy}>
        <legend className="sr-only">記録と公開範囲</legend>
        <section className="panel">
          <h2>Recording</h2>
          <label className="toggle-row">
            <span>
              <strong>全端末からのクラウド記録</strong>
              <small>切り替えた後に「設定を保存」を押すと反映されます。端末ごとの同意も必要です。</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={draft.collection_enabled}
              onChange={(event) => update('collection_enabled', event.target.checked)}
            />
          </label>
          {saveArea('collection_enabled')}
          <div className="quiet-note plain">
            <p>
              非公開でも、同意した記録はサーバーに同期されます。端末内の最近の記事、クラウドの読書履歴、他人への公開は別の設定です。
            </p>
            <p>
              オフにして保存すると、どの端末からも送信できません。必要な記録は停止前に同期してください。
            </p>
            <p>
              再開後は、端末の設定によって停止前の未送信記録が自動で送られることがあります。不要な記録は再開前に各端末で破棄してください。
              Chrome 拡張は「記録停止中も保存済みを自動送信」がオンなら、新しい記録がオフでも送信します。
              Android Reader では「クラウド読書記録に同意」を確認してください。
            </p>
            <p>
              収集するのは記事 ID、表示状況、時間などの読書記録です。本文全文、入力内容、Wikipedia
              以外の閲覧履歴は収集しません。
              <br />
              <small>
                <a href="/privacy" target="_blank" rel="noopener noreferrer">
                  プライバシーポリシー（privacy-v1・別タブで開く）
                </a>
              </small>
            </p>
          </div>
          <TimezoneSelect value={draft.timezone} onChange={(value) => update('timezone', value)} />
          {saveArea('timezone')}
        </section>
        <section className="panel">
          <h2>Visibility</h2>
          <p className="muted">
            履歴と記事一覧は非公開です。公開プロフィールでも、選んだ情報だけを表示します。
          </p>
          {(
            [
              [
                'profile_public',
                '公開プロフィール',
                '共通のユーザー ID と表示名を公開します。ほかのサービスでの活動と結び付けられる可能性があります。',
              ],
              [
                'publish_total_time',
                '総読書時間を公開',
                'プロフィールが公開のとき、この合計値を表示します。',
              ],
              [
                'publish_achievements',
                '称号を公開',
                '獲得済みの称号と達成条件を表示します。条件から読書時間や記事数の下限が分かる場合があります。',
              ],
            ] as const
          ).map(([key, label, description]) => (
            <Fragment key={key}>
              <label className="toggle-row">
                <span>
                  <strong>{label}</strong>
                  <small>{description}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={draft[key]}
                  onChange={(event) => update(key, event.target.checked)}
                />
              </label>
              {saveArea(key)}
            </Fragment>
          ))}
        </section>
      </fieldset>
    </form>
  );
}

export function PrivacyPage() {
  const { privacy, refresh } = useAuth();
  const download = useMutation();
  const deletion = useMutation();
  const [confirm, setConfirm] = useState<'history' | 'account'>();
  const navigate = useNavigate();
  const [authParams] = useSearchParams();
  useEffect(() => {
    if (authParams.get('reauth') === 'required') setConfirm(undefined);
  }, [authParams]);
  async function exportRecords() {
    const data = await mutate<unknown>('/me/export', 'POST');
    const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `wikimf-export-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function deleteData() {
    if (!confirm) return;
    const account = confirm === 'account';
    if (
      await deletion.run(() =>
        mutate(
          account ? '/me' : '/me/history',
          'DELETE',
          account ? { confirmation: 'DELETE' } : undefined
        )
      )
    ) {
      setConfirm(undefined);
      refresh();
      navigate(account ? '/login' : '/app', { replace: true });
    }
  }
  return (
    <div className="narrow-page">
      <PageHeader
        title="Privacy & data"
        description="記録するか、何を公開するか。いつでも、自分で選べます。"
      />
      <SettingsTabs />
      <ReauthenticationPanel />
      <div id="recording" tabIndex={-1}>
        <Resource value={privacy}>{(saved) => <PrivacyForm saved={saved} />}</Resource>
      </div>
      <section className="panel export-panel">
        <h2>Data export</h2>
        <p className="muted">
          自分の読書履歴と状態を JSON で保存できます。認証トークンなどの秘密情報は含まれません。
        </p>
        <button
          className="secondary"
          disabled={download.busy}
          onClick={() => download.run(exportRecords, 'JSON のダウンロードを開始しました。')}
        >
          JSON をダウンロード ↓
        </button>
        <MutationNotice value={download} />
      </section>
      <section className="danger-zone">
        <h2>読書履歴をすべて削除</h2>
        <p>
          サーバー上の読書活動、手動で設定した状態、統計、称号の根拠を削除します。アカウントは残ります。削除前の記録は再送しても復元されません。
        </p>
        <button className="danger outline" onClick={() => setConfirm('history')}>
          履歴をすべて削除
        </button>
      </section>
      <section className="danger-zone">
        <h2>アカウントを削除</h2>
        <p>
          サーバー上の wikimf アカウントと読書履歴を削除し、wikimf の全 Web ログインと端末認証を無効にします。
          共通アカウントとほかのサービスのデータは残ります。端末内の履歴や未送信記録も消す場合は、アカウント削除や連携解除の前に各端末で削除してください。
        </p>
        <button className="danger outline" onClick={() => setConfirm('account')}>
          アカウントを削除
        </button>
      </section>
      {confirm && (
        <ConfirmDialog
          title={
            confirm === 'history' ? 'すべての読書履歴を削除しますか？' : 'アカウントを削除しますか？'
          }
          busy={deletion.busy}
          requireWord={confirm === 'account'}
          onClose={() => {
            deletion.clear();
            setConfirm(undefined);
          }}
          onConfirm={deleteData}
        >
          <p>
            {confirm === 'history'
              ? 'サーバー上の読書履歴をすべて削除します。アカウントは残ります。削除前の記録は再送しても復元されません。'
              : 'サーバー上の wikimf アカウントと読書履歴を削除します。共通アカウントは残ります。'}
          </p>
          <p className="warning-note">
            端末内の履歴や未送信記録、ダウンロードした JSON は一括削除されません。
            消したい場合は、アカウント削除や連携解除の前に各端末で削除してください。
          </p>
          <p>この操作は取り消せません。</p>
          <MutationNotice value={deletion} />
        </ConfirmDialog>
      )}
    </div>
  );
}

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { mutate } from './api';
import { useAuth } from './auth';
import { useMutation } from './hooks';
import { ConfirmDialog, MutationNotice, PageHeader, Resource, TimezoneSelect } from './components';
import { ReauthenticationPanel, SettingsTabs } from './Settings';
import type { Privacy } from './types';
import {
  fieldLabels, fields, remainingChanges, saveLabel, visibility, type Changes, type Field,
} from './privacySettings';

function SaveSummary({ changes, draft, pending }: { changes: Changes; draft: Privacy; pending: boolean }) {
  const hiddenDetails = !draft.profile_public && (draft.publish_total_time || draft.publish_achievements);
  const details = [draft.publish_total_time && '総読書時間', draft.publish_achievements && '称号と達成条件']
    .filter(Boolean).join('、');
  return (
    <div className="save-summary">
      <strong>{pending ? '希望の設定' : '今回保存する設定'}</strong>
      <ul>
        {fields.filter((key) => key in changes).map((key) => (
          <li key={key}>{fieldLabels[key]}　{key === 'timezone' ? draft.timezone : draft[key] ? 'オン' : 'オフ'}</li>
        ))}
      </ul>
      {(!pending || changes.profile_public === false) && <p>{visibility(draft, '保存後')}</p>}
      {!pending && hiddenDetails && (
        <p>{details}も非公開です。プロフィールを公開すると表示されます。</p>
      )}
      {changes.collection_enabled && (
        <p>自動送信を許可した端末は、以前の未送信記録も送ることがあります。不要な記録は先に端末で破棄してください。
          <a href="/privacy" target="_blank" rel="noopener noreferrer">記録の方針（別タブ）</a>
        </p>
      )}
      {changes.collection_enabled === false && <p>全端末の送信が止まります。必要な記録は先に同期してください。</p>}
    </div>
  );
}

function PrivacyForm({ saved }: { saved: Privacy }) {
  const { savePrivacy, savingPrivacy, unconfirmed, revisePending, checkPrivacy } = useAuth();
  const mutation = useMutation();
  const [edits, setEdits] = useState<Changes>({});
  const [lastEdited, setLastEdited] = useState<Field>();
  const [recordingStarted, setRecordingStarted] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  const changes = unconfirmed?.changes ?? edits;
  const draft = { ...saved, ...changes };
  const changed = fields.some((key) => key in changes);
  const area = lastEdited ?? fields.find((key) => key in changes);
  const conflict = unconfirmed?.reason === 'conflict';
  // A private-only retry must not also opt in to another unresolved setting.
  const privateOnly = !!unconfirmed && changes.profile_public === false && Object.keys(changes).length > 1;
  const canSave = !unconfirmed || (!conflict && (privateOnly || !Object.values(changes).includes(true)));

  // Keep a pending write separate from new edits until its result is known.
  function locked(field: Field) {
    return !!unconfirmed && !(field in changes);
  }

  useLayoutEffect(() => {
    const box = feedback.current;
    if (!box) return;
    if ((mutation.notice || mutation.error) && document.activeElement === document.body)
      box.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'nearest' });
    if (!unconfirmed) box.querySelector('button[type="submit"]')?.scrollIntoView({ block: 'nearest' });
    // At high zoom the summary may not fit alongside the keyboard's active control.
    const active = document.activeElement;
    if (active?.matches('.privacy-form :focus-visible')) active.scrollIntoView({ block: 'nearest' });
  }, [edits, mutation.error, mutation.notice, unconfirmed, readFailed]);

  function update<K extends Field>(key: K, value: Privacy[K]) {
    mutation.clear();
    setLastEdited(key);
    setRecordingStarted(false);
    const next = { ...changes, [key]: value };
    // The last known value is not a reliable comparison after an interrupted PATCH.
    if (unconfirmed) revisePending(next);
    else setEdits(remainingChanges(next, saved));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || !canSave || savingPrivacy) return;
    setLastEdited(area);
    setReadFailed(false);
    const patch = privateOnly ? { profile_public: false } : changes;
    await mutation.run(async () => {
      const current = await savePrivacy(patch, draft);
      setRecordingStarted(patch.collection_enabled === true);
      setEdits(remainingChanges(changes, current));
      setChecked(privateOnly);
    }, privateOnly ? 'プロフィールを非公開にしました。' : 'プライバシー設定を保存しました。');
  }

  async function reconcile() {
    if (savingPrivacy) return;
    setLastEdited(area);
    setChecking(true);
    const success = await mutation.run(async () => {
      const current = await checkPrivacy();
      setEdits(remainingChanges(changes, current));
      setChecked(true);
    }, '現在の設定を取得しました。');
    setReadFailed(!success);
    setChecking(false);
  }

  function saveArea(field: Field) {
    if (field !== area || (!changed && !checked && !mutation.notice && !mutation.error)) return null;
    return (
      <div className="privacy-feedback" ref={feedback} tabIndex={-1}>
        {unconfirmed ? (
          <div className="warning-note" role="alert">
            <strong>{conflict ? '別の画面で公開設定が変わったため、保存していません。' : '保存結果が不明です。'}</strong>
            <p>現在の公開範囲は未確認です。スイッチは希望の設定です。他の項目を編集する前に現在の設定を確認してください。</p>
            {readFailed && <p>設定を読み込めませんでした。接続を確認し、もう一度お試しください。</p>}
            <button type="button" className="secondary" onClick={reconcile}>現在の設定を確認</button>
          </div>
        ) : (
          <>
            <MutationNotice value={mutation} />
            <p className="confirmed-settings" role="status">
              {visibility(saved, '確認時点')} クラウド記録は{saved.collection_enabled ? 'オン' : 'オフ'}です。
              {checked && (changed ? 'スイッチは変更希望の内容です。' : '選択と一致しています。保存は不要です。')}
            </p>
          </>
        )}
        {changed && (
          <>
            <SaveSummary changes={changes} draft={draft} pending={!!unconfirmed} />
            <div className="save-actions">
              <span role="status" className="unsaved">
                {checking ? '設定を確認しています…' : savingPrivacy ? '保存しています…' : !unconfirmed && '未保存の変更があります'}
              </span>
              {canSave && (
                <button type="submit" disabled={savingPrivacy}>
                  {privateOnly ? '非公開への変更だけ保存' : saveLabel(saved, draft, changes)}
                </button>
              )}
            </div>
          </>
        )}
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
    <form className="privacy-form" onSubmit={save} onFocus={({ target }) => {
      if (target.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest' });
    }}>
      {unconfirmed && (
        <p className="warning-note">
          公開範囲は未確認です。
          <button type="button" className="secondary" onClick={() => feedback.current?.focus()}>確認欄へ</button>
        </p>
      )}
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
              disabled={locked('collection_enabled')}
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
          <TimezoneSelect disabled={locked('timezone')} value={draft.timezone} onChange={(value) => update('timezone', value)} />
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
                'プロフィールが公開のとき、獲得済みの称号と達成条件を表示します。条件から読書時間や記事数の下限が分かる場合があります。',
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
                  disabled={locked(key)}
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

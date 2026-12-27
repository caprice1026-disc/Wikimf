import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { mutate, setCsrfToken } from './api';
import { useMutation, useResource } from './hooks';
import { dateTime, sourceLabel } from './format';
import {
  ConfirmDialog,
  EmptyState,
  MutationNotice,
  PageHeader,
  Resource,
  TimezoneSelect,
} from './components';
import { Brand, ThemeButton } from './Shell';
import { useAuth, useTimezone } from './auth';
import { Icon } from './icons';
import type { Device, DeviceLink, Identity, Page, Privacy } from './types';

function SettingsTabs() {
  return (
    <nav aria-label="設定の切り替え" className="settings-tabs">
      <NavLink to="/app/settings/account">Account</NavLink>
      <NavLink to="/app/settings/privacy">Privacy &amp; data</NavLink>
    </nav>
  );
}

function LogoutButton() {
  const value = useMutation();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <button
        className="secondary"
        disabled={value.busy}
        onClick={async () => {
          if (await value.run(() => mutate('/auth/logout', 'POST'))) {
            setCsrfToken('');
            refresh();
            navigate('/login', { replace: true });
          }
        }}
      >
        ログアウト
      </button>
      <MutationNotice value={value} />
    </>
  );
}

export function AccountPage() {
  const { user, privacy, refresh } = useAuth();
  const identities = useResource<Page<Identity>>('/me/identities');
  const devices = useResource<Page<Device>>('/me/devices');
  const timezone = useTimezone();
  const mutation = useMutation();
  const [name, setName] = useState(user.data?.display_name || '');
  const [confirmation, setConfirmation] = useState<{
    type: 'identity' | 'device';
    id: string;
    name: string;
  }>();
  const [authParams] = useSearchParams();
  useEffect(() => {
    if (authParams.get('reauth') === 'required') setConfirmation(undefined);
  }, [authParams]);
  async function saveName(event: FormEvent) {
    event.preventDefault();
    if (
      await mutation.run(
        () => mutate('/me/privacy', 'PATCH', { display_name: name.trim() }),
        '表示名を保存しました。'
      )
    )
      refresh();
  }
  async function unlink() {
    if (!confirmation) return;
    const path =
      confirmation.type === 'device'
        ? `/me/devices/${confirmation.id}`
        : `/me/identities/${confirmation.id}`;
    if (await mutation.run(() => mutate(path, 'DELETE'), '連携を解除しました。')) {
      setConfirmation(undefined);
      if (confirmation.type === 'device') devices.reload();
      else identities.reload();
    }
  }
  return (
    <div className="narrow-page">
      <PageHeader
        title="Account & devices"
        description="ログイン方法と、あなたの読書を記録する端末。"
      />
      <SettingsTabs />
      <Resource value={identities}>
        {(data) => <ReauthenticationPanel providers={data.items} />}
      </Resource>
      <section className="panel">
        <h2>あなたの名前</h2>
        <form className="inline profile-form" onSubmit={saveName}>
          <label className="field">
            表示名
            <input
              value={name}
              required
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button disabled={mutation.busy || !name.trim()}>保存</button>
        </form>
        {privacy.data?.profile_public && (
          <p className="muted small">
            公開プロフィール: <Link to={`/u/${user.data?.user_id}`}>公開ページを確認 ↗</Link>
          </p>
        )}
      </section>
      <section className="panel">
        <h2>ログイン方法</h2>
        <p className="muted">
          追加する方法で再認証して、同じアカウントに連携します。メールによる自動結合はしません。
        </p>
        <Resource value={identities}>
          {(data) => (
            <div className="management-list">
              {(['google', 'github'] as const).map((provider) => {
                const connected = data.items.find((item) => item.provider === provider);
                return (
                  <div className="management-row" key={provider}>
                    <div>
                      <strong>{provider === 'google' ? 'Google' : 'GitHub'}</strong>
                      <p>
                        {connected
                          ? `連携済み · ${dateTime(connected.linked_at, timezone, true)}`
                          : '未連携'}
                      </p>
                    </div>
                    {connected ? (
                      <button
                        className="secondary"
                        disabled={mutation.busy || data.items.length < 2}
                        title={data.items.length < 2 ? '最後のログイン方法は解除できません' : undefined}
                        onClick={() =>
                          setConfirmation({ type: 'identity', id: provider, name: provider })
                        }
                      >
                        解除
                      </button>
                    ) : (
                      <button
                        className="secondary"
                        disabled={mutation.busy}
                        onClick={() =>
                          mutation.run(async () => {
                            const result = await mutate<{ authorization_url: string }>(
                              `/me/identities/${provider}/link`,
                              'POST'
                            );
                            window.location.assign(result.authorization_url);
                          })
                        }
                      >
                        連携する ↗
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Resource>
      </section>
      <section className="panel" id="devices" tabIndex={-1}>
        <h2>連携端末</h2>
        <p className="muted">
          Android Reader または Chrome Extension
          で「アカウント連携」を選び、表示された確認ページを開いてください。
        </p>
        <Resource value={devices}>
          {(data) =>
            data.items.length ? (
              <div className="management-list">
                {data.items.map((device) => (
                  <div className="management-row" key={device.device_id}>
                    <div>
                      <strong>{device.display_name}</strong>
                      <p>
                        {sourceLabel(device.source)} ·{' '}
                        {device.revoked
                          ? '解除済み'
                          : `最終利用 ${dateTime(device.last_used_at, timezone)}`}
                      </p>
                    </div>
                    <button
                      className="secondary"
                      disabled={mutation.busy || device.revoked}
                      onClick={() =>
                        setConfirmation({
                          type: 'device',
                          id: device.device_id,
                          name: device.display_name,
                        })
                      }
                    >
                      {device.revoked ? '解除済み' : '端末を解除'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title="まだ端末が連携されていません。"
                description="Reader または拡張から連携すると、ここで確認できます。"
                setup={false}
              />
            )
          }
        </Resource>
      </section>
      <MutationNotice value={mutation} />
      <section className="panel">
        <h2>このブラウザからログアウト</h2>
        <p className="muted">
          Web セッションを終了します。連携端末の記録停止は Privacy または端末解除から行えます。
        </p>
        <LogoutButton />
      </section>
      {confirmation && (
        <ConfirmDialog
          title={
            confirmation.type === 'device'
              ? `${confirmation.name} を解除しますか？`
              : `${confirmation.name} のログイン連携を解除しますか？`
          }
          label="解除する"
          busy={mutation.busy}
          onClose={() => setConfirmation(undefined)}
          onConfirm={unlink}
        >
          <p>
            {confirmation.type === 'device'
              ? 'この端末のトークンを失効します。端末は新しい記録を送信できなくなります。未送信キューは端末側で破棄または再連携が必要です。すでにある読書履歴は残ります。'
              : 'この方法ではログインできなくなります。ほかのログイン方法と、既存の読書履歴は残ります。'}
          </p>
          <MutationNotice value={mutation} />
        </ConfirmDialog>
      )}
    </div>
  );
}

function ReauthenticationPanel({ providers }: { providers: Identity[] }) {
  const { user } = useAuth();
  const timezone = useTimezone();
  const [params] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState(providers[0]?.provider || 'google');
  const availableProvider = providers.some((identity) => identity.provider === provider)
    ? provider
    : providers[0]?.provider;
  const mutation = useMutation();
  const navigate = useNavigate();
  const privacyPage = window.location.pathname.includes('/privacy');
  const returnTo = privacyPage ? '/app/settings/privacy' : '/app/settings/account';
  const errors: Record<string, string> = {
    reauthentication_cancelled: '本人確認をキャンセルしました。設定や履歴は変更していません。',
    reauthentication_identity_mismatch:
      '連携済みのアカウントと一致しませんでした。同じアカウントを選んでやり直してください。',
    reauthentication_session_changed:
      'ログイン状態が変わりました。この画面から本人確認をやり直してください。',
    reauthentication_failed: '本人確認を完了できませんでした。もう一度お試しください。',
  };
  const until = user.data?.recent_auth_until;
  useEffect(() => {
    if (params.get('reauth') || params.get('reauth_error') || params.get('reauthenticated')) {
      const panel = document.getElementById('reauthentication');
      panel?.scrollIntoView({ block: 'start' });
      panel?.focus({ preventScroll: true });
    }
  }, [params]);
  if (import.meta.env.VITE_LAN_TEST_MODE === '1')
    return (
      <section className="panel">
        <h2>LAN 検証ユーザー</h2>
        <p>
          本人確認が必要な操作は、PC で新しいトークンを発行して<a href="/lan-login">検証ログイン</a>
          を行ってください。実 OAuth の確認は別に行います。
        </p>
      </section>
    );
  return (
    <section className="panel reauth-panel" id="reauthentication" tabIndex={-1}>
      <div className="inline">
        <h2>
          <Icon name="shield" />
          重要な操作の本人確認
        </h2>
        <button className="secondary" onClick={() => setOpen(true)} disabled={!providers.length}>
          本人確認を始める
        </button>
      </div>
      <p className="muted small">
        アカウントや全履歴の削除、ログイン方法の変更、公開範囲の拡大には、10分以内の認証が必要です。
      </p>
      {until && (
        <p className="muted small">
          直近の認証の有効期限: {dateTime(until, timezone)}。操作時にサーバーで確認します。
        </p>
      )}
      {params.get('reauth') === 'required' && (
        <p className="warning-note" role="status">
          本人確認が終わったら、元の操作をもう一度実行してください。
        </p>
      )}
      {params.get('reauthenticated') === '1' && (
        <p className="success-notice" role="status">
          ✓ 本人確認が完了しました。操作をもう一度実行してください。
        </p>
      )}
      {params.get('reauth_error') && (
        <p className="warning-note" role="alert">
          {errors[params.get('reauth_error')!] || errors.reauthentication_failed}
        </p>
      )}
      {open && (
        <ConfirmDialog
          title="連携済みの方法で本人確認"
          label="選んだ方法で本人確認"
          destructive={false}
          busy={mutation.busy}
          onClose={() => setOpen(false)}
          onConfirm={() => {
            if (availableProvider)
              mutation.run(async () => {
                const result = await mutate<{ authorization_url: string }>(
                  `/auth/${availableProvider}/reauthenticate?return_to=${encodeURIComponent(returnTo)}`,
                  'POST'
                );
                window.location.assign(result.authorization_url);
              });
          }}
        >
          <p>ログイン先で、現在のアカウントに連携したものと同じアカウントを選んでください。</p>
          <label className="field">
            本人確認に使うログイン方法
            <select
              value={availableProvider || ''}
              onChange={(event) => setProvider(event.target.value as Identity['provider'])}
            >
              {providers.map((identity) => (
                <option key={identity.provider} value={identity.provider}>
                  {identity.provider === 'google' ? 'Google' : 'GitHub'}
                </option>
              ))}
            </select>
          </label>
          <p>本人確認だけを行います。戻ってから、削除や設定変更を自分で実行してください。</p>
          <MutationNotice value={mutation} />
        </ConfirmDialog>
      )}
      {params.get('reauth_error') && (
        <button className="text-button" onClick={() => navigate(returnTo, { replace: true })}>
          案内を閉じる
        </button>
      )}
    </section>
  );
}

export function PrivacyPage() {
  const { privacy, refresh } = useAuth();
  const identities = useResource<Page<Identity>>('/me/identities');
  const mutation = useMutation();
  const [draft, setDraft] = useState<Privacy>();
  const [confirm, setConfirm] = useState<'history' | 'account'>();
  const navigate = useNavigate();
  const [authParams] = useSearchParams();
  useEffect(() => {
    if (authParams.get('reauth') === 'required') setConfirm(undefined);
  }, [authParams]);
  useEffect(() => {
    if (privacy.data) setDraft(privacy.data);
  }, [privacy.data]);
  const update = <K extends keyof Privacy>(key: K, value: Privacy[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !privacy.data) return;
    // PATCH only the choices edited here. A name or switch may have changed in another tab.
    const payload: Partial<Privacy> = {};
    for (const key of [
      'collection_enabled',
      'profile_public',
      'publish_total_time',
      'publish_achievements',
    ] as const) {
      if (draft[key] !== privacy.data[key]) payload[key] = draft[key];
    }
    if (draft.timezone !== privacy.data.timezone) payload.timezone = draft.timezone;
    if (payload.collection_enabled) payload.consent_version = 'privacy-v1';
    if (
      await mutation.run(
        () => mutate('/me/privacy', 'PATCH', payload),
        'プライバシー設定を保存しました。'
      )
    )
      privacy.reload();
  }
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
      await mutation.run(() =>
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
      <Resource value={identities}>
        {(data) => <ReauthenticationPanel providers={data.items} />}
      </Resource>
      <Resource value={privacy}>
        {() =>
          draft && (
            <form onSubmit={save}>
              <section className="panel">
                <h2>Recording</h2>
                <label className="toggle-row">
                  <span>
                    <strong>全端末からのクラウド記録</strong>
                    <small>ON にすると、連携端末が読書活動をサーバーへ送信できます。</small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={draft.collection_enabled}
                    onChange={(event) => update('collection_enabled', event.target.checked)}
                  />
                </label>
                <div className="quiet-note plain">
                  <p>
                    非公開でも、同意した記録はサーバーに同期されます。端末内の最近の記事、クラウドの読書履歴、他人への公開は別の設定です。
                  </p>
                  <p>
                    ここで OFF
                    にすると、全端末からの新しい記録受付を止めます。各端末の「記録を一時停止」は、その端末だけを止めます。停止前の未送信記録は、端末で送信または破棄を選んでください。
                  </p>
                  <p>
                    収集するのは記事 ID、表示状況、時間などの読書記録です。本文全文、入力内容、Wikipedia
                    以外の閲覧履歴は収集しません。
                    <br />
                    <small>同意文書: privacy-v1</small>
                  </p>
                </div>
                <TimezoneSelect
                  value={draft.timezone}
                  onChange={(value) => update('timezone', value)}
                />
              </section>
              <section className="panel">
                <h2>Visibility</h2>
                <p className="muted">
                  履歴と記事一覧は非公開です。公開プロフィールでも、選んだ情報だけを表示します。
                </p>
                {(
                  [
                    ['profile_public', '公開プロフィール', 'あなたの表示名のページを公開します。'],
                    [
                      'publish_total_time',
                      '総読書時間を公開',
                      'プロフィールが公開のとき、この合計値を表示します。',
                    ],
                    [
                      'publish_achievements',
                      '称号を公開',
                      'プロフィールが公開のとき、獲得した称号を表示します。',
                    ],
                  ] as const
                ).map(([key, label, description]) => (
                  <label className="toggle-row" key={key}>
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
                ))}
              </section>
              <button disabled={mutation.busy}>設定を保存</button>
              <MutationNotice value={mutation} />
            </form>
          )
        }
      </Resource>
      <section className="panel export-panel">
        <h2>Data export</h2>
        <p className="muted">
          自分の読書履歴と状態を JSON で保存できます。認証トークンなどの秘密情報は含まれません。
        </p>
        <button
          className="secondary"
          disabled={mutation.busy}
          onClick={() => mutation.run(exportRecords, 'JSON export を保存しました。')}
        >
          JSON をダウンロード ↓
        </button>
      </section>
      <section className="danger-zone">
        <h2>読書履歴をすべて削除</h2>
        <p>
          読書活動、手動状態、統計、称号の根拠を削除します。アカウントとログイン方法は残ります。削除前の端末キューは受け付けません。
        </p>
        <button className="danger outline" onClick={() => setConfirm('history')}>
          履歴をすべて削除
        </button>
      </section>
      <section className="danger-zone">
        <h2>アカウントを削除</h2>
        <p>読書履歴とアカウントを削除し、すべての Web セッションと端末トークンを失効します。</p>
        <button className="danger outline" onClick={() => setConfirm('account')}>
          アカウントを削除
        </button>
      </section>
      {confirm && (
        <ConfirmDialog
          title={
            confirm === 'history' ? 'すべての読書履歴を削除しますか？' : 'アカウントを削除しますか？'
          }
          busy={mutation.busy}
          requireWord={confirm === 'account'}
          onClose={() => setConfirm(undefined)}
          onConfirm={deleteData}
        >
          <p>
            {confirm === 'history'
              ? '読書活動、手動状態、時間・文字数・称号への寄与が消えます。アカウントは残ります。端末が再送する古い履歴は復活しません。'
              : 'すべての個人記録を削除し、このブラウザと連携端末をログアウトします。'}
          </p>
          <p>この操作は取り消せません。</p>
          <MutationNotice value={mutation} />
        </ConfirmDialog>
      )}
    </div>
  );
}

export function PairingPage() {
  const { linkId } = useParams();
  const [params] = useSearchParams();
  const id = linkId || params.get('id') || '';
  const value = useResource<DeviceLink>(id ? `/device-links/${encodeURIComponent(id)}` : null);
  const mutation = useMutation();
  const [code, setCode] = useState('');
  const [approved, setApproved] = useState(false);
  const timezone = useTimezone();
  return (
    <div className="pairing-page">
      <header className="pairing-header">
        <Brand />
        <ThemeButton />
      </header>
      <main>
        <PageHeader
          title="端末を連携する"
          description="元の端末に表示された内容と、一致しているか確認してください。"
        />
        {!id ? (
          <EmptyState
            title="連携リクエストがありません。"
            description="Reader または Chrome Extension でアカウント連携を始め、表示された確認ページを開いてください。"
            setup={false}
          />
        ) : (
          <Resource value={value}>
            {(data) =>
              data.approved || approved ? (
                <div className="panel pairing-approved" role="status">
                  <span>✓</span>
                  <h2>端末の連携を承認しました。</h2>
                  <p>
                    元の端末に戻り「連携を確認」を選んでください。記録を始める前に、端末で同意を確認します。
                  </p>
                  <Link className="button secondary" to="/app/settings/account">
                    連携端末を確認 →
                  </Link>
                </div>
              ) : (
                <form
                  className="panel"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (
                      await mutation.run(() =>
                        mutate(`/device-links/${id}/approve`, 'POST', { user_code: code.trim() })
                      )
                    )
                      setApproved(true);
                  }}
                >
                  <h2>{data.display_name}</h2>
                  <p className="muted">
                    {sourceLabel(data.source)} · 期限 {dateTime(data.expires_at, timezone)}
                  </p>
                  <p>この端末に許可する操作</p>
                  <ul>
                    {data.scopes.map((scope) => (
                      <li key={scope}>
                        {scope === 'reading:write'
                          ? '読書活動の送信'
                          : scope === 'reading:read'
                            ? '自分の読書記録の取得'
                            : scope === 'profile:read'
                              ? 'アカウントの基本情報の取得'
                              : scope}
                      </li>
                    ))}
                  </ul>
                  <label className="field">
                    端末に表示された確認コード
                    <input
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                      autoComplete="off"
                      required
                      maxLength={32}
                      placeholder="例: ABCD-1234"
                    />
                  </label>
                  <p className="muted small">
                    自分が開始した端末のリクエストだけを承認してください。このページを開いただけでは承認されません。
                  </p>
                  <button disabled={mutation.busy || !code.trim()}>この端末を承認する</button>
                  <MutationNotice value={mutation} />
                </form>
              )
            }
          </Resource>
        )}
        <Link className="back-link" to="/app">
          ← Dashboard に戻る
        </Link>
      </main>
    </div>
  );
}

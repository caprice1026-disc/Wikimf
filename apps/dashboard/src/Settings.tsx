import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { mutate, setCsrfToken } from './api';
import { useMutation, useResource } from './hooks';
import { dateTime, sourceLabel } from './format';
import { ConfirmDialog, EmptyState, MutationNotice, PageHeader, Resource } from './components';
import { Brand, ThemeButton } from './Shell';
import { useAuth, useTimezone } from './auth';
import { Icon } from './icons';
import type { Device, DeviceLink, Page } from './types';

export function SettingsTabs() {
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
  const { user, privacy, displayName } = useAuth();
  const devices = useResource<Page<Device>>('/me/devices');
  const timezone = useTimezone();
  const mutation = useMutation();
  const [confirmation, setConfirmation] = useState<Device>();
  const lan = import.meta.env.VITE_LAN_TEST_MODE === '1';

  async function unlink() {
    if (!confirmation) return;
    const path = `/me/devices/${confirmation.device_id}`;
    if (await mutation.run(() => mutate(path, 'DELETE'), '連携を解除しました。')) {
      setConfirmation(undefined);
      devices.reload();
    }
  }
  return (
    <div className="narrow-page">
      <PageHeader
        title="Account & devices"
        description="アカウントと、あなたの読書を記録する端末。"
      />
      <SettingsTabs />
      <ReauthenticationPanel />
      <section className="panel">
        <h2>{lan ? '検証アカウント' : 'YurufuwaSystem 共通アカウント'}</h2>
        <p>
          <strong>{displayName}</strong>
        </p>
        {!lan && (
          <>
            <p className="muted">
              表示名の変更や Google・GitHub の連携は共通アカウントで行います。
              表示名は次に wikimf にログインしたときに更新されます。
            </p>
            <a
              href="https://auth.yurufuwasystem.dev/realms/yurufuwa/account/"
              target="_blank"
              rel="noopener noreferrer"
              className="button secondary"
            >
              共通アカウントの設定を開く <span aria-hidden="true">↗</span>
            </a>
          </>
        )}
        {privacy.data?.profile_public && (
          <p className="muted small">
            <Link to={`/u/${user.data?.user_id}`}>公開プロフィールを確認 →</Link>
          </p>
        )}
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
                          : device.last_used_at
                            ? `読書記録の最終送信 ${dateTime(device.last_used_at, timezone)}`
                            : '読書記録の送信なし'}
                      </p>
                    </div>
                    <button
                      className="secondary"
                      disabled={mutation.busy || device.revoked}
                      onClick={() => {
                        mutation.clear();
                        setConfirmation(device);
                      }}
                    >
                      {device.revoked ? '解除済み' : '端末を解除'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                heading="h3"
                title="まだ端末が連携されていません。"
                description="Reader または拡張から連携すると、ここで確認できます。"
              />
            )
          }
        </Resource>
      </section>
      {!confirmation && <MutationNotice value={mutation} />}
      <section className="panel">
        <h2>wikimf からログアウト</h2>
        <p className="muted">
          このブラウザの wikimf からログアウトします。連携端末の記録は続きます。
          {!lan &&
            '共通アカウントのログインは残るため、共有端末では共通アカウントの設定からもログアウトしてください。'}
        </p>
        <LogoutButton />
      </section>
      {confirmation && (
        <ConfirmDialog
          title={`${confirmation.display_name} を解除しますか？`}
          label="解除する"
          busy={mutation.busy}
          onClose={() => {
            mutation.clear();
            setConfirmation(undefined);
          }}
          onConfirm={unlink}
        >
          <p>
            この端末からの記録の送信を止めます。未送信の記録は端末側で破棄するか、もう一度連携して送信してください。すでにある読書履歴は残ります。
          </p>
          <MutationNotice value={mutation} />
        </ConfirmDialog>
      )}
    </div>
  );
}

export function ReauthenticationPanel() {
  const { user } = useAuth();
  const timezone = useTimezone();
  const [params] = useSearchParams();
  const [open, setOpen] = useState(false);
  const mutation = useMutation();
  const navigate = useNavigate();
  const privacyPage = window.location.pathname.includes('/privacy');
  const returnTo = privacyPage ? '/app/settings/privacy' : '/app/settings/account';
  const errors: Record<string, string> = {
    reauthentication_cancelled: '本人確認をキャンセルしました。設定や履歴は変更していません。',
    reauthentication_identity_mismatch:
      '現在の共通アカウントと一致しませんでした。同じアカウントでもう一度お試しください。',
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
          を行ってください。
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
        <button className="secondary" onClick={() => setOpen(true)}>
          本人確認を始める
        </button>
      </div>
      <p className="muted small">
        wikimf のアカウントや全履歴の削除、公開範囲の拡大には、10分以内の本人確認が必要です。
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
          title="共通アカウントで本人確認"
          label="本人確認に進む"
          destructive={false}
          busy={mutation.busy}
          onClose={() => {
            mutation.clear();
            setOpen(false);
          }}
          onConfirm={() => {
            mutation.run(async () => {
              const result = await mutate<{ authorization_url: string }>(
                `/auth/oidc/reauthenticate?return_to=${encodeURIComponent(returnTo)}`,
                'POST'
              );
              window.location.assign(result.authorization_url);
            });
          }}
        >
          <p>共通アカウントの画面で、現在と同じアカウントを選んでください。</p>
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

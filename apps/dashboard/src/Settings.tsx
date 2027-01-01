import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, mutate, setCsrfToken } from './api';
import { useMutation, useResource } from './hooks';
import { codeDeadline, dateTime, sourceLabel } from './format';
import { ConfirmDialog, EmptyState, MutationNotice, PageHeader, Resource } from './components';
import { Brand, ThemeButton } from './Shell';
import { useAuth, useTimezone } from './auth';
import { Icon } from './icons';
import type { Device, DeviceLink, Page } from './types';

export function SettingsTabs() {
  return (
    <nav aria-label="設定の切り替え" className="settings-tabs">
      <NavLink to="/app/settings/account">アカウント</NavLink>
      <NavLink to="/app/settings/privacy">記録と公開設定</NavLink>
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

// The last UUID group is formatted identically in both linked clients.
function deviceNumber(device: Device) {
  return device.device_id.toLowerCase().match(/-([a-f0-9]{6})([a-f0-9]{6})$/)?.slice(1).join('-');
}

function ambiguous(device: Device, devices: Device[]) {
  const number = deviceNumber(device);
  return !number || devices.some((other) =>
    !other.revoked && other.device_id !== device.device_id && deviceNumber(other) === number
  );
}

function deviceExpired(device: Device) {
  return Date.parse(device.expires_at) <= Date.now();
}

function deviceStatus(device: Device, timezone: string) {
  if (device.revoked) return '解除済み';
  if (deviceExpired(device)) return '期限切れ';
  return device.last_used_at
    ? `読書記録の最終送信 ${dateTime(device.last_used_at, timezone)}`
    : '読書記録の送信なし';
}

export function AccountPage() {
  const { user, privacy, displayName, unconfirmed } = useAuth();
  const devices = useResource<Page<Device>>('/me/devices');
  const timezone = useTimezone();
  const mutation = useMutation();
  const [confirmation, setConfirmation] = useState<{ device: Device; details: string }>();
  const lan = import.meta.env.VITE_LAN_TEST_MODE === '1';

  async function unlink() {
    if (!confirmation || !devices.data || ambiguous(confirmation.device, devices.data.items)) return;
    const path = `/me/devices/${confirmation.device.device_id}`;
    if (await mutation.run(() => mutate(path, 'DELETE'), '連携を解除しました。')) {
      setConfirmation(undefined);
      devices.reload();
    }
  }
  return (
    <div className="narrow-page">
      <PageHeader
        title="アカウントと端末"
        description="アカウントと、読書を記録する端末を管理します。"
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
              共通ユーザーID（@ID）は作成後に変更できません。プロフィールで本人が変更できるのは表示名だけです。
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
        {unconfirmed && <Link to="/app/settings/privacy">現在の公開範囲を確認 →</Link>}
        {!unconfirmed && privacy.data?.profile_public && (
          <p className="muted small">
            <Link to={`/u/${user.data?.user_id}`}>公開プロフィールを確認 →</Link>
          </p>
        )}
      </section>
      <section className="panel" id="devices" tabIndex={-1}>
        <h2>連携端末</h2>
        <p className="muted">
          Android アプリでは「アカウント」から「ログインを始める」を、Chrome 拡張では「アカウントと連携」を選びます。
          Web の確認ページに8文字のコードを入力し、端末を承認してください。
        </p>
        <p className="device-hint">
          解除する前に、拡張の「連携情報・表示名」か Android の「アカウント」で端末番号を確認してください。
          必要な記録は解除前に同期してください。再連携しても、以前の未送信記録は引き継げません。
          端末内の履歴や未送信記録も消したい場合は、先に各端末で削除してください。
        </p>
        <Resource value={devices}>
          {(data) =>
            data.items.length ? (
              <div className="management-list">
                {data.items.map((device) => {
                  const number = deviceNumber(device);
                  const linkedAt = `${sourceLabel(device.source)} · ${dateTime(device.created_at, timezone)} 連携`;
                  const numberLabel = `端末番号 ${number ?? '不明'}`;
                  const details = `${linkedAt} · ${numberLabel}`;
                  const blocked = !device.revoked && ambiguous(device, data.items);
                  const status = deviceStatus(device, timezone);
                  const label = device.revoked ? '解除済み' : '端末を解除';
                  return (
                    <div className="management-row" key={device.device_id}>
                      <div>
                        <strong>{device.display_name}</strong>
                        <p>{linkedAt} · <span className="device-number">{numberLabel}</span></p>
                        {!device.revoked && <p>{status}</p>}
                        {blocked && (
                          <p className="warning-note">
                            端末番号で区別できないため解除できません。
                            <a href="/privacy#contact">お問い合わせ</a>の際は、認証情報・確認コード・読書履歴を送らないでください。
                          </p>
                        )}
                      </div>
                      <button
                        className="secondary"
                        disabled={mutation.busy || device.revoked || blocked}
                        aria-label={`${label}　${device.display_name}　${details}${device.revoked ? '' : '　' + status}`}
                        onClick={() => {
                          mutation.clear();
                          setConfirmation({ device, details });
                        }}
                      >
                        {label}
                      </button>
                    </div>
                  );
                })}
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
          title={`${confirmation.device.display_name} を解除しますか？`}
          label="解除する"
          busy={mutation.busy}
          onClose={() => {
            mutation.clear();
            setConfirmation(undefined);
          }}
          onConfirm={unlink}
        >
          <p><strong>{confirmation.details}</strong></p>
          <p>拡張の「連携情報・表示名」または Android の「アカウント」と端末番号が一致するか確認してください。</p>
          <p>{deviceStatus(confirmation.device, timezone)}</p>
          <p>この端末のサーバー側の認証を無効にします。同期済みの読書履歴は残ります。</p>
          <p className="warning-note">
            再連携しても、以前の未送信記録は引き継げません。
            {deviceExpired(confirmation.device)
              ? 'この連携は期限切れのため、未送信記録を同期できません。'
              : '必要な記録は解除前に同期してください。'}
            端末内の履歴や未送信記録を消したい場合も、先に各端末で操作してください。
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
          本人確認へ進むと未保存の設定は消えます。戻ってから必要な項目だけ選び直してください。
        </p>
      )}
      {params.get('reauthenticated') === '1' && (
        <p className="success-notice" role="status">
          ✓ 本人確認が完了しました。設定や履歴は変更していません。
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
          {privacyPage && <p>未保存の設定は消えます。本人確認の後で必要な項目だけ選び直してください。</p>}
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

const scopes: Record<string, string> = {
  'reading:write': '読書活動の送信',
  'reading:read': '自分の読書記録の取得',
  'profile:read': 'アカウントの基本情報の取得',
};

function PairingRequest({ data }: { data: DeviceLink }) {
  const mutation = useMutation();
  const [code, setCode] = useState('');
  const [approved, setApproved] = useState(data.approved);
  const input = useRef<HTMLInputElement>(null);
  const { collectionEnabled, displayName } = useAuth();
  const android = data.source === 'android_reader';
  const expired = mutation.error instanceof ApiError &&
    (mutation.error.status === 410 || mutation.error.code === 'device_link_already_approved');
  const invalid = mutation.error instanceof ApiError && mutation.error.code === 'invalid_user_code';

  useEffect(() => {
    if (invalid) {
      input.current?.focus();
      input.current?.select();
    }
  }, [invalid]);

  if (approved) {
    const nextStep = android
      ? 'Android アプリに自動でログインします。このページを閉じてアプリに戻ってください。'
      : 'Chrome 拡張を開き直すと、連携結果を確認できます。';
    return (
      <div className="panel pairing-approved" role="status">
        <span aria-hidden="true">✓</span>
        <h2>端末の連携を承認しました。</h2>
        <p>{nextStep}</p>
        {collectionEnabled !== true && (
          <p className="muted">読書を記録するには「全端末からのクラウド記録」をオンにして「設定を保存」を押してください。</p>
        )}
        {!android && <p className="muted">Chrome 拡張でも記録をオンにしてください。</p>}
        <Link className="button secondary" to="/app/settings/privacy#recording">記録の設定を開く</Link>
      </div>
    );
  }

  async function approve() {
    if (mutation.busy || expired) return;
    const ok = await mutation.run(() =>
      mutate(`/device-links/${encodeURIComponent(data.link_id)}/approve`, 'POST', { user_code: code })
    );
    if (ok) setApproved(true);
  }

  async function switchAccount() {
    if (mutation.busy) return;
    if (await mutation.run(() => mutate('/auth/logout', 'POST'))) {
      const target = '/link-device/' + encodeURIComponent(data.link_id);
      window.location.replace('/login?returnTo=' + encodeURIComponent(target));
    }
  }

  return (
    <form
      className="panel pairing-form"
      onSubmit={(event) => {
        event.preventDefault();
        void approve();
      }}
    >
      <h2>{data.display_name}</h2>
      <p className="muted">{codeDeadline(data.expires_at)}</p>
      <div className="pairing-account">
        <span className="muted small">連携するアカウント</span>
        <strong>{displayName}</strong>
        <button type="button" className="text-button" disabled={mutation.busy || expired} onClick={switchAccount}>
          別のアカウントでログイン
        </button>
      </div>
      <p>自分で連携を始めた端末だけを承認してください。</p>
      {android && <p>クラウド記録がオンなら、読んだ記事や読書時間、本文を読んだ割合を同期します。</p>}
      <details>
        <summary>この端末に許可する操作</summary>
        <ul>
          {data.scopes.map((scope) => <li key={scope}>{scopes[scope] ?? scope}</li>)}
        </ul>
      </details>
      <label className="field">
        端末に表示された確認コード
        <input
          ref={input}
          value={code}
          onChange={(event) => {
            const value = event.target.value.trim().toUpperCase();
            setCode(value);
            mutation.clear();
            // Make room for the approval button after a full code is pasted on a phone.
            if (code === '' && /^[0-9A-F]{8}$/.test(value) && window.matchMedia('(pointer: coarse)').matches) {
              event.target.blur();
            }
          }}
          disabled={expired || mutation.busy}
          autoComplete="one-time-code"
          spellCheck={false}
          required
          maxLength={8}
          pattern="[0-9A-F]{8}"
          aria-describedby="code-help"
          aria-invalid={invalid}
          placeholder="例 A3F09B2C"
        />
      </label>
      <p id="code-help" className="muted small">
        数字とA〜Fの8文字を入力してください。
      </p>
      <MutationNotice value={mutation} />
      <button disabled={mutation.busy || expired || !/^[0-9A-F]{8}$/.test(code)}>
        この端末を承認する
      </button>
    </form>
  );
}

export function PairingPage() {
  const { linkId } = useParams();
  const [params] = useSearchParams();
  const id = linkId || params.get('id') || '';
  const value = useResource<DeviceLink>(id ? `/device-links/${encodeURIComponent(id)}` : null);
  return (
    <div className="pairing-page">
      <header className="pairing-header">
        <Brand />
        <ThemeButton />
      </header>
      <main>
        <PageHeader title="端末を連携する" />
        {!id ? (
          <EmptyState
            title="連携リクエストがありません。"
            description="Android アプリか Chrome 拡張で連携を始め、そこから確認ページを開いてください。"
          />
        ) : (
          <Resource value={value}>
            {data => <PairingRequest key={data.link_id} data={data} />}
          </Resource>
        )}
        <Link className="back-link" to="/app">← ダッシュボードに戻る</Link>
      </main>
    </div>
  );
}

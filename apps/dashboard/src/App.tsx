import {
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { apiUrl, ApiError, safeLoginReturn } from './api';
import { Achievements, EmptyState, ErrorNotice, keepUnitsTogether, Resource } from './components';
import { useResource } from './hooks';
import { duration } from './format';
import { AuthContext, useAuth, useSession } from './auth';
import { BasicShell, AppShell, MorePage } from './Shell';
import { OverviewPage, AchievementsPage } from './Overview';
import { ActivityPage, LibraryPage, StatsPage } from './Records';
import { ArticlePage } from './Article';
import { AccountPage, PairingPage } from './Settings';
import { PrivacyPage } from './Privacy';
import type { PublicProfile } from './types';
import journal from './journal.webp';
import { Icon } from './icons';

export function App() {
  const session = useSession();
  return (
    <AuthContext.Provider value={session}>
      {import.meta.env.VITE_LAN_TEST_MODE === '1' && (
        <div role="note" className="lan-notice">
          LAN HTTP 検証用 · 専用テストユーザー · <a href="/lan-login">検証ログイン</a>
        </div>
      )}
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/u/:userId" element={<PublicProfilePage />} />
        <Route element={<RequireAuth />}>
          <Route path="/device-link" element={<PairingPage />} />
          <Route path="/link-device/:linkId" element={<PairingPage />} />
          <Route path="/home" element={<Navigate to="/app" replace />} />
          <Route path="/app" element={<AppShell />}>
            <Route index element={<OverviewPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="stats" element={<StatsPage />} />
            <Route path="articles/:articleId" element={<ArticlePage />} />
            <Route path="achievements" element={<AchievementsPage />} />
            <Route path="settings" element={<MorePage />} />
            <Route path="settings/account" element={<AccountPage />} />
            <Route path="settings/privacy" element={<PrivacyPage />} />
          </Route>
        </Route>
        <Route
          path="*"
          element={
            <BasicShell>
              <EmptyState
                heading="h1"
                title="ページが見つかりません。"
                description="URL を確認するか、Overview へ戻ってください。"
              >
                <Link className="button" to="/app">
                  Overview へ戻る
                </Link>
              </EmptyState>
            </BasicShell>
          }
        />
      </Routes>
    </AuthContext.Provider>
  );
}

function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();
  if (user.loading)
    return (
      <BasicShell>
        <Resource value={user}>{() => null}</Resource>
      </BasicShell>
    );
  if (user.error instanceof ApiError && user.error.status === 401)
    return (
      <Navigate
        to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  if (user.error)
    return (
      <BasicShell>
        <ErrorNotice error={user.error} retry={user.reload} />
      </BasicShell>
    );
  return user.data ? <Outlet /> : <Navigate to="/login" replace />;
}

function LandingPage() {
  return (
    <BasicShell>
      <section className="landing-hero">
        <div>
          <p className="eyebrow">Wikipedia 読書記録</p>
          <h1>
            読み歩いた先に、
            <br />
            あなたの知識ログ。
          </h1>
          <p className="landing-description">
            気になる言葉をたどって出会った記事も、何度も読み返した記事も。Wikipedia
            の読書を一か所で振り返れます。
          </p>
          <Link className="button" to="/login">
            読書ログをはじめる <Icon name="arrow" />
          </Link>
          <p className="privacy-note">
            <Icon name="lock" />
            読書履歴は、最初から非公開。
          </p>
        </div>
        <img src={journal} width="1536" height="1024" alt="" />
      </section>
      <section className="landing-features">
        <article>
          <Icon name="book" />
          <h2>読む端末を連携する</h2>
          <p>Chrome 拡張か Android Reader から連携を始めて、Web で8文字のコードを入力します。</p>
        </article>
        <article>
          <Icon name="history" />
          <h2>読んだところから振り返る</h2>
          <p>日本語と英語の Wikipedia が対象です。読書時間や読んだ範囲を振り返り、読了の判定を直せます。</p>
        </article>
        <article>
          <Icon name="shield" />
          <h2>記録を自分で管理する</h2>
          <p>クラウド記録は最初はオフです。記録を始める時期や公開範囲を自分で選べます。</p>
        </article>
      </section>
    </BasicShell>
  );
}

function LoginPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo') || '/app';
  const allowedReturn = safeLoginReturn(returnTo);
  const linking = allowedReturn.startsWith('/link-device/') || allowedReturn.startsWith('/device-link?');
  const error = params.get('error');
  const lan = import.meta.env.VITE_LAN_TEST_MODE === '1';
  if (user.data && !error) return <Navigate to={allowedReturn} replace />;
  return (
    <BasicShell>
      <section className="login-panel">
        <img className="login-art" src={journal} width="1536" height="1024" alt="" />
        <h1>{linking ? '端末を連携するためにログイン' : 'wikimf にログイン'}</h1>
        {linking && (
          <p className="device-hint">ログインすると、確認コードの入力画面が開きます。</p>
        )}
        {lan ? (
          <a className="button login-button" href="/lan-login">検証ユーザーでログイン</a>
        ) : (
          <>
            <p>YurufuwaSystem の共通アカウントを使います。次の画面で Google または GitHub を選べます。</p>
            <a
              className="button login-button"
              href={apiUrl(`/auth/oidc/start?return_to=${encodeURIComponent(allowedReturn)}`)}
            >
              共通アカウントでログイン <span aria-hidden="true">↗</span>
            </a>
            <p className="muted small">
              初めての方は共通のユーザー ID（@ID）を作成します。作成後に変更できるのは表示名だけです。
              すでに登録済みなら、登録時と同じ方法を選んでください。
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="error-notice">
            {error === 'oauth_cancelled'
              ? 'ログインをキャンセルしました。もう一度試すか、現在のログインで続けてください。'
              : 'ログインを完了できませんでした。もう一度お試しください。'}
          </p>
        )}
        {error && user.data && (
          <Link className="button secondary" to={allowedReturn}>
            現在のログインで続ける
          </Link>
        )}
        <p className="privacy-note">
          <Icon name="lock" />
          クラウドへの記録と公開は、ログイン後に選べます。
        </p>
      </section>
    </BasicShell>
  );
}

function PublicProfilePage() {
  const { userId } = useParams();
  const value = useResource<PublicProfile>(`/profiles/${encodeURIComponent(userId || '')}`);
  return (
    <BasicShell>
      <Resource value={value}>
        {(data) => (
          <section className="public-profile">
            <p className="eyebrow">WIKIPEDIA READING PROFILE</p>
            <h1>{data.display_name}</h1>
            {data.active_ms !== null && (
              <p className="public-time">
                <strong>{keepUnitsTogether(duration(data.active_ms))}</strong>
                <span>総読書時間</span>
              </p>
            )}
            {data.achievements !== null && data.achievements.length > 0 && (
              <>
                <h2>
                  獲得した<span>称号</span>
                </h2>
                <Achievements items={data.achievements} publicProfile />
              </>
            )}
            <p className="muted small">本人が選んだ情報だけを表示しています。</p>
          </section>
        )}
      </Resource>
    </BasicShell>
  );
}

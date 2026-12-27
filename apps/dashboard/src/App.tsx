import { useEffect } from 'react';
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
import { apiUrl, ApiError, safeLoginReturn, setCsrfToken } from './api';
import { Achievements, EmptyState, ErrorNotice, PageHeader, Resource } from './components';
import { useResource } from './hooks';
import { duration } from './format';
import { AuthContext, useAuth } from './auth';
import { BasicShell, AppShell } from './Shell';
import { OverviewPage, AchievementsPage } from './Overview';
import { ActivityPage, ArticlePage, LibraryPage, StatsPage } from './Records';
import { AccountPage, PairingPage, PrivacyPage } from './Settings';
import type { Privacy, PublicProfile, User } from './types';
import journal from './journal.webp';
import { Icon, type IconName } from './icons';

export function App() {
  const location = useLocation();
  const needsAuth = location.pathname !== '/' && !location.pathname.startsWith('/u/');
  const user = useResource<User>(needsAuth ? '/me' : null);
  const privacy = useResource<Privacy>(user.data && location.pathname !== '/login' ? '/me/privacy' : null);
  useEffect(() => {
    setCsrfToken(user.data?.csrf_token || '');
  }, [user.data]);
  useEffect(() => {
    const expired = () => {
      setCsrfToken('');
      user.reload();
      privacy.reload();
    };
    window.addEventListener('wikimf:auth-expired', expired);
    return () => window.removeEventListener('wikimf:auth-expired', expired);
  }, []);
  return (
    <AuthContext.Provider
      value={{
        user,
        privacy,
        refresh: () => {
          user.reload();
          privacy.reload();
        },
      }}
    >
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
                title="ページが見つかりません。"
                description="URL を確認するか、Overview へ戻ってください。"
                setup={false}
              />
              <Link className="button" to="/app">
                Overview へ
              </Link>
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
          <h2>いつもの Wikipedia を読む</h2>
          <p>Android Reader と Chrome 拡張で、日本語と英語の記事を記録できます。</p>
        </article>
        <article>
          <Icon name="history" />
          <h2>読んだところから振り返る</h2>
          <p>本文の表示状況と読書時間から、閲覧、途中まで、読了を推定。自分で変更もできます。</p>
        </article>
        <article>
          <Icon name="shield" />
          <h2>記録を自分で管理する</h2>
          <p>記録の停止や履歴の保存・削除はいつでも可能です。公開する情報も自分で選べます。</p>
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
  const error = params.get('error');
  if (user.data && !error) return <Navigate to={allowedReturn} replace />;
  return (
    <BasicShell>
      <section className="login-panel">
        <img className="login-art" src={journal} width="1536" height="1024" alt="" />
        <h1>続きは、あなたのページで。</h1>
        <p>
          Google または GitHub でログインしてください。
          <br />
          Wikipedia のアカウントは必要ありません。
        </p>
        <div className="login-buttons">
          {['google', 'github'].map((provider) => (
            <a
              className="button secondary"
              href={apiUrl(`/auth/${provider}/start?return_to=${encodeURIComponent(allowedReturn)}`)}
              key={provider}
            >
              {provider === 'google' ? 'Google' : 'GitHub'} で続ける <span aria-hidden="true">↗</span>
            </a>
          ))}
        </div>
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
        <p className="muted small">
          すでに別のログイン方法を使っている場合は、その方法でログインしてから Account
          で追加してください。メールアドレスが同じでも、自動で結合しません。
        </p>
        <p className="privacy-note">
          <Icon name="lock" />
          クラウドへの記録と公開は、ログイン後に選べます。
        </p>
      </section>
    </BasicShell>
  );
}

function MorePage() {
  const links: [string, IconName, string, string][] = [
    ['/app/stats', 'chart', 'Statistics', '期間・言語別の読書統計'],
    ['/app/achievements', 'award', 'Achievements', '獲得した称号と進み具合'],
    ['/app/settings/account', 'account', 'Account & devices', 'ログイン方法と連携端末'],
    ['/app/settings/privacy', 'shield', 'Privacy & data', '公開範囲、記録の停止、保存、削除'],
  ];
  return (
    <div className="narrow-page">
      <PageHeader title="Your space" description="読書の振り返りとアカウントの管理" />
      <div className="more-links">
        {links.map(([to, icon, title, description]) => (
          <Link to={to} key={to}>
            <Icon name={icon} />
            <div>
              <strong>{title}</strong>
              <span>{description}</span>
            </div>
            <Icon name="chevron" />
          </Link>
        ))}
      </div>
    </div>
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
                <strong>{duration(data.active_ms)}</strong>
                <span>公開された読書時間</span>
              </p>
            )}
            {data.achievements !== null && data.achievements.length > 0 && (
              <>
                <h2>Milestones</h2>
                <Achievements items={data.achievements} />
              </>
            )}
            <p className="muted small">本人が選んだ情報だけを表示しています。</p>
          </section>
        )}
      </Resource>
    </BasicShell>
  );
}

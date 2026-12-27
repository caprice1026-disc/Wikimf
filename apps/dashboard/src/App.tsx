import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom';
import { apiUrl, ApiError, mutate, safeLoginReturn, setCsrfToken } from './api';
import { Achievements, EmptyState, ErrorNotice, MutationNotice, PageHeader, ReadingRow, Resource, StatRail, WeeklyChart } from './components';
import { useMutation, useResource } from './hooks';
import { periodQuery } from './format';
import { AccountPage, ActivityPage, ArticlePage, LibraryPage, PairingPage, PrivacyPage, StatsPage } from './pages';
import type { Achievement, Activity, Page, Privacy, PublicProfile, Stats, User } from './types';
import book from './book.svg';
import journal from './journal.webp';
import { Icon, type IconName } from './icons';

type AuthContextValue = {
  user: ReturnType<typeof useResource<User>>;
  privacy: ReturnType<typeof useResource<Privacy>>;
  refresh: () => void;
};
const AuthContext = createContext<AuthContextValue | null>(null);
export function useAuth() { return useContext(AuthContext)!; }
export function useTimezone() { const auth = useAuth(); return auth.privacy.data?.timezone || auth.user.data?.timezone || 'Asia/Tokyo'; }

const navigation: [string, string, IconName][] = [
  ['/app', 'Overview', 'home'], ['/app/library', 'Library', 'library'], ['/app/activity', 'Activity', 'history'],
  ['/app/stats', 'Statistics', 'chart'], ['/app/achievements', 'Achievements', 'award'],
];

export function App() {
  const location = useLocation();
  const needsAuth = location.pathname !== '/' && !location.pathname.startsWith('/u/');
  const user = useResource<User>(needsAuth ? '/me' : null);
  const privacy = useResource<Privacy>(user.data ? '/me/privacy' : null);
  useEffect(() => { setCsrfToken(user.data?.csrf_token || ''); }, [user.data]);
  useEffect(() => {
    const expired = () => { setCsrfToken(''); user.reload(); privacy.reload(); };
    window.addEventListener('wikimf:auth-expired', expired);
    return () => window.removeEventListener('wikimf:auth-expired', expired);
  }, []);
  return <AuthContext.Provider value={{ user, privacy, refresh: () => { user.reload(); privacy.reload(); } }}>{import.meta.env.VITE_LAN_TEST_MODE === '1' && <div role="note" className="lan-notice">LAN HTTP 検証用 · 専用テストユーザー · <a href="/lan-login">検証ログイン</a></div>}<Routes>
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
    <Route path="*" element={<BasicShell><EmptyState title="ページが見つかりません。" description="URL を確認するか、Overview へ戻ってください。" setup={false} /><Link className="button" to="/app">Overview へ</Link></BasicShell>} />
  </Routes></AuthContext.Provider>;
}

function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();
  if (user.loading) return <BasicShell><Resource value={user}>{() => null}</Resource></BasicShell>;
  if (user.error instanceof ApiError && user.error.status === 401) return <Navigate to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (user.error) return <BasicShell><ErrorNotice error={user.error} retry={user.reload} /></BasicShell>;
  return user.data ? <Outlet /> : <Navigate to="/login" replace />;
}

export function Brand({ to = '/app' }: { to?: string }) {
  return <Link className="wordmark" to={to}><img src={book} width="38" height="38" alt="" />wikimf</Link>;
}

export function ThemeButton() {
  const [choice, setChoice] = useState(() => {
    try { return localStorage.getItem('wikimf-theme'); }
    catch { return null; }
  });
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = choice ? choice === 'dark' : systemDark;
  useEffect(() => {
    if (choice) return;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [choice]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101a17' : '#f5f7f5');
  }, [dark]);
  const label = dark ? 'ライトモードに切り替え' : 'ダークモードに切り替え';
  return <button className="theme-toggle" aria-label={label} title={label} onClick={() => {
    const next = dark ? 'light' : 'dark';
    setChoice(next);
    try { localStorage.setItem('wikimf-theme', next); }
    catch { /* Keep the selected appearance for this view if storage is unavailable. */ }
  }}><Icon name={dark ? 'sun' : 'moon'} /></button>;
}

function BasicShell({ children }: { children: ReactNode }) {
  return <div className="basic-shell">
    <header><Brand to="/" /><div className="inline"><ThemeButton /><Link to="/app">ダッシュボード <Icon name="chevron" /></Link></div></header>
    <main>{children}</main>
    <footer>wikimf は Wikipedia・Wikimedia Foundation とは独立した非公式サービスです。</footer>
  </div>;
}

function AppShell() {
  const { user, privacy } = useAuth();
  const location = useLocation();
  const navigationType = useNavigationType();
  const scrollPositions = useRef(new Map<string, number>());
  useEffect(() => {
    const target = document.getElementById(location.hash.slice(1));
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    } else {
      document.getElementById('main-content')?.focus({ preventScroll: true });
    }
  }, [location.pathname, location.hash]);
  useLayoutEffect(() => {
    const key = location.pathname + location.search;
    const top = navigationType === 'POP' || location.state?.restoreScroll === true ? scrollPositions.current.get(key) || 0 : 0;
    let restoring = top > 0;
    const observer = new ResizeObserver(() => restore());
    function restore() {
      window.scrollTo({ top });
      if (document.documentElement.scrollHeight - innerHeight >= top) { restoring = false; observer.disconnect(); }
    }
    const save = () => {
      if (!restoring && window.location.pathname + window.location.search === key) scrollPositions.current.set(key, window.scrollY);
    };
    const cancel = () => { restoring = false; observer.disconnect(); };
    window.addEventListener('scroll', save, { passive: true });
    // Capture the last position before a Link changes the DOM; scroll events
    // can still be pending when the user immediately opens an article.
    document.addEventListener('click', save, true);
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    if (restoring) observer.observe(document.querySelector('#main-content')!);
    restore();
    return () => {
      observer.disconnect(); window.removeEventListener('scroll', save);
      document.removeEventListener('click', save, true);
      window.removeEventListener('wheel', cancel); window.removeEventListener('touchstart', cancel);
    };
  }, [location.key]);
  const recording = privacy.data?.collection_enabled ?? user.data?.collection_enabled;
  const initial = Array.from(user.data?.display_name || 'W')[0];
  const mobileNavigation: [string, string, IconName][] = [...navigation.slice(0, 3), ['/app/settings', 'More', 'more']];
  const currentSection = location.pathname.startsWith('/app/articles/')
    ? (typeof location.state?.returnTo === 'string' ? location.state.returnTo.split('?')[0] : '/app/library')
    : location.pathname;
  const navLinks = (links: typeof navigation, mobile = false) => links.map(([to, label, icon]) => {
    const current = currentSection === to || (mobile && to === '/app/settings' &&
      ['/app/stats', '/app/achievements', '/app/settings/account', '/app/settings/privacy'].includes(currentSection));
    return <Link key={to} to={to} aria-current={current ? 'page' : undefined}><Icon name={icon} />{label}</Link>;
  });

  return <div className="app-shell">
    <a href="#main-content" className="skip-link">本文へ移動</a>
    <aside className="sidebar" aria-label="ナビゲーションとアカウント">
      <Brand />
      <nav aria-label="メインナビゲーション">{navLinks(navigation)}</nav>
      <nav className="sidebar-settings" aria-label="設定">
        <NavLink to="/app/settings/account"><Icon name="account" />Account &amp; devices</NavLink>
        <NavLink to="/app/settings/privacy"><Icon name="shield" />Privacy &amp; data</NavLink>
      </nav>
      <div className="global-actions">
        <Link className={`collection-indicator ${recording ? 'enabled' : ''}`} to="/app/settings/privacy">
          <i />{privacy.loading ? '確認中' : recording ? '記録受付中' : '記録停止中'}
        </Link>
        <ThemeButton />
        <Link to="/app/settings/account" className="avatar" aria-label="アカウント設定">{initial}</Link>
      </div>
    </aside>
    <main id="main-content" className="main-content" tabIndex={-1}><Outlet /></main>
    <nav className="mobile-nav" aria-label="モバイルナビゲーション">{navLinks(mobileNavigation, true)}</nav>
  </div>;
}

function LandingPage() {
  return <BasicShell>
    <section className="landing-hero">
      <div>
        <p className="eyebrow">Wikipedia 読書記録</p>
        <h1>読み歩いた先に、<br />あなたの知識ログ。</h1>
        <p className="landing-description">気になる言葉をたどって出会った記事も、何度も読み返した記事も。Wikipedia の読書を一か所で振り返れます。</p>
        <Link className="button" to="/login">読書ログをはじめる <Icon name="arrow" /></Link>
        <p className="privacy-note"><Icon name="lock" />読書履歴は、最初から非公開。</p>
      </div>
      <img src={journal} width="1536" height="1024" alt="" />
    </section>
    <section className="landing-features">
      <article><Icon name="book" /><h2>いつもの Wikipedia を読む</h2><p>Android Reader と Chrome 拡張で、日本語と英語の記事を記録できます。</p></article>
      <article><Icon name="history" /><h2>読んだところから振り返る</h2><p>本文の表示状況と読書時間から、閲覧、途中まで、読了を推定。自分で変更もできます。</p></article>
      <article><Icon name="shield" /><h2>記録を自分で管理する</h2><p>記録の停止や履歴の保存・削除はいつでも可能です。公開する情報も自分で選べます。</p></article>
    </section>
  </BasicShell>;
}

function LoginPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo') || '/app';
  const allowedReturn = safeLoginReturn(returnTo);
  const error = params.get('error');
  if (user.data && !error) return <Navigate to={allowedReturn} replace />;
  return <BasicShell><section className="login-panel"><img className="login-art" src={journal} width="1536" height="1024" alt="" /><h1>続きは、あなたのページで。</h1><p>Google または GitHub でログインしてください。<br />Wikipedia のアカウントは必要ありません。</p><div className="login-buttons">{['google', 'github'].map(provider => <a className="button secondary" href={apiUrl(`/auth/${provider}/start?return_to=${encodeURIComponent(allowedReturn)}`)} key={provider}>{provider === 'google' ? 'Google' : 'GitHub'} で続ける <span aria-hidden="true">↗</span></a>)}</div>{error && <p role="alert" className="error-notice">{error === 'oauth_cancelled' ? 'ログインをキャンセルしました。もう一度試すか、現在のログインで続けてください。' : 'ログインを完了できませんでした。もう一度お試しください。'}</p>}{error && user.data && <Link className="button secondary" to={allowedReturn}>現在のログインで続ける</Link>}<p className="muted small">すでに別のログイン方法を使っている場合は、その方法でログインしてから Account で追加してください。メールアドレスが同じでも、自動で結合しません。</p><p className="privacy-note"><Icon name="lock" />クラウドへの記録と公開は、ログイン後に選べます。</p></section></BasicShell>;
}

function OverviewPage() {
  const { user, privacy } = useAuth();
  const timezone = useTimezone();
  const navigate = useNavigate();
  const stats = useResource<Stats>(`/me/stats?${periodQuery('7d', timezone)}`);
  const recent = useResource<Page<Activity>>('/me/activities?limit=12');
  const achievements = useResource<Page<Achievement>>('/me/achievements');
  const isPublic = privacy.data?.profile_public;

  return <>
    <header className="profile-header">
      <div>
        <h1>Reading journal</h1>
        <div className="profile-line">
          <span className="profile-name">{user.data?.display_name}</span>
          <Link className="privacy-badge" to="/app/settings/privacy">
            <Icon name={isPublic ? 'globe' : 'lock'} />
            {privacy.error ? '公開設定を確認できません' : privacy.loading ? '公開設定を確認中' : isPublic ? '選んだ情報を公開中' : '非公開'}
          </Link>
        </div>
      </div>
      <Link className="compact-search" to="/app/library#library-search" aria-label="ライブラリを検索"><Icon name="search" /></Link>
      <form className="overview-search" role="search" onSubmit={event => {
        event.preventDefault();
        const query = String(new FormData(event.currentTarget).get('query')).trim();
        navigate(query ? `/app/library?${new URLSearchParams({ query })}` : '/app/library');
      }}>
        <button aria-label="ライブラリを検索"><Icon name="search" /></button>
        <input type="search" name="query" maxLength={200} placeholder="ライブラリを検索" aria-label="ライブラリを検索" />
      </form>
    </header>
    <Resource value={stats}>{data => data.library.recorded_article_count === 0 && recent.data?.items.length === 0 ? null : <>
      <section className="overview-summary" aria-label="読書の概要">
        <StatRail stats={data} period="直近7日" />
        <div className="insight-chart">
          <div className="section-heading">
            <h2>Last 7 days</h2>
            <Link to="/app/stats" aria-label="統計を見る">統計を見る <Icon name="chevron" /></Link>
          </div>
          <WeeklyChart daily={data.daily} timezone={timezone} />
        </div>
      </section>
      {data.pending_recalculation && <p className="warning-note" role="status">再集計しています。数字は更新される場合があります。</p>}
    </>}</Resource>
    <div className="overview-grid">
      <section className="recent-section">
        <div className="section-heading"><h2>Recent reading</h2><Link to="/app/activity">すべて見る <Icon name="chevron" /></Link></div>
        <Resource value={recent}>{data => data.items.length ?
          <div className="reading-list">{data.items.map(item => <ReadingRow key={item.session_id} item={item} timezone={timezone} />)}</div>
          : <EmptyState />}</Resource>
      </section>
      <aside className="insights" aria-label="称号と記録の見方">
        <section>
          <div className="section-heading"><h2>Milestones</h2><Link to="/app/achievements" aria-label="称号を見る">称号を見る <Icon name="chevron" /></Link></div>
          <Resource value={achievements}>{data => data.items.length ?
            <Achievements items={data.items.slice().sort((a, b) => Number(b.earned) - Number(a.earned)).slice(0, 3)} /> :
            <p className="muted">最初の記録から、少しずつ称号が増えていきます。</p>}</Resource>
        </section>
        <details className="reading-help">
          <summary><Icon name="info" />記録の見方<Icon name="chevron" /></summary>
          <p>円は記事の本文を表示した割合です。表示状況と読書時間から読書状態を推定します。手動で状態を変えても、時間と推定文字数は増えません。</p>
          <Link to="/app/settings/privacy">記録と公開の設定 <Icon name="chevron" /></Link>
        </details>
      </aside>
    </div>
  </>;
}

function AchievementsPage() {
  const value = useResource<Page<Achievement>>('/me/achievements');
  return <>
    <PageHeader title="Achievements" description="読書の節目と、次の称号までの進み具合を確認できます。" />
    <Resource value={value}>{data => {
      const earned = data.items.filter(item => item.earned);
      const pending = data.items.filter(item => !item.earned);
      return <>
        <h2 className="section-label">これまでの節目</h2>
        {earned.length ? <Achievements items={earned} /> :
          <EmptyState title="最初の称号はこれからです" description="Android Reader や Chrome 拡張で読んだ記録が、称号の対象になります。" setup={false} />}
        {pending.length > 0 && <><h2 className="section-label">次の一歩</h2><Achievements items={pending} /></>}
      </>;
    }}</Resource>
    <p className="caption">記事の自動判定（閲覧・途中まで・読了）は、表示状況と読書時間から決まります。手動設定だけの記事は自動記録の記事数に含まず、手動で状態を変えても読書時間や称号の進捗は増えません。</p>
  </>;
}

function MorePage() {
  const links: [string, IconName, string, string][] = [
    ['/app/stats', 'chart', 'Statistics', '期間・言語別の読書統計'],
    ['/app/achievements', 'award', 'Achievements', '獲得した称号と進み具合'],
    ['/app/settings/account', 'account', 'Account & devices', 'ログイン方法と連携端末'],
    ['/app/settings/privacy', 'shield', 'Privacy & data', '公開範囲、記録の停止、保存、削除'],
  ];
  return <div className="narrow-page">
    <PageHeader title="Your space" description="読書の振り返りとアカウントの管理" />
    <div className="more-links">{links.map(([to, icon, title, description]) =>
      <Link to={to} key={to}>
        <Icon name={icon} /><div><strong>{title}</strong><span>{description}</span></div><Icon name="chevron" />
      </Link>)}
    </div>
  </div>;
}

function PublicProfilePage() {
  const { userId } = useParams();
  const value = useResource<PublicProfile>(`/profiles/${encodeURIComponent(userId || '')}`);
  return <BasicShell><Resource value={value}>{data => <section className="public-profile"><p className="eyebrow">WIKIPEDIA READING PROFILE</p><h1>{data.display_name}</h1>{data.active_ms !== null && <p className="public-time"><strong>{Math.floor(data.active_ms / 3_600_000)}h {Math.floor(data.active_ms / 60_000) % 60}m</strong><span>公開された読書時間</span></p>}{data.achievements !== null && data.achievements.length > 0 && <><h2>Milestones</h2><Achievements items={data.achievements} /></>}<p className="muted small">本人が選んだ情報だけを表示しています。</p></section>}</Resource></BasicShell>;
}

export function LogoutButton() {
  const value = useMutation();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  return <><button className="secondary" disabled={value.busy} onClick={async () => { if (await value.run(() => mutate('/auth/logout', 'POST'))) { setCsrfToken(''); refresh(); navigate('/login', { replace: true }); } }}>ログアウト</button><MutationNotice value={value} /></>;
}

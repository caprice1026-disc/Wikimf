import { useEffect, useLayoutEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { PageHeader } from './components';
import { useAuth } from './auth';
import { Icon, type IconName } from './icons';
import { usePagePosition } from './usePagePosition';
import book from './book.svg';

export function Brand({ to = '/app' }: { to?: string }) {
  return (
    <Link className="wordmark" to={to} aria-label="wikimf">
      <img src={book} width="38" height="38" alt="" />
      wikimf
    </Link>
  );
}

export function ThemeButton() {
  const [choice, setChoice] = useState(() => {
    try {
      return localStorage.getItem('wikimf-theme');
    } catch {
      return null;
    }
  });
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches
  );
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
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        'content',
        getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
      );
  }, [dark]);
  const label = dark ? 'ライトモードに切り替え' : 'ダークモードに切り替え';
  return (
    <button
      className="theme-toggle"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        setChoice(next);
        try {
          localStorage.setItem('wikimf-theme', next);
        } catch {
          /* Keep the selected appearance for this view if storage is unavailable. */
        }
      }}
    >
      <Icon name={dark ? 'sun' : 'moon'} />
    </button>
  );
}

export function BasicShell({ children }: { children: ReactNode }) {
  return (
    <div className="basic-shell">
      <header>
        <Brand to="/" />
        <div className="inline">
          <ThemeButton />
          <Link to="/app">
            ダッシュボード <Icon name="chevron" />
          </Link>
        </div>
      </header>
      <main>{children}</main>
      <footer>
        <a href="/privacy">プライバシーポリシー</a>
        <p>wikimf は Wikipedia・Wikimedia Foundation とは独立した非公式サービスです。</p>
      </footer>
    </div>
  );
}

type Destination = [path: string, label: string, icon: IconName, description?: string];

const reading: Destination[] = [
  ['/app', 'Overview', 'home'],
  ['/app/library', 'Library', 'library'],
  ['/app/activity', 'Activity', 'history'],
];
const reports: Destination[] = [
  ['/app/stats', 'Statistics', 'chart', '期間・言語別の読書統計'],
  ['/app/achievements', 'Achievements', 'award', '獲得した称号と進み具合'],
];
const settings: Destination[] = [
  ['/app/settings/account', 'Account & devices', 'account', 'アカウントと連携端末'],
  ['/app/settings/privacy', 'Privacy & data', 'shield', '公開範囲、記録の停止、保存、削除'],
];
const primary = [...reading, ...reports];
const mobile: Destination[] = [...reading, ['/app/settings', 'More', 'more']];

export function MorePage() {
  const links = [...reports, ...settings];
  return (
    <div className="narrow-page">
      <PageHeader title="Your space" description="読書の振り返りとアカウントの管理" />
      <div className="more-links">
        {links.map(([to, title, icon, description]) => (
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

function Navigation({
  items,
  current,
  label,
  className,
}: {
  items: Destination[];
  current: string;
  label: string;
  className?: string;
}) {
  return (
    <nav className={className} aria-label={label}>
      {items.map(([to, name, icon]) => (
        <Link to={to} key={to} aria-current={current === to ? 'page' : undefined}>
          <span className="nav-symbol">
            <Icon name={icon} />
          </span>
          <span className="nav-label">{name}</span>
        </Link>
      ))}
    </nav>
  );
}

function LibrarySearch() {
  const navigate = useNavigate();
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('query')).trim();
    navigate(query ? `/app/library?${new URLSearchParams({ query })}` : '/app/library');
  }
  return (
    <>
      <Link className="compact-search" to="/app/library#library-search" aria-label="ライブラリを検索">
        <Icon name="search" />
      </Link>
      <form className="overview-search" role="search" onSubmit={search}>
        <button aria-label="ライブラリを検索">
          <Icon name="search" />
        </button>
        <input
          type="search"
          autoComplete="off"
          name="query"
          maxLength={200}
          placeholder="ライブラリを検索"
          aria-label="ライブラリを検索"
        />
      </form>
    </>
  );
}

export function AppShell() {
  const { privacy, displayName, collectionEnabled: recording } = useAuth();
  const location = useLocation();
  usePagePosition();
  const initial = Array.from(displayName || 'W')[0];
  const current = location.pathname.startsWith('/app/articles/')
    ? typeof location.state?.returnTo === 'string'
      ? location.state.returnTo.split('?')[0]
      : '/app/library'
    : location.pathname;
  const currentTab = mobile.some(([to]) => to === current) ? current : '/app/settings';
  const status = privacy.loading ? '確認中' : recording === undefined ? '設定未確認' : recording ? '記録受付中' : '記録停止中';

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        本文へ移動
      </a>
      <header className="app-bar">
        <Brand />
        {location.pathname !== '/app/library' && <LibrarySearch />}
        <div className="global-actions">
          <Link
            className={`collection-indicator ${recording ? 'enabled' : ''}`}
            aria-label={status}
            title={status}
            to="/app/settings/privacy#recording"
          >
            <Icon name={privacy.loading || recording === undefined ? 'clock' : recording ? 'cloudDone' : 'cloudOff'} />
            <span>{status}</span>
          </Link>
          <ThemeButton />
          <Link to="/app/settings/account" className="avatar" aria-label="アカウント設定">
            {initial}
          </Link>
        </div>
      </header>
      <aside className="sidebar" aria-label="メニュー">
        <Navigation items={primary} current={current} label="メインナビゲーション" />
        <Navigation items={settings} current={current} label="設定" className="sidebar-settings" />
      </aside>
      <main id="main-content" className="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <Navigation
        items={mobile}
        current={currentTab}
        label="モバイルナビゲーション"
        className="mobile-nav"
      />
    </div>
  );
}

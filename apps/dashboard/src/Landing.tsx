import { Link } from 'react-router-dom';
import { Icon } from './icons';
import { Brand, PublicFooter, ThemeButton } from './Shell';
import desktop from './reading-week.png';
import mobile from './reading-mobile.png';
import android from './android-account.png';
import chrome from './chrome-link.png';

const releases = 'https://github.com/caprice1026-disc/Wikimf/releases';
const androidTag = 'android-v0.1.8-staging.1';
const androidApk = `${releases}/download/${androidTag}/wikimf-0.1.8-staging.apk`;
const chromeVersion = '0.2.0';
const chromeTag = `chrome-v${chromeVersion}`;
const chromeDownload = `${releases}/download/${chromeTag}/wikimf-chrome-${chromeVersion}.zip`;

function Introduction() {
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <h1 id="welcome-title">Wikipedia の読書を、<wbr /><span>自分だけの本棚に。</span></h1>
      <p>
        気になって開いた記事も、じっくり読んだ記事も。<br />
        スマホとパソコンの記録を一か所で振り返れます。
      </p>
      <div className="welcome-actions">
        <a className="button" href="/login">Web ではじめる <Icon name="arrow" /></a>
        <a className="button download-jump" href="#download">
          <Icon name="download" />アプリをダウンロード
        </a>
      </div>
      <p className="privacy-note"><Icon name="lock" />読書履歴は非公開。クラウド記録は最初はオフです。</p>
      <figure className="dashboard-preview">
        <a href={desktop} target="_blank" rel="noopener" aria-label="パソコンの画面を拡大（新しいタブ）">
          <img
            src={desktop} width="1600" height="1065" fetchPriority="high"
            alt="Web 版のホーム。最近読んだ記事に、読了や途中までの印と読書時間が並ぶ"
          />
        </a>
        <a href={mobile} target="_blank" rel="noopener" aria-label="スマホの画面を拡大（新しいタブ）">
          <img
            src={mobile} width="780" height="1568"
            alt="スマホで開いた Web 版。ダークモードで直近7日間の読書時間を曜日別に表示"
          />
        </a>
        <figcaption>画面を選ぶと拡大できます</figcaption>
      </figure>
    </section>
  );
}

function Downloads() {
  return (
    <section className="downloads" id="download" aria-labelledby="download-title">
      <h2 id="download-title">アプリをダウンロード</h2>
      <p>日本語版と英語版の Wikipedia に対応。<wbr />いつも読む端末から選べます。</p>
      <div className="platforms">
        <article>
          <div>
            <h3><Icon name="phone" />Android アプリ</h3>
            <p>専用アプリで記事を検索して、そのまま読めます。「アカウント」で「ログインを始める」を選び、「コードをコピーしてWebを開く」を押します。</p>
            <a className="button" href={androidApk}>
              <Icon name="download" />Android 検証版を入手
            </a>
            <p className="distribution">
              Android 8.0 以上 · APK · <a href={`${releases}/tag/${androidTag}`}>0.1.8 の詳細 <Icon name="external" /></a>
            </p>
          </div>
          <a className="platform-preview" href={android} target="_blank" rel="noopener" aria-label="Android アプリの画面を拡大（新しいタブ）">
            <img src={android} width="1080" height="2340" loading="lazy" alt="Android アプリのアカウント画面。「ログインを始める」から端末を連携" />
          </a>
        </article>
        <article>
          <div>
            <h3><Icon name="extension" />Chrome 拡張機能</h3>
            <p>パソコンの Chrome で、いつものように Wikipedia を読みながら記録できます。ZIP を展開して拡張機能を追加し、「アカウントと連携」を選びます。</p>
            <a className="button" href={chromeDownload}>
              <Icon name="download" />Chrome 版を入手（ZIP）
            </a>
            <p className="distribution">
              Chrome 114 以上 · <a href={`${releases}/tag/${chromeTag}`}>{chromeVersion} の導入手順 <Icon name="external" /></a>
            </p>
          </div>
          <a className="platform-preview" href={chrome} target="_blank" rel="noopener" aria-label="Chrome 拡張の画面を拡大（新しいタブ）">
            <img src={chrome} width="720" height="904" loading="lazy" alt="Chrome 拡張のポップアップ。「アカウントと連携」と確認コードの案内" />
          </a>
        </article>
      </div>
    </section>
  );
}

function GettingStarted() {
  return (
    <section className="start-guide" id="start" aria-labelledby="start-title">
      <h2 id="start-title">はじめ方</h2>
      <ol>
        <li>
          <h3><a href="/login">Web でログイン <Icon name="arrow" /></a></h3>
          <p>Google か GitHub を選びます。初めての方は共通のユーザー ID を作成します。登録済みの方は、いつもと同じ方法でログインしてください。</p>
        </li>
        <li>
          <h3><a href="#download">読む端末を連携 <Icon name="arrow" /></a></h3>
          <p>アプリか拡張機能で連携を始めます。端末に表示された8文字のコードを Web の確認ページに入力し、自分の端末だけを承認してください。</p>
        </li>
        <li>
          <h3><a href="/app/settings/privacy#recording">記録をオンにする <Icon name="arrow" /></a></h3>
          <p>Web の「全端末からのクラウド記録」をオンにして「設定を保存」を押します。Chrome 拡張では「この端末の新しい記録と送信を許可」もオンにします。</p>
        </li>
      </ol>
    </section>
  );
}

export function LandingPage() {
  return (
    <div className="landing">
      <header>
        <Brand to="/" />
        <nav aria-label="ページ内メニュー">
          <a href="#start">はじめ方</a>
          <a href="#download">ダウンロード</a>
        </nav>
        <ThemeButton />
        <Link className="button" to="/app">ログイン <Icon name="arrow" /></Link>
      </header>
      <main>
        <Introduction />
        <section className="reading-story">
          <h2>読みかけの記事に、<wbr />また出会える。</h2>
          <p>
            昨日スマホで読んだ記事を、今日はパソコンで。<br />
            本棚を検索したり、グラフから日付を選んだりして、読みかけの記事を見つけられます。
            読んだ範囲と時間から推定した読書状態は、自分で直せます。
          </p>
          <a href="/app">ダッシュボードを開く <Icon name="arrow" /></a>
        </section>
        <GettingStarted />
        <Downloads />
      </main>
      <PublicFooter />
    </div>
  );
}

// Synthetic API fixtures for the OIDC Dashboard. No live identity provider or backend required.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';

const base = process.env.DASHBOARD_URL || 'http://127.0.0.1:5173';
const browser =
  process.env.DASHBOARD_BROWSER === 'webkit'
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const problems = [];
page.on('pageerror', (error) => problems.push(error.message));
const now = new Date().toISOString();
const article = {
  article_id: '40000000-0000-4000-8000-000000000001',
  wiki: 'jawiki',
  page_id: 12345,
  title: '量子力学 — これはブラウザ検証用の合成データです',
  canonical_url: 'https://ja.wikipedia.org/wiki/量子力学',
};
const article2 = {
  ...article,
  article_id: '40000000-0000-4000-8000-000000000002',
  wiki: 'enwiki',
  title:
    'Elliptic curve cryptography and a deliberately long synthetic title for responsive verification',
  canonical_url: 'https://en.wikipedia.org/wiki/Elliptic_curve_cryptography',
};
const activity = {
  article,
  article_id: article.article_id,
  session_id: 'session-fixture-1',
  source: 'android_reader',
  session_started_at: now,
  state: 'partial',
  active_ms: 480000,
  estimated_read_chars: 2000,
  coverage: 0.5,
  evidence: 'inferred',
  judgement_policy_version: 'reading-v1',
  pending_sync: false,
  quarantined: false,
};
const record = {
  article,
  article_id: article.article_id,
  effective_state: 'partial',
  inferred_state: 'partial',
  manual_state: null,
  evidence: 'inferred',
  active_ms: 480000,
  estimated_read_chars: 2000,
  coverage: 0.5,
  last_read_at: now,
  activity_count: 1,
  pending_sync: false,
  activities: [activity],
};
let authenticated = false,
  records = [
    structuredClone(record),
    { ...structuredClone(record), article: article2, article_id: article2.article_id },
  ];
let activities = [
  activity,
  {
    ...activity,
    article: article2,
    article_id: article2.article_id,
    session_id: 'session-fixture-2',
    source: 'chrome_extension',
  },
];
let pendingPrivacyPatch;
let privacyFailure, failReadback = false, fixtureUser = 'fixture-user';
let pendingStats;
let reauthTarget;
let privacy = {
  collection_enabled: false,
  consent_version: null,
  profile_public: false,
  publish_total_time: false,
  publish_achievements: false,
  timezone: 'Asia/Tokyo',
};
let displayName = 'Reader fixture (@reader)';
let devices = [
  {
    device_id: '30000000-0000-4000-8000-00000000aaaa',
    display_name: 'Pixel fixture',
    source: 'android_reader',
    created_at: now,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    last_used_at: now,
    revoked: false,
  },
];
const mutations = [],
  requests = [];
let delayActivities = 0,
  failActivities = false,
  requireRecentAuth = false,
  reauthMode = 'cancelled',
  csrf = 'synthetic-csrf';
const earned = [
  {
    id: 'first-reading',
    name: 'First page',
    description: '検証用の節目',
    earned: true,
    progress: 1,
    target: 1,
  },
];
let allEarned = false;
const publicProfile = {
  user_id: 'public-fixture',
  display_name: 'Public fixture',
  active_ms: null,
  achievements: null,
};
const goals = [
  {
    id: 'reading-hour',
    name: '継続した読書',
    description: '読書時間を合計60分',
    earned: false,
    progress: 90_000,
    target: 3_600_000,
  },
  {
    id: 'footprints',
    name: '読書の足跡',
    description: '10記事の読書を自動で記録',
    earned: false,
    progress: 2,
    target: 10,
  },
];

await page.route('**/api/v1/**', async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace('/api/v1', '');
  const method = request.method();
  requests.push({ path, method, query: url.search });
  let status = 200,
    body = {};
  if (method !== 'GET') {
    mutations.push({
      path,
      method,
      body: request.postDataJSON(),
      csrf: request.headers()['x-csrf-token'],
    });
    assert.equal(request.headers()['x-csrf-token'], csrf, 'management mutation carries CSRF');
  }
  if (path === '/profiles/fixture-user' && !privacy.profile_public) {
    status = 404;
    body = { error: { code: 'profile_not_found' } };
  } else if (path.startsWith('/profiles/')) body = publicProfile;
  else if (!authenticated) {
    status = 401;
    body = { error: { code: 'authentication_required' } };
  } else if (
    requireRecentAuth &&
    ((path === '/me/privacy' &&
      method === 'PATCH' &&
      ['profile_public', 'publish_total_time', 'publish_achievements'].some(
        (key) => request.postDataJSON()[key] === true && !privacy[key]
      )) ||
      (method === 'DELETE' && ['/me', '/me/history'].includes(path)))
  ) {
    status = 403;
    body = { error: { code: 'reauthentication_required' } };
  } else if (path === '/auth/logout') {
    assert.equal(method, 'POST');
    authenticated = false;
  } else if (path === '/auth/oidc/reauthenticate') {
    assert.equal(method, 'POST');
    reauthTarget = url.searchParams.get('return_to');
    assert.ok(['/app/settings/account', '/app/settings/privacy'].includes(reauthTarget));
    body = { authorization_url: `${base}/api/v1/auth/oidc/start?reauth=fixture` };
  } else if (path === '/auth/oidc/start') {
    assert.equal(method, 'GET');
    assert.equal(url.searchParams.get('reauth'), 'fixture');
    assert.ok(reauthTarget);
    const target = reauthTarget;
    reauthTarget = undefined;
    if (reauthMode === 'success') {
      requireRecentAuth = false;
      csrf = 'synthetic-csrf-rotated';
    }
    const result = reauthMode === 'success' ? 'reauthenticated=1' : `reauth_error=reauthentication_${reauthMode}`;
    return route.fulfill({ status: 303, headers: { location: `${base}${target}?${result}` } });
  } else if (path === '/me') {
    if (method === 'DELETE') {
      assert.equal(request.postDataJSON().confirmation, 'DELETE');
      authenticated = false;
      records = [];
      activities = [];
      body = { deleted: true };
    } else
      body = {
        user_id: fixtureUser,
        display_name: displayName,
        csrf_token: csrf,
        recent_auth_until: requireRecentAuth ? null : new Date(Date.now() + 600000).toISOString(),
        timezone: privacy.timezone,
        recording_epoch: 1,
        collection_enabled: privacy.collection_enabled,
      };
  } else if (path === '/me/privacy') {
    if (method === 'PATCH') {
      assert.equal(
        Object.values(request.postDataJSON()).includes(null),
        false,
        'PATCH omits unset consent instead of sending null'
      );
      assert.equal(Object.hasOwn(request.postDataJSON(), 'display_name'), false);
      const { visibility_limit: limit, ...changes } = request.postDataJSON();
      const next = { ...privacy, ...changes };
      if (limit && next.profile_public && ['profile_public', 'publish_total_time', 'publish_achievements']
        .some((key) => next[key] && !(privacy.profile_public && privacy[key]) && !(limit.profile_public && limit[key]))) {
        return route.fulfill({ status: 409, json: { error: { code: 'visibility_conflict' } } });
      }
      if (privacyFailure === 'before') return route.fulfill({ status: 503 });
      privacy = next;
      if (privacyFailure === 'after') return route.fulfill({ status: 503 });
      if (privacyFailure === 'disconnect') return route.abort();
    }
    if (method === 'GET' && failReadback) return route.abort();
    body = privacy;
    // The write is committed, but the client hasn't received its response yet.
    if (method === 'PATCH' && pendingPrivacyPatch) await pendingPrivacyPatch.promise;
  } else if (path === '/me/stats') {
    if (pendingStats) await pendingStats.promise;
    body = {
      library: {
        recorded_article_count: records.length,
        qualified_article_count: records.filter((item) => item.inferred_state).length,
        state_counts: {
          viewed: 0,
          partial: records.filter((item) => item.effective_state === 'partial').length,
          completed: records.filter((item) => item.effective_state === 'completed').length,
        },
        completed_inferred_count: 0,
        completed_self_reported_count: records.filter((item) => item.manual_state === 'completed')
          .length,
      },
      activity: {
        activity_count: activities.length,
        qualified_article_count: new Set(activities.map((item) => item.article_id)).size,
        active_ms: activities.length * 480000,
        estimated_unique_read_chars: activities.length * 2000,
      },
      daily: [{ date: now.slice(0, 10), active_ms: activities.length * 480000 }],
      by_wiki: {
        jawiki: { active_ms: 480000, activity_count: 1 },
        enwiki: { active_ms: 480000, activity_count: 1 },
      },
      pending_recalculation: false,
      as_of: now,
      timezone: url.searchParams.get('timezone') || 'Asia/Tokyo',
    };
  } else if (path === '/me/activities') {
    if (delayActivities) await new Promise((resolve) => setTimeout(resolve, delayActivities));
    if (failActivities) {
      status = 503;
      body = { error: { code: 'temporarily_unavailable' } };
    } else
      body = {
        items: activities.filter(
          (item) => !url.searchParams.get('source') || item.source === url.searchParams.get('source')
        ),
        next_cursor: null,
      };
  } else if (path === '/me/articles')
    body = {
      items: records.filter(
        (item) =>
          (!url.searchParams.get('state') || item.effective_state === url.searchParams.get('state')) &&
          (!url.searchParams.get('query') || item.article.title.includes(url.searchParams.get('query')))
      ),
      next_cursor: null,
    };
  else if (path.endsWith('/state')) {
    const item = records.find((item) => path.includes(item.article_id));
    item.manual_state = method === 'PUT' ? request.postDataJSON().state : null;
    item.effective_state = item.manual_state || item.inferred_state;
    activities = activities.map((a) =>
      a.article_id === item.article_id
        ? {
            ...a,
            article_state: item.effective_state,
            article_manual_state: item.manual_state,
            article_evidence: item.manual_state ? 'self_reported' : 'inferred',
          }
        : a
    );
    item.activities = activities.filter((a) => a.article_id === item.article_id);
    body = method === 'PUT' ? item : { restored: true };
  } else if (path.match(/^\/me\/articles\/[^/]+\/history$/)) {
    records = records.filter((item) => !path.includes(item.article_id));
    activities = activities.filter((item) => !path.includes(item.article_id));
    body = { deleted: true, recording_epoch: 1 };
  } else if (path.startsWith('/me/articles/')) {
    body = records.find((item) => path.endsWith(item.article_id));
    if (!body) {
      status = 404;
      body = { error: { code: 'article_not_found' } };
    }
  } else if (path === '/me/achievements')
    body = {
      items: [
        ...earned.map((item) => ({
          ...item,
          earned: records.length > 0,
          progress: records.length ? 1 : 0,
        })),
        ...goals.map((item) => (allEarned ? { ...item, earned: true, progress: item.target } : item)),
      ],
    };
  else if (path === '/me/devices') body = { items: devices };
  else if (path.startsWith('/me/devices/')) {
    assert.equal(method, 'DELETE');
    const selected = devices.find((item) => path === `/me/devices/${item.device_id}`);
    assert.ok(selected);
    selected.revoked = true;
    body = { revoked: true };
  } else if (path.endsWith('/approve')) {
    const { user_code } = request.postDataJSON();
    if (user_code === '00000000') {
      status = 400;
      body = { error: { code: 'invalid_user_code' } };
    } else if (path.includes('/expired/')) {
      status = 410;
      body = { error: { code: 'device_link_expired' } };
    } else {
      assert.equal(user_code, 'A3F09B2C');
      body = { approved: true };
    }
  } else if (path.startsWith('/device-links/'))
    body = {
      link_id: path.split('/').at(-1),
      display_name: path.endsWith('/phone') ? 'Android fixture' : 'Chrome fixture',
      source: path.endsWith('/phone') ? 'android_reader' : 'chrome_extension',
      scopes: ['reading:write', 'reading:read', 'profile:read'],
      expires_at: path.endsWith('/phone') ? '2099-01-01T15:05:01.123456Z' : new Date(Date.now() + 300_000).toISOString(),
      approved: false,
    };
  else if (path === '/me/history') {
    records = [];
    activities = [];
    body = { deleted: true, recording_epoch: 2 };
  } else if (path === '/me/export')
    body = { export_version: 1, user: { display_name: displayName }, articles: records };
  else {
    status = 404;
    body = { error: { code: 'fixture_route_missing' } };
  }
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
});

async function capture(name, fullPage = true) {
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(document.getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished));
  });
  const path = fileURLToPath(new URL(`../output/redesign-${name}-fixture.png`, import.meta.url));
  return page.screenshot({ path, fullPage });
}

async function checkSavingAcrossSettings() {
  const tabs = page.getByRole('navigation', { name: '設定の切り替え' });
  const zone = page.getByLabel('タイムゾーン');
  await tabs.getByRole('link', { name: '記録と公開設定' }).click();
  await zone.selectOption('UTC');
  pendingPrivacyPatch = Promise.withResolvers();
  try {
    const posted = page.waitForRequest(
      (req) => req.method() === 'PATCH' && req.url().endsWith('/me/privacy')
    );
    await page.getByRole('button', { name: '設定を保存', exact: true }).click();
    await posted;
    await tabs.getByRole('link', { name: 'アカウント', exact: true }).click();
    await page.getByText(displayName, { exact: true }).waitFor();
    await tabs.getByRole('link', { name: '記録と公開設定' }).click();
    await zone.waitFor();
    assert.equal(await zone.isDisabled(), true);
    assert.equal(await page.getByRole('switch', { name: /公開プロフィール/ }).isDisabled(), true);
  } finally {
    pendingPrivacyPatch.resolve();
    pendingPrivacyPatch = undefined;
  }
  await page.waitForFunction(() => {
    const zone = document.querySelector('.privacy-form select');
    return zone && !zone.matches(':disabled') && zone.value === 'UTC';
  });
  await zone.selectOption('Asia/Tokyo');
  await page.getByRole('button', { name: '設定を保存', exact: true }).click();
  await page.getByText('プライバシー設定を保存しました。').waitFor();
  assert.deepEqual(mutations.at(-1).body, { timezone: 'Asia/Tokyo' });
  await tabs.getByRole('link', { name: 'アカウント', exact: true }).click();
  await page.getByText(displayName, { exact: true }).waitFor();
}

async function checkEmptyJournal() {
  await page.waitForLoadState('networkidle');
  const original = privacy;
  const empty = page.getByRole('heading', { name: 'まだ読書記録がありません。' });
  const recording = page.getByRole('link', { name: '記録の設定を確認' });
  assert.equal(await recording.count(), 0);
  privacy = { ...privacy, collection_enabled: false };
  await page.reload();
  assert.equal(await empty.evaluate((el) => el.tagName), 'H3');
  await recording.click();
  await page.locator('#recording:focus').waitFor();
  assert.equal(await page.getByRole('switch', { name: /全端末からのクラウド記録/ }).isChecked(), false);
  await page.waitForLoadState('networkidle');

  records = [
    {
      ...record,
      inferred_state: null,
      manual_state: 'completed',
      effective_state: 'completed',
      evidence: 'self_reported',
      coverage: null,
      activity_count: 0,
      last_read_at: null,
      estimated_read_chars: 0,
      active_ms: 0,
      activities: [],
    },
  ];
  pendingStats = Promise.withResolvers();
  try {
    await page.goto(`${base}/app`);
    await page.locator('.recent-section').waitFor();
    await page.locator('.recent-section .skeleton-list').waitFor({ state: 'hidden' });
    assert.equal(await empty.count(), 0, 'do not assume the library is empty before stats arrive');
    assert.equal(await recording.count(), 0);
  } finally {
    pendingStats.resolve();
    pendingStats = undefined;
  }
  await page.getByRole('heading', { name: '自動計測した読書活動はまだありません。' }).waitFor();
  assert.equal(await empty.count(), 0);
  assert.equal(await page.locator('.stat-rail dd').first().textContent(), '1記事');
  await page.getByRole('link', { name: '本棚を見る' }).click();
  await page.locator('.library-row').getByText('手動設定').waitFor();
  await page.getByRole('searchbox').fill('記事のない検索語');
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await page.getByRole('heading', { name: '条件に合う記事がありません。', level: 2 }).waitFor();
  assert.equal(await recording.count(), 0);
  await page.locator('.empty-state').getByRole('button', { name: '検索・絞り込みを解除' }).click();
  await page.locator('.library-row').first().waitFor();
  assert.equal(new URL(page.url()).search, '');
  await page.goto(`${base}/app/activity?from=2026-01-02&to=2026-01-02`);
  await page.locator('.empty-state').getByRole('button', { name: '期間と絞り込みを解除' }).click();
  await page
    .getByRole('heading', { name: '自動計測した読書活動はまだありません。', level: 2 })
    .waitFor();
  assert.equal(new URL(page.url()).search, '');
  await page.waitForLoadState('networkidle');
  records = [];
  privacy = original;
  await page.goto(`${base}/app`);
  await empty.waitFor();
}

async function checkYurufuwaLink(container) {
  const link = container.getByRole('link', { name: /^ゆるふわシステム/ });
  await link.waitFor({ state: 'visible' });
  assert.equal(await link.getAttribute('href'), 'https://yurufuwasystem.dev/');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
}

async function checkLanding() {
  const start = requests.length;
  const releases = 'https://github.com/caprice1026-disc/Wikimf/releases';
  await page.goto(`${base}/`);
  await page.getByRole('heading', { name: /Wikipedia の読書を/, level: 1 }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Web ではじめる' }).getAttribute('href'), '/login');
  const nav = page.getByRole('navigation', { name: 'ページ内メニュー' });
  await nav.getByRole('link', { name: 'はじめ方' }).press('Enter');
  await page.locator('#start:target').waitFor();
  assert.equal(await page.locator('#start li').count(), 3);
  await page.getByRole('link', { name: 'アプリをダウンロード' }).click();
  await page.locator('#download:target').waitFor();
  const download = page.locator('#download .button');
  assert.equal(await download.count(), 2);
  assert.equal(await download.first().getAttribute('href'),
    releases + '/download/android-v0.1.8-staging.1/wikimf-0.1.8-staging.apk');
  assert.equal(await download.last().getAttribute('href'),
    releases + '/download/chrome-v0.2.0/wikimf-chrome-0.2.0.zip');
  assert.equal(await page.getByRole('link', { name: /0\.2\.0 の導入手順/ }).getAttribute('href'),
    releases + '/tag/chrome-v0.2.0');
  const examples = page.getByRole('link', { name: /画面を拡大/ });
  assert.equal(await examples.count(), 4);
  for (const link of await examples.all()) {
    await link.scrollIntoViewIfNeeded();
    await link.locator('img').evaluate((img) => img.decode());
    assert.ok(await link.evaluate((a) =>
      a.origin === location.origin && a.href === a.querySelector('img').src && a.relList.contains('noopener')
    ));
  }
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `landing ${width}px`);
    for (const action of await download.all()) {
      const box = await action.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width && box.height >= 44);
    }
  }
  assert.deepEqual(requests.slice(start), [], 'public landing does not read account data');
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function checkLoginAndRedirects() {
  const policy = page.getByRole('link', { name: 'プライバシーポリシー', exact: true });
  await page.goto(`${base}/`);
  await capture('landing-desktop');
  await checkYurufuwaLink(page.locator('footer'));
  await policy.click();
  await page.getByRole('heading', { name: 'プライバシーポリシー', level: 1 }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/privacy');
  await checkYurufuwaLink(page.locator('footer'));
  assert.ok(await page.locator('#delete').getByRole('link', { name: '記録と公開設定' }).isVisible());
  await page.locator('#sharing').getByText(/共通のユーザー ID/).waitFor();
  await page.locator('#delete').getByText(/共通アカウントとほかのサービスのデータは残ります/).waitFor();
  await page.goto(`${base}/app`);
  await page.getByRole('heading', { name: 'wikimf にログイン' }).waitFor();
  assert.equal(await policy.getAttribute('href'), '/privacy');
  await capture('login-desktop');
  await checkYurufuwaLink(page.locator('footer'));
  const login = page.getByRole('link', { name: '共通アカウントでログイン', exact: true });
  const start = new URL(await login.getAttribute('href'), base);
  assert.equal(start.pathname, '/api/v1/auth/oidc/start');
  assert.equal(start.searchParams.get('return_to'), '/app');
  assert.equal(await page.locator('a[href*="/auth/"]').count(), 1);
  const loginStart = requests.length;
  for (const logged of [false, true]) {
    authenticated = logged;
    const target = '/link-device/12345678-1234-4234-8234-123456789abc?source=android';
    await page.goto(`${base}/login?error=oauth_cancelled&returnTo=${encodeURIComponent(target)}`);
    await page.getByRole('heading', { name: '端末を連携するためにログイン' }).waitFor();
    await page.getByRole('alert').filter({ hasText: 'ログインをキャンセルしました' }).waitFor();
    const retry = await login.getAttribute('href');
    assert.equal(new URL(retry, base).searchParams.get('return_to'), target);
    const resume = page.getByRole('link', { name: '現在のログインで続ける', exact: true });
    if (logged) await resume.waitFor();
    assert.equal(await resume.count(), logged ? 1 : 0);
  }
  for (const target of [
    'https://evil.invalid/app',
    '//evil.invalid/app',
    '/app?token=secret',
    '/app#fragment',
    '/application',
  ]) {
    await page.goto(`${base}/login?error=oauth_failed&returnTo=${encodeURIComponent(target)}`);
    await page.getByRole('alert').waitFor();
    await page.getByRole('link', { name: '現在のログインで続ける', exact: true }).waitFor();
    assert.equal(new URL(await login.getAttribute('href'), base).searchParams.get('return_to'), '/app');
  }
  assert.equal(
    requests.slice(loginStart).some((item) => item.path === '/me/privacy'),
    false
  );
}

async function checkOverviewAndSearch() {
  authenticated = true;
  await page.goto(`${base}/app`);
  await page.getByRole('heading', { name: '読書のまとめ', exact: true }).waitFor();
  await page.locator('.profile-name').filter({ hasText: 'Reader fixture' }).waitFor();
  await page.getByRole('link', { name: article.title }).waitFor();
  await page.locator('.daily-column').last().waitFor();
  assert.equal(await page.locator('.stat-rail dd').count(), 4);
  assert.equal(await page.locator('.overview-search input').getAttribute('autocomplete'), 'off');
  assert.deepEqual(await page.locator('.stat-rail dt span').allTextContents(), [
    '現在',
    '現在',
    '直近7日',
    '直近7日',
  ]);
  assert.equal(await page.locator('.daily-column').count(), 7);
  assert.equal(
    await page.getByRole('link', { name: /曜日の読書時間.*分.*この日に読み始めた記事を見る/ }).count(),
    7
  );
  assert.equal(await page.getByRole('meter').first().getAttribute('aria-valuenow'), '50');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: 'ライトモードに切り替え' }).waitFor();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'ダークモードに切り替え' }).waitFor();
  await capture('overview-desktop');
  assert.equal(await page.locator('body').evaluate((el) => el.scrollWidth > window.innerWidth), false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const firstReading = page.getByRole('link', { name: article.title });
  await firstReading.focus();
  assert.ok(
    await firstReading.evaluate(
      (el) => document.activeElement === el && parseFloat(getComputedStyle(el).outlineWidth) >= 3
    ),
    'keyboard focus remains visible'
  );
  assert.equal(
    await page
      .locator('.reading-row')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
    'reduced motion disables transitions'
  );
  await page.getByRole('button', { name: 'ダークモードに切り替え' }).click();
  await capture('overview-dark-desktop');
  await page.getByRole('button', { name: 'ライトモードに切り替え' }).click();

  await page.getByText(/曜日を選ぶと、その日に読み始めた記事/).waitFor();
  const day = page.locator('.daily-column').first();
  const date = await day.locator('time').getAttribute('datetime');
  await day.click();
  await page.waitForURL(`**/app/activity?from=${date}&to=${date}`);
  assert.equal(await page.getByLabel('開始日').inputValue(), date);
  assert.equal(await page.getByLabel('終了日').inputValue(), date);
  await page.goBack();
  const quickSearch = page.getByRole('searchbox', { name: '本棚を検索' });
  await quickSearch.fill('  量子  ');
  await quickSearch.press('Enter');
  await page.waitForURL(/\/app\/library\?query=/);
  assert.equal(new URL(page.url()).searchParams.get('query'), '量子');
  await page.locator('.library-row').getByRole('link', { name: article.title }).waitFor();
  assert.equal(await page.locator('.library-row').count(), 1);
  await page
    .getByRole('status')
    .filter({ hasText: /「量子」の検索結果\s*1件/ })
    .waitFor();
}

async function checkAchievementsAndRoutes() {
  await page.goto(`${base}/app/achievements`);
  await page.getByRole('heading', { name: '称号', exact: true }).waitFor();
  const readingGoal = page
    .locator('.achievement')
    .filter({ has: page.getByRole('heading', { name: '継続した読書', exact: true }) });
  await readingGoal.getByText('1.5 / 60 分', { exact: true }).waitFor();
  assert.equal(await readingGoal.locator('p').innerText(), '読書時間を合計60分');
  assert.equal(await readingGoal.locator('progress').getAttribute('value'), '1.5');
  assert.equal(await readingGoal.locator('progress').getAttribute('max'), '60');
  assert.equal(await page.getByText('2 / 10 記事', { exact: true }).count(), 1);
  assert.ok(
    await page
      .getByText('手動で状態を変えても読書時間や称号の進捗は増えません。', { exact: false })
      .count()
  );
  await readingGoal.getByText('あと58.5分').waitFor();
  await page.getByText('あと8記事').waitFor();
  await page.getByText('1 / 3 獲得').waitFor();
  allEarned = true;
  await page.reload();
  await page.getByText('すべての称号を獲得しました。').waitFor();
  await page.getByText('3 / 3 獲得').waitFor();
  assert.equal(await page.getByText('次の一歩').count(), 0);
  assert.equal(await page.getByText(/次の称号まで/).count(), 0);
  allEarned = false;
  for (const [path, title, name] of [
    ['activity', '読書履歴', 'activity'],
    ['stats', '読書統計', 'stats'],
    ['achievements', '称号', 'achievements'],
    ['settings', 'その他', 'more'],
    ['settings/account', 'アカウントと端末', 'account'],
  ]) {
    await page.goto(`${base}/app/${path}`);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(
      await page.locator('body').evaluate((el) => el.scrollWidth > window.innerWidth),
      false,
      `${name} desktop has no overflow`
    );
    await capture(`${name}-desktop`);
  }
}

// The link's inline text box is smaller than the row's ::after hit area.
async function checkArticleTarget(link) {
  await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const target = await link.evaluate((el) => {
    const row = el.closest('.library-row, .reading-main').getBoundingClientRect();
    const text = el.getBoundingClientRect();
    const points = [
      [text.left + 6, text.top + 8],
      [row.left + 10, row.top + 10],
      [row.right - 10, row.bottom - 10],
      [row.left + row.width / 2, row.top + row.height / 2],
    ];
    return {
      height: row.height,
      hits: points.map(([x, y]) => document.elementFromPoint(x, y)?.closest('a') === el),
    };
  });
  assert.ok(target.height >= 44 && target.hits.every(Boolean), JSON.stringify(target));
}

async function checkFirstUseAndSearch() {
  const before = privacy;
  const originalDevices = devices;
  const first = records.find((item) => item.article_id === article.article_id).article;
  const title = first.title;
  first.title = '固定記事';
  const save = page.getByRole('button', { name: '設定を保存', exact: true });
  const toggle = page.getByRole('switch', { name: /全端末からのクラウド記録/ });
  async function visibleBetweenBars(locator) {
    const bounds = await locator.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const nav = document.querySelector('.mobile-nav')?.getBoundingClientRect();
      const header = document.querySelector('.app-bar')?.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, start: header?.bottom || 0, end: nav?.height ? nav.top : innerHeight };
    });
    assert.ok(bounds.top >= bounds.start && bounds.bottom <= bounds.end, JSON.stringify(bounds));
  }
  try {
    for (const [width, height] of [[2048, 926], [320, 640], [640, 360]]) {
      privacy = { ...before, collection_enabled: false, consent_version: null };
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/app/settings/privacy#recording`);
      await toggle.waitFor();
      const count = mutations.length;
      await toggle.check();
      await page.getByText('未保存の変更があります').waitFor();
      await visibleBetweenBars(save);
      assert.equal(mutations.length, count, 'switch alone must not persist settings');
      assert.equal(privacy.collection_enabled, false);
      await save.click();
      await page.getByText('プライバシー設定を保存しました。').waitFor();
      assert.deepEqual(mutations.at(-1).body, { collection_enabled: true, consent_version: 'privacy-v1' });
      await page.getByRole('link', { name: /端末の設定を見る/ }).click();
      await page.locator('#devices:focus').waitFor();
    }
    for (const [width, size] of [[320, 16], [320, 32], [375, 32]]) {
      privacy = { ...before, profile_public: false, collection_enabled: false, consent_version: null };
      await page.setViewportSize({ width, height: 640 });
      await page.goto(`${base}/app/settings/privacy`);
      await toggle.waitFor();
      await page.evaluate((px) => { document.documentElement.style.fontSize = px + 'px'; }, size);
      const publish = page.getByRole('switch', { name: /公開プロフィール/ });
      await publish.press('Space');
      await visibleBetweenBars(publish);
      if (size === 16) await capture('mobile-publish-switch', false);
      await toggle.press('Space');
      await visibleBetweenBars(toggle);
      await page.keyboard.press('Tab');
      const policy = page.locator('.save-summary a:focus');
      await visibleBetweenBars(policy);
      await page.keyboard.press('Tab');
      await visibleBetweenBars(page.locator('.privacy-form button[type="submit"]:focus'));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    privacy = { ...before, collection_enabled: true };
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${base}/app/settings/privacy#recording`);
    // The hash alone keeps the previous multi-switch draft in this document.
    await page.reload();
    await toggle.waitFor();
    assert.ok(await toggle.isChecked());
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    const count = mutations.length;
    await toggle.press('Space');
    await page.getByText('未保存の変更があります').waitFor();
    await page.keyboard.press('Tab');
    assert.ok(await save.evaluate((button) => document.activeElement === button));
    await visibleBetweenBars(save);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Space');
    assert.equal(await save.count(), 0);
    assert.equal(mutations.length, count, 'reverting the draft must not send any change');
    await page.goto(`${base}/app`);
    await checkArticleTarget(page.locator('.recent-section .article-title').first());
    await page.goto(`${base}/app/library`);
    const options = page.getByRole('button', { name: /絞り込み・並び順/ });
    assert.equal(await options.getAttribute('aria-expanded'), 'false');
    await options.click();
    await page.getByRole('combobox', { name: '言語' }).selectOption('jawiki');
    await page.waitForURL(/wiki=jawiki/);
    await page.getByRole('searchbox').fill('固定記事');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    const result = page.locator('.library-results:focus');
    await result.getByText(/「固定記事」の検索結果/).waitFor();
    await visibleBetweenBars(result.locator('.result-count'));
    const link = page.getByRole('link', { name: '固定記事', exact: true });
    await visibleBetweenBars(link);
    await checkArticleTarget(link);
    for (const back of ['link', 'history']) {
      await link.press('Enter');
      const returnLink = page.locator('a.back-link');
      await returnLink.waitFor();
      if (back === 'link') await returnLink.click();
      else await page.goBack();
      await page.locator('a.article-title:focus').waitFor();
      await visibleBetweenBars(link);
      assert.ok(page.url().includes('wiki=jawiki'));
    }
    devices = [];
    await link.press('Enter');
    const settings = page.getByRole('link', { name: 'アカウントの記録設定' });
    await settings.waitFor();
    assert.ok((await settings.boundingBox()).height >= 44);
    await settings.click();
    await page.locator('#recording:focus').waitFor();
    await visibleBetweenBars(toggle);
  } finally {
    first.title = title;
    privacy = before;
    devices = originalDevices;
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
}

async function checkArticleRecordingGuide() {
  const original = devices;
  const android = original[0];
  const chrome = { ...android, source: 'chrome_extension', device_id: 'other' };
  const revoked = { ...android, revoked: true };
  const expired = { ...chrome, expires_at: now };
  const guide = page.getByRole('link', { name: 'アカウントの記録設定' });
  try {
    for (const [items, visible] of [
      [[android], false], [[revoked, chrome], false], [[expired], true], [[revoked], true],
    ]) {
      devices = items;
      await page.goto(`${base}/app/articles/${article.article_id}`, { waitUntil: 'networkidle' });
      await page.locator('.article-state').waitFor();
      assert.equal(await guide.isVisible(), visible, JSON.stringify(items));
    }
    const failure = (route) => route.fulfill({ status: 503 });
    await page.route('**/me/devices', failure);
    try {
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.article-state').waitFor();
      assert.equal(await guide.count(), 0);
    } finally {
      await page.unroute('**/me/devices', failure);
    }
  } finally {
    devices = original;
  }
}

async function checkLibraryAndArticleState() {
  delayActivities = 1500;
  await page.goto(`${base}/app`);
  await page.locator('.recent-section .skeleton-list').waitFor();
  await capture('loading-desktop');
  await page.getByRole('link', { name: article.title }).waitFor();
  delayActivities = 0;

  await page.goto(`${base}/app/library`);
  await page.getByRole('link', { name: article.title }).waitFor();
  await capture('library-desktop');
  await page.getByRole('searchbox').fill('量子');
  await page.getByRole('combobox', { name: '言語' }).selectOption('jawiki');
  await page.waitForURL(/wiki=jawiki/);
  assert.equal(
    await page.getByRole('searchbox').inputValue(),
    '量子',
    'changing a filter keeps the draft query'
  );
  await page.getByRole('button', { name: '検索・絞り込みを解除' }).click();
  await page.waitForURL('**/app/library');
  assert.equal(await page.getByRole('searchbox').inputValue(), '');
  await page.getByRole('searchbox').fill('量子');
  const searchResponse = page.waitForResponse(
    (response) => response.url().includes('/me/articles?') && response.url().includes('query=')
  );
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await page.waitForURL(/query=/);
  await searchResponse;
  assert.ok(requests.some((item) => item.path === '/me/articles' && item.query.includes('query=')));
  await page.getByRole('link', { name: article.title }).click();
  await page.locator('.history-section .reading-row').waitFor();
  assert.equal(
    await page.locator('.history-section a').count(),
    0,
    'record details do not link back to themselves'
  );
  await page.locator('.history-section').getByText('8分', { exact: true }).waitFor();
  await page.getByRole('radio', { name: '✓ 読了' }).check();
  const beforeManualSave = requests.length;
  await page.getByRole('button', { name: '手動設定を保存' }).click();
  await page.getByText('読書状態を更新しました。').waitFor();
  assert.deepEqual(
    requests
      .slice(beforeManualSave)
      .filter((req) => req.path.startsWith('/me/articles/'))
      .map((req) => req.method),
    ['PUT']
  );
  await page.getByText('手動設定', { exact: true }).first().waitFor();
  assert.equal(records[0].manual_state, 'completed');
  assert.equal(records[0].active_ms, 480000);
  await page.goto(`${base}/app`);
  const manualRow = page
    .locator('.reading-row')
    .filter({ has: page.getByRole('link', { name: article.title }) });
  await manualRow.locator('.status-chip.completed').waitFor();
  assert.equal(await manualRow.locator('.manual-state-label').textContent(), '手動設定');
  assert.ok((await manualRow.locator('.session-state-label').textContent()).includes('途中まで'));
  await page.getByRole('link', { name: article.title }).click();
  await page.getByRole('button', { name: '自動推定に戻す' }).click();
  await page.getByText('自動推定', { exact: true }).first().waitFor();
  assert.equal(records[0].manual_state, null);
  const deleteButton = page.getByRole('button', { name: 'この記事を履歴から削除' });
  await deleteButton.focus();
  await deleteButton.press('Enter');
  assert.equal(await page.locator('dialog .success-notice').count(), 0);
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセル' }).click();
  assert.ok(
    await deleteButton.evaluate((button) => button === document.activeElement),
    'cancel restores keyboard focus'
  );
  assert.equal(records.length, 2);
  await page.getByRole('button', { name: 'この記事を履歴から削除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除する', exact: true }).click();
  // The article was opened from Overview, so deletion returns to that context.
  await page.waitForURL(/\/app$/);
  await page.reload();
  await page.getByRole('link', { name: article2.title }).waitFor();
  assert.equal(await page.getByRole('link', { name: article.title }).count(), 0);
}

async function checkPrivacyAndAccount() {
  await page.goto(`${base}/app/settings/privacy`);
  const saveSettings = page.getByRole('button', { name: '設定を保存', exact: true });
  const publishTime = page.getByRole('switch', { name: /総読書時間を公開/ });
  await publishTime.waitFor();
  assert.equal(await saveSettings.count(), 0);
  await publishTime.check();
  await page.getByText('未保存の変更があります').waitFor();
  await publishTime.uncheck();
  assert.equal(await saveSettings.count(), 0, 'reverting changes removes the save area');
  await publishTime.check();
  pendingPrivacyPatch = Promise.withResolvers();
  try {
    await saveSettings.click();
    await page.getByText('保存しています…').waitFor();
    assert.equal(
      await page.getByRole('switch', { name: /全端末からのクラウド記録/ }).isDisabled(),
      true
    );
    assert.equal(await page.getByLabel('タイムゾーン').isDisabled(), true);
    assert.equal(await saveSettings.isDisabled(), true);
  } finally {
    pendingPrivacyPatch.resolve();
    pendingPrivacyPatch = undefined;
  }
  await page.getByText('プライバシー設定を保存しました。').waitFor();
  assert.equal(privacy.collection_enabled, false);
  assert.equal(privacy.consent_version, null);
  assert.deepEqual(
    mutations.at(-1).body,
    { publish_total_time: true, visibility_limit: {
      profile_public: false, publish_total_time: true, publish_achievements: false,
    } },
    'do not overwrite other settings'
  );
  await page.getByRole('switch', { name: /全端末からのクラウド記録/ }).check();
  assert.equal(await page.locator('.privacy-form .success-notice').count(), 0);
  await page.getByRole('button', { name: '設定を保存', exact: true }).click();
  await page.getByText('プライバシー設定を保存しました。').waitFor();
  assert.equal(privacy.consent_version, 'privacy-v1');
  assert.deepEqual(mutations.at(-1).body, { collection_enabled: true, consent_version: 'privacy-v1' });
  assert.equal(privacy.publish_total_time, true);
  assert.equal(privacy.profile_public, false);
  assert.equal(privacy.publish_achievements, false);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /JSON をダウンロード/ }).click();
  assert.ok((await download).suggestedFilename().endsWith('.json'));
  await page.locator('.export-panel .success-notice').waitFor();
  await page.getByRole('button', { name: '履歴をすべて削除', exact: true }).click();
  assert.equal(await page.locator('dialog .success-notice').count(), 0);
  await page.getByRole('dialog').getByText(/端末内の履歴や未送信記録.*JSON.*一括削除されません/).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセル' }).click();

  await page.goto(`${base}/app/settings/account`);
  const account = page.getByRole('link', { name: '共通アカウントの設定を開く' });
  await page.getByText(displayName, { exact: true }).waitFor();
  assert.equal(await account.getAttribute('href'), 'https://auth.yurufuwasystem.dev/realms/yurufuwa/account/');
  assert.equal(await page.getByRole('textbox', { name: '表示名' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '連携する' }).count(), 0);
  displayName = '@reader';
  await page.reload();
  await page.getByText(displayName, { exact: true }).waitFor();
  assert.equal(await page.getByText(/Reader fixture/).count(), 0, 'cleared display name is not reused');
  displayName = 'Reader fixture (@reader)';
  await page.reload();
  await page.getByText(displayName, { exact: true }).waitFor();
  await checkSavingAcrossSettings();
  await page.getByText(/読書記録の最終送信/).waitFor();
  devices[0].last_used_at = null;
  await page.reload();
  await page.getByText(/読書記録の送信なし/).waitFor();
  await checkIdenticalDevices();
}

async function checkIdenticalDevices() {
  const before = devices;
  const chrome = { ...before[0], display_name: 'Chrome', source: 'chrome_extension', last_used_at: null };
  devices = [
    { ...chrome, device_id: '30000000-0000-4000-8000-111111abcdef' },
    { ...chrome, device_id: '30000000-0000-4000-8000-222222abcdef' },
    { ...chrome, device_id: '30000000-0000-4000-8000-333333fedcba', expires_at: now },
  ];
  const start = mutations.length;
  try {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.reload();
    const list = page.locator('#devices');
    const rows = list.locator('.management-row');
    await list.getByText('期限切れ', { exact: true }).waitFor();
    await list.evaluate((section) => section.scrollIntoView({ block: 'start' }));
    await capture('mobile-devices', false);
    await rows.first().evaluate((row) => row.scrollIntoView({ block: 'start' }));
    await capture('mobile-device-numbers', false);
    assert.equal(await list.getByText('読書記録の送信なし', { exact: true }).count(), 2);
    const dialog = page.getByRole('dialog');
    await list.getByRole('button', { name: /端末を解除.*期限切れ/ }).click();
    await dialog.getByText(/期限切れのため、未送信記録を同期できません/).waitFor();
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    assert.equal(mutations.length, start);
    for (const [index, number] of ['111111-abcdef', '222222-abcdef'].entries()) {
      const row = rows.nth(index);
      const details = await row.getByText(/連携 · 端末番号/).innerText();
      assert.ok(details.includes(number));
      assert.ok(!details.includes(devices[index].device_id));
      const action = row.getByRole('button', { name: new RegExp('端末を解除.*Chrome.*' + number) });
      await action.click();
      await dialog.getByText(details, { exact: true }).waitFor();
      await dialog.getByText(/端末番号が一致/).waitFor();
      await dialog.getByText(/必要な記録は解除前に同期/).waitFor();
      assert.equal(await dialog.getAttribute('aria-describedby'), 'confirm-copy');
      if (!index) {
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.ok(await action.evaluate((button) => document.activeElement === button));
        assert.equal(mutations.length, start);
      } else {
        await dialog.getByRole('button', { name: '解除する', exact: true }).click();
        await page.getByText(/連携を解除しました/).waitFor();
        await list.getByText('期限切れ', { exact: true }).waitFor();
        assert.equal(await list.getByText(/222222-abcdef|解除済み/).count(), 0);
        assert.equal(await rows.count(), 2);
      }
    }
    assert.deepEqual(mutations.slice(start).map(({ path, method }) => [path, method]), [
      [`/me/devices/${devices[1].device_id}`, 'DELETE'],
    ]);
    assert.deepEqual(devices.map((item) => item.revoked), [false, true, false]);
    assert.equal(await rows.first().getByRole('button').isEnabled(), true);
    assert.equal(await rows.nth(1).getByRole('button').isEnabled(), true);
    devices.push({ ...chrome, device_id: '40000000-0000-4000-8000-111111abcdef' });
    devices.push({ ...chrome, device_id: 'incomplete' });
    await page.reload();
    await rows.first().getByText(/端末番号で区別できない/).waitFor();
    for (const index of [0, 2, 3]) {
      const row = rows.nth(index);
      assert.ok(await row.getByRole('button').isDisabled());
      assert.equal(await row.getByRole('link').getAttribute('href'), '/privacy#contact');
    }
    devices = devices.filter((device) => device.revoked);
    await page.reload();
    await list.getByText('現在、連携している端末はありません。').waitFor();
    assert.equal(await rows.count(), 0);
    assert.equal(await list.locator('.device-hint').count(), 0);
  } finally {
    devices = before;
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
}

async function checkInterruptedPrivacy() {
  const before = privacy;
  const publish = page.getByRole('switch', { name: /公開プロフィール/ });
  const record = page.getByRole('switch', { name: /全端末からのクラウド記録/ });
  const submit = page.locator('.privacy-form button[type="submit"]');
  const tabs = page.getByRole('navigation', { name: '設定の切り替え' });
  const verify = page.getByRole('button', { name: '現在の設定を確認' });
  const summary = page.locator('.save-summary');
  const readProfile = () => page.evaluate(async () => (await fetch('/api/v1/profiles/fixture-user')).status);
  try {
    for (const stage of ['after', 'before', 'disconnect']) {
      privacy = { ...before, profile_public: false, collection_enabled: false, publish_total_time: true, publish_achievements: false };
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${base}/app/settings/privacy`);
      await publish.press('Space');
      await record.press('Space');
      await record.press('Space');
      assert.equal(await summary.locator('li').count(), 1);
      assert.match(await summary.innerText(), /公開プロフィール.*オン/);
      assert.match(await summary.innerText(), /誰でも.*総読書時間/);
      assert.equal(await submit.innerText(), '公開して保存');
      await capture('mobile-privacy-review', false);
      privacyFailure = stage;
      await submit.click();
      await verify.waitFor();
      privacyFailure = undefined;
      assert.equal(await readProfile(), stage === 'before' ? 404 : 200);
      assert.deepEqual(mutations.at(-1).body, {
        profile_public: true,
        visibility_limit: { profile_public: true, publish_total_time: true, publish_achievements: false },
      });
      const attempts = mutations.length;
      assert.equal(await page.getByText('未保存の変更があります').count(), 0);
      assert.equal(await page.locator('.privacy-form .error-notice').count(), 0);
      assert.ok(await record.isDisabled(), 'do not mix unrelated changes into a retry');
      await publish.uncheck();
      await tabs.getByRole('link', { name: 'アカウント' }).click();
      await tabs.getByRole('link', { name: '記録と公開設定' }).click();
      await verify.waitFor();
      assert.equal(await publish.isChecked(), false);
      assert.equal(await submit.innerText(), '非公開にして保存');
      assert.equal(mutations.length, attempts);
      assert.ok(await submit.isEnabled());
      assert.match(await summary.innerText(), /公開プロフィール.*オフ/);
      privacy.timezone = 'UTC';
      failReadback = stage === 'disconnect';
      if (stage === 'before') await verify.press('Enter');
      else await verify.click();
      if (failReadback) {
        await page.getByText(/設定を読み込めません/).waitFor();
        assert.ok(await verify.isVisible());
        await submit.click();
        await page.getByText('プライバシー設定を保存しました。').waitFor();
        assert.deepEqual(mutations.at(-1).body, { profile_public: false });
      } else {
        await page.getByText(/現在の設定を取得しました/).waitFor();
        assert.equal(requests.filter((item) => item.path === '/me/privacy').at(-1).query, '?confirm=true');
        assert.equal(mutations.length, attempts);
        if (stage === 'after') {
          assert.match(await page.locator('.confirmed-settings').innerText(), /確認時点は誰でも.*総読書時間/);
          assert.match(await summary.innerText(), /保存後のプロフィールは非公開/);
          await submit.press('Enter');
          await page.getByText('プライバシー設定を保存しました。').waitFor();
          assert.deepEqual(mutations.at(-1).body, { profile_public: false });
        } else {
          await page.getByText(/保存は不要です/).waitFor();
        }
      }
      failReadback = false;
      assert.equal(privacy.timezone, 'UTC');
      assert.equal(await submit.count(), 0);
      assert.equal(await readProfile(), 404);
    }
    // A privacy reduction is independent of an unresolved opt-in.
    privacyFailure = 'before';
    await publish.check();
    await record.check();
    await submit.click();
    await verify.waitFor();
    privacyFailure = undefined;
    await publish.uncheck();
    await page.getByRole('button', { name: '非公開への変更だけ保存' }).click();
    await page.getByText('プロフィールを非公開にしました。').waitFor();
    assert.deepEqual(mutations.at(-1).body, { profile_public: false });
    assert.equal(privacy.collection_enabled, false);
    assert.equal(await record.isChecked(), true);
    await record.uncheck();
    assert.equal(await submit.count(), 0);
    // An uncommitted request can also be cancelled after checking the server.
    privacyFailure = 'before';
    await publish.check();
    await submit.click();
    await verify.waitFor();
    privacyFailure = undefined;
    await verify.click();
    await page.getByText(/現在の設定を取得しました/).waitFor();
    await publish.uncheck();
    await page.getByText(/保存は不要です/).waitFor();
    assert.equal(await submit.count(), 0);
    // A fresh GET can also confirm a successful write without sending it again.
    privacyFailure = 'after';
    await publish.check();
    await submit.click();
    await verify.waitFor();
    privacyFailure = undefined;
    const sent = mutations.length;
    privacy.publish_total_time = false;
    privacy.publish_achievements = true;
    await verify.click();
    await page.getByText(/現在の設定を取得しました/).waitFor();
    const confirmed = await page.locator('.confirmed-settings').innerText();
    assert.match(confirmed, /確認時点は誰でも.*獲得した称号/);
    assert.doesNotMatch(confirmed, /総読書時間/);
    assert.equal(await submit.count(), 0);
    assert.equal(mutations.length, sent);
    assert.ok(await publish.isChecked());

    privacyFailure = 'before';
    await publish.uncheck();
    await submit.click();
    await verify.waitFor();
    privacyFailure = undefined;
    fixtureUser = 'different-reader';
    const attempts = mutations.length;
    await submit.click();
    await page.waitForFunction(() => !document.querySelector('.privacy-form .save-actions')
      && document.querySelector('.privacy-form input[role=switch]'));
    assert.equal(mutations.length, attempts, 'never retry for a different user');
  } finally {
    fixtureUser = 'fixture-user';
    privacy = before;
    privacyFailure = undefined;
    failReadback = false;
    await page.setViewportSize({ width: 1280, height: 900 });
  }
}

async function checkConcurrentVisibility() {
  const before = privacy;
  const publish = page.getByRole('switch', { name: /公開プロフィール/ });
  const titles = page.getByRole('switch', { name: /称号を公開/ });
  const submit = page.locator('.privacy-form button[type="submit"]');
  const summary = page.locator('.save-summary');
  const verify = page.getByRole('button', { name: '現在の設定を確認' });
  try {
    for (const parent of [true, false]) {
      privacy = { ...before, profile_public: false, publish_total_time: true, publish_achievements: false };
      await page.goto(`${base}/app/settings/privacy`);
      await (parent ? publish : titles).check();
      if (parent) assert.doesNotMatch(await summary.innerText(), /称号/);
      else assert.match(await summary.innerText(), /総読書時間、称号と達成条件も非公開/);
      const start = mutations.length;
      const other = parent ? 'publish_achievements' : 'profile_public';
      const field = parent ? 'profile_public' : 'publish_achievements';
      privacy[other] = true;
      await submit.click();
      await page.getByText(/別の画面で公開設定が変わった/).waitFor();
      assert.equal(privacy[field], false);
      assert.equal(await submit.count(), 0);
      assert.equal(await page.getByText(/保存結果が不明/).count(), 0);
      await verify.click();
      await page.getByText(/現在の設定を取得しました/).waitFor();
      assert.equal(mutations.length, start + 1);
      assert.match(await summary.innerText(), /誰でも.*総読書時間.*称号と達成条件/);
      assert.equal(await submit.innerText(), '公開して保存');
      await submit.click();
      await page.getByText('プライバシー設定を保存しました。').waitFor();
      assert.deepEqual(mutations.at(-1).body, {
        [field]: true,
        visibility_limit: { profile_public: true, publish_total_time: true, publish_achievements: true },
      });
      assert.equal(privacy.profile_public && privacy.publish_achievements, true);
    }
    await titles.uncheck();
    privacy.profile_public = false;
    await submit.click();
    await page.getByText('プライバシー設定を保存しました。').waitFor();
    assert.deepEqual(mutations.at(-1).body, { publish_achievements: false });
    assert.equal(privacy.profile_public, false);
    assert.match(await page.locator('.confirmed-settings').innerText(), /確認時点のプロフィールは非公開/);
  } finally {
    privacy = before;
  }
}

async function checkReauthenticationAndPairing() {
  // A stale session cannot expand visibility. Reauthentication does not replay the mutation.
  requireRecentAuth = true;
  await page.goto(`${base}/app/settings/privacy`);
  await page.getByRole('switch', { name: /公開プロフィール/ }).check();
  await page.getByRole('button', { name: '公開して保存', exact: true }).click();
  await page.getByRole('link', { name: '本人確認へ進む →' }).waitFor();
  assert.equal(privacy.profile_public, false);
  await page.getByRole('link', { name: '本人確認へ進む →' }).click();
  await page.getByRole('button', { name: '本人確認を始める', exact: true }).click();
  await page.getByRole('heading', { name: '共通アカウントで本人確認' }).waitFor();
  assert.equal(await page.getByRole('dialog').getByRole('combobox').count(), 0);
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセル', exact: true }).click();
  assert.equal(mutations.filter((item) => item.path.includes('/reauthenticate')).length, 0);
  await page.getByRole('button', { name: '本人確認を始める', exact: true }).click();
  await capture('reauth-dialog-desktop', false);
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセル', exact: true }).click();
  await page.getByRole('button', { name: '本人確認を始める', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '本人確認に進む' }).click();
  await page.getByText('本人確認をキャンセルしました。設定や履歴は変更していません。').waitFor();
  assert.equal(privacy.profile_public, false);
  reauthMode = 'identity_mismatch';
  await page.getByRole('button', { name: '本人確認を始める', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '本人確認に進む' }).click();
  await page.getByRole('alert').filter({ hasText: '共通アカウントと一致しませんでした' }).waitFor();
  assert.equal(privacy.profile_public, false);
  assert.equal(requireRecentAuth, true);
  reauthMode = 'success';
  await page.getByRole('button', { name: '本人確認を始める', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '本人確認に進む' }).click();
  await page
    .getByText('✓ 本人確認が完了しました。設定や履歴は変更していません。', { exact: true })
    .waitFor();
  assert.equal(
    privacy.profile_public,
    false,
    'successful reauth does not automatically repeat settings change'
  );
  await page.getByRole('switch', { name: /公開プロフィール/ }).check();
  await page.getByRole('button', { name: '公開して保存', exact: true }).click();
  await page.getByText('✓ プライバシー設定を保存しました。', { exact: true }).waitFor();
  assert.equal(privacy.profile_public, true);
  assert.equal(mutations.at(-1).csrf, 'synthetic-csrf-rotated');

  await page.goto(`${base}/app/settings/account`);
  await page.getByRole('button', { name: '本人確認を始める', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '本人確認に進む' }).click();
  await page
    .getByText('✓ 本人確認が完了しました。設定や履歴は変更していません。', { exact: true })
    .waitFor();
  assert.equal(mutations.at(-1).path, '/auth/oidc/reauthenticate');
  assert.equal(new URL(page.url()).pathname, '/app/settings/account');
  assert.equal(requests.some(({ path }) => path.startsWith('/me/identities')), false);
  await page.getByRole('button', { name: 'ログアウト', exact: true }).click();
  await page.getByRole('link', { name: '共通アカウントでログイン' }).waitFor();
  assert.equal(mutations.at(-1).path, '/auth/logout');
  assert.equal(authenticated, false);
  authenticated = true;
  await page.goto(`${base}/link-device/link-fixture`);
  await page.getByRole('heading', { name: 'Chrome fixture' }).waitFor();
  assert.equal(mutations.filter((item) => item.path.endsWith('/approve')).length, 0);
  const code = page.getByLabel('端末に表示された確認コード');
  const approve = page.getByRole('button', { name: 'この端末を承認する' });
  await code.fill('ZZZZZZZZ');
  assert.ok(await approve.isDisabled());
  await code.fill('00000000');
  await approve.click();
  await page.getByText(/確認コードが違います/).waitFor();
  await page.waitForFunction(() => document.activeElement?.selectionEnd === 8);
  await page.keyboard.type('a3f09b2c');
  await code.press('Enter');
  await page.getByRole('heading', { name: '端末の連携を承認しました。' }).waitFor();
  await page.getByText(/Chrome 拡張を開き直す/).waitFor();
  const originalViewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${base}/link-device/phone`);
  await page.getByText('1月2日 00:05まで（日本時間）', { exact: true }).waitFor();
  const account = page.locator('.pairing-account');
  await account.getByText(displayName, { exact: true }).waitFor();
  assert.ok(await account.evaluate((node) =>
    node.querySelector('strong').getBoundingClientRect().top >= node.querySelector('span').getBoundingClientRect().bottom - 1
  ));
  assert.ok(await code.evaluate((node) => node.getBoundingClientRect().bottom <= innerHeight),
    'The whole input fits on a small phone without scrolling');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: '別のアカウントでログイン' }).click();
  await page.getByRole('heading', { name: '端末を連携するためにログイン' }).waitFor();
  assert.equal(authenticated, false);
  assert.equal(mutations.at(-1).path, '/auth/logout');
  assert.equal(new URL(page.url()).searchParams.get('returnTo'), '/link-device/phone');
  authenticated = true;
  await page.goto(`${base}/link-device/phone`);
  await code.fill('A3F09B2C');
  await approve.click();
  await page.getByText(/Android アプリに自動でログイン/).waitFor();
  assert.equal(await page.getByText(/「連携を確認」/).count(), 0);
  await page.setViewportSize(originalViewport);
  await page.goto(`${base}/link-device/expired`);
  await code.fill('A3F09B2C');
  await approve.click();
  await page.getByText(/新しいコードを発行し/).waitFor();
  assert.ok(await approve.isDisabled());
  assert.ok(await code.isDisabled());
}

async function checkDatesAndPeriods() {
  const beforeInvalid = requests.length;
  await page.goto(`${base}/app/activity?from=2026-02-30`);
  await page.getByRole('alert').filter({ hasText: '日付を確認' }).waitFor();
  await page.getByRole('link', { name: /記録受付中|記録停止中/ }).waitFor();
  await page.goto(`${base}/app/activity?from=2026-04-20&to=2026-04-19`);
  await page.getByRole('alert').filter({ hasText: '開始日以降' }).waitFor();
  assert.equal(
    requests.slice(beforeInvalid).some((item) => item.path === '/me/activities'),
    false
  );
  await page.getByLabel('終了日').fill('2026-04-20');
  await page.locator('.activity-list').waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);

  await page.goto(`${base}/app/stats?timezone=Invalid%2FZone&period=7d`);
  await page.getByRole('heading', { name: '日ごとの読書時間' }).waitFor();
  assert.ok(
    requests.some((item) => item.path === '/me/stats' && item.query.includes('timezone=Asia%2FTokyo'))
  );
  await page.getByLabel('タイムゾーン').selectOption('America/New_York');
  await page.waitForURL(/America%2FNew_York/);
  await page.getByRole('group', { name: 'America/New_York の日別読書時間' }).waitFor();
  assert.equal(await page.locator('.daily-bar').count(), 7, 'include days without reading');
  const recordedDays = page.getByText('読書記録のある日だけを表示しています。');
  assert.equal(await recordedDays.count(), 0);
  const month = page.getByRole('radio', { name: '直近30日' });
  await month.click();
  await page.locator('.stat-rail dt').filter({ hasText: '直近30日' }).first().waitFor();
  await recordedDays.waitFor();
  await page.getByRole('heading', { name: '直近30日の活動' }).waitFor();
  assert.ok(await month.isChecked());
  assert.equal(new URL(page.url()).searchParams.get('period'), '30d');
  await page.getByRole('radio', { name: '全期間' }).click();
  await page.locator('.stat-rail dt').filter({ hasText: '全期間' }).first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get('period'), 'all');
  await recordedDays.waitFor();
  const allTime = new URLSearchParams(requests.findLast((item) => item.path === '/me/stats').query);
  assert.equal(allTime.get('timezone'), 'America/New_York');
  assert.ok(!allTime.has('from') && !allTime.has('to'), 'all-time selection clears both boundaries');

  await page.getByRole('radio', { name: '今日' }).click();
  await page.getByRole('heading', { name: '今日の活動' }).waitFor();
  assert.deepEqual(await page.locator('.stat-rail dt span').allTextContents(), [
    '現在',
    '現在',
    '今日',
    '今日',
  ]);
  assert.equal(await recordedDays.count(), 0);
}

async function checkPublicProfile() {
  assert.equal(authenticated, false);
  const publicStart = requests.length;
  const desktop = page.viewportSize();
  const profile = page.locator('.public-profile');
  const heading = profile.getByRole('heading', { level: 2, name: '獲得した称号', exact: true });
  const badges = [
    ...goals,
    { id: 'two-languages', name: '二つの言語', description: '日英それぞれ1件の読書活動', target: 2 },
  ].map((goal) => ({ ...goal, earned: true, progress: goal.target }));
  await page.setViewportSize({ width: 320, height: 640 });
  for (const [ms, items, units] of [
    [null, null, []],
    [4_104_000, null, ['1時間', '8分']],
    [(1_234 * 60 + 56) * 60_000, null, ['1,234時間', '56分']],
    [null, [], []],
    [null, badges, []],
    [4_104_000, badges, ['1時間', '8分']],
  ]) {
    publicProfile.active_ms = ms;
    publicProfile.achievements = items;
    await page.goto(`${base}/u/public-fixture`);
    await profile.getByRole('heading', { name: 'Public fixture' }).waitFor();
    const visible = items ?? [];
    assert.equal(await profile.locator('progress, .achievement-progress').count(), 0);
    for (const size of [16, 32]) {
      await page.evaluate((px) => { document.documentElement.style.fontSize = px + 'px'; }, size);
      const text = await profile.innerText();
      assert.equal(await profile.getByText('総読書時間', { exact: true }).isVisible(), ms !== null);
      assert.deepEqual(
        await profile.locator('.public-time strong').allInnerTexts(),
        units.length ? [units.join('')] : []
      );
      if (!units.length) assert.doesNotMatch(text, /1時間8分|1,234時間56分/);
      assert.doesNotMatch(text.replaceAll(',', ''), /4104000|3600000|\/ 60 分|\/ 10 記事|あと58\.5分/);
      assert.equal(await heading.isVisible(), visible.length > 0);
      assert.equal(await profile.locator('h2').count(), visible.length ? 1 : 0);
      assert.deepEqual(await profile.locator('h3').allInnerTexts(), visible.map((item) => item.name));
      assert.deepEqual(
        await profile.locator('.achievement p').allInnerTexts(),
        visible.map((item) => `達成条件\n${item.description}`)
      );
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const unbroken = await profile.locator('.keep-together').evaluateAll((parts) =>
        parts
          .filter((el) => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))
          .map((el) => el.textContent)
      );
      assert.deepEqual(unbroken, visible.length ? [...units, '60分', '10記事', '1件'] : units);
      if (visible.length) await capture(`public-${ms ? 'both' : 'badges'}-${size}`);
    }
  }
  await page.setViewportSize(desktop);
  assert.equal(
    requests.slice(publicStart).some((item) => item.path.startsWith('/me')),
    false,
    'public page requests no private API'
  );
  assert.equal(await page.getByRole('link', { name: article2.title }).count(), 0);
}

async function checkPartialErrorRetry() {
  failActivities = true;
  await page.goto(`${base}/app`);
  await page.getByRole('alert').waitFor();
  await page.getByRole('heading', { name: '直近7日間' }).waitFor();
  await capture('partial-error-desktop');
  failActivities = false;
  await page.getByRole('button', { name: '再試行', exact: true }).click();
  await page.getByRole('link', { name: article2.title }).waitFor();
}

async function checkCompactLayouts() {
  await checkYurufuwaLink(page.locator('.sidebar'));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  assert.ok(
    await page.evaluate(() => {
      const labels = [...document.querySelectorAll('.column-track strong')].map((el) =>
        el.getBoundingClientRect()
      );
      return (
        document.documentElement.scrollWidth <= window.innerWidth &&
        labels.length === 7 &&
        labels.every(
          (box, i) => box.right <= window.innerWidth && (!i || box.top >= labels[i - 1].bottom)
        )
      );
    }),
    '200% text fits a narrow phone with all seven chart values readable'
  );
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('font-size');
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('overview-phone');
  assert.equal(
    await page.locator('body').evaluate((el) => el.scrollWidth > window.innerWidth),
    false,
    'phone overview has no horizontal overflow'
  );
  assert.ok(
    await page.locator('.stat-rail').evaluate((el) => el.scrollWidth <= el.clientWidth),
    'all four metrics fit at once'
  );
  assert.ok(
    await page
      .locator('.reading-main .article-title')
      .evaluate(
        (el) =>
          el.getBoundingClientRect().bottom <
          document.querySelector('.mobile-nav').getBoundingClientRect().top
      ),
    'first reading is visible above the phone tabs'
  );
  await page.getByRole('button', { name: 'ダークモードに切り替え' }).click();
  await capture('overview-dark-phone');
  await page.getByRole('button', { name: 'ライトモードに切り替え' }).click();
  await page.getByRole('link', { name: '本棚を検索' }).click();
  await page.locator('#library-search:focus').waitFor();
  assert.equal(await page.locator('#library-search').getAttribute('autocomplete'), 'off');
  for (const input of await page.locator('.filter-bar input, .filter-bar select').all()) {
    assert.ok(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize) >= 16));
  }
  await page.getByRole('link', { name: article2.title }).waitFor();
  assert.equal(
    await page.locator('body').evaluate((el) => el.scrollWidth > window.innerWidth),
    false,
    'long library title wraps'
  );
  await capture('library-phone');
  await page.getByRole('link', { name: article2.title }).click();
  await page.getByRole('heading', { name: article2.title }).waitFor();
  assert.equal(
    await page.locator('body').evaluate((el) => el.scrollWidth > window.innerWidth),
    false,
    'article record has no horizontal overflow'
  );
  await capture('article-phone');
  await page.getByRole('link', { name: 'その他', exact: true }).click();
  await checkYurufuwaLink(page.locator('.more-links'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function checkHistoryAndAccountDeletion() {
  await page.goto(`${base}/app/settings/privacy`);
  await page.getByRole('heading', { name: '公開範囲', exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  await capture('privacy-phone');
  await page.getByRole('button', { name: '履歴をすべて削除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除する', exact: true }).click();
  await page.waitForURL(/\/app$/);
  await page.getByRole('heading', { name: 'まだ読書記録がありません。' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'まだ読書記録がありません。' }).waitFor();
  assert.equal(records.length, 0);
  await checkEmptyJournal();
  await capture('empty-light-phone');
  await page.getByRole('button', { name: 'ダークモードに切り替え' }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await capture('empty-dark-phone');
  await page.getByRole('link', { name: '端末の設定を見る' }).click();
  await page.locator('#devices:focus').waitFor();
  await page.locator('#devices .management-row').first().waitFor();
  await page.goto(`${base}/app/settings/privacy`);
  await page.getByRole('button', { name: 'アカウントを削除', exact: true }).click();
  await page.getByRole('dialog').getByText(/アカウント削除や連携解除の前に各端末で削除/).waitFor();
  assert.equal(
    mutations.some((item) => item.path === '/me' && item.method === 'DELETE'),
    false
  );
  await page.getByRole('dialog').getByText(/共通アカウントは残ります/).waitFor();
  await page.getByLabel('削除の確認').fill('DELETE');
  await page.getByRole('dialog').getByRole('button', { name: '削除する', exact: true }).click();
  await page.getByRole('heading', { name: 'wikimf にログイン' }).waitFor();
  assert.equal(authenticated, false);
  await page.waitForLoadState('networkidle');
  authenticated = true;
  await page.goto(`${base}/app`);
  await page.getByRole('heading', { name: '読書のまとめ', exact: true }).waitFor();
  await page.locator('.profile-name').filter({ hasText: 'Reader fixture' }).waitFor();
  // Expire the session on the Library request, after all overview requests have settled.
  await page.getByRole('heading', { name: 'まだ読書記録がありません。' }).waitFor();
  await page.waitForLoadState('networkidle');
  authenticated = false;
  await page
    .getByRole('navigation', { name: 'モバイルナビゲーション' })
    .getByRole('link', { name: '本棚' })
    .click();
  await page.getByRole('heading', { name: 'wikimf にログイン' }).waitFor();
  assert.ok(page.url().includes('/login'));
}

// Each step continues the same reader's session and synthetic history.
try {
  await mkdir(new URL('../output/', import.meta.url), { recursive: true });
  await checkPublicProfile();
  await checkLanding();
  await checkLoginAndRedirects();
  await checkOverviewAndSearch();
  await checkFirstUseAndSearch();
  await checkArticleRecordingGuide();
  await checkAchievementsAndRoutes();
  await checkLibraryAndArticleState();
  await checkPrivacyAndAccount();
  await checkInterruptedPrivacy();
  await checkConcurrentVisibility();
  await checkReauthenticationAndPairing();
  await checkDatesAndPeriods();
  await checkPartialErrorRetry();
  await checkCompactLayouts();
  await checkHistoryAndAccountDeletion();
  assert.deepEqual(problems, [], 'no uncaught browser errors');
  const verified = [
    'landing-downloads-local-screenshots-and-no-account-requests',
    'landing-mobile-width-and-touch-targets',
    'article-guide-only-without-current-devices',
    'revoked-devices-hidden-and-empty-list',
    'yurufuwa-site-links',
    'system-appearance',
    'unsaved-privacy-in-viewport',
    'enlarged-privacy-keyboard-and-revert',
    'compact-search-results-and-hit-areas',
    'daily-chart-activity-filter',
    'overview-library-search',
    'search-disables-browser-autocomplete',
    'current-vs-period-and-recorded-days',
    'achievement-count-and-completion',
    'compact-search-focus',
    'empty-device-link',
    'chart-guidance',
    'search-match-count',
    'session-date-no-self-link',
    'statistics-period-controls',
    'enlarged-text-320px',
    'draft-search-filters',
    'invalid-date-recovery',
    'privacy-changes-only',
    'privacy-ambiguous-write-and-failed-readback',
    'privacy-navigation-retains-last-choice',
    'privacy-active-control-and-tab-stay-in-view',
    'privacy-concurrent-parent-and-child-review',
    'privacy-never-restores-stale-public-status',
    'privacy-reconcile-scope-and-block-cross-account-retry',
    'privacy-reverted-field-keeps-remaining-draft',
    'device-number-collision-prevents-revocation',
    'filtered-library-both-back-paths-visible',
    'privacy-saves-lock-inputs-and-clear-status',
    'shared-display-name-refreshed-on-login',
    'confirmation-notices-are-isolated',
    'compact-filter-input-size',
    'dialog-focus-restored',
    'auth-required',
    'manual-auto-state',
    'manual-update-uses-save-response',
    'manual-only-overview-and-delayed-stats',
    'empty-cloud-off-settings-link',
    'empty-heading-levels-and-search-recovery',
    'empty-activity-period-reset',
    'remaining-achievement-counts',
    'privacy-save-across-settings',
    'csrf',
    'article-delete-reload',
    'privacy-consent-independent-switches',
    'json-export',
    'single-oidc-login-and-safe-return',
    'central-account-settings-only',
    'wikimf-session-logout',
    'device-revoke-confirmation',
    'identical-devices-and-expiry',
    'explicit-device-approval',
    'timezone-url-validation',
    'public-schema-isolation',
    'anonymous-public-time-and-achievement-conditions',
    'partial-error-retry',
    'desktop-phone-no-overflow',
    'all-history-delete-reload',
    'dark-mode',
    'account-delete-confirmation-logout',
    'expired-session-reauthentication',
    'recent-auth-403-boundary',
    'reauth-dialog-cancel-no-post',
    'reauth-oidc-cancel',
    'reauth-oidc-identity-mismatch',
    'reauth-oidc-post-csrf',
    'reauth-success-no-auto-replay-csrf-rotation',
    'keyboard-focus-reduced-motion',
    'all-routes-visual-consistency',
    'loading-state-network-delay',
    'no-direct-provider-management',
  ];
  await writeFile(
    new URL('../output/redesign-browser-smoke.json', import.meta.url),
    JSON.stringify(
      {
        result: 'pass',
        fixture: 'synthetic',
        verified,
        apiMutations: mutations.length,
        browserErrors: problems.length,
      },
      null,
      2
    )
  );
  console.log(
    `Dashboard synthetic browser smoke: PASS (${verified.length} workflows, desktop and 390px phone).`
  );
} finally {
  await browser.close();
}

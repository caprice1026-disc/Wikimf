const $ = id => document.getElementById(id);
const messages = {
  idle: '未送信なし',
  synced: '未送信 0 件 · 前回送信完了',
  offline: '通信待ち（接続・サーバー応答を確認）',
  reauth_required: '端末認証を確認してください',
  device_revoked: '端末の認証・権限を確認してください',
  owner_mismatch: '連携先を確認できません',
  server_paused: '前回の同期時は Web で記録が停止中でした。未送信は保持します',
  queue_full: '容量上限で新しい記録を停止',
  queue_expired: '保存期限超過で新しい記録を停止',
  schema_mismatch: '互換性のない記録の診断があります',
};
const errors = {
  ...messages,
  server_paused: '設定変更時に Web の記録が停止していました。Web で許可してからもう一度お試しください。',
  link_required: '先にアカウントを連携してください',
  already_linked: 'この端末は連携済みです',
  pairing_unavailable: '連携サーバーへ接続できません。接続を確認して再試行してください',
  pairing_failed: '連携を完了できませんでした。承認状態と期限を確認してください',
  invalid_verification_origin: 'Dashboardの接続先設定を確認してください',
  unsent_records: '未送信を保持しています。同期状態を確認して再試行してください',
  queue_changed: '未送信の内容が変わりました。件数を確認してもう一度操作してください',
  pairing_expired: '期限切れです。新しいコードを発行してください。',
};
let current = null;
let busy = false;
let revision = 0;
let settingsRequests = 0;
let pendingSettings = null;
let pairFeedbackTimer;

async function send(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (result?.error) throw new Error(result.error);
  return result;
}

function timeRemaining(ms) {
  if (ms < 60_000) return '1分未満';
  if (ms < 3_600_000) return `約${Math.floor(ms / 60_000)}分`;
  return `約${Math.floor(ms / 3_600_000)}時間`;
}

function renderExpiry(state) {
  const expiry = state.linked && state.queued > 0 ? state.expiry : null;
  const near = expiry?.near_count > 0 && !expiry.clock_anomaly
    && Number.isFinite(expiry.remaining_ms) && expiry.remaining_ms >= 0;
  const details = [];
  let notice = '';
  if (near) {
    const remaining = timeRemaining(expiry.remaining_ms);
    const known = expiry.unknown_count ? '時刻を確認できた' : '';
    notice = `${known}未送信${expiry.near_count}件の送信期限が近づいています（最短 ${remaining}）`;
    details.push(`期限まで24時間以内: ${expiry.near_count}件、最短 ${remaining}。`);
  }
  if (expiry?.expired_count) details.push(`送信期限を過ぎた記録: ${expiry.expired_count}件。`);
  if (expiry?.unknown_count) {
    const reason = expiry.clock_anomaly ? '端末時計のずれを検出したため、' : '';
    details.push(`${reason}期限の目安を確認できない記録: ${expiry.unknown_count}件。`);
  }
  if (details.length) details.push('端末時刻による目安です。認証・収集設定により送信できない場合があります。');
  if ($('expiryNotice').textContent !== notice) $('expiryNotice').textContent = notice;
  $('expiryNotice').hidden = !near;
  $('expiryDetails').textContent = details.join(' ');
  $('expiryDetails').hidden = !details.length;
}

function statusText(state, working) {
  if (working) return state.linked ? '処理中… 未送信の残りを確認しています' : '連携を確認しています…';
  if (settingsRequests) return '設定を更新中…';
  if (!state.linked) {
    if (state.pairing_expired) return '連携コードの期限切れ';
    return state.pairing ? 'Web での承認待ち' : 'アカウントを連携すると記録設定を選べます';
  }
  const recording = !state.recording ? 'OFF' : state.recording_enabled ? '設定ON' : '設定ON（条件待ち）';
  const parts = [`新しい記録: ${recording}`];
  if (state.queued) parts.push(`未送信 ${state.queued} 件`);
  const normal = state.sync === 'idle' || state.sync === 'synced';
  if (!normal || !state.queued) parts.push(messages[state.sync] || '同期状態を確認してください');
  else if (!state.recording && !state.sendQueued) parts.push('自動送信OFF。送るには「今すぐ同期」');
  else parts.push('自動送信待ち');
  return parts.join(' · ');
}

function renderDiagnostics(state) {
  const counts = [];
  if (state.rejected) counts.push(`隔離 ${state.rejected} 件`);
  if (state.discarded) counts.push(`除去 ${state.discarded} 件`);
  $('counts').hidden = !state.linked || !counts.length;
  $('counts').textContent = counts.join(' · ');
}

function showPairFeedback(pending) {
  clearTimeout(pairFeedbackTimer);
  $('pairResult').textContent = pending ? 'まだ承認待ちです。自動で再確認します。' : '';
  if (pending) pairFeedbackTimer = setTimeout(() => showPairFeedback(false), 4000);
}

function renderPairing(state, working) {
  const pairing = state.pairing;
  if (!pairing || working) showPairFeedback(false);
  $('linkControls').hidden = state.linked;
  $('intro').hidden = !!pairing || state.pairing_expired;
  $('pairing').hidden = !pairing;
  $('pair').textContent = pairing ? '連携を確認' : state.pairing_expired ? '新しいコードを発行' : 'アカウントと連携';
  $('pair').disabled = working;
  $('reissue').hidden = !pairing;
  $('reissue').disabled = working;
  if ($('code').textContent !== (pairing?.user_code || '')) $('code').textContent = pairing?.user_code || '';
  const expires = Date.parse(pairing?.expires_at);
  $('expires').textContent = Number.isFinite(expires)
    ? new Date(expires).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) + ' まで'
    : '';
}

function renderArticle(state) {
  const article = state.current_article;
  const labels = { viewed: '閲覧', partial: '途中まで', completed: '読了' };
  $('article').hidden = !state.linked;
  $('article').textContent = article
    ? `サーバー記録: ${article.title} · ${labels[article.state] || '未判定'}${article.evidence === 'self_reported' ? '（手動）' : '（自動判定）'}`
    : '現在の記事のサーバー記録は未確認です';
  const id = article?.article_id;
  const valid = typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  $('articleDetail').hidden = !state.linked || !valid;
  if (valid) $('articleDetail').href = new URL('/app/articles/' + id, state.dashboard_url).href;
}

function sendHint(state) {
  if (state.sync === 'server_paused')
    return 'Web の許可を確認し、オンにして保存したら「今すぐ同期」で再確認してください。';
  if (state.queued && !state.recording)
    return 'Web の許可があれば、新しい記録はオフのまま、保存済みの分だけ送れます。';
  if (!state.recording)
    return '新しく記録するには、下の「この端末の新しい記録と送信を許可」にチェックします。';
  return '「今すぐ同期」は保存済みの記録をまとめて送ります。';
}

function renderControls(state, working) {
  $('linkedControls').hidden = !state.linked;
  $('sendHint').textContent = sendHint(state);
  $('sync').classList.toggle('primary', state.queued > 0);
  $('recordingChoice').classList.toggle('recommended',
    !state.queued && !state.recording && state.sync === 'idle');
  $('recording').checked = pendingSettings?.enabled ?? state.recording;
  $('sendQueued').checked = pendingSettings?.sendQueued ?? state.sendQueued;
  // Keep pause available during a bulk sync.
  for (const id of ['recording', 'sendQueued']) $(id).disabled = !state.linked || state.unlinking;
  for (const id of ['sync', 'discard', 'logout', 'logoutDiscard']) {
    $(id).disabled = !state.linked || working || settingsRequests > 0;
  }
}

function render(state) {
  current = state;
  const working = busy || state.operation_in_progress;
  const status = statusText(state, working);
  if ($('status').textContent !== status) $('status').textContent = status;
  $('identity').hidden = !state.linked || !state.display_name;
  $('deviceNumber').hidden = !state.linked;
  const number = state.linked ? '端末番号 ' + (state.device_number || '不明') : '';
  $('deviceNumber').textContent = number;
  $('unlinkNumber').textContent = number;
  $('identity').textContent = state.display_name ? '連携時の表示名　' + state.display_name : '';
  $('dashboard').href = new URL('/app', state.dashboard_url).href;
  $('recordingSettings').href = new URL('/app/settings/privacy#recording', state.dashboard_url).href;
  $('deviceSettings').href = new URL('/app/settings/account#devices', state.dashboard_url).href;
  $('compareDevice').hidden = !state.linked;
  $('compareDevice').href = $('deviceSettings').href;
  renderDiagnostics(state);
  renderExpiry(state);
  renderPairing(state, working);
  renderArticle(state);
  renderControls(state, working);
}

function showError(error) {
  $('error').textContent = errors[error.message] || '処理できませんでした。接続と連携状態を確認してください';
}

async function refresh() {
  const stamp = ++revision;
  try {
    const state = await send({ type: 'status' });
    if (stamp !== revision) return;
    render(state);
  } catch (error) {
    if (stamp === revision && !$('error').textContent) showError(error);
  }
}

async function action(message) {
  if (busy || settingsRequests) return;
  const stamp = ++revision;
  busy = true;
  $('error').textContent = '';
  render(current);
  try {
    const result = await send(message);
    if (result?.expired) $('error').textContent = errors.pairing_expired;
    if (message.type === 'pair.poll' && result?.pending) showPairFeedback(true);
  } catch (error) {
    if (stamp === revision) showError(error);
  } finally {
    busy = false;
    await refresh();
  }
}

async function updateSettings() {
  const message = { type: 'recording', enabled: $('recording').checked, sendQueued: $('sendQueued').checked };
  ++revision;
  settingsRequests++;
  pendingSettings = message;
  $('error').textContent = '';
  render(current);
  try {
    await send(message);
  } catch (error) {
    if (pendingSettings === message) showError(error);
  } finally {
    settingsRequests--;
    if (pendingSettings === message) pendingSettings = null;
    await refresh();
  }
}

async function destructive(logout) {
  const dialog = $('discardDialog');
  if (busy || settingsRequests || dialog.open) return;
  busy = true;
  ++revision;
  try {
    const preview = await send({ type: 'discard.preview' });
    $('discardNumber').textContent = '端末番号 ' + (preview.device_number || '不明');
    const verb = logout ? '破棄して連携解除' : '破棄';
    $('discardTitle').textContent = `未送信 ${preview.queued} 件を${verb}しますか？`;
    $('confirmDiscard').textContent = logout ? verb : '破棄する';
    dialog.returnValue = '';
    dialog.showModal();
    dialog.addEventListener('close', () => {
      if (dialog.returnValue !== 'discard') return;
      // Only the exact device and events shown in this confirmation may be removed.
      void action({
        type: logout ? 'logout' : 'discard',
        discard: logout,
        expected_event_ids: preview.event_ids,
        expected_device_id: preview.device_id,
      });
    }, { once: true });
  } catch (error) {
    showError(error);
  } finally {
    busy = false;
  }
}

async function checkStatus() {
  if (busy || settingsRequests || $('discardDialog').open) return;
  if (!current?.pairing) return refresh();
  // Background polling must not steal focus or interrupt copying the code.
  const stamp = revision;
  try {
    const result = await send({ type: 'pair.poll' });
    if (stamp !== revision) return;
    if (result.expired) $('error').textContent = errors.pairing_expired;
    else if (result.linked) $('error').textContent = '';
  } catch (error) {
    if (stamp === revision) showError(error);
  }
  if (stamp === revision) await refresh();
}

$('pair').addEventListener('click', () => action({ type: current.pairing ? 'pair.poll' : 'pair.start' }));
$('reissue').addEventListener('click', () => action({ type: 'pair.reissue' }));
for (const id of ['recording', 'sendQueued']) $(id).addEventListener('change', updateSettings);
$('sync').addEventListener('click', () => action({ type: 'sync', drain: true }));
$('discard').addEventListener('click', () => destructive(false));
$('logout').addEventListener('click', () => action({ type: 'logout', discard: false }));
$('logoutDiscard').addEventListener('click', () => destructive(true));
// Chrome can leave part of a focused control below the popup edge at high zoom.
document.addEventListener('focusin', ({ target }) => {
  if (target.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest' });
});
setInterval(checkStatus, 5000);
refresh().then(() => { if (current?.pairing) void checkStatus(); });

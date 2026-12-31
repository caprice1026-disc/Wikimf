// Actual installed Chrome DOM, explicit runtime fixtures; no account or durable credential is created.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {chromium}=require(resolve(process.env.WIKIMF_NODE_MODULES || resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'),'playwright'));
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:360,height:600}});
const output=new URL('../.browser-tests/',import.meta.url);await mkdir(output,{recursive:true});
const screenshotPath=name=>fileURLToPath(new URL(name,output));
const results=[];
const state = {
  linked: true, display_name: '試用ユーザー', device_number: '111111-abcdef',
  recording: false, recording_enabled: false, sendQueued: false, queued: 0,
  rejected: 0, discarded: 0, sync: 'idle', pairing: null, current_article: null,
  dashboard_url: 'https://dashboard.fixture',
};
async function pageFor(overrides={},options={}) {
  const page=await context.newPage();
  await page.addInitScript(({initial,options})=>{
    globalThis.qa={state:initial,options,calls:[],release:null};
    Object.defineProperty(globalThis,'chrome',{configurable:true,value:{runtime:{sendMessage:async message=>{
      const q=globalThis.qa;q.calls.push(message.type);
      if(message.type==='status')return structuredClone(q.state);
      if (message.type === 'pair.start' || message.type === 'pair.reissue') {
        q.state.pairing_expired = false;
        q.state.pairing = {
          user_code: message.type === 'pair.start' ? 'A3F09B2C' : '01ABCDEF',
          expires_at: new Date(Date.now() + 300000).toISOString(),
        };
      }
      if (message.type === 'pair.poll' && q.options.approved) {
        q.state.pairing = null;
        q.state.linked = true;
        q.state.sendQueued = true;
        return { linked: true };
      }
      if (message.type === 'pair.poll' && q.options.expired) {
        q.state.pairing = null;
        q.state.pairing_expired = true;
        q.options.expired = false;
        return { expired: true };
      }
      if (message.type === 'pair.poll') return { pending: !!q.state.pairing };
      if(message.type==='recording'){
        if(q.options.rejectRecording)return {error:'server_paused'};
        q.state.recording=message.enabled;q.state.sendQueued=message.sendQueued;
      }
      if(message.type==='sync'){
        if(q.options.delaySync)await new Promise(done=>{q.release=done;});
        if (q.options.webPaused) {
          q.state.sync = 'server_paused';
          return {};
        }
        q.state.queued=0;q.state.sync='synced';
      }
      if(message.type==='discard.preview')return {queued:q.state.queued,event_ids:Array.from({length:q.state.queued},(_,i)=>'event-'+i),device_id:'fixture-device',user_id:'fixture-user',device_number:q.state.device_number};
      if (message.type === 'discard' || message.type === 'logout') {
        q.lastAction = message;
        if (q.options.queueChanged) return { error: 'queue_changed' };
        q.state.queued = 0;
        if (message.type === 'logout') q.state.linked = false;
      }
      return {};
    }}}});
  },{initial:{...state,...overrides},options});
  await page.route('http://popup.fixture/**',async route=>{
    const name=new URL(route.request().url()).pathname.split('/').pop();
    assert.ok(['popup.html','popup.js','popup.css'].includes(name));
    await route.fulfill({body:await readFile(new URL('../src/'+name,import.meta.url)),contentType:name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html'});
  });
  await page.goto('http://popup.fixture/popup.html');
  await page.waitForFunction(()=>globalThis.qa.calls.includes('status'));
  return page;
}
async function check(name,test){let page;try{page=await test();results.push({check:name,passed:true});}catch(error){results.push({check:name,passed:false,error:String(error.message).slice(0,240)});}finally{await page?.close();}}
try {
  await check('unlinked-shows-only-relevant-actions',async()=>{
    const page=await pageFor({linked:false});
    for(const id of ['recording','sendQueued','sync','discard','logout','logoutDiscard'])assert.equal(await page.locator('#'+id).isVisible(),false,id);
    assert.equal(await page.locator('#pair').isVisible(),true);
    assert.equal(await page.locator('#article').isVisible(),false);
    assert.match(await page.locator('#intro').innerText(), /記事・読書時間・読んだ範囲/);
    await page.screenshot({path:screenshotPath('popup-unlinked-current.png')});
    await page.locator('#accountInfo>summary').press('Enter');
    assert.match(await page.locator('main').innerText(),/共通ユーザーID（@ID）は作成後に変更できません。プロフィールで本人が変更できるのは表示名だけです。/);
    return page;
  });
  await check('recording-setting-is-not-a-live-measurement-claim',async()=>{
    const page=await pageFor({recording:true,recording_enabled:true});
    const status=await page.locator('#status').innerText();assert.match(status,/設定ON/);assert.doesNotMatch(status,/記録中|計測中/);
    assert.equal(await page.locator('#pair').isVisible(),false);return page;
  });
  await check('remaining-queue-is-not-all-synced',async()=>{
    const page=await pageFor({sync:'synced',queued:6});assert.match(await page.locator('#status').innerText(),/残り|未送信/);return page;
  });
  await check('failed-toggle-rolls-back-and-error-survives-background-poll',async()=>{
    const page=await pageFor({}, {rejectRecording:true});await page.locator('#recording').click();
    await page.waitForFunction(()=>document.getElementById('error').textContent.length>0);
    assert.equal(await page.locator('#recording').isChecked(),false);
    const message=await page.locator('#error').innerText();
    const before = await page.evaluate(() => globalThis.qa.calls.length);
    await page.waitForFunction(n => globalThis.qa.calls.slice(n).includes('status'), before, {timeout:15000});
    assert.equal(await page.evaluate(() => globalThis.qa.calls.includes('pair.poll')), false);
    assert.equal(await page.locator('#error').innerText(),message);return page;
  });
  await check('busy-operation-disables-repeated-actions',async()=>{
    const page=await pageFor({queued:8},{delaySync:true});await page.locator('#sync').click();
    await page.waitForFunction(()=>globalThis.qa.release!==null);
    try {assert.equal(await page.locator('#sync').isDisabled(),true);assert.match(await page.locator('#status').innerText(),/処理中|同期中/);}
    finally {await page.evaluate(()=>globalThis.qa.release());}
    return page;
  });
  await check('pending-polls-on-enter-and-only-replaces-the-code-on-explicit-reissue', async () => {
    const page = await pageFor({ linked: false });
    const pair = page.locator('#pair');
    await pair.press('Enter');
    await page.getByText('A3F09B2C', { exact: true }).waitFor();
    assert.match(await page.locator('#expires').innerText(), /\d{2}:\d{2} まで/);
    await pair.press('Enter');
    await page.waitForFunction(() => globalThis.qa.calls.includes('pair.poll'));
    await page.getByText('まだ承認待ちです。自動で再確認します。').waitFor();
    assert.equal(await page.locator('#code').innerText(), 'A3F09B2C');
    assert.equal(await page.evaluate(() => globalThis.qa.calls.filter(v => v === 'pair.start').length), 1);
    await page.locator('#reissue').press('Enter');
    await page.getByText('01ABCDEF', { exact: true }).waitFor();
    await page.evaluate(() => { globalThis.qa.options.approved = true; });
    await pair.click();
    await page.locator('#recording').waitFor();
    assert.equal(await page.locator('#recording').isChecked(), false);
    assert.equal(await page.locator('#sendQueued').isChecked(), true);
    assert.equal(await page.locator('#pairResult').isVisible(), false);
    assert.equal(await pair.isVisible(), false);
    return page;
  });
  await check('expired-pairing-has-an-explicit-next-action',async()=>{
    const page=await pageFor({linked:false,pairing:{user_code:'A3F09B2C',expires_at:new Date(Date.now()+300000).toISOString()}},{expired:true});
    await page.waitForFunction(()=>globalThis.qa.calls.includes('pair.poll'),null,{timeout:15000});
    await page.getByText('期限切れです。新しいコードを発行してください。').waitFor();
    await page.getByRole('button', { name: '新しいコードを発行' }).click();
    await page.locator('#code').waitFor();
    assert.equal(await page.locator('#error').innerText(), '');
    return page;
  });
  await check('discard-confirmation-names-count-and-cancel-retains-data',async()=>{
    const page=await pageFor({queued:8,rejected:1,device_number:'111111-abcdef'});
    await page.locator('#accountInfo>summary').click();
    assert.equal(await page.locator('#deviceNumber').innerText(), '端末番号 111111-abcdef');
    assert.equal(await page.locator('#compareDevice').getAttribute('href'), 'https://dashboard.fixture/app/settings/account#devices');
    await page.locator('#dataOperations>summary').click();
    assert.equal(await page.locator('#unlinkNumber').innerText(), '端末番号 111111-abcdef');
    for (const [id, key] of [['discard', 'Enter'], ['logoutDiscard', 'Escape']]) {
      await page.locator('#' + id).press('Enter');
      await page.locator('#cancelDiscard:focus').waitFor();
      const dialog = page.getByRole('dialog');
      assert.match(await dialog.innerText(), /未送信 8 件.*破棄/);
      assert.equal(await page.locator('#discardNumber').innerText(), '端末番号 111111-abcdef');
      assert.match(await dialog.innerText(), /このブラウザー.*元に戻せません/);
      if (id === 'logoutDiscard') assert.match(await dialog.innerText(), /連携解除/);
      else await page.screenshot({ path: screenshotPath('popup-cancel-before.png') });
      await page.keyboard.press(key);
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.activeElement.id), id);
      assert.equal(await page.evaluate(() => globalThis.qa.state.queued), 8);
      assert.equal(await page.locator('#recording').isChecked(), false);
      assert.equal(await page.locator('#sendQueued').isChecked(), false);
      assert.equal(await page.evaluate(() => globalThis.qa.lastAction), undefined);
    }
    return page;
  });
  await check('discard-uses-reviewed-device-and-events-and-reports-stale-preview', async () => {
    const page = await pageFor({ queued: 2 }, { queueChanged: true });
    await page.locator('#dataOperations>summary').click();
    await page.locator('#logoutDiscard').click();
    await page.locator('#confirmDiscard').click();
    await page.getByText(/未送信の内容が変わりました/).waitFor();
    assert.deepEqual(await page.evaluate(() => globalThis.qa.lastAction), {
      type: 'logout', discard: true, expected_device_id: 'fixture-device', expected_event_ids: ['event-0', 'event-1'],
    });
    assert.equal(await page.evaluate(() => globalThis.qa.state.queued), 2);
    await page.evaluate(() => { globalThis.qa.options.queueChanged = false; });
    await page.locator('#discard').click();
    await page.locator('#confirmDiscard').press('Enter');
    await page.waitForFunction(() => !globalThis.qa.state.queued);
    assert.equal(await page.evaluate(() => globalThis.qa.lastAction.type), 'discard');
    assert.equal(await page.evaluate(() => globalThis.qa.state.linked), true);
    return page;
  });
  await check('first-link-prioritizes-recording-without-claiming-a-sync', async () => {
    const page = await pageFor({ sendQueued: true });
    assert.doesNotMatch(await page.locator('#status').innerText(), /完了/);
    assert.match(await page.locator('#sendHint').innerText(), /新しく記録するには/);
    assert.equal(await page.locator('#sync.primary').count(), 0);
    assert.equal(await page.locator('#recordingChoice.recommended').count(), 1);
    assert.equal(await page.locator('#recording').isChecked(), false);
    assert.equal(await page.locator('#sendQueued').isChecked(), true);
    const box = await page.locator('#sendQueued').boundingBox();
    assert.ok(box.y + box.height <= 600);
    await page.screenshot({ path: screenshotPath('popup-just-linked.png') });
    return page;
  });
  await check('paused-web-keeps-eight-and-explains-how-to-recheck', async () => {
    const page = await pageFor({ queued: 8 }, { webPaused: true });
    await page.locator('#sync.primary').click();
    await page.getByText(/前回の同期時は Web で記録が停止中/).waitFor();
    assert.doesNotMatch(await page.locator('#sendHint').innerText(), /分だけ送れます/);
    assert.match(await page.locator('#sendHint').innerText(), /保存.*今すぐ同期.*再確認/);
    assert.equal(await page.evaluate(() => globalThis.qa.state.queued), 8);
    await page.screenshot({ path: screenshotPath('popup-paused.png') });
    await page.evaluate(() => { globalThis.qa.options.webPaused = false; });
    await page.locator('#sync').click();
    await page.getByText(/未送信 0 件.*前回送信完了/).waitFor();
    assert.equal(await page.locator('#recording').isChecked(), false);
    assert.equal(await page.locator('#sendQueued').isChecked(), false);
    await page.screenshot({ path: screenshotPath('popup-sent.png') });
    return page;
  });
  await check('stopped-queue-guides-manual-send-and-keeps-primary-actions-visible', async () => {
    const page = await pageFor({ queued: 8 });
    const status = page.locator('#status');
    assert.match(await status.innerText(), /新しい記録: OFF.*未送信 8 件.*自動送信OFF.*今すぐ同期/);
    assert.doesNotMatch(await status.innerText(), /同期待ち/);
    assert.match(await page.locator('#sendHint').innerText(), /オフのまま、保存済みの分だけ/);
    assert.doesNotMatch(await page.locator('#linkedControls').innerText(), /次にこの端末で記録を許可/);
    for (const id of ['recording', 'sendQueued']) {
      assert.ok((await page.locator('#' + id).locator('..').boundingBox()).height >= 44);
    }
    assert.equal(await page.locator('#counts').isVisible(), false);
    assert.equal(await page.locator('#identity').isVisible(), false);
    const settings = page.locator('#recordingSettings');
    assert.match(await settings.locator('..').innerText(), /全端末からのクラウド記録.*設定を保存/);
    assert.equal(await page.locator('#deviceSettings').getAttribute('href'), 'https://dashboard.fixture/app/settings/account#devices');
    assert.equal(await settings.getAttribute('href'), 'https://dashboard.fixture/app/settings/privacy#recording');
    for (const id of ['recording', 'sendQueued', 'sync']) {
      const box = await page.locator('#' + id).boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 600, id);
    }
    await page.screenshot({ path: screenshotPath('popup-manual-send.png') });
    await page.locator('#sendQueued').check();
    await page.getByText(/新しい記録: OFF.*自動送信待ち/).waitFor();
    await page.locator('#sendQueued').uncheck();
    await page.locator('#recording').check();
    await page.getByText(/新しい記録: 設定ON.*自動送信待ち/).waitFor();
    await page.locator('#recording').uncheck();
    assert.equal(await page.evaluate(() => globalThis.qa.state.queued), 8);
    return page;
  });
  await check('current-article-opens-the-existing-safe-dashboard-detail',async()=>{
    const id='40000000-0000-4000-8000-000000000001';
    const page=await pageFor({current_article:{article_id:id,title:'Fixture article',state:'partial',evidence:'inferred'}});
    assert.equal(await page.locator('#articleDetail').getAttribute('href'),'https://dashboard.fixture/app/articles/'+id);
    assert.equal(await page.locator('#articleDetail').getAttribute('target'),'_blank');return page;
  });
  await check('keyboard-can-set-recording-and-expand-details',async()=>{
    const page=await pageFor({queued:8});
    await page.locator('#recording').focus();await page.keyboard.press('Space');
    await page.waitForFunction(()=>globalThis.qa.state.recording===true);
    await page.keyboard.press('Tab');assert.equal(await page.locator('#sendQueued').evaluate(element=>element===document.activeElement),true);
    await page.locator('#dataOperations>summary').focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('#dataOperations').evaluate(element=>element.open),true);
    await page.keyboard.press('Enter');assert.equal(await page.locator('#dataOperations').evaluate(element=>element.open),false);
    await page.locator('#help>summary').focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('#help').evaluate(element=>element.open),true);return page;
  });
  await check('authentication-and-age-guidance-distinguishes-delivery-from-renewal',async()=>{
    const page=await pageFor({sync:'device_revoked',queued:8,expiry:{near_count:2,expired_count:0,unknown_count:0,remaining_ms:7200000,clock_anomaly:false}});
    assert.match(await page.locator('#status').innerText(),/認証・権限/);
    assert.doesNotMatch(await page.locator('#status').innerText(),/連携が失効/);
    await page.locator('#help>summary').click();
    const help=await page.locator('#help').innerText();
    assert.match(help,/送信に使える期限は最大7日/);assert.match(help,/有効な制御確認/);
    assert.match(help,/元の認証が再び有効/);assert.match(help,/復旧機能は現在ありません/);
    assert.match(await page.locator('#expiryNotice').innerText(),/送信期限/);
    assert.match(await page.locator('#expiryDetails').innerText(),/認証・収集設定により送信できない/);
    return page;
  });
  await check('two-hundred-percent-css-zoom-has-no-horizontal-overflow',async()=>{
    const page=await pageFor({queued:8,expiry:{near_count:3,expired_count:0,unknown_count:0,remaining_ms:7200000,clock_anomaly:false}});
    await page.evaluate(()=>{document.documentElement.style.zoom='2';document.getElementById('help').open=true;});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:screenshotPath('popup-zoom-current.png'),fullPage:true});
    await page.locator('#recordingSettings').focus();
    for (const id of ['sync', 'recording', 'sendQueued']) {
      await page.keyboard.press('Tab');
      const control = page.locator('#' + id + ':focus');
      await control.waitFor();
      const box = await control.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 600, id + JSON.stringify(box));
    }
    await page.locator('#dataOperations>summary').click();
    await page.locator('#logoutDiscard').click();
    await page.locator('#cancelDiscard:focus').waitFor();
    assert.ok(await page.getByRole('dialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
    await page.screenshot({path:screenshotPath('popup-confirm-zoom.png')});
    await page.keyboard.press('Escape');
    await page.locator('#logoutDiscard:focus').waitFor();
    return page;
  });
  await check('pending-code-and-confirm-fit-at-popup-width', async () => {
    const page = await pageFor({ linked: false });
    await page.locator('#pair').click();
    await page.locator('#code').waitFor();
    const pair = await page.locator('#pair').boundingBox();
    assert.ok(pair.y + pair.height <= 600);
    for (const [width, zoom] of [[360, 1], [360, 2], [320, 1], [320, 2]]) {
      await page.setViewportSize({ width, height: 600 });
      await page.evaluate(scale => { document.documentElement.style.zoom = scale; }, zoom);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.ok(await page.locator('#code').evaluate(node => node.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(node).lineHeight))));
      const confirm = await page.locator('#pair').boundingBox();
      assert.ok(confirm.y + confirm.height <= 600, JSON.stringify(confirm));
      await page.screenshot({ path: screenshotPath('popup-pending-' + width + '-' + zoom + '.png') });
      await page.locator('#code').focus();
      await page.keyboard.press('Tab');
      await page.locator('#pair:focus').waitFor();
    }
    return page;
  });
  await check('approaching-expiry-is-short-and-details-expansion-has-no-action',async()=>{
    const page=await pageFor({queued:4,expiry:{near_count:2,expired_count:0,unknown_count:0,remaining_ms:7200000,clock_anomaly:false}});
    assert.match(await page.locator('#expiryNotice').innerText(),/未送信2件.*最短 約2時間/);
    assert.equal(await page.locator('#help').evaluate(element=>element.open),false);
    assert.equal(await page.locator('#expiryDetails').isVisible(),false);
    assert.equal(await page.locator('#sync').isVisible(),true);
    assert.equal(await page.locator('#dataOperations').evaluate(element=>element.open),false);
    await page.screenshot({path:screenshotPath('expiry-near.png')});
    const before=await page.evaluate(()=>structuredClone(globalThis.qa.state));
    await page.locator('#help>summary').click();
    assert.match(await page.locator('#expiryDetails').innerText(),/24時間以内: 2件/);
    assert.match(await page.locator('#expiryDetails').innerText(),/端末時刻.*目安/);
    assert.deepEqual(await page.evaluate(()=>globalThis.qa.state),before);
    assert.ok((await page.evaluate(()=>globalThis.qa.calls)).every(type=>['status','pair.poll'].includes(type)));
    await page.screenshot({path:screenshotPath('expiry-near-details.png'),fullPage:true});return page;
  });
  await check('empty-unlinked-and-far-future-expiry-do-not-add-a-warning',async()=>{
    let last;
    for(const overrides of [{queued:0,expiry:{near_count:1,remaining_ms:0}},{linked:false,queued:1,expiry:{near_count:1,remaining_ms:0}},
      {queued:1,expiry:{near_count:0,expired_count:0,unknown_count:0,remaining_ms:null}}]){
      await last?.close();last=await pageFor(overrides);
      assert.equal(await last.locator('#expiryNotice').isVisible(),false);
      await last.locator('#help>summary').click();assert.equal(await last.locator('#expiryDetails').isVisible(),false);
    }
    return last;
  });
  await check('expired-and-unknown-rows-show-no-invented-countdown',async()=>{
    const page=await pageFor({queued:3,expiry:{near_count:0,expired_count:2,unknown_count:1,remaining_ms:null,clock_anomaly:false}});
    assert.equal(await page.locator('#expiryNotice').isVisible(),false);
    await page.locator('#help>summary').click();const details=await page.locator('#expiryDetails').innerText();
    assert.match(details,/過ぎた記録: 2件/);assert.match(details,/確認できない記録: 1件/);assert.doesNotMatch(details,/最短|約\d/);
    await page.screenshot({path:screenshotPath('expiry-expired-unknown.png'),fullPage:true});return page;
  });
  await check('clock-anomaly-is-unknown-and-exact-deadline-is-less-than-a-minute',async()=>{
    const page=await pageFor({queued:1,expiry:{near_count:0,expired_count:0,unknown_count:1,remaining_ms:null,clock_anomaly:true}});
    assert.equal(await page.locator('#expiryNotice').isVisible(),false);
    await page.locator('#help>summary').click();assert.match(await page.locator('#expiryDetails').innerText(),/端末時計のずれ/);
    await page.evaluate(()=>{globalThis.qa.state.expiry={near_count:1,expired_count:0,unknown_count:0,remaining_ms:0,clock_anomaly:false};});
    await page.waitForFunction(()=>document.getElementById('expiryNotice').textContent.includes('1分未満'),null,{timeout:12000});
    assert.doesNotMatch(await page.locator('#expiryDetails').innerText(),/過ぎた記録/);return page;
  });
  await check('ACK-to-empty-hides-expiry-on-background-refresh-without-sending',async()=>{
    const page=await pageFor({queued:1,expiry:{near_count:1,expired_count:0,unknown_count:0,remaining_ms:60000,clock_anomaly:false}});
    assert.equal(await page.locator('#expiryNotice').isVisible(),true);
    await page.evaluate(()=>{globalThis.qa.state.queued=0;});
    await page.waitForFunction(()=>document.getElementById('expiryNotice').hidden,null,{timeout:12000});
    assert.ok((await page.evaluate(()=>globalThis.qa.calls)).every(type=>['status','pair.poll'].includes(type)));return page;
  });
  await writeFile(new URL(process.env.WIKIMF_POPUP_BEFORE==='1'?'popup-before-results.json':'popup-results.json',output),JSON.stringify(results,null,2));
  console.log(JSON.stringify(results));
  if(process.env.WIKIMF_POPUP_BEFORE!=='1')assert.ok(results.every(result=>result.passed),'Popup regression failed');
}finally{await context.close();await browser.close();}

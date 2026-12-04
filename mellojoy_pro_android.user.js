// ==UserScript==
// @name         メロジョイ監視 Pro（Android版）
// @namespace    sabichan.mellojoy
// @version      2026-12-04-android-pro1
// @description  メロジョイ公式ストアの在庫を監視します。1商品目がカートに入ったら決済画面へ進み、進んだあとに残りの商品を順番待ちの間に追加します（Android・Firefox用）。
// @match        *://www.mellojoyjapan.com/*
// @match        *://mellojoyjapan.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

(function () {
var VERSION = '2026-12-04-android-pro1';
var POLL_MS = 1000;
var OLD = document.getElementById('mj-snipe-panel');
if (OLD) {
if (OLD.getAttribute('data-v') === VERSION) { OLD.style.display = OLD.style.display === 'none'? 'block': 'none'; return;}
OLD.remove(); // 古い版のパネルが残っていたら作り直す（古い入力や古い動きが残らないように）
}

// 決済・順番待ちの画面で開かれたときは、購入用ではなく「順番待ちの見張り」になる
function buildWatcherPanel() {
var panel = document.createElement('div');
panel.id = 'mj-snipe-panel';
panel.setAttribute('data-v', VERSION);
panel.style.cssText = 'position:fixed;top:8px;left:8px;right:8px;z-index:999999;background:#111;color:#fff;border-radius:12px;padding:12px;font-family:-apple-system,sans-serif;font-size:14px;box-shadow:0 4px 24px rgba(0,0,0,.5)';
panel.innerHTML =
'<div style="font-weight:700;font-size:16px;margin-bottom:8px">メロジョイ監視 Pro Android版（順番待ちの見張り）</div>' +
'<div style="font-size:12px;color:#ccc;margin-bottom:8px">順番待ちの間、この画面を開いたままにしてください<br>支払い画面に変わったら、音と声で知らせます<br>見張りを止めるときは「とめる」、画面も閉じるときは「とめて閉じる」</div>' +
'<div style="display:flex;gap:8px;margin-bottom:8px">' +
'<button id="mj-w-test" style="flex:1;padding:10px;border:0;border-radius:8px;background:#555;color:#fff">音をテスト</button>' +
'<button id="mj-w-start" style="flex:1;padding:10px;border:0;border-radius:8px;background:#e91e63;color:#fff;font-weight:700">見張りをはじめる</button>' +
'<button id="mj-w-stop" style="flex:1;padding:10px;border:0;border-radius:8px;background:#555;color:#fff">とめる</button>' +
'<button id="mj-w-close" style="padding:10px;border:0;border-radius:8px;background:#333;color:#fff">とめて閉じる</button>' +
'</div>' +
'<button id="mj-w-resume" style="display:none;width:100%;padding:10px;border:0;border-radius:8px;background:#2e7d32;color:#fff;font-weight:700;margin-bottom:8px">ストアに戻って監視を再開</button>' +
'<div id="mj-w-status" style="display:none;background:#000;border-radius:6px;padding:6px 8px;margin-bottom:8px;font-size:12px;color:#ccc">状況：</div>' +
'<div id="mj-w-log" style="background:#000;border-radius:6px;padding:8px;height:110px;overflow:auto;font-size:12px;white-space:pre-wrap"></div>';
document.body.appendChild(panel);

var logEl = document.getElementById('mj-w-log');
var resumeBtn = document.getElementById('mj-w-resume');
var startBtn = document.getElementById('mj-w-start');
var watching = false, alerting = false, wasQueue = false, lastMins = null, unknownLogged = false;
var watchTimer = null, alertTimer = null, actx = null;

function wts() { return new Date().toLocaleTimeString('ja-JP', { hour12: false});}
function wlog(msg) { logEl.textContent += '[' + wts() + '] ' + msg + '\n'; logEl.scrollTop = logEl.scrollHeight;}
function ensureAudio() {
if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)();} catch (e) {}}
if (actx && actx.state === 'suspended') { actx.resume();}
}
function tone(freq, at, dur) {
var o = actx.createOscillator();
var g = actx.createGain();
o.type = 'sine';
o.frequency.value = freq;
g.gain.setValueAtTime(0.0001, at);
g.gain.exponentialRampToValueAtTime(0.4, at + 0.03);
g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
o.connect(g);
g.connect(actx.destination);
o.start(at);
o.stop(at + dur + 0.05);
}
function playPattern(kind) {
if (!actx) return;
var t = actx.currentTime;
if (kind === 'pay') {
tone(880, t, 0.2); tone(1175, t + 0.18, 0.2); tone(1568, t + 0.36, 0.32);
} else if (kind === 'sold') {
tone(392, t, 0.28); tone(330, t + 0.3, 0.28); tone(262, t + 0.6, 0.4);
} else {
tone(880, t, 0.26); tone(880, t + 0.35, 0.26); tone(880, t + 0.7, 0.26);
}
if (typeof navigator!== 'undefined' && navigator.vibrate) { try { navigator.vibrate(kind === 'pay'? [200, 100, 200, 100, 200]: [300]);} catch (e) {}}
}
function speakW(text, force) {
try {
var ss = window.speechSynthesis;
if (!ss) return;
if (ss.speaking &&!force) return;
ss.cancel();
var u = new SpeechSynthesisUtterance(text);
u.lang = 'ja-JP';
ss.speak(u);
} catch (e) {}
}
function pageText() {
var out = [];
var ch = document.body.children || [];
for (var i = 0; i < ch.length; i++) {
if (ch[i].id === 'mj-snipe-panel') continue;
out.push(ch[i].innerText || ch[i].textContent || '');
}
return out.join('\n');
}
var QUEUE_WORDS = ['お待ちください', '順番待ち', 'お並びいただ'];
var PAY_WORDS = ['クレジットカード', 'カード番号', 'お支払い', '注文を確定', '支払い方法', '今すぐ支払う'];
var SOLD_WORDS = ['売り切れました', 'カートから削除', '在庫切れ', '在庫がありません', '売り切れ'];
function hasAny(t, arr) { for (var i = 0; i < arr.length; i++) { if (t.indexOf(arr[i])!== -1) return true;} return false;}
function showResume() { resumeBtn.style.display = 'block';}
var alertKind = 'info';
var alertReason = '';
function startAlert(reason, kind) {
if (alerting) return;
alerting = true;
alertKind = kind || 'info';
alertReason = reason;
hunting = false; // 支払い画面・売り切れになったら、残り商品の追加はここまで（決済画面に反映されないため）
wlog(reason + '。音と声で知らせます');
document.title = '' + reason;
playPattern(alertKind);
speakW(reason, true);
alertTimer = setInterval(function () { playPattern(alertKind); speakW(alertReason, false);}, 5000);
if (kind === 'sold') { try { panel.style.display = 'block';} catch (e) {}}
}
function check() {
if (!watching) return;
var t = '';
try { t = pageText();} catch (e) { return;}
var q = hasAny(t, QUEUE_WORDS);
var p = hasAny(t, PAY_WORDS);
var so = hasAny(t, SOLD_WORDS) || t.toLowerCase().indexOf('sold out')!== -1;
if (so) { showResume(); startAlert('順番待ちの間に売り切れました', 'sold'); return;}
if (p &&!q) { startAlert('支払い画面になりました', 'pay'); return;}
if (q) {
wasQueue = true;
var m = /(\d+)\s*分/.exec(t);
if (m && m[1]!== lastMins) { lastMins = m[1]; wlog('順番待ち中…（表示は約' + m[1] + '分）');}
return;
}
if (wasQueue) { startAlert('画面が変わりました'); return;}
if (!unknownLogged) { unknownLogged = true; wlog('順番待ちでも支払い画面でもないようです。このまま見張ります');}
}
function stopWatch(msg) {
watching = false;
hunting = false;
releaseAwake();
alerting = false;
if (watchTimer) { clearInterval(watchTimer); watchTimer = null;}
if (alertTimer) { clearInterval(alertTimer); alertTimer = null;}
startBtn.textContent = '見張りをはじめる';
startBtn.style.background = '#e91e63';
startBtn.disabled = false;
if (msg) { wlog(msg); speakW('監視を止めました', true);}
}
// ===== pro28：順番待ちの間も、残りの商品を監視してカートに足す =====
var huntTargets = [];
var hunting = false, huntBusy = false, huntPolls = 0, huntDead = false;
try {
var hs = JSON.parse(sessionStorage.getItem('mj-hunt') || 'null');
if (hs && hs.targets && hs.savedAt && Date.now() - hs.savedAt < 10 * 60000) {
for (var hi = 0; hi < hs.targets.length; hi++) {
if (hs.targets[hi].kw) huntTargets.push({ kw: hs.targets[hi].kw, qty: (hs.targets[hi].qty >= 1 && hs.targets[hi].qty <= 3)? hs.targets[hi].qty: 1, state: hs.targets[hi].state || 'wait', variantId: hs.targets[hi].variantId || null});
}
}
} catch (e) {}
function huntRemain() { var n = 0; for (var i = 0; i < huntTargets.length; i++) { if (huntTargets[i].state === 'wait') n++;} return n;}
function huntSave() {
try { sessionStorage.setItem('mj-hunt', JSON.stringify({ targets: huntTargets, savedAt: Date.now()}));} catch (e) {}
}
function huntStatus() {
var el = document.getElementById('mj-w-status');
if (!el) return;
if (!huntTargets.length) { el.style.display = 'none'; return;}
el.style.display = 'block';
var parts = [];
for (var i = 0; i < huntTargets.length; i++) {
var st = huntTargets[i].state === 'added'? 'カート済み': (huntTargets[i].state === 'failed'? 'あきらめた': '監視中');
parts.push(huntTargets[i].kw + '＝' + st);
}
el.textContent = '状況：' + parts.join('、');
try { maybeHideWatcherPanel();} catch (e) {}
}
var watcherPanelHidden = false;
function maybeHideWatcherPanel() {
if (!watching || watcherPanelHidden) return;
if (!huntTargets.length || huntRemain() !== 0) return;
watcherPanelHidden = true;
wlog('狙う商品は全部カートに入りました。画面を消して、支払い画面のお知らせだけ続けます');
setTimeout(function () { panel.style.display = 'none';}, 2500);
}
async function huntFetchProducts() {
var res = await fetch('/products.json?limit=250&mj=' + Date.now(), { cache: 'no-store', headers: { 'Accept': 'application/json'}});
if (!res.ok) throw new Error('HTTP ' + res.status);
var data = await res.json();
if (data && data.products && data.products.length >= 250) {
try {
var res2 = await fetch('/products.json?limit=250&page=2&mj=' + Date.now(), { cache: 'no-store', headers: { 'Accept': 'application/json'}});
if (res2.ok) { var data2 = await res2.json(); if (data2 && data2.products) data.products = data.products.concat(data2.products);}
} catch (e) {}
}
return data;
}
function huntNorm(s) {
return String(s || '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);}).replace(/\s+/g, '');
}
function huntFind(data, kw) {
var ps = data.products || [];
var nkw = huntNorm(kw);
for (var j = 0; j < ps.length; j++) {
if (huntNorm(ps[j].title).indexOf(nkw) === -1) continue;
var vs = ps[j].variants || [];
for (var k = 0; k < vs.length; k++) {
if (vs[k].available) return { title: ps[j].title, variantId: vs[k].id, variantTitle: vs[k].title};
}
}
return null;
}
async function huntAddOnce(match, qty) {
for (var q = qty; q >= 1; q--) {
if (!hunting) return 0;
wlog('順番待ちの間にカートに入れます：' + match.title + ' / ' + match.variantTitle + ' ×' + q);
var res;
try {
res = await fetch('/cart/add.js', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'Accept': 'application/json'},
body: JSON.stringify({ items: [{ id: match.variantId, quantity: q}]})
});
} catch (e) { throw new Error('add-fetch-failed');}
if (res.ok) return q;
var body = {};
try { body = await res.json();} catch (e) {}
wlog('×' + q + '個では入らなかった（' + res.status + '）：' + (body.description || '在庫不足か売り切れ'));
if (q > 1) wlog('個数を下げてもう一度ためします');
}
return 0;
}
async function huntAddBatch(matches) {
var items = [];
for (var i = 0; i < matches.length; i++) items.push({ id: matches[i].match.variantId, quantity: matches[i].t.qty});
wlog('順番待ちの間にまとめてカートに入れます：' + matches.length + '商品');
var res;
try {
res = await fetch('/cart/add.js', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'Accept': 'application/json'},
body: JSON.stringify({ items: items})
});
} catch (e) { throw new Error('add-fetch-failed');}
if (res.ok) return true;
wlog('まとめてでは入らなかったので、1つずつ入れ直します');
return false;
}
function huntApply(t, match, got) {
if (got > 0) {
t.state = 'added';
t.variantId = match.variantId;
wlog('カートに追加しました：' + match.title + '（' + got + '個）');
playPattern('info');
speakW('カートに追加しました', false);
} else {
t.state = 'failed';
wlog('「' + t.kw + '」はカートに入らなかったので、この商品はあきらめます');
}
huntSave();
huntStatus();
}
function huntKill(msg) {
if (huntDead) return;
huntDead = true;
hunting = false;
wlog(msg);
}
async function huntPollOnce() {
if (!hunting || huntBusy) return;
huntBusy = true;
try {
huntPolls++;
var data;
try { data = await huntFetchProducts();}
catch (e) { if (huntPolls % 30 === 1) wlog('在庫の確認ができませんでした：' + e.message); return;}
if (!hunting) return;
var matches = [];
var seenVid = {};
for (var i = 0; i < huntTargets.length; i++) {
if (!hunting) return;
var t = huntTargets[i];
if (t.state!== 'wait') continue;
var match = huntFind(data, t.kw);
if (!match) continue;
if (seenVid[match.variantId]) {
t.state = 'added';
t.variantId = match.variantId;
wlog('「' + t.kw + '」は、すでにカートに入れた商品と同じでした：' + match.title);
huntSave();
huntStatus();
continue;
}
seenVid[match.variantId] = true;
wlog('検知！ ' + match.title + '（狙う商品「' + t.kw + '」）');
matches.push({ t: t, match: match});
}
if (matches.length === 1) {
var got1 = 0;
try { got1 = await huntAddOnce(matches[0].match, matches[0].t.qty);}
catch (e) { huntKill('この画面ではカートに追加できませんでした。残りの商品は追加できません'); return;}
if (!hunting) return;
huntApply(matches[0].t, matches[0].match, got1);
} else if (matches.length >= 2) {
var batchOk = false;
try { batchOk = await huntAddBatch(matches);}
catch (e) { huntKill('この画面ではカートに追加できませんでした。残りの商品は追加できません'); return;}
if (!hunting) return;
if (batchOk) {
for (var b = 0; b < matches.length; b++) huntApply(matches[b].t, matches[b].match, matches[b].t.qty);
} else {
var results = await Promise.all(matches.map(function (m) { return huntAddOnce(m.match, m.t.qty).catch(function () { return 0;});}));
if (!hunting) return;
for (var r = 0; r < matches.length; r++) huntApply(matches[r].t, matches[r].match, results[r]);
}
}
if (huntRemain() === 0) { hunting = false; wlog('狙う商品は全部そろいました');}
} finally { huntBusy = false;}
}
function huntLoop() {
if (!hunting) return;
var done = function () { if (hunting) setTimeout(huntLoop, 0);};
var p;
try { p = huntPollOnce();} catch (e) { p = null;}
if (p && p.then) p.then(done, done); else done();
}
async function huntStart() {
if (!huntTargets.length) { huntStatus(); return;}
// すでにカートに入っている分は、カートの中身を見て二重に入れないようにする
try {
var cres = await fetch('/cart.js', { cache: 'no-store', headers: { 'Accept': 'application/json'}});
if (cres.ok) {
var cart = await cres.json();
var inCart = {};
var citems = (cart && cart.items) || [];
for (var ci = 0; ci < citems.length; ci++) inCart[citems[ci].variant_id] = true;
var changed = false;
for (var ti = 0; ti < huntTargets.length; ti++) {
if (huntTargets[ti].state === 'wait' && huntTargets[ti].variantId && inCart[huntTargets[ti].variantId]) { huntTargets[ti].state = 'added'; changed = true;}
}
if (changed) huntSave();
}
} catch (e) {}
huntStatus();
if (huntRemain() === 0) return;
hunting = true;
huntPolls = 0;
var names = [];
for (var ni = 0; ni < huntTargets.length; ni++) { if (huntTargets[ni].state === 'wait') names.push(huntTargets[ni].kw);}
wlog('順番待ちの間も、残りの商品（' + names.join('、') + '）を監視して、見つけたらカートに足します');
huntLoop();
}

document.getElementById('mj-w-test').onclick = function () {
ensureAudio();
wlog('テスト：支払い画面になったときの音と声');
playPattern('pay');
speakW('支払い画面になりました', true);
setTimeout(function () { wlog('テスト：売り切れたときの音と声'); playPattern('sold'); speakW('売り切れました', true);}, 2500);
setTimeout(function () { wlog('テスト：監視を止めたときの声'); speakW('監視を止めました', true);}, 5000);
setTimeout(function () { wlog('テスト：監視を始めるときの声'); speakW('監視を始めます', true);}, 7500);
};
startBtn.onclick = function () {
ensureAudio();
watching = true;
keepAwake();
wasQueue = false;
lastMins = null;
unknownLogged = false;
startBtn.textContent = '見張り中…';
startBtn.style.background = '#555';
startBtn.disabled = true;
wlog('見張りをはじめました');
speakW('監視を始めます', true);
check();
watchTimer = setInterval(check, 1000);
huntStart();
};
document.getElementById('mj-w-stop').onclick = function () { stopWatch('監視を止めました');};
document.getElementById('mj-w-close').onclick = function () { stopWatch(); panel.style.display = 'none';};
document.addEventListener('visibilitychange', function () { if (!document.hidden) { if (watching) keepAwake(); check();}});
wlog('順番待ちの見張りです。ツールから決済に進んだ場合は、自動ではじまります');
huntStatus();
resumeBtn.onclick = function () {
try { sessionStorage.setItem('mj-autoresume', '1');} catch (e) {}
location.href = '/';
};
try {
var t0 = pageText();
if (hasAny(t0, SOLD_WORDS) || t0.toLowerCase().indexOf('sold out')!== -1) { showResume(); wlog('売り切れの画面のようです。「ストアに戻って監視を再開」を押すと、前回の設定のまま監視に戻れます');}
else if (hasAny(t0, PAY_WORDS) &&!hasAny(t0, QUEUE_WORDS)) { wlog('すでに支払い画面のようです');}
} catch (e) {}
// ユーザースクリプト版：ツールから決済に進んだ直後なら、見張りを自動ではじめる
try {
var huntJ = JSON.parse(sessionStorage.getItem('mj-hunt') || 'null');
var huntFresh = huntJ && huntJ.savedAt && (Date.now() - huntJ.savedAt < 10 * 60 * 1000);
var watchFlag = 0;
try { watchFlag = parseInt(sessionStorage.getItem('mj-us-watch') || '0', 10) || 0;} catch (e) {}
var flagFresh = watchFlag && (Date.now() - watchFlag < 70 * 60 * 1000);
if (huntFresh || flagFresh) {
try { sessionStorage.setItem('mj-us-watch', String(Date.now()));} catch (e) {}
wlog('自動で見張りをはじめます');
setTimeout(function () { startBtn.click(); }, 600);
}
} catch (e) {}
// 音と声は、画面をタップしたときに有効になる（ブラウザの決まりへの対応）
document.addEventListener('pointerdown', function () { ensureAudio();});
// 「とめる」「閉じる」を押したら、自動再開の印を消す
var stopB = document.getElementById('mj-w-stop');
if (stopB) stopB.addEventListener('click', function () { try { sessionStorage.removeItem('mj-us-watch');} catch (e) {}});
var closeB = document.getElementById('mj-w-close');
if (closeB) closeB.addEventListener('click', function () { try { sessionStorage.removeItem('mj-us-watch');} catch (e) {}});
}

if (String(location.pathname || '').indexOf('checkout')!== -1) { buildWatcherPanel(); return;}

var panel = document.createElement('div');
panel.id = 'mj-snipe-panel';
panel.setAttribute('data-v', VERSION);
panel.style.cssText = 'position:fixed;top:8px;left:8px;right:8px;z-index:999999;background:#111;color:#fff;border-radius:12px;padding:12px;font-family:-apple-system,sans-serif;font-size:14px;box-shadow:0 4px 24px rgba(0,0,0,.5)';
var rowHtml = '';
for (var ri = 1; ri <= 4; ri++) {
rowHtml += '<div style="display:flex;gap:8px;align-items:flex-end;margin-bottom:8px">' +
'<label style="flex:1">狙う商品' + ri + '（商品名の一部でOK）<br><input id="mj-kw' + ri + '" style="width:100%;padding:8px;margin-top:4px;border-radius:6px;border:0;background:#fff;color:#111" placeholder="例：贅沢スフレ"></label>' +
'<label>個数 <select id="mj-qty' + ri + '" style="padding:6px;border-radius:6px;border:0;background:#fff;color:#111"><option selected>1</option><option>2</option><option>3</option></select></label>' +
'</div>';
}
panel.innerHTML =
'<div style="font-weight:700;font-size:16px;margin-bottom:8px">メロジョイ監視 Pro（Android版）</div>' +
rowHtml +
'<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">' +
'<label>監視時間 <select id="mj-mins" style="padding:6px;border-radius:6px;border:0;background:#fff;color:#111"><option>10分</option><option>20分</option><option selected>30分</option><option>40分</option><option>50分</option><option>60分</option></select></label>' +
'</div>' +
'<div style="display:flex;gap:8px;margin-bottom:8px">' +
'<button id="mj-test" style="flex:1;padding:8px;border:0;border-radius:8px;background:#555;color:#fff">音をテスト</button>' +
'<button id="mj-guide" style="flex:1;padding:8px;border:0;border-radius:8px;background:#555;color:#fff">使い方</button>' +
'</div>' +
'<div style="display:flex;gap:8px;margin-bottom:8px">' +
'<button id="mj-start" style="flex:1;padding:10px;border:0;border-radius:8px;background:#e91e63;color:#fff;font-weight:700">監視をはじめる</button>' +
'<button id="mj-stop" style="flex:1;padding:10px;border:0;border-radius:8px;background:#555;color:#fff">とめる</button>' +
'<button id="mj-close" style="padding:10px;border:0;border-radius:8px;background:#333;color:#fff">かくす</button>' +
'</div>' +
'<div id="mj-status" style="background:#000;border-radius:6px;padding:6px 8px;margin-bottom:8px;font-size:12px;color:#ccc">状況：まだ開始していません</div>' +
'<div id="mj-log" style="background:#000;border-radius:6px;padding:8px;height:110px;overflow:auto;font-size:12px;white-space:pre-wrap"></div>';
document.body.appendChild(panel);

var logEl = document.getElementById('mj-log');
var startBtn = document.getElementById('mj-start');
var pActx = null;
function toneP(freq, at, dur) {
var o = pActx.createOscillator();
var g = pActx.createGain();
o.type = 'sine';
o.frequency.value = freq;
g.gain.setValueAtTime(0.0001, at);
g.gain.exponentialRampToValueAtTime(0.4, at + 0.03);
g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
o.connect(g);
g.connect(pActx.destination);
o.start(at);
o.stop(at + dur + 0.05);
}
function playPatternP(kind) {
if (!pActx) return;
var t = pActx.currentTime;
if (kind === 'pay') {
toneP(880, t, 0.2); toneP(1175, t + 0.18, 0.2); toneP(1568, t + 0.36, 0.32);
} else if (kind === 'sold') {
toneP(392, t, 0.28); toneP(330, t + 0.3, 0.28); toneP(262, t + 0.6, 0.4);
} else {
toneP(880, t, 0.26); toneP(880, t + 0.35, 0.26); toneP(880, t + 0.7, 0.26);
}
}
function speakP(text, force) {
try {
var ss = window.speechSynthesis;
if (!ss) return;
if (ss.speaking &&!force) return;
ss.cancel();
var u = new SpeechSynthesisUtterance(text);
u.lang = 'ja-JP';
ss.speak(u);
} catch (e) {}
}
function testBeep() {
if (!pActx) { try { pActx = new (window.AudioContext || window.webkitAudioContext)();} catch (e) {}}
if (pActx && pActx.state === 'suspended') { pActx.resume();}
if (!pActx) { log('音を出せませんでした'); return;}
log('テスト：支払い画面になったときの音と声');
playPatternP('pay');
speakP('支払い画面になりました', true);
setTimeout(function () { log('テスト：売り切れたときの音と声'); playPatternP('sold'); speakP('売り切れました', true);}, 2500);
setTimeout(function () { log('テスト：監視が終わったときの声'); speakP('監視が終わりました', true);}, 5000);
setTimeout(function () { log('テスト：監視を止めたときの声'); speakP('監視を止めました', true);}, 7500);
setTimeout(function () { log('テスト：監視を始めるときの声'); speakP('監視を始めます', true);}, 10000);
}
document.getElementById('mj-test').onclick = testBeep;
var GUIDE_STEPS = [
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round"><circle cx="42" cy="42" r="20" fill="#ffe3ee"/><path d="M57 57 L78 78"/></svg>', title: '商品名と個数を入力', text: '商品名は、お店の表示どおりの文字で、正式名称の一部でOKです（例：「贅沢スフレ」）'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 18 h10 l9 44 h44 l9 -32 H28"/><circle cx="38" cy="78" r="5" fill="#ffe3ee"/><circle cx="70" cy="78" r="5" fill="#ffe3ee"/></svg>', title: '監視をはじめる', text: '監視時間を選んで「監視をはじめる」を押すと、見つけた商品を自動でカートに入れて、決済画面へ進みます。時間が終わると監視は終了します（カートに商品があれば、そのまま決済画面へ進みます）'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><circle cx="50" cy="52" r="34" fill="#ffe3ee"/><path d="M50 34 v18 l13 10"/><path d="M38 10 h24"/></svg>', title: '1つ目で決済へ、残りはあとから', text: '最初に見つけた1商品をカートに入れたら、すぐ決済画面へ進みます。残りの商品は、決済画面に進んだあと、順番待ちの間に「見張り」が見つけたらカートに足します。'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round"><rect x="30" y="10" width="40" height="80" rx="9" fill="#ffe3ee"/><path d="M22 50 q28 -22 56 0 q-28 22 -56 0"/><circle cx="50" cy="50" r="6" fill="#e91e63" stroke="none"/></svg>', title: '画面は開いたまま', text: '監視中は、このページを開いたままにしてください。別のアプリに切り替えたり、自動ロックで画面が消えたりすると、その間は監視できません'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><rect x="26" y="14" width="48" height="72" rx="8" fill="#ffe3ee"/><path d="M36 38 l6 6 l11 -12"/><path d="M36 64 h26"/></svg>', title: '「状況」で進み具合がわかる', text: '監視中は、商品ごとに「カート済み／監視中／あきらめた」が出ます。「あきらめた」は、カートに入らなかった商品です'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><rect x="14" y="32" width="32" height="36" rx="9" fill="#ffe3ee"/><rect x="54" y="32" width="32" height="36" rx="9"/></svg>', title: '「とめる」と「かくす」', text: '「とめる」で監視が終わります。「かくす」は画面を隠すだけで、監視は続きます（ページを開き直すと、また出ます）。「音をテスト」では、音と声が出るかを先に確認できます（マナーモードでは音が出ないことがあります）'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M50 16 a20 20 0 0 1 20 20 c0 15 5 19 8 24 H22 c3 -5 8 -9 8 -24 a20 20 0 0 1 20 -20" fill="#ffe3ee"/><circle cx="50" cy="70" r="6" fill="#e91e63" stroke="none"/><path d="M28 12 q-6 6 -6 12"/><path d="M72 12 q6 6 6 12"/></svg>', title: '検知は購入確定じゃない', text: '「検知！」は在庫を見つけた合図です。カートに入っても、順番待ちの間に売り切れることがあります。決済画面で支払いまで済ませて、購入完了です'},
{ icon: '<svg width="90" height="90" viewBox="0 0 100 100" fill="none" stroke="#e91e63" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><circle cx="50" cy="50" r="30" fill="#ffe3ee"/><path d="M35 50 l10 10 l20 -22"/></svg>', title: '順番待ちは「見張り」で', text: '決済画面（順番待ち）に進んでも、何も押さなくて大丈夫です。「見張り」が自動ではじまって、支払い画面になると音と声でお知らせします。まだカートに入っていない商品があれば、順番待ちの間も監視を続けて、見つけたらカートに足します'}
];
var guideStep = 0;
function renderGuideStep() {
var s = GUIDE_STEPS[guideStep];
document.getElementById('mj-g-count').textContent = (guideStep + 1) + ' / ' + GUIDE_STEPS.length;
document.getElementById('mj-g-icon').innerHTML = s.icon;
document.getElementById('mj-g-title').textContent = s.title;
document.getElementById('mj-g-text').textContent = s.text;
var dots = '';
for (var di = 0; di < GUIDE_STEPS.length; di++) { dots += '<span style="color:' + (di === guideStep? '#e91e63': '#ddd') + ';font-size:14px;margin:0 2px">●</span>';}
document.getElementById('mj-g-dots').innerHTML = dots;
document.getElementById('mj-g-next').textContent = guideStep === GUIDE_STEPS.length - 1? 'わかった！': 'つぎへ';
}
function closeGuide() { var o = document.getElementById('mj-guide-overlay'); if (o) o.style.display = 'none';}
function showGuide() {
var oldO = document.getElementById('mj-guide-overlay');
if (oldO) oldO.remove();
var o = document.createElement('div');
o.id = 'mj-guide-overlay';
o.style.cssText = 'position:fixed;inset:0;z-index:1000001;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
o.innerHTML = '<div style="position:relative;background:#fff;color:#222;border-radius:16px;padding:20px 16px;width:86%;max-width:320px;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,.4);font-family:-apple-system,sans-serif">' +
'<button id="mj-g-close" style="position:absolute;top:6px;right:10px;border:0;background:none;font-size:20px;color:#999;padding:4px">×</button>' +
'<div id="mj-g-count" style="font-size:12px;color:#999"></div>' +
'<div id="mj-g-icon" style="margin:8px 0 4px"></div>' +
'<div id="mj-g-title" style="font-weight:700;font-size:17px;margin-bottom:8px"></div>' +
'<div id="mj-g-text" style="font-size:13px;line-height:1.7;margin-bottom:12px"></div>' +
'<div id="mj-g-dots" style="margin-bottom:14px"></div>' +
'<button id="mj-g-next" style="width:100%;padding:12px;border:0;border-radius:999px;background:#e91e63;color:#fff;font-weight:700;font-size:15px"></button>' +
'</div>';
document.body.appendChild(o);
document.getElementById('mj-g-close').onclick = closeGuide;
document.getElementById('mj-g-next').onclick = function () {
if (guideStep >= GUIDE_STEPS.length - 1) { closeGuide(); return;}
guideStep++;
renderGuideStep();
};
guideStep = 0;
renderGuideStep();
o.style.display = 'flex';
}
document.getElementById('mj-guide').onclick = function () { showGuide();};
var timer = null, timeoutId = null, running = false;
var endAlertTimer = null, endAlertCount = 0;
function hhmm(d) { return d.toLocaleTimeString('ja-JP', { hour12: false, hour: '2-digit', minute: '2-digit'});}
function readRows() {
var rows = [];
for (var i = 1; i <= 4; i++) {
rows.push({ kw: document.getElementById('mj-kw' + i).value.trim(), qty: parseInt(document.getElementById('mj-qty' + i).value, 10) || 1});
}
return rows;
}
function fillRows(rows) {
for (var i = 1; i <= 4; i++) {
var r = rows[i - 1] || { kw: '', qty: 1};
document.getElementById('mj-kw' + i).value = r.kw || '';
document.getElementById('mj-qty' + i).value = String(r.qty || 1);
}
}
function saveActiveWatch(endsAt) {
try { sessionStorage.setItem('mj-active-watch', JSON.stringify({ rows: readRows(), endsAt: endsAt}));} catch (e) {}
}
function clearActiveWatch() { try { sessionStorage.removeItem('mj-active-watch');} catch (e) {}}
// pro28：決済画面へ進んだあとも「見張り」が残りの商品を追えるよう、狙う商品の状態を保存する
function saveHuntState() {
try { sessionStorage.setItem('mj-hunt', JSON.stringify({ targets: targets, savedAt: Date.now()}));} catch (e) {}
}
function stopEndAlert() { if (endAlertTimer) { clearInterval(endAlertTimer); endAlertTimer = null;}}
function startEndAlert() {
if (!pActx) { try { pActx = new (window.AudioContext || window.webkitAudioContext)();} catch (e) {}}
if (pActx && pActx.state === 'suspended') { pActx.resume();}
document.title = '' + document.title;
playPatternP('info');
endAlertCount = 0;
stopEndAlert();
endAlertTimer = setInterval(function () { endAlertCount++; if (endAlertCount >= 5) { stopEndAlert(); return;} playPatternP('info');}, 5000);
}

function ts() { return new Date().toLocaleTimeString('ja-JP', { hour12: false});}
function log(msg) { logEl.textContent += '[' + ts() + '] ' + msg + '\n'; logEl.scrollTop = logEl.scrollHeight;}
function stopAll(msg, speakText) {
var wasRunning = running;
running = false;
releaseAwake();
if (wasRunning && speakText) speakP(speakText, true);
clearActiveWatch();
if (!goingCheckout) { try { sessionStorage.removeItem('mj-hunt');} catch (e) {}}
stopEndAlert();
if (timer) { clearInterval(timer); timer = null;}
if (timeoutId) { clearTimeout(timeoutId); timeoutId = null;}
startBtn.textContent = '監視をはじめる';
startBtn.style.background = '#e91e63';
startBtn.disabled = false;
if (msg) log(msg);
}

// ===== Pro：複数商品の状態管理 =====
var targets = []; // {kw, qty, state:'wait'|'added'|'failed', variantId}
var allMode = false; // 商品名が全部未入力のとき
var allQty = 1;
var firstAddAt = 0;
var addedVariantIds = {};
var goingCheckout = false;

function buildTargets(rows) {
var arr = [];
for (var i = 0; i < rows.length; i++) {
if (rows[i].kw) arr.push({ kw: rows[i].kw, qty: (rows[i].qty >= 1 && rows[i].qty <= 3)? rows[i].qty: 1, state: 'wait', variantId: null});
}
return arr;
}
function cartCount() {
var n = 0;
for (var i = 0; i < targets.length; i++) { if (targets[i].state === 'added') n++;}
return n;
}
function waitCount() {
var n = 0;
for (var i = 0; i < targets.length; i++) { if (targets[i].state === 'wait') n++;}
return n;
}
function updateStatus() {
var el = document.getElementById('mj-status');
if (!el) return;
if (allMode) { el.textContent = '状況：商品を限定せず監視中'; return;}
if (!targets.length) { el.textContent = '状況：まだ開始していません'; return;}
var parts = [];
for (var i = 0; i < targets.length; i++) {
var st = targets[i].state === 'added'? 'カート済み': (targets[i].state === 'failed'? 'あきらめた': '監視中');
parts.push(targets[i].kw + '＝' + st);
}
el.textContent = '状況：' + parts.join('、');
}

async function fetchProducts() {
var res = await fetch('/products.json?limit=250&mj=' + Date.now(), { cache: 'no-store', headers: { 'Accept': 'application/json'}});
if (!res.ok) throw new Error('HTTP ' + res.status);
var data = await res.json();
if (data && data.products && data.products.length >= 250) {
try {
var res2 = await fetch('/products.json?limit=250&page=2&mj=' + Date.now(), { cache: 'no-store', headers: { 'Accept': 'application/json'}});
if (res2.ok) { var data2 = await res2.json(); if (data2 && data2.products) data.products = data.products.concat(data2.products);}
} catch (e) {}
}
return data;
}

function normStr(s) {
return String(s || '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);}).replace(/\s+/g, '');
}

function findFor(data, kw) {
var ps = data.products || [];
var nkw = normStr(kw);
for (var j = 0; j < ps.length; j++) {
if (normStr(ps[j].title).indexOf(nkw) === -1) continue;
var vs = ps[j].variants || [];
for (var k = 0; k < vs.length; k++) {
if (vs[k].available) return { title: ps[j].title, variantId: vs[k].id, variantTitle: vs[k].title};
}
}
return null;
}

function findAnyAvailable(data) {
var allPs = data.products || [];
for (var a = 0; a < allPs.length; a++) {
var avs = allPs[a].variants || [];
for (var b = 0; b < avs.length; b++) {
if (avs[b].available) return { title: allPs[a].title, variantId: avs[b].id, variantTitle: avs[b].title};
}
}
return null;
}

// 1商品ぶんのカート追加。個数を下げながら試すのは1回の試行の中だけ（連打しない）
async function tryAddOnce(match, qty) {
for (var q = qty; q >= 1; q--) {
if (!running) return 0;
log('カートに入れます：' + match.title + ' / ' + match.variantTitle + ' ×' + q);
var res = await fetch('/cart/add.js', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'Accept': 'application/json'},
body: JSON.stringify({ items: [{ id: match.variantId, quantity: q}]})
});
if (res.ok) return q;
var body = {};
try { body = await res.json();} catch (e) {}
log('×' + q + '個では入らなかった（' + res.status + '）：' + (body.description || '在庫不足か売り切れ'));
if (q > 1) log('個数を下げてもう一度ためします');
}
return 0;
}

async function tryAddBatch(matches) {
var items = [];
for (var i = 0; i < matches.length; i++) items.push({ id: matches[i].match.variantId, quantity: matches[i].t.qty});
log('まとめてカートに入れます：' + matches.length + '商品');
var res = await fetch('/cart/add.js', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'Accept': 'application/json'},
body: JSON.stringify({ items: items})
});
if (res.ok) return true;
log('まとめてでは入らなかったので、1つずつ入れ直します');
return false;
}

function applyAddResult(t, match, got) {
if (got > 0) {
t.state = 'added';
t.variantId = match.variantId;
addedVariantIds[match.variantId] = true;
if (!firstAddAt) firstAddAt = Date.now();
log('カートに入りました：' + match.title + '（' + got + '個）。いま ' + cartCount() + ' / ' + targets.length + ' 商品');
} else {
t.state = 'failed';
log('「' + t.kw + '」はカートに入らなかったので、この商品はあきらめます');
}
saveHuntState();
}

function goCheckout() {
if (goingCheckout) return;
if (!running) return;
goingCheckout = true;
stopAll('カートに入れた分で決済画面へ進みます。');
saveHuntState();
document.title = '' + document.title;
location.href = '/checkout';
}

var polls = 0;
var pollBusy = false;
async function pollOnce() {
if (!running || pollBusy || goingCheckout) return;
pollBusy = true;
try {
polls++;
var data;
try { data = await fetchProducts();}
catch (e) { if (polls % 30 === 1) log('取得できませんでした：' + e.message); return;}
if (!running) return;

// 商品を限定しないモードは今まで通り（最初の1つを買ってすぐ決済画面へ）
if (allMode) {
var m0 = findAnyAvailable(data);
if (!m0) { if (polls % 30 === 0) log('監視中… ' + polls + '回確認、まだ無し'); return;}
log('検知！ ' + m0.title);
var got0 = await tryAddOnce(m0, allQty);
if (got0 > 0) { goCheckout(); return;}
log('カートに入らなかった。監視をつづけます');
return;
}

var matches = [];
var seenVid = {};
for (var i = 0; i < targets.length; i++) {
if (!running) return;
var t = targets[i];
if (t.state!== 'wait') continue;
var match = findFor(data, t.kw);
if (!match) continue;
if (addedVariantIds[match.variantId] || seenVid[match.variantId]) {
t.state = 'added';
t.variantId = match.variantId;
if (!firstAddAt) firstAddAt = Date.now();
log('「' + t.kw + '」は、すでにカートに入れた商品と同じでした：' + match.title);
continue;
}
seenVid[match.variantId] = true;
log('検知！ ' + match.title + '（狙う商品「' + t.kw + '」）');
matches.push({ t: t, match: match});
}
// Android版の仕様：同時に複数見つかっても、まず最初の1商品だけ入れてすぐ決済画面へ進む。残りは決済画面に進んだあとの見張りが追加する
if (matches.length >= 1) {
if (matches.length > 1) log('まず1商品だけ入れて決済へ進みます（残りは決済画面に進んでから追加します）');
var got1 = await tryAddOnce(matches[0].match, matches[0].t.qty);
if (!running) return;
applyAddResult(matches[0].t, matches[0].match, got1);
}

updateStatus();
// 決済画面へ進む判定：カートに1つでも入ったら、残りは順番待ち中の見張りに任せて、すぐ決済画面へ進む（スピード最優先）
if (cartCount() > 0) { goCheckout(); return;}
if (polls % 30 === 0) log('監視中… ' + polls + '回確認（カート済み ' + cartCount() + ' / ' + targets.length + ' 商品）');
} finally { pollBusy = false;}
}

var wlSentinel = null;
function keepAwake() {
try {
if (navigator.wakeLock && navigator.wakeLock.request) {
var wp = navigator.wakeLock.request('screen');
if (wp && wp.then) wp.then(function (s) { wlSentinel = s;}).catch(function () {});
}
} catch (e) {}
}
function releaseAwake() {
try { if (wlSentinel && wlSentinel.release) wlSentinel.release();} catch (e) {}
wlSentinel = null;
}
document.addEventListener('visibilitychange', function () { if (!document.hidden && running) keepAwake();});
function loopPoll() {
if (!running) return;
var done = function () { if (running) timer = setTimeout(loopPoll, POLL_MS);};
var p;
try { p = pollOnce();} catch (e) { p = null;}
if (p && p.then) p.then(done, done); else done();
}
function startPolling(mins) {
running = true;
keepAwake();
updateStatus();
speakP('監視を始めます', true);
polls = 0;
firstAddAt = 0;
addedVariantIds = {};
goingCheckout = false;
startBtn.textContent = '監視中…';
startBtn.style.background = '#555';
startBtn.disabled = true;
var endsAt = Date.now() + Math.round(mins * 60000);
var endClock = hhmm(new Date(endsAt));
saveActiveWatch(endsAt);
saveHuntState();
log('監視をはじめました（' + (POLL_MS / 1000) + '秒間隔・' + (allMode? '商品を限定せず': '対象' + targets.length + '商品') + '・' + endClock + 'まで）');
log('カートに入っても、在庫は確保されません。支払いはご自身でお願いします');
loopPoll();
timeoutId = setTimeout(function () {
if (!running) return;
if (!allMode && cartCount() > 0) {
log('監視時間（' + endClock + 'まで）が終わりました。カートに入れた分で決済画面へ進みます');
goCheckout();
} else {
stopAll('監視時間（' + endClock + 'まで）が終わったので、監視を終わります', '監視が終わりました');
startEndAlert();
}
}, mins * 60000);
}

var emptyArmed = false;
function doStart() {
if (!pActx) { try { pActx = new (window.AudioContext || window.webkitAudioContext)();} catch (e) {}}
if (pActx && pActx.state === 'suspended') { pActx.resume();}
var rows = readRows();
var mins = parseInt(document.getElementById('mj-mins').value, 10);
if (!(mins >= 10 && mins <= 60)) mins = 30;
var tg = buildTargets(rows);
if (tg.length === 0 &&!emptyArmed) {
emptyArmed = true;
log('【注意】商品名が全部未入力です。このまま始めると、在庫のある最初の商品を購入します。よければ、もう一度「監視をはじめる」を押してください');
return;
}
emptyArmed = false;
targets = tg;
allMode = (tg.length === 0);
allQty = rows[0].qty || 1;
if (allMode) { log('商品名の指定なし：商品を限定せず監視します');}
try { sessionStorage.setItem('mj-watch-settings', JSON.stringify({ rows: rows, mins: mins}));} catch (e) {}
stopAll();
startPolling(mins);
}
document.getElementById('mj-start').onclick = doStart;
document.getElementById('mj-stop').onclick = function () { stopAll('とめました', '監視を止めました');};
document.getElementById('mj-close').onclick = function () { panel.style.display = 'none';};

log('準備完了。商品名・個数・監視時間を入れて「監視をはじめる」を押してください');

// 初めて使うときだけ、使い方のポップアップを順番に出す（2回目以降は出ない）
try {
if (!localStorage.getItem('mj-pro-guide-v20')) {
localStorage.setItem('mj-pro-guide-v20', '1');
showGuide();
}
} catch (e) {}

// 売り切れ画面の「監視を再開」から戻ってきたときは、前回の設定を入れて自動で監視をはじめる
try {
if (sessionStorage.getItem('mj-autoresume') === '1') {
sessionStorage.removeItem('mj-autoresume');
var saved = null;
try { saved = JSON.parse(sessionStorage.getItem('mj-watch-settings') || 'null');} catch (e) {}
if (saved && saved.rows) {
fillRows(saved.rows);
document.getElementById('mj-mins').value = (saved.mins || 30) + '分';
if (buildTargets(saved.rows).length > 0) {
log('売り切れからの再開：前回の設定で監視をはじめます');
doStart();
} else {
log('前回の設定を入れました。確認して「監視をはじめる」を押してください');
}
}
}
} catch (e) {}

// ページが再読み込みされて監視が消えていたら、終わりの時刻までは監視を再開する
try {
var aw = null;
try { aw = JSON.parse(sessionStorage.getItem('mj-active-watch') || 'null');} catch (e) {}
if (aw && aw.endsAt &&!running) {
var remainMs = aw.endsAt - Date.now();
sessionStorage.removeItem('mj-active-watch');
if (aw.rows) fillRows(aw.rows);
var awTargets = aw.rows? buildTargets(aw.rows): [];
if (remainMs > 30000 && awTargets.length > 0) {
targets = awTargets;
allMode = false;
log('ページが再読み込みされていたので、監視を再開します（' + hhmm(new Date(aw.endsAt)) + 'まで）');
startPolling(remainMs / 60000);
} else if (awTargets.length > 0) {
log('前の監視は、ページを離れている間に終わっていました');
}
}
} catch (e) {}
})();

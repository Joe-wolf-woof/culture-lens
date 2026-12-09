/**
 * main.js ― 拡張翻訳 - CultureLens（MVP）
 * 入力: カメラ映像 + マイク音声（Web Speech API / 手入力フォールバック）
 * 処理: engine/translate-engine.js（Gemini マルチモーダル拡張翻訳）
 * 出力: 字幕 + Three.js 空間タグピン
 */
import * as THREE from 'three';
import { extendedTranslate, getApiKey, setApiKey, hasApiKey, pickDemoSample } from './engine/translate-engine.js?v=20261209-1';

const $ = (id) => document.getElementById(id);
const video = $('camera');
let stream = null;
// 写真カード（D5）のカメラ状態：off / starting / on / denied / failed
let cameraState = 'off';

/* ---------- カメラ ---------- */
async function startCamera() {
  // 熊デモ（?demo=1・施設／スポット／ツアーの文脈なし）は実カメラを使わず、木彫り熊の写真をカメラ映像の代わりに出す
  if (demoBearCameraMode() && !stream) { startDemoBearCamera(); return; }
  cameraState = 'starting';
  renderPhotoCard();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    video.srcObject = stream;
    setStatus('status_camera_on');
    $('btn-record').disabled = false;
    $('btn-shutter').disabled = false;
    hideCameraUnavailable();
    applyResultVisibility();
    startQrScan();
    cameraState = 'on';
  } catch (e) {
    // 生のエラー文は利用者に見せず、開発用にコンソールへ残す（原因と直し方は写真カードのキャプション）
    console.warn('camera start failed:', e && e.name, e && e.message);
    // 原因で案内を分ける（許可が無い／それ以外）。写真カードのキャプションに出す
    cameraState = (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) ? 'denied' : 'failed';
    // カメラが使えなくても、写真を選ぶかテキストで試せる。案内カードは画面内に残す
    showCameraUnavailable();
  }
  updateCameraButton();
  updateTranslateEnabled();
  renderPhotoCard();
}

/* 拡張翻訳ボタンは「入力があるか」で決める。カメラの ON/OFF では決めない。
   ライブカメラ（stream）は従来どおり、映像そのものを入力としてボタンを有効にする。
   それに加えて、選んだ写真・テキスト・録音中の音声でも有効にする。 */
let translateBusy = false;
function hasTranslateInput() {
  if (stream) return true;
  if ($('chk-demo').checked) {
    // 熊デモは本番と同じく「カメラON（熊の写真）」を入力とする。ほかのデモは見本を出すので、入力がなくても押せる
    if (!demoBearCameraMode()) return true;
    if (demoBearCameraOn) return true;
  }
  if (photoMode && currentPhoto) return true;
  const field = $('transcript');
  if (field && field.value.trim()) return true;
  const rec = $('btn-record');
  if (rec && rec.classList.contains('recording')) return true;
  return false;
}
function updateTranslateEnabled() {
  const btn = $('btn-translate');
  if (!btn || translateBusy) return;
  btn.disabled = !hasTranslateInput();
}
// 文字（手入力・音声）を使い始めたら、カメラ失敗カードは片づける
function onTranscriptInput() {
  if ($('transcript').value.trim()) hideCameraUnavailable();
  updateTranslateEnabled();
}
function showCameraUnavailable() {
  // 写真を表示中は、カードで写真を隠さない（状態チップだけで知らせる）
  if (photoMode) { setStatus('status_camera_failed'); return; }
  const msg = tr('camera_unavailable');
  const card = $('camera-error');
  const stage = $('stage');
  if (card) {
    const text = $('camera-error-text');
    if (text) {
      text.textContent = msg;
      text.lang = DOC_LANG[resultLang] || 'en';
    }
    card.classList.remove('hidden');
    if (stage) stage.classList.add('camera-unavailable');
    // 長い文は中央のカードへ。上端のチップは短い状態だけにしてヘッダーに重ねない。
    // 入力欄へフォーカスすると携帯幅でページが下へスクロールし、カードが画面外に出る。
    // キーボードも開くので、失敗時はフォーカスしない。
    setStatus('status_camera_failed');
  } else {
    setStatus('camera_unavailable');
  }
}
function hideCameraUnavailable() {
  const card = $('camera-error');
  if (card) card.classList.add('hidden');
  const stage = $('stage');
  if (stage) stage.classList.remove('camera-unavailable');
}
/* ?demo=1（または ?demo=true）: カメラを起動しないデモモード。チェックを入れ、入力欄へ移す。 */
function demoParamOn() {
  try {
    const v = new URLSearchParams(location.search).get('demo');
    return v === '1' || v === 'true';
  } catch (e) {
    return false;
  }
}
function applyDemoUrlMode() {
  if (!demoParamOn()) return;
  const box = $('chk-demo');
  if (box) box.checked = true;
  document.body.classList.add('demo-url');
  updateKeylessNotice();
  updateTranslateEnabled();
  const field = $('transcript');
  if (field) {
    try { field.focus(); } catch (err) { /* 案内だけ残す */ }
  }
}

/* ---------- カメラ ON/OFF トグル ----------
   OFFにしても翻訳結果（字幕・タグカード・ギャップ／フック・見比べ）は
   そのまま読める。止めるのは映像と空間タグとトラッキングだけ。 */
function stopCamera() {
  if (demoBearCameraOn) { stopDemoBearCamera(); return; }
  if (recognition) { recognition.stop(); }
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  video.srcObject = null;
  stopQrScan();
  stopTracking(true);
  tagGroup.visible = false;
  // 録音ボタンはカメラがなくても使える（音声は入力のひとつ）。シャッターだけカメラが要る
  $('btn-record').disabled = false;
  $('btn-shutter').disabled = true;
  hideCameraUnavailable();
  setStatus('status_camera_off');
  cameraState = 'off';
  updateCameraButton();
  updateTranslateEnabled();
  renderPhotoCard();
}
function toggleCamera() {
  if (demoBearCameraOn) { stopDemoBearCamera(); return; }
  if (demoBearCameraMode() && !stream) { startDemoBearCamera(); return; }
  if (stream) stopCamera();
  else startCamera();
}
/* ---------- 熊デモの「写真カメラ」 ----------
   ?demo=1 で入口（施設／スポット／ツアー）の文脈が無いとき（熊デモ）は、カメラONで実カメラ（getUserMedia）を呼ばず、
   木彫り熊の写真（#demo-bear-photo）をカメラ映像の代わりにステージへ出す。この時点ではタグ・字幕・キャプションは出さない。
   拡張翻訳を押すと、見本の結果（タグ・字幕）とキャプションがその写真の上に出る。
   OFF は本番の stopCamera と同じ扱い（結果の文は読める、空間タグは隠す）。 */
let demoBearCameraOn = false;
function demoBearCameraMode() {
  if (!demoParamOn()) return false;
  // デモのチェックを外したら本番と同じ（実カメラ）に戻す
  const box = $('chk-demo');
  if (!box || !box.checked) return false;
  // 許可リスト: 入口（f= / s= / t=、パス形式 /f/ /s/ /t/ も）の文脈が無いときだけ熊デモ。
  // 文脈なし（null）か、?lang= / ?ctx= だけのリンク（source='link'、例 ?demo=1&lang=ja）が対象。
  // spot / facility / tour（と今後増える入口）は本番と同じ実カメラ（getUserMedia）にする。
  // 判定は URL ではなく facilityContext で行う。?demo=1 だけで開いて前のセッションの tour/spot が
  // 復元された場合も、アプリの他の部分（登録スポット表示・施設向け案内）はその文脈で動くので、カメラもそれに揃える。
  const ctx = facilityContext;
  return !ctx || ctx.source === 'link';
}
// カメラボタン・操作ヒント・写真カードが「カメラON」とみなす状態（実カメラか熊デモの写真カメラ）
function cameraLooksOn() {
  return !!stream || demoBearCameraOn;
}
function startDemoBearCamera() {
  demoBearCameraOn = true;
  // 先に読み込んでおく（拡張翻訳を押したときに写真の矩形が決まっているように）
  if (demoBearState === 'idle') {
    demoBearState = 'loading';
    $('demo-bear-photo').src = DEMO_BEAR_PHOTO;
  }
  // 前に出した熊の結果があれば、本番の startCamera と同じくキャプションとタグを戻す
  demoBearWanted = isDemoBearResult(lastResult);
  hideCameraUnavailable();
  setStatus('status_photo');
  applyDemoBearPhoto();
  applyResultVisibility();
  updateCameraButton();
  updateTranslateEnabled();
  renderPhotoCard();
}
function stopDemoBearCamera() {
  if (recognition) { recognition.stop(); }
  demoBearCameraOn = false;
  demoBearWanted = false;
  stopTracking(true);
  tagGroup.visible = false;
  $('btn-record').disabled = false;
  $('btn-shutter').disabled = true;
  hideCameraUnavailable();
  setStatus('status_camera_off');
  applyDemoBearPhoto();
  updateCameraButton();
  updateTranslateEnabled();
  renderPhotoCard();
}
// ピクトグラム（DESIGN.md 4.2）: UI の絵文字の代わり。<symbol id="p-*"> を参照する。読み上げは隣の文字で伝えるので aria-hidden
function pict(name) { return '<svg class="pict" aria-hidden="true" focusable="false"><use href="#' + name + '"/></svg>'; }
function setPictLabel(el, name, text) { el.innerHTML = pict(name) + escapeHtml(text); }
function updateCameraButton() {
  // 表示は「押すとどうなるか」：カメラON中は「OFF」、停止中は「ON」。カメラ ON の間はピクトグラムの右上の点が金（.off の有無で CSS が切り替える）
  setPictLabel($('btn-camera'), 'p-camera-on', cameraLooksOn() ? 'OFF' : 'ON');
  $('btn-camera').classList.toggle('off', !cameraLooksOn());
  renderControlsTexts();
}
// 操作パネルの見出しと、カメラ OFF で使えない操作の理由（R17）。パネルは日本語固定の部品を含むため
// lang="ja" が付いている。ここで出す文は表示言語なので、要素ごとに lang を表示言語に合わせる
function setStatus(key) {
  const chip = $('status-chip');
  if (!chip) return;
  chip.dataset.statusKey = key;
  delete chip.dataset.aiPhase;
  chip.textContent = tr(key);
}
function setStatusText(text) {
  const chip = $('status-chip');
  if (!chip) return;
  delete chip.dataset.statusKey;
  delete chip.dataset.aiPhase;
  chip.textContent = text;
}
function renderControlsTexts() {
  const lang = DOC_LANG[resultLang] || 'en';
  $('controls-title').textContent = tr('controls_title');
  $('controls-title').lang = lang;
  $('controls-hint').textContent = tr('controls_hint_camera');
  $('controls-hint').lang = lang;
  $('controls-hint').classList.toggle('hidden', cameraLooksOn());
  renderChromeTexts();
}
// HTML に直書きされていた操作名・状態チップ・設定文を、表示言語で出す。
function renderChromeTexts() {
  const lang = DOC_LANG[resultLang] || 'en';
  for (const el of [document.querySelector('.controls'), $('settings'), $('photo-bar')]) {
    if (el) el.lang = lang;
  }
  setPictLabel($('btn-settings'), 'p-gear', tr('settings_open'));
  $('btn-settings').lang = lang;
  const toggle = $('btn-toggle-result');
  if (toggle) {
    toggle.lang = lang;
    toggle.title = tr('photo_toggle_title');
    toggle.setAttribute('aria-label', tr('photo_toggle_visible'));
    const label = toggle.querySelector('.btn-label');
    if (label) label.textContent = tr('photo_toggle_visible');
  }
  const langBtn = $('btn-lang');
  if (langBtn) langBtn.title = tr('lang_switch_title');
  setPictLabel($('btn-translate'), 'p-translate', tr('btn_translate'));
  const rec = $('btn-record');
  if (rec) setPictLabel(rec, 'p-mic', rec.classList.contains('recording') ? tr('btn_record_stop') : tr('btn_record'));
  setPictLabel($('btn-shutter'), 'p-shutter', tr('btn_shutter'));
  setPictLabel($('btn-pick'), 'p-picture', tr('btn_pick'));
  setPictLabel($('btn-photo-translate'), 'p-translate', tr('btn_photo_translate'));
  $('btn-photo-save').textContent = tr('btn_save');
  $('btn-photo-retake').textContent = tr('btn_retake');
  const show = $('input-method-camera');
  if (show) show.textContent = tr('input_show');
  const speak = $('input-method-speak');
  if (speak) speak.textContent = tr('input_speak');
  const type = $('input-method-type');
  if (type) type.textContent = tr('input_type');
  const sep = (window.CultureLensUiBoot && window.CultureLensUiBoot.inputSeparator(resultLang))
    || (resultLang === 'ja' ? '／' : ' / ');
  document.querySelectorAll('.input-sep').forEach((el) => { el.textContent = sep; });
  $('transcript').placeholder = tr('transcript_placeholder');
  const lblSpeak = $('lbl-speak');
  if (lblSpeak) lblSpeak.textContent = tr('chk_speak');
  const lblDemo = $('lbl-demo');
  if (lblDemo) lblDemo.textContent = tr('chk_demo');
  const hist = $('photo-history-label');
  if (hist) hist.textContent = tr('photo_history_label');
  $('photo').alt = tr('photo_alt');
  $('settings-title').textContent = tr('settings_title');
  $('settings-key-label').textContent = tr('settings_key_label');
  $('btn-save-key').textContent = tr('settings_save');
  $('btn-close-settings').textContent = tr('settings_close');
  $('settings-hint').textContent = tr('settings_hint');
  const retry = $('btn-ai-retry');
  if (retry) retry.textContent = tr('btn_ai_retry');
  const practicalTitle = $('practical-title');
  if (practicalTitle) practicalTitle.textContent = tr('practical_title');
  const demoClose = $('btn-close-demo-compare');
  if (demoClose) demoClose.textContent = tr('demo_compare_close');
  const chip = $('status-chip');
  if (chip && chip.dataset.statusKey) chip.textContent = tr(chip.dataset.statusKey);
  else if (chip && !stream && !photoMode && cameraState === 'off') setStatus('status_idle');
  if (photoHistory.length) renderPhotoThumbs();
}

function captureFrame() {
  const c = document.createElement('canvas');
  const scale = Math.min(1, 960 / (video.videoWidth || 960));
  c.width = (video.videoWidth || 960) * scale;
  c.height = (video.videoHeight || 720) * scale;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', 0.72);
  return { mimeType: 'image/jpeg', data: dataUrl.split(',')[1], bytes: Math.floor(dataUrl.length * 0.75) };
}

/* ---------- 写真モード（静止画の拡張翻訳） ----------
   カメラを向け続けるのが難しい場面向けに、撮った写真／端末内の写真を
   静止画のまま拡張翻訳する。翻訳パイプラインと結果表示はライブと共通で、
   ラベルは静止画に対して1回だけ配置する（NCC追跡はライブ専用のまま）。
   履歴はセッション内のみ（localStorage には画像を保存しない）。 */
let photoMode = false;
let currentPhoto = null; // { dataUrl, frame }
const photoHistory = []; // 新しい順

function showPhoto(entry) {
  currentPhoto = entry;
  photoMode = true;
  // 自分の写真を選んだら、デモの木彫り熊の写真は重ねない（写真モードの表示を隠さない）。熊デモの写真カメラも OFF にする
  if (demoBearCameraOn) { demoBearCameraOn = false; updateCameraButton(); renderPhotoCard(); }
  updateDemoBearPhoto(null);
  stopTracking(true);
  hideCameraUnavailable(); // カメラ失敗カードで写真を隠さない
  const img = $('photo');
  img.src = entry.dataUrl;
  img.classList.remove('hidden');
  video.classList.add('hidden'); // 映像は隠すがストリームは生かし、撮り直しを速くする
  $('photo-bar').classList.remove('hidden');
  setStatus('status_photo');
  renderPhotoThumbs();
  updateTranslateEnabled();
}

function exitPhoto() {
  photoMode = false;
  currentPhoto = null;
  $('photo').classList.add('hidden');
  $('photo').removeAttribute('src');
  video.classList.remove('hidden');
  $('photo-bar').classList.add('hidden');
  setStatus(stream ? 'status_camera_on' : 'status_camera_off');
  // 写真をやめたとき、カメラが失敗したままなら案内を戻す（文字入力を使っている間は出さない）
  if ((cameraState === 'denied' || cameraState === 'failed') && !$('transcript').value.trim()) showCameraUnavailable({ focus: false });
  renderPhotoThumbs();
  updateTranslateEnabled();
}

function addPhotoHistory(entry) {
  photoHistory.unshift(entry);
  if (photoHistory.length > 20) photoHistory.length = 20;
  $('photo-history').classList.remove('hidden');
  renderPhotoThumbs();
}

function renderPhotoThumbs() {
  const box = $('photo-thumbs');
  box.innerHTML = '';
  for (const entry of photoHistory) {
    const t = document.createElement('img');
    t.src = entry.dataUrl;
    t.alt = tr('thumb_alt');
    if (entry === currentPhoto) t.className = 'active';
    t.addEventListener('click', () => showPhoto(entry));
    box.appendChild(t);
  }
}

function takePhoto() {
  if (!stream) return;
  const frame = captureFrame();
  const entry = { dataUrl: `data:${frame.mimeType};base64,${frame.data}`, frame };
  addPhotoHistory(entry);
  showPhoto(entry);
}

function loadPhotoFile(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const edge = 1024;
    const w = img.naturalWidth || edge;
    const h = img.naturalHeight || edge;
    const scale = Math.min(1, edge / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    const encode = (quality) => {
      const dataUrl = c.toDataURL('image/jpeg', quality);
      const data = dataUrl.split(',')[1] || '';
      return { dataUrl, frame: { mimeType: 'image/jpeg', data, bytes: Math.floor(data.length * 3 / 4) } };
    };
    let packed = encode(0.72);
    if (packed.frame.bytes > 450000) packed = encode(0.55);
    const dataUrl = packed.dataUrl;
    const frame = packed.frame;
    const entry = { dataUrl, frame };
    addPhotoHistory(entry);
    showPhoto(entry);
  };
  img.onerror = () => { URL.revokeObjectURL(url); setStatus('status_photo_unreadable'); };
  img.src = url;
}

// ピンの座標は、画像の実表示矩形（写真は contain、カメラは cover）から
// ステージ上の位置へ戻す。計算そのものは空間タグの節で行う。

/* ---------- 音声入力（語り手の声） ---------- */
let recognition = null;
function toggleRecord() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { alert(tr('speech_unsupported')); return; }
  if (recognition) { recognition.stop(); return; }
  recognition = new SR();
  recognition.lang = 'ja-JP';
  recognition.interimResults = true;
  recognition.continuous = true;
  let base = $('transcript').value;
  recognition.onresult = (ev) => {
    let text = '';
    for (const r of ev.results) text += r[0].transcript;
    $('transcript').value = base + text;
    onTranscriptInput();
  };
  recognition.onend = () => { recognition = null; setPictLabel($('btn-record'), 'p-mic', tr('btn_record')); $('btn-record').classList.remove('recording'); updateTranslateEnabled(); };
  recognition.onerror = () => { recognition = null; setPictLabel($('btn-record'), 'p-mic', tr('btn_record')); $('btn-record').classList.remove('recording'); updateTranslateEnabled(); };
  recognition.start();
  // 録音中はマイクの右上の点を金に（DESIGN.md 4.2。⏹ の形は無いため文字は「停止」だけ）
  setPictLabel($('btn-record'), 'p-mic', tr('btn_record_stop'));
  $('btn-record').classList.add('recording');
  updateTranslateEnabled();
}

/* ---------- Three.js 空間タグ ---------- */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
const scene = new THREE.Scene();
const cam3d = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
cam3d.position.z = 5;
// ジャイロ追従用：カメラ位置（0,0,5）を支点にタグ全体を回すためのグループ
const gyroGroup = new THREE.Group();
gyroGroup.position.set(0, 0, 5);
scene.add(gyroGroup);
let tagGroup = new THREE.Group();
tagGroup.position.z = -5;
gyroGroup.add(tagGroup);
let placedTags = []; // 配置済みタグ（言語切替時にラベルを描き直すために保持）

function resizeGL() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  // dpr=2 の端末でラベルがぼやけないよう、描画バッファだけを高解像度にする（上限2で負荷を抑える）。
  // setSize の第3引数 false で canvas の CSS 上の大きさ（style.css が決める）には触らない。
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w || 1, h || 1, false);
  cam3d.aspect = w && h ? w / h : 1;
  cam3d.updateProjectionMatrix();
  // 幅が変わると object-fit の実表示矩形も変わる。ピンを画像座標から置き直す
  // placedTags が空の初期化中は trackers（この関数より後で宣言）を触らない
  if (w && h && placedTags.length) relayoutPlacedTags();
}
new ResizeObserver(resizeGL).observe(canvas);
new ResizeObserver(() => { if (placedTags.length) relayoutPlacedTags(); }).observe($('subtitle-bar'));
video.addEventListener('loadedmetadata', () => { if (placedTags.length) relayoutPlacedTags(); });
$('photo').addEventListener('load', () => { if (photoMode && placedTags.length) relayoutPlacedTags(); });

/* ---------- デモの木彫り熊の写真 ----------
   デモで木彫り熊の見本（sample_id 'bear'）を出したときだけ、ステージに見本の写真を重ねる。
   #camera / #photo / #spot-photo は使わない（写真モードやスポット表示の状態を変えないため）。
   写真は最初に必要になったときだけ読み込む。読めない（ファイルがまだ無い・404）ときは
   写真もキャプションも出さず、従来の見た目のまま（壊れた画像アイコンを出さない）。
   assets/demo/bear.jpg を置けば、コードの変更なしで出る。 */
const DEMO_BEAR_PHOTO = 'assets/demo/bear.jpg';
let demoBearWanted = false;
let demoBearState = 'idle'; // idle | loading | ok | missing
function isDemoBearResult(r) {
  return !!(r && r.source === 'demo' && r.sample_id === 'bear');
}
function demoBearShown() {
  const img = $('demo-bear-photo');
  // 熊の結果を出しているとき、または熊デモでカメラON（写真カメラ）のとき。読めた写真だけ出す
  return !!((demoBearWanted || demoBearCameraOn) && demoBearState === 'ok' && img && img.naturalWidth && img.naturalHeight);
}
// キャプションは熊の結果を出しているときだけ（カメラONだけでは出さない）
function demoBearCaptionShown() {
  return !!(demoBearWanted && demoBearShown());
}
function renderDemoBearCaption() {
  const cap = $('demo-bear-caption');
  if (!cap) return;
  cap.textContent = tr('demo_bear_caption');
  cap.lang = DOC_LANG[resultLang] || 'en';
}
function applyDemoBearPhoto() {
  const on = demoBearShown();
  $('demo-bear-photo').classList.toggle('hidden', !on);
  const cap = demoBearCaptionShown();
  $('demo-bear-caption').classList.toggle('hidden', !cap);
  if (cap) renderDemoBearCaption();
  // 写真の有無でピンの基準の矩形が変わる（写真は contain、無ければカメラかステージ全体）
  if (placedTags.length) relayoutPlacedTags();
}
function updateDemoBearPhoto(r) {
  demoBearWanted = isDemoBearResult(r);
  if (demoBearWanted && demoBearState === 'idle') {
    demoBearState = 'loading';
    $('demo-bear-photo').src = DEMO_BEAR_PHOTO;
  }
  applyDemoBearPhoto();
}
$('demo-bear-photo').addEventListener('load', () => { demoBearState = 'ok'; applyDemoBearPhoto(); });
$('demo-bear-photo').addEventListener('error', () => {
  demoBearState = 'missing';
  $('demo-bear-photo').removeAttribute('src');
  applyDemoBearPhoto();
});

/* 画像内の 0〜1 を、いまステージに描かれている矩形へ合わせる。
   写真（object-fit: contain）はレターボックス、カメラ（cover）ははみ出した分を除く。
   デモの木彫り熊の写真を出している間は、その写真（contain）を基準にする（写真モードより上に重なるため優先）。
   映像も写真も無いときはステージ全体をその矩形とする。 */
function renderedMediaRect() {
  const stage = $('stage');
  const W = stage.clientWidth || 1;
  const H = stage.clientHeight || 1;
  const full = { ox: 0, oy: 0, dw: W, dh: H, left: 0, top: 0, right: W, bottom: H, W, H };
  let iw = 0;
  let ih = 0;
  let fit = 'contain';
  if (demoBearShown()) {
    const img = $('demo-bear-photo');
    iw = img.naturalWidth;
    ih = img.naturalHeight;
    fit = 'contain';
  } else if (photoMode) {
    const img = $('photo');
    iw = (img && img.naturalWidth) || 0;
    ih = (img && img.naturalHeight) || 0;
    fit = 'contain';
  } else if (video && video.videoWidth && !video.classList.contains('hidden')) {
    iw = video.videoWidth;
    ih = video.videoHeight;
    fit = 'cover';
  }
  if (!iw || !ih) return full;
  const scale = fit === 'contain' ? Math.min(W / iw, H / ih) : Math.max(W / iw, H / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const ox = (W - dw) / 2;
  const oy = (H - dh) / 2;
  return {
    ox, oy, dw, dh, W, H,
    left: Math.max(0, ox),
    top: Math.max(0, oy),
    right: Math.min(W, ox + dw),
    bottom: Math.min(H, oy + dh),
  };
}
function stageFrustum() {
  const dist = 5; // カメラ z=5、タグ面は z=0
  const halfH = dist * Math.tan(THREE.MathUtils.degToRad(cam3d.fov / 2));
  const halfW = halfH * (cam3d.aspect || 1);
  return { halfW, halfH };
}
function imageToWorld(u, v) {
  const r = renderedMediaRect();
  const fr = stageFrustum();
  const uu = Math.min(1, Math.max(0, Number(u) || 0));
  const vv = Math.min(1, Math.max(0, Number(v) || 0));
  const px = r.ox + uu * r.dw;
  const py = r.oy + vv * r.dh;
  const xOf = (pixel) => ((pixel / r.W) - 0.5) * 2 * fr.halfW;
  const yOf = (pixel) => (0.5 - pixel / r.H) * 2 * fr.halfH;
  const span = Math.max(1, r.right - r.left);
  return {
    ax: xOf(px), ay: yOf(py),
    halfW: fr.halfW, halfH: fr.halfH,
    photoLeft: xOf(r.left), photoRight: xOf(r.right),
    photoTop: yOf(r.top), photoBottom: yOf(r.bottom),
    photoU: (px - r.left) / span,
    stageW: r.W, stageH: r.H,
  };
}
// 字幕バー（暗い帯）の上端を、タグ面の Y で返す。非表示なら画面下端。
function subtitleClearY(halfH) {
  const bar = $('subtitle-bar');
  const stage = $('stage');
  if (!bar || !stage || bar.classList.contains('hidden')) return -halfH;
  const stageRect = stage.getBoundingClientRect();
  const barRect = bar.getBoundingClientRect();
  if (!stageRect.height || barRect.height < 1) return -halfH;
  const gapPx = 10;
  const fromBottom = Math.max(0, stageRect.bottom - barRect.top + gapPx);
  const frac = Math.min(0.62, fromBottom / stageRect.height);
  return -halfH + frac * 2 * halfH;
}
// 右端の判定と収め先はステージ全体ではなく、写真の表示矩形（レターボックスを除く）。
// カメラ（cover）でも写真（contain）でも同じ矩形を使う。
// タグの任意項目 label_pos（'above' | 'below' | 'left' | 'right'）。それ以外・無しは null（従来どおり上）
const LABEL_POSITIONS = ['above', 'below', 'left', 'right'];
function tagLabelPos(tag) {
  const p = tag && typeof tag === 'object' ? tag.label_pos : null;
  return LABEL_POSITIONS.indexOf(p) >= 0 ? p : null;
}
// place.labelPos でラベルの向きを指定できる（無ければ従来どおり上。右寄りの点は左へ寄せる）。
// 'below' は点の下（間隔は上と同じ画面 px）、'left' / 'right' は点の左右で縦は点と同じ高さ。
// 指定の向きで写真や字幕の帯に入らないときは反対側へ回し、そのあと従来の収め処理で矩形内に収める。
// subtitleClearY 以外は DOM に依存しない（test/pin-label-pos.test.mjs がソースから取り出して検査する）。
function labelOffset(place, labelHalfW, labelHalfH) {
  const { ax, ay, halfW, halfH, photoLeft, photoRight, photoTop, photoBottom, photoU, stageW, stageH } = place;
  const pos = LABEL_POSITIONS.indexOf(place.labelPos) >= 0 ? place.labelPos : 'above';
  const marginX = (8 / (stageW || 1)) * 2 * halfW;
  const marginY = (8 / (stageH || 1)) * 2 * halfH;
  // 点とラベルの間。ステージの大きさに依らず画面上で約16px（輪の半径＋少し）。
  const gap = (16 / (stageH || 1)) * 2 * halfH;
  const minX = photoLeft + marginX + labelHalfW;
  const maxX = photoRight - marginX - labelHalfW;
  let centerX;
  if (pos === 'left' || pos === 'right') {
    const toRight = ax + gap + labelHalfW;
    const toLeft = ax - gap - labelHalfW;
    if (pos === 'right') centerX = (toRight + labelHalfW > photoRight - marginX && toLeft - labelHalfW >= photoLeft + marginX) ? toLeft : toRight;
    else centerX = (toLeft - labelHalfW < photoLeft + marginX && toRight + labelHalfW <= photoRight - marginX) ? toRight : toLeft;
  } else {
    const nearRight = photoU > 0.62;
    const overflowsRight = ax + labelHalfW > photoRight - marginX;
    centerX = (nearRight || overflowsRight) ? ax - labelHalfW - gap : ax;
  }
  if (minX <= maxX) centerX = Math.min(maxX, Math.max(minX, centerX));
  else centerX = (photoLeft + photoRight) / 2;
  const bandTop = subtitleClearY(halfH);
  const minY = Math.max(photoBottom + marginY + labelHalfH, bandTop + labelHalfH);
  const maxY = photoTop - marginY - labelHalfH;
  let centerY = ay + labelHalfH + gap;
  if (pos === 'left' || pos === 'right') centerY = ay;
  else if (pos === 'below') {
    centerY = ay - labelHalfH - gap;
    // 下に入らない（写真の下端・字幕の帯にかかる）ときは上へ回す
    if (centerY < minY && ay + labelHalfH + gap <= maxY) centerY = ay + labelHalfH + gap;
  }
  if (centerY - labelHalfH < bandTop) centerY = bandTop + labelHalfH;
  if (minY <= maxY) centerY = Math.min(maxY, Math.max(minY, centerY));
  else centerY = Number.isFinite(maxY) ? maxY : ay;
  return { labelX: centerX - ax, labelDy: centerY - ay };
}
/* ピンのラベルの寸法は「画面上の CSS px」で決める（ステージの大きさ・縦横比に依らない）。
   以前は板の幅を世界座標で決めていたため、380×285 の登録スポット表示では文字が約5px になっていた。
   pinLabelSpec / pinLabelBoxPx / pinLabelScreenSize は THREE と DOM に依存しない純関数
   （test/pin-label-size.test.mjs がソースから取り出して検査する）。 */
function pinLabelSpec() {
  return {
    // 2026-12-08 JOE: 16px では写真の料理や熊を隠すので 12px に。1行の板の面積は以前（16px）の約6割
    fontPx: 12,      // 文字（太字）の大きさ。入りきらないときだけ縮める
    minFontPx: 11,   // 縮めてもこれより小さくしない
    lineH: 15,       // 1行の高さ
    padX: 6,         // 板の左の余白
    padR: 9,         // 板の右の余白
    padY: 4,         // 板の上下の余白
    badge: 18,       // 番号の丸の直径
    badgeFontPx: 11,
    badgeGap: 6,     // 丸と文字の間
    textMax: 174,    // 文字の最大幅（以前の 232 を 12/16 倍）。超えたら2行、まだ収まらなければ …
    radius: 6,       // 板の角丸
    border: 1,       // 板の明るい縁取り
    dotPx: 7,        // ピンの点の半径
    haloPx: 14,      // ピンの輪の半径
    texScale: 2,     // テクスチャは CSS px の2倍で描く（setPixelRatio の上限と揃える）
  };
}
// 文字幅（CSS px、fontPx のとき）の配列から、板の大きさ（CSS px）を返す
function pinLabelBoxPx(lineWidths) {
  const s = pinLabelSpec();
  const widths = (lineWidths && lineWidths.length ? lineWidths : [0]).slice(0, 2);
  const textW = Math.min(s.textMax, Math.max(0, ...widths.map((x) => Math.ceil(Number(x) || 0))));
  const lines = widths.length;
  return {
    w: s.padX + s.badge + s.badgeGap + textW + s.padR,
    h: Math.max(s.badge, lines * s.lineH) + s.padY * 2,
    lines,
  };
}
// 板（fontPx 基準の CSS px）を、収める矩形に合わせた画面上の大きさにする。
// availW / availH: 写真の表示矩形（字幕の帯を除く）から余白を引いた幅と高さ（CSS px）。
// crowdH: すべてのラベルを縦に積んだ高さ（CSS px、間隔込み）。availH を超えると少し縮める。
// 縮めても文字は minFontPx 未満にしない。stageH と halfH から世界座標の大きさも返す。
function pinLabelScreenSize(o) {
  const s = pinLabelSpec();
  const boardW = Number(o && o.boardW) || 0;
  const boardH = Number(o && o.boardH) || 0;
  const availW = Number(o && o.availW) || 0;
  const availH = Number(o && o.availH) || 0;
  const crowdH = Number(o && o.crowdH) || 0;
  let scale = 1;
  if (availW > 0 && boardW > availW) scale = Math.min(scale, availW / boardW);
  if (availH > 0 && crowdH > availH) scale = Math.min(scale, availH / crowdH);
  if (availH > 0 && boardH > availH) scale = Math.min(scale, availH / boardH);
  scale = Math.max(s.minFontPx / s.fontPx, Math.min(1, scale));
  const stageH = Number(o && o.stageH) || 1;
  const halfH = Number(o && o.halfH) || 1;
  const worldPerPx = (2 * halfH) / stageH;
  const wPx = boardW * scale;
  const hPx = boardH * scale;
  return {
    scale,
    fontPx: s.fontPx * scale,
    wPx, hPx,
    w: wPx * worldPerPx,
    h: hPx * worldPerPx,
    worldPerPx,
  };
}
const LABEL_FONT = 'bold ' + pinLabelSpec().fontPx + 'px sans-serif';
function fitLabelLines(widthOf, text, maxWidth) {
  const raw = String(text || '');
  if (!raw || widthOf(raw) <= maxWidth) return [raw];
  const tokens = raw.includes(' ') ? raw.split(/(\s+)/).filter(Boolean) : Array.from(raw);
  function take(start) {
    let s = '';
    let i = start;
    while (i < tokens.length) {
      const next = s + tokens[i];
      if (s && widthOf(next) > maxWidth) break;
      s = next;
      i += 1;
      if (widthOf(s) > maxWidth) break;
    }
    return { s, i };
  }
  const first = take(0);
  const line1 = first.s.replace(/\s+$/g, '');
  if (first.i >= tokens.length && widthOf(line1) <= maxWidth) return [line1];
  const second = take(first.i);
  let line2 = second.s.replace(/\s+$/g, '');
  const more = second.i < tokens.length || widthOf(line2) > maxWidth || widthOf(line1) > maxWidth;
  if (more) {
    const ell = '…';
    const source = (second.i < tokens.length ? line2 + tokens.slice(second.i).join('') : line2) || line1;
    let acc = '';
    let base = line2;
    if (widthOf(line1) > maxWidth && !line2) base = line1;
    const body = base || source;
    for (const ch of Array.from(body)) {
      if (widthOf(acc + ch + ell) > maxWidth) break;
      acc += ch;
    }
    line2 = (acc || Array.from(body)[0] || '') + ell;
    if (widthOf(line1) > maxWidth && !second.s) return [line2];
  }
  return line2 ? [line1, line2] : [line1];
}
// 板はテキストの幅に合わせて詰める（短い名前で板が横に長くならない）。
// 座標はすべて CSS px で書き、texScale 倍のキャンバスに描く。
function makeLabelTexture(title, idx) {
  const s = pinLabelSpec();
  const scratch = document.createElement('canvas').getContext('2d');
  scratch.font = LABEL_FONT;
  const widthOf = (t) => scratch.measureText(t).width;
  const lines = fitLabelLines(widthOf, title, s.textMax).filter((l, i) => i === 0 || l);
  const box = pinLabelBoxPx(lines.map(widthOf));
  const k = s.texScale;
  const c = document.createElement('canvas');
  c.width = Math.ceil(box.w * k);
  c.height = Math.ceil(box.h * k);
  const g = c.getContext('2d');
  g.scale(k, k);
  g.clearRect(0, 0, box.w, box.h);
  // ほぼ不透明の暗い板＋明るい細い縁取り（暗い写真の上でも板の輪郭が分かる）
  const inset = s.border / 2;
  g.beginPath();
  g.roundRect(inset, inset, box.w - s.border, box.h - s.border, s.radius);
  g.fillStyle = 'rgba(8,10,14,0.92)';
  g.fill();
  g.lineWidth = s.border;
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.stroke();
  const cy = box.h / 2;
  const bx = s.padX + s.badge / 2;
  g.fillStyle = '#d29922';
  g.beginPath();
  g.arc(bx, cy, s.badge / 2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#111';
  g.font = 'bold ' + s.badgeFontPx + 'px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(idx + 1), bx, cy + 1);
  g.fillStyle = '#fff';
  g.font = LABEL_FONT;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const tx = s.padX + s.badge + s.badgeGap;
  if (lines.length > 1) {
    g.fillText(lines[0], tx, cy - s.lineH / 2 + 1);
    g.fillText(lines[1], tx, cy + s.lineH / 2 + 1);
  } else {
    g.fillText(lines[0] || '', tx, cy + 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { texture: tex, aspect: box.w / box.h, boxW: box.w, boxH: box.h };
}
function syncAnchorLayout(item) {
  const place = imageToWorld(item.u, item.v);
  let { ax, ay, halfH, photoLeft, photoRight, photoTop, photoBottom, stageH } = place;
  const spec = pinLabelSpec();
  const worldPerPx = (2 * halfH) / (stageH || 1);
  // 点と輪は画面上の px で大きさを決める（半径1の円を拡大する）
  const dotR = spec.haloPx * worldPerPx;
  if (item.halo) item.halo.scale.setScalar(spec.haloPx * worldPerPx);
  if (item.dot) item.dot.scale.setScalar(spec.dotPx * worldPerPx);
  const bandTop = subtitleClearY(halfH);
  // 点そのものも字幕の帯と写真の外に出さない。意味上の位置から、空いている側へ最小限ずらす。
  if (ay - dotR < bandTop) ay = bandTop + dotR;
  const minAx = photoLeft + dotR;
  const maxAx = photoRight - dotR;
  const minAy = Math.max(photoBottom + dotR, bandTop + dotR);
  const maxAy = photoTop - dotR;
  if (minAx <= maxAx) ax = Math.min(maxAx, Math.max(minAx, ax));
  if (minAy <= maxAy) ay = Math.min(maxAy, Math.max(minAy, ay));
  else if (Number.isFinite(maxAy)) ay = maxAy;
  item.anchor.position.set(ax, ay, 0);
  // ラベルの板：fontPx 基準の CSS px（テクスチャと同じ寸法）を、写真の表示矩形に収まる範囲で画面に出す
  const edgePx = 8;
  const boardH = item.labelBoxH || pinLabelBoxPx([0]).h;
  const boardW = item.labelBoxW || boardH * (item.labelAspect || 5);
  const size = pinLabelScreenSize({
    boardW, boardH,
    availW: (photoRight - photoLeft) / worldPerPx - edgePx * 2,
    availH: (photoTop - Math.max(photoBottom, bandTop)) / worldPerPx - edgePx * 2,
    crowdH: labelCrowdPx,
    stageH, halfH,
  });
  const w = size.w;
  const h = size.h;
  item.labelFontPx = size.fontPx;
  item.lineStartY = spec.dotPx * worldPerPx;
  const eps = worldPerPx * 0.5;
  if (!item.labelW || Math.abs(item.labelW - w) > eps || Math.abs((item.labelH || 0) - h) > eps) {
    item.label.geometry.dispose();
    item.label.geometry = new THREE.PlaneGeometry(w, h);
    item.labelW = w;
    item.labelH = h;
  }
  const shifted = { ...place, ax, ay, labelPos: tagLabelPos(item.tag) };
  const { labelX, labelDy } = labelOffset(shifted, w / 2, h / 2);
  item.label.position.set(labelX, labelDy, 0);
  refreshLabelLine(item);
}
// 点からラベルへの線。ラベルが点の上下にあれば点の上端／下端から板の下端／上端へ、
// 点の横（板の縦の範囲に点がある）なら点の左右の端から板の近い側の辺へ引く。
function refreshLabelLine(item) {
  const labelDy = item.label.position.y;
  const labelX = item.label.position.x;
  const h = item.labelH || 0;
  const w = item.labelW || 0;
  const r = item.lineStartY || 0.07;
  let start;
  let end;
  if (Math.abs(labelDy) < h / 2 && Math.abs(labelX) > w / 2) {
    const sx = Math.sign(labelX);
    start = new THREE.Vector3(sx * r, 0, 0);
    end = new THREE.Vector3(labelX - sx * (w / 2), labelDy, 0);
  } else {
    const sy = Math.sign(labelDy || 1);
    start = new THREE.Vector3(0, sy * r, 0);
    end = new THREE.Vector3(labelX, labelDy - sy * (h / 2), 0);
  }
  item.lineTopY = end.y;
  item.labelX = labelX;
  item.line.geometry.setFromPoints([start, end]);
}
function separatePlacedLabels(list) {
  const boot = window.CultureLensUiBoot;
  const items = list.filter((it) => it.label && it.labelW && it.anchor);
  if (!boot || items.length < 2) return;
  const stage = $('stage');
  const stageH = (stage && stage.clientHeight) || 1;
  const fr = stageFrustum();
  const gap = (12 / stageH) * 2 * fr.halfH;
  const sample = imageToWorld(0.5, 0.5);
  const edge = (8 / stageH) * 2 * fr.halfH;
  const bounds = {
    minX: sample.photoLeft + edge,
    maxX: sample.photoRight - edge,
    minY: Math.max(sample.photoBottom, subtitleClearY(fr.halfH)) + edge,
    maxY: sample.photoTop - edge,
  };
  const next = boot.separateLabelCenters(items.map((it) => ({
    cx: it.anchor.position.x + it.label.position.x,
    cy: it.anchor.position.y + it.label.position.y,
    hw: it.labelW / 2,
    hh: it.labelH / 2,
  })), gap, bounds);
  items.forEach((it, i) => {
    it.label.position.x = next[i].cx - it.anchor.position.x;
    it.label.position.y = next[i].cy - it.anchor.position.y;
    refreshLabelLine(it);
  });
}
// すべてのラベルを縦に積んだときの高さ（CSS px、fontPx 基準）。写真の高さを超えるなら板を少し縮める。
let labelCrowdPx = 0;
function updateLabelCrowd(list) {
  const gapPx = 12;
  const hs = list.filter((it) => it.label).map((it) => it.labelBoxH || pinLabelBoxPx([0]).h);
  labelCrowdPx = hs.length > 1 ? hs.reduce((a, b) => a + b, 0) + gapPx * (hs.length - 1) : 0;
}
function relayoutPlacedTags() {
  const list = trackers.length ? trackers : placedTags;
  updateLabelCrowd(list);
  for (const item of list) syncAnchorLayout(item);
  separatePlacedLabels(list);
}
// タグの写真上の位置（0–1）。x と y がどちらも有限の数のときだけ {u,v} を返し、
// それ以外（無い・null・片方だけ・文字列・NaN）は null（ピンを出さない）。
// 以前は x/y を Number() で数にして `|| 0` で埋めていたため、位置の無いタグが左上 (0,0) に集まっていた。
// THREE に依存しない純関数（test/pin-position.test.js がソースから取り出して検査する）。
function tagPinPosition(tag) {
  if (!tag || typeof tag !== 'object') return null;
  const x = tag.x;
  const y = tag.y;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { u: Math.min(1, Math.max(0, x)), v: Math.min(1, Math.max(0, y)) };
}
function placeTags(tags) {
  stopTracking(false);
  gyroGroup.remove(tagGroup);
  tagGroup = new THREE.Group();
  tagGroup.position.z = -5;
  const placed = [];
  (tags || []).forEach((tag, i) => {
    // 位置の無いタグはピンを作らない（説明カードは renderTexts 側で全件出す）。
    // i はタグ配列の元の添字のまま使い、カードの data-tag-index と一致させる
    const pos = tagPinPosition(tag);
    if (!pos) return;
    const anchor = new THREE.Group();
    // 半径1の円。画面上の大きさ（pinLabelSpec の haloPx / dotPx）は syncAnchorLayout が scale で決める
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(1, 32),
      new THREE.MeshBasicMaterial({ color: 0xd29922, transparent: true, opacity: 0.35 })
    );
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(1, 32),
      new THREE.MeshBasicMaterial({ color: 0xd29922, transparent: true, opacity: 0.95 })
    );
    anchor.add(halo, dot);
    const made = makeLabelTexture(tagTitle(tag), i);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: made.texture, transparent: true })
    );
    label.userData.tagIndex = i;
    const floatGroup = new THREE.Group();
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.07, 0), new THREE.Vector3(0, 0.3, 0)]),
      new THREE.LineBasicMaterial({ color: 0xd29922, transparent: true, opacity: 0.8 })
    );
    floatGroup.add(line, label);
    floatGroup.userData.phase = i * 1.3;
    anchor.userData.floatGroup = floatGroup;
    anchor.add(floatGroup);
    tagGroup.add(anchor);
    // u,v は画像内の座標のまま持つ。ステージ上の位置は表示矩形から毎回計算する
    placed.push({
      anchor, label, dot, halo, line, labelX: 0, lineTopY: 0,
      labelAspect: made.aspect, labelBoxW: made.boxW, labelBoxH: made.boxH, labelW: 0, labelH: 0,
      u: pos.u,
      v: pos.v,
      tag, idx: i,
    });
  });
  gyroGroup.add(tagGroup);
  placedTags = placed;
  updateLabelCrowd(placed);
  for (const item of placed) syncAnchorLayout(item);
  separatePlacedLabels(placed);
  // 写真モードではラベルを1回配置するだけ（NCC追跡はライブ専用）
  if (photoMode) stopTracking(true);
  else initTrackers(placed);
}
// ピン（ラベルか点）をタップしたら、全文を載せたタグカードへ移す。
// キャンバスは pointer-events: none のままなので、ページのスクロールは奪わない。
// pointerup ではなく click で受ける。タッチでは pointerup の時点でカードへスクロールすると、
// 同じタップの click がスクロール後に指の下へ来た別の要素（品目リストの行など）に当たるため。
// click はヒットテストが済んでから届くので、ここでスクロールしてもタップ先は変わらない。
const tagRaycaster = new THREE.Raycaster();
const tagPointer = new THREE.Vector2();
function pickTagAt(ev) {
  if (!placedTags.length || (ev.target && ev.target.closest && ev.target.closest('button'))) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  tagPointer.set(
    ((ev.clientX - rect.left) / rect.width) * 2 - 1,
    -((ev.clientY - rect.top) / rect.height) * 2 + 1
  );
  tagRaycaster.setFromCamera(tagPointer, cam3d);
  const hits = tagRaycaster.intersectObjects(placedTags.flatMap((p) => [p.label, p.dot]), false);
  if (!hits.length) return;
  const item = placedTags.find((p) => p.label === hits[0].object || p.dot === hits[0].object);
  if (!item) return;
  document.querySelectorAll('#tag-cards .tag-card').forEach((c) => c.classList.remove('is-picked'));
  const card = document.querySelector('#tag-cards .tag-card[data-tag-index="' + item.idx + '"]');
  if (!card) return;
  card.classList.add('is-picked');
  card.tabIndex = -1;
  const title = tagTitle(item.tag);
  if (title) card.title = title;
  try { card.focus({ preventScroll: false }); } catch (e) { card.scrollIntoView({ block: 'nearest' }); }
}
$('stage').addEventListener('click', pickTagAt);

/* ---------- 視覚トラッキング（テンプレートマッチング） ----------
   撮影フレームから各タグ位置の画像パッチを切り出し、現在の映像の中で
   正規化相関（NCC）が最大の位置を定期的に探してアンカーを追従させる。
   回転だけでなく移動にも追従する。見失いが続くタグはいったん隠すが、
   低頻度の全画面スキャンで再検出を続け、見つけたら再表示する。
   処理負荷が高い状態が続いたら追従を止めて全ラベルを隠す（発熱・重さ対策）。 */
const TRACK_W = 192;          // 追跡用の作業解像度（横px）
const TRACK_INTERVAL = 100;   // 追跡間隔(ms)
const TRACK_ACCEPT = 0.55;    // これ未満の相関は「見失い」
const TRACK_REACQUIRE = 0.65; // 再検出のしきい値（誤って別物に復活しないよう通常より厳しめ）
const TRACK_LOST_LIMIT = 10;  // 見失いが続いたらそのタグを隠す（約1秒分）
const TRACK_SLOW_LIMIT = 70;  // 1tickの平均処理時間(ms)がこれを超え続けたら全停止
const trackCanvas = document.createElement('canvas');
const trackCtx = trackCanvas.getContext('2d', { willReadFrequently: true });
let captureGray = null; // 撮影時点のグレースケールフレーム {data,w,h}
let trackers = [];
let trackTimer = null;
let trackCostEma = 0;
let tickCount = 0;
let reacquireIdx = 0;
let allLostShown = false;

function grabGray() {
  if (!video.videoWidth) return null;
  const w = TRACK_W;
  const h = Math.max(1, Math.round(TRACK_W * video.videoHeight / video.videoWidth));
  if (trackCanvas.width !== w || trackCanvas.height !== h) { trackCanvas.width = w; trackCanvas.height = h; }
  trackCtx.drawImage(video, 0, 0, w, h);
  const px = trackCtx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    gray[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
  }
  return { data: gray, w, h };
}

function makeTemplate(frame, u, v) {
  const cx = Math.round(u * frame.w), cy = Math.round(v * frame.h);
  const half = 15;
  const x0 = Math.max(0, cx - half), y0 = Math.max(0, cy - half);
  const x1 = Math.min(frame.w, cx + half), y1 = Math.min(frame.h, cy + half);
  const tw = x1 - x0, th = y1 - y0;
  if (tw < 12 || th < 12) return null;
  // テンプレートは2pxおきにサンプルして軽量化（統計はすべてこの点集合で一貫させる）
  const pts = [];
  let sum = 0, sum2 = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const val = frame.data[y * frame.w + x];
      pts.push({ dx: x - x0, dy: y - y0, v: val });
      sum += val; sum2 += val * val;
    }
  }
  const n = pts.length;
  const mean = sum / n;
  const varT = sum2 / n - mean * mean;
  if (varT < 4) return null; // ほぼ無地のパッチは追跡できない
  return { pts, n, mean, varT, tw, th, offX: cx - x0, offY: cy - y0 };
}

function nccAt(frame, tpl, x0, y0) {
  let sumI = 0, sumI2 = 0, cross = 0;
  const d = frame.data, w = frame.w;
  for (let k = 0; k < tpl.pts.length; k++) {
    const p = tpl.pts[k];
    const val = d[(y0 + p.dy) * w + (x0 + p.dx)];
    sumI += val; sumI2 += val * val; cross += val * p.v;
  }
  const n = tpl.n;
  const meanI = sumI / n;
  const varI = sumI2 / n - meanI * meanI;
  if (varI < 1) return -1;
  return (cross / n - meanI * tpl.mean) / Math.sqrt(varI * tpl.varT);
}

function searchTemplate(frame, tr, othersPx) {
  const tpl = tr.tpl;
  const cx = Math.round(tr.u * frame.w), cy = Math.round(tr.v * frame.h);
  const radius = tr.lost > 0 ? 42 : 24; // 見失い中は探索範囲を広げて復帰を狙う
  const baseX = cx - tpl.offX, baseY = cy - tpl.offY;
  // 他タグの現在位置に近い候補は割り引く（似た模様への吸着とラベルの入れ替わりを防ぐ）
  const scoreAt = (x, y) => {
    let s = nccAt(frame, tpl, x, y);
    const px = x + tpl.offX, py = y + tpl.offY;
    for (const o of othersPx) {
      if (Math.abs(px - o.x) < 12 && Math.abs(py - o.y) < 12) { s *= 0.8; break; }
    }
    return s;
  };
  let best = null;
  for (let y = baseY - radius; y <= baseY + radius; y += 2) {
    for (let x = baseX - radius; x <= baseX + radius; x += 2) {
      if (x < 0 || y < 0 || x + tpl.tw > frame.w || y + tpl.th > frame.h) continue;
      const s = scoreAt(x, y);
      if (!best || s > best.score) best = { score: s, x, y };
    }
  }
  if (best) { // 最良点の近傍を1px刻みで微調整
    const bx = best.x, by = best.y;
    for (let y = by - 1; y <= by + 1; y++) {
      for (let x = bx - 1; x <= bx + 1; x++) {
        if (x < 0 || y < 0 || x + tpl.tw > frame.w || y + tpl.th > frame.h) continue;
        const s = scoreAt(x, y);
        if (s > best.score) best = { score: s, x, y };
      }
    }
  }
  if (!best) return null;
  return { score: best.score, u: (best.x + tpl.offX) / frame.w, v: (best.y + tpl.offY) / frame.h, x: best.x, y: best.y };
}

// 一致度が高いときだけ、現在の見た目をテンプレートへ少しずつ反映し、
// 角度や明るさで見た目が徐々に変わっても追従が外れにくくする
function updateTemplate(frame, tr, x0, y0) {
  const tpl = tr.tpl, d = frame.data, w = frame.w;
  let sum = 0, sum2 = 0;
  for (const p of tpl.pts) {
    const cur = d[(y0 + p.dy) * w + (x0 + p.dx)];
    p.v = p.v * 0.9 + cur * 0.1;
    sum += p.v; sum2 += p.v * p.v;
  }
  tpl.mean = sum / tpl.n;
  tpl.varT = Math.max(1, sum2 / tpl.n - tpl.mean * tpl.mean);
}

// 再検出用：フレーム全体からテンプレートを探す（粗く走査→近傍を精密化）
function searchFullFrame(frame, tr) {
  const tpl = tr.tpl;
  const othersPx = trackers
    .filter((t) => t !== tr && t.state === 'active')
    .map((t) => ({ x: t.u * frame.w, y: t.v * frame.h }));
  const scoreAt = (x, y) => {
    let s = nccAt(frame, tpl, x, y);
    const px = x + tpl.offX, py = y + tpl.offY;
    for (const o of othersPx) {
      if (Math.abs(px - o.x) < 12 && Math.abs(py - o.y) < 12) { s *= 0.8; break; }
    }
    return s;
  };
  let best = null;
  for (let y = 0; y + tpl.th <= frame.h; y += 3) {
    for (let x = 0; x + tpl.tw <= frame.w; x += 3) {
      const s = scoreAt(x, y);
      if (!best || s > best.score) best = { score: s, x, y };
    }
  }
  if (!best) return null;
  const bx = best.x, by = best.y;
  for (let y = by - 2; y <= by + 2; y++) {
    for (let x = bx - 2; x <= bx + 2; x++) {
      if (x < 0 || y < 0 || x + tpl.tw > frame.w || y + tpl.th > frame.h) continue;
      const s = scoreAt(x, y);
      if (s > best.score) best = { score: s, x, y };
    }
  }
  return { score: best.score, u: (best.x + tpl.offX) / frame.w, v: (best.y + tpl.offY) / frame.h, x: best.x, y: best.y };
}

function applyAnchorPos(tr) {
  // 追跡で更新された u,v（画像内）を、いまの表示矩形へ置き直す
  syncAnchorLayout(tr);
  separatePlacedLabels(trackers.length ? trackers : placedTags);
}

function trackTick() {
  if (!stream || video.readyState < 2) return;
  tickCount++;
  const hasActive = trackers.some((t) => t.state === 'active');
  const lostList = trackers.filter((t) => t.state === 'lost');
  const scanTick = lostList.length > 0 && tickCount % 8 === 0; // 再検出スキャンは約0.8秒に1回だけ（負荷分散）
  if (!hasActive && !scanTick) return;
  const frame = grabGray();
  if (!frame) return;
  const t0 = performance.now();
  for (const tr of trackers) {
    if (tr.state !== 'active') continue;
    const othersPx = trackers
      .filter((t) => t !== tr && t.state === 'active')
      .map((t) => ({ x: t.u * frame.w, y: t.v * frame.h }));
    const hit = searchTemplate(frame, tr, othersPx);
    if (hit && hit.score >= TRACK_ACCEPT) {
      tr.lost = 0;
      // 適応型平滑化：大きく動いたときは強く追従し、小さなブレだけ抑える（遅れ対策）
      const jump = Math.hypot((hit.u - tr.u) * frame.w, (hit.v - tr.v) * frame.h);
      const alpha = Math.min(0.92, 0.45 + jump / 25);
      tr.u += (hit.u - tr.u) * alpha;
      tr.v += (hit.v - tr.v) * alpha;
      applyAnchorPos(tr);
      if (hit.score >= 0.75) updateTemplate(frame, tr, hit.x, hit.y);
    } else {
      tr.lost++;
      if (tr.lost >= TRACK_LOST_LIMIT) { tr.state = 'lost'; tr.anchor.visible = false; }
    }
  }
  // 再検出：隠れたタグを1つずつ全画面から探し、見つけたら再表示する
  if (scanTick) {
    const tr = lostList[reacquireIdx++ % lostList.length];
    if (tr && tr.state === 'lost') {
      const hit = searchFullFrame(frame, tr);
      if (hit && hit.score >= TRACK_REACQUIRE) {
        tr.state = 'active';
        tr.lost = 0;
        tr.u = hit.u;
        tr.v = hit.v;
        tr.anchor.visible = true;
        applyAnchorPos(tr);
        if (hit.score >= 0.75) updateTemplate(frame, tr, hit.x, hit.y);
        if (!trackers.some((t) => t.state === 'lost')) allLostShown = false;
        if ($('status-chip').dataset.statusKey === 'status_lost') setStatus('status_translated');
      }
    }
  }
  const cost = performance.now() - t0;
  trackCostEma = trackCostEma ? trackCostEma * 0.8 + cost * 0.2 : cost;
  if (trackCostEma > TRACK_SLOW_LIMIT) { hideAllTags('status_load_relief'); return; }
  if (trackers.length && trackers.every((t) => t.state === 'lost') && !allLostShown) {
    allLostShown = true;
    setStatus('status_lost');
  }
}

function hideAllTags(key) {
  stopTracking(false);
  tagGroup.children.forEach((a) => { a.visible = false; });
  setStatus(key);
}

function stopTracking(resetCost) {
  if (trackTimer) { clearInterval(trackTimer); trackTimer = null; }
  trackers = [];
  tickCount = 0;
  reacquireIdx = 0;
  allLostShown = false;
  if (resetCost) trackCostEma = 0;
}

function initTrackers(placed) {
  stopTracking(true);
  if (!captureGray || !stream) return;
  for (const p of placed) {
    const tpl = makeTemplate(captureGray, p.u, p.v);
    if (!tpl) continue;
    trackers.push({ ...p, tpl, lost: 0, state: 'active' });
  }
  if (trackers.length) trackTimer = setInterval(trackTick, TRACK_INTERVAL);
}

function animate(t) {
  requestAnimationFrame(animate);
  tagGroup.children.forEach((a) => {
    const f = a.userData.floatGroup;
    if (f) f.position.y = Math.sin(t / 900 + f.userData.phase) * 0.04;
  });
  renderer.render(scene, cam3d);
}
requestAnimationFrame(animate);
resizeGL();

/* 直接呼び出しとプロキシ呼び出しで、撮影時点のフレームと追跡用グレーを揃える。 */
function captureTranslateFrame(useDemo) {
  captureGray = null;
  if (!useDemo) {
    if (photoMode && currentPhoto) return currentPhoto.frame;
    if (stream) {
      const live = captureFrame();
      captureGray = grabGray();
      return live;
    }
  }
  return { mimeType: 'image/jpeg', data: '', bytes: 0 };
}

/* ---------- 拡張翻訳の実行 ---------- */
async function runTranslate() {
  const useDemo = $('chk-demo').checked;
  // B-9 キーレス分離: キー未設定でAI生成が押されたら、モックで誤魔化さず
  // 「AI生成は追加機能」という案内を出す。登録スポットの表示はこの経路を通らない。
  if (!useDemo && !hasApiKey()) { trackAiFailure('key-required'); showAiKeyRequiredGuidance(); return; }
  hideAiFailureGuidance();
  hideCameraUnavailable(); // カメラ以外の入力で翻訳するので、結果をカードで隠さない
  const transcript = $('transcript').value.trim();
  translateBusy = true;
  $('btn-translate').disabled = true;
  $('btn-photo-translate').disabled = true;
  setStatus('status_translating');
  const frame = captureTranslateFrame(useDemo);

  try {
    // デモは入力に近い見本を出す。見本は入力の翻訳ではないので、表示側でその旨をラベルする。
    const picked = useDemo ? pickDemoSample(transcript) : null;
    const result = useDemo ? { ...picked.result, source: 'demo', sample_id: picked.id } : await extendedTranslate(frame, transcript, { lang: resultLang });
    hideAiFailureGuidance();
    renderResult(result);
    // 計測（3-3）: AI生成の成功を ai_generate として送る（出所は ai_source で区別）
    trackAiGenerate(result);
    setStatus('status_translated');
  } catch (e) {
    // F-30: 生のエラー文は来訪者へ見せない。登録表示には触らず、
    // AI部分だけを丁寧な案内に切り替える（handleAiError に集約）。
    handleAiError(e);
  } finally {
    translateBusy = false;
    $('btn-photo-translate').disabled = false;
    updateTranslateEnabled();
  }
}

/* ---------- カメラ画面の翻訳結果 表示/非表示トグル（右上の👁） ---------- */
let resultVisible = true;
let hasResult = false;
function applyResultVisibility() {
  $('subtitle-bar').classList.toggle('hidden', !(resultVisible && hasResult));
  tagGroup.visible = resultVisible;
  if (placedTags.length) relayoutPlacedTags();
}
$('btn-toggle-result').onclick = () => {
  resultVisible = !resultVisible;
  $('btn-toggle-result').classList.toggle('off', !resultVisible);
  applyResultVisibility();
};

/* ---------- 施設コンテキスト（B2B: J-44） ----------
   URL（パス形式 /f/… /s/… /t/…、またはクエリ形式 ?f= ?s= ?t=）が施設文脈を
   持つ場合に読み取り、セッション内は保持する（facility-context.js）。
   URLなしの通常起動では null で、従来の動作は一切変わらない。
   パック取得・言語・計測は、この単一の状態を参照する（後続の改修項目）。 */
// ストレージ（localStorage / sessionStorage）は、getter 自体が SecurityError を
// 投げる環境（アプリ内ブラウザ・Cookie 無効など）がある。起動を止めないよう、
// 取得・読み出しはここの小さな関数を通す。使えなければ null（保存しないだけ）。
function safeStorage(kind) {
  try { return window[kind] || null; } catch (e) { return null; }
}
function safeStorageGet(kind, key) {
  try { const s = safeStorage(kind); return s ? s.getItem(key) : null; } catch (e) { return null; }
}
const facilityContext = window.CultureLensFacility ? window.CultureLensFacility.init() : null;
window.CultureLensContext = facilityContext;
// ?lang= はこのセッション限りの表示言語として優先する。ただし既存の
// localStorage 言語設定（etw_result_lang）は恒久的に上書きしない。
// 2-11で対応言語は en/zh/ko/ja の4つになり、受理と正規化は
// facility-context.js（cleanLang）と i18n.js（normalizeLang）が担う。
const sessionLang = facilityContext && window.CultureLensI18n
  ? window.CultureLensI18n.normalizeLang(facilityContext.lang) : null;

/* ---------- 表示言語の状態（2-11） ----------
   宣言を後段の表示言語セクションより前に置くのは、キーレス案内などの
   初期表示（このファイルの前段で実行される）から参照するため。
   優先順位: ?lang= → 保存済み（セッション、なければ localStorage）→ 端末の言語。
   端末は navigator.languages、無ければ navigator.language。主言語が
   ja / zh / ko / en の最初の一つ。どれも無ければ en。自動判定は保存しない。
   ?lang= も、これまでどおり localStorage には書き戻さない。
   最初の描画は index.html のインライン（ui-boot.js と同じ解決）が先に行う。 */
let resultLang = (window.CultureLensUiBoot && window.CultureLensUiBoot.currentUiLang)
  ? window.CultureLensUiBoot.currentUiLang()
  : ((window.CultureLensI18n
    ? window.CultureLensI18n.normalizeLang(sessionLang || safeStorageGet('localStorage', 'etw_result_lang'))
    : null) || 'en');
const I18n = window.CultureLensI18n || null;
// html の lang を表示言語に合わせる（漢字の字形を言語ごとに正しく出すため。DESIGN.md 3）。
// 初期表示もここで合わせる。zh は簡体字（zh-Hans）
const DOC_LANG = { en: 'en', ja: 'ja', zh: 'zh-Hans', ko: 'ko' };
function applyDocLang() { document.documentElement.lang = DOC_LANG[resultLang] || 'en'; }
applyDocLang();
// B2B表示面の文面を現在の表示言語で引く（文面の正本は i18n.js）
const tr = (key) => (I18n ? I18n.t(resultLang, key) : key);

/* ---------- キーレス分離（B2B: B-9） ----------
   登録スポットの表示は APIキーに依存しない。AI生成（拡張翻訳）は
   「追加機能」として切り離し、キー未設定ではモックを本物らしく
   見せず、案内を出す。判定は keyless-mode.js に集約する。
   登録コンテンツの供給側（パック取得 2-4／ハイブリッド判定 2-5）は
   renderRegisteredResult() を呼ぶだけでよく、キーの有無を一切
   気にしなくてよい。 */
let hasRegisteredContent = false;
// 施設・スポット・ツアーのリンクだけを「施設を開いた」とみなす。
// ?lang= や theme、demo など施設以外のパラメータだけでは source が link になり、開いていない。
function facilityIsOpen(ctx) {
  return !!(ctx && (ctx.source === 'facility' || ctx.source === 'spot' || ctx.source === 'tour'));
}
function currentAccess() {
  const demo = $('chk-demo') ? $('chk-demo').checked : false;
  const input = {
    hasApiKey: hasApiKey(),
    demo: demo,
    hasRegisteredContent: hasRegisteredContent,
    // source が link のとき（?lang= だけ、または lang と施設以外のパラメータ）は
    // 施設を開いていない。登録スポット向けの案内にはしない。
    hasFacilityContext: facilityIsOpen(facilityContext),
  };
  return window.CultureLensKeyless ? window.CultureLensKeyless.resolveAccess(input)
    : { mode: 'keyless-empty', canShowRegistered: hasRegisteredContent, canUseAi: input.hasApiKey, aiIsAddon: true, needsKeyForAi: !input.hasApiKey, showKeylessNotice: !input.hasApiKey };
}
function updateKeylessNotice() {
  const box = $('keyless-notice');
  if (!box) return;
  const a = currentAccess();
  const text = $('keyless-notice-text');
  const btn = $('btn-try-demo');
  if (!a.showKeylessNotice) { box.classList.add('hidden'); return; }
  if (text) {
    text.textContent = tr(facilityIsOpen(facilityContext) ? 'keyless_notice_facility' : 'keyless_notice_plain');
    text.lang = DOC_LANG[resultLang] || 'en';
  }
  if (btn) {
    btn.textContent = tr('try_demo');
    btn.lang = DOC_LANG[resultLang] || 'en';
  }
  box.classList.remove('hidden');
}
function tryDemoFromNotice() {
  const box = $('chk-demo');
  if (box) box.checked = true;
  updateKeylessNotice();
  renderControlsTexts();
  updateTranslateEnabled();
  runTranslate();
}
$('btn-try-demo').addEventListener('click', tryDemoFromNotice);
function showAiKeyRequiredGuidance() {
  updateKeylessNotice();
  setStatus(hasRegisteredContent ? 'key_required_status_registered' : 'key_required_status');
}
/* ---------- 障害時の振る舞い（B2B: F-30） ----------
   AI生成が失敗しても、登録コンテンツ（字幕・タグ・カード・実務情報・
   スポット案内）には一切触らない。失敗の影響は専用パネル #ai-failure と
   ステータス表示だけに閉じ込め、生のエラー文は来訪者へ見せない。
   失敗の分類と案内文は ai-failure.js に集約する。再試行は AI生成
   （runTranslate）だけをやり直し、パックの再取得やスポットの再表示は
   しないため、登録表示はそのまま残る。 */
let lastAiFailureKind = null;
function hideAiFailureGuidance() {
  lastAiFailureKind = null;
  const box = $('ai-failure');
  if (box) box.classList.add('hidden');
}
function showAiFailureGuidance(kind) {
  const F = window.CultureLensAiFailure;
  const g = F ? F.guidanceFor(kind, resultLang)
    : { title: 'AI生成を完了できませんでした', text: 'AI生成の途中で問題が発生しました。もう一度お試しください。登録スポットの表示には影響ありません。', showRetry: true };
  lastAiFailureKind = kind;
  $('ai-failure-title').textContent = g.title;
  $('ai-failure-text').textContent = g.text;
  $('btn-ai-retry').classList.toggle('hidden', !g.showRetry);
  $('ai-failure').classList.remove('hidden');
  setStatusText(g.title);
}
function handleAiError(err) {
  const F = window.CultureLensAiFailure;
  const kind = F ? F.classifyAiError(err) : 'unknown';
  // 計測（3-3）: 失敗の発生を ai_failure として種別つきで送る。
  // key-required は障害として数えない前提で、種別を分けて送る（設計 §2 #4・§8）。
  // 言語切替での案内の出し直し（showAiFailureGuidance の再描画）では数えないため、
  // 発火点は失敗の集約点であるここに置く
  trackAiFailure(kind);
  // キー未設定は既存のキーレス案内（B-9）に寄せる。再試行しても進まない
  // 種別なので、汎用の失敗パネルではなく設定への案内を出す。
  if (kind === 'key-required') { hideAiFailureGuidance(); showAiKeyRequiredGuidance(); return; }
  showAiFailureGuidance(kind);
}
$('btn-ai-retry').addEventListener('click', () => { hideAiFailureGuidance(); runTranslate(); });

// 登録型コンテンツの表示入口（キー確認を一切しない）
function renderRegisteredResult(r) {
  hasRegisteredContent = true;
  renderResult({ ...r, source: (r && r.source) || 'registered' });
  updateKeylessNotice();
}
window.CultureLensRegistered = { show: renderRegisteredResult };
updateKeylessNotice();

/* ---------- パック連携（2-3〜2-9／2-12／2-14） ----------
   施設コンテキストがある場合、マニフェスト→施設パックの順に読み、
   スポットはハイブリッド判定（pack-loader.js）で表示を決める。
   登録表示はキーに依存しない。取得失敗時はキャッシュで継続する。 */
let currentPack = null;
let currentSpot = null;
/* ---------- プレビュー（4-3、確認フロー C-14） ----------
   事業者の公開前確認だけの例外表示。URLの ?preview=1&ptoken= と、
   マニフェストの施設エントリが保持する preview_token が一致した
   ときだけ previewAuthorized が立ち、draft スポットも登録表示と
   同じ経路で見えるようになる（判定は pack-loader の
   decidePreviewDisplay）。トークンは秘匿ではなく、通常来訪者と
   事業者確認を分ける目印である。一致しない場合は従来どおり
   draft は存在しない扱いになる。 */
let previewAuthorized = false;
function applyPreviewAuth(entry) {
  const P = window.CultureLensPacks;
  previewAuthorized = !!(P && P.isPreviewRequest && P.isPreviewRequest(facilityContext, entry));
  return previewAuthorized;
}
function updatePreviewBadge(show) {
  const b = $('preview-badge');
  if (!b) return;
  b.textContent = show ? tr('badge_preview') : '';
  b.classList.toggle('hidden', !show);
}

/* ---------- 計測送信（3-3、D-18） ----------
   表示が確定した経路から metrics.js の整形＋送信を呼ぶ。送信先は
   metrics.js の定数で固定。施設が特定できない通常起動では送らない
   （設計 §1）。プレビュー確認中（事業者の作業）とデモ比較モード中
   （5-4）は、通常の来訪者表示として数えないため sender 側で抑制する。
   送信の失敗は metrics.js 側で握りつぶされ、表示には影響しない。 */
const Metrics = window.CultureLensMetrics || null;
const metricsSender = Metrics ? Metrics.createSender({ isSuppressed: metricsSuppressed }) : null;
let lastSpotRoute = 'direct';
function metricsSuppressed() {
  if (previewAuthorized) return true;
  const DCm = window.CultureLensDemoCompare;
  const mode = window.CultureLensViewMode ? window.CultureLensViewMode.current() : 'normal';
  return !!(DCm && DCm.isComparisonMode(mode));
}
// 計測の共通部。施設IDは「表示に使ったパック → 施設コンテキスト」の順で引く。
// どちらからも特定できなければ null（＝その表示は計測対象にしない）。
function metricsBase(spot) {
  const facilityId = (currentPack && currentPack.facility_id)
    || (facilityContext && facilityContext.facilityId) || null;
  if (!facilityId) return null;
  return {
    facilityId: facilityId,
    spotCode: spot ? (spot.qr_code || (spot.identifiers && spot.identifiers.qr) || null)
      : (facilityContext && facilityContext.spotCode) || null,
    spotId: spot ? (spot.spot_id || null) : null,
    lang: resultLang,
    entry: facilityContext ? facilityContext.source : 'spot',
    ctx: facilityContext ? facilityContext.ctx : null,
    packVersion: currentPack && typeof currentPack.pack_version === 'number' ? currentPack.pack_version : null,
  };
}
function trackFacilityView() {
  if (!Metrics || !metricsSender) return;
  const base = metricsBase(null);
  if (base) metricsSender.sendEvent(Metrics.buildFacilityView(base));
}
function trackSpotView(spot, decision, route) {
  if (!Metrics || !metricsSender) return;
  const base = metricsBase(spot);
  if (base) metricsSender.sendEvent(Metrics.buildSpotView({ ...base, decision: decision, route: route }));
}
function trackAiGenerate(result) {
  if (!Metrics || !metricsSender) return;
  const base = metricsBase(currentSpot);
  if (base) metricsSender.sendEvent(Metrics.buildAiGenerate({ ...base, resultSource: result && result.source }));
}
function trackAiFailure(kind) {
  if (!Metrics || !metricsSender) return;
  const base = metricsBase(currentSpot);
  if (base) metricsSender.sendEvent(Metrics.buildAiFailure({ ...base, failureKind: kind }));
}
// アレルゲン名称の4言語表記は i18n.js の ALLERGENS に集約（2-11）
function hideSpotGuidance() { $('spot-guidance').classList.add('hidden'); }
function showSpotGuidance(title, text) {
  $('guidance-title').textContent = title;
  $('guidance-text').textContent = text;
  $('spot-guidance').classList.remove('hidden');
}
// 実務情報の描き方（R26、P3・P5・V6）: 品名価格カードと同じ部品（青の価格・注記・アレルゲンのチップ・嗜好対応のチップ）と、
// 施設パネルと同じ確認日の行で組む。実務情報ボックスとデモ比較の両方がこの1つを使う。
// p は { amount, taxIncluded, notes[], allergens[], dietary, confirmed }（表示言語に解決済みの文字列）
function practicalPartsHtml(p) {
  if (!p) return '';
  const out = [];
  if (typeof p.amount === 'number') {
    out.push('<div class="dish-price practical-price">¥' + escapeHtml(p.amount.toLocaleString('ja-JP')) +
      (p.taxIncluded ? '<small> ' + escapeHtml(tr('tax_included')) + '</small>' : '') + '</div>');
  }
  const notes = (p.notes || []).filter(Boolean);
  if (notes.length) out.push('<div class="dish-note">' + notes.map((t) => '<span>' + escapeHtml(t) + '</span>').join('') + '</div>');
  const chips = [];
  if (Array.isArray(p.allergens) && p.allergens.length) {
    chips.push('<span>' + escapeHtml(tr('allergens_label')) + '</span>');
    p.allergens.forEach((code) => chips.push('<span class="chip-allergen">' + escapeHtml(I18n ? I18n.allergenLabel(code, resultLang) : code) + '</span>'));
  }
  const d = p.dietary || null;
  if (d) {
    if (d.vegetarian) chips.push('<span class="chip-dietary">' + escapeHtml(tr('dietary_vegetarian')) + '</span>');
    if (d.vegan) chips.push('<span class="chip-dietary">' + escapeHtml(tr('dietary_vegan')) + '</span>');
    if (d.halal && d.halal !== 'not_available') chips.push('<span class="chip-dietary">' + escapeHtml(tr('dietary_halal') + ': ' + d.halal) + '</span>');
  }
  if (chips.length) out.push('<div class="dish-tags">' + chips.join('') + '</div>');
  if (p.confirmed) out.push('<dl class="facility-fields"><div><dt>' + escapeHtml(tr('facility_confirmed_label')) + '</dt><dd>' + escapeHtml(p.confirmed) + '</dd></div></dl>');
  return out.length ? '<div class="practical-parts">' + out.join('') + '</div>' : '';
}
function renderPractical(spot) {
  const box = $('practical-box');
  const body = $('practical-body');
  const pr = (spot && spot.practical) || null;
  if (!pr) { box.classList.add('hidden'); return; }
  $('practical-title').textContent = tr('practical_title');
  const pick = (block) => { const x = I18n ? I18n.pickContent(block, resultLang, null) : null; return x ? x.block : null; };
  const html = practicalPartsHtml({
    amount: pr.price && typeof pr.price.amount === 'number' ? pr.price.amount : null,
    taxIncluded: !!(pr.price && pr.price.tax_included),
    notes: [pr.price ? pick(pr.price.note) : null, pick(pr.portion_note)],
    allergens: pr.allergens,
    dietary: pr.dietary,
    confirmed: spotConfirmedDate(spot),
  });
  if (!html) { box.classList.add('hidden'); return; }
  body.innerHTML = html;
  box.classList.remove('hidden');
}
// スポット表示画面のレイアウト切替（UI刷新 2026-12、DESIGN.md 5.1）。
// 写真カード化・字幕の移設などの見た目は CSS（body.spot-view）側で行う
function setSpotView(on) {
  document.body.classList.toggle('spot-view', !!on);
  placeTagsPanel(!!on);
}
// 文化タグパネルの位置（R23、DESIGN.md 5.1、2026-12-02 JOE 決定）: スポット表示中は来訪者が読む本体として
// キーレス案内・操作パネルより上（スポットリストの直後）へ。通常画面では元の位置（AI 障害案内の直後）に戻す
function placeTagsPanel(spotView) {
  const panel = $('tags-panel');
  const anchor = spotView ? $('keyless-notice') : $('ai-failure').nextSibling;
  if (anchor && panel.nextSibling !== anchor && panel !== anchor) anchor.parentNode.insertBefore(panel, anchor);
}
// 品名末尾の半角括弧（英語名の説明書き。例 "Tendon (tempura rice bowl)"）を品名から外し、
// 注記行に回す（DESIGN.md 5.1）。全角括弧（中国語などの品名）はそのまま品名として扱う
function splitTitleGloss(title) {
  const m = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(title || '');
  return m ? { name: m[1], gloss: m[2] } : { name: title || '', gloss: null };
}
// 品名・価格カード（DESIGN.md 5.1）。登録スポットの構造化データだけから作る。
// 価格・アレルゲン・嗜好対応は renderPractical と同じデータを、置き場所だけ変えて出す
function renderDishCard(spot, defLang) {
  const card = $('dish-card');
  const c = (spot && spot.content) || {};
  const disp = I18n ? I18n.pickContent(c, resultLang, defLang) : null;
  if (!disp || !disp.block) { card.classList.add('hidden'); return; }
  // 原名は日本語の品名。表示言語の品名と同じになるとき（日本語表示）は出さない
  const orig = c.ja && c.ja.title;
  $('dish-orig').textContent = (orig && disp.lang !== 'ja') ? orig : '';
  const tg = splitTitleGloss(disp.block.title || spot.spot_id);
  $('dish-name').textContent = tg.name;
  const pr = (spot && spot.practical) || {};
  const price = $('dish-price');
  price.innerHTML = '';
  // D23（DESIGN.md 0.4）: 価格は数字だけ。税込は注記の行に回す（括弧は外す）
  if (pr.price && typeof pr.price.amount === 'number') {
    price.textContent = '¥' + pr.price.amount.toLocaleString('ja-JP');
  }
  const notes = [];
  if (tg.gloss) notes.push(tg.gloss);
  if (pr.price && typeof pr.price.amount === 'number' && pr.price.tax_included) {
    notes.push(tr('tax_included').replace(/^[(（]\s*/, '').replace(/\s*[)）]$/, ''));
  }
  const notePick = I18n && pr.price ? I18n.pickContent(pr.price.note, resultLang, null) : null;
  if (notePick) notes.push(notePick.block);
  const portionPick = I18n ? I18n.pickContent(pr.portion_note, resultLang, null) : null;
  if (portionPick) notes.push(portionPick.block);
  $('dish-note').innerHTML = notes.map((t) => '<span>' + escapeHtml(t) + '</span>').join('');
  // アレルゲン・嗜好対応のチップは D23 のアレルゲンタイルへ（ラベルはタイルの見出し）
  const tags = [];
  const hasAllergens = Array.isArray(pr.allergens) && pr.allergens.length > 0;
  if (hasAllergens) {
    pr.allergens.forEach((code) => tags.push('<span class="chip-allergen">' + escapeHtml(I18n ? I18n.allergenLabel(code, resultLang) : code) + '</span>'));
  }
  if (pr.dietary) {
    if (pr.dietary.vegetarian) tags.push('<span class="chip-dietary">' + escapeHtml(tr('dietary_vegetarian')) + '</span>');
    if (pr.dietary.vegan) tags.push('<span class="chip-dietary">' + escapeHtml(tr('dietary_vegan')) + '</span>');
    if (pr.dietary.halal && pr.dietary.halal !== 'not_available') tags.push('<span class="chip-dietary">' + escapeHtml(tr('dietary_halal') + ': ' + pr.dietary.halal) + '</span>');
  }
  $('dish-tags').innerHTML = tags.join('');
  $('allergen-label').textContent = tr(hasAllergens ? 'allergens_label' : 'dietary_label');
  $('allergen-card').classList.toggle('hidden', !tags.length);
  card.classList.remove('hidden');
}
// 確認済み（監修済み）は、confirmed_pack_version がいまのパックの pack_version と同じときだけ（pack-loader の isSupervised）
function packVersionOf(pack) {
  return pack && typeof pack.pack_version === 'number' ? pack.pack_version : null;
}
function spotSupervised(spot) {
  const P = window.CultureLensPacks;
  return !!(spot && P && P.isSupervised && P.isSupervised(spot, packVersionOf(currentPack)));
}
// 確認日: 実務情報（価格など）の確認日を優先。監修の確認日は、確認済みが有効なときだけ使う
function spotConfirmedDate(spot) {
  if (!spot) return null;
  if (spot.practical && spot.practical.last_confirmed_at) return spot.practical.last_confirmed_at;
  return spotSupervised(spot) && spot.supervision.last_confirmed_at ? spot.supervision.last_confirmed_at : null;
}
function displaySpot(spot, pack, route) {
  const prevSpotId = currentSpot && currentSpot.spot_id;
  currentSpot = spot;
  markCurrentSpotRow();
  if (pack || currentPack) renderFacilityInfo(pack || currentPack);
  if (route) lastSpotRoute = route;
  hideAiFailureGuidance(); // スポットが替わったら、前のAI失敗案内は引き継がない
  const P = window.CultureLensPacks;
  const defLang = (I18n && pack && pack.facility && I18n.normalizeLang(pack.facility.default_lang)) || 'en';
  const packVersion = packVersionOf(pack || currentPack);
  const d = (previewAuthorized && P.decidePreviewDisplay)
    ? P.decidePreviewDisplay({ spot: spot, lang: resultLang, defaultLang: defLang, packVersion: packVersion })
    : P.decideDisplay({ spot: spot, lang: resultLang, defaultLang: defLang, packVersion: packVersion });
  hideSpotGuidance();
  $('practical-box').classList.add('hidden');
  updatePreviewBadge(d.kind === 'preview');
  if (d.kind === 'preview') {
    renderRegisteredResult(P.contentToResult(d.content, spot, packVersion));
    renderPractical(spot);
    renderDishCard(spot, defLang);
    setStatus('status_preview');
  } else if (d.kind === 'registered' || d.kind === 'registered-fallback-lang') {
    renderRegisteredResult(P.contentToResult(d.content, spot, packVersion));
    renderPractical(spot);
    renderDishCard(spot, defLang);
    setStatus(d.kind === 'registered-fallback-lang' ? 'status_fallback_lang' : 'status_registered');
  } else if (d.kind === 'guidance') {
    setSpotView(false);
    if (d.status === 'retired') showSpotGuidance(tr('guidance_retired_title'), tr('guidance_retired_text'));
    else showSpotGuidance(tr('guidance_suspended_title'), tr('guidance_suspended_text'));
    setStatus('status_guidance');
  } else if (d.kind === 'not-found') {
    setSpotView(false);
    showSpotGuidance(tr('guidance_not_found_title'), tr('guidance_not_published_text'));
    setStatus('status_not_published');
  } else {
    setSpotView(false);
    setStatus('status_not_registered_ai_hint');
  }
  // 計測（3-3）: 表示が確定したので spot_view を送る。プレビュー表示は
  // buildSpotView が対象外（null）にし、比較モード中は sender が抑制する。
  // 言語切替での再表示も、その都度「見られた」事実として数える（設計 §2）
  trackSpotView(spot, d, lastSpotRoute);
  updateReportButton();
  renderPhotoCard();
  // 動き（DESIGN.md 4.1）: 別の品目に切り替えたときだけ。初回表示・言語切替では動かさない
  if (prevSpotId && spot && prevSpotId !== spot.spot_id) playSpotSwitchMotion();
}
// 動き（DESIGN.md 4.1、CSS :root の --ease-out / --dur-* を使う）。
// 動きを減らす設定では移動と拡大縮小をやめ、透明度だけ残す
const prefersReducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function motionToken(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
function motionMs(name, fallback) { return parseFloat(motionToken(name, fallback)) || parseFloat(fallback); }
// 主役＝スポット切替: 品名価格カードの中身が一緒に透明＋8px 下から入る（枠は動かさない）。
// 途中で再び切り替えたら、動いている途中のものを止めて始め直す
function playSpotSwitchMotion() {
  const reduce = prefersReducedMotion();
  const timing = { duration: motionMs('--dur-swap', '220ms'), easing: motionToken('--ease-out', 'ease-out'), fill: 'backwards' };
  const enter = reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }];
  const parts = Array.from($('dish-card').children);
  if ($('photo-card').dataset.state === 'photo') parts.push($('spot-photo'));
  parts.forEach((el) => {
    if (!el.animate) return;
    el.getAnimations().forEach((a) => a.cancel());
    el.animate(el.id === 'spot-photo' ? [{ opacity: 0 }, { opacity: 1 }] : enter, timing);
  });
  // 品名価格カードが画面外のときだけ、見える位置までスクロールする
  const r = $('dish-card').getBoundingClientRect();
  // スティッキーヘッダー（トップバー）の下に 12px 空けて止める
  const bar = document.querySelector('.topbar');
  const barH = bar ? bar.getBoundingClientRect().height : 0;
  if (r.top < barH || r.bottom > window.innerHeight) {
    const top = $('photo-card').getBoundingClientRect().top + window.scrollY - barH - 12;
    window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
  }
}
// 言語メニュー（ドロップダウン）: 言語ボタンの側（右上）を起点に開く。閉じるのは即時
function playMenuOpenMotion(menu) {
  if (!menu.animate) return;
  const reduce = prefersReducedMotion();
  menu.getAnimations().forEach((a) => a.cancel());
  menu.animate(reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(0.95)' }, { opacity: 1, transform: 'none' }],
    { duration: motionMs('--dur-menu', '200ms'), easing: motionToken('--ease-out', 'ease-out') });
}
// 写真カード（UI刷新 2026-12 D5、DESIGN.md 5.1）: 写真部の中身とキャプション行を状態で切り替える。
// 状態は 空（none）／読込（starting）／エラー（denied・failed）／成功（camera・photo）
const PHOTO_CAPTION_KEYS = {
  none: 'photo_caption_none', starting: 'photo_caption_starting', denied: 'photo_caption_denied',
  failed: 'photo_caption_failed', camera: 'photo_caption_camera', photo: 'photo_caption_shop',
};
// 状態チップの「注意」（D23、DESIGN.md 0.4、2026-12-02 JOE 決定）: 登録写真の表示中は、その言語の登録が準備中・
// プレビューの注意のときだけチップを写真の左下に出す。チップの文はあちこちで書き換わるため、文で判定して印を付ける
function markStatusNotice() {
  const chip = $('status-chip');
  const notices = [tr('status_fallback_lang'), tr('status_preview')];
  chip.toggleAttribute('data-notice', notices.includes(chip.textContent));
}
new MutationObserver(markStatusNotice).observe($('status-chip'), { childList: true, characterData: true, subtree: true });
function renderPhotoCard() {
  const card = $('photo-card');
  if (!card) return;
  const img = currentSpot && currentSpot.media && typeof currentSpot.media.image === 'string' ? currentSpot.media.image : null;
  let state;
  if (cameraLooksOn()) state = 'camera'; // 熊デモの写真カメラも、カメラ ON と同じ扱い（写真部の「カメラON」誘導を重ねない）
  else if (cameraState === 'starting' || cameraState === 'denied' || cameraState === 'failed') state = cameraState;
  else if (img) state = 'photo';
  else state = 'none';
  card.dataset.state = state;
  const ph = $('spot-photo');
  if (img && ph.getAttribute('src') !== img) ph.src = img;
  if (!img) ph.removeAttribute('src');
  $('photo-caption-text').textContent = tr(PHOTO_CAPTION_KEYS[state]);
  const verified = spotSupervised(currentSpot);
  $('photo-badge').innerHTML = verified ? pict('p-verified') + escapeHtml(tr('photo_badge_verified')) : '';
  $('photo-badge').classList.toggle('hidden', !verified);
  // D23（DESIGN.md 0.4）: 登録写真の表示中は、確認済みバッジを写真の左上の pill に（✓ は濃い金）
  const pv = $('photo-verified');
  const showPv = verified && state === 'photo';
  pv.innerHTML = showPv ? pict('p-verified') + escapeHtml(tr('photo_badge_verified')) : '';
  pv.classList.toggle('hidden', !showPv);
  setPictLabel($('btn-photo-cta'), 'p-camera-on', tr('photo_cta_camera'));
  $('btn-photo-cta').classList.remove('hidden');
  $('btn-toggle-result').setAttribute('aria-label', tr('photo_toggle_label'));
}
$('btn-photo-cta').addEventListener('click', () => { if (!cameraLooksOn()) startCamera(); });
// 施設パネル（UI刷新 2026-12 D4、DESIGN.md 5.1）: 店名（原名＝日本語名）を大きく、
// 表示言語の店名と括弧内の説明を小さく、その下にエリア・対応言語・確認日の行。
// 言語切替（setResultLang → showFacilityPanel）とスポット切替（displaySpot）の両方から呼ぶ
function stripTrailingParen(text) {
  const m = /^(.+?)\s*[(（]([^()（）]+)[)）]\s*$/.exec(text || '');
  return m ? { name: m[1], gloss: m[2] } : { name: text || '', gloss: null };
}
function renderFacilityInfo(pack) {
  if (!pack) return;
  const fac = pack.facility || {};
  const name = fac.name || {};
  const namePick = I18n ? I18n.pickContent(name, resultLang, fac.default_lang || null) : null;
  const dispName = stripTrailingParen((namePick && namePick.block) || pick(name.en, name.ja) || pack.facility_id);
  const nameEl = $('facility-name');
  if (name.ja) {
    nameEl.lang = 'ja';
    nameEl.textContent = stripTrailingParen(name.ja).name;
  } else {
    nameEl.removeAttribute('lang');
    nameEl.textContent = dispName.name;
  }
  const sub = [];
  if (name.ja && namePick && namePick.lang !== 'ja') sub.push(dispName.name);
  if (dispName.gloss) sub.push(dispName.gloss);
  $('facility-sub').innerHTML = sub.map((t) => '<span>' + escapeHtml(t) + '</span>').join('');
  // D23（DESIGN.md 0.4、スポット表示中だけ CSS で出す）: ラベル → 表示言語の店名 → 日本語名と括弧の説明
  $('facility-label').textContent = tr('sv_facility_label');
  $('facility-sv-title').textContent = dispName.name;
  const svSub = [];
  if (name.ja && namePick && namePick.lang !== 'ja') svSub.push('<span lang="ja">' + escapeHtml(stripTrailingParen(name.ja).name) + '</span>');
  if (dispName.gloss) svSub.push('<span>' + escapeHtml(dispName.gloss) + '</span>');
  $('facility-sv-sub').innerHTML = svSub.join('');
  const rows = [];
  const areaKey = fac.area ? 'area_' + fac.area : null;
  if (areaKey && I18n && I18n.STRINGS[areaKey]) rows.push([tr('facility_area_label'), escapeHtml(tr(areaKey))]);
  const langs = Array.isArray(fac.supported_langs) ? fac.supported_langs : [];
  if (langs.length && I18n) {
    rows.push([tr('facility_langs_label'), langs.map((l) => '<span lang="' + (DOC_LANG[l] || l) + '">'
      + escapeHtml(I18n.LANG_LABELS[l] || l) + '</span>').join('')]);
  }
  const confirmed = facilityConfirmedDate(pack);
  if (confirmed) rows.push([tr('facility_confirmed_label'), escapeHtml(confirmed)]);
  $('facility-fields').innerHTML = rows.map((r) => '<div><dt>' + escapeHtml(r[0]) + '</dt><dd>' + r[1] + '</dd></div>').join('');
}
// 情報の確認日: 表示中スポットの確認日。未選択時は公開スポットのうち最新の日付
function facilityConfirmedDate(pack) {
  const dateOf = spotConfirmedDate;
  if (currentSpot && dateOf(currentSpot)) return dateOf(currentSpot);
  const dates = (pack.spots || []).filter((sp) => sp.status === 'published').map(dateOf).filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : null;
}
// スポットリストの1行（UI刷新 2026-12、DESIGN.md 5.1）: サムネイル・品名（表示言語）・原名・価格。
// 中身は登録スポットの構造化データだけから作る
function buildSpotRow(sp, pack, defLang) {
  const c = sp.content || {};
  const blockPick = I18n ? I18n.pickContent(c, resultLang, defLang) : null;
  const title = (blockPick && blockPick.block && blockPick.block.title) || sp.spot_id;
  const orig = c.ja && c.ja.title;
  const btn = document.createElement('button');
  btn.className = 'spot-row';
  btn.dataset.spotId = sp.spot_id;
  const thumb = document.createElement('span');
  thumb.className = 'spot-thumb';
  const img = sp.media && typeof sp.media.image === 'string' ? sp.media.image : null;
  if (img) {
    const im = document.createElement('img');
    im.src = img; im.alt = ''; im.loading = 'lazy';
    thumb.appendChild(im);
  } else {
    thumb.textContent = orig ? Array.from(orig)[0] : '';
  }
  thumb.setAttribute('aria-hidden', 'true');
  thumb.lang = 'ja';
  const text = document.createElement('span');
  text.className = 'spot-text';
  const name = document.createElement('span');
  name.className = 'spot-name';
  const tg = splitTitleGloss(title);
  name.textContent = tg.name + (sp.status === 'draft' ? ' ' + tr('preview_panel_draft') : '');
  const sub = document.createElement('span');
  sub.className = 'spot-sub';
  // 原名は日本語なので lang="ja"（表示言語が zh でも日本語の字形で出す）
  const subParts = [];
  if (orig && blockPick && blockPick.lang !== 'ja') subParts.push('<span lang="ja">' + escapeHtml(orig) + '</span>');
  if (tg.gloss) subParts.push('<span>' + escapeHtml(tg.gloss) + '</span>');
  sub.innerHTML = subParts.join('');
  const cur = document.createElement('span');
  cur.className = 'spot-current';
  cur.textContent = tr('spot_list_current');
  text.append(name, sub, cur);
  btn.append(thumb, text);
  const pr = sp.practical && sp.practical.price;
  if (pr && typeof pr.amount === 'number') {
    const price = document.createElement('span');
    price.className = 'spot-price';
    price.textContent = '¥' + pr.amount.toLocaleString('ja-JP');
    btn.appendChild(price);
  }
  btn.addEventListener('click', () => displaySpot(sp, pack, 'facility-list'));
  return btn;
}
// 表示中の品目をリスト上で明示する（金枠＋「表示中」は CSS が aria-current で出す）
function markCurrentSpotRow() {
  const id = currentSpot && currentSpot.spot_id;
  document.querySelectorAll('#facility-spots .spot-row').forEach((b) => {
    if (id && b.dataset.spotId === id) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  });
}
function showFacilityPanel(pack, opts) {
  if (!pack) return;
  const name = (pack.facility && pack.facility.name) || {};
  setFacilityLoadState('ready');
  renderFacilityInfo(pack);
  $('spot-list-title').textContent = tr('spot_list_title');
  $('spot-list-label').textContent = tr('sv_menu_label');
  const box = $('facility-spots');
  box.innerHTML = '';
  const defLang = (pack.facility && pack.facility.default_lang) || null;
  const visibleSpots = (pack.spots || []).filter((sp) => sp.status === 'published' || (previewAuthorized && sp.status === 'draft'));
  visibleSpots.forEach((sp) => {
    box.appendChild(buildSpotRow(sp, pack, defLang));
  });
  // 空状態（D6）: 公開スポットが無いときは、AI 翻訳へ進む道を示す
  $('spot-list-empty').textContent = tr('spot_list_empty');
  $('spot-list-empty').classList.toggle('hidden', visibleSpots.length > 0);
  markCurrentSpotRow();
  $('spot-list').classList.remove('hidden');
  $('facility-panel').classList.remove('hidden');
  // 計測（3-3）: facility_view はパック読み込み直後の初回表示だけを数える。
  // 言語切替での出し直し（setResultLang 経由）では数えない
  if (opts && opts.countView) trackFacilityView();
}
// 施設エントリを開く共通経路（URL入口 /f/・?f= と、QR検出での施設表示で共用）。
// プレビュー認可→パック取得→施設パネル表示までを行い、表示したことを
// ステータスチップ（status_facility_mode）で知らせる。
async function openFacilityEntry(P, entry) {
  applyPreviewAuth(entry);
  const loaded = await P.loadFacilityPack({ entry: entry });
  currentPack = loaded.pack;
  showFacilityPanel(currentPack, { countView: true });
  setStatus('status_facility_mode');
}
// 施設パネルの読込・エラー状態（D6）。成功時（ready）は showFacilityPanel が中身を描く
let facilityLoadState = 'ready';
function setFacilityLoadState(state) {
  facilityLoadState = state;
  const panel = $('facility-panel');
  panel.dataset.state = state;
  $('facility-state').textContent = state === 'loading' ? tr('facility_loading') : state === 'error' ? tr('facility_load_failed') : '';
  $('btn-facility-retry').textContent = tr('facility_retry');
  if (state !== 'ready') panel.classList.remove('hidden');
}
$('btn-facility-retry').addEventListener('click', () => { initPackContext(); });
async function initPackContext() {
  if (!facilityContext || !window.CultureLensPacks) return;
  const P = window.CultureLensPacks;
  // 読込状態を出すのは、施設・スポットの入口（?s= / ?f= / パス）から開いたときだけ
  if (facilityContext.source !== 'spot' && facilityContext.source !== 'facility') return;
  setFacilityLoadState('loading');
  // 取得（マニフェスト・パック）と描画（パネル・スポット）を分ける。
  // 取得に失敗したときだけ「施設情報を読み込めませんでした」にする。描画の例外は
  // 読込エラーと取り違えない（LINE内ブラウザでの報告: 背景は出るのにエラー表示になる）。
  // 施設エントリの扱いは openFacilityEntry と同じ（プレビュー認可→パック取得→パネル表示）
  let entry = null;
  let loadedPack = null;
  try {
    const m = await P.loadManifest({});
    if (facilityContext.source === 'spot') {
      entry = P.findFacilityForSpot(m.manifest, facilityContext.spotCode);
      if (!entry) { hideFacilityLoad(); showSpotGuidance(tr('guidance_not_found_title'), tr('guidance_spot_unregistered_text')); return; }
    } else {
      entry = P.findFacilityEntry(m.manifest, facilityContext.facilityId);
      if (!entry) { hideFacilityLoad(); showSpotGuidance(tr('guidance_facility_not_found_title'), tr('guidance_facility_unregistered_text')); return; }
    }
    applyPreviewAuth(entry);
    const loaded = await P.loadFacilityPack({ entry: entry });
    loadedPack = loaded.pack;
  } catch (e) {
    console.error('[CultureLens] facility pack load failed:', e && e.name, e && e.message);
    setStatus('status_pack_load_failed');
    setFacilityLoadState('error');
    return;
  }
  try {
    currentPack = loadedPack;
    showFacilityPanel(currentPack, { countView: true });
    if (facilityContext.source === 'spot') {
      displaySpot(P.resolveSpot(currentPack, facilityContext.spotCode), currentPack, 'direct');
    } else {
      setStatus('status_facility_mode');
    }
  } catch (e) {
    // 描画の例外はエラー状態にせず、原因調査のためにコンソールへ残す。
    // パネルが「読み込み中」のまま残らないようにだけする
    console.error('[CultureLens] facility render failed:', e);
    try { if (facilityLoadState === 'loading') setFacilityLoadState('ready'); } catch (e2) { /* 表示の後始末だけ */ }
  }
}
// 登録が無い（案内を出す）ときは、読込中の施設パネルを閉じる
function hideFacilityLoad() {
  setFacilityLoadState('ready');
  if (!currentPack) $('facility-panel').classList.add('hidden');
}

/* ---------- QR検出（B2B: A-3） ----------
   カメラ起動中だけ、300ms間隔でフレームをQR検出にかける。検出方式の
   選択（BarcodeDetector優先／同梱jsQR代替／不可なら無効化）は
   qr-scanner.js が担う。トラッキング（100ms間隔のNCC）とは別タイマーで、
   検出が終わるまで次を重ねない。BarcodeDetector では映像をそのまま渡し、
   jsQR では最大640px幅に縮小した ImageData だけを作る（負荷抑制）。
   読めたコードは initPackContext と同じ経路（マニフェスト→施設特定→
   パック取得→displaySpot）で即表示する。施設入口QR（/f/{facility_id}）は
   openFacilityEntry（URL入口と共用の経路）で施設パネルを開く
   （BUG-20261126-02: 従来はスポットコードしか処理せず、施設QRを
   デコードしても捨てていた）。同じコード・同じ施設はセッション内で
   一度だけ表示し、連続検出で再表示を繰り返さない。QRが使えない環境でも
   従来フロー（カメラ認識・一覧選択）はそのまま動く。 */
const QR_SCAN_INTERVAL = 300;
const qrScanner = window.CultureLensQr ? window.CultureLensQr.createScanner() : null;
let qrTimer = null;
let qrScanBusy = false;
let qrKind = null;
const qrShownCodes = new Set();
const qrShownFacilityIds = new Set();
const qrCanvas = document.createElement('canvas');
const qrCtx = qrCanvas.getContext('2d', { willReadFrequently: true });

function qrFrame() {
  if (qrKind === 'jsqr') {
    const scale = Math.min(1, 640 / (video.videoWidth || 640));
    const w = Math.max(1, Math.round((video.videoWidth || 640) * scale));
    const h = Math.max(1, Math.round((video.videoHeight || 480) * scale));
    if (qrCanvas.width !== w || qrCanvas.height !== h) { qrCanvas.width = w; qrCanvas.height = h; }
    qrCtx.drawImage(video, 0, 0, w, h);
    return { imageData: qrCtx.getImageData(0, 0, w, h) };
  }
  return video;
}

async function showSpotByQrCode(code) {
  const P = window.CultureLensPacks;
  if (!P) return;
  setStatus('status_qr_reading');
  try {
    const m = await P.loadManifest({});
    const entry = P.findFacilityForSpot(m.manifest, code);
    if (!entry) {
      showSpotGuidance(tr('guidance_not_found_title'), tr('guidance_spot_unregistered_text'));
      setStatus('status_not_registered_spot');
      return;
    }
    applyPreviewAuth(entry);
    const loaded = await P.loadFacilityPack({ entry: entry });
    currentPack = loaded.pack;
    showFacilityPanel(currentPack, { countView: true });
    displaySpot(P.resolveSpot(currentPack, code), currentPack, 'qr-scan');
  } catch (e) {
    setStatus('status_qr_load_failed');
  }
}

async function showFacilityByQrId(facilityId) {
  const P = window.CultureLensPacks;
  if (!P) return;
  setStatus('status_qr_reading');
  try {
    const m = await P.loadManifest({});
    const entry = P.findFacilityEntry(m.manifest, facilityId);
    if (!entry) {
      showSpotGuidance(tr('guidance_facility_not_found_title'), tr('guidance_facility_unregistered_text'));
      setStatus('status_qr_load_failed');
      return;
    }
    // URL入口（initPackContext の施設分岐）と同じ解決経路で開く
    await openFacilityEntry(P, entry);
  } catch (e) {
    setStatus('status_qr_load_failed');
  }
}

async function qrTick() {
  if (!stream || photoMode || qrScanBusy || video.readyState < 2) return;
  qrScanBusy = true;
  try {
    // qr-scanner.js が古い版（detectTarget 無し）でもスポット検出は従来どおり動かす
    const found = qrScanner.detectTarget
      ? await qrScanner.detectTarget(qrFrame())
      : await qrScanner.detectSpotCode(qrFrame());
    if (found && found.type === 'facility') {
      if (!qrShownFacilityIds.has(found.facilityId)) {
        qrShownFacilityIds.add(found.facilityId);
        showFacilityByQrId(found.facilityId);
      }
    } else if (found && found.code && !qrShownCodes.has(found.code)) {
      qrShownCodes.add(found.code);
      showSpotByQrCode(found.code);
    }
  } catch (e) { /* 検出の失敗は従来フローを妨げない */ }
  qrScanBusy = false;
}

function startQrScan() {
  if (!qrScanner || qrTimer) return;
  qrScanner.selectDetector().then((sel) => {
    qrKind = sel.kind;
    if (!sel.available || !stream || qrTimer) return;
    qrTimer = setInterval(qrTick, QR_SCAN_INTERVAL);
  }).catch(() => { /* QRが使えなくても従来フローは継続する */ });
}
function stopQrScan() {
  if (qrTimer) { clearInterval(qrTimer); qrTimer = null; }
  qrScanBusy = false;
}

/* ---------- 表示言語（2-11：チップ＋メニューで4言語切替） ----------
   結果は言語別の形を保持し、表示だけを切り替える。言語状態はアプリ
   全体で1つ（localStorage に保存）。resultLang の宣言は前段にある
   （初期表示から参照するため）。対応言語は en/zh/ko/ja。
   AI生成結果は en/ja では二言語JSON、zh/ko では主フィールドに当該
   言語が入る。見本だけ _zh / _ko を持つことがある。fieldText は
   その接尾辞があれば使い、無ければ主フィールドに戻る。 */
let lastResult = null;
const pick = (en, ja) => (resultLang === 'ja' ? (ja || en || '') : (en || ''));
function fieldText(obj, name) {
  if (!obj) return '';
  if (resultLang === 'ja' || resultLang === 'zh' || resultLang === 'ko') {
    const v = obj[name + '_' + resultLang];
    if (v) return v;
  }
  return obj[name] || '';
}
const tagTitle = (tag) => fieldText(tag, 'title');
const tagDesc = (tag) => fieldText(tag, 'description');
const tagWhy = (tag) => fieldText(tag, 'why_it_matters');

function updateLangChip() {
  const short = (I18n && I18n.LANG_SHORT[resultLang]) || resultLang;
  $('btn-lang').innerHTML = '<b id="lang-short">' + short + '</b> ▾';
  document.querySelectorAll('#lang-menu button').forEach((b) => {
    b.classList.toggle('active', b.dataset.lang === resultLang);
  });
}
function hideLangMenu() { $('lang-menu').classList.add('hidden'); $('btn-lang').setAttribute('aria-expanded', 'false'); }
// メニューでの明示的な選択は、?lang= のセッション上書き中でも必ず保存する。セッションに
// ?lang= 由来の lang が残っていれば同じ値に書き換え、?lang= なしの再訪で選択が負けないようにする
// （施設の文脈は残す）。自動判定の言語はここを通らないので保存されない。
function rememberLangChoice(lang) {
  try { localStorage.setItem('etw_result_lang', lang); } catch (e) { /* 保存できなくても表示は切り替える */ }
  try {
    const ss = safeStorage('sessionStorage');
    if (window.CultureLensFacility && ss) window.CultureLensFacility.rememberLang(ss, lang);
  } catch (e) { /* 同上 */ }
}
function setResultLang(lang) {
  hideLangMenu();
  const next = I18n ? I18n.normalizeLang(lang) : null;
  if (next) rememberLangChoice(next);
  if (!next || next === resultLang) { updateLangChip(); return; }
  const failureKind = lastAiFailureKind; // displaySpot が案内を消す前に保持する
  resultLang = next;
  applyDocLang();
  updateLangChip();
  // U-1: 施設パネルの名前（施設名・スポット名）も本文と同じフォールバック
  // （要求言語→既定言語→en）で出し直す。スポット未選択でも再描画しないと、
  // 名前だけ切替前の言語のまま残る（実機確認 第2回の観察事項(a)の再現原因）。
  if (facilityLoadState !== 'ready') setFacilityLoadState(facilityLoadState);
  if (currentPack) {
    if (currentSpot) displaySpot(currentSpot, currentPack);
    showFacilityPanel(currentPack);
  }
  else if (lastResult) { renderTexts(); refreshTagLabels(); }
  // キーレス案内と出典バッジも、表示中のものは新しい言語で出し直す
  updateKeylessNotice();
  if (lastResult) updateSourceBadge(lastResult);
  // 比較ビューのボタン文面と、開いている間の内容も新しい表示言語で出し直す
  updateDemoCompareButton();
  if (lastResult && !$('demo-compare').classList.contains('hidden')) renderDemoCompare();
  // AI失敗案内が出ている間は、文面も新しい表示言語で出し直す
  if (failureKind) showAiFailureGuidance(failureKind);
  // 誤り報告の導線と文面も、新しい表示言語で出し直す
  renderReportTexts();
  renderControlsTexts();
  renderDemoBearCaption();
  // カメラ失敗カードは、いま出ているときだけ新しい言語で出し直す（写真・文字の使用中に復活させない）
  if (!$('camera-error').classList.contains('hidden')) showCameraUnavailable({ focus: false });
  renderTagsPanelTexts();
  renderCompareTexts();
  if (!$('compare').classList.contains('hidden')) openCompare();
  updateReportButton();
}
$('btn-lang').onclick = () => {
  const menu = $('lang-menu');
  menu.classList.toggle('hidden');
  const open = !menu.classList.contains('hidden');
  $('btn-lang').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) playMenuOpenMotion(menu);
};
// キーボード操作（検品 2026-12-01）: Esc で言語メニューを閉じ、言語ボタンへフォーカスを戻す
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('lang-menu').classList.contains('hidden')) return;
  hideLangMenu();
  $('btn-lang').focus();
});
document.querySelectorAll('#lang-menu button').forEach((b) => {
  b.addEventListener('click', () => setResultLang(b.dataset.lang));
});
updateLangChip();

// 空間タグのラベルだけを現在の言語で描き直す（配置とトラッキングは維持する）
function applyLabelTexture(item) {
  const made = makeLabelTexture(tagTitle(item.tag), item.idx);
  if (item.label.material.map) item.label.material.map.dispose();
  item.label.material.map = made.texture;
  item.label.material.needsUpdate = true;
  item.labelAspect = made.aspect;
  item.labelBoxW = made.boxW;
  item.labelBoxH = made.boxH;
  item.labelW = 0;
}
function refreshTagLabels() {
  const seen = new Set();
  for (const p of placedTags.concat(trackers)) {
    if (seen.has(p.label)) {
      const src = placedTags.find((q) => q.label === p.label);
      if (src) { p.labelAspect = src.labelAspect; p.labelBoxW = src.labelBoxW; p.labelBoxH = src.labelBoxH; p.labelW = 0; }
      continue;
    }
    seen.add(p.label);
    applyLabelTexture(p);
  }
  if (placedTags.length) relayoutPlacedTags();
}

// 字幕・タグカード・ギャップ欄を、現在の言語で描き直す
function isSampleResult(r) {
  return !!(r && (r.source === 'demo' || r.source === 'mock'));
}
function renderDemoSampleLabel(r) {
  const on = isSampleResult(r);
  const text = on ? tr('demo_sample_label') : '';
  const lang = DOC_LANG[resultLang] || 'en';
  for (const id of ['subtitle-sample', 'tags-sample']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = text;
    el.lang = lang;
    el.classList.toggle('hidden', !on);
  }
}
function renderTexts() {
  const r = lastResult;
  if (!r) return;
  renderDemoSampleLabel(r);
  $('subtitle-original').textContent = fieldText(r, 'literal_translation');
  $('subtitle-extended').textContent = fieldText(r, 'extended_translation');
  // スポット表示中（body.spot-view）は字幕の代わりにここで読む（DESIGN.md 5.1）。表示可否は CSS が決める
  const ext = fieldText(r, 'extended_translation') || '';
  $('spot-extended').textContent = ext;
  $('spot-extended').classList.toggle('hidden', !ext);
  // D23（DESIGN.md 0.4）: 拡張翻訳文はアレルゲンの直後の金の線つきの塊。ラベルは表示言語
  $('spot-extended-label').textContent = tr('sv_ext_label');
  $('spot-extended-wrap').classList.toggle('hidden', !ext);
  renderTagsPanelTexts();
  const cards = $('tag-cards');
  cards.innerHTML = '';
  $('tags-empty').style.display = r.tags?.length ? 'none' : '';
  // タグカード（R24、V4）: 番号は付けない。「なぜ大切か」は 12px 太字・Gold Ink のラベル行（表示言語）＋本文
  (r.tags || []).forEach((tag, i) => {
    const div = document.createElement('div');
    div.className = 'tag-card';
    div.dataset.tagIndex = String(i);
    const fullTitle = tagTitle(tag);
    if (fullTitle) {
      div.title = fullTitle; // ピン側で省略した全文
      div.dataset.objectName = fullTitle;
    }
    const why = tagWhy(tag);
    div.innerHTML = `<h3>${escapeHtml(fullTitle)}</h3><p>${escapeHtml(tagDesc(tag))}</p>` +
      (why ? `<p class="why-label" lang="${DOC_LANG[resultLang] || 'en'}">${escapeHtml(tr('demo_compare_why'))}</p><p class="why">${escapeHtml(why)}</p>` : '');
    cards.appendChild(div);
  });
  if (r.cultural_gap || r.curiosity_hook) {
    $('gap-box').classList.remove('hidden');
    $('gap-text').textContent = fieldText(r, 'cultural_gap');
    $('hook-text').textContent = guardedHook(r);
  }
}

// AIが来訪者への問い返しや地域まとめの問いを返したときは、最初のタグの対象についての問いに置き換える。
// en/ja/zh/ko の hook をそれぞれの言語で判定する（ask-engine の guardHooks）。本文・見比べシート・
// デモ比較は、どれもこの差し替え後の写しを使う。質問ボタン（ask-sheet.js）は hook-text の表示を読み、
// 【文脈】も同じ guardHooks を通すので、送る質問・文脈もこの文に揃う
function guardedResult(r) {
  const guard = window.CultureLensAskEngine;
  if (!r || !guard || !guard.guardHooks) return r;
  const first = (r.tags || [])[0];
  const name = first ? tagTitle(first) : '';
  return guard.guardHooks(r, name);
}
function guardedHook(r) {
  return fieldText(guardedResult(r), 'curiosity_hook');
}

// 文化タグパネルの見出し・空状態・ギャップ／フックの見出し（R24、V3）: 以前は日本語固定。既存の4言語キーで出す
function renderTagsPanelTexts() {
  const lang = DOC_LANG[resultLang] || 'en';
  [['tags-title', 'demo_compare_tags'], ['tags-empty', 'tags_empty'], ['gap-title', 'demo_compare_gap'], ['hook-title', 'demo_compare_hook']]
    .forEach(([id, key]) => { $(id).textContent = tr(key); $(id).lang = lang; });
}
function updateSourceBadge(r) {
  const b = $('source-badge');
  if (!b) return;
  let text = '';
  if (r && r.source === 'registered') text = tr(r.supervised ? 'badge_supervised' : 'badge_registered');
  else if (r && typeof r.source === 'string' && r.source.indexOf('gemini') === 0) text = tr('badge_ai');
  else if (r && (r.source === 'mock' || r.source === 'demo')) text = tr('badge_demo');
  // 確認済み（監修済み）のときだけピクトグラム 12 を前に置く（DESIGN.md 4.2）
  b.innerHTML = text ? (r && r.source === 'registered' && r.supervised ? pict('p-verified') : '') + escapeHtml(text) : '';
  b.classList.toggle('hidden', !text);
}

function renderResult(r) {
  hasResult = true;
  lastResult = r;
  // 実務情報（価格・アレルギー等）は登録スポットの構造化データ専用。
  // AI生成・モック等の結果では、前に表示していた登録スポットの実務情報が
  // 残って「AIの内容に付いた情報」と誤読されないよう、ここで隠す。
  // 登録表示（source='registered'）はこの後 displaySpot が renderPractical で
  // 出し直すため、登録フローには影響しない（BUG-20261126-01）。
  if (!r || r.source !== 'registered') $('practical-box').classList.add('hidden');
  // スポット表示レイアウト（DESIGN.md 5.1）は登録表示の間だけ。AI生成・デモ結果では通常のステージに戻す
  setSpotView(!!r && r.source === 'registered');
  // デモの木彫り熊のときだけ見本の写真を出す。ほかの見本・AI生成・登録表示では隠す
  updateDemoBearPhoto(r);
  updateSourceBadge(r);
  renderTexts();
  const speakText = fieldText(r, 'extended_translation');
  if ($('chk-speak').checked && speakText) {
    const u = new SpeechSynthesisUtterance(speakText);
    u.lang = (I18n && I18n.SPEECH_LOCALES[resultLang]) || 'en-US'; u.rate = 0.98;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  placeTags(r.tags || []);
  applyResultVisibility();
  $('btn-compare').disabled = false;
  $('btn-demo-compare').disabled = false;
  updateReportButton();
}

/* ---------- 見比べシート（案D：EN・日本語の対照表示） ----------
   R28: 見出し・行見出し・閉じるは表示言語（4言語）。本文の EN と日本語には lang を付ける。
   タグの行（V8）はタイトルを太字、「なぜ大切か」をラベル行にして説明と分ける */
function compareLangBlock(langTag, label, html) {
  return `<div class="cmp-block" lang="${langTag}"><span class="cmp-tag">${escapeHtml(label)}</span>${html}</div>`;
}
function compareRow(label, en, ja) {
  if (!en && !ja) return '';
  return `<div class="cmp-row"><h4>${escapeHtml(label)}</h4>` +
    compareLangBlock('en', 'EN', `<p>${escapeHtml(en || '')}</p>`) +
    compareLangBlock('ja', '日本語', `<p>${escapeHtml(ja || '')}</p>`) + '</div>';
}
function compareTagBlock(title, desc, why) {
  const whyLabel = `<p class="why-label" lang="${DOC_LANG[resultLang] || 'en'}">${escapeHtml(tr('demo_compare_why'))}</p>`;
  return `<p class="cmp-title">${escapeHtml(title || '')}</p>` + (desc ? `<p>${escapeHtml(desc)}</p>` : '') +
    (why ? whyLabel + `<p>${escapeHtml(why)}</p>` : '');
}
function compareTagRow(label, tag) {
  if (!tag.title && !tag.title_ja) return '';
  return `<div class="cmp-row"><h4>${escapeHtml(label)}</h4>` +
    compareLangBlock('en', 'EN', compareTagBlock(tag.title, tag.description, tag.why_it_matters)) +
    compareLangBlock('ja', '日本語', compareTagBlock(tag.title_ja, tag.description_ja, tag.why_it_matters_ja)) + '</div>';
}
function renderCompareTexts() {
  const lang = DOC_LANG[resultLang] || 'en';
  $('compare').lang = lang;
  $('compare-title').textContent = tr('compare_title');
  $('btn-close-compare').textContent = tr('report_close');
  setPictLabel($('btn-compare'), 'p-compare', tr('compare_open'));
  $('btn-compare').lang = lang;
}
// 登録スポットの表示中は、パックの英語（content.en）と日本語（content.ja）をそのまま並べる（R22、B2）。
// 登録表示の結果は表示言語の1言語分しか持たないため、*_ja が無く日本語の行が空になっていた。
// AI 生成・デモの結果は従来どおり結果の *_ja を使う
function compareSource() {
  const r = lastResult;
  if (!r || r.source !== 'registered' || !currentSpot || !currentSpot.content) return guardedResult(r);
  const en = currentSpot.content.en || {};
  const ja = currentSpot.content.ja || {};
  const tagsEn = Array.isArray(en.tags) ? en.tags : [];
  const tagsJa = Array.isArray(ja.tags) ? ja.tags : [];
  const n = Math.max(tagsEn.length, tagsJa.length);
  const tags = [];
  for (let i = 0; i < n; i++) {
    const a = tagsEn[i] || {}; const b = tagsJa[i] || {};
    tags.push({ title: a.title, description: a.description, why_it_matters: a.why_it_matters,
      title_ja: b.title, description_ja: b.description, why_it_matters_ja: b.why_it_matters });
  }
  return guardedResult({
    literal_translation: en.literal_translation, literal_translation_ja: ja.literal_translation,
    extended_translation: en.extended_translation, extended_translation_ja: ja.extended_translation,
    tags: tags,
    cultural_gap: en.cultural_gap, cultural_gap_ja: ja.cultural_gap,
    curiosity_hook: en.curiosity_hook, curiosity_hook_ja: ja.curiosity_hook,
  });
}
function openCompare() {
  const r = compareSource();
  if (!r) return;
  renderCompareTexts();
  let html = '';
  html += compareRow(tr('compare_literal'), r.literal_translation, r.literal_translation_ja);
  html += compareRow(tr('demo_compare_extended'), r.extended_translation, r.extended_translation_ja);
  (r.tags || []).forEach((tag, i) => { html += compareTagRow(tr('compare_tag') + ' ' + (i + 1), tag); });
  html += compareRow(tr('demo_compare_gap'), r.cultural_gap, r.cultural_gap_ja);
  html += compareRow(tr('demo_compare_hook'), r.curiosity_hook, r.curiosity_hook_ja);
  $('compare-body').innerHTML = html || `<p class="muted">${escapeHtml(tr('compare_empty'))}</p>`;
  $('compare').classList.remove('hidden');
}
$('btn-compare').addEventListener('click', openCompare);
$('btn-close-compare').addEventListener('click', () => $('compare').classList.add('hidden'));
// 比較モーダル（R19）: 開いたらフォーカスをモーダルの閉じるボタンへ。Esc で閉じ、開いたボタンへ戻す
// （開く処理より先に登録されるため、開き終わった次の周回でフォーカスを移す）
$('btn-compare').addEventListener('click', () => setTimeout(() => { if (!$('compare').classList.contains('hidden')) $('btn-close-compare').focus({ preventScroll: true }); }, 0));
$('btn-demo-compare').addEventListener('click', () => setTimeout(() => { if (!$('demo-compare').classList.contains('hidden')) $('btn-close-demo-compare').focus({ preventScroll: true }); }, 0));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('demo-compare').classList.contains('hidden')) { closeDemoCompare(); $('btn-demo-compare').focus(); }
  else if (!$('compare').classList.contains('hidden')) { $('compare').classList.add('hidden'); $('btn-compare').focus(); }
});

/* ---------- 比較ビュー（5-4、デモ用：直訳だけ vs 拡張翻訳） ----------
   営業デモの冒頭「直訳だけでは伝わらない」を再現する専用表示。
   明示操作（ボタン）でのみ開き、閉じれば通常表示に戻る。整形は
   demo-compare.js の純粋関数が担う。表示モードは viewMode で持ち、
   比較モード中は isComparisonMode(viewMode) で判定できる（将来の
   計測送信 3-3 は、この間は通常来訪者の計測に混ぜないために使う）。 */
const DC = window.CultureLensDemoCompare;
let viewMode = DC ? DC.VIEW_MODE_NORMAL : 'normal';
window.CultureLensViewMode = { current: () => viewMode };
function demoComparePractical() {
  // 実務情報はスポット側の構造化データ。登録表示のときだけ、そのスポットのものを渡す
  if (lastResult && lastResult.source === 'registered' && currentSpot) return currentSpot.practical || null;
  return null;
}
function demoPickText(block) {
  if (!block) return null;
  const p = I18n ? I18n.pickContent(block, resultLang, null) : null;
  return p ? p.block : null;
}
// デモ比較の実務情報（R26、P3）: 実務情報ボックスと同じ部品で、拡張翻訳の列の品名の直後に出す
function demoPracticalLines(summary) {
  if (!summary) return '';
  const html = practicalPartsHtml({
    amount: summary.price ? summary.price.amount : null,
    taxIncluded: !!(summary.price && summary.price.tax_included),
    notes: [summary.price ? summary.price.note : null, summary.portion_note],
    allergens: summary.allergens,
    dietary: summary.dietary,
    confirmed: summary.last_confirmed_at,
  });
  if (!html) return '';
  return `<div class="demo-cmp-section demo-cmp-practical"><h5>${escapeHtml(tr('practical_title'))}</h5>${html}</div>`;
}
function renderDemoCompare() {
  if (!DC || !lastResult) return;
  const cmp = DC.buildComparison(guardedResult(lastResult), { lang: resultLang, practical: demoComparePractical(), pickText: demoPickText });
  if (!cmp) return;
  $('demo-compare-banner').textContent = tr('demo_compare_banner');
  $('demo-compare-title').textContent = tr('demo_compare_title');
  $('btn-close-demo-compare').textContent = tr('demo_compare_close');
  const lit = cmp.literal;
  const ext = cmp.extended;
  let extHtml = '';
  if (ext.title) extHtml += `<h4>${escapeHtml(ext.title)}</h4>`;
  extHtml += demoPracticalLines(ext.practical);
  if (ext.literal_translation) extHtml += `<p>${escapeHtml(ext.literal_translation)}</p>`;
  // 足された背景だけを塗る。直訳の文は塗らない（直訳列と同じ文に見えないようにする）
  if (ext.extended_translation) extHtml += `<p class="demo-cmp-added">${escapeHtml(ext.extended_translation)}</p>`;
  if (ext.scene_summary) extHtml += `<div class="demo-cmp-section"><h5>${escapeHtml(tr('demo_compare_scene'))}</h5><p>${escapeHtml(ext.scene_summary)}</p></div>`;
  if (ext.tags && ext.tags.length) {
    extHtml += `<div class="demo-cmp-section"><h5>${escapeHtml(tr('demo_compare_tags'))}</h5>` + ext.tags.map((tag) =>
      `<div class="demo-cmp-tag"><p><b>${escapeHtml(tag.title)}</b></p><p>${escapeHtml(tag.description)}</p>` +
      (tag.why_it_matters ? `<p class="demo-cmp-why">${escapeHtml(tr('demo_compare_why'))}: ${escapeHtml(tag.why_it_matters)}</p>` : '') + '</div>').join('') + '</div>';
  }
  if (ext.cultural_gap) extHtml += `<div class="demo-cmp-section"><h5>${escapeHtml(tr('demo_compare_gap'))}</h5><p>${escapeHtml(ext.cultural_gap)}</p></div>`;
  if (ext.curiosity_hook) extHtml += `<div class="demo-cmp-section"><h5>${escapeHtml(tr('demo_compare_hook'))}</h5><p>${escapeHtml(ext.curiosity_hook)}</p></div>`;
  const sampleNote = isSampleResult(lastResult)
    ? `<p class="demo-sample-label">${escapeHtml(tr('demo_sample_label'))}</p>` : '';
  $('demo-compare-body').innerHTML = sampleNote +
    '<div class="demo-cmp-cols">' +
    `<div class="demo-cmp-col demo-cmp-literal"><h3>${escapeHtml(tr('demo_compare_literal'))}</h3>` +
    (lit.title ? `<h4>${escapeHtml(lit.title)}</h4>` : '') +
    (lit.literal_translation ? `<p>${escapeHtml(lit.literal_translation)}</p>` : '') +
    '</div>' +
    `<div class="demo-cmp-col"><h3>${escapeHtml(tr('demo_compare_extended'))}</h3>${extHtml}</div>` +
    '</div>';
}
function openDemoCompare() {
  if (!lastResult || !DC) return;
  viewMode = DC.VIEW_MODE_DEMO_COMPARE;
  renderDemoCompare();
  $('demo-compare').classList.remove('hidden');
}
function closeDemoCompare() {
  viewMode = DC ? DC.VIEW_MODE_NORMAL : 'normal';
  $('demo-compare').classList.add('hidden');
}
function updateDemoCompareButton() { setPictLabel($('btn-demo-compare'), 'p-split', tr('demo_compare_open')); }
$('btn-demo-compare').addEventListener('click', openDemoCompare);
$('btn-close-demo-compare').addEventListener('click', closeDemoCompare);
updateDemoCompareButton();

/* ---------- 誤り報告（2-15、F-31） ----------
   表示内容の誤りに気づいた来訪者・事業者が、対象スポットと種別を
   選んで制作側へ送れる導線。導線はスポットか結果が表示されている
   ときだけ出し、通常の閲覧の邪魔にならない位置（結果パネル下部）に
   置く。送信は受け口の POST /report（beacon ではなく結果が返る
   fetch）で、成否をその場で伝える。自由文は任意・500字までで、
   個人情報を書かない注意書きを添える（設計 §5-4）。文面は i18n.js
   の report_* キー（4言語）。報告先は metrics.js の定数で固定。 */
function reportTargetDefault() {
  if (lastResult && lastResult.source === 'registered') return 'registered';
  if (lastResult && typeof lastResult.source === 'string' && lastResult.source) return 'ai';
  return 'other';
}
function updateReportButton() {
  const b = $('btn-report');
  if (!b) return;
  setPictLabel(b, 'p-warning', tr('report_open'));
  b.classList.toggle('hidden', !(currentSpot || lastResult));
}
function setOptionTexts(selectId, values) {
  const sel = $(selectId);
  if (!sel) return;
  for (const opt of sel.options) {
    if (values[opt.value]) opt.textContent = values[opt.value];
  }
}
function renderReportTexts() {
  if (!$('report')) return;
  $('report-title').textContent = tr('report_title');
  $('report-intro').textContent = tr('report_intro');
  $('report-reporter-label').textContent = tr('report_reporter_label');
  $('report-target-label').textContent = tr('report_target_label');
  $('report-category-label').textContent = tr('report_category_label');
  $('report-text-label').textContent = tr('report_text_label');
  $('report-text').placeholder = tr('report_text_placeholder');
  $('report-privacy').textContent = tr('report_privacy_note');
  $('btn-report-send').textContent = tr('report_send');
  $('btn-report-close').textContent = tr('report_close');
  setOptionTexts('report-reporter', { visitor: tr('report_reporter_visitor'), business: tr('report_reporter_business') });
  setOptionTexts('report-target', {
    registered: tr('report_target_registered'), ai: tr('report_target_ai'),
    practical: tr('report_target_practical'), other: tr('report_target_other'),
  });
  setOptionTexts('report-category', {
    price: tr('report_category_price'), allergen: tr('report_category_allergen'),
    hours: tr('report_category_hours'), translation: tr('report_category_translation'),
    content: tr('report_category_content'), other: tr('report_category_other'),
  });
}
// 報告の対象の品目（R27、P4）: 品名価格カードと同じく、表示言語の品名（括弧の説明を外す）＋日本語の原名
function renderReportSubject() {
  const el = $('report-subject');
  const c = currentSpot && currentSpot.content;
  const defLang = (I18n && currentPack && currentPack.facility && I18n.normalizeLang(currentPack.facility.default_lang)) || 'en';
  const disp = c && I18n ? I18n.pickContent(c, resultLang, defLang) : null;
  if (!disp || !disp.block || !disp.block.title) { el.textContent = ''; el.classList.add('hidden'); return; }
  const name = splitTitleGloss(disp.block.title).name;
  const orig = c.ja && c.ja.title;
  el.innerHTML = '<b>' + escapeHtml(name) + '</b>' + (orig && disp.lang !== 'ja' ? '<span lang="ja">' + escapeHtml(orig) + '</span>' : '');
  el.classList.remove('hidden');
}
// 誤り報告モーダル（R27、V7）: 比較モーダル2つ（R19）と同じく、開いたら閉じるボタンへフォーカス、Esc で閉じて開いたボタンへ戻す
function openReport() {
  renderReportTexts();
  renderReportSubject();
  $('report-target').value = reportTargetDefault();
  const st = $('report-status');
  st.classList.add('hidden');
  st.classList.remove('ok', 'ng');
  $('report').classList.remove('hidden');
  $('btn-report-close').focus({ preventScroll: true });
}
function closeReport() { $('report').classList.add('hidden'); $('btn-report').focus({ preventScroll: true }); }
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('report').classList.contains('hidden')) closeReport();
});
async function submitReport() {
  const st = $('report-status');
  const sendBtn = $('btn-report-send');
  st.classList.remove('hidden', 'ok', 'ng');
  if (!Metrics || !metricsSender) {
    st.textContent = tr('report_failed');
    st.classList.add('ng');
    return;
  }
  const payload = Metrics.buildReport({
    facilityId: (currentPack && currentPack.facility_id) || (facilityContext && facilityContext.facilityId) || null,
    spotCode: currentSpot ? (currentSpot.qr_code || (currentSpot.identifiers && currentSpot.identifiers.qr) || null)
      : (facilityContext && facilityContext.spotCode) || null,
    spotId: currentSpot ? (currentSpot.spot_id || null) : null,
    target: $('report-target').value,
    category: $('report-category').value,
    reporter: $('report-reporter').value,
    lang: resultLang,
    freeText: $('report-text').value,
    contentVersion: currentSpot && currentSpot.supervision ? currentSpot.supervision.content_version : null,
  });
  sendBtn.disabled = true;
  st.textContent = tr('report_sending');
  const res = await metricsSender.sendReport(payload);
  sendBtn.disabled = false;
  if (res.ok) {
    st.textContent = tr('report_sent');
    st.classList.add('ok');
    $('report-text').value = '';
  } else {
    st.textContent = tr('report_failed');
    st.classList.add('ng');
  }
}
$('btn-report').addEventListener('click', openReport);
$('btn-report-close').addEventListener('click', closeReport);
$('btn-report-send').addEventListener('click', submitReport);
renderReportTexts();
renderControlsTexts();
renderTagsPanelTexts();
renderCompareTexts();
updateReportButton();

function escapeHtml(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }

/* ---------- 設定・初期化 ---------- */
$('btn-settings').addEventListener('click', () => { $('api-key').value = getApiKey(); $('settings').classList.remove('hidden'); });
$('btn-close-settings').addEventListener('click', () => $('settings').classList.add('hidden'));
$('btn-save-key').addEventListener('click', () => { setApiKey($('api-key').value.trim()); $('settings').classList.add('hidden'); updateKeylessNotice(); });
$('chk-demo').addEventListener('change', () => {
  // デモを外したら、見本の写真とキャプションは隠す（結果の文とピンはそのまま）
  if (!$('chk-demo').checked) updateDemoBearPhoto(null);
  // 熊デモの写真カメラは、デモを外したら OFF にする（以後のカメラボタンは本番どおり実カメラ）
  if (!$('chk-demo').checked && demoBearCameraOn) stopDemoBearCamera();
  updateKeylessNotice(); renderControlsTexts(); updateTranslateEnabled();
});
$('transcript').addEventListener('input', onTranscriptInput);
$('btn-camera').addEventListener('click', toggleCamera);
updateCameraButton();
$('btn-record').disabled = false;
$('btn-record').addEventListener('click', toggleRecord);
$('btn-translate').addEventListener('click', runTranslate);
$('btn-shutter').addEventListener('click', takePhoto);
$('btn-pick').addEventListener('click', () => $('file-photo').click());
$('file-photo').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (f) loadPhotoFile(f);
  e.target.value = '';
});
$('btn-photo-translate').addEventListener('click', runTranslate);
$('btn-photo-retake').addEventListener('click', exitPhoto);
$('btn-photo-save').addEventListener('click', () => {
  if (!currentPhoto) return;
  // 表示中の写真（カメラ映像のフレームのみ）を端末へ保存する。CultureLens は
  // 通常セッション内メモリにしか写真を持たないため、保存はこの明示操作のときだけ。
  const a = document.createElement('a');
  const t = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  a.href = currentPhoto.dataUrl;
  a.download = `culturelens-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}.jpg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setStatus('status_photo_saved');
});
applyDemoUrlMode();
updateTranslateEnabled();
initPackContext();

// 質問シート（ask-sheet.js）が読む状態。翻訳の処理そのものは変えない。
window.CultureLensPage = {
  getLang: () => resultLang,
  getResult: () => lastResult,
  getSpot: () => currentSpot,
  facilityId: () => (currentPack && currentPack.facility_id) || (facilityContext && facilityContext.facilityId) || '',
  hasStream: () => !!stream,
  photoMode: () => !!photoMode,
  captureLive: () => captureFrame(),
  currentPhotoFrame: () => (photoMode && currentPhoto) ? currentPhoto.frame : null,
  isDemo: () => !!($('chk-demo') && $('chk-demo').checked),
  hasKey: () => hasApiKey(),
  showResult: (result) => renderResult(result),
  captureTranslateFrame: () => captureTranslateFrame(false),
  noteTranslateSuccess: (result) => { hideAiFailureGuidance(); trackAiGenerate(result); },
  noteTranslateFailure: (err) => { handleAiError(err); },
  hideAiFailure: () => { hideAiFailureGuidance(); },
};

/* ピンのラベルと「見たものを聞く」を同じ配置で揃える。
   labelOffset / relayoutPlacedTags は PR #4 にある。無いビルドでは何もしない。
   先にボタンを写真矩形へ置き、その世界座標を避けてラベルを左へずらす。 */
if (typeof labelOffset === 'function') {
  const originalLabelOffset = labelOffset;
  // モジュール内の関数宣言は再代入できる。以降の syncAnchorLayout はこの包みを呼ぶ。
  labelOffset = function (place, halfW, halfH) {
    const off = originalLabelOffset(place, halfW, halfH);
    const btn = document.getElementById('btn-ask-scene');
    const stage = document.getElementById('stage');
    if (!btn || btn.hidden || !stage || !window.CultureLensAskEngine) return off;
    const b = btn.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    if (b.width < 1 || s.width < 1) return off;
    const dist = 5;
    const halfStageH = dist * Math.tan(THREE.MathUtils.degToRad(cam3d.fov / 2));
    const halfStageW = halfStageH * (cam3d.aspect || 1);
    const xOf = (px) => ((px / s.width) - 0.5) * 2 * halfStageW;
    const yOf = (py) => (0.5 - py / s.height) * 2 * halfStageH;
    const box = {
      minX: xOf(b.left - s.left),
      maxX: xOf(b.right - s.left),
      minY: yOf(b.bottom - s.top),
      maxY: yOf(b.top - s.top),
    };
    const shift = window.CultureLensAskEngine.shiftLabelOffButton({
      cx: place.ax + off.labelX,
      cy: place.ay + off.labelDy,
      hw: halfW,
      hh: halfH,
    }, box);
    let labelX = off.labelX + shift.dx;
    let labelDy = off.labelDy + shift.dy;
    if (place.photoLeft != null && place.ax + labelX - halfW < place.photoLeft) {
      labelX = off.labelX;
      labelDy = (box.maxY + 0.06 + halfH) - place.ay;
    }
    return { labelX: labelX, labelDy: labelDy };
  };
}
if (typeof relayoutPlacedTags === 'function') {
  const originalRelayout = relayoutPlacedTags;
  relayoutPlacedTags = function () {
    if (window.CultureLensAsk && window.CultureLensAsk.placeButton) window.CultureLensAsk.placeButton();
    originalRelayout();
  };
}

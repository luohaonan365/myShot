'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  const h = (_e, data) => cb(data);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('api', {
  // 设置
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (p) => ipcRenderer.invoke('settings:set', p),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  resetHotkeys: () => ipcRenderer.invoke('settings:resetHotkeys'),
  shortcutErrors: () => ipcRenderer.invoke('shortcut:errors'),

  // 截图流程
  captureStart: (mode) => ipcRenderer.invoke('capture:start', mode),
  captureDelay: (sec) => ipcRenderer.invoke('capture:delay', sec),
  onOverlayInit: (cb) => on('overlay:init', cb),
  onOverlayShot: (cb) => on('overlay:shot', cb),
  overlayAction: (payload) => ipcRenderer.invoke('overlay:action', payload),
  overlayReady: (info) => ipcRenderer.send('overlay:ready', info || null),

  // 窗口截图
  listWindows: () => ipcRenderer.invoke('windows:list'),
  windowBounds: () => ipcRenderer.invoke('windows:bounds'),
  captureWindow: (id) => ipcRenderer.invoke('windows:capture', id),
  onGrabberInit: (cb) => on('grabber:init', cb),
  onStreamGrabberInit: (cb) => on('streamgrabber:init', cb),
  onStreamGrabberRequest: (cb) => on('streamgrabber:request', cb),
  streamGrabberReady: (info) => ipcRenderer.send('streamgrabber:ready', info),
  streamGrabberFrame: (payload) => ipcRenderer.send('streamgrabber:frame', payload),
  grabberResult: (payload) => ipcRenderer.send('grabber:result', payload),

  // 贴图
  pinCreate: (p) => ipcRenderer.invoke('pin:create', p),
  pinClose: () => ipcRenderer.invoke('pin:close'),
  pinResize: (size) => ipcRenderer.invoke('pin:resize', size),
  pinOpacity: (v) => ipcRenderer.invoke('pin:opacity', v),
  pinAllSpaces: (flag) => ipcRenderer.invoke('pin:allSpaces', flag),
  pinCloseAll: () => ipcRenderer.invoke('pin:closeAll'),
  pinLibrary: (dataURL) => ipcRenderer.invoke('pin:library', dataURL),
  pinShadow: (flag) => ipcRenderer.invoke('pin:shadow', flag),
  onPinInit: (cb) => on('pin:init', cb),

  // 贴图库
  libraryList: () => ipcRenderer.invoke('library:list'),
  libraryOpen: () => ipcRenderer.invoke('library:open'),
  libraryDelete: (p) => ipcRenderer.invoke('library:delete', p),
  libraryPin: (p) => ipcRenderer.invoke('library:pin', p),
  libraryCopy: (p) => ipcRenderer.invoke('library:copy', p),
  libraryDataURL: (p) => ipcRenderer.invoke('library:dataurl', p),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),

  // 偏好设置
  openPrefs: (tab) => ipcRenderer.invoke('prefs:open', tab),
  onPrefsInit: (cb) => on('prefs:init', cb),
  onPrefsTab: (cb) => on('prefs:tab', cb),

  // OCR / 翻译
  shotFrame: (p) => ipcRenderer.invoke('shot:frame', p),
  ocrRun: (dataURL) => ipcRenderer.invoke('ocr:run', dataURL),
  ocrCopy: (text) => ipcRenderer.invoke('ocr:copy', text),
  translateText: (text) => ipcRenderer.invoke('translate:text', text),
  onOcrInit: (cb) => on('ocr:init', cb),

  // 工具
  saveDataURL: (p) => ipcRenderer.invoke('util:saveDataURL', p),
  copyDataURL: (d) => ipcRenderer.invoke('util:copyDataURL', d),
  pickDir: () => ipcRenderer.invoke('util:pickDir'),
  pickApp: () => ipcRenderer.invoke('util:pickApp'),
  version: () => ipcRenderer.invoke('app:version'),

  // 倒计时
  onCountdownInit: (cb) => on('countdown:init', cb),
  onCountdownTick: (cb) => on('countdown:tick', cb),

  // 长截图：逐帧采集 + HUD 联动
  captureRegion: (rect) => ipcRenderer.invoke('capture:region', rect),
  scrollPark: (rect) => ipcRenderer.invoke('scroll:park', rect),
  scrollFrame: (rect) => ipcRenderer.invoke('scroll:frame', rect),
  scrollStreamFrame: (rect) => ipcRenderer.invoke('scroll:stream-frame', rect),
  scrollStreamFrames: (rect) => ipcRenderer.invoke('scroll:stream-frames', rect),
  scrollStep: (p) => ipcRenderer.invoke('scroll:step', p),
  scrollOffset: (a, b) => ipcRenderer.invoke('scroll:offset', { a, b }),
  scrollCleanup: () => ipcRenderer.invoke('scroll:cleanup'),
  scrollAuto: (steps) => ipcRenderer.invoke('scroll:auto', steps),
  onScrollAuto: (cb) => on('scroll:auto', cb),
  setIgnoreMouse: (flag) => ipcRenderer.invoke('win:ignoreMouse', flag),
  scrollHud: (info) => ipcRenderer.invoke('scroll:hud', info),
  scrollPreview: (d) => ipcRenderer.send('scroll:preview', d),
  onPreviewInit: (cb) => on('preview:init', cb),
  onPreviewUpdate: (cb) => on('preview:update', cb),
  scrollUpdate: (data) => ipcRenderer.invoke('scroll:update', data),
  hudResize: (h) => ipcRenderer.invoke('hud:resize', h),
  scrollHudFinish: () => ipcRenderer.invoke('scroll:hudFinish'),
  scrollHudCancel: () => ipcRenderer.invoke('scroll:hudCancel'),
  onScrollInit: (cb) => on('scroll:init', cb),
  onScrollFinishRequest: (cb) => on('scroll:finish-request', cb),
  onScrollCancelRequest: (cb) => on('scroll:cancel-request', cb),
  onHudInit: (cb) => on('hud:init', cb),
  onHudUpdate: (cb) => on('hud:update', cb),

  // 录屏 / 录音
  recordStart: (opts) => ipcRenderer.invoke('record:start', opts),
  recordStop: () => ipcRenderer.invoke('record:stop'),
  recordPause: () => ipcRenderer.invoke('record:pause'),
  recordCancel: () => ipcRenderer.invoke('record:cancel'),
  recordAnnotate: () => ipcRenderer.invoke('record:annotate'),
  recordToggleKeys: () => ipcRenderer.invoke('record:toggleKeys'),
  recordToggleCamera: () => ipcRenderer.invoke('record:toggleCamera'),
  recordState: () => ipcRenderer.invoke('record:state'),
  recordChunk: (buf) => ipcRenderer.send('record:chunk', buf),
  gifCancel: () => ipcRenderer.send('gif:cancel'),
  recorderEvent: (payload) => ipcRenderer.send('recorder:event', payload),
  onRecorderInit: (cb) => on('recorder:init', cb),
  onRecorderCursor: (cb) => on('recorder:cursor', cb),
  onRecorderCamera: (cb) => on('recorder:camera', cb),
  onRecorderStop: (cb) => on('recorder:stop', cb),
  onRecorderPause: (cb) => on('recorder:pause', cb),
  onRecorderResume: (cb) => on('recorder:resume', cb),
  onRecorderBackpressure: (cb) => on('recorder:backpressure', cb),
  onRecorderCancel: (cb) => on('recorder:cancel', cb),
  onBarInit: (cb) => on('bar:init', cb),
  onBarState: (cb) => on('bar:state', cb),
  onRecAnnoInit: (cb) => on('recanno:init', cb),

  // 按键浮层 / 输入监控授权
  keyEnsureAccess: () => ipcRenderer.invoke('key:ensureAccess'),
  keyCheck: () => ipcRenderer.invoke('key:check'),
  keyOpenSettings: () => ipcRenderer.invoke('key:openSettings'),
  keyPermissionCancel: () => ipcRenderer.invoke('key:permissionCancel'),
  keyRestartApp: () => ipcRenderer.invoke('key:restartApp'),
  onKeyPermissionInit: (cb) => on('keypermission:init', cb),
  onKeyPermissionStatus: (cb) => on('keypermission:status', cb),
  onKeyOverlayUpdate: (cb) => on('keyoverlay:update', cb),
  keyOverlayReady: () => ipcRenderer.send('keyoverlay:ready')
});

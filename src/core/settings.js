'use strict';
// 偏好设置：字段命名尽量对齐 通用视觉规范 的 DefaultPreferences.plist 语义，便于对照
const fs = require('fs');
const path = require('path');
const os = require('os');

const DEFAULT_HOTKEYS = {
  area: 'Alt+A',          // regionalScreenshotsRecorder   区域截图
  quick: 'Alt+Q',         // quickScreenshotsRecorder      快速截图（上次区域直接出图）
  win: 'Alt+Z',           // screenshotWindowUnderCursor   窗口截图
  lastArea: 'Alt+X',      // screenshotPreviousArea        上次区域
  preset: 'Alt+G',        // presetAreaSizeScreenshots     预设尺寸
  delay: 'Alt+D',         // delayScreenshots              延时截图
  shell: 'Alt+R',         // screenshotWithShell           带壳截图
  ocr: 'Alt+O',           // OCRRecorder
  translate: 'Alt+T',     // translateRecorder
  record: 'Alt+W',        // recordScreenRecorder          录屏
  audio: 'Alt+E',         // recordingRecorder             录音
  pause: 'Alt+P',         // pauseScreenRecorder
  annotateRecord: 'Alt+B',// annotateOfScreenRecorder
  togglePins: 'Alt+H',    // hiddenAndShowAllPinWindow
  pinLibrary: 'Alt+F',    // openPinLibraryWindow
  pastePin: 'Alt+S'       // mapFromPaste
};

function defaults() {
  const pictures = path.join(os.homedir(), 'Pictures');
  return {
    hotkeys: { ...DEFAULT_HOTKEYS },
    saveDir: path.join(pictures, 'myShot'),
    format: 'png',                 // png | jpg | tiff
    quality: 0.9,                  // jpg 质量
    saveMethod: 'ask',             // ask | file | clipboard | both | app | library
    appPath: '',                   // "保存并使用" 的外部应用
    playSound: true,               // 截图时播放声效
    captureCursor: false,          // 截图时截取光标
    showCrosshair: true,           // 显示截图光标辅助十字线
    showTips: true,                // 左下角提示
    rightClickExit: true,          // 右键退出截图
    doubleClickToCopy: true,       // 鼠标左键双击保存到剪切板
    copyAfterSave: false,          // 保存至文件时同时保存至剪切板
    hideMenuBarIcon: false,        // 隐藏菜单栏图标
    autoLaunch: false,             // 开机自启动
    lastArea: null,                // {x,y,w,h} 上次区域
    presetWidth: 800,              // 预设尺寸
    presetHeight: 600,
    delaySeconds: 3,               // 延时截图秒数
    annotate: {
      color: '#FF3B30',
      lineWidth: 3,
      fontSize: 16,
      shadow: true,
      fill: false
    },
    pin: {
      cornerRadius: 8,             // addCornerRadiusForPin / sizeOfPinFillet
      shadow: true,
      defaultTransparency: 0,      // 0 = 不透明
      doubleClickToClose: true,
      showButtons: true,
      singleDesktop: false         // 只在当前桌面显示（创建时有效）
    },
    // 取色：色域标准 + 输出模板（对应 通用视觉规范 colorSpaceOfPickColor / customizePickColorString）
    pick: {
      space: 'sRGB',               // sRGB | P3 | AdobeRGB | GenericRGB
      showNative: false,           // 显示原生值
      template: '[NSColor colorWithRed:_R/255.0 green:_G/255.0 blue:_B/255.0 alpha:1.0];'
    },
    ocr: {
      qrFirst: true                // 优先识别二维码
    },
    scroll: {
      interval: 60                // 滚动截图采样间隔(ms)：太快会抓到滚动中途的帧
    },
    shell: {
      device: 'macbook-pro-14'     // 带壳截图默认机型
    },
    record: {
      fps: 30,
      bitrate: 8000000,            // 8 Mbps（quality 会在此基础上缩放）
      quality: 1,                  // 1 = 原画，0.6 = 省空间（对应 通用视觉规范 qualityOfVideo）
      scale: 1,                    // 输出缩放：1 | 0.75 | 0.5（对应 resolutionOfRecordScreen）
      delay: 0,                    // 开录前等待秒数（对应 startDelayTimesOfRecordScreen）
      autoOpen: false,             // 录完自动打开（对应 autoOpenWhenEndOfRecordScreen）
      mic: false,
      systemAudio: false,          // 系统声音（需 BlackHole 等虚拟声卡）
      convertMp4: true,            // 录完自动转 mp4（webm 微信不认）
      keepWebm: false,             // 转完后保留原始 webm
      annotate: false,             // 录制时默认开启标注层
      showCursor: true,            // 录制时高亮光标位置
      showClick: true,             // 录制时显示点击涟漪
      showKeys: false,             // 录制时显示按键浮层（需要输入监控授权）
      keyMax: 3,                   // 浮层最多同时显示几个键帽
      keySize: 60,                 // 键帽边长(px)
      keyDelay: 1.5,               // 按键停留秒数
      keyOnlyShortcuts: false,     // 只显示带修饰键的组合
      keyNoRepeat: false,          // 不显示按住不放产生的重复按键
      camera: {
        enabled: false,            // 录制时在画面右下角显示摄像头浮层
        size: 0.22,                // 浮层直径占画面短边的比例
        corner: 'circle',          // circle | rounded
        mirror: true               // 水平镜像，像照镜子一样
      }
    },
    // 普通截图（非带壳）也可以加圆角 + 阴影，对应 通用视觉规范 的
    // needFilletOfnotSingleWindow / needShadowOfnotSingleWindow；默认关，不影响既有出图
    shot: {
      cornerRadius: 0,             // 0 = 直角
      shadow: false
    },
    // 截图：先冻结再显示。true = 遮罩出现的第一眼就是最终会截到的那一帧（要多等抓屏，约 470ms）；
    // false = 先显示实时画面、底图到达后再冻结（约 205ms，但中间画面会动一下）
    capture: {
      freezeFirst: true
    }
  };
}

function merge(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      merge(base[k], v);
    } else if (v !== undefined) {
      base[k] = v;
    }
  }
  return base;
}

class Settings {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'preferences.json');
    this.data = defaults();
    this.load();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      merge(this.data, JSON.parse(raw));
    } catch (_) { /* 首次运行 */ }
    return this.data;
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (e) { console.error('[settings] save failed', e); }
  }
  get() { return this.data; }
  set(patch) {
    merge(this.data, patch);
    this.save();
    return this.data;
  }
  reset() {
    this.data = defaults();
    this.save();
    return this.data;
  }
}

module.exports = { Settings, defaults, DEFAULT_HOTKEYS };

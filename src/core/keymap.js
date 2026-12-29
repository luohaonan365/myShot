'use strict';
/* macOS 虚拟键码 → 键帽文字。
   只覆盖常见键；未知键返回 null，宁可少显示一个键，也不要显示一串数字。
   修饰键按 macOS 习惯顺序拼在键前面：⌘⌃⌥⇧fn。 */

const NAMES = {
  0: 'A', 1: 'S', 2: 'D', 3: 'F', 4: 'H', 5: 'G', 6: 'Z', 7: 'X', 8: 'C', 9: 'V',
  11: 'B', 12: 'Q', 13: 'W', 14: 'E', 15: 'R', 16: 'Y', 17: 'T',
  18: '1', 19: '2', 20: '3', 21: '4', 22: '6', 23: '5', 24: '=', 25: '9', 26: '7',
  27: '-', 28: '8', 29: '0', 30: ']', 31: 'O', 32: 'U', 33: '[', 34: 'I', 35: 'P',
  37: 'L', 38: 'J', 39: "'", 40: 'K', 41: ';', 42: '\\', 43: ',', 44: '/', 45: 'N', 46: 'M',
  47: '.', 50: '`',
  36: '↩', 48: '⇥', 49: 'Space', 51: '⌫', 53: '⎋', 54: '⌘', 55: '⌘', 56: '⇧', 57: '⇪',
  58: '⌥', 59: '⌃', 60: '⇧', 61: '⌥', 62: '⌃', 63: 'fn',
  64: 'F17', 65: '.', 67: '*', 69: '+', 71: '⌧', 75: '/', 76: '↩', 78: '-',
  79: 'F18', 80: 'F19', 81: '=', 82: '0', 83: '1', 84: '2', 85: '3', 86: '4', 87: '5',
  88: '6', 89: '7', 91: '8', 92: '9',
  96: 'F5', 97: 'F6', 98: 'F7', 99: 'F3', 100: 'F8', 101: 'F9', 103: 'F11',
  105: 'F13', 106: 'F16', 107: 'F14', 109: 'F10', 111: 'F12', 113: 'F15',
  114: '?', 115: '↖', 116: '⇞', 117: '⌦', 118: 'F4', 119: '↘', 120: 'F2',
  121: '⇟', 122: 'F1', 123: '←', 124: '→', 125: '↓', 126: '↑'
};

// CGEventFlags 的修饰位；flags 里还混着设备位（如 0x8），不能整体比较
const CMD = 0x100000;
const SHIFT = 0x20000;
const CTRL = 0x40000;
const OPT = 0x80000;
const FN = 0x800000;
const MODS = [
  [CMD, '⌘'],
  [CTRL, '⌃'],
  [OPT, '⌥'],
  [SHIFT, '⇧'],
  [FN, 'fn']
];
const SHORTCUT_MASK = CMD | CTRL | OPT | FN;
const MODIFIER_KEYS = new Set([54, 55, 56, 57, 58, 59, 60, 61, 62, 63]);

function formatKey(keycode, flags) {
  const base = NAMES[Number(keycode)];
  if (!base) return null;
  const f = Number(flags) || 0;
  const shortcut = !!(f & SHORTCUT_MASK);
  // 单独按修饰键只显示它自己，别拼成 ⌘⌘；它本身不算快捷键，
  // 这样「只显示快捷键」不会把单独按下的 Shift/⌘ 也画出来
  if (MODIFIER_KEYS.has(Number(keycode))) return { text: base, shortcut: false };
  let text = '';
  for (const [bit, glyph] of MODS) if (f & bit) text += glyph;
  return { text: text + base, shortcut };
}

module.exports = { formatKey, NAMES };

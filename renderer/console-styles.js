// Peanut Clack — 控制台款式表（数据驱动）。
// 加新款式只加一行（id / 中文名 / 文件 / 布局），不用改任何逻辑。
// 只留 3 款真的（2026-11-28 kun 纠正）：飞船控制台是画好的真控制台图，
// retro-tkl / split-ergo 是 GitHub kle_render（MIT）的真键盘渲染图。
// AI 生成的 12 款（7 款 + 5 款大厂风格）全是假键盘（空白键、编的排布），
// 已从款式表撤掉；文件留着，没删，在 unused-assets-backup/console-styles-cut-v019/。
// 布局按每张图的透明像素包围盒算过：包围盒底边落在舞台 y≈540（窗口 560 高时），
// 爪子（接触线约 y 506）落在键区中下部；包围盒宽约 400px。
// widthPct = 图宽占窗口宽的百分比；bottomPx = 图底边相对窗口底边的偏移
// （负值表示透明边衬伸出窗外——那段是透明的，看不见）。
(function (root, factory) {
  const data = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = data;
  else root.CONSOLE_STYLES = data;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  return [
    { id: 'spaceship', name: '飞船控制台', file: 'spaceship.svg', widthPct: 92, bottomPx: 14 },
    { id: 'retro-tkl', name: '复古全尺寸', file: 'retro-tkl.svg', widthPct: 92, bottomPx: 14 },
    { id: 'split-ergo', name: '分体人体工学', file: 'split-ergo.svg', widthPct: 94, bottomPx: 12 },
  ];
});

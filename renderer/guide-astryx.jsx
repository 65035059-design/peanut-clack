import {useLanguage} from './use-language.js';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { Button } from '@astryxdesign/core/Button';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './guide-astryx.css';
import './studio.css';

function Guide() {
 const t = useLanguage();
  const [platform, setPlatform] = useState(null);

  useEffect(() => {
    window.peanutAPI.getPlatform().then(setPlatform);
    const onKeyDown = event => {
      if (event.key === 'Escape') window.close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isMac = platform === 'darwin';

  return (
    <main className="guide">
      <div className="guide-brand">
        <img src="../assets/guide/jiutian-logo.png" alt="九天 Logo" width="51" height="34" draggable="false" />
        <span>{t("九天青年工作室")}</span>
      </div>
      <header className="guide-intro">
        <img className="guide-hero" src="../assets/guide/peanut-welcome.webp" alt="花生把一只爪子放在键盘上" width="1100" height="550" draggable="false" />
        <div>
          <h1>{t("你好，我是花生")}</h1>
          <p>{t("你敲键盘，我跟着敲。也可以摸摸我的头。")}</p>
        </div>
      </header>
      <dl className="guide-tips">
        <div>
          <dt>{t("找个舒服的位置")}</dt>
          <dd>{t("拖动控制台挪位置，拖住一角调大小。")}</dd>
        </div>
        {platform && (
          <div>
            <dt>{t("随时收起花生")}</dt>
            <dd>{t("按")} <kbd>{isMac ? '⌘⇧H' : 'Ctrl+Shift+H'}</kbd> {t("收起，再按一次就回来。")}</dd>
          </div>
        )}
        {isMac && (
          <div>
            <dt>{t("框选即翻译")}</dt>
            <dd>{t("按")} <kbd>⌘⇧Y</kbd> {t("，拖动鼠标框选屏幕上的文字。")}</dd>
          </div>
        )}
      </dl>
      <footer>
        <div className="guide-credit"><span>{t("制作")}</span><strong>北鱼bobo</strong></div>
        <Button label={t("知道了")} variant="primary" onClick={() => window.close()} />
      </footer>
      <p className="guide-replay">{t("在设置里点「新手指引」可以再看。")}</p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(
  <Theme theme={neutralTheme} mode="system"><Guide /></Theme>
);

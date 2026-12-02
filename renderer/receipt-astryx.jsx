import {useLanguage} from './use-language.js';
import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {Button} from '@astryxdesign/core/Button';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './receipt-astryx.css';
import './studio.css';
const number = new Intl.NumberFormat('zh-CN');
const format = (value, unit) => `${number.format(value)} ${unit}`;
function Receipt() {
 const t = useLanguage();
 const [day, setDay] = useState(null); const [error, setError] = useState('');
 useEffect(() => {
  const refresh = async () => { if (document.hidden) return; try { setDay(await window.peanutAPI.getReceipt()); setError(''); } catch { setError('小票暂时读不到，请关上再试一次。'); } };
  refresh(); const timer = setInterval(refresh, 2000);
  const key = event => { if (event.key === 'Escape') window.close(); };
  window.addEventListener('keydown', key);
  document.addEventListener('visibilitychange', refresh);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('keydown', key); };
 }, []);
 const line = day?.keys >= 1000 ? '今天的键盘很忙，花生的尾巴也是。' : day?.pats > 0 ? '摸头收到，陪班服务继续。' : '今天的座位，花生帮你留着。';
 return <main className="receipt"><header><div><h1>{t("今日搬砖小票")}</h1><time>{day?.day}</time></div><Button label={t("关闭")} onClick={() => window.close()}/></header><dl>
 {[[t('今日按键'),day && format(day.keys,t('次'))],[t('最高手速'),day && format(day.peakCpm,t('键/分钟'))],[t('陪班时长'),day && format(day.activeMinutes,t('分钟'))],[t('摸头次数'),day && format(day.pats,t('次'))],[t('零食库存'),day && format(day.treats,t('块'))]].map(([title,value]) => <div key={title}><dt>{title}</dt><dd>{value || '—'}</dd></div>)}
 </dl><p role="status">{t(error) || (day ? t(line) : t('正在读取…'))}</p></main>;
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Receipt/></Theme>);

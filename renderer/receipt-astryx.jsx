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
const number = new Intl.NumberFormat('zh-CN');
const format = (value, unit) => `${number.format(value)} ${unit}`;
function Receipt() {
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
 return <main className="receipt"><header><div><h1>今日搬砖小票</h1><time>{day?.day}</time></div><Button label="关闭" onClick={() => window.close()}/></header><dl>
 {[['今日按键',day && format(day.keys,'次')],['最高手速',day && format(day.peakCpm,'键/分钟')],['陪班时长',day && format(day.activeMinutes,'分钟')],['摸头次数',day && format(day.pats,'次')],['零食库存',day && format(day.treats,'块')]].map(([title,value]) => <div key={title}><dt>{title}</dt><dd>{value || '—'}</dd></div>)}
 </dl><p role="status">{error || (day ? `花生说：${line}` : '正在读取…')}</p></main>;
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Receipt/></Theme>);

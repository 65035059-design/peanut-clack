import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './settings-astryx.css';

const api = window.peanutAPI;
const initial = { size: 1, showKeyNames: true, showQuota: true, clickThrough: true, trashDropEnabled: true, breakReminder: true, autoLaunch: false, typingSound: true, typingSoundPack: 'synth', privacyMode: false, paused: false, consoleStyle: 'spaceship', hiddenProviders: [], pinnedProviders: [], askNetRepair: true, aiSentinel: true, petClock: true };
function Settings() {
 const [settings, setSettings] = useState(initial);
 const [platform, setPlatform] = useState('darwin');
 const [providers, setProviders] = useState(null);
 const [visible, setVisible] = useState(true);
 const [scan, setScan] = useState('');
 const [sizePreview, setSizePreview] = useState(null);
 const pendingSize = useRef(null);
 const resizeFrame = useRef(0);
 const scanning = useRef(false);
 const [error, setError] = useState('');
 const audio = useRef(null);
 const player = useRef(null);
 useEffect(() => {
  api.onSettings(value => setSettings(previous => ({...previous, ...value})));
  api.onQuota(value => { if (Array.isArray(value?.discovered)) setProviders(value.discovered); });
  api.onPetVisibility(setVisible);
  api.getSettings().then(value => { if (value) setSettings(previous => ({...previous,...value})); });
  api.getPlatform().then(setPlatform);
  api.getQuotaSnapshot().then(value => { if (value?.discovered) setProviders(value.discovered); }).catch(() => {});
  const escape = e => { if (e.key === 'Escape') { finishResize(); window.close(); } };
  window.addEventListener('keydown', escape);
  return () => window.removeEventListener('keydown', escape);
 }, []);
 async function apply(patch) {
  try { await api.setSettings(patch); setError(''); }
  catch { setError('设置未能保存，请重试。'); }
 }
 function previewResize(value) {
  pendingSize.current = value;
  setSizePreview(value);
  if (!resizeFrame.current) resizeFrame.current = requestAnimationFrame(() => {
   resizeFrame.current = 0;
   if (pendingSize.current !== null) api.resizePetLive(pendingSize.current, 'bottom-right');
  });
 }
 function finishResize() {
  if (pendingSize.current === null) return;
  cancelAnimationFrame(resizeFrame.current);
  resizeFrame.current = 0;
  const size = pendingSize.current;
  pendingSize.current = null;
  apply({size}).finally(() => { if (pendingSize.current === null) setSizePreview(null); });
 }
 async function refresh() {
  if (scanning.current) return;
  scanning.current = true;
  setScan('刷新中…');
  try { const value = await api.getQuotaNow(); if (Array.isArray(value?.discovered)) setProviders(value.discovered); setScan('已更新'); }
  catch { setScan('刷新失败，请重试'); }
  finally { scanning.current = false; }
 }
 function chooseSound(id) {
  apply({ typingSoundPack: id, typingSound: true });
  if (!player.current) {
   const getAudio = () => {
    if (!audio.current) audio.current = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.current.state === 'suspended') audio.current.resume();
    return audio.current;
   };
   player.current = window.PEANUT_SOUNDS.createPlayer(getAudio, '../assets/sounds/');
  }
  player.current.preview(id);
 }
 function chooseProvider(id, enabled) {
  const hidden = new Set(settings.hiddenProviders || []); const pinned = new Set(settings.pinnedProviders || []);
  if (enabled) { hidden.delete(id); pinned.add(id); } else { hidden.add(id); pinned.delete(id); }
  setProviders(items => (items || []).map(item => item.id === id ? {...item,enabled} : item));
  apply({ hiddenProviders: [...hidden], pinnedProviders: [...pinned] });
 }
 const toggle = (name, label, description, disabled = false) => <Switch key={name} label={label} description={description} labelPosition="start" labelSpacing="spread" value={!!settings[name]} isDisabled={disabled} onChange={value => apply({[name]:value})}/>;
 return <main className="settings-page"><header className="section-title"><div><h1>Peanut Clack</h1><p>花生陪你上班 · 改动立即生效</p></div><Button label="新手指引" size="sm" onClick={() => api.openGuide()}/></header>
 {error && <p role="alert">{error}</p>}
 <section><h2>控制台款式</h2><div className="style-grid">{window.CONSOLE_STYLES.map(style => <button key={style.id} type="button" className={'style-choice'+(settings.consoleStyle===style.id?' selected':'')} aria-pressed={settings.consoleStyle===style.id} onClick={() => apply({consoleStyle:style.id})}><img src={'../assets/desk/styles/'+style.file} alt=""/><span>{style.name}</span></button>)}</div></section>
 <section><h2>外观与体验</h2><div className="settings-list">
 <div className="size-row"><label htmlFor="pet-size">小狗大小</label><output htmlFor="pet-size">{Number(sizePreview ?? settings.size).toFixed(2)}×</output><input id="pet-size" type="range" min="0.3" max="1.5" step="0.01" value={sizePreview ?? settings.size} onChange={e => previewResize(Number(e.target.value))} onPointerUp={finishResize} onPointerCancel={finishResize} onKeyUp={finishResize} onBlur={finishResize}/>{Number(sizePreview ?? settings.size)!==1 && <Button label="恢复默认大小" size="sm" onClick={() => apply({size:1})}/>}</div>
 {toggle('showQuota','显示 AI 能量环','自动读取本机额度与 MiMo 今日消耗')}
 {!settings.privacyMode && toggle('showKeyNames','显示键名','在花生爪子上方显示按键')}
 {toggle('clickThrough','透明区域鼠标穿透','空白处不挡底层窗口点击')}
 {toggle('breakReminder','久坐喝水提醒','连续活跃 45 分钟后花生提醒')}
 {toggle('typingSound','敲键声','开启后选择轴体并试听')}
 {settings.typingSound && <div className="sound-grid">{window.PEANUT_SOUNDS.SOUND_PACKS.map(sound => <Button key={sound.id} label={sound.name} variant={settings.typingSoundPack===sound.id?'primary':'secondary'} onClick={() => chooseSound(sound.id)}/>)}</div>}
 {toggle('autoLaunch','开机自动启动','登录系统后自动叫出花生')}
 </div></section>
 <section><h2>花生陪班</h2><div className="settings-list">
 {toggle('aiSentinel','AI 完工哨兵','本机 AI 安静约半分钟后轻声提醒')}
 {toggle('petClock','时段生物钟','早安、饭点和深夜，等你停手再提醒')}
 {toggle('trashDropEnabled','拖文件给花生','拖到花生身上，确认后放入废纸篓')}
 <div className="actions">{platform==='darwin' && <Button label="花生翻译 · ⌘⇧Y" onClick={() => api.openTranslation()}/>}<Button label="今日搬砖小票" onClick={() => api.openReceipt()}/><Button label="投喂小零食" onClick={() => api.feedPet()}/><Button label={visible?'收起花生':'显示花生'} onClick={() => api.togglePet()}/><kbd>{platform==='darwin'?'⌘⇧H':'Ctrl+Shift+H'}</kbd></div>
 </div></section>
 {settings.showQuota && <section><div className="section-title"><h2>本机 AI 自动雷达</h2><Button label="刷新" isLoading={scan==='刷新中…'} onClick={refresh}/></div><p role="status">{scan}</p><div className="settings-list">{providers?.length ? providers.map(item => <Switch key={item.id} label={item.name} description={item.source + (!item.activeRecently?' · 近7天无用量':'')} labelPosition="start" labelSpacing="spread" value={!!item.enabled} isDisabled={!settings.showQuota} onChange={value => chooseProvider(item.id,value)}/>) : <p>{providers ? '暂未发现本机 AI 工具。' : '正在读取本机用量…'}</p>}</div></section>}
 <section><h2>隐私与同步</h2><div className="settings-list">{toggle('privacyMode','隐私模式','不显示键名气泡，只保留敲键动作')}{toggle('paused','暂停键鼠同步','花生待机，不响应键盘和鼠标')}</div></section>
 {platform==='win32' && <section><h2>网络</h2><div className="settings-list">{toggle('askNetRepair','断网时询问修网络','平时不测网，点击状态灯可手动检查')}</div></section>}
 <Button label="关闭" width="100%" onClick={() => {finishResize();window.close();}}/>
 </main>;
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Settings/></Theme>);

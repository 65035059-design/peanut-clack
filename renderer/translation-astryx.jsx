import {useLanguage} from './use-language.js';
import { ScanText, ArrowUpRight } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './translation-astryx.css';
import './studio.css';

const api = window.peanutAPI;
const modifiers = { MetaLeft: 'Command', MetaRight: 'Command', AltLeft: 'Option', AltRight: 'Option', ControlLeft: 'Control', ControlRight: 'Control', ShiftLeft: 'Shift', ShiftRight: 'Shift' };
const names = { Command: '⌘ Command', Option: '⌥ Option', Control: '⌃ Control', Shift: '⇧ Shift', Space: '空格', Enter: '回车', Backspace: '退格', Delete: '删除' };
const order = { Command: 1, Control: 2, Option: 3, Shift: 4 };
const sortKeys = keys => [...keys].sort((a, b) => (order[a] || 99) - (order[b] || 99));
function gestureLabel(keys,t) {
 const label = key => {
  if (names[key]) return t(names[key]);
  const code = Object.keys(window.PEANUT_GESTURE_KEYS).find(k => `Key:${window.PEANUT_GESTURE_KEYS[k]}` === key);
  return code ? (names[code] || code.replace(/^Key/, '').replace(/^Digit/, '')) : key;
 };
 return sortKeys(keys).map(label).join(' + ') + ' + ' + t('鼠标拖动');
}

function Translation() {
 const t = useLanguage();
 const [config, setConfig] = useState({ mode: 'local', displayMode: 'compare', endpoint: '', model: '', gesture: [], copyScreenshot: false });
 const [apiDraft, setApiDraft] = useState({ mode: 'local', endpoint: '', model: '', key: '' });
 const [saving, setSaving] = useState(false);
 const [saveStatus, setSaveStatus] = useState('');
 const [source, setSource] = useState('');
 const [result, setResult] = useState('');
 const [copied, setCopied] = useState(false);
 const [status, setStatus] = useState('');
 const [operation, setOperation] = useState('');
 const [recording, setRecording] = useState(false);
 const [loaded, setLoaded] = useState(false);
 const [pressed, setPressed] = useState([]);
 const request = useRef(0);
 const capturing = useRef(false);
 const savingRef = useRef(false);
 const recordRef = useRef({ active: false, keys: [] });
 const save = async (patch, message = '已保存。') => {
  if (savingRef.current) return false;
  savingRef.current = true;
  setSaving(true);
  setSaveStatus('正在保存…');
  try {
   const saved = await api.translationSave(patch);
   if (saved.error) { setSaveStatus(saved.error); return false; }
   setConfig(saved);
   setSaveStatus(message);
   return true;
  } catch { setSaveStatus('设置保存失败，请重试。'); return false; }
  finally { savingRef.current = false; setSaving(false); }
 };
 const cancelTranslation = (message = '') => {
  request.current += 1;
  api.cancelTextTranslation();
  setOperation('');
  setStatus(message);
 };
 const translate = async text => {
  if (!text.trim()) return;
  const id = ++request.current;
  setOperation('translate'); setResult(''); setStatus('正在翻译…');
  try {
   const response = await api.translateText(text);
   if (request.current !== id) return;
   if (response.error) setStatus(response.error);
   else { setResult(response.text); setStatus(''); }
  } catch { if (request.current === id) setStatus('翻译失败，请重试。'); }
  finally { if (request.current === id) setOperation(''); }
 };
 const capture = async () => {
  if (capturing.current) return;
  capturing.current = true;
  const id = ++request.current;
  api.cancelTextTranslation();
  setOperation('capture'); setStatus('框选屏幕文字，按 Esc 取消。');
  try {
   const response = await api.translationCapture();
   if (request.current !== id) return;
   if (response.cancelled) setStatus('');
   else if (response.error) setStatus(response.error);
   else { setSource(response.text); await translate(response.text); }
  } catch { if (request.current === id) setStatus('截图失败，请重试。'); }
  finally { capturing.current = false; if (request.current === id) setOperation(''); }
 };
 useEffect(() => {
  api.translationConfig().then(value => { if (value) { setConfig(value); setApiDraft({ mode: value.mode, endpoint: value.endpoint, model: value.model, key: '' }); setLoaded(true); if (value.gestureProblem) setSaveStatus(value.gestureProblem); } }).catch(() => setStatus('设置读取失败，请重新打开翻译窗口。'));
  api.onTranslationCapture(() => capture());
  api.onTranslationOCR(response => {
   cancelTranslation();
   const text = response.text || ''; setSource(text); setResult('');
   if (response.error) setStatus(response.error);
   else if (response.translated) setResult(response.translated);
   else translate(text);
  });
  const cancel = message => { recordRef.current = { active: false, keys: [] }; setRecording(false); setPressed([]); if (message) setSaveStatus(message); };
  const down = e => {
   if (!recordRef.current.active) { if (e.key === 'Escape') window.close(); return; }
   e.preventDefault(); e.stopPropagation();
   if (e.code === 'Escape') return cancel('已取消录入。');
   const code = window.PEANUT_GESTURE_KEYS[e.code];
   const value = modifiers[e.code] || (code !== undefined ? `Key:${code}` : null);
   if (!value) { setSaveStatus('暂不支持这个键，请换一个键。'); return; }
   if (!recordRef.current.keys.includes(value)) recordRef.current.keys.push(value);
   if (recordRef.current.keys.length > 2) return cancel('最多录入两个键，请重新录入。');
   setPressed([...recordRef.current.keys]);
  };
  const up = e => {
   if (!recordRef.current.active || !recordRef.current.keys.length) return;
   e.preventDefault(); e.stopPropagation();
   const keys = [...recordRef.current.keys]; cancel('');
   save({ gesture: sortKeys(keys) }, '已保存。');
  };
  const blur = () => { if (recordRef.current.active) cancel(''); };
  const pointer = e => { if (recordRef.current.active && !e.target.closest('[data-record-gesture]')) cancel('已取消录入。'); };
  window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true);
  window.addEventListener('blur', blur); window.addEventListener('pointerdown', pointer, true);
  return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur); window.removeEventListener('pointerdown', pointer, true); };
 }, []);
 useEffect(() => { setCopied(false); }, [result]);
 useEffect(() => {
  if (!copied) return;
  const timer = setTimeout(() => setCopied(false), 1400);
  return () => clearTimeout(timer);
 }, [copied]);
 const updateDraft = (name, value) => setApiDraft(previous => ({ ...previous, [name]: value }));
 const chooseMode = async mode => {
  updateDraft('mode', mode);
  if (mode === 'local' && config.mode !== 'local') await save({ mode }, '已切换为本机翻译。');
 };
 const activateApi = async () => {
  if (await save({ ...apiDraft, mode: 'api' }, '已保存 API 设置。')) updateDraft('key', '');
 };
 const beginRecording = () => {
  if (recordRef.current.active) { recordRef.current = { active: false, keys: [] }; setRecording(false); setPressed([]); setSaveStatus('已取消录入。'); return; }
  recordRef.current = { active: true, keys: [] }; setPressed([]); setRecording(true); setSaveStatus('按一个键或同时按两个键，松开后保存。按 Esc 取消。');
 };
 return <main className="translation-page">
  <header className="workbench-heading"><h1>{t("花生翻译")}</h1></header>
  <button className="capture-tile" disabled={!!operation || saving} onClick={capture}>
   <span className="capture-mark" aria-hidden="true"><ScanText size={38} strokeWidth={1.4}/></span>
   <span className="capture-label"><strong>{t("框选屏幕")}</strong><small>{config.gesture?.length ? gestureLabel(config.gesture,t) : t('拖动鼠标，选取要翻译的区域')}</small></span>
   <ArrowUpRight className="capture-arrow" aria-hidden="true" size={20}/>
  </button>
  <Switch label={t("自动复制截图")} labelPosition="start" labelSpacing="spread" value={!!config.copyScreenshot} isDisabled={!loaded || saving || !!operation} onChange={async value => {
   if (!await save({copyScreenshot:value})) setStatus('截图复制设置未保存，请重试。');
  }}/>
  <section className="writing-pad">
   <TextArea label={t("原文")} value={source} placeholder={t("输入或粘贴文字…")} onChange={value => { cancelTranslation(); setSource(value); setResult(''); }}/>
   {(source.trim() || operation === 'translate') && <div className="writing-actions">{operation === 'translate'
    ? <Button label={t("取消翻译")} onClick={() => cancelTranslation(t('已取消。'))}/>
    : <Button label={t("翻译文字")} variant="primary" isDisabled={!!operation} onClick={() => translate(source)}/>}</div>}
  </section>
  <p className="status" role="status">{t(status)}</p>
  {result && <section className="result"><div className="result-header"><h2>{t("译文")}</h2><Button label={copied ? t('已复制') : t('复制译文')} onClick={async () => { try { await navigator.clipboard.writeText(result); setCopied(true); } catch { setStatus('复制失败，请重试。'); } }}/></div><div className="result-text">{result}</div></section>}
  <details><summary>{t("翻译设置")}</summary>{loaded ? <div className="settings">
   <Selector isDisabled={saving} label={t("翻译方式")} value={apiDraft.mode} options={[{value:'local',label:t('本机翻译（离线）')},{value:'api',label:t('API 翻译')}]} onChange={chooseMode}/>
   {apiDraft.mode === 'api' && <>
    <p>{t("识别出的文字会发送到配置的翻译服务。")}</p>
    <TextInput label={t("API 完整地址")} value={apiDraft.endpoint} onChange={value => updateDraft('endpoint', value)}/>
    <TextInput label={t("模型名称")} value={apiDraft.model} onChange={value => updateDraft('model', value)}/>
    <TextInput label={t("API 密钥")} type="password" value={apiDraft.key} onChange={value => updateDraft('key', value)} description={config.hasKey ? t('留空可继续使用已保存的密钥。') : t('密钥加密保存在本机。')}/>
    <div><Button label={config.mode === 'api' ? t('保存 API 设置') : t('启用 API 翻译')} isDisabled={saving} onClick={activateApi}/></div>
   </>}
   <Switch label={t("框选时复制截图")} value={!!config.copyScreenshot} isDisabled={saving} onChange={value => save({copyScreenshot:value})}/>
   <Selector isDisabled={saving} label={t("译文显示方式")} value={config.displayMode} options={[{value:'compare',label:t('对照')},{value:'cover',label:t('覆盖')}]} onChange={value => save({displayMode:value})}/>
   <div><h2>{t("框选快捷键")}</h2><div className="actions" data-record-gesture>
    <Button label={recording ? (pressed.length ? gestureLabel(pressed,t) : t('请直接按键…')) : config.gesture?.length ? gestureLabel(config.gesture,t) : t('录入快捷键')} isDisabled={saving} onClick={beginRecording}/>
    {config.gesture?.length > 0 && !recording && <Button label={t("停用快捷键")} isDisabled={saving} onClick={() => save({gesture:[]}, '已停用框选快捷键。')}/>}
   </div></div>
   <p className="status" role="status">{t(saveStatus)}</p>
  </div> : <p>{t("正在读取设置…")}</p>}</details>
 </main>;
}

createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Translation/></Theme>);

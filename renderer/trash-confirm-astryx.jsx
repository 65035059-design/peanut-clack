import {useLanguage} from './use-language.js';
import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {Button} from '@astryxdesign/core/Button';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './trash-confirm-astryx.css';
import './studio.css';
function Confirm() {
 const t = useLanguage();
 const [names,setNames]=useState([]);const [working,setWorking]=useState(false);const [error,setError]=useState('');const cancel=useRef(null);const workingRef=useRef(false);
 useEffect(()=>{window.peanutAPI.getTrashPending().then(items=>{if(!items?.length) window.close();else setNames(items);}).catch(()=>setError('读取文件失败，请点“留着”后重试。'));
  const onKey=e=>{if(e.key==='Escape'&&!workingRef.current)window.peanutAPI.cancelTrash();};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[]);
 useEffect(()=>{if(names.length)cancel.current?.focus();},[names.length]);
 const confirm=async()=>{if(workingRef.current||!names.length)return;workingRef.current=true;setWorking(true);try{const result=await window.peanutAPI.confirmTrash();if(!result)throw new Error('No pending files');}catch{workingRef.current=false;setWorking(false);setError('操作未完成，请重试或点“留着”。');}};
 return <main className="confirm"><h1>{t("花生接住了")}</h1><p>{!names.length?t('正在确认文件…'):names.length===1?t('要把这个文件扔进废纸篓吗？'):t('要把这 {n} 个文件扔进废纸篓吗？').replace('{n}',names.length)}</p><ul aria-label="准备扔掉的文件">{names.map((name,i)=><li key={i}>{name}</li>)}</ul><p>{t("文件会进入废纸篓，可以找回来。")}</p>{error&&<p role="alert">{t(error)}</p>}<div className="actions"><Button ref={cancel} label={t("留着")} isDisabled={working} onClick={()=>window.peanutAPI.cancelTrash()}/><Button label={working?t('正在放入…'):t('扔进去')} variant="destructive" isDisabled={working||!names.length} onClick={confirm}/></div></main>;
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Confirm/></Theme>);

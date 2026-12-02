import React, {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {Button} from '@astryxdesign/core/Button';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './quota-popup-astryx.css';
const providerId = new URLSearchParams(location.search).get('provider') || '';
function formatReset(value) {
 if (!value) return ''; const date=Date.parse(value); if (!Number.isFinite(date)) return '';
 const seconds=Math.floor((date-Date.now())/1000); if(seconds<=0)return '即将重置';
 const days=Math.floor(seconds/86400), hours=Math.floor((seconds%86400)/3600), minutes=Math.floor((seconds%3600)/60);
 return days>0?`${days}天${hours}时`:hours>0?`${hours}时${minutes}分`:`${Math.max(1,minutes)}分`;
}
function Quota() {
 const [quota,setQuota]=useState(null);const [refreshing,setRefreshing]=useState(false);const [error,setError]=useState('');
 async function refresh(){setRefreshing(true);try{setQuota(await window.peanutAPI.getQuotaNow());setError('');}catch{setError('刷新失败，请重试。');}finally{setRefreshing(false);}}
 useEffect(()=>{window.peanutAPI.onQuota(setQuota);window.peanutAPI.getQuotaSnapshot().then(value=>{if(value)setQuota(value);else refresh();}).catch(()=>refresh());const onKey=e=>{if(e.key==='Escape')window.close();};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[]);
 const provider=providerId?quota?.providers?.find(item=>item.id===providerId):quota?.providers?.[0];
 const time=quota?.updatedAt?new Date(quota.updatedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
 return <main className="quota"><header><h1>{provider ? `${provider.name} ${provider.kind==='usage'?'消耗详情':'额度详情'}`:'AI 用量'}</h1><div className="actions"><Button label="刷新" size="sm" isLoading={refreshing} onClick={refresh}/>{provider?.kind!=='usage'&&quota?.hasOnWatch&&<Button label="配置" size="sm" onClick={()=>window.peanutAPI.openOnwatchSettings()}/>}<Button label="关闭" size="sm" onClick={()=>window.close()}/></div></header>
 {error&&<p role="alert">{error}</p>}{!provider&&!error&&<p role="status">{quota?'暂无此项用量。':'正在读取…'}</p>}
 {provider?.items?.map((item,i)=>{const usage=provider.kind==='usage';const number=usage?Number(item.barPct)||0:Number(item.remaining)||0;const note=usage?item.subText:formatReset(item.resetsAt);const variant=usage?'accent':number>=40?'success':number>=15?'warning':'error';return <div className="row" key={i}><div className="row-title"><span>{item.label}</span><span>{note&&<small>{note} </small>}{usage?(item.valueText||'0'):`${number}%`}</span></div><ProgressBar label={item.label} variant={variant} isLabelHidden value={Math.max(0,Math.min(100,number))}/></div>;})}
 {provider&&<p>{provider.meta}{provider.meta&&time?' · ':''}{time?`已同步 ${time}`:''}</p>}</main>;
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Quota/></Theme>);

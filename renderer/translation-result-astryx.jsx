import {useLanguage} from './use-language.js';
import React, {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {Button} from '@astryxdesign/core/Button';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './motion.css';
import './translation-result-astryx.css';
import './studio.css';
const api=window.peanutAPI;
const position=box=>box?{left:box.left,top:box.top,width:box.width,height:box.height}:{};
function Result() {
 const t = useLanguage();
 const [data,setData]=useState({});const [copied,setCopied]=useState(false);const content=useRef(null);const timer=useRef(null);
 useEffect(()=>{api.onTranslationResult(setData);const key=e=>{if(e.key==='Escape')window.close();};window.addEventListener('keydown',key);return()=>{window.removeEventListener('keydown',key);clearTimeout(timer.current);};},[]);
 useEffect(()=>{setCopied(false);clearTimeout(timer.current);},[data.translated]);
 const layout=data.layout||{};const blocks=Array.isArray(data.blocks)?data.blocks.filter(b=>b&&b.translated):[];
 const cardWidth=layout.cardBox?.width||280,cardHeight=layout.cardBox?.height||140;
 const sourceWidth=layout.sourceWidth||cardWidth,sourceHeight=layout.sourceHeight||cardHeight;
 const canvasWidth=Math.min(sourceWidth,cardWidth),canvasHeight=sourceHeight*canvasWidth/sourceWidth;
 const positioned=!data.error&&blocks.length>0;
 useLayoutEffect(()=>{
  if(!positioned||!content.current)return;
  for(const element of content.current.querySelectorAll('[data-block]')){
   const size=Number(element.dataset.fontSize);
   element.style.fontSize=size+'px';
   if(element.scrollWidth>element.clientWidth){
    const fitted=Math.max(10,Math.floor(size*element.clientWidth/element.scrollWidth));
    element.style.fontSize=fitted+'px';
   }
   element.title=element.scrollWidth>element.clientWidth?element.textContent:'';
  }
 },[data,positioned,canvasWidth,canvasHeight]);
 const [imageFeedback,setImageFeedback]=useState('');
 const imageTimer=useRef(null);
 useEffect(()=>()=>clearTimeout(imageTimer.current),[]);
 async function copyImage() {
  const ok=await api.translationResultCopyImage().catch(()=>false);
  setImageFeedback(ok?'已复制':'请重试');
  clearTimeout(imageTimer.current);
  imageTimer.current=setTimeout(()=>setImageFeedback(''),1400);
 }
 const copy=()=>{if(!data.translated)return;api.translationResultCopy(data.translated);setCopied(true);clearTimeout(timer.current);timer.current=setTimeout(()=>setCopied(false),1400);};
 if(!layout.cardBox)return null;
 return <main className="stage"><section className="card" style={position(layout.cardBox)} aria-live="polite"><div ref={content} className={positioned?'content positioned':'content flow'}>
 {data.error?<p className="error">{t(data.error)}</p>:positioned?<div className="canvas" style={{height:canvasHeight}}>
  {blocks.map((block,i)=>{
   const size=Math.max(10,Math.min(32,Math.round(block.h*canvasHeight)));
   const style={left:block.x*canvasWidth,top:block.y*canvasHeight,width:block.w*canvasWidth};
   return <p className="block" data-block data-font-size={size} key={block.sourceIndex??i} style={style}>{block.translated}</p>;
  })}
 </div>:<p>{data.translated||t('花生正在翻译…')}</p>}
 </div></section>{layout.cutoutBox&&<div className="cutout" style={position(layout.cutoutBox)} aria-hidden="true"/>}
 <nav className="toolbar" style={{left:layout.toolbarBox?.left||0,top:layout.toolbarBox?.top||0}} aria-label="翻译操作"><span className="lang">{(data.inProgress||(!data.translated&&!data.error))?t('翻译中'):data.error?t('未完成'):data.direction?.startsWith('中文')?t('中 → 英'):t('英 → 中')}</span><Button size="sm" label={data.mode==='cover'?t('覆盖'):t('对照')} aria-pressed={data.mode!=='cover'} onClick={()=>api.translationResultMode(data.mode==='cover'?'compare':'cover')}/><Button size="sm" label={copied?t('已复制'):t('复制译文')} isDisabled={!data.translated||data.inProgress} onClick={copy}/><Button size="sm" label={t(imageFeedback)||t('复制截图')} isDisabled={!data.hasScreenshot} onClick={copyImage}/><Button size="sm" label={t("全文")} isDisabled={!data.translated||!!data.inProgress} onClick={()=>api.translationResultDetail()}/><Button size="sm" label={t("关闭")} onClick={()=>window.close()}/></nav></main>;
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="system"><Result/></Theme>);

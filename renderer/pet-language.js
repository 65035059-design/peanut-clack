import {translate} from './locale.cjs';
let language = 'zh-CN';
const t = text => translate(text,language);
window.petText = t;
const controls = [...document.querySelectorAll('[title],[aria-label],[alt],#quota-toggle,#btn-open-monitoring,#btn-recheck')].map(el => ({
 el, attrs: [...el.attributes].filter(a => ['title','aria-label','alt'].includes(a.name)).map(a => [a.name,a.value]),
 text: el.tagName === 'BUTTON' ? el.textContent : ''
}));
function update(next) {
 language = next;
 document.documentElement.lang = next;
 for (const {el,attrs,text} of controls) {
  for (const [attr,value] of attrs) el.setAttribute(attr,t(value));
  if (text) el.textContent=t(text);
 }
 window.dispatchEvent(new Event('pet-language'));
}
window.peanutAPI?.onLanguage(update);
window.peanutAPI?.getLanguage().then(update);

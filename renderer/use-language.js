import {useSyncExternalStore} from 'react';
import {translate} from './locale.cjs';
const windowTitle = document.title;
let language = 'zh-CN';
const listeners = new Set();
function update(next) {
  document.documentElement.lang = next;
  document.title = translate(windowTitle,next);
  if (language === next) return;
  language = next;
  for (const listener of listeners) listener();
}
window.peanutAPI.onLanguage(update);
window.peanutAPI.getLanguage().then(update);
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useLanguage() {
  const locale = useSyncExternalStore(subscribe, () => language);
  return text => translate(text, locale);
}

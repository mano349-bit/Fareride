import {strings} from './language-strings.js';
export const LANGUAGES = Object.freeze(['en','es','pt','he','fr','ru','ar']);
export function normalizeLanguage(value) {
  let code = String(value || '').toLowerCase().split(/[-_]/)[0];
  if (code === 'iw') code = 'he';
  return LANGUAGES.includes(code) ? code : 'en';
}
export function languageDirection(value) {return ['he','ar'].includes(normalizeLanguage(value)) ? 'rtl' : 'ltr';}
export function languageScope(path = globalThis.location?.pathname || '') {
  const name = path.split('/').filter(Boolean).pop() || '';
  if (/^driver(?:[-.]|$)/.test(name)) return 'driver';
  if (/^rider(?:[-.]|$)/.test(name)) return 'rider';
  return 'general';
}
const scope = languageScope();
const key = 'fareride-language-' + scope;
function read(key) { try {return globalThis.localStorage?.getItem(key);} catch {return null;} }
let language = normalizeLanguage(read(key) || read('fareride-language-general') || globalThis.navigator?.language);
export function getLanguage() {return language;}
export function translate(text, locale = language) {
  const source = String(text ?? '');
  return strings[source]?.[normalizeLanguage(locale)] || source;
}
export function setLanguage(value) {
  language = normalizeLanguage(value);
  try {globalThis.localStorage?.setItem(key, language);} catch {}
  if (typeof document !== 'undefined') {document.documentElement.lang = language; document.documentElement.dir = languageDirection(language);}
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('fareride-language-change'));
}
// Only capture initial application markup; never send page contents or user data to a translator.
export function mountLanguagePicker() {
  if (document.querySelector('#fareLanguagePicker')) return;
  const dynamicSelector = '#estimateBtn,#requestBtn,#serviceNote,#mileage,#fare,#duration,#msg,.login-card #message,#driverControlsStatus,#driverMsg,.rideAction,.driver-empty-jobs,#requestList strong,#tripStage,#cancelTrip,#tripCallDriver,#tripWhatsAppDriver,#tripActionMessage,#liveMapStatus,#locationStatus,#loginButton';
  const original = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest('script,style,textarea,[contenteditable],#jobChat') || node.parentElement?.closest(dynamicSelector)) continue;
    const normalized = node.data.trim().replace(/\s+/g,' ');
    if (Object.hasOwn(strings, normalized)) original.push({node, source:normalized, raw:node.data, last:node.data});
  }
  const attributes = [];
  for (const element of document.querySelectorAll('[placeholder],[aria-label]')) {
    if (element.closest('#jobChat')) continue;
    for (const attr of ['placeholder','aria-label']) {
      const value = element.getAttribute(attr);
      if (value && Object.hasOwn(strings,value)) attributes.push({element,attr,value});
    }
  }
  const dynamic = new WeakMap();
  function translateDynamic() {
    for (const el of document.querySelectorAll(dynamicSelector)) {
      if (el.children.length) continue;
      const prev = dynamic.get(el);
      const current = el.textContent;
      const source = prev && current === prev.last ? prev.source : current.trim().replace(/\s+/g,' ');
      if (!Object.hasOwn(strings,source)) continue;
      const last = translate(source);
      dynamic.set(el,{source,last});
      if (current !== last) el.textContent = last;
    }
  }
  const title = document.title;
  const label = document.createElement('label');
  label.id = 'fareLanguagePicker';
  label.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:8px;padding:4px;flex-wrap:wrap;color:inherit;flex:1 0 100%;box-sizing:border-box;max-width:100%;font-size:17px;';
  const caption = document.createElement('span');
  const select = document.createElement('select');
  select.style.cssText = 'font:inherit;width:auto;min-width:120px;max-width:100%;min-height:44px;padding:6px 12px;color:#0753b8;background:white;border:1px solid #aac4e9;border-radius:10px;';
  for (const [value,name] of [['en','English'],['es','Español'],['pt','Português'],['he','עברית'],['fr','Français'],['ru','Русский'],['ar','العربية']]) {
    const option = document.createElement('option'); option.value=value; option.textContent=name; select.append(option);
  }
  label.append(caption,select);
  const container = document.querySelector('header,.home-header,.login-card') ||
    document.querySelector('.app-content-frame') || document.body;
  if (container.matches('header,.home-header')) {
    container.style.flexWrap = 'wrap';
    container.append(label);
  } else {
    container.prepend(label);
  }
  function apply() {
    document.documentElement.lang = language;
    document.documentElement.dir = languageDirection(language);
    document.title = translate(title);
    caption.textContent = translate('Language');
    select.value = language;
    translateDynamic();
    for (const entry of original) if (entry.node.isConnected && entry.node.data === entry.last) {entry.last = entry.raw.replace(entry.raw.trim(),translate(entry.source)); entry.node.data = entry.last;}
    for (const {element,attr,value} of attributes) if (element.isConnected) element.setAttribute(attr,translate(value));
  }
  select.addEventListener('change',()=>setLanguage(select.value));
  window.addEventListener('fareride-language-change', apply);
  apply();
  const observer = new MutationObserver(translateDynamic);
  observer.observe(document.body,{subtree:true,childList:true,characterData:true});
}

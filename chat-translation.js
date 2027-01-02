import {normalizeLanguage} from './language.js';
// The server alone writes translations; the original is always available.
export function messageDisplay(message, ownMessage, locale) {
  const original = String(message.text ?? '');
  const language = normalizeLanguage(locale);
  if (ownMessage || (message.sourceLanguage === language || (message.sourceLanguage === 'iw' && language === 'he')))
    return {text:original, original, status:'original'};
  const translated = message.translations?.[language];
  if (typeof translated === 'string' && translated.trim())
    return {text:translated, original, status:translated === original ? 'original' : 'translated'};
  return {text:original, original, status:['failed','complete'].includes(message.translationStatus) ? 'failed' : 'pending'};
}

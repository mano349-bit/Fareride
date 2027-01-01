const LANGUAGES = ['en','es','pt'];
// Dependency injected so tests never contact Google or send real messages.
async function translateMessage(text, translate) {
  if (typeof text !== 'string' || !text.trim() || text.length > 2000) return null;
  const translated = await Promise.allSettled(LANGUAGES.map(async language => {
    const result = await translate(text, language);
    if (!result || typeof result.text !== 'string' || !result.text.trim()) throw new Error('Invalid translation');
    return {language, text: result.text, source: result.source};
  }));
  const translations = {};
  const sources = [];
  for (const item of translated) {
    if (item.status !== 'fulfilled') continue;
    const {language,text,source} = item.value;
    translations[language] = text;
    if (source) sources.push(source);
  }
  const sourceLanguage = sources.length && sources.every(s => s === sources[0]) ? sources[0] : null;
  return {translations, sourceLanguage, translationStatus: Object.keys(translations).length === LANGUAGES.length ? 'complete' : 'failed'};
}
module.exports = {translateMessage};

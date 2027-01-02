import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeLanguage, languageScope, translate, languageDirection, LANGUAGES} from './language.js';
import {messageDisplay} from './chat-translation.js';
test('device locale and rider/driver settings are independent',()=>{
  assert.equal(normalizeLanguage('es-UY'),'es');
  assert.equal(normalizeLanguage('pt-BR'),'pt');
  assert.equal(normalizeLanguage('fr-FR'),'fr');
  assert.equal(normalizeLanguage('he-IL'),'he');
  assert.equal(normalizeLanguage('iw'),'he');
  assert.equal(normalizeLanguage('ru-RU'),'ru');
  assert.equal(normalizeLanguage('ar-SA'),'ar');
  assert.equal(normalizeLanguage('ja'),'en');
  assert.equal(languageScope('/driver-login.html'),'driver');
  assert.equal(languageScope('/rider.html'),'rider');
  assert.equal(languageScope('/Receipts/driver-receipts.html'),'driver');
});
test('All seven language UI labels',()=>{
  assert.equal(translate('Send message','en'),'Send message');
  assert.equal(translate('Send message','es'),'Enviar mensaje');
  assert.equal(translate('Send message','pt'),'Enviar mensagem');
  assert.equal(translate('unknown','es'),'unknown');
});
test('incoming chat follows receiver language, not sender preference',()=>{
  const message={text:'Estoy afuera',sourceLanguage:'es',translations:{en:'I am outside',pt:'Estou lá fora',es:'Estoy afuera'}};
  assert.deepEqual(messageDisplay(message,false,'en'),{text:'I am outside',original:'Estoy afuera',status:'translated'});
  assert.equal(messageDisplay(message,false,'pt').text,'Estou lá fora');
  assert.equal(messageDisplay(message,true,'en').text,'Estoy afuera');
  assert.equal(messageDisplay(message,false,'es').status,'original');
});
test('untranslated messages always preserve original and never pretend to translate',()=>{
  assert.equal(messageDisplay({text:'Hello'},false,'es').status,'pending');
  assert.deepEqual(messageDisplay({text:'Hello',translationStatus:'failed'},false,'es'),{text:'Hello',original:'Hello',status:'failed'});
});

import {strings} from './language-strings.js';
test('all existing UI labels have translations in all seven languages',()=>{
  assert.equal(Object.keys(strings).length,233);
  for (const [source, row] of Object.entries(strings)) for(const locale of LANGUAGES.filter(x=>x!=='en')) assert.ok(row[locale]?.trim(), source+' '+locale);
  assert.equal(translate('Send message','he'),'שלח הודעה');
  assert.equal(translate('Send message','fr'),'Envoyer un message');
  assert.equal(translate('Send message','ru'),'Отправить сообщение');
  assert.equal(translate('Send message','ar'),'إرسال رسالة');
});
test('right-to-left and new recipient language handling',()=>{
  for(const locale of ['he','iw','ar']) assert.equal(languageDirection(locale),'rtl');
  for(const locale of ['en','es','pt','fr','ru']) assert.equal(languageDirection(locale),'ltr');
  const m={text:'Hello',sourceLanguage:'en',translations:{he:'שלום',ar:'مرحبا',fr:'Bonjour',ru:'Привет'}};
  for(const locale of ['he','ar','ru','fr']) assert.equal(messageDisplay(m,false,locale).text,m.translations[locale]);
  assert.equal(messageDisplay({text:'Hello',translationStatus:'complete'},false,'ar').status,'failed');
});

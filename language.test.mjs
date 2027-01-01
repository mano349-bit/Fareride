import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeLanguage, languageScope, translate} from './language.js';
import {messageDisplay} from './chat-translation.js';
test('device locale and rider/driver settings are independent',()=>{
  assert.equal(normalizeLanguage('es-UY'),'es');
  assert.equal(normalizeLanguage('pt-BR'),'pt');
  assert.equal(normalizeLanguage('fr'),'en');
  assert.equal(languageScope('/driver-login.html'),'driver');
  assert.equal(languageScope('/rider.html'),'rider');
  assert.equal(languageScope('/Receipts/driver-receipts.html'),'driver');
});
test('English, Spanish and Portuguese UI labels',()=>{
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

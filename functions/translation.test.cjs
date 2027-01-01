const {test} = require('node:test');
const assert = require('node:assert/strict');
const {translateMessage} = require('./translation.cjs');
test('translate to each supported language, with source detection and original unchanged',async()=>{
  const text='Estoy en la entrada';
  const mock={en:'I am at the entrance',es:text,pt:'Estou na entrada'};
  const result=await translateMessage(text,async (source,target)=>{assert.equal(source,text);return {text:mock[target],source:'es'};});
  assert.deepEqual(result,{translations:mock,sourceLanguage:'es',translationStatus:'complete'});
});
test('provider failure preserves successful translations',async()=>{
  const result=await translateMessage('Hello',async (_,target)=>{if(target==='pt') throw Error('offline');return {text:target==='en'?'Hello':'Hola',source:'en'};});
  assert.equal(result.translationStatus,'failed');
  assert.deepEqual(result.translations,{en:'Hello',es:'Hola'});
});
test('bad inputs never reach provider',async()=>{
  for(const input of [null,' ','x'.repeat(2001)]) assert.equal(await translateMessage(input,()=>assert.fail()),null);
});

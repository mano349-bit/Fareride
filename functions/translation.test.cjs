const {test} = require('node:test');
const assert = require('node:assert/strict');
const {translateMessage} = require('./translation.cjs');
test('translate to each supported language, with source detection and original unchanged',async()=>{
  const text='Estoy en la entrada';
  const mock={en:'I am at the entrance',es:text,pt:'Estou na entrada',he:'אני בכניסה',fr:'Je suis à l’entrée',ru:'Я у входа',ar:'أنا عند المدخل'};
  const result=await translateMessage(text,async (source,target)=>{assert.equal(source,text);return {text:mock[target],source:'es'};});
  assert.deepEqual(result,{translations:mock,sourceLanguage:'es',translationStatus:'complete'});
});
test('provider failure preserves successful translations',async()=>{
  const result=await translateMessage('Hello',async (_,target)=>{if(target==='pt') throw Error('offline');return {text:({en:'Hello',es:'Hola',he:'שלום',fr:'Bonjour',ru:'Привет',ar:'مرحبا'})[target],source:'en'};});
  assert.equal(result.translationStatus,'failed');
  assert.deepEqual(result.translations,{en:'Hello',es:'Hola',he:'שלום',fr:'Bonjour',ru:'Привет',ar:'مرحبا'});
});
test('bad inputs never reach provider',async()=>{
  for(const input of [null,' ','x'.repeat(2001)]) assert.equal(await translateMessage(input,()=>assert.fail()),null);
});


const {processJobMessage} = require('./translation.cjs');

// Model Firestore transaction isolation and a separate immutable create snapshot.
function fixture({ride = {}, message = {}, activeAdmin = false} = {}) {
  const rideRef = {riderId: 'r1', driverId: 'd1', status: 'accepted', ...ride};
  const ref = {parent: {parent: rideRef}};
  const original = {senderId: 'r1', senderRole: 'rider', text: 'Hello', ...message};
  const snapshot = {ref, createTime: 1, data: () => original};
  const state = {value: {...original}, createTime: 1, calls: [], clock: 100};
  const tx = {
    async get(target) {
      if (target === rideRef) return {data: () => rideRef};
      if (target === 'admins/a1') return {data: () => ({active: activeAdmin})};
      assert.equal(target, ref);
      return {
        exists: Boolean(state.value),
        createTime: {isEqual: value => value === state.createTime},
        data: () => state.value
      };
    },
    update(target, update) {
      assert.equal(target, ref);
      assert.ok(state.value);
      Object.assign(state.value, update);
    }
  };
  let last = Promise.resolve();
  const db = {
    collection: name => ({doc: id => name + '/' + id}),
    runTransaction(fn) { last = last.then(() => fn(tx)); return last; }
  };
  state.start = (translate = async (_, lang) => ({text: lang, source: 'en'})) =>
    processJobMessage(snapshot, db, async (text, lang) => {
      state.calls.push(lang);
      return translate(text, lang);
    }, () => state.clock);
  return state;
}

test('unassigned, inactive, mismatched and malformed messages never reach Google', async () => {
  for (const options of [
    {ride: {driverId: null}}, {ride: {status: 'requested'}}, {ride: {status: 'completed'}},
    {message: {senderId: 'someone-else'}}, {message: {senderRole: 'driver'}},
    {message: {senderRole: 'admin', senderId: 'a1'}}, {message: {senderRole: 'other'}},
    {message: {senderId: 'a1/sub/path', senderRole: 'admin'}}, {message: {text: ' '}}
  ]) {
    const f = fixture(options);
    assert.equal(await f.start(), undefined);
    assert.equal(f.calls.length, 0);
    assert.equal(f.value.translationStatus, undefined);
  }
});

test('assigned riders, drivers and active admins retain the original and all language results', async () => {
  for (const options of [
    {}, {ride: {status: 'started'}, message: {senderId: 'd1', senderRole: 'driver'}},
    {ride: {status: 'arrived'}, message: {senderId: 'a1', senderRole: 'admin'}, activeAdmin: true}
  ]) {
    const f = fixture(options);
    assert.equal(await f.start(), 'complete');
    assert.equal(f.value.text, 'Hello');
    assert.deepEqual(f.value.translations, {en: 'en', es: 'es', pt: 'pt', he:'he',fr:'fr',ru:'ru',ar:'ar'});
    assert.equal(f.value.translationLeaseUntilMs, null);
  }
});

test('concurrent and late duplicate events share just one batch', async () => {
  const f = fixture();
  await Promise.all([f.start(), f.start(), f.start()]);
  await f.start();
  assert.equal(f.value.translationStatus, 'complete');
  assert.deepEqual(f.calls, ['en', 'es', 'pt', 'he', 'fr', 'ru', 'ar']);
});

test('a later delivery can recover an expired claim', async () => {
  const f = fixture();
  Object.assign(f.value, {translationStatus: 'pending', translationLeaseUntilMs: 200});
  await f.start();
  assert.equal(f.calls.length, 0);
  f.clock = 201;
  assert.equal(await f.start(), 'complete');
  assert.equal(f.calls.length, 7);
});

test('a deleted, changed, recreated or reclaimed message cannot be overwritten', async () => {
  for (const change of [
    f => {f.value = undefined;}, f => {f.value.text = 'Changed';},
    f => {f.createTime++;}, f => {f.value.translationLeaseUntilMs++;}
  ]) {
    const f = fixture();
    await f.start(async (_, lang) => {
      if (lang === 'en') change(f);
      return {text: lang};
    });
    assert.equal(f.value?.translations, undefined);
  }
});

test('only a transiently unavailable target is retried, at most once', async () => {
  const f = fixture();
  await f.start(async (_, lang) => {
    if (lang === 'es' && f.calls.filter(value => value === 'es').length === 1) throw {code: 14};
    if (lang === 'pt') throw {code: 13};
    return {text: lang};
  });
  assert.equal(f.value.translationStatus, 'failed');
  assert.deepEqual(f.value.translations, {en: 'en', es: 'es', he:'he',fr:'fr',ru:'ru',ar:'ar'});
  assert.deepEqual(f.calls.sort(), ['ar','en', 'es', 'es','fr','he', 'pt', 'pt','ru']);
});

test('quota and permission failures fall back to the original without repeated charges', async () => {
  const f = fixture();
  await f.start(async (_, lang) => {throw {code: lang === 'pt' ? 8 : 7};});
  await f.start();
  assert.equal(f.value.translationStatus, 'failed');
  assert.equal(f.value.text, 'Hello');
  assert.deepEqual(f.value.translations, {});
  assert.equal(f.calls.length, 7);
});

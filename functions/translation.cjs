const LANGUAGES = ['en', 'es', 'pt', 'he', 'fr', 'ru', 'ar'];

function validText(text) {
  return typeof text === 'string' && Boolean(text.trim()) && text.length <= 2000;
}

// Each target has its own retry budget. Never resend successful translations.
async function translateTarget(text, language, translate) {
  try {
    return await translate(text, language);
  } catch (error) {
    // gRPC INTERNAL and UNAVAILABLE. Do not retry quota or authorization errors.
    if (![13, 14].includes(error?.code)) throw error;
    await new Promise(resolve => setTimeout(resolve, 250));
    return translate(text, language);
  }
}

async function translateMessage(text, translate) {
  if (!validText(text)) return null;
  const translated = await Promise.allSettled(LANGUAGES.map(async language => {
    const result = await translateTarget(text, language, translate);
    if (!result || typeof result.text !== 'string' || !result.text.trim()) throw new Error('Invalid translation');
    return {language, text: result.text, source: result.source};
  }));
  const translations = {};
  const sources = [];
  for (const item of translated) {
    if (item.status !== 'fulfilled') continue;
    const {language, text, source} = item.value;
    translations[language] = text;
    if (source) sources.push(source === 'iw' ? 'he' : source);
  }
  const sourceLanguage = sources.length && sources.every(s => s === sources[0]) ? sources[0] : null;
  return {translations, sourceLanguage, translationStatus: Object.keys(translations).length === LANGUAGES.length ? 'complete' : 'failed'};
}

async function processJobMessage(snapshot, db, translate, now = Date.now) {
  const message = snapshot?.data();
  if (!message || !validText(message.text)) return;
  const {senderRole, senderId} = message;
  if (!['rider', 'driver', 'admin'].includes(senderRole) ||
      typeof senderId !== 'string' || !senderId || senderId.includes('/')) return;
  const ref = snapshot.ref;
  const rideRef = ref.parent.parent;
  function sameMessage(current) {
    if (!current.exists || !current.createTime.isEqual(snapshot.createTime)) return false;
    const value = current.data();
    return value.text === message.text && value.senderId === senderId && value.senderRole === senderRole;
  }

  // Firestore can deliver the same create event concurrently. Only one worker can
  // claim it. A later redelivery may recover a lease after the 60s function timeout.
  const lease = await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (!sameMessage(current)) return;
    const {translationStatus, translationLeaseUntilMs} = current.data();
    if (translationStatus && (translationStatus !== 'pending' || translationLeaseUntilMs > now())) return;
    const ride = (await tx.get(rideRef)).data();
    if (!ride?.driverId || !ride.riderId || !['accepted', 'started', 'arrived'].includes(ride.status)) return;
    if (senderRole === 'admin') {
      const admin = await tx.get(db.collection('admins').doc(senderId));
      if (admin.data()?.active !== true) return;
    } else if (ride[senderRole + 'Id'] !== senderId) return;
    const until = now() + 90000;
    tx.update(ref, {translationStatus: 'pending', translationLeaseUntilMs: until});
    return until;
  });
  if (!lease) return;

  // A transaction may be replayed by Firestore. Keep all billable work outside it.
  const result = await translateMessage(message.text, translate);
  return db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (!sameMessage(current) || current.data().translationStatus !== 'pending' ||
        current.data().translationLeaseUntilMs !== lease) return;
    tx.update(ref, {...result, translationLeaseUntilMs: null});
    return result.translationStatus;
  });
}

module.exports = {translateMessage, processJobMessage};

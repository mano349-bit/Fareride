const {onDocumentCreated} = require('firebase-functions/v2/firestore');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore} = require('firebase-admin/firestore');
const {TranslationServiceClient} = require('@google-cloud/translate');
const {translateMessage} = require('./translation.cjs');

initializeApp();
const db = getFirestore();
const client = new TranslationServiceClient();

exports.translateJobMessage = onDocumentCreated({
  document: 'rides/{rideId}/messages/{messageId}',
  region: 'us-central1',
  timeoutSeconds: 60,
  maxInstances: 5,
  retry: false
}, async event => {
  const snapshot = event.data;
  const message = snapshot?.data();
  if (!message || !['rider','driver','admin'].includes(message.senderRole)) return;
  const latest = await snapshot.ref.get();
  if (!latest.exists || latest.data().translationStatus) return;
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
  if (!project) throw new Error('Firebase project identity missing');
  const result = await translateMessage(message.text, async (text,targetLanguageCode) => {
    const [response] = await client.translateText({
      parent: `projects/${project}/locations/global`,
      contents: [text],
      mimeType: 'text/plain',
      targetLanguageCode
    }, {timeout: 15000});
    const translation = response.translations?.[0];
    return {text:translation?.translatedText, source:translation?.detectedLanguageCode || null};
  });
  if (!result) return;
  // Preserve the original and never recreate a removed document on a duplicate event.
  await db.runTransaction(async tx => {
    const current = await tx.get(snapshot.ref);
    if (current.exists && current.data().text === message.text && !current.data().translationStatus) tx.update(snapshot.ref,result);
  });
  if (result.translationStatus === 'failed') console.warn('Job message translation incomplete; original retained.');
});

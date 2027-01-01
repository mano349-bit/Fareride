const {onDocumentCreated} = require('firebase-functions/v2/firestore');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore} = require('firebase-admin/firestore');
const {TranslationServiceClient} = require('@google-cloud/translate').v3;
const {processJobMessage} = require('./translation.cjs');

initializeApp();
const db = getFirestore();
const client = new TranslationServiceClient();

async function translate(text, targetLanguageCode) {
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || await client.getProjectId();
  if (!project) throw new Error('Firebase project identity missing');
  const [response] = await client.translateText({
    parent: `projects/${project}/locations/global`,
    contents: [text],
    mimeType: 'text/plain',
    targetLanguageCode
  }, {timeout: 15000, retry: null});
  const translation = response.translations?.[0];
  return {text: translation?.translatedText, source: translation?.detectedLanguageCode || null};
}

exports.translateJobMessage = onDocumentCreated({
  document: 'rides/{rideId}/messages/{messageId}',
  region: 'us-central1',
  timeoutSeconds: 60,
  maxInstances: 5,
  retry: false
}, async event => {
  const status = await processJobMessage(event.data, db, translate);
  if (status === 'failed') console.warn('Job message translation incomplete; original retained.');
});

# FareRide English, Spanish and Portuguese

The language selector appears on the home page, driver/rider login and main apps, registration and related receipt/history screens. English is the fallback, with Spanish (Latin America) and Portuguese (Brazil) dictionaries. Preferences are saved locally per rider/driver role on the device; they do not sync across devices. The app uses the device language when no preference has been saved. This is an initial localization pass: some secondary screens, dynamic text, forms, receipts, notices, legal PDFs, and third-party widgets still use English.

The original message is unchanged: Firestore creates the same append-only chat message as before. A Firebase function uses Google Cloud Translation to auto-detect the text and generate translations to English, Spanish and Portuguese. Recipients see the version in their selected language; senders and administrators see the original. The user can expand the original or see it immediately while translation is pending/failed. Old messages are not backfilled. Only assigned job participants and admins can read the conversation under the existing rules. Clients cannot write translation fields; the Firebase function uses Admin SDK. Translation is not applied to private profile fields or uploaded documents. Tow-offer negotiation messages outside the shared live job chat are not included.

## Before deployment

1. Review privacy notice and provider terms: original live chat text will be processed by Google Cloud Translation. Set budgets and quotas; Firebase Blaze and Google Cloud Translation may incur charges. Do not enable billing without owner approval.
2. Enable Cloud Translation API in the linked Google Cloud project. Grant the Cloud Functions runtime service account the necessary Cloud Translation API User role and Firestore access. Verify the production Firestore location is compatible with the function region (currently us-central1).
3. Use an authenticated Firebase CLI checkout with Node 22. From repository root, run:
   ```sh
   cd functions && npm install && npm test && cd ..
   firebase deploy --only functions:translateJobMessage --project fareride-app-0907-349
   ```
4. Run a two-account staging check in all three languages: select language, refresh, send and receive messages, expand original, change preference during chat, test failed translation and confirm non-participants cannot read or update messages. Test real translation with a non-sensitive sample. Verify expected API cost and usage before enabling production.
5. Publish the frontend through the existing hosting process. No change to Firestore rules is required for this feature.

## Local tests

`node --test language.test.mjs job-chat-state.test.mjs functions/translation.test.cjs` runs deterministic mocked provider and chat permission/selection checks. Actual Firebase/Google integration, browser layouts, and native Android wrapper require staging verification.

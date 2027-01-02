import {getLanguage, translate as t} from './language.js';
import {messageDisplay} from './chat-translation.js';
import {CHAT_TEXT_LIMIT, chatParticipant, canSendChat, chatJobs, chatJobLabel, chatMessage, nextChatSelection} from './job-chat-state.js?v=20270101-language';

// The view owns subscriptions and drafts so switching jobs or accounts cannot mix conversations.
export function mountJobChat(host, transport) {
  host.innerHTML = `<h2>${t('Live job chat')}</h2>
    <p>${t('Messages are shared with the rider, assigned driver and FareRide Admin.')}</p>
    <label for="jobChatJob">${t('Job')}</label><select id="jobChatJob" aria-label="${t('Choose a job conversation')}"></select>
    <div class="job-chat-log" role="log" aria-label="${t('Job messages')}" aria-live="polite" aria-relevant="additions text" tabindex="0"></div>
    <form class="job-chat-form"><label for="jobChatText">${t('Message')}</label>
      <textarea id="jobChatText" rows="2" maxlength="${CHAT_TEXT_LIMIT}" placeholder="${t('Type a message…')}" disabled></textarea>
      <button type="submit" disabled>${t('Send message')}</button></form>
    <small class="job-chat-translation-disclosure">${t("Messages may be translated automatically by Google Cloud.")}</small>
    <p class="job-chat-status" role="status" aria-live="polite">${t('Sign in to use live job chat.')}</p>
    <button class="job-chat-retry" type="button" hidden>${t('Reconnect chat')}</button>`;
  const picker = host.querySelector('select'), log = host.querySelector('[role="log"]');
  const form = host.querySelector('form'), input = host.querySelector('textarea');
  const send = host.querySelector('button[type="submit"]'), retry = host.querySelector('.job-chat-retry'), status = host.querySelector('[role="status"]');
  let identity = null, jobs = [], selected = '', ride = null, ready = false, readError = '';
  let stopJobs, stopRide, stopMessages, sessionVersion = 0, threadVersion = 0, destroyed = false;
  const drafts = new Map(), sending = new Set();
  let lastStatus = 'Sign in to use live job chat.', lastMessages = [];
  function setStatus(source) {lastStatus = source; status.textContent = t(source);}
  function renderMessages(messages) {
    if (!identity) return;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const previousIds = Array.from(log.children, node => node.dataset.messageId).join('|');
    const openOriginals = new Set(Array.from(log.querySelectorAll('details[open]'), el => el.parentElement.dataset.messageId));
    const fragment = document.createDocumentFragment();
    for (const message of messages) {
      const row = document.createElement('div'); row.className = 'job-chat-message'; row.dataset.messageId = message.id;
      const own = message.senderId === identity.uid;
      const author = document.createElement('strong');
      const role = {rider:'Rider',driver:'Driver',admin:'FareRide Admin'}[message.senderRole] || 'Participant';
      author.textContent = (own ? t('You') + ' · ' : '') + t(role);
      const at = message.createdAt?.toDate?.();
      const time = document.createElement('small'); time.textContent = message.pending ? t('Sending…') : at ? at.toLocaleString(getLanguage()) : '';
      const view = messageDisplay(message, own || identity.role === 'admin', getLanguage());
      const text = document.createElement('p'); text.dir = 'auto'; text.textContent = view.text;
      row.append(author,time,text);
      if (view.status !== 'original') {
        const note = document.createElement('small');
        note.textContent = t(view.status === 'translated' ? 'Automatically translated' : view.status === 'failed' ? 'Translation unavailable; showing original.' : 'Original message (translation may follow)');
        row.append(note);
        if (view.status === 'translated') {
          const detail = document.createElement('details');
          detail.open = openOriginals.has(message.id);
          const summary = document.createElement('summary'); summary.textContent = t('Show original');
          const original = document.createElement('p'); original.dir = 'auto'; original.textContent = view.original;
          detail.append(summary,original); row.append(detail);
        }
      }
      fragment.append(row);
    }
    log.replaceChildren(fragment);
    if (!messages.length) log.textContent = t('No messages yet. Start the conversation.');
    if (nearBottom || !previousIds) log.scrollTop = log.scrollHeight;
  }
  function refreshLanguage() {
    host.querySelector('h2').textContent = t('Live job chat');
    host.querySelector('p').textContent = t('Messages are shared with the rider, assigned driver and FareRide Admin.');
    host.querySelector('label[for="jobChatJob"]').textContent = t('Job');
    host.querySelector('label[for="jobChatText"]').textContent = t('Message');
    host.querySelector('.job-chat-translation-disclosure').textContent = t('Messages may be translated automatically by Google Cloud.');
    picker.setAttribute('aria-label',t('Choose a job conversation'));
    log.setAttribute('aria-label',t('Job messages'));
    input.dir = 'auto'; input.placeholder = t('Type a message…'); retry.textContent = t('Reconnect chat');
    setStatus(lastStatus); pickerOptions(); controls();
    if (ready) renderMessages(lastMessages);
  }
  window.addEventListener('fareride-language-change',refreshLanguage);
  function controls() {
    const allowed = ready && !readError && canSendChat(ride, identity);
    input.disabled = !allowed;
    send.disabled = !allowed || sending.has(selected) || !input.value.trim();
    send.textContent = t(sending.has(selected) ? 'Sending…' : 'Send message');
  }
  function pickerOptions() {
    const available = [...jobs];
    picker.replaceChildren();
    if (!available.length) {
      const option = document.createElement('option');
      option.value = ''; option.textContent = t(identity ? 'No live jobs right now' : 'Sign in to see your jobs');
      picker.append(option);
    }
    for (const job of available) {
      const option = document.createElement('option'); option.value = job.id; option.textContent = chatJobLabel(job,t); picker.append(option);
    }
    picker.value = selected;
    picker.disabled = !identity || !available.length;
  }
  function clearThread() {
    threadVersion++; stopRide?.(); stopMessages?.(); stopRide = stopMessages = null;
    ride = null; ready = false; readError = ''; retry.hidden = true; lastMessages = []; log.replaceChildren();
  }
  function denyThread(message) {
    clearThread(); readError = message;
    setStatus(message); retry.hidden = false; controls();
  }
  function selectJob(id) {
    if (selected) drafts.set(selected, input.value);
    clearThread(); selected = id; input.value = drafts.get(id) || ''; pickerOptions(); controls();
    if (!id || !identity) {setStatus(identity ? 'Chat opens automatically when a driver accepts the job.' : 'Sign in to use live job chat.'); return;}
    setStatus('Connecting to this job’s chat…');
    const version = threadVersion, session = sessionVersion;
    const current = () => !destroyed && sessionVersion === session && threadVersion === version;
    stopRide = transport.watchRide(id, next => {
      if (!current()) return;
      if (!next || !chatParticipant(next, identity)) {denyThread('This conversation is no longer available to your account.'); return;}
      ride = {...next, id};
      if (!canSendChat(ride, identity)) {
        jobs = jobs.filter(job => job.id !== id);
        drafts.delete(id); input.value = '';
        selectJob(nextChatSelection(jobs, '', identity)); return;
      }
      pickerOptions(); controls();
      if (!stopMessages) stopMessages = transport.watchMessages(id, messages => {
        if (!current() || !chatParticipant(ride, identity)) return;
        lastMessages = messages; renderMessages(messages);
        ready = true; readError = ''; controls();
        setStatus(canSendChat(ride, identity) ? 'Live chat ready. Showing the latest 100 messages.' : 'Job ended. This conversation is read-only.');
      }, () => {
        if (current()) denyThread('Chat could not connect. Choose Reconnect chat. Contact FareRide Admin if this continues.');
      });
    }, () => {if (current()) denyThread('Unable to access this job’s chat. Contact FareRide Admin.');});
  }
  function sessionChanged(next) {
    if (destroyed) return;
    sessionVersion++; stopJobs?.(); stopJobs = null; clearThread();
    identity = next; selected = ''; jobs = []; drafts.clear(); sending.clear(); input.value = '';
    pickerOptions(); controls(); setStatus(next ? 'Loading live jobs…' : 'Sign in to use live job chat.');
    if (!next) return;
    const version = sessionVersion;
    stopJobs = transport.watchJobs(next, rides => {
      if (destroyed || version !== sessionVersion) return;
      jobs = chatJobs(rides, identity);
      const target = nextChatSelection(jobs, selected, identity);
      if (target !== selected) selectJob(target);
      else {pickerOptions(); if (!selected) setStatus('Chat opens automatically when a driver accepts the job.');}
    }, () => {
      if (destroyed || version !== sessionVersion) return;
      setStatus('Unable to load live jobs. Choose Reconnect chat.'); retry.hidden = false;
    });
  }
  retry.addEventListener('click', () => sessionChanged(identity));
  picker.addEventListener('change', () => selectJob(picker.value));
  input.addEventListener('input', () => {drafts.set(selected, input.value); controls();});
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!ready || readError || sending.has(selected)) return;
    let message;
    try {message = chatMessage(ride, identity, input.value);} catch (error) {setStatus(error.message); return;}
    const id = selected, version = sessionVersion, raw = input.value;
    drafts.set(id, raw); sending.add(id); controls(); setStatus('Sending message…');
    try {
      await transport.sendMessage(id, message);
      if (destroyed || version !== sessionVersion) return;
      if (drafts.get(id) === raw) drafts.delete(id);
      if (selected === id && input.value === raw) input.value = '';
      if (selected === id) setStatus('Message sent.');
    } catch {
      if (!destroyed && version === sessionVersion && selected === id) setStatus('Message was not sent. Your text is saved here; check your connection and try again.');
    } finally {
      if (!destroyed && version === sessionVersion) {sending.delete(id); controls();}
    }
  });
  const stopSession = transport.watchSession(sessionChanged);
  return {destroy() {destroyed = true; window.removeEventListener('fareride-language-change',refreshLanguage); sessionVersion++; stopSession?.(); stopJobs?.(); clearThread(); identity = null; selected = ''; drafts.clear(); sending.clear(); host.replaceChildren();}};
}


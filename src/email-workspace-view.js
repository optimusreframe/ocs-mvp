import { suggestEmailClaimMatches } from './email-match-suggestions.js';
import { translatePortalPreviewText } from './portal-preview-i18n.js';

export function renderEmailWorkspace(context) {
  const {
    state, localEmailMatchRecords, localApiDemoActor, loadLocalEmailMatchRecords, localEmailApprovalDrafts,
    emailClaimContext, emailMatchFor, emailDemoSourceMessageIds, emailDemoClaimCandidates, isEmailThreadFlagged,
    emailClaimMatchLabel, localApiHasCapability, ensureLocalEmailIntakeDrafts,
  } = context;
  const tr = (value) => translatePortalPreviewText(value, state.uiLanguage);
  const screen = document.getElementById('email'); if (!screen) return;
  screen.querySelector('[data-email-workspace-loader]')?.remove(); screen.removeAttribute('aria-busy');
  if(import.meta.env.DEV&&screen.classList.contains('active')&&(!localEmailMatchRecords.loaded||localEmailMatchRecords.actor!==localApiDemoActor()))void loadLocalEmailMatchRecords();
  const list = screen.querySelector('.mailmid'); if (!list) return;
  let associationNotice=list.querySelector('.mail-match-store-state');
  if(import.meta.env.DEV){if(!associationNotice){associationNotice=document.createElement('p');associationNotice.className='smalltxt mail-match-store-state';associationNotice.setAttribute('aria-live','polite');list.prepend(associationNotice)}associationNotice.replaceChildren();const failed=Boolean(localEmailMatchRecords.error||localEmailMatchRecords.pageError);associationNotice.setAttribute('role',failed?'alert':'status');associationNotice.textContent=localEmailMatchRecords.busy?(localEmailMatchRecords.moreBusy?tr('Cargando más asociaciones ficticias…'):tr('Cargando asociaciones de mensajes ficticios desde la base local…')):localEmailMatchRecords.error?tr(`No se pudieron cargar las asociaciones: ${localEmailMatchRecords.error} `):localEmailMatchRecords.pageError?tr(`No se pudo cargar la página siguiente: ${localEmailMatchRecords.pageError} `):tr('Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado.');if(failed){const retry=document.createElement('button');retry.type='button';retry.className='btn sm';retry.dataset.localEmailMatchRetry='';retry.textContent=tr('Reintentar');associationNotice.append(retry)}if(localEmailMatchRecords.nextCursor){const more=document.createElement('button');more.type='button';more.className='btn sm';more.dataset.localEmailMatchMore='';more.disabled=localEmailMatchRecords.busy;more.textContent=localEmailMatchRecords.moreBusy?tr('Cargando…'):tr('Cargar más asociaciones');associationNotice.append(document.createTextNode(' '),more)}}else associationNotice?.remove();
  list.querySelectorAll('.mailthread[data-local-thread]').forEach((row) => row.remove());
  (state.communications || []).forEach((item) => {
    const row = document.createElement('div'); row.className = 'mailthread'; row.dataset.localThread = item.id; row.dataset.threadName = item.title;
    const title = document.createElement('b'); title.textContent = item.title || 'Borrador local';
    const content = document.createElement('p'); content.textContent = `${item.contact || 'Contacto ficticio'} · ${item.content || ''}`;
    const meta = document.createElement('small'); meta.textContent = `${item.status || 'Borrador local'} · no enviado`;
    row.append(title, content, meta); list.append(row);
  });
  list.querySelectorAll('.mailthread[data-approval-draft]').forEach((row)=>row.remove());
  for(const item of localEmailApprovalDrafts.items){
    const row=document.createElement('div');row.className='mailthread';row.dataset.approvalDraft=item.id;row.dataset.threadName=item.title;row.dataset.emailId=item.id;
    const classification=item.actionType==='email_classification';
    const title=document.createElement('b');title.textContent=item.title||(classification?'Clasificación pendiente':'Borrador de email');
    const content=document.createElement('p');content.textContent=classification?(item.status==='approved'?'Clasificación confirmada · asociación local al claim':'Mensaje sintético · asociar cliente y claim en revisión humana'):`${item.preview?.recipientLabel||'Destinatario demo'} · ${item.preview?.subject||item.summary||'Sin asunto'}`;
    const meta=document.createElement('small');meta.textContent=`${classification&&item.status==='approved'?'Asociación guardada':({draft:'Borrador',pending:'Pendiente de revisión',approved:'Aprobado · sin ejecutar',rejected:'Rechazado',cancelled:'Cancelado'}[item.status]||item.status)} · ${classification?'clasificación local':'API local'} · sin envío`;
    row.append(title,content,meta);list.append(row);
  }
  const threads = [...list.querySelectorAll('.mailthread')];
  let claimContextBanner=list.querySelector('.mail-claim-context');
  if(emailClaimContext){
    if(!claimContextBanner){claimContextBanner=document.createElement('section');claimContextBanner.className='mail-claim-context module-note';claimContextBanner.setAttribute('aria-label','Filtro del expediente');list.prepend(claimContextBanner)}
    claimContextBanner.replaceChildren();const contextLabel=document.createElement('span');contextLabel.textContent=tr(`Expediente ${emailClaimContext.reference} · Inbox limitado a emails asociados localmente a este claim. “Needs matching” sigue mostrando la cola general.`);const clear=document.createElement('button');clear.type='button';clear.className='btn sm';clear.dataset.emailClaimContextClear='';clear.textContent=tr('Quitar filtro');claimContextBanner.append(contextLabel,clear);
  }else claimContextBanner?.remove();
  threads.forEach((row) => { row.setAttribute('role', 'button'); row.setAttribute('tabindex', '0'); row.dataset.emailId=row.querySelector('b')?.textContent.trim()||row.dataset.threadName||'';row.dataset.emailSourceId=emailDemoSourceMessageIds[row.dataset.emailId]||''; });
  const selectedName = state.activeEmail || threads[0]?.querySelector('b')?.textContent.trim() || '';
  const folder = state.emailFolder || 'Inbox';
  const folderMatchers = {
    Inbox: (row) => !row.dataset.localThread&&!row.dataset.approvalDraft&&row.dataset.archived!=='true'&&(!emailClaimContext||emailMatchFor(row.dataset.emailId)===emailClaimContext.claimId),
    Starred: (row) => row.dataset.starred === 'true'&&row.dataset.archived!=='true',
    Sent: () => false,
    Drafts: (row) => row.dataset.archived!=='true'&&Boolean(row.dataset.localThread||row.dataset.approvalDraft),
    'Needs matching': (row) => row.dataset.archived!=='true'&&!emailMatchFor(row.dataset.emailId) && ['ambiguous','unmatched'].includes(row.dataset.emailMatchDisposition),
    'Unrelated emails': (row) => row.dataset.archived!=='true'&&!emailMatchFor(row.dataset.emailId) && /no claim created/i.test(row.innerText),
    Archived: (row) => row.dataset.archived === 'true',
  };
  threads.forEach((row) => {
    const name = row.querySelector('b')?.textContent.trim() || row.dataset.threadName;
    const isInboxMessage=!row.dataset.localThread&&!row.dataset.approvalDraft,isRead=isEmailThreadFlagged(state.emailRead,name);
    row.dataset.starred=String(isEmailThreadFlagged(state.emailStarred,name));row.dataset.archived=String(isEmailThreadFlagged(state.emailArchived,name));row.dataset.unread=String(isInboxMessage&&!isRead);row.classList.toggle('email-unread',isInboxMessage&&!isRead);
    if(isInboxMessage){const small=row.querySelector('small');if(small&&!row.dataset.emailDemoOriginalMeta)row.dataset.emailDemoOriginalMeta=small.textContent;const name=row.querySelector('b')?.textContent.trim()||row.dataset.threadName||'';const preview=row.querySelector('p')?.textContent.trim()||'';const sourceMeta=row.dataset.emailDemoOriginalMeta||small?.textContent||'';const suggestion=suggestEmailClaimMatches({messageText:`${name} ${preview}`,claims:emailDemoClaimCandidates(),ambiguousHint:/possible match:\s*\d+\s+claims/i.test(sourceMeta)});row.dataset.emailMatchDisposition=suggestion.status;const summary=suggestion.status==='suggested'?'Suggested · demo':suggestion.status==='ambiguous'?'Ambiguous · review':'Unmatched · classify';if(small){const original=row.dataset.emailDemoOriginalMeta||'';const prefix=original.split(/\s*·\s*(?:Suggested match|Review suggestion|Possible match)/i)[0].trim();small.textContent=prefix?`${prefix} · ${summary}`:summary;}}
    row.classList.toggle('sel', name === selectedName);
    row.hidden = !folderMatchers[folder]?.(row);
    const matchedClaim=emailMatchFor(name);let association=row.querySelector('.demo-match-status');if(matchedClaim){if(!association){association=document.createElement('small');association.className='demo-match-status';row.append(association)}association.textContent=`Asociado a ${emailClaimMatchLabel(matchedClaim)} · demo`}else association?.remove();
  });
  const mailHead=screen.querySelector('.mailmidhead'),unreadCount=threads.filter(row=>!row.hidden&&row.dataset.unread==='true'&&row.dataset.archived!=='true').length;if(mailHead){if(mailHead.firstChild)mailHead.firstChild.textContent=`${tr(folder)}${emailClaimContext&&folder==='Inbox'?` · ${emailClaimContext.reference}`:''} `;const unreadLabel=mailHead.querySelector('.smalltxt');if(unreadLabel)unreadLabel.textContent=tr(`· ${unreadCount} unread`)}
  for(const folderName of ['Inbox','Starred','Drafts','Needs matching','Unrelated emails','Archived']){const mailbox=screen.querySelector(`.mailbox[data-email-folder="${folderName}"]`);if(!mailbox)continue;const count=threads.filter(row=>folderMatchers[folderName]?.(row)).length;let badge=mailbox.querySelector('.mailbox-count, span');if(count){if(!badge){badge=document.createElement('span');mailbox.append(badge)}badge.classList.add('mailbox-count');badge.textContent=String(count)}else badge?.remove()}
  let empty = list.querySelector('.mail-folder-empty');
  if (!threads.some((row) => !row.hidden)) {
    if (!empty) { empty = document.createElement('p'); empty.className = 'smalltxt mail-folder-empty'; empty.setAttribute('role', 'status'); list.append(empty); }
    empty.textContent = tr(folder === 'Sent' ? 'No se envió ningún correo real desde esta demo.' : folder==='Unrelated emails'?'No hay emails sintéticos pendientes de clasificación.':emailClaimContext&&folder==='Inbox'?`No hay emails asociados al expediente ${emailClaimContext.reference}. Puedes revisar “Needs matching” para clasificar mensajes manualmente.`:`No hay mensajes sintéticos en “${folder}”.`);
  } else empty?.remove();
  const firstThread = threads.find((row) => !row.hidden && (row.querySelector('b')?.textContent.trim() || row.dataset.threadName) === selectedName) || threads.find((row) => !row.hidden);
  if (firstThread) {
    state.activeEmail = firstThread.querySelector('b')?.textContent.trim() || firstThread.dataset.threadName;
    firstThread.classList.add('sel');
    const name = firstThread.querySelector('b')?.textContent.trim() || firstThread.dataset.threadName || '';
    const title = firstThread.querySelector('b')?.textContent.trim() || 'Borrador de demo';
    const summary = firstThread.querySelector('p')?.textContent.trim() || 'Mensaje sintético de demostración.';
    const content = screen.querySelector('.mailcontent');
    if(content)content.hidden=false;
    const heading = content?.querySelector('h3'); if (heading) heading.textContent = title;
    const body = content?.querySelector(':scope > p'); if (body) body.textContent = `${summary}\n\nContenido sintético para revisión local. Ningún mensaje se envió.`;
    const sourceMailbox=name==='New lead form'?'info@example.invalid':state.selectedMailbox||'claims@example.invalid';const senderLabel={'Citizens Claims · Maria Gonzalez':'Citizens Claims Department','Robert Diaz':'Robert Diaz','Tower Hill · David Chen':'Tower Hill Claims','Harbor Mitigation LLC':'Harbor Mitigation LLC','New lead form':'New lead form · web intake'}[name]||`${name} · demo`;
    const sender=content?.querySelector(':scope > .row:first-child .smalltxt');if(sender)sender.textContent=`${senderLabel} · ${sourceMailbox} · datos sintéticos`;
    const avatar=content?.querySelector('.row.mt .miniavatar');if(avatar)avatar.textContent=({'Citizens Claims · Maria Gonzalez':'CC','Robert Diaz':'RD','Tower Hill · David Chen':'TH','Harbor Mitigation LLC':'HM','New lead form':'NL'}[name]||'DM');
    const senderDetail=content?.querySelector('.row.mt .smalltxt');if(senderDetail){senderDetail.dataset.demoEmailSender='';senderDetail.textContent=`${senderLabel}\nto ${sourceMailbox} · datos sintéticos`}
    const status=content?.querySelector('.row.mt .pill');if(status){const matched=emailMatchFor(name);const unmatched=/no claim created/i.test(firstThread.innerText)&&!matched;status.textContent=matched?`Asociado localmente · ${emailClaimMatchLabel(matched)}`:unmatched?'Sin asociación · pendiente de clasificar':'Relación sugerida · demo';status.classList.toggle('green',Boolean(matched));status.classList.toggle('amber',unmatched)}
    const english=state.uiLanguage==='en';const attachment=content?.querySelector('.card.flat');const attachmentCount=Number(firstThread.querySelector('small')?.textContent.match(/(\d+) attachments?/i)?.[1]||0)||(/attached/i.test(firstThread.innerText)?2:0);if(attachment){attachment.hidden=attachmentCount===0;const attachmentName=attachment.querySelector('b');if(attachmentName)attachmentName.textContent=attachmentCount===1?'Archivo adjunto · demo':`${attachmentCount} archivos adjuntos · demo`;const attachmentNote=attachment.querySelector('.smalltxt');if(attachmentNote)attachmentNote.textContent=attachmentCount?(english?'Synthetic attachments · sample PDF download only; no Gmail file was received.':`Adjuntos sintéticos · descarga solo un PDF de muestra; Gmail no entregó archivos.`):'Sin adjuntos';const preview=attachment.querySelector('button');if(preview){preview.type='button';preview.dataset.emailAttachmentPreview='';preview.dataset.attachmentCount=String(attachmentCount);preview.textContent=english?'Preview sample':'Vista previa demo'}}
    const sourceMeta=firstThread.dataset.emailDemoOriginalMeta||firstThread.querySelector('small')?.textContent||'';const suggestion=suggestEmailClaimMatches({messageText:`${name} ${firstThread.querySelector('p')?.textContent.trim()||''}`,claims:emailDemoClaimCandidates(),ambiguousHint:/possible match:\s*\d+\s+claims/i.test(sourceMeta)});const matchConfidence=content?.querySelector('.pill.violet');if(matchConfidence){const matched=emailMatchFor(name);const statusLabel=suggestion.status==='suggested'?'Match · demo':suggestion.status==='ambiguous'?(english?'Ambiguous · review':'Ambigua · revisar'):(english?'No match':'Sin coincidencia');matchConfidence.textContent=matched?(english?'Association saved locally':'Asociación guardada localmente'):statusLabel;}
    const matchHint=content?.querySelector('.row.mt .smalltxt:not([data-demo-email-sender])');if(matchHint)void import('./email-match-review-copy.js').then(({describeEmailClaimMatchSuggestion})=>{if(matchHint.isConnected)matchHint.textContent=describeEmailClaimMatchSuggestion(suggestion,english?'en':'es')});
    const replySource=content?.querySelector('.replybox .smalltxt');if(replySource)replySource.textContent=`Borrador desde ${state.selectedMailbox||sourceMailbox} · hilo de demo · no se envía`;
    const matchButton = [...(content?.querySelectorAll('button') || [])].find((button) => /change claim|match to claim/i.test(button.innerText));
    if (matchButton) {matchButton.dataset.emailId = state.activeEmail;if(/no claim created/i.test(firstThread.innerText)&&!emailMatchFor(state.activeEmail))matchButton.textContent='Match to claim';else matchButton.textContent='Change claim'}
    const sourceMessageId=emailDemoSourceMessageIds[name];const needsClassification=Boolean(sourceMessageId)&&/no claim created/i.test(firstThread.innerText)&&!emailMatchFor(name);
    let classifyButton=content?.querySelector('[data-email-classify]');
    if(needsClassification&&content){if(!classifyButton){classifyButton=document.createElement('button');classifyButton.type='button';classifyButton.className='btn sm';classifyButton.dataset.emailClassify='';matchButton?.after(classifyButton)}const pending=localEmailApprovalDrafts.items.some(item=>item.actionType==='email_classification'&&item.preview?.sourceMessageId===sourceMessageId&&['draft','pending'].includes(item.status));classifyButton.dataset.sourceMessageId=sourceMessageId;classifyButton.dataset.messageTitle=name;classifyButton.textContent=pending?'Clasificación pendiente · cola local':'Enviar a clasificación · revisión humana';classifyButton.disabled=pending}else classifyButton?.remove();
    content?.querySelector('[data-email-integration-envelope]')?.remove();
    if(sourceMessageId&&content&&context.canQueueSyntheticInbox?.()&&typeof context.queueSyntheticEmailToIntegrationInbox==='function'){
      const envelopeButton=document.createElement('button');envelopeButton.type='button';envelopeButton.className='btn sm';envelopeButton.dataset.emailIntegrationEnvelope='';envelopeButton.dataset.sourceMessageId=sourceMessageId;envelopeButton.textContent='Add metadata-only reference to OCS inbox';
      envelopeButton.setAttribute('aria-label','Add only a synthetic email reference to the local OCS integration inbox');
      envelopeButton.addEventListener('click',()=>context.queueSyntheticEmailToIntegrationInbox(sourceMessageId,envelopeButton));
      (classifyButton||matchButton||content.querySelector('.replybox .row'))?.after(envelopeButton);
    }
  } else {const content=screen.querySelector('.mailcontent');if(content)content.hidden=true;}
  const folderHeader = list.querySelector('.mailmidhead');
  if (folderHeader) { const text = [...folderHeader.childNodes].find((node) => node.nodeType === Node.TEXT_NODE); if (text) text.textContent = `${tr(folder)} · ${state.selectedMailbox || 'claims@example.invalid'} `; const count=folderHeader.querySelector('.smalltxt');if(count){const visibleCount=threads.filter(row=>!row.hidden).length;count.textContent=tr(folder==='Inbox'?`· ${visibleCount} mensajes demo · ${unreadCount} sin leer`:`· ${visibleCount} mensajes demo`);} }
  let approvalStatus=list.querySelector('.mail-approval-load-status');
  if(folder==='Drafts'&&import.meta.env.DEV&&(localEmailApprovalDrafts.busy||localEmailApprovalDrafts.error||localEmailApprovalDrafts.pageError||localEmailApprovalDrafts.nextCursor)){
    if(!approvalStatus){approvalStatus=document.createElement('p');approvalStatus.className='smalltxt mail-approval-load-status';approvalStatus.setAttribute('role','status');folderHeader?.after(approvalStatus)}
    approvalStatus.replaceChildren();approvalStatus.textContent=localEmailApprovalDrafts.busy?(localEmailApprovalDrafts.moreBusy?tr('Cargando más propuestas locales…'):tr('Cargando propuestas locales…')):localEmailApprovalDrafts.error||localEmailApprovalDrafts.pageError?tr(`No se completó la carga: ${localEmailApprovalDrafts.error||localEmailApprovalDrafts.pageError}`):tr(`Borradores de email cargados: ${localEmailApprovalDrafts.items.length} · datos sintéticos`);
    if(localEmailApprovalDrafts.error&&localApiHasCapability('approvals.read')){const retry=document.createElement('button');retry.type='button';retry.className='btn sm';retry.dataset.emailDraftsRefresh='';retry.textContent='Reintentar carga';approvalStatus.append(' ');approvalStatus.append(retry)}
    if(localEmailApprovalDrafts.pageError&&localEmailApprovalDrafts.nextCursor&&localApiHasCapability('approvals.read')){const retryPage=document.createElement('button');retryPage.type='button';retryPage.className='btn sm';retryPage.dataset.emailDraftsNext='';retryPage.textContent='Reintentar página';approvalStatus.append(' ',retryPage)}
    else if(localEmailApprovalDrafts.nextCursor){const more=document.createElement('button');more.type='button';more.className='btn sm';more.dataset.emailDraftsNext='';more.disabled=localEmailApprovalDrafts.busy;more.textContent=localEmailApprovalDrafts.moreBusy?'Cargando…':'Cargar más propuestas';approvalStatus.append(' ',more)}
  }else approvalStatus?.remove();
  screen.querySelectorAll('.mailbox[data-email-folder]').forEach((item)=>item.classList.toggle('active',item.dataset.emailFolder===folder));
  screen.querySelectorAll('.mailbox[data-email-mailbox]').forEach((item)=>item.classList.toggle('active',item.dataset.emailMailbox===(state.selectedMailbox||'claims@example.invalid')));
  void ensureLocalEmailIntakeDrafts().then(drafts=>drafts?.render());
}

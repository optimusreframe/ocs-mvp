export function renderDocumentStudioView(context) {
  const {document,state,documentStudioPdfGenerating}=context;
  const screen = document.getElementById('templates');
  const head = screen?.querySelector('.screenhead');
  if (!screen || !head) return;
  let panel = screen.querySelector('.demo-document-studio');
  if (!panel) { panel = document.createElement('section'); panel.className = 'card demo-document-studio'; panel.setAttribute('aria-labelledby', 'document-studio-title'); head.after(panel); }
  if (!state.documentMappings?.length) {
    state.documentMappings = [
      { id: 'map-policyholder', pdfField: 'insured_name', ocsField: 'Policyholder · nombre visible' },
      { id: 'map-loss-address', pdfField: 'property_address', ocsField: 'Claim · dirección de pérdida' },
      { id: 'map-loss-date', pdfField: 'loss_date', ocsField: 'Claim · fecha de pérdida' },
      { id: 'map-carrier', pdfField: 'carrier_name', ocsField: 'Claim · aseguradora' },
    ];
  }
  if (state.documentPreview) {
    const selectedTemplate = state.selectedDocumentTemplate || [...new Set(['Letter of Representation · demo', ...state.templates.map((item) => item.title).filter(Boolean)])][0];
    const selectedClaim = state.selectedDocumentClaim || state.activeDemoClaimId || state.demoJourneyClaimId || state.claims[0]?.ocsId || '';
    const previewMatches = state.documentPreview.template === selectedTemplate
      && state.documentPreview.claimId === selectedClaim
      && Array.isArray(state.documentPreview.fields)
      && state.documentPreview.fields.length === state.documentMappings.length
      && state.documentPreview.fields.every((field, index) => {
        const mapping = state.documentMappings[index];
        return field.id === mapping.id && field.pdfField === mapping.pdfField && field.ocsField === mapping.ocsField;
      });
    if (!previewMatches) state.documentPreview = null;
  }
  panel.replaceChildren();
  const top = document.createElement('div'); top.className = 'cardhead';
  const copy = document.createElement('div'); const title = document.createElement('h2'); title.id = 'document-studio-title'; title.className = 'cardtitle'; title.textContent = 'Document Studio · mapeo y preview';
  const desc = document.createElement('p'); desc.className = 'cardsub'; desc.textContent = 'Mapea campos ficticios, previsualiza valores y descarga un PDF sintético del claim. No rellena un PDF legal ni lo adjunta o envía.'; copy.append(title, desc);
  const add = document.createElement('button'); add.type = 'button'; add.className = 'btn sm'; add.dataset.studioAction = 'add-mapping'; add.textContent = '＋ Agregar campo'; top.append(copy, add); panel.append(top);
  const controls = document.createElement('div'); controls.className = 'document-studio-controls';
  const templateLabel = document.createElement('label'); templateLabel.className = 'field'; templateLabel.textContent = 'Template demo';
  const template = document.createElement('select'); template.dataset.studioField = 'template';
  const templateNames = [...new Set(['Letter of Representation · demo', ...state.templates.map((item) => item.title).filter(Boolean)])];
  templateNames.forEach((name) => { const option = document.createElement('option'); option.value = name; option.textContent = name; template.append(option); });
  template.value = state.selectedDocumentTemplate || templateNames[0] || '';
  templateLabel.append(template);
  const claimLabel = document.createElement('label'); claimLabel.className = 'field'; claimLabel.textContent = 'Claim de preview';
  const claimSelect = document.createElement('select'); claimSelect.dataset.studioField = 'claim';
  state.claims.forEach((claim) => { const option = document.createElement('option'); option.value = claim.ocsId; option.textContent = `${claim.ocsId} · ${claim.customer}`; claimSelect.append(option); });
  claimSelect.value = state.selectedDocumentClaim || state.activeDemoClaimId || state.demoJourneyClaimId || state.claims[0]?.ocsId || '';
  if (!state.claims.length) { const option = document.createElement('option'); option.textContent = 'Crea un claim demo primero'; option.value = ''; claimSelect.append(option); }
  claimLabel.append(claimSelect); controls.append(templateLabel, claimLabel);
  const actions = document.createElement('div'); actions.className = 'actions';
  [['preview', 'Actualizar preview'], ['generate', documentStudioPdfGenerating ? 'Generando PDF demo…' : 'Generar documento demo']].forEach(([action, label]) => { const button = document.createElement('button'); button.type = 'button'; button.className = action === 'generate' ? 'btn primary' : 'btn'; button.dataset.studioAction = action; button.textContent = label; button.disabled = action === 'generate' && documentStudioPdfGenerating; actions.append(button); });
  controls.append(actions); panel.append(controls);
  const mapWrap = document.createElement('div'); mapWrap.className = 'document-studio-mappings';
  state.documentMappings.forEach((mapping) => {
    const row = document.createElement('div'); row.className = 'document-studio-mapping'; row.dataset.mappingId = mapping.id;
    const pdf = document.createElement('input'); pdf.type = 'text'; pdf.value = mapping.pdfField; pdf.placeholder = 'Campo PDF'; pdf.setAttribute('aria-label', 'Nombre del campo del template'); pdf.dataset.mappingField = 'pdfField';
    const arrow = document.createElement('span'); arrow.textContent = '→';
    const source = document.createElement('select'); source.setAttribute('aria-label', 'Campo de origen OCS'); source.dataset.mappingField = 'ocsField';
    ['Policyholder · nombre visible', 'Claim · dirección de pérdida', 'Claim · fecha de pérdida', 'Claim · aseguradora', 'Claim · identificador OCS', 'Agencia · nombre comercial'].forEach((value) => { const option = document.createElement('option'); option.value = value; option.textContent = value; source.append(option); }); source.value = mapping.ocsField;
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn sm danger'; remove.dataset.studioAction = 'remove-mapping'; remove.textContent = 'Quitar';
    row.append(pdf, arrow, source, remove); mapWrap.append(row);
  });
  panel.append(mapWrap);
  const preview = document.createElement('div'); preview.className = 'document-studio-preview'; preview.setAttribute('aria-live', 'polite');
  if (state.documentPreview) {
    const heading = document.createElement('strong'); heading.textContent = `${state.documentPreview.template} · ${state.documentPreview.claimId}`; preview.append(heading);
    state.documentPreview.fields.forEach((field) => { const line = document.createElement('div'); const label = document.createElement('b'); label.textContent = `[${field.pdfField}]`; line.append(label, document.createTextNode(` ${field.value}`)); preview.append(line); });
    const note = document.createElement('small'); note.textContent = 'Vista previa sintética · no es un documento legal ni un archivo final.'; preview.append(note);
  } else preview.textContent = 'La vista previa rellenará los campos con datos sintéticos del claim seleccionado.';
  panel.append(preview);
}


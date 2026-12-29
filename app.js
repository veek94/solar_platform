const STORE_KEY = 'sunwise-platform-v1';
const appHandlerDefaults = Object.freeze({
  acceptQuote: acceptQuoteBase,
  aggregateLoadBreakdownMarkup: aggregateLoadBreakdownMarkupBase,
  aggregateLoadValues: aggregateLoadValuesBase,
  addEquipmentModal: addEquipmentModalBase,
  billingView: billingViewBase,
  bootAuth: bootAuthBase,
  bootCustomerPortal: bootCustomerPortalBase,
  catalogView: catalogViewBase,
  closeModal: closeModalBase,
  commitInvoiceRevision: commitInvoiceRevisionBase,
  computeBudgetOptions: computeBudgetOptionsBase,
  createProject: createProjectBase,
  customerPreview: customerPreviewBase,
  editProjectSurveyModal: editProjectSurveyModalBase,
  equipmentCard: equipmentCardBase,
  issueFullInvoice: issueFullInvoiceBase,
  newProjectModal: newProjectModalBase,
  quoteEditRow: quoteEditRowBase,
  quoteItems: quoteItemsBase,
  recordPayment: recordPaymentBase,
  refreshCustomerPortal: refreshCustomerPortalBase,
  render: renderBase,
  renderCustomerPortal: renderCustomerPortalBase,
  renderProjectModal: renderProjectModalBase,
  saveEditedQuote: saveEditedQuoteBase,
  saveEquipment: saveEquipmentBase,
  saveProjectSurvey: saveProjectSurveyBase,
  saveStagedInvoice: saveStagedInvoiceBase,
  showInvoiceRevisionPreview: showInvoiceRevisionPreviewBase,
  showModal: showModalBase,
  sizingBreakdownMarkup: sizingBreakdownMarkupBase,
  sizingControlsMarkup: sizingControlsMarkupBase,
  stagedInvoiceModal: stagedInvoiceModalBase,
  submitCustomerChange: submitCustomerChangeBase,
  updateAggregatePreview: updateAggregatePreviewBase,
  updateSizing: updateSizingBase
});
const appHandlerExtensions = new Map();
function registerAppHandlerExtension(name, extension) {
  const current = appHandlerExtensions.get(name) || appHandlerDefaults[name];
  if (typeof current !== 'function') throw new Error('Unknown app handler: ' + name);
  appHandlerExtensions.set(name, extension(current));
}
function invokeAppHandler(name, args) {
  const current = appHandlerExtensions.get(name) || appHandlerDefaults[name];
  return current(...args);
}
window.SunwiseAppHandlers = Object.freeze({ extend: registerAppHandlerExtension });
function aggregateLoadBreakdownMarkup(...args) { return invokeAppHandler('aggregateLoadBreakdownMarkup', args); }
function aggregateLoadValues(...args) { return invokeAppHandler('aggregateLoadValues', args); }
function acceptQuote(...args) { return invokeAppHandler("acceptQuote", args); }
function addEquipmentModal(...args) { return invokeAppHandler("addEquipmentModal", args); }
function billingView(...args) { return invokeAppHandler("billingView", args); }
function bootAuth(...args) { return invokeAppHandler("bootAuth", args); }
function bootCustomerPortal(...args) { return invokeAppHandler("bootCustomerPortal", args); }
function catalogView(...args) { return invokeAppHandler("catalogView", args); }
function closeModal(...args) { return invokeAppHandler('closeModal', args); }
function commitInvoiceRevision(...args) { return invokeAppHandler("commitInvoiceRevision", args); }
function computeBudgetOptions(...args) { return invokeAppHandler("computeBudgetOptions", args); }
function createProject(...args) {
  const form=args[0];
  if(!form._reviewedQuote)return prepareSurveyQuote(form,()=>createProject(...args));
  try{return invokeAppHandler("createProject",args)}finally{delete form._reviewedQuote}
}
function customerPreview(...args) { return invokeAppHandler("customerPreview", args); }
function editProjectSurveyModal(...args) { return invokeAppHandler("editProjectSurveyModal", args); }
function equipmentCard(...args) { return invokeAppHandler("equipmentCard", args); }
function issueFullInvoice(...args) { return invokeAppHandler("issueFullInvoice", args); }
function newProjectModal(...args) { return invokeAppHandler("newProjectModal", args); }
function quoteEditRow(...args) { return invokeAppHandler("quoteEditRow", args); }
function quoteItems(...args) { return invokeAppHandler("quoteItems", args); }
function recordPayment(...args) { return invokeAppHandler("recordPayment", args); }
function refreshCustomerPortal(...args) { return invokeAppHandler("refreshCustomerPortal", args); }
function render(...args) { return invokeAppHandler("render", args); }
function renderCustomerPortal(...args) { return invokeAppHandler("renderCustomerPortal", args); }
function renderProjectModal(...args) { return invokeAppHandler("renderProjectModal", args); }
function saveEditedQuote(...args) { return invokeAppHandler("saveEditedQuote", args); }
function saveEquipment(...args) { return invokeAppHandler("saveEquipment", args); }
function saveProjectSurvey(...args) { return invokeAppHandler("saveProjectSurvey", args); }
function saveStagedInvoice(...args) { return invokeAppHandler("saveStagedInvoice", args); }
function showInvoiceRevisionPreview(...args) { return invokeAppHandler("showInvoiceRevisionPreview", args); }
function showModal(...args) { return invokeAppHandler("showModal", args); }
function sizingBreakdownMarkup(...args) { return invokeAppHandler("sizingBreakdownMarkup", args); }
function sizingControlsMarkup(...args) { return invokeAppHandler("sizingControlsMarkup", args); }
function stagedInvoiceModal(...args) { return invokeAppHandler("stagedInvoiceModal", args); }
function submitCustomerChange(...args) { return invokeAppHandler("submitCustomerChange", args); }
function updateSizing(...args) { return invokeAppHandler("updateSizing", args); }
function updateAggregatePreview(...args) { return invokeAppHandler('updateAggregatePreview', args); }

function calculateDesignForCurrentForm(appliances,psh,params){const survey=window.SunwiseSurveyEngineering;if(survey?.calculateDesign)return survey.calculateDesign(appliances,psh,params);const normalized=appliances.map(appliance=>{const surge=inferredSurgeMultiplier(appliance.name);return{...appliance,isMotor:appliance.isMotor??(surge>0),surgeMult:(appliance.surgeMult??surge)||1}});return window.SunwiseSizing.calculateDesign(normalized,psh,params)}
function calculateAggregateDesignForCurrentForm(...args){const survey=window.SunwiseSurveyEngineering;return survey?.calculateAggregateLoadDesign?survey.calculateAggregateLoadDesign(...args):window.SunwiseSizing.calculateAggregateLoadDesign(...args)}
function equipmentTechnicalCategory(category){return window.SunwiseCatalogValidation?.sizingCategory(category)||category}
function equipmentTechnicalFields(category){return window.SunwiseCatalogSpecs?.fieldsFor(equipmentTechnicalCategory(category))||[]}
function readEquipmentTechnicalSpecs(form,category=form?.elements.category.value){const specs=Object.fromEntries([...form.querySelectorAll('[data-technical-spec-field]')].map(input=>[input.dataset.technicalSpecField,input.value.trim()]).filter(([,value])=>value!==''));if(category==='Solar panel'&&specs.wp==null&&Number(form?.elements.capacity?.value)>0)specs.wp=String(form.elements.capacity.value);return specs}
function equipmentTechnicalStatusMarkup(category,specs){const result=window.SunwiseCatalogSpecs.normalize(equipmentTechnicalCategory(category),specs);if(result.invalid.length)return 'Check '+result.invalid.length+' invalid datasheet value'+(result.invalid.length===1?'':'s');return result.ready?'Datasheet fields complete · still verify compatibility and installation on site':`${result.missing.length} datasheet field${result.missing.length===1?'':'s'} needed before this item can be considered for sizing`}
function equipmentTechnicalSpecsMarkup(category,specs={}){const canonical=equipmentTechnicalCategory(category),fields=equipmentTechnicalFields(canonical);if(!fields.length)return '';const inputs=fields.map(field=>{const value=specs[field.key]??'',isChemistry=field.key==='chemistry',isControllerType=field.key==='controllerType',isControllerText=canonical==='Controller'&&['systemVoltages','maxPvVoc','pvInputWByVoltage'].includes(field.key),isTempCoefficient=['tcVoc','tcVmp'].includes(field.key);let control;const options=window.SunwiseCatalogSpecs.protectionOptions[field.key];if(options)control='<select data-technical-spec-field="'+esc(field.key)+'"><option value="">Choose</option>'+Object.entries(options).filter(([id])=>canonical!=='SPD'||field.key!=='circuit'||id!=='2').map(([id,label])=>'<option value="'+id+'" '+(Number(value)===Number(id)?'selected':'')+'>'+label+'</option>').join('')+'</select>';else if(isChemistry)control='<select data-technical-spec-field="'+esc(field.key)+'"><option value="">Select chemistry</option>'+[['lifepo4','LiFePO₄'],['agm','AGM'],['gel','Gel'],['tubular','Tubular']].map(([key,label])=>'<option value="'+key+'" '+(value===key?'selected':'')+'>'+label+'</option>').join('')+'</select>';else if(isControllerType)control='<select data-technical-spec-field="'+esc(field.key)+'"><option value="">Select type</option>'+[['mppt','MPPT'],['pwm','PWM']].map(([key,label])=>'<option value="'+key+'" '+(String(value).toLowerCase()===key?'selected':'')+'>'+label+'</option>').join('')+'</select>';else control='<input data-technical-spec-field="'+esc(field.key)+'" type="'+(isControllerText?'text':'number')+'" '+(isControllerText?'maxlength="120"':'step="any" '+(isTempCoefficient?'min="-0.1" max="-0.0000001"':'min="0"'))+' value="'+esc(value)+'" placeholder="From manufacturer datasheet">';return '<label class="form-field"><span>'+esc(field.label)+(field.unit?' · '+esc(field.unit):'')+'</span>'+control+'</label>'}).join('');return '<details class="equipment-technical-specs"><summary>Technical data for smart sizing <small>'+esc(equipmentTechnicalStatusMarkup(canonical,specs))+'</small></summary><div class="form-grid equipment-technical-grid">'+inputs+'</div><p class="auth-hint">Enter values exactly as shown on the manufacturer datasheet. Cable ampacity must come from a qualified engineer’s approved design table. These values support draft matching and do not certify a safe design.</p><p class="equipment-technical-status" aria-live="polite">'+esc(equipmentTechnicalStatusMarkup(canonical,specs))+'</p></details>'}
function renderEquipmentTechnicalSpecs(form,category){const host=form?.querySelector('[data-technical-specs]');if(!host)return;const previous=form.dataset.technicalSpecCategory;if(previous)form._technicalSpecDraft[previous]=readEquipmentTechnicalSpecs(form,previous);form.dataset.technicalSpecCategory=category;const specs={...(form._technicalSpecDraft[category]||{})};if(category==='Solar panel'&&specs.wp==null&&Number(form.elements.capacity?.value)>0)specs.wp=String(form.elements.capacity.value);host.innerHTML=equipmentTechnicalSpecsMarkup(category,specs);installDatasheetLookupControls(host,category)}
function installDatasheetLookupControls(host,category){if(!equipmentTechnicalFields(category).length||equipmentTechnicalCategory(category)==='Controller')return;host.insertAdjacentHTML('beforeend','<section class="datasheet-lookup"><label class="datasheet-consent"><input type="checkbox" data-datasheet-consent><span>Allow Sunwise to send this item’s category, brand, model, capacity and unit to its AI provider for an online datasheet search. Price, cost, customer data and existing technical values are not sent.</span></label><button class="button-secondary" type="button" data-action="lookup-datasheet" disabled>Find manufacturer datasheet</button><div data-datasheet-results aria-live="polite"></div></section>');const consent=host.querySelector('[data-datasheet-consent]'),lookup=host.querySelector('[data-action="lookup-datasheet"]');consent?.addEventListener('change',()=>{if(lookup)lookup.disabled=!consent.checked})}

function copySelectedDatasheetValues(form,list,category,proposal){let applied=0;for(const checkbox of list.querySelectorAll('[data-datasheet-field]:checked')){const key=checkbox.dataset.datasheetField,input=form.querySelector('[data-technical-spec-field="'+key+'"]'),value=proposal.specs[key];if(input&&value!=null){input.value=String(value);applied++;if(category==='Solar panel'&&key==='wp'&&form.elements.capacity&&!form.elements.capacity.value)form.elements.capacity.value=String(value)}}if(applied)updateEquipmentTechnicalSpecsStatus(form);return applied}
function renderDatasheetLookupResult(host,form,category,proposal){const result=host.querySelector('[data-datasheet-results]');if(!result)return;result.replaceChildren();const card=document.createElement('div');card.className='datasheet-result';const title=document.createElement('strong');title.textContent=proposal.modelMatch?'Possible exact-model datasheet match':'No exact-model datasheet match verified';card.append(title);const evidence=document.createElement('p');evidence.textContent=proposal.evidence||'Review each source and confirm the model before using any values.';card.append(evidence);if(proposal.modelMatch) {const confidence=document.createElement('p');confidence.className='auth-hint';confidence.textContent='AI-reported match confidence: '+Math.round(proposal.confidence*100)+'%. This is an estimate, not independent verification.';card.append(confidence)}const fields=equipmentTechnicalFields(category).filter(field=>proposal.modelMatch&&proposal.specs&&proposal.specs[field.key]!=null);if(fields.length){const list=document.createElement('div');list.className='datasheet-proposal-fields';for(const field of fields){const label=document.createElement('label');label.className='datasheet-proposal-field';const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.dataset.datasheetField=field.key;const existing=form.querySelector('[data-technical-spec-field="'+field.key+'"]')?.value||'';checkbox.checked=!existing;const copy=document.createElement('span');copy.textContent=field.label+': '+proposal.specs[field.key]+(field.unit?' '+field.unit:'')+(existing?' · existing value: '+existing:'');label.append(checkbox,copy);list.append(label)}card.append(list);const apply=document.createElement('button');apply.type='button';apply.className='button-secondary';apply.dataset.action='apply-datasheet-values';apply.textContent='Apply selected values to this form';apply.addEventListener('click',()=>{const applied=copySelectedDatasheetValues(form,list,category,proposal);if(applied)toast(applied+' datasheet value'+(applied===1?'':'s')+' copied into the form. Review them and save the inventory item when ready.');else toast('Select one or more proposed values first.',true)});card.append(apply);const review=document.createElement('label');review.className='datasheet-review-confirmation';const reviewed=document.createElement('input');reviewed.type='checkbox';reviewed.dataset.datasheetSourceReviewed='true';review.append(reviewed,document.createTextNode('I checked that the linked source matches this exact model and the selected values.'));card.append(review);const save=document.createElement('button');save.type='button';save.className='button-primary';save.dataset.action='save-datasheet-values';save.textContent='Save selected values to inventory';save.disabled=true;reviewed.addEventListener('change',()=>{save.disabled=!reviewed.checked});save.addEventListener('click',()=>{if(!form.isConnected||!reviewed.checked)return;const applied=copySelectedDatasheetValues(form,list,category,proposal);if(!applied){toast('Select one or more proposed values first.',true);return}form.requestSubmit()});card.append(save)}else if(proposal.modelMatch){const noFields=document.createElement('p');noFields.textContent='The cited result did not provide any valid supported sizing fields. Enter them from the source manually.';card.append(noFields)}const citations=Array.isArray(proposal.citations)?proposal.citations:[];if(citations.length){const sourceTitle=document.createElement('p');sourceTitle.textContent='Web sources — open and verify the exact model:';card.append(sourceTitle);const list=document.createElement('ul');list.className='datasheet-source-list';for(const source of citations){try{const url=new URL(source.url);if(url.protocol!=='https:')continue;const li=document.createElement('li'),link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';link.textContent=source.title||url.hostname;li.append(link);list.append(li)}catch{}}card.append(list)}const note=document.createElement('p');note.className='auth-hint';note.textContent='These are unverified AI suggestions. Check the linked manufacturer document and equipment compatibility. “Apply” copies values into the form only. “Save selected values” uses the normal inventory save and keeps all unselected values unchanged; it does not certify a design.';card.append(note);result.append(card)}
function updateEquipmentTechnicalSpecsStatus(form){const category=technicalItemCategory(form),host=form?.querySelector('[data-technical-specs]');if(!host||!equipmentTechnicalFields(category).length)return;const status=equipmentTechnicalStatusMarkup(category,readEquipmentTechnicalSpecs(form,category));const summary=host.querySelector('summary small'),detail=host.querySelector('.equipment-technical-status');if(summary)summary.textContent=status;if(detail)detail.textContent=status}

registerAppHandlerExtension("addEquipmentModal", next => function(id='',presetCategory=''){const item=db.catalog.find(entry=>entry.id===id)||null;next(id,presetCategory);const form=document.getElementById('equipment-form');if(!form)return;form._technicalSpecDraft={...(item?.technicalSpecs?{[item.category]:{...item.technicalSpecs}}:{})};form.querySelector('.notice')?.insertAdjacentHTML('beforebegin','<div data-technical-specs></div>');renderEquipmentTechnicalSpecs(form,form.elements.category.value);if(item?.supplierImportOnly){const stock=form.elements.stock;if(stock){stock.innerHTML='<option selected>On order</option>';stock.value='On order'}form.querySelector('.notice')?.insertAdjacentHTML('beforebegin','<p class="auth-hint supplier-draft-lock">Supplier drafts stay “On order” until you use the Make available review action.</p>')}});

registerAppHandlerExtension("saveEquipment", next => function(form){const category=technicalItemCategory(form),specs=readEquipmentTechnicalSpecs(form,category),canonical=equipmentTechnicalCategory(category),normalized=window.SunwiseCatalogSpecs.normalize(canonical,specs),partialCable=canonical==='Cable'&&Number(normalized.specs.csa)>0&&!normalized.invalid.length;if(normalized.invalid.length){toast('One or more technical values are invalid. Check the manufacturer datasheet and category requirements.',true);return}
  const old=db.catalog.find(item=>item.id===form.elements.equipmentId?.value);
  const correction=window.SunwiseCatalogValidation.canEditIncompletePanel(old,{
    id:old?.id,category,capacity:form.elements.capacity?.value,technicalSpecs:normalized.specs
  });
  if(normalized.missing.length&&!partialCable&&!correction){const disclosure=form.querySelector('.equipment-technical-specs');if(disclosure)disclosure.open=true;const first=normalized.missing[0],field=form.querySelector(`[data-technical-spec-field="${CSS.escape(first)}"]`);field?.focus();const label=equipmentTechnicalFields(category).find(item=>item.key===first)?.label||first;toast(`Complete the required ${category} datasheet fields before saving. ${label} is missing.`,true);return}return next(form,normalized.specs)});

registerAppHandlerExtension("equipmentCard", next => function(item){const html=next(item),category=legacyEquipmentCategoryMap[item.category]||item.category,canonical=equipmentTechnicalCategory(category);if(!equipmentTechnicalFields(canonical).length)return html;const result=window.SunwiseCatalogSpecs.normalize(canonical,item.technicalSpecs||{}),status=result.ready?'Specs complete · review before use':'Sizing data incomplete',lookup=!result.ready&&canonical!=='Controller'?'<div class="equipment-datasheet-action"><button class="small-action" type="button" data-action="open-datasheet-lookup" data-id="'+esc(item.id)+'">Find datasheet</button></div>':'';return html.replace('<div class="equipment-footer">','<div class="equipment-sizing-status '+(result.ready?'is-ready':'is-incomplete')+'">'+esc(status)+'</div>'+lookup+'<div class="equipment-footer">')});
document.addEventListener('change',event=>{if(event.target.id==='equipment-category'){const form=event.target.form;renderEquipmentTechnicalSpecs(form,event.target.value)}});
document.addEventListener('input',event=>{if(event.target.matches('[data-technical-spec-field]'))updateEquipmentTechnicalSpecsStatus(event.target.form)});
document.addEventListener('click',async event=>{const button=event.target.closest('[data-action="lookup-datasheet"]');if(!button)return;const host=button.closest('[data-technical-specs]'),form=button.closest('#equipment-form'),consent=host?.querySelector('[data-datasheet-consent]'),results=host?.querySelector('[data-datasheet-results]');if(!form||!consent?.checked){toast('Approve the one-time datasheet search before continuing.',true);return}const brand=form.elements.namedItem('brand')?.value?.trim()||'',model=form.elements.namedItem('name')?.value?.trim()||'',category=form.elements.namedItem('category')?.value||'';if(!brand||!model){toast('Enter the manufacturer and exact model name before searching.',true);return}button.disabled=true;const finish=SunwiseFeedback.beginButton(button,'Searching manufacturer sources…');SunwiseFeedback.setStatus(results,'Searching the web and checking for an exact model match…','info');try{const response=await fetch('/api/catalog/datasheet-lookup',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:true,category,brand,model,capacity:form.elements.namedItem('capacity')?.value||null,unit:form.elements.namedItem('unit')?.value||''})});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||'The datasheet search could not be completed.');if(!form.isConnected||!host.isConnected)return;renderDatasheetLookupResult(host,form,category,payload.proposal||{})}catch(error){SunwiseFeedback.setStatus(results,error.message||'The datasheet search could not be completed.','failure')}finally{finish();if(button.isConnected)button.disabled=!consent.checked}});
document.addEventListener('click',event=>{const button=event.target.closest('[data-action="open-datasheet-lookup"]');if(!button)return;event.preventDefault();addEquipmentModal(button.dataset.id);const disclosure=document.querySelector('#equipment-form .equipment-technical-specs');if(disclosure){disclosure.open=true;disclosure.scrollIntoView({block:'center',behavior:'smooth'})}});
const naira = new Intl.NumberFormat('en-NG', { style:'currency', currency:'NGN', maximumFractionDigits:0 });
const starterAppliances = [
  {name:'LED bulbs',qty:8,watts:10,hours:6,backupHours:6},
  {name:'Standing fan',qty:2,watts:75,hours:8,backupHours:8,isMotor:true,surgeMult:2},
  {name:'Television',qty:1,watts:100,hours:6,backupHours:6},
  {name:'Refrigerator',qty:1,watts:180,hours:10,backupHours:10,isMotor:true,surgeMult:5}
];
const starterCatalog = [
  {id:'eq-inv-1',category:'Inverter',brand:'Luminous',name:'Eco Volt Neo 3.5kVA',spec:'24V · Pure sine wave',capacity:3.5,unit:'kVA',cost:380000,price:485000,stock:'In stock',icon:'⌁'},
  {id:'eq-inv-2',category:'Inverter',brand:'SMA',name:'Sunny Island 6.0H',spec:'48V · Pure sine wave',capacity:6,unit:'kVA',cost:1150000,price:1390000,stock:'In stock',icon:'⌁'},
  {id:'eq-bat-1',category:'Battery',brand:'Felicity Solar',name:'LPBF 5kWh Lithium',spec:'51.2V · LiFePO₄',capacity:5,unit:'kWh',cost:690000,price:860000,stock:'In stock',icon:'▰'},
  {id:'eq-bat-2',category:'Battery',brand:'Dyness',name:'Powerbox G2 10.24kWh',spec:'51.2V · LiFePO₄',capacity:10.24,unit:'kWh',cost:1550000,price:1890000,stock:'Low stock',icon:'▰'},
  {id:'eq-pan-1',category:'Solar panel',brand:'JA Solar',name:'Deep Blue 4.0 Pro',spec:'N-type · 144 cells',capacity:550,unit:'W',cost:105000,price:138000,stock:'In stock',icon:'▦'},
  {id:'eq-pan-2',category:'Solar panel',brand:'Canadian Solar',name:'HiKu6 Mono PERC',spec:'Bifacial · 144 cells',capacity:600,unit:'W',cost:128000,price:159000,stock:'In stock',icon:'▦'}
];
const starterState = {
  catalog:starterCatalog,
  projects:[
    {id:'prj-1001',customer:'Amaka Okafor',phone:'0803 555 0182',email:'amaka.okafor@example.com',name:'Okafor residence',address:'14 Adebayo Doherty Road, Lekki Phase 1',city:'Lagos',state:'Lagos',type:'Residential',status:'Quote ready',updated:'Today',backup:8,psh:4.5,appliances:[...starterAppliances],design:{energy:5.1,peak:1.2,inverter:3.5,battery:5,pv:1.65},items:[{label:'Luminous Eco Volt Neo 3.5kVA',qty:1,price:485000,cost:380000},{label:'Felicity Solar LPBF 5kWh Lithium',qty:1,price:860000,cost:690000},{label:'JA Solar Deep Blue 4.0 Pro 550W',qty:3,price:414000,cost:315000},{label:'Installation, cabling & protection',qty:1,price:285000,cost:180000}],created:'2026-12-04'},
    {id:'prj-1002',customer:'Chinedu & Ifeoma Nwosu',phone:'0806 442 9021',email:'',name:'Nwosu family home',address:'22 Independence Layout',city:'Enugu',state:'Enugu',type:'Residential',status:'In progress',updated:'Yesterday',backup:8,psh:4.2,appliances:[...starterAppliances],design:{energy:6.4,peak:2.1,inverter:6,battery:10.24,pv:2.4},items:[{label:'SMA Sunny Island 6.0H',qty:1,price:1390000,cost:1150000},{label:'Dyness Powerbox G2 10.24kWh',qty:1,price:1890000,cost:1550000},{label:'Canadian Solar HiKu6 600W',qty:4,price:636000,cost:512000},{label:'Installation & BOS',qty:1,price:420000,cost:310000}],created:'2026-12-01'},
    {id:'prj-1003',customer:'Bello Foods Ltd.',phone:'0809 773 2100',email:'accounts@bellofoods.ng',name:'Bello Foods cold room',address:'Plot 6, Ring Road',city:'Ibadan',state:'Oyo',type:'Commercial',status:'Completed',updated:'Dec 2',backup:8,psh:4.7,appliances:[...starterAppliances],design:{energy:14.2,peak:4.8,inverter:6,battery:10.24,pv:4.4},items:[{label:'SMA Sunny Island 6.0H',qty:1,price:1390000,cost:1150000},{label:'Dyness Powerbox G2 10.24kWh',qty:2,price:3780000,cost:3100000},{label:'JA Solar Deep Blue 550W',qty:8,price:1104000,cost:840000},{label:'Commercial installation & BOS',qty:1,price:720000,cost:480000}],created:'2026-11-29'}
  ],
  invoices:[{id:'INV-2026-002',projectId:'prj-1002',customer:'Chinedu & Ifeoma Nwosu',project:'Nwosu family home',amount:3700000,paid:1500000,due:'2026-12-14',status:'Part paid',updated:'Dec 4',payments:[{amount:1500000,reference:'TRF-11482',date:'Dec 4'}]},{id:'INV-2026-003',projectId:'prj-1003',customer:'Bello Foods Ltd.',project:'Bello Foods cold room',amount:6994000,paid:6994000,due:'2026-12-02',status:'Paid',updated:'Dec 2',payments:[{amount:6994000,reference:'TRF-11009',date:'Dec 2'}]}]
};
let db = loadState();
let apiMode=false;
let apiVersion=0;
let syncQueue=Promise.resolve();
let syncFailed=false;
let syncPending=0;
function clearServerWorkspaceCaches(){try{const prefix=STORE_KEY+':';for(let i=localStorage.length-1;i>=0;i--){const key=localStorage.key(i);if(key&&key.startsWith(prefix))localStorage.removeItem(key)}}catch{}}
clearServerWorkspaceCaches();
let currentView='home';
let projectQuery='';
let projectStatus='';
let invoiceFilter = '';
const quoteStatuses = ['Quote ready', 'Awaiting acceptance'];
let detailTab='overview';
let detailProjectId='';
function normalizeWorkspaceState(value,fallback={projects:[],catalog:[],invoices:[],customCategories:[]}){const record=x=>x&&typeof x==='object'&&!Array.isArray(x),source=record(value)?value:fallback;return{...structuredClone(fallback),...source,projects:(Array.isArray(source.projects)?source.projects:[]).filter(record).map(p=>({...p,design:record(p.design)?p.design:{},items:Array.isArray(p.items)?p.items.filter(record):[],appliances:Array.isArray(p.appliances)?p.appliances.filter(record):[]})),catalog:(Array.isArray(source.catalog)?source.catalog:[]).filter(record),invoices:(Array.isArray(source.invoices)?source.invoices:[]).filter(record),customCategories:normalizeCustomCategories(source.customCategories)}}
function normalizeCustomCategories(value){const defaults=new Set(['Inverter','Battery','Solar panel','Mounting hardware','Balance of systems (BoS)','Cable','Trunking pipe','Protection box','Breaker','Other'].map(x=>x.toLowerCase()));if(!Array.isArray(value))return[];const seen=new Set(defaults),result=[];for(const raw of value){if(typeof raw!=='string')continue;const name=raw.trim().replace(/\s+/g,' '),key=name.toLowerCase();if(name.length<2||name.length>50||/[<>\u0000-\u001f]/.test(name)||seen.has(key))continue;seen.add(key);result.push(name);if(result.length>=50)break}return result}
function loadState(){try{return normalizeWorkspaceState(JSON.parse(localStorage.getItem(STORE_KEY)),starterState)}catch{return normalizeWorkspaceState(starterState,starterState)}}
function setWorkspaceSyncStatus(message, state) {
  SunwiseFeedback.setStatus(document.querySelector('.sync-status'), message, state);
}
function saveState(successMessage) {
  if (!apiMode) {
    localStorage.setItem(STORE_KEY, JSON.stringify(db));
    setWorkspaceSyncStatus('Saved on this device', 'success');
    if (successMessage) toast(successMessage);
    return Promise.resolve(true);
  }
  setWorkspaceSyncStatus('Syncing changes…', 'progress');
  syncPending++;
  const snapshot = JSON.parse(JSON.stringify(db));
  const quoteForm = document.querySelector('#quote-edit-form');
  const agentDraftConfirmation = quoteForm?.elements?.agentDraftId?.value ? {
    id: quoteForm.elements.agentDraftId.value,
    projectId: quoteForm.elements.projectId?.value || '',
    baseRevision: Number(quoteForm.elements.expectedQuoteRevision?.value)
  } : null;
  const finish = successMessage ? SunwiseFeedback.beginNotice('Saving changes…') : () => {};
  syncQueue = syncQueue.then(async () => {
    const response = await fetch('/api/workspace', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ baseVersion: apiVersion, workspace: snapshot })
    });
    if (response.status === 409) {
      syncFailed = true;
      setWorkspaceSyncStatus('Sync conflict', 'failure');
      toast('Another tab saved changes. Keep this tab open and copy your edits before reloading.', true);
      return false;
    }
    if (response.status === 402) {
      const failure = await response.json().catch(() => ({}));
      if (failure.code === 'plan_limit') {
        syncFailed = true;
        setWorkspaceSyncStatus('Project limit reached', 'failure');
        if (syncPending <= 1) {
          toast(failure.error || 'Your active project limit has been reached. Complete or close a project before creating another.', true);
          try {
            const latestResponse = await fetch('/api/workspace', { credentials: 'same-origin', cache: 'no-store' });
            if (latestResponse.ok) {
              const latest = await latestResponse.json();
              apiVersion = latest.version;
              activeInstaller = { ...(activeInstaller || {}), plan: latest.plan || 'free', projectQuota: latest.projectQuota };
              db = normalizeWorkspaceState(latest.workspace);
              syncFailed = false;
              setWorkspaceSyncStatus('Workspace up to date', 'success');
              render();
            }
          } catch { /* Keep the sync error visible if the workspace cannot be reloaded. */ }
        }
        return false;
      }
    }
    if (await checkWorkspaceIdentityBlock(response, activeInstaller)) {
      syncFailed = true;
      return false;
    }
    if (response.status === 422) {
      const failure = await response.json().catch(() => ({}));
      syncFailed = true;
      setWorkspaceSyncStatus('Check inventory details', 'failure');
      toast(failure.error || 'Check the item specifications and save again. Keep this tab open.', true);
      return false;
    }
    if (!response.ok) throw new Error('Workspace sync failed');
    const result = await response.json();
    apiVersion = result.version;
    if (result.projectQuota) activeInstaller = { ...activeInstaller, plan: result.plan || activeInstaller?.plan || 'free', projectQuota: result.projectQuota };
    syncFailed = false;
    if (successMessage) toast(successMessage);
    if (agentDraftConfirmation) {
      const confirmation = await fetch(`/api/agent/drafts/${encodeURIComponent(agentDraftConfirmation.id)}/confirm`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: agentDraftConfirmation.projectId, baseRevision: agentDraftConfirmation.baseRevision })
      });
      if (!confirmation.ok) {
        const failure = await confirmation.json().catch(() => ({}));
        toast(`Quotation saved, but the agent draft is still open: ${failure.error || 'confirmation could not be recorded.'}`, true);
      }
      window.dispatchEvent(new CustomEvent('sunwise-agent-drafts-updated'));
    }
    if (syncPending <= 1) setWorkspaceSyncStatus('All changes saved', 'success');
    return true;
  }).catch(() => {
    syncFailed = true;
    setWorkspaceSyncStatus('Sync failed', 'failure');
    toast('Changes could not reach the server. Keep this tab open and try again.', true);
    return false;
  }).finally(() => {
    finish();
    syncPending = Math.max(0, syncPending - 1);
  });
  return syncQueue;
}
window.addEventListener('beforeunload',e=>{if(apiMode&&(syncPending>0||syncFailed)){e.preventDefault();e.returnValue=''}});
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function money(n){return naira.format(Number(n)||0)}
function newInvoiceId(){let id;do{id=`INV-${new Date().getFullYear()}-${crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase()}`}while(db.invoices.some(invoice=>invoice.id===id));return id}
function projectTotal(p){return (p.items||[]).reduce((s,i)=>s+(i.price*i.qty),0)}
function invoiceQuotationTotal(invoice, project){const saved=Number(invoice?.quotationTotal);return Number.isFinite(saved)&&saved>0?saved:project?projectTotal(project):null}
function invoiceDisplayItems(invoice, project){const total=invoiceQuotationTotal(invoice,project);if(total>Number(invoice.amount)){if(invoice.quotationItems?.length)return invoice.quotationItems;if(project?.items?.length&&Math.abs(projectTotal(project)-total)<0.01)return project.items}return invoice.items||[]}
function invoiceStageLabel(invoice, project){const total=invoiceQuotationTotal(invoice,project);return total>Number(invoice.amount)?' ('+Number((Number(invoice.amount)/total*100).toFixed(2))+'% of quotation)':''}
function quoteCanBeAccepted(p){const items=Array.isArray(p?.items)?p.items:[];return items.some(item=>Number(item?.qty)>0&&Number(item?.price)>0)&&projectTotal({items})>0}
function statusClass(s){return s==='In progress'?'active':s==='Quote ready'||s==='Awaiting acceptance'||s==='Awaiting installer review'?'quote':s==='Paid'||s==='Completed'?'paid':'draft'}
function pill(s){return `<span class="status-pill ${statusClass(s)}">${esc(s)}</span>`}
function offlineSyncStatus(p){const state=p?.offlineSync;if(!state||state.status==='synced')return '';const label=state.status==='saved-on-phone'?'Saved on phone':state.status==='syncing'?`Syncing photos · ${Number(state.uploadedPhotos)||0}/${Number(state.totalPhotos)||0}`:state.status==='conflict'?'Sync conflict · review needed':state.status==='rejected'?'Sync rejected · review needed':'Photos incomplete';return `<small class="offline-record-status ${['conflict','rejected'].includes(state.status)?'is-error':''}">${esc(label)}</small>`}
const workspaceViewLabels = Object.freeze({ home: 'Overview', today: 'Today', projects: 'Projects', catalog: 'My inventory', billing: 'Invoices' });

function setView(view, filters = {}) {
  if (!Object.hasOwn(workspaceViewLabels, view)) return;
  if (view === 'projects' && filters.projectFilter !== undefined) {
    projectStatus = filters.projectFilter;
    projectQuery = '';
  }
  if (view === 'billing') invoiceFilter = filters.invoiceFilter || '';
  currentView = view;
  for (const item of document.querySelectorAll('.nav-item[data-view]')) {
    const selected = item.dataset.view === view;
    item.classList.toggle('active', selected);
    if (selected) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  document.querySelector('#crumb-current').textContent = workspaceViewLabels[view];
  document.querySelector('#sidebar').classList.remove('open');
  document.body.classList.remove('mobile-nav-open');
  const toggle = document.querySelector('#menu-toggle');
  toggle?.setAttribute('aria-expanded', 'false');
  toggle?.setAttribute('aria-label', 'Open menu');
  render();
}
function renderBase(){let syncedCompleted=false;for(const project of db.projects){if(project.installationProgress?.stage==='Completed'&&project.status!=='Completed'){project.status='Completed';syncedCompleted=true}}if(syncedCompleted)saveState();document.querySelector('#project-count').textContent=db.projects.length;if (currentView === 'today') return;const root=document.querySelector('#app-content');root.innerHTML=currentView==='home'?homeView():currentView==='projects'?projectsView():currentView==='catalog'?catalogView():billingView();if(currentView==='projects')filterProjects();}
function overviewCard(label, value, action, view, filter) {
  return `<button type="button" class="stat-card overview-card" data-view="${view}" ${filter}>
    <span class="stat-top">${label}<span class="stat-icon" aria-hidden="true">↗</span></span>
    <span class="stat-value">${value}</span>
    <span class="stat-note">${action}</span>
  </button>`;
}
function overviewPipelineStep(label, status, count) {
  const percent = db.projects.length ? 100 * count / db.projects.length : 0;
  return `<button type="button" class="pipeline-step overview-pipeline-step" data-view="projects" data-project-filter="${status}">
    <span class="pipeline-track" aria-hidden="true"><span class="pipeline-fill" style="width:${percent}%"></span></span>
    <span>${label} <span aria-hidden="true">›</span></span>
  </button>`;
}
function homeView(){const personal=window.sunwiseDashboardGreeting(activeInstaller?.name),greeting=esc(personal.greeting),date=esc(personal.date);const active=db.projects.filter(p=>p.status==='In progress').length;const quotes=db.projects.filter(p=>quoteStatuses.includes(p.status)).length;const invoices=activeInvoices();const outstanding=invoices.reduce((sum,invoice)=>sum+Math.max(0,Number(invoice.amount)-Number(invoice.paid||0)),0);const revenue=invoices.reduce((sum,invoice)=>sum+Number(invoice.paid||0),0);const latest=[...db.projects].sort((a,b)=>(b.created||'').localeCompare(a.created||'')).slice(0,4);return `${pageHead(date,greeting,'Track your solar projects, quotes and payments.',`<div class="inline-actions"><button class="button-secondary" data-view="today">View today’s tasks</button><button class="button-primary" data-action="new-project"><span>＋</span> New project</button></div>`)}
  <div class="stats-grid">
    ${overviewCard('In-progress projects', active.toString().padStart(2, '0'), 'View active projects', 'projects', 'data-project-filter="In progress"')}
    ${overviewCard('Outstanding balance', money(outstanding), 'View open invoices', 'billing', 'data-invoice-filter="open"')}
    ${overviewCard('Payments recorded', money(revenue), 'View invoices with payments', 'billing', 'data-invoice-filter="paid"')}
    ${overviewCard('Projects', db.projects.length.toString().padStart(2, '0'), 'View all projects', 'projects', 'data-project-filter=""')}
  </div>
  <div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><div class="panel-title">Recent projects</div></div><button class="link-button" data-view="projects" data-project-filter="">View all projects →</button></div><div class="project-list"><div class="project-row header-row"><span>Project</span><span>Customer</span><span>Status</span><span>Quote value</span><span></span></div>${latest.length?latest.map(projectRow).join(''):`<div class="empty-state overview-empty"><p>No projects yet.</p><button type="button" class="button-secondary" data-action="new-project">Start a site survey</button></div>`}</div></section>
  <div class="right-column"><section class="panel"><div class="panel-head"><div><div class="panel-title">Your pipeline</div></div><span class="stat-icon">⌁</span></div><div class="pipeline-amount">${money(db.projects.reduce((s,p)=>s+projectTotal(p),0))}</div><div class="pipeline-note">Total quoted value</div><div class="pipeline">
    ${overviewPipelineStep('In progress', 'In progress', active)}
    ${overviewPipelineStep('Awaiting reply', 'Awaiting reply', quotes)}
    ${overviewPipelineStep('Complete', 'Completed', db.projects.filter(p => p.status === 'Completed').length)}
  </div></section>
  <section class="panel" style="margin-top:15px"><div class="panel-head"><div><div class="panel-title">Quick actions</div></div></div><div class="quick-action"><span class="quick-action-icon">＋</span><div><strong>Start a new site survey</strong><small>Capture customer & appliance needs</small></div><button type="button" data-action="new-project" aria-label="Start a new site survey">→</button></div><div class="quick-action"><span class="quick-action-icon">▦</span><div><strong>Update inventory</strong><small>Manage your pricing and stock</small></div><button type="button" data-view="catalog" aria-label="Open inventory">→</button></div></section></div></div>`}

const modalHistory=[];
function showModalBase(title,subtitle,body,foot='',wide=false){const root=document.querySelector('#modal-root'),active=root.querySelector('.modal'),activeTitle=active?.querySelector('.modal-head h2')?.textContent?.trim();if(active&&activeTitle!==String(title).trim())modalHistory.push({...(active.querySelector('#catalog-import-form, #reader-review') ? {nodes:[...root.childNodes]} : {html:root.innerHTML}),scrollTop:active.scrollTop,bodyScrollTop:active.querySelector('.modal-body')?.scrollTop||0});const canGoBack=modalHistory.length>0;root.innerHTML=`<div class="modal-backdrop" data-action="backdrop-close"><section class="modal ${wide?'wide':''}" role="dialog" aria-modal="true"><div class="modal-head"><div class="modal-heading-group">${canGoBack?'<button class="modal-back" data-action="back-modal" aria-label="Back to previous dialog" title="Back">←</button>':''}<div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div></div><button class="modal-close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body">${body}</div>${foot?`<div class="modal-foot">${foot}</div>`:''}</section></div>`}
function appliancesHtml(items=starterAppliances){return `<div class="appliance-labels"><span>Appliance</span><span>Qty</span><span>Watts</span><span>Hours/day</span><span>Standby h</span><span></span></div><div class="appliance-list">${items.map((a,index)=>applianceRow(a,index)).join('')}</div><button type="button" class="add-appliance" data-action="add-appliance">＋ Add appliance</button>`}
function inferredSurgeMultiplier(name){return window.SunwiseSizing.inferredSurgeMultiplier(name)}
function applianceRow(a={name:'',qty:1,watts:100,hours:4,backupHours:8},index=0){const label=esc(a.name||`Appliance ${index+1}`),defaultSurge=inferredSurgeMultiplier(a.name),isMotor=a.isMotor??(defaultSurge>0),surgeMult=(a.surgeMult??defaultSurge)||3,manualMotor=Object.prototype.hasOwnProperty.call(a,'isMotor'),useFactor=Math.round((a.useFactor??1)*100),dutyCycle=Math.round((a.dutyCycle??1)*100);return `<div class="appliance-item"><div class="appliance-item-main"><input name="appliance-name" aria-label="Appliance name" placeholder="e.g. Water pump" value="${esc(a.name)}" /><input name="appliance-qty" type="number" min="1" value="${a.qty}" aria-label="${label} quantity" /><input name="appliance-watts" type="number" min="1" value="${a.watts}" aria-label="${label} watts each" /><input name="appliance-hours" type="number" min="0" max="24" step="0.5" value="${a.hours}" aria-label="${label} daily use hours" /><input name="appliance-backup" type="number" min="0" max="24" step="0.5" value="${a.backupHours??8}" aria-label="${label} standby hours" /><button type="button" class="delete-row" data-action="remove-appliance" aria-label="Remove ${label}">×</button></div><div class="appliance-surge-controls"><label>Simultaneous use (%) <input name="appliance-use-factor" type="number" min="0" max="100" step="5" value="${useFactor}"></label><label>Duty cycle (%) <input name="appliance-duty-cycle" type="number" min="0" max="100" step="5" value="${dutyCycle}"></label><label><input name="appliance-is-motor" type="checkbox" data-manual="${manualMotor?'true':'false'}" ${isMotor?'checked':''}> Motor / compressor</label><label>Starting multiplier × <input name="appliance-surge" type="number" min="1" max="10" step="0.5" value="${surgeMult}" ${isMotor?'':'disabled'}></label><small>Use nameplate or measured data where available. Default values are estimates.</small></div></div>`}
function readAppliances(){return [...document.querySelectorAll('.appliance-item')].map(r=>({name:r.querySelector('[name=appliance-name]').value.trim(),qty:+r.querySelector('[name=appliance-qty]').value||1,watts:+r.querySelector('[name=appliance-watts]').value||0,hours:+r.querySelector('[name=appliance-hours]').value||0,backupHours:+r.querySelector('[name=appliance-backup]').value||0,useFactor:(+r.querySelector('[name=appliance-use-factor]').value||0)/100,dutyCycle:(+r.querySelector('[name=appliance-duty-cycle]').value||0)/100,isMotor:r.querySelector('[name=appliance-is-motor]').checked,surgeMult:+r.querySelector('[name=appliance-surge]').value||1})).filter(a=>a.name&&a.watts)}
document.addEventListener('input',event=>{const name=event.target.closest('.appliance-item [name=appliance-name]');if(!name)return;const row=name.closest('.appliance-item'),toggle=row.querySelector('[name=appliance-is-motor]');if(toggle?.dataset.manual!=='true'){const multiplier=inferredSurgeMultiplier(name.value);toggle.checked=multiplier>0;const surge=row.querySelector('[name=appliance-surge]');surge.disabled=!toggle.checked;if(multiplier>0)surge.value=String(multiplier)}updateSizing()});
document.addEventListener('change',event=>{const toggle=event.target.closest('.appliance-item [name=appliance-is-motor]');if(!toggle)return;toggle.dataset.manual='true';const surge=toggle.closest('.appliance-item').querySelector('[name=appliance-surge]');surge.disabled=!toggle.checked;updateSizing()});

function sizingMarkup(d){return `<div class="sizing-result"><div class="sizing-metric"><small>Daily energy</small><strong>${d.energy} kWh</strong></div><div class="sizing-metric"><small>Suggested inverter</small><strong>${d.inverter} kVA</strong></div><div class="sizing-metric"><small>Battery for standby needs</small><strong>${d.battery} kWh</strong></div><div class="sizing-metric"><small>Solar array</small><strong>${d.pv} kW</strong></div><div class="sizing-metric"><small>Peak load</small><strong>${d.peak} kW</strong></div><div class="sizing-metric"><small>Combined standby energy</small><strong>${d.backupEnergy} kWh</strong></div></div>`}
function selectedEquipment(category,capacity){const candidates=db.catalog.filter(e=>e.category===category&&e.stock!=='On order'&&aCapacity(e)>0).sort((a,b)=>aCapacity(a)-aCapacity(b));return candidates.find(e=>aCapacity(e)>=capacity)||(category==='Battery'?candidates.at(-1):undefined)}
function aCapacity(e){return Number(e?.capacity)||0}
function equipmentWarnings(d){const warnings=[];if(!selectedEquipment('Inverter',d.inverter))warnings.push(`No in-stock inverter in your inventory meets the ${d.inverter} kVA recommendation.`);const battery=selectedEquipment('Battery',d.battery);if(!battery)warnings.push(`No in-stock battery model is available for the ${d.battery} kWh recommendation.`);else if(aCapacity(battery)<d.battery){const quantity=Math.ceil(d.battery/aCapacity(battery));warnings.push(`The quote will use ${quantity} × ${aCapacity(battery)} kWh batteries to cover the ${d.battery} kWh estimate. Confirm parallel-operation support and inverter compatibility.`)}if(!db.catalog.some(e=>e.category==='Solar panel'&&e.stock!=='On order'))warnings.push('Add an in-stock solar panel to your inventory before quoting.');return warnings}
function quoteItemsBase(d){const inv=selectedEquipment('Inverter',d.inverter);const bat=selectedEquipment('Battery',d.battery);const panels=db.catalog.filter(e=>e.category==='Solar panel'&&e.stock!=='On order').sort((a,b)=>a.capacity-b.capacity).at(-1);const count=panels?Math.max(1,Math.ceil(d.pv*1000/panels.capacity)):0;const items=[];if(inv)items.push({label:`${inv.brand} ${inv.name}`,qty:1,price:inv.price,cost:inv.cost});if(bat)items.push({label:`${bat.brand} ${bat.name}`,qty:Math.max(1,Math.ceil(d.battery/bat.capacity)),price:bat.price,cost:bat.cost});if(panels)items.push({label:`${panels.brand} ${panels.name} ${panels.capacity}${panels.unit}`,qty:count,price:panels.price,cost:panels.cost});items.push({label:'Installation, cabling & protection',qty:1,price:285000,cost:180000});return items}
function backModal(){const root=document.querySelector('#modal-root'),previous=modalHistory.pop();if(!previous)return;if(previous.nodes)root.replaceChildren(...previous.nodes);else root.innerHTML=previous.html;const modal=root.querySelector('.modal');if(modal){modal.scrollTop=previous.scrollTop;const body=modal.querySelector('.modal-body');if(body)body.scrollTop=previous.bodyScrollTop}}
function closeModalBase(){document.querySelector('#modal-root').innerHTML='';modalHistory.length=0}
function openPasswordChangeModal(){if(!apiMode)return;showModal('Change password','Your current password is required. Other signed-in sessions will be closed.',`<form id="password-change-form"><div class="form-grid"><label class="form-field full"><span>Current password</span><input type="password" name="currentPassword" required maxlength="256" autocomplete="current-password"></label><label class="form-field full"><span>New password</span><input type="password" name="newPassword" required minlength="12" maxlength="256" autocomplete="new-password"><small class="auth-hint">Use at least 12 characters.</small></label><label class="form-field full"><span>Confirm new password</span><input type="password" name="confirmPassword" required minlength="12" maxlength="256" autocomplete="new-password"></label></div></form>`,`<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="password-change-form">Change password</button>`)}
async function openAccountSettings(){if(!apiMode||!activeInstaller)return;const profile=activeInstaller.businessProfile||{};let kyc=null,kycLoadFailed=false,kycEnabled=true,isReviewer=false,contacts=activeInstaller.contactVerification||{};try{const response=await fetch('/api/account/kyc',{credentials:'same-origin'});if(response.status===404){kycEnabled=false;throw new Error('KYC_DISABLED')}if(!response.ok)throw new Error('Could not load verification status.');const accountStatus=await response.json();isReviewer=accountStatus.reviewer===true;kyc=accountStatus.kyc;contacts=accountStatus.contacts||contacts}catch(error){if(kycEnabled){kycLoadFailed=true;toast(error.message||'Could not load verification status.',true)}}const documentRows=(kyc?.documents||[]).map(doc=>`<li>${esc(doc.slot==='front'?'Front':'Back')}: ${esc(doc.name)}</li>`).join('');const kycPanel=kycLoadFailed?'<p>Verification status is unavailable. Reopen settings to try again.</p>':kyc?`<div class="kyc-status-card"><div><strong>${esc(kyc.status)}</strong><span>${esc(kyc.documentType)} · Submitted ${new Date(kyc.submittedAt).toLocaleDateString()}${kyc.expiresAt?` · Files auto-delete ${new Date(kyc.expiresAt).toLocaleDateString()}`:''}</span></div><ul>${documentRows}</ul><button type="button" class="button-danger" data-action="delete-kyc">Remove submitted documents</button></div>`:`<p class="kyc-empty">No identity documents submitted.</p>`;const body=`<form id="installer-profile-form"><div class="form-grid"><label class="form-field"><span>Installer name</span><input name="name" required minlength="2" maxlength="100" autocomplete="name" value="${esc(activeInstaller.name||'')}"></label><div class="form-field"><label for="profile-account-email">Account email</label><input id="profile-account-email" type="email" name="email" required maxlength="254" autocomplete="email" value="${esc(activeInstaller.email||'')}"><button type="button" class="button-secondary contact-code-send" data-action="send-contact-code" data-kind="email">Send verification code</button><small id="profile-email-note" class="auth-hint" data-email-status>${contacts.emailVerified?'Verified email address.':contacts.emailConfigured?'Verify this address before submitting installer KYC.':'Email verification needs SMTP to be configured.'}</small><div class="contact-code-entry" data-contact-code="email" hidden><input inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" aria-label="Email verification code"><button type="button" class="button-primary" data-action="confirm-contact-code" data-kind="email">Confirm email</button></div><label class="form-field full"><span>Business name</span><input name="businessName" maxlength="120" autocomplete="organization" value="${esc(profile.businessName||'')}" placeholder="Registered or trading name"></label><div class="form-field"><label for="profile-business-phone">Business phone</label><input id="profile-business-phone" name="phone" maxlength="40" autocomplete="tel" value="${esc(profile.phone||'')}" placeholder="+234 801 234 5678"><button type="button" class="button-secondary contact-code-send" data-action="send-contact-code" data-kind="phone">Send verification code</button><small class="auth-hint" data-phone-status>${contacts.phoneVerified?'Verified business phone.':contacts.phoneConfigured?'Use an international number format and verify it before KYC.':'Phone verification needs Twilio credentials to be configured.'}</small><div class="contact-code-entry" data-contact-code="phone" hidden><input inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" aria-label="Phone verification code"><button type="button" class="button-primary" data-action="confirm-contact-code" data-kind="phone">Confirm phone</button></div><label class="form-field"><span>Service area</span><input name="serviceArea" maxlength="300" value="${esc(profile.serviceArea||'')}" placeholder="States or cities served"></label><label class="form-field full"><span>Business address</span><textarea name="address" maxlength="200" autocomplete="street-address">${esc(profile.address||'')}</textarea></label></div></form><section class="account-kyc"><div><h3>Installer identity verification</h3><p>Submit a government ID so your installer account can be verified. Customers cannot see these files.</p></div><div class="account-verification-note"><strong>Verify contact and business details</strong><p data-kyc-contact-status>Email: ${contacts.emailVerified?'verified':'not verified'} · Phone: ${contacts.phoneVerified?'verified':'not verified'} · Name, business name, and address are required before KYC can be reviewed.</p></div>${kycPanel}<form id="kyc-form"><div class="form-grid"><label class="form-field full"><span>Document type</span><select name="documentType" required><option value="">Choose an ID type</option><option>National ID (NIN)</option><option>International passport</option><option>Driver's licence</option><option>Voter's card</option><option>Business registration (CAC)</option></select></label><label class="form-field"><span>Front or photo page</span><input type="file" name="front" accept="image/jpeg,image/png,application/pdf" required><small class="auth-hint">PDF, JPEG or PNG · max 4 MB</small></label><label class="form-field"><span>Back (if applicable)</span><input type="file" name="back" accept="image/jpeg,image/png,application/pdf"><small class="auth-hint">Optional · max 4 MB</small></label></div><label class="kyc-consent"><input type="checkbox" name="consent" required><span>I confirm this document is accurate and consent to its use only for installer identity verification. I understand this submission remains pending until an authorized verifier reviews it, and encrypted backups may retain it until they expire after deletion.</span></label><button class="button-secondary" type="submit">${kyc?'Replace submitted ID':'Submit ID for verification'}</button></form><p class="kyc-privacy-note">Files are encrypted before storage and are not exposed in customer links. A designated platform admin reviews each submission manually; the app never approves identity documents automatically. Production uploads require configured 730-day retention and an assigned reviewer. Removing files deletes them from active account data, while encrypted backups or snapshots may retain copies until they expire.</p></section>`;showModal('Account settings','Manage your installer profile, business details, password and verification.',body,'<button class="button-quiet" data-action="close-modal">Close</button><button class="button-primary" type="submit" form="installer-profile-form">Save profile</button>',true);if(!kycEnabled)document.querySelector('.account-kyc')?.remove();if(!isReviewer&&!activeInstaller.platformMetricsAdmin)document.querySelector('#modal-root .modal-body')?.insertAdjacentHTML('beforeend','<section class="account-kyc account-delete-section"><div><h3>Delete installer account</h3><p>This permanently removes your account and workspace data, including projects, quotes, invoices, inventory, saved drafts, identity documents, and uploaded project media.</p><p class="kyc-privacy-note">This cannot be undone. Encrypted backups may retain copies until they expire.</p></div><button type="button" class="button-danger" data-action="delete-account">Delete account</button></section>')}
document.addEventListener('click',e=>{if(e.target.closest('[data-action="account-settings"]'))openAccountSettings()});
function openAccountDeleteModal(){showModal('Delete your account','This action is permanent. Confirm your identity and type the phrase below to continue.','<form id="account-delete-form"><label class="form-field full"><span>Current password</span><input type="password" name="currentPassword" required maxlength="256" autocomplete="current-password"></label><label class="form-field full"><span>Type DELETE MY ACCOUNT</span><input name="confirmation" required maxlength="32" autocomplete="off" placeholder="DELETE MY ACCOUNT"></label></form><p class="kyc-privacy-note">Your active account data will be removed. Encrypted backups may retain copies until they expire.</p>','<button class="button-quiet" data-action="back-modal">Back</button><button class="button-danger" type="submit" form="account-delete-form">Permanently delete account</button>')}
document.addEventListener('click',e=>{if(e.target.closest('[data-action="delete-account"]'))openAccountDeleteModal()});
document.addEventListener('input',e=>{const field=e.target;if(field?.form?.id!=='installer-profile-form')return;if(field.name==='email'&&String(field.value).trim().toLowerCase()!==String(activeInstaller?.email||'').toLowerCase())document.querySelector('[data-email-status]')?.replaceChildren(document.createTextNode('This new sign-in email is not verified yet.'));if(field.name==='phone'&&String(field.value).trim()!==String(activeInstaller?.businessProfile?.phone||''))document.querySelector('[data-phone-status]')?.replaceChildren(document.createTextNode('This phone number is not verified yet.'))});
document.addEventListener('click',async e=>{const send=e.target.closest('[data-action="send-contact-code"]');if(send){const kind=send.dataset.kind,form=document.getElementById('installer-profile-form'),target=kind==='email'?form?.elements.email?.value:form?.elements.phone?.value;if(!target){toast(kind==='email'?'Enter a valid email address.':'Enter a phone number first.',true);return}send.disabled=true;const finish=SunwiseFeedback.beginButton(send,'Sending code…');try{if(window.saveInstallerProfileDraft)await window.saveInstallerProfileDraft(form);const response=await fetch('/api/account/verification/'+kind+'/request',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(kind==='email'?{email:target}:{phone:target})}),result=await response.json();if(!response.ok)throw new Error(result.error||'Could not send verification code.');document.querySelector('[data-contact-code="'+kind+'"]')?.removeAttribute('hidden');toast(result.message||'Verification code sent.')}catch(error){toast(error.message||'Could not send verification code.',true)}finally{finish();send.disabled=false}return}const confirm=e.target.closest('[data-action="confirm-contact-code"]');if(!confirm)return;const kind=confirm.dataset.kind,form=document.getElementById('installer-profile-form'),entry=document.querySelector('[data-contact-code="'+kind+'"]'),code=entry?.querySelector('input')?.value||'';confirm.disabled=true;const finish=SunwiseFeedback.beginButton(confirm,'Verifying…');try{if(window.saveInstallerProfileDraft)await window.saveInstallerProfileDraft(form);const response=await fetch('/api/account/verification/'+kind+'/confirm',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,...(kind==='phone'?{phone:form?.elements.phone?.value||''}:{})})}),result=await response.json();if(!response.ok)throw new Error(result.error||'Could not verify this contact.');activeInstaller={...activeInstaller,email:result.email||activeInstaller.email,businessProfile:{...activeInstaller.businessProfile,...(result.businessProfile||{})},contactVerification:result.contactVerification};if(form?.elements.email)form.elements.email.value=activeInstaller.email;if(form?.elements.phone&&kind==='phone')form.elements.phone.value=activeInstaller.businessProfile.phone;document.querySelector('[data-email-status]')?.replaceChildren(document.createTextNode(result.contactVerification?.emailVerified?'Verified email address.':'Email not verified.'));document.querySelector('[data-phone-status]')?.replaceChildren(document.createTextNode(result.contactVerification?.phoneVerified?'Verified business phone.':'Phone not verified.'));document.querySelector('[data-kyc-contact-status]')?.replaceChildren(document.createTextNode('Email: '+(result.contactVerification?.emailVerified?'verified':'not verified')+' · Phone: '+(result.contactVerification?.phoneVerified?'verified':'not verified')+' · Name, business name, and address are required before KYC can be reviewed.'));entry?.setAttribute('hidden','');toast(kind==='email'?'Account email verified and saved.':result.alreadyVerified?'This business phone is already verified and saved.':'Business phone verified and saved.')}catch(error){toast(error.message||'Could not verify this contact.',true)}finally{finish();confirm.disabled=false}});

document.addEventListener('submit',async e=>{if(e.target.id!=='installer-profile-form')return;e.preventDefault();const form=e.target,values=new FormData(form),button=document.querySelector('#modal-root button[form="installer-profile-form"]');if(String(values.get('email')||'').trim().toLowerCase()!==String(activeInstaller.email||'').toLowerCase()){toast('Confirm the verification code for the new account email before saving.',true);return}if(button)button.disabled=true;const finish=SunwiseFeedback.beginButton(button,"Saving profile…");try{const result=await window.saveInstallerProfileDraft(form);const displayName=activeInstaller.name,initials=displayName.split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase();document.querySelector('.profile-copy strong').textContent=displayName;document.querySelector('.top-avatar').textContent=initials||'IS';document.querySelector('.avatar').textContent=initials||'IS';closeModal();toast('Installer profile saved.')}catch(error){toast(error.message||'Could not save your profile.',true)}finally{finish();if(button)button.disabled=false}});
document.addEventListener('submit',async e=>{if(e.target.id!=='kyc-form')return;e.preventDefault();const form=e.target,values=new FormData(form),button=form.querySelector('[type="submit"]'),front=values.get('front'),back=values.get('back');if(!(front instanceof File)||!front.size){toast('Choose the front or photo page of your ID.',true);return}if(front.size>4*1024*1024||back instanceof File&&back.size>4*1024*1024){toast('Each ID file must be 4 MB or smaller.',true);return}const asDocument=async file=>file instanceof File&&file.size?{name:file.name,type:file.type,data:await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(new Error('Could not read the selected file.'));reader.readAsDataURL(file)})}:null;if(button)button.disabled=true;const finish=SunwiseFeedback.beginButton(button,"Submitting ID…");try{const response=await fetch('/api/account/kyc',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({documentType:values.get('documentType'),consent:values.get('consent')==='on',front:await asDocument(front),back:await asDocument(back)})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not submit verification documents.');toast('ID submitted. Status: pending verification.');openAccountSettings()}catch(error){toast(error.message||'Could not submit verification documents.',true)}finally{finish();if(button)button.disabled=false}});
document.addEventListener('click',async e=>{if(!e.target.closest('[data-action="delete-kyc"]'))return;if(!confirm('Remove the submitted government ID documents from this account?'))return;const button=e.target.closest('button');button.disabled=true;const finish=SunwiseFeedback.beginButton(button,"Removing documents…");try{const response=await fetch('/api/account/kyc',{method:'DELETE',credentials:'same-origin'}),result=await response.json();if(!response.ok)throw new Error(result.error||'Could not remove verification documents.');toast('Submitted ID documents removed from active account data.');openAccountSettings()}catch(error){toast(error.message||'Could not remove verification documents.',true)}finally{finish();button.disabled=false}});
document.addEventListener('click',e=>{if(e.target.closest('[data-action="change-password"]'))openPasswordChangeModal()});
document.addEventListener('submit',async e=>{if(e.target.id!=='account-delete-form')return;e.preventDefault();const form=e.target,values=new FormData(form),currentPassword=String(values.get('currentPassword')||''),confirmation=String(values.get('confirmation')||'');if(confirmation!=='DELETE MY ACCOUNT'){toast('Type DELETE MY ACCOUNT exactly to confirm.',true);return}const button=document.querySelector('#modal-root button[form="account-delete-form"]');if(button)button.disabled=true;const finish=SunwiseFeedback.beginButton(button,'Deleting account…');try{const response=await fetch('/api/account/delete',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword,confirmation})}),result=await response.json();if(!response.ok)throw new Error(result.error||'Could not delete this account.');clearServerWorkspaceCaches();apiMode=false;activeInstaller=null;syncFailed=false;authView='login';closeModal();showAuth();toast(result.mediaCleanupPending?'Account deleted. Uploaded project media cleanup is pending.':'Account and workspace data deleted.')}catch(error){toast(error.message||'Could not delete this account.',true)}finally{finish();if(button)button.disabled=false}});
document.addEventListener('submit',async e=>{if(e.target.id!=='password-change-form')return;e.preventDefault();const form=e.target,values=new FormData(form),newPassword=String(values.get('newPassword')||'');if(newPassword!==String(values.get('confirmPassword')||'')){toast('The new passwords do not match.',true);return}const button=document.querySelector('#modal-root button[form="password-change-form"]');if(button)button.disabled=true;const finish=SunwiseFeedback.beginButton(button,"Changing password…");try{const response=await fetch('/api/account/password',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword:values.get('currentPassword'),newPassword})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not change your password.');closeModal();toast(result.message||'Password changed.')}catch(error){toast(error.message||'Could not change your password.',true)}finally{finish();if(button)button.disabled=false}});
function findProject(id){return db.projects.find(p=>p.id===id)}
function paymentModal(id) {
  const invoice = activeInvoices().find(item => item.id === id);
  if (!invoice) return;
  const balance = Math.round((Number(invoice.amount) - Number(invoice.paid || 0)) * 100) / 100;
  showModal('Confirm a bank transfer', `${esc(invoice.id)} · ${money(balance)} outstanding`,
    `<form id="payment-form">
      <input type="hidden" name="id" value="${esc(invoice.id)}">
      <div class="form-grid">
        <label class="form-field"><span>Amount received (₦)</span><input name="amount" type="number" min="0.01" max="${balance}" step="0.01" inputmode="decimal" value="${balance}" required></label>
        <label class="form-field"><span>Bank transfer reference</span><input name="reference" maxlength="120" required placeholder="Reference from your bank"></label>
      </div>
      <details class="payment-note"><summary>Add a note</summary><label class="form-field"><span>Note for your records</span><textarea name="note" maxlength="500"></textarea></label></details>
      <p class="notice">Check your bank before confirming. Sunwise updates the balance and opens the receipt after saving.</p>
      <p class="payment-error" data-payment-error role="alert" hidden></p>
    </form>`,
    '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="payment-form">Confirm payment</button>');
}
function toast(message, error = false, state = error ? 'failure' : 'success') {
  SunwiseFeedback.announce(message, state);
}
document.addEventListener('click',e=>{const view=e.target.closest('[data-view]');if(view){setView(view.dataset.view,view.dataset);return}const act=e.target.closest('[data-action]');if(!act)return;const a=act.dataset.action;if(a==='new-project')newProjectModal();if(a==='stage-balance-invoice')stagedInvoiceModal(act.dataset.id,true);if(a==='close-modal')closeModal();if(a==='back-modal')backModal();if(a==='backdrop-close'&&e.target===act)closeModal();if(a==='add-appliance'){const list=document.querySelector('.appliance-list');list?.insertAdjacentHTML('beforeend',applianceRow({},list.children.length));updateSizing()}if(a==='remove-appliance'){act.closest('.appliance-item')?.remove();updateSizing()}if(a==='open-project')openProject(act.dataset.id);if(a==='detail-tab'){detailTab=act.dataset.tab;renderProjectModal(findProject(detailProjectId))}if(a==='customer-preview')customerPreview(act.dataset.id);if(a==='accept-quote')acceptQuote(act.dataset.id);if(a==='mark-complete'){const p=findProject(act.dataset.id);if(p){p.status='Completed';p.updated='Today';saveState('Project marked complete.');closeModal();render()}}if(a==='add-equipment')addEquipmentModal();if(a==='record-payment')paymentModal(act.dataset.id);if(a==='learn')toast('Create a project, review the system estimate, then share the quote preview.');});
document.addEventListener('submit', event => {
  const form = event.target;
  if (form.matches('#new-project-form')) { event.preventDefault(); createProject(form); }
  if (form.matches('#payment-form')) { event.preventDefault(); recordPayment(form); }
  if (form.matches('#equipment-form')) { event.preventDefault(); saveEquipment(form); }
});
document.addEventListener('input', event => {
  if (event.target.closest('#new-project-form')) updateSizing();
  if (event.target.id === 'project-search') {
    projectQuery = event.target.value;
    filterProjects();
  }
  if (event.target.id === 'catalog-search') filterCatalog();
});
document.addEventListener('change', event => {
  if (event.target.id === 'project-filter') {
    projectStatus = event.target.value;
    filterProjects();
  }
  if (event.target.id === 'invoice-filter') {
    invoiceFilter = event.target.value;
    render();
    document.querySelector('#invoice-filter')?.focus();
  }
  if (event.target.id === 'catalog-filter') filterCatalog();
});

function filterProjects() {
  const query = projectQuery.trim().toLowerCase();
  const rows = document.querySelectorAll('#project-results [data-project-search]');
  let visible = 0;
  for (const row of rows) {
    row.hidden = !row.dataset.projectSearch.includes(query)
      || Boolean(projectStatus && !(projectStatus === 'Awaiting reply'
        ? quoteStatuses.includes(row.dataset.projectStatus)
        : row.dataset.projectStatus === projectStatus));
    if (!row.hidden) visible++;
  }
  const count = document.getElementById('project-result-count');
  if (count) count.textContent = visible === rows.length ? `${visible} projects` : `${visible} of ${rows.length} projects`;
  const empty = document.getElementById('project-no-results');
  if (empty) empty.hidden = visible > 0;
}
function filterCatalog(){
  const grid=document.getElementById('catalog-grid');
  if(!grid)return;
  const normalize=value=>String(value||'').trim().toLowerCase().replace(/\s+/g,' ');
  const q=normalize(document.getElementById('catalog-search')?.value);
  const cat=normalize(document.getElementById('catalog-filter')?.value);
  const cards=grid.querySelectorAll('.equipment-card');
  let visible=0;
  for(const card of cards){
    const actual=normalize(card.dataset.category);
    const family=normalize(equipmentTechnicalCategory(actual));
    const matches=!cat||actual===cat||(cat===family&&!/charger|accessor|rack|stand|box|connector|lug|clip|mount/.test(actual));
    const show=matches&&normalize(card.dataset.search+' '+actual).includes(q);
    card.style.display=show?'':'none';
    if(show)visible++;
  }
  const count=document.getElementById('catalog-count');
  if(count)count.textContent=(cat||q?visible+' of ':'')+cards.length+(cards.length===1?' item':' items');
  grid.querySelector('[data-no-results]')?.remove();
  if(cards.length&&!visible)grid.insertAdjacentHTML('beforeend','<div class="empty-state" data-no-results>No inventory items match. <button type="button" class="button-secondary" id="sunwise-clear-inventory">Clear filters</button></div>');
}
document.addEventListener('click',event=>{
  if(!event.target.closest('#sunwise-clear-inventory'))return;
  document.getElementById('catalog-filter').value='';
  document.getElementById('catalog-search').value='';
  filterCatalog();
});
document.querySelector('#menu-toggle').addEventListener('click',e=>{const sidebar=document.querySelector('#sidebar'),open=sidebar.classList.toggle('open');document.body.classList.toggle('mobile-nav-open',open);e.currentTarget.setAttribute('aria-expanded',String(open));e.currentTarget.setAttribute('aria-label',open?'Close menu':'Open menu')});
document.addEventListener('click',event=>{const sidebar=document.querySelector('#sidebar'),toggle=document.querySelector('#menu-toggle');if(!sidebar?.classList.contains('open')||event.target.closest('#menu-toggle'))return;if(event.target.closest('#sidebar .nav-item')||!sidebar.contains(event.target)){sidebar.classList.remove('open');document.body.classList.remove('mobile-nav-open');toggle?.setAttribute('aria-expanded','false');toggle?.setAttribute('aria-label','Open menu')}});
document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;const sidebar=document.querySelector('#sidebar'),toggle=document.querySelector('#menu-toggle');if(!sidebar?.classList.contains('open'))return;sidebar.classList.remove('open');document.body.classList.remove('mobile-nav-open');toggle?.setAttribute('aria-expanded','false');toggle?.setAttribute('aria-label','Open menu');toggle?.focus()});

// Customer collaboration additions: proposals remain requests until the installer approves them.
let portalMode=false;
let budgetOptions=[];
function openProject(id){const p=findProject(id);if(!p)return;detailProjectId=id;detailTab='overview';portalMode=false;renderProjectModal(p)}
function customerPreviewBase(id){const p=findProject(id);if(!p)return;detailProjectId=id;detailTab='quote';portalMode=true;budgetOptions=[];renderProjectModal(p)}
function computeBudgetOptionsBase(p,budget){const d=p.design;const invs=db.catalog.filter(x=>x.category==='Inverter'&&x.stock!=='On order'&&aCapacity(x)>=d.inverter);const bats=db.catalog.filter(x=>x.category==='Battery'&&x.stock!=='On order'&&aCapacity(x)>0);const panels=db.catalog.filter(x=>x.category==='Solar panel'&&x.stock!=='On order'&&aCapacity(x)>0);const install=p.items.find(x=>/install|cabling|protection|BOS/i.test(x.label))||{label:'Installation, cabling & protection',qty:1,price:285000,cost:180000};const options=[];for(const inv of invs)for(const bat of bats)for(const panel of panels){const bqty=Math.max(1,Math.ceil(d.battery/bat.capacity));const pqty=Math.max(1,Math.ceil(d.pv*1000/panel.capacity));const items=[{label:`${inv.brand} ${inv.name}`,qty:1,price:inv.price,cost:inv.cost},{label:`${bat.brand} ${bat.name}`,qty:bqty,price:bat.price,cost:bat.cost},{label:`${panel.brand} ${panel.name} ${panel.capacity}${panel.unit}`,qty:pqty,price:panel.price,cost:panel.cost},{...install}];const total=items.reduce((s,i)=>s+i.qty*i.price,0);if(total<=budget)options.push({items,total,design:{...d},budget})}options.sort((a,b)=>b.total-a.total);return options.slice(0,4)}
function renderProjectModalBase(p){if(!p)return;const amount=projectTotal(p);const head=`<div class="project-detail-top"><div><h2>${esc(p.name)}</h2><p>${esc(p.customer)} · ${esc(p.city)}, ${esc(p.state)}</p><p style="margin-top:5px">${esc(p.address||'')} · ${esc(p.phone||'')}</p></div><div>${pill(p.status)}</div></div>`;const tabs=`<div class="detail-tabs"><button class="detail-tab ${detailTab==='overview'?'active':''}" data-action="detail-tab" data-tab="overview">Overview</button><button class="detail-tab ${detailTab==='survey'?'active':''}" data-action="detail-tab" data-tab="survey">Site survey</button><button class="detail-tab ${detailTab==='quote'?'active':''}" data-action="detail-tab" data-tab="quote">${portalMode?'Customer quote':'Quotation'}</button></div>`;let body=head+tabs;if(detailTab==='overview'){const cost=p.items.reduce((s,i)=>s+i.qty*i.cost,0);body+=`<div class="detail-cards"><div class="detail-mini"><small>Daily energy</small><strong>${p.design.energy} kWh</strong></div><div class="detail-mini"><small>Suggested system</small><strong>${p.design.inverter} kVA · ${p.design.battery} kWh</strong></div><div class="detail-mini solar-target"><small>Solar array target</small><strong>${p.design.pv != null && Number.isFinite(Number(p.design.pv)) ? Number(p.design.pv) + ' kWp' : 'Pending'}</strong></div><div class="detail-mini"><small>Estimated gross profit</small><strong>${money(amount-cost)}</strong></div></div><table class="detail-lines">${p.items.map(i=>`<tr><td>${esc(i.label)} <span class="muted">× ${i.qty}</span></td><td>${money(i.price*i.qty)}</td></tr>`).join('')}<tr><td><strong>Quotation total</strong></td><td>${money(amount)}</td></tr></table>`;if(p.customerRequest?.status==='Pending review')body+=`<div class="request-card"><div><strong>Customer change request</strong><span class="status-pill quote">Pending review</span></div><p>${esc(p.customerRequest.message||'Customer selected a budget option.')}</p><small>Budget: ${money(p.customerRequest.budget)} · Proposed total: ${money(p.customerRequest.items.reduce((s,i)=>s+i.qty*i.price,0))}</small><div class="inline-actions"><button class="button-quiet" data-action="reject-change" data-id="${p.id}">Decline request</button><button class="button-primary" data-action="approve-change" data-id="${p.id}">Approve revised quote</button></div></div>`;else if(p.customerRequest)body+=`<div class="notice">Most recent customer request: ${esc(p.customerRequest.status)}${p.customerRequest.message?` · ${esc(p.customerRequest.message)}`:''}</div>`;}
else if(detailTab==='survey'){body+=`<div class="detail-cards"><div class="detail-mini"><small>Project type</small><strong>${esc(p.type)}</strong></div><div class="detail-mini"><small>Standby profile</small><strong>Varies by appliance</strong></div><div class="detail-mini"><small>Peak sun assumption</small><strong>${p.psh} h/day</strong></div></div><table class="detail-lines"><tr><td><strong>Appliance</strong></td><td>Qty · W · h/day</td></tr>${p.appliances.map(a=>`<tr><td>${esc(a.name)}</td><td>${a.qty} · ${a.watts} W · ${a.hours} h</td></tr>`).join('')}</table><div class="notice">Estimated daily usage: ${p.design.energy} kWh. Verify starting surge and operating assumptions on site.</div>`;}
else{const optionHtml=budgetOptions.length?budgetOptions.map((o,n)=>`<label class="budget-option"><input type="radio" name="budget-option" value="${n}" ${n===0?'checked':''}><span><strong>${money(o.total)}</strong><small>${o.items.slice(0,3).map(i=>esc(i.label)).join(' · ')}</small></span><em>Meets estimated system requirements</em></label>`).join(''):`<div id="budget-result" class="muted" style="font-size:10px;padding:8px 0">Enter a budget to explore suitable combinations from this installer’s catalog.</div>`;body+=`<div class="portal-preview"><div class="portal-brand">☼ sunwise.</div><div class="portal-hero"><small>PROPOSAL FOR ${esc(p.customer).toUpperCase()}${p.customerRequest?.status==='Approved'?' · REVISED QUOTE':''}</small><h3>${esc(p.name)}</h3><p>${esc(p.city)}, ${esc(p.state)} · Valid for ${esc(p.validity||'14 days')}</p><div class="portal-price">${money(amount)}</div><p>${p.design.inverter} kVA inverter · ${p.design.battery} kWh battery · ${p.design.pv} kW solar</p></div><div class="portal-lines">${p.items.map(i=>`<div class="portal-line"><span>${esc(i.label)} × ${i.qty}</span><strong>${money(i.price*i.qty)}</strong></div>`).join('')}<div class="portal-line"><strong>Total</strong><strong>${money(amount)}</strong></div></div><div class="budget-tools"><strong>Explore your budget</strong><div class="budget-entry"><span>₦</span><input id="customer-budget" type="number" min="1" placeholder="Enter your maximum budget" value="${p.customerRequest?.budget||''}"><button class="button-secondary" data-action="explore-budget" data-id="${p.id}">Find options</button></div><div class="budget-options">${optionHtml}</div><label class="form-field"><span>Message to your installer (optional)</span><textarea id="customer-request-message" placeholder="Tell us what you’d like to change">${esc(p.customerRequest?.message||'')}</textarea></label><button class="button-secondary" data-action="submit-change" data-id="${p.id}">Send selected option for installer review</button><small class="muted">Your request does not change the quote. The installer reviews it and sends back any revised quotation.</small></div></div><div class="notice">Installer preview only. Create a private link from Project overview to let your customer review and respond securely.</div>`;}
const footer=portalMode?`<button class="button-quiet" data-action="close-modal">Close preview</button><div class="inline-actions"><button class="button-secondary" data-action="print-quote" data-id="${p.id}">Print / Save PDF</button>${quoteCanBeAccepted(p)&&['Quote ready','Awaiting acceptance'].includes(p.status)?`<button class="button-primary" data-action="accept-quote" data-id="${p.id}">Accept quotation →</button>`:''}</div>`:p.customerRequest?.status==='Pending review'?`<button class="button-quiet" data-action="close-modal">Close</button><div class="inline-actions"><button class="button-secondary" data-action="customer-preview" data-id="${p.id}">Customer preview</button><button class="button-primary" data-action="approve-change" data-id="${p.id}">Review & approve request →</button></div>`:`<button class="button-quiet" data-action="close-modal">Close</button><div class="inline-actions"><button class="button-secondary" data-action="customer-preview" data-id="${p.id}">Customer preview</button>${quoteCanBeAccepted(p)&&['Quote ready','Awaiting acceptance'].includes(p.status)?`<button class="button-primary" data-action="accept-quote" data-id="${p.id}">Simulate customer acceptance →</button>`:''}</div>`;const projectFooter=portalMode?footer:footer.replace('<button class="button-quiet" data-action="close-modal">Close</button>','<button class="button-quiet" data-action="close-modal">Close</button><button class="button-secondary" data-action="print-quote" data-id="'+esc(p.id)+'">Download quote</button>');showModal(portalMode?'Customer quotation':'Project details',`${p.id} · Created ${p.created||'today'}`,body,projectFooter,true)}
function submitCustomerChangeBase(id){const p=findProject(id);if(!p)return;const selected=document.querySelector('input[name="budget-option"]:checked');const option=selected?budgetOptions[+selected.value]:null;const budget=+document.querySelector('#customer-budget')?.value||option?.budget||0;const message=document.querySelector('#customer-request-message')?.value.trim()||'';if(!option&&!message){toast('Choose a budget option or add a message for the installer.',true);return}p.customerRequest={budget,items:option?.items||p.items.map(i=>({...i})),message,status:'Pending review',submitted:new Date().toISOString()};p.status='Awaiting installer review';p.updated='Today';saveState('Change request sent to the installer for review.');portalMode=false;detailTab='overview';renderProjectModal(p)}
function approveCustomerChange(id){const p=findProject(id);if(!p?.customerRequest||p.customerRequest.status!=='Pending review')return;p.revisions=p.revisions||[];p.revisions.push({revision:p.quoteRevision||1,items:p.items.map(i=>({...i})),total:projectTotal(p),savedAt:new Date().toISOString()});p.items=p.customerRequest.items.map(i=>({...i}));p.customerRequest.status='Approved';p.quoteRevision=(p.quoteRevision||1)+1;p.status='Awaiting acceptance';p.updated='Today';saveState('Revised quotation is ready for customer acceptance.');portalMode=false;detailTab='overview';renderProjectModal(p)}
function rejectCustomerChange(id){const p=findProject(id);if(!p?.customerRequest)return;p.customerRequest.status='Declined';p.status='Quote ready';p.updated='Today';saveState('Request declined. The existing quotation is unchanged.');renderProjectModal(p)}
function installerDocumentContact() {
  const profile = activeInstaller?.businessProfile || {};
  return {
    businessName: profile.businessName || activeInstaller?.name || 'Installer',
    email: activeInstaller?.email,
    phone: profile.phone,
    address: profile.address,
    paymentDetails: profile.invoicePaymentDetails
  };
}
function documentContactMarkup(contact, includeName = true) {
  const details = [contact.phone, contact.email, contact.address].filter(Boolean);
  return `<section class="document-contact">${includeName ? `<strong>${esc(contact.businessName || 'Installer')}</strong>` : ''}${details.map(value => `<span>${esc(value)}</span>`).join('')}</section>`;
}
function invoiceBankMarkup(details) {
  if (!details?.bankName || !details.accountName || !details.accountNumber) return '';
  return `<dl class="invoice-bank-details">
    <div><dt>Bank</dt><dd>${esc(details.bankName)}</dd></div>
    <div><dt>Account holder</dt><dd>${esc(details.accountName)}</dd></div>
    <div><dt>Account number</dt><dd>${esc(details.accountNumber)}</dd></div>
  </dl>`;
}
function sunwiseDocumentLogo() {
  return `<svg width="18" height="18" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="30" fill="#14372c"/>
  <circle cx="64" cy="64" r="23" fill="#d5ef78"/>
  <g stroke="#d5ef78" stroke-linecap="round" stroke-width="8">
    <path d="M64 14v13M64 101v13M14 64h13M101 64h13M29 29l9 9M90 90l9 9M99 29l-9 9M38 90l-9 9"/>
  </g>
</svg>`;
}
function documentSunwiseFooter() {
  return `<div class="document-powered">${sunwiseDocumentLogo()}Powered by Sunwise</div>`;
}
function quotePrintMarkup(project, contact) {
  const bankDetails = invoiceBankMarkup(contact.paymentDetails);
  const design = project.design || {};
  const location = [project.city, project.state].filter(Boolean).join(', ');
  const system = [
    [design.inverter, 'kVA inverter'],
    [design.battery, 'kWh battery'],
    [design.pv, 'kWp solar array']
  ].filter(([size]) => size != null && Number.isFinite(Number(size)))
    .map(([size, label]) => `${esc(size)} ${label}`);
  const items = project.items || [];
  const total = items.reduce((sum, item) => sum + (Number(item.qty) || 0) * (Number(item.price) || 0), 0);
  const awaitingPrices = items.some(item => item.pricePending);
  const lines = items.map(item => `<tr>
    <td>${esc(window.SunwiseEngineeringUtils.customerItemLabel(item.label))}</td>
    <td>${esc(item.qty)}</td>
    <td>${item.pricePending ? 'Pending' : money(item.price)}</td>
    <td>${item.pricePending ? 'Pending' : money(item.qty * item.price)}</td>
  </tr>`).join('');
  return `
    <header class="quotation-heading">
      ${documentContactMarkup(contact)}
      <div class="quotation-brand">${sunwiseDocumentLogo()}<span>Sunwise</span></div>
    </header>
    <section class="quotation-summary">
      <div><h1>Quotation</h1><p>${esc(project.name)}</p></div>
      <dl>
        <div><dt>Prepared for</dt><dd>${esc(project.customer || 'Customer')}</dd></div>
        ${location ? `<div><dt>Site</dt><dd>${esc(location)}</dd></div>` : ''}
        <div><dt>Valid for</dt><dd>${esc(project.validity || '14 days')}</dd></div>
      </dl>
      ${system.length ? `<p class="quotation-system">${system.join(' · ')}</p>` : ''}
    </section>
    <table class="quotation-items">
      <thead><tr><th scope="col">Description</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Amount</th></tr></thead>
      <tbody>${lines || '<tr><td colspan="4">No items added yet.</td></tr>'}</tbody>
    </table>
    <div class="quotation-closing">
      <div class="quotation-total"><span>${awaitingPrices ? 'Total for priced items' : 'Quotation total'}</span><strong>${money(total)}</strong></div>
      ${bankDetails ? `<section class="quotation-bank"><h2>Bank details</h2>${bankDetails}</section>` : ''}
      ${documentSunwiseFooter()}
    </div>`;
}

function printQuote(id) {
  const project = findProject(id);
  if (!project) return;
  printCustomerQuotation(project, installerDocumentContact());
}
function printCustomerQuotation(project, contact) {
  const printRoot = document.createElement('main');
  printRoot.className = 'print-document quote-print-document';
  printRoot.setAttribute('aria-label', 'Customer quotation');
  printRoot.innerHTML = quotePrintMarkup(project, contact);
  document.body.append(printRoot);
  document.body.classList.add('printing-quote');
  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    printRoot.remove();
    document.body.classList.remove('printing-quote');
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
  setTimeout(cleanup, 30000);
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;const id=b.dataset.id;if(b.dataset.action==='explore-budget'){const budget=+document.querySelector('#customer-budget')?.value;if(!budget){toast('Enter a budget to explore options.',true);return}const p=findProject(id);budgetOptions=computeBudgetOptions(p,budget);if(!budgetOptions.length)toast('No catalog combination meets both the design estimate and budget. Try another budget or ask the installer.',true);renderProjectModal(p)}if(b.dataset.action==='submit-change')submitCustomerChange(id);if(b.dataset.action==='approve-change')approveCustomerChange(id);if(b.dataset.action==='reject-change')rejectCustomerChange(id);if(b.dataset.action==='print-quote')printQuote(id)});

document.addEventListener('click',e=>{const b=e.target.closest('[data-action="print-invoice"]');if(b)printInvoice(b.dataset.id)});
if('serviceWorker' in navigator && /^https?:$/.test(location.protocol))window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(()=>{}));

function pageHead(eyebrow,title,desc,button=''){if(title==='Invoices & payments')button=`<div class="inline-actions">${button}<button class="button-secondary" data-action="new-stage-invoice">＋ Staged invoice</button></div>`;return `<div class="page-head"><div>${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ''}<h1>${title}</h1>${desc ? `<p>${desc}</p>` : ''}</div>${button}</div>`}
function invoiceChoiceModal(p){const amount=projectTotal(p);showModal('Create an invoice',`Accepted quotation · ${p.name} · ${money(amount)}`,`<div class="invoice-choice-grid"><button class="invoice-choice" data-action="issue-full-invoice" data-id="${p.id}"><span>₦</span><strong>Full project invoice</strong><small>Bill the full approved quotation now.</small></button><button class="invoice-choice" data-action="stage-first-invoice" data-id="${p.id}"><span>◷</span><strong>Deposit / staged invoice</strong><small>Bill a deposit or agreed project stage.</small></button></div><div class="notice">Invoice lines are copied from the accepted quotation. Each staged invoice tracks its own amount and payments.</div>`,`<button class="button-quiet" data-action="close-modal">Do this later</button>`,true)}

registerAppHandlerExtension('renderProjectModal', next => function(project) {
  const result = next(project);
  if (!project || portalMode || detailTab !== 'overview') return result;
  const summary = document.querySelector('#modal-root .detail-cards');
  if (!summary) return result;
  if (project.status === 'Customer accepted' && !activeInvoices().some(invoice => invoice.projectId === project.id)) {
    summary.insertAdjacentHTML('beforebegin', `<section class="project-next-step"><div><strong>Quote accepted</strong><small>Create a full invoice or bill a deposit.</small></div><button type="button" class="button-primary" data-action="create-invoice-from-accepted" data-id="${esc(project.id)}">Create invoice</button></section>`);
  }
  return result;
});
async function recordPaymentBase(form) {
  if (form.dataset.submitting === 'true') return;
  const fd = new FormData(form);
  const id = String(fd.get('id') || '');
  const amount = Number(fd.get('amount'));
  const reference = String(fd.get('reference') || '').trim();
  const note = String(fd.get('note') || '').trim();
  const error = form.querySelector('[data-payment-error]');
  const report = message => {
    if (!form.isConnected) return;
    error.textContent = message;
    error.hidden = !message;
  };
  if (!Number.isFinite(amount) || amount <= 0 || !reference) {
    report('Enter the amount received and the reference from your bank.');
    return;
  }
  const button = document.querySelector('button[form="payment-form"]');
  form.dataset.submitting = 'true';
  report('');
  if (button) button.disabled = true;
  const finish = SunwiseFeedback.beginButton(button, 'Saving payment…');
  try {
    let index;
    if (apiMode) {
      const installerId = activeInstaller?.id;
      await syncQueue;
      if (!form.isConnected || !installerId || activeInstaller?.id !== installerId) return;
      if (syncFailed) {
        report('Resolve the workspace sync error before confirming a payment.');
        return;
      }
      const response = await fetch('/api/invoices/' + encodeURIComponent(id) + '/payments/confirm', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount, reference, note })
      });
      const result = await response.json().catch(() => ({}));
      if (activeInstaller?.id !== installerId) return;
      if (!response.ok) {
        report(result.error || 'Payment could not be confirmed. Check the details and try again.');
        return;
      }
      applyWorkspaceRefresh(result);
      index = result.index;
    } else {
      const invoice = activeInvoices().find(item => item.id === id);
      if (!invoice || amount > Math.round((Number(invoice.amount) - Number(invoice.paid || 0)) * 100) / 100) {
        report('Payment must be within the remaining invoice balance.');
        return;
      }
      const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
      const known = payments.findIndex(payment => String(payment.reference).trim().toLowerCase() === reference.toLowerCase());
      if (known >= 0) {
        report('This reference has already been recorded. Open Receipts from the invoice.');
        return;
      }
      const now = new Date();
      index = payments.length;
      invoice.payments = [...payments, { amount, method: 'manual_transfer', reference, note, createdAt: now.toISOString(), date: now.toLocaleDateString('en-NG', { day: 'numeric', month: 'short' }) }];
      invoice.paid = Math.round((Number(invoice.paid || 0) + amount) * 100) / 100;
      invoice.status = invoice.paid >= Number(invoice.amount) ? 'Paid' : 'Part paid';
      invoice.updated = 'Today';
      await saveState();
      render();
    }
    if (!form.isConnected) return;
    closeModal();
    printReceipt(id, index);
  } catch {
    report('Sunwise could not confirm the save. Keep this reference and try again.');
  } finally {
    finish();
    delete form.dataset.submitting;
    if (button?.isConnected) button.disabled = false;
  }
}
function printReceipt(id,index){const i=db.invoices.find(x=>x.id===id),payment=i?.payments?.[index];if(!i||!payment)return;const body=`<div class="print-document"><div class="print-brand">☼ sunwise.<span>PAYMENT RECEIPT</span></div><div class="print-document-title"><div><div class="eyebrow">RECEIPT</div><h2>RCPT-${esc(i.id)}-${String(index+1).padStart(2,'0')}</h2><p>Received ${esc(payment.date)} · Reference ${esc(payment.reference)}</p></div><span class="status-pill paid">Confirmed</span></div><div class="print-customer"><div><small>RECEIVED FROM</small><strong>${esc(i.customer)}</strong><span>${esc(i.project)}</span></div><div><small>INVOICE</small><strong>${esc(i.id)}</strong><span>${esc(i.stage||'Project invoice')}</span></div></div><div class="receipt-amount"><small>PAYMENT RECEIVED</small><strong>${money(payment.amount)}</strong></div><table class="detail-lines"><tr><td>Invoice total</td><td>${money(i.amount)}</td></tr><tr><td>Total paid to date</td><td>${money(i.paid)}</td></tr><tr><td>Remaining balance</td><td>${money(Math.max(i.amount-i.paid,0))}</td></tr></table><div class="print-payment-note"><strong>Payment method</strong><p>Bank transfer confirmed by the installer. Reference: ${esc(payment.reference)}.</p></div><div class="print-footer">This receipt confirms the payment shown above.</div></div>`;showModal('Payment receipt',`${i.id} · ${money(payment.amount)} received`,body,`<button class="button-quiet" data-action="close-modal">Close</button><button class="button-primary" data-action="print-document">Print / Save PDF</button>`,true)}
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;const id=b.dataset.id;if(b.dataset.action==='new-stage-invoice')stagedInvoiceModal();if(b.dataset.action==='issue-full-invoice')issueFullInvoice(id);if(b.dataset.action==='stage-first-invoice')stagedInvoiceModal(id)});
document.addEventListener('submit',e=>{if(e.target.id==='staged-invoice-form'){e.preventDefault();saveStagedInvoice(e.target)}});

let activeInstaller=null;
let authView=new URLSearchParams(location.search).get('mode')==='register'?'register':'login';
function showAuthWithoutReferral(error=''){document.body.classList.add('auth-pending');const isRegister=authView==='register';document.querySelector('#auth-root').innerHTML=`<main class="auth-screen"><section class="auth-card"><a class="brand auth-brand" href="#"><span class="brand-mark">☼</span><span>sunwise<span class="brand-dot">.</span></span></a><div class="eyebrow">INSTALLER WORKSPACE</div><h1>${isRegister?'Create your workspace':'Welcome back'}</h1><p>${isRegister?'Set up an account to keep your projects private and sync them on this server.':'Sign in to open your installer workspace.'}</p><div class="auth-tabs"><button type="button" data-action="auth-mode" data-mode="login" class="${!isRegister?'selected':''}">Sign in</button><button type="button" data-action="auth-mode" data-mode="register" class="${isRegister?'selected':''}">Create account</button></div>${error?`<div class="auth-error" data-feedback="failure" role="alert">${esc(error)}</div>`:''}<form id="auth-form">${isRegister?`<label class="form-field"><span>Your name</span><input name="name" required minlength="2" autocomplete="name" placeholder="e.g. Tunde Adeyemi"></label>`:''}<label class="form-field"><span>Email address</span><input name="email" type="email" required autocomplete="email" placeholder="you@business.com"></label><div class="form-field"><label for="auth-password">Password</label><div class="auth-password-control"><input id="auth-password" name="password" type="password" required minlength="${isRegister?'12':'1'}" maxlength="256" autocomplete="${isRegister?'new-password':'current-password'}" placeholder="${isRegister?'At least 12 characters':'Your password'}"><button class="auth-password-toggle" type="button" data-action="toggle-auth-password" aria-controls="auth-password" aria-label="Show password">Show</button></div></div>${isRegister?`<small class="auth-hint">Use 12 or more characters. The password is never stored as plain text.</small>`:''}<button class="button-primary auth-submit" type="submit">${isRegister?'Create secure workspace':'Sign in'} →</button></form></section><aside class="auth-aside"><div class="auth-sun">☼</div><div class="eyebrow">MADE FOR THE WORK YOU DO</div><h2>From the first survey to the final handover.</h2><p>Keep your customers, system designs, quotes, and payment records together in one workspace.</p><div class="auth-aside-foot">Nigerian solar installation workspace</div></aside></main>`;}
let showAuth = function showAuthWithReferral(error='') {
  showAuthWithoutReferral(error);
  if (authView === 'login') {
    const form = document.querySelector('#auth-form');
    form?.querySelector('button[type="submit"]')?.insertAdjacentHTML('afterend',
      '<button type="button" class="text-button password-recovery-link" data-action="forgot-password">Forgot password?</button>');
  }
  if (authView !== 'register') return;
  const form = document.querySelector('#auth-form');
  if (!form || form.elements.namedItem('referralCode')) return;
  const field = document.createElement('label');
  field.className = 'form-field';
  field.innerHTML = '<span>Referral code (optional)</span><input name="referralCode" maxlength="32" autocomplete="off" placeholder="Enter a referral code">';
  field.querySelector('input').value = window.authReferralCodeDraft || new URLSearchParams(location.search).get('ref') || '';
  const hint = form.querySelector('.auth-hint');
  if (hint) hint.before(field);
  else form.querySelector('button[type="submit"]')?.before(field);
};
let passwordRecoveryToken = '';
function takePasswordRecoveryToken() {
  if (!location.href) return false;
  const url = new URL(location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const token = fragment.get('reset-password') || url.searchParams.get('reset') || '';
  if (!token) return false;
  fragment.delete('reset-password');
  url.hash = fragment.toString();
  url.searchParams.delete('reset');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  passwordRecoveryToken = /^[A-Za-z0-9_-]{43}$/.test(token) ? token : '';
  showPasswordRecovery(passwordRecoveryToken ? 'reset' : 'request', passwordRecoveryToken ? '' : 'This reset link is invalid. Request a new one.');
  return true;
}
function showPasswordRecovery(mode, message = '') {
  document.body.classList.add('auth-pending');
  const root = document.querySelector('#auth-root');
  const reset = mode === 'reset';
  root.innerHTML = `<main class="auth-screen password-recovery-screen"><section class="auth-card">
    <a class="brand auth-brand" href="/"><span class="brand-mark">☼</span><span>sunwise<span class="brand-dot">.</span></span></a>
    <h1>${reset ? 'Set a new password' : 'Forgot password?'}</h1>
    <p>${reset ? 'Choose a new password for your Sunwise account.' : 'Enter your account email to request a one-time reset link.'}</p>
    <div class="auth-recovery-message" role="status" data-recovery-message hidden></div>
    <form id="password-recovery-form" data-mode="${mode}">
    ${reset ? `<label class="form-field"><span>New password</span><input name="password" type="password" minlength="12" maxlength="256" autocomplete="new-password" required><small>Use at least 12 characters.</small></label>
      <label class="form-field"><span>Confirm password</span><input name="confirm" type="password" minlength="12" maxlength="256" autocomplete="new-password" required></label>`
      : '<label class="form-field"><span>Email address</span><input name="email" type="email" maxlength="254" autocomplete="email" required placeholder="you@business.com"></label>'}
    <button type="submit" class="button-primary auth-submit">${reset ? 'Reset password' : 'Send reset link'}</button></form>
    <button type="button" class="text-button password-recovery-link" data-action="back-to-sign-in">Back to sign in</button>
    ${reset ? '<button type="button" class="text-button password-recovery-link" data-action="forgot-password">Request a new link</button>' : ''}
    </section></main>`;
  if (message) {
    const status = root.querySelector('[data-recovery-message]');
    status.hidden = false; status.textContent = message;
  }
}
document.addEventListener('click', event => {
  const button = event.target.closest('[data-action="forgot-password"], [data-action="back-to-sign-in"]');
  if (!button) return;
  passwordRecoveryToken = '';
  if (button.dataset.action === 'forgot-password') showPasswordRecovery('request');
  else { authView = 'login'; showAuth(); }
});
document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'password-recovery-form') return;
  event.preventDefault();
  const values = new FormData(form), reset = form.dataset.mode === 'reset';
  const status = document.querySelector('[data-recovery-message]');
  const showStatus = message => { status.textContent = message; status.hidden = false; };
  if (reset && values.get('password') !== values.get('confirm')) return showStatus('Passwords do not match.');
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const response = await fetch('/api/password-reset/' + (reset ? 'complete' : 'request'), {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reset ? { token: passwordRecoveryToken, password: values.get('password') } : { email: values.get('email') })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not complete password recovery.');
    if (reset) {
      passwordRecoveryToken = ''; authView = 'login'; showAuth(); toast('Password reset. Sign in with your new password.');
    } else {
      form.reset(); showStatus(result.message || 'If an account exists, a reset link will be emailed.');
    }
  } catch (error) {
    showStatus(error instanceof TypeError ? 'Cannot reach Sunwise. Check your connection and try again.' : error.message);
  } finally { button.disabled = false; }
});
function showWorkspaceIdentityGate(installer) {
  activeInstaller = { ...installer };
  apiMode = true;
  deferredWorkspaceRefresh = null;
  clearServerWorkspaceCaches();
  closeModal();
  document.body.classList.add('auth-pending');
  const reviewer = installer.identityReviewer === true;
  document.querySelector('#auth-root').innerHTML = `
    <main class="auth-screen" id="workspace-identity-gate">
      <section class="auth-card">
        <a class="brand auth-brand" href="/" aria-label="Sunwise home"><span class="brand-mark">☼</span>Sunwise</a>
        <h1>${reviewer ? 'Installer identity review' : 'Verify your email and phone'}</h1>
        <p>${reviewer ? 'Open Account settings to review installer submissions. This reviewer account is reserved for identity reviews.' : 'Verify the email address and phone number on your account to use the platform. Government ID verification is optional for beginners and may be required for premium features later.'}</p>
        <p data-identity-status role="status"${reviewer ? ' hidden' : ''}>${reviewer ? '' : 'Checking contact verification…'}</p>
        <button class="button-primary" type="button" data-action="account-settings">Account settings</button>
        <button class="button-quiet" type="button" data-action="check-identity-status">Check status</button>
        <button class="button-quiet" type="button" data-action="logout">Sign out</button>
      </section>
    </main>`;
  if (!reviewer) {
    const checkButton = document.querySelector('#workspace-identity-gate [data-action="check-identity-status"]');
    if (checkButton) return refreshIdentityStatus(checkButton, true);
  }
}
async function refreshIdentityStatus(button, initial = false) {
  const status = button.closest('#workspace-identity-gate')?.querySelector('[data-identity-status]');
  if (!status || button.disabled) return;
  const requestOptions = { credentials: 'same-origin', cache: 'no-store' };
  button.disabled = true;
  const finish = SunwiseFeedback.beginButton(button);
  status.hidden = false;
  status.textContent = 'Checking contact verification…';
  try {
    let installer = activeInstaller;
    if (!initial) {
      const account = await fetch('/api/me', requestOptions);
      if (!button.isConnected) return;
      if (account.status === 401) {
        activeInstaller = null;
        authView = 'login';
        showAuth('Your session has ended. Sign in to check your verification status.');
        return;
      }
      if (!account.ok) throw new Error('Could not read installer account.');
      installer = await account.json();
      if (!button.isConnected) return;
      if (!installer.workspaceAccessRequired) {
        await loadInstallerWorkspace(installer);
        return;
      }
    }
    const reviewer = installer.identityReviewer === true;
    if (!reviewer) {
      const contacts = installer.contactVerification || {};
      const missing = [];
      if (!contacts.emailVerified) missing.push('email');
      if (!contacts.phoneVerified) missing.push('phone');
      status.textContent = missing.length
        ? `Verify your ${missing.join(' and ')} in Account settings to open your workspace. ID verification is optional.`
        : 'Your email and phone are verified. Opening your workspace…';
      if (!missing.length) await loadInstallerWorkspace(installer);
      return;
    }
    const response = await fetch('/api/admin/kyc', requestOptions);
    if (!response.ok) throw new Error('Could not read identity status.');
    const result = await response.json();
    if (!button.isConnected) return;
    if (reviewer) {
      const count = result.submissions.filter(submission => submission.status === 'Pending verification').length;
      status.textContent = count
        ? (count === 1 ? '1 identity request is in your review queue.' : count + ' identity requests are in your review queue.')
        : 'Your review queue has no pending identity requests.';
      return;
    }
    showInstallerIdentityStatus(status, result);
  } catch {
    if (button.isConnected) status.textContent = 'Could not check verification status. Try again.';
  } finally {
    finish();
    button.disabled = false;
  }
}
function showInstallerIdentityStatus(status, result) {
  const reviewStatus = result.kyc?.status;
  if (reviewStatus === 'Pending verification') {
    status.textContent = 'Your identity review is still pending.';
    if (result.mode === 'in-person' && result.contactEmail) {
      const appointment = document.createElement('a');
      appointment.href = 'mailto:' + encodeURIComponent(result.contactEmail).replace(/%40/g, '@');
      appointment.textContent = 'Email VOAL to arrange your ID check';
      status.append(' ', appointment, ' and bring your original government ID.');
    }
  } else if (reviewStatus === 'Needs changes') {
    status.textContent = 'Your identity check needs changes. Open Account settings for the next step.';
  } else if (result.intakePaused) {
    status.textContent = 'Identity checks are paused. Check Account settings for updates.';
  } else if (result.mode === 'in-person' && result.submissionEnabled) {
    status.textContent = 'Open Account settings and choose Request in-person ID check.';
  } else if (result.mode === 'in-person') {
    status.textContent = 'Verify your email and business phone and complete your profile in Account settings to request a check.';
  } else {
    status.textContent = 'Open Account settings to see what is needed for your identity check.';
  }
}
document.addEventListener('click', event => {
  const button = event.target.closest('[data-action="check-identity-status"]');
  if (button) refreshIdentityStatus(button);
});
async function checkWorkspaceIdentityBlock(response, installer) {
  if (response.status !== 403 || (await response.json().catch(() => ({}))).code !== 'workspace_identity_required') return false;
  showWorkspaceIdentityGate(installer);
  return true;
}
async function loadInstallerWorkspace(installer){if(installer.workspaceAccessRequired){showWorkspaceIdentityGate(installer);return}const result=await fetch('/api/workspace',{credentials:'same-origin'});if(await checkWorkspaceIdentityBlock(result,installer))return;if(!result.ok)throw new Error('Could not load your workspace.');const data=await result.json();activeInstaller={...installer,plan:data.plan||'free',billing:data.billing||{},projectQuota:data.projectQuota||null};apiVersion=data.version;db=normalizeWorkspaceState(data.workspace);clearServerWorkspaceCaches();apiMode=true;document.body.classList.remove('auth-pending');document.querySelector('#auth-root').innerHTML='';const displayName=typeof installer.name==='string'&&installer.name.trim()?installer.name:'Installer',initials=displayName.split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase();document.querySelector('.profile-copy strong').textContent=displayName;document.querySelector('.top-avatar').textContent=initials||'IS';document.querySelector('.avatar').textContent=initials||'IS';document.querySelector('.account-settings-button').hidden=false;const metricsLink=document.querySelector('.platform-metrics-link');if(metricsLink)metricsLink.hidden=installer.platformMetricsAdmin!==true;document.querySelector('.account-password-button').hidden=false;setWorkspaceSyncStatus('Synced to this workspace','success');render();window.dispatchEvent(new Event('sunwise:workspace-ready'));}
document.addEventListener('click', event => {
  const button = event.target.closest('#auth-form [data-action="toggle-auth-password"]');
  if (!button) return;
  const password = button.form.elements.password;
  const reveal = password.type === 'password';
  password.type = reveal ? 'text' : 'password';
  button.textContent = reveal ? 'Hide' : 'Show';
  button.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
});
async function submitAuth(form){const data=new FormData(form),mode=authView==='register'?'register':'login';window.authReferralCodeDraft=String(data.get('referralCode')||'');const button=form.querySelector('button[type=submit]');button.disabled=true;const finish=SunwiseFeedback.beginButton(button,'Connecting…');try{const response=await fetch(`/api/${mode}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:data.get('name'),email:data.get('email'),password:data.get('password'),referralCode:data.get('referralCode')||''})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not sign in.');await loadInstallerWorkspace(result.installer);window.authReferralCodeDraft='';toast(mode==='register'?'Installer account created.':'Signed in successfully.')}catch(error){showAuth(error instanceof TypeError&&error.message==='Failed to fetch'?'Cannot reach Sunwise. Check your connection and try again.':error.message)}finally{finish();const buttonNow=document.querySelector('#auth-form button[type=submit]');if(buttonNow)buttonNow.disabled=false}}
function useLocalWorkspace(){apiMode=false;activeInstaller=null;db=loadState();document.querySelector('.profile-copy strong').textContent='This device';document.querySelector('.profile-copy small').textContent='Device-only workspace';document.querySelector('.avatar').textContent='DV';document.querySelector('.top-avatar').textContent='DV';document.querySelector('.account-settings-button').hidden=true;document.querySelector('.account-password-button').hidden=true;document.body.classList.remove('auth-pending');document.querySelector('#auth-root').innerHTML='';render();setWorkspaceSyncStatus('Saved on this device','success');toast('Local workspace opened. Data stays in this browser.')}
document.addEventListener('submit',e=>{if(e.target.id==='auth-form'){e.preventDefault();submitAuth(e.target)}});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='auth-mode'){authView=b.dataset.mode;showAuth()}if(b.dataset.action==='logout'){(async()=>{await syncQueue;if(syncFailed&&!window.confirm('Some changes have not reached the server. Sign out and discard them?'))return;try{const response=await fetch('/api/logout',{method:'POST',credentials:'same-origin'});if(!response.ok)throw new Error('Sign-out request failed.');clearServerWorkspaceCaches();apiMode=false;activeInstaller=null;syncFailed=false;authView='login';showAuth();toast('Signed out. Account data remains on the server.')}catch{toast('Could not sign out securely. Check your connection and try again.',true)}})()}});
if('serviceWorker' in navigator && /^https?:$/.test(location.protocol))window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(()=>{}));

function newProjectModalBase(){showModal('Start a new project','Add the site and loads, then review the quote.',`<form id="new-project-form" data-survey-step="site"><ol class="survey-steps" aria-label="Survey progress"><li data-survey-indicator="site" aria-current="step">Site</li><li data-survey-indicator="loads">Loads</li><li data-survey-indicator="review">Review</li></ol><section data-survey-panel="site"><h3 tabindex="-1">Customer and site</h3><div class="form-grid"><div class="form-field"><label>Customer name</label><input name="customer" autocomplete="name" required placeholder="e.g. Amina Yusuf" /></div><div class="form-field"><label>Phone number</label><input name="phone" type="tel" autocomplete="tel" required placeholder="080 1234 5678" /></div><div class="form-field full"><label>Project name</label><input name="name" required placeholder="e.g. Yusuf family home" /></div><div class="form-field full"><label>Installation address</label><input name="address" autocomplete="street-address" required placeholder="Street address, area" /></div><div class="form-field"><label>City</label><input name="city" required placeholder="Lagos" /></div><div class="form-field"><label>State</label><select name="state" required><option value="">Select state</option>${['Abia','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno','Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','FCT','Gombe','Imo','Jigawa','Kaduna','Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun','Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara'].map(s=>`<option>${s}</option>`).join('')}</select></div><div class="form-field"><label>Project type</label><select name="type"><option>Residential</option><option>Commercial</option></select></div></div></section><section data-survey-panel="loads" hidden><h3 tabindex="-1">What needs power?</h3><p class="survey-hint">Daily use estimates energy consumption. Standby hours set how long that appliance should run during an outage.</p>${aggregateSurveyControls()}<div id="appliances-host">${appliancesHtml([{name:"",qty:1,watts:"",hours:"",backupHours:0}])}</div></section><section data-survey-panel="review" hidden><h3 tabindex="-1">Review the estimate</h3><div id="sizing-preview"></div><details class="survey-review-options"><summary>Solar resource and quote validity</summary><div class="form-grid"><div class="form-field"><label>Peak sun hours (estimate)</label><input name="psh" id="peak-sun" type="number" step="any" min="1" max="8" value="4.5" /></div><div class="form-field"><label>Quote validity</label><select name="validity"><option>7 days</option><option selected>14 days</option><option>30 days</option></select></div></div></details><div data-survey-installation></div><div class="notice">Battery estimate is based on the total appliance-by-appliance standby energy and an 80% usable battery assumption. Confirm starting surge, wiring, location assumptions, and component compatibility before issuing a final design.</div></section></form>`,`<button class="button-quiet" data-action="close-modal">Cancel</button><button type="button" class="button-quiet" id="survey-back-step" data-survey-back hidden>Back</button><button type="button" class="button-primary" id="survey-next-step" data-survey-next>Continue to loads</button><button type="submit" form="new-project-form" class="button-primary" hidden>Review quote</button>`,true);showSurveyStep(document.getElementById('new-project-form'),'site',false);updateSizing()}
function updateSizingBase(){const form=document.querySelector('#new-project-form');if(!form)return;const appliances=readAppliances();const design=calculateDesignForCurrentForm(appliances,+form.elements.psh.value||4.5);const warnings=equipmentWarnings(design);document.querySelector('#sizing-preview').innerHTML=sizingMarkup(design)+(warnings.length?`<div class="notice">${warnings.map(esc).join('<br>')} Review the suggested inventory against the site design before issuing the quote.</div>`:'')}
function createProjectBase(form){const fd=new FormData(form),apps=readAppliances();if(!apps.length){toast('Add at least one appliance to size this system.',true);return}if(apps.some(a=>a.backupHours<0||a.backupHours>24)){toast('Standby hours must be between 0 and 24 for each appliance.',true);return}const d=calculateDesignForCurrentForm(apps,+fd.get('psh')||4.5);const items=quoteItems(d);const p={id:'prj-'+Date.now(),customer:fd.get('customer').trim(),phone:fd.get('phone').trim(),email:'',name:fd.get('name').trim(),address:fd.get('address').trim(),city:fd.get('city').trim(),state:fd.get('state'),type:fd.get('type'),status:'Quote ready',updated:'Today',psh:+fd.get('psh')||4.5,validity:fd.get('validity'),appliances:apps,design:d,items,created:new Date().toISOString().slice(0,10)};db.projects.unshift(p);saveState('Project and quotation created using each appliance’s standby hours.');closeModal();setView('projects')}

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab==='survey'){const table=document.querySelector('.modal .detail-lines');if(table)table.innerHTML=`<tr><td><strong>Appliance</strong></td><td>Qty · W · use h/day</td><td>Standby hours</td></tr>${p.appliances.map(a=>`<tr><td>${esc(a.name)}</td><td>${a.qty} · ${a.watts} W · ${a.hours} h</td><td>${a.backupHours??'Not set'}</td></tr>`).join('')}`;}if(detailTab==='overview'){const projectInvoices=activeInvoices().filter(i=>i.projectId===p.id),invoice=projectInvoices[0],projectPaid=projectInvoices.reduce((sum,item)=>sum+Number(item.paid||0),0),projectBilled=projectInvoices.reduce((sum,item)=>sum+Number(item.amount||0),0),projectBalance=Math.max(0,projectTotal(p)-projectPaid),unbilledBalance=Math.max(0,projectTotal(p)-projectBilled);if(invoice)document.querySelector('.modal-body')?.insertAdjacentHTML('beforeend',`<div class="issued-invoice-card"><div><small>Current invoice · ${esc(invoice.id)}</small><strong>${money(invoice.amount)} · ${esc(invoice.status)}</strong><span>Project balance due ${money(projectBalance)}</span>${unbilledBalance>0?`<span>Remaining to invoice ${money(unbilledBalance)}</span>`:''}</div><div class="inline-actions"><button class="button-secondary" data-action="revise-invoice" data-id="${invoice.id}">Revise invoice</button>${unbilledBalance>0?'<button class="button-primary" data-action="stage-balance-invoice" data-id="'+p.id+'">Invoice remaining balance</button>':''}</div></div>`);}});

function activeInvoices(){return db.invoices.filter(i=>!i.replacedBy&&i.status!=='Revised')}

function showInvoiceReceipts(id) {
  const invoice = activeInvoices().find(item => item.id === id);
  if (!invoice?.payments?.length) return;
  const entries = invoice.payments.map((payment, index) =>
    `<li><button type="button" class="button-secondary" data-action="open-payment-receipt" data-id="${esc(id)}" data-payment-index="${index}">View receipt</button><span>${money(payment.amount)} · ${esc(payment.date || '')} · ${esc(payment.reference || '')}</span></li>`);
  showModal('Payment receipts', invoice.id, `<ul class="payment-receipts">${entries.join('')}</ul>`,
    '<button type="button" class="button-quiet" data-action="close-modal">Close</button>');
}

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action="invoice-receipts"], [data-action="open-payment-receipt"]');
  if (!button) return;
  if (button.dataset.action === 'invoice-receipts') showInvoiceReceipts(button.dataset.id);
  else printReceipt(button.dataset.id, Number(button.dataset.paymentIndex));
});
function workspacePlanCard(){
  const plan=activeInstaller?.plan||'free',quota=activeInstaller?.projectQuota||{},billing=activeInstaller?.billing||{};
  const planLabel=plan==='founding'?'Founding':plan==='pro'?'Pro':'Free';
  const active=Number.isFinite(Number(quota.active))?Number(quota.active):0;
  const limit=quota.limit!==null&&quota.limit!==undefined&&Number.isFinite(Number(quota.limit))?Number(quota.limit):null;
  const quotaText=limit===null?`${active} project slots in use · no plan cap`:`${active} of ${limit} project slots used`;
  const monthly=Number(billing.monthlyPriceKobo)>0?`${money(Number(billing.monthlyPriceKobo)/100)} per month`:'No subscription charge';
  const paidThrough=plan!=='free'&&billing.paidThrough?`Paid through ${esc(billing.paidThrough)}.`:'';
  const digits=String(billing.supportWhatsAppE164||'').replace(/\D/g,'');
  const message=`Hello Sunwise, please send the current Pro plan payment instructions. My current plan is ${planLabel}.`;
  const supportLink=/^[1-9]\d{7,14}$/.test(digits)?`https://wa.me/${digits}?text=${encodeURIComponent(message)}`:'';
  const email=String(billing.supportEmail||'');
  const supportEmail=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Sunwise Pro plan payment instructions')}&body=${encodeURIComponent(message)}`:'';
  const action=supportLink?`<a class="button-secondary" href="${supportLink}" target="_blank" rel="noopener noreferrer">Request Pro payment instructions on WhatsApp</a>`
    :supportEmail?`<a class="button-secondary" href="${supportEmail}">Email Sunwise for Pro plan payment instructions</a>`
      :`<p class="workspace-plan-unavailable" role="status">Plan payments are handled manually and are not available in this app yet. No payment has been taken.</p>`;
  return `<section class="panel workspace-plan-card" aria-labelledby="workspace-plan-heading"><div class="workspace-plan-copy"><div class="eyebrow">SUNWISE PLAN</div><h2 id="workspace-plan-heading">${esc(planLabel)} plan</h2><p>${esc(quotaText)} · ${esc(monthly)}</p>${paidThrough?`<small>${paidThrough}</small>`:''}</div><div class="workspace-plan-action">${action}<small>Requesting instructions does not charge your account or change your plan. Sunwise support must confirm any plan update.</small></div></section>`
}
function billingViewBase() {
  const invoices = activeInvoices();
  const outstanding = invoices.reduce((sum, invoice) => sum + Math.max(Number(invoice.amount) - Number(invoice.paid || 0), 0), 0);
  const paid = invoices.reduce((sum, invoice) => sum + Number(invoice.paid || 0), 0);
  const open = invoices.filter(invoice => Number(invoice.paid || 0) < Number(invoice.amount)).length;
  const displayedInvoices = invoices.filter(invoice => {
    const paid = Number(invoice.paid || 0);
    if (invoiceFilter === 'open') return paid < Number(invoice.amount);
    if (invoiceFilter === 'paid') return paid > 0;
    return true;
  });
  const emptyMessage = { open: 'No open invoices.', paid: 'No payments recorded yet.' }[invoiceFilter]
    || 'Invoices appear here after the installer issues one for an accepted quote.';
  const rows = displayedInvoices.map(invoice => {
    const id = esc(invoice.id);
    const balance = Math.max(0, Number(invoice.amount) - Number(invoice.paid || 0));
    return `<tr><td class="table-strong">${id}${invoice.revision ? `<div class="project-meta">Revision ${esc(invoice.revision)}</div>` : ''}</td>
      <td><strong>${esc(invoice.customer)}</strong><div class="project-meta">${esc(invoice.project)}${invoice.stage ? ` · ${esc(invoice.stage)}` : ''}</div></td>
      <td data-label="Due date">${esc(invoice.due)}</td><td class="money-strong" data-label="Stage amount">${money(invoice.amount)}<div class="project-meta">Quote total: ${invoiceQuotationTotal(invoice,findProject(invoice.projectId))>0?money(invoiceQuotationTotal(invoice,findProject(invoice.projectId))):'Not available'}</div></td>
      <td class="money-strong" data-label="Balance">${money(balance)}</td><td data-label="Status">${pill(invoice.status)}</td>
      <td><div class="invoice-row-actions">
        ${balance > 0 ? `<button type="button" class="small-action dark" data-action="record-payment" data-id="${id}">Record payment</button>` : ''}
        <button type="button" class="small-action" data-action="print-invoice" data-id="${id}">View invoice</button>
        ${invoice.payments?.length ? `<button type="button" class="small-action" data-action="invoice-receipts" data-id="${id}">Receipts</button>` : ''}
        <button type="button" class="small-action" data-action="revise-invoice" data-id="${id}">Revise</button>
      </div></td></tr>`;
  }).join('');
  return `${pageHead('', 'Invoices & payments', 'See balances and confirm bank transfers.')}
    <div class="invoice-summary">
      <div class="panel invoice-stat"><div class="stat-top">Outstanding</div><div class="stat-value">${money(outstanding)}</div></div>
      <div class="panel invoice-stat"><div class="stat-top">Collected</div><div class="stat-value">${money(paid)}</div></div>
      <div class="panel invoice-stat"><div class="stat-top">Open invoices</div><div class="stat-value">${open}</div></div>
    </div>
    <div class="section-toolbar">
      <select id="invoice-filter" class="filter-select" aria-label="Filter invoices">
        <option value="">All invoices</option>
        <option value="open"${invoiceFilter === 'open' ? ' selected' : ''}>Open invoices</option>
        <option value="paid"${invoiceFilter === 'paid' ? ' selected' : ''}>With payments</option>
      </select>
    </div>
    <section class="panel table-panel"><div class="table-scroll"><table class="data-table invoice-table">
      <thead><tr><th>Invoice</th><th>Customer / project</th><th>Due date</th><th>Amount</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7" class="empty-state">${emptyMessage}</td></tr>`}</tbody>
    </table></div></section>${workspacePlanCard()}`;
}
function updateInvoiceRevisionTotal(){const lines=[...document.querySelectorAll('.invoice-edit-line')];const total=lines.reduce((s,row)=>s+(+row.querySelector('[name=line-qty]').value||0)*(+row.querySelector('[name=line-price]').value||0),0);const out=document.querySelector('#invoice-revision-total');if(out)out.textContent=money(total)}
function stagedInvoiceModalBase(projectId='',invoiceRemaining=false){const eligible=db.projects.filter(p=>{const status=String(p.status||'').trim().toLowerCase(),hasInvoice=activeInvoices().some(i=>i.projectId===p.id),stage=String(p.installationProgress?.stage||'').trim().toLowerCase();return ['customer accepted','in progress','completed'].includes(status)||hasInvoice||['in progress','completed'].includes(stage)});if(!eligible.length){toast('Accept a quotation before creating a staged invoice.',true);return}const options=eligible.map(p=>({p,remaining:Math.max(0,projectTotal(p)-activeInvoices().filter(i=>i.projectId===p.id).reduce((s,i)=>s+i.amount,0))})).filter(x=>x.remaining>0);if(!options.length){toast('All accepted project value has already been invoiced.',true);return}const chosen=options.find(x=>x.p.id===projectId)||options[0];showModal('Create a staged invoice','Bill a deposit or milestone from an accepted quotation.',`<form id="staged-invoice-form"><div class="form-grid"><div class="form-field full"><label>Project</label><select name="projectId" required>${options.map(x=>`<option value="${x.p.id}" ${x.p.id===chosen.p.id?'selected':''}>${esc(x.p.name)} · ${esc(x.p.customer)} · Remaining ${money(x.remaining)}</option>`).join('')}</select></div><div class="form-field"><label>Stage / invoice label</label><input name="stage" required value="${invoiceRemaining?'Final balance':'Deposit — 40%'}" /></div><div class="form-field"><label>Invoice amount (₦)</label><input name="amount" type="number" min="1" max="${chosen.remaining}" value="${invoiceRemaining?chosen.remaining:Math.ceil(chosen.remaining*.4)}" required /></div><div class="form-field"><label>Due date</label><input name="due" type="date" value="${new Date(Date.now()+7*86400000).toISOString().slice(0,10)}" required /></div></div><div class="notice">You can invoice up to ${money(chosen.remaining)} more for this project. Total active invoices cannot exceed the accepted quotation.</div></form>`,`<button class="button-quiet" data-action="close-modal">Cancel</button><button type="submit" form="staged-invoice-form" class="button-primary">Create staged invoice</button>`)}
document.addEventListener('change',e=>{if(e.target.id==='capacity-unit'){const custom=document.querySelector('#capacity-unit-custom');if(custom){custom.hidden=e.target.value!=='Other';custom.required=e.target.value==='Other';if(e.target.value==='Other')custom.focus()}}if(e.target.id==='equipment-category'){const unit=document.querySelector('#capacity-unit');const defaults={Inverter:'kVA',Battery:'kWh','Solar panel':'W',Other:'Other'};if(unit)unit.value=defaults[e.target.value];unit?.dispatchEvent(new Event('change',{bubbles:true}))}});
document.addEventListener('input',e=>{if(e.target.closest('#invoice-revision-form'))updateInvoiceRevisionTotal()});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='revise-invoice')reviseInvoiceModal(b.dataset.id);if(b.dataset.action==='add-invoice-line'){document.querySelector('.invoice-edit-lines')?.insertAdjacentHTML('beforeend',invoiceEditRow());updateInvoiceRevisionTotal()}if(b.dataset.action==='remove-invoice-line'){b.closest('.invoice-edit-line')?.remove();updateInvoiceRevisionTotal()}});
document.addEventListener('submit',e=>{if(e.target.id==='invoice-revision-form'){e.preventDefault();saveInvoiceRevision(e.target)}});

function projectRow(p){return `<div class="project-row clickable-project-row" data-action="open-project" data-id="${p.id}" data-project-id="${p.id}" tabindex="0" aria-label="Open project ${esc(p.name)}"><div><div class="project-name">${esc(p.name)}</div><div class="project-meta">${esc([p.city,p.state].filter(value => String(value || '').trim()).join(', ') || 'Location pending')} · Updated ${esc(p.updated||'Today')}</div>${offlineSyncStatus(p)}</div><div class="customer-cell">${esc(p.customer)}</div><div>${pill(p.status)}${offlineSyncStatus(p)}</div><div class="money-cell">${money(projectTotal(p))}</div><button class="arrow-button" data-action="open-project" data-id="${p.id}" aria-label="Open project">›</button></div>`}
function projectsView() {
  const statuses = [...new Set(db.projects.map(project => project.status).filter(Boolean))].sort();
  if (projectStatus && !statuses.includes(projectStatus)) statuses.push(projectStatus);
  const options = statuses.map(status => `<option${status === projectStatus ? ' selected' : ''}>${esc(status)}</option>`).join('');
  const rows = db.projects.map(project => {
    const search = [project.name, project.customer, project.city, project.state].filter(Boolean).join(' ').toLowerCase();
    return `<tr class="clickable-project-row" data-action="open-project" data-id="${esc(project.id)}" data-project-id="${esc(project.id)}" data-project-search="${esc(search)}" data-project-status="${esc(project.status || '')}" tabindex="0" aria-label="Open project ${esc(project.name)}">
      <td class="table-strong" data-label="Project">${esc(project.name)}${offlineSyncStatus(project)}</td>
      <td data-label="Customer">${esc(project.customer)}</td>
      <td data-label="Location">${esc([project.city, project.state].filter(value => String(value || '').trim()).join(', ') || 'Location pending')}</td>
      <td data-label="System size">${project.design?.inverter || '—'} kVA · ${project.design?.battery || '—'} kWh</td>
      <td data-label="Status">${pill(project.status)}</td>
      <td class="money-strong" data-label="Quote value">${money(projectTotal(project))}</td>
      <td data-label="Open project"><button class="arrow-button" data-action="open-project" data-id="${esc(project.id)}" aria-label="Open ${esc(project.name)}">›</button></td>
    </tr>`;
  }).join('');
  return `${pageHead('', 'Projects', 'Open a survey, quote or installation.', '<button class="button-primary" data-action="new-project">＋ New project</button>')}
    <div class="section-toolbar">
      <label class="search-box">⌕ <input id="project-search" aria-label="Search projects" placeholder="Search projects, customers or locations" value="${esc(projectQuery)}"></label>
      <select class="filter-select" id="project-filter" aria-label="Filter by project status"><option value="">All statuses</option>${options}</select>
      <span class="spacer"></span><span class="muted" id="project-result-count" aria-live="polite"></span>
    </div>
    <section class="panel table-panel"><div class="table-scroll"><table class="data-table projects-table">
      <thead><tr><th>Project</th><th>Customer</th><th>Location</th><th>System size</th><th>Status</th><th>Quote value</th><th></th></tr></thead>
      <tbody id="project-results">${rows}<tr id="project-no-results" hidden><td colspan="7" class="empty-state">${rows ? 'No projects match your search and status.' : 'Start with a new site survey.'}</td></tr></tbody>
    </table></div></section>`;
}
function linkedCatalogItem(item){return db.catalog.find(e=>e.id===item.catalogId)||db.catalog.find(e=>e.supplierImportOnly!==true&&(`${e.brand} ${e.name}`===item.label||item.label.startsWith(`${e.brand} ${e.name}`)))}
function updateQuoteEditor(){const rows=[...document.querySelectorAll('.quote-edit-row')];let total=0;for(const row of rows){const qty=+row.querySelector('[name=quote-qty]').value||0,price=+row.querySelector('[name=quote-price]').value||0;total+=qty*price;const id=row.querySelector('[name=quote-product]').value,product=db.catalog.find(x=>x.id===id),p=findProject(document.querySelector('[name=projectId]')?.value);let warning='';if(product&&p){if(product.category==='Inverter'&&product.capacity<p.design.inverter)warning=`Below ${p.design.inverter} kVA design recommendation`;if(product.category==='Battery'&&product.capacity*qty<p.design.battery)warning=`Increase quantity to cover ${p.design.battery} kWh`;if(product.category==='Solar panel'&&product.capacity*qty<p.design.pv*1000)warning=`Increase quantity to cover ${p.design.pv} kW`}const slot=row.querySelector('.quote-row-warning');if(slot)slot.textContent=warning}const out=document.querySelector('#quote-edit-total');if(out)out.textContent=money(total)}

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab==='overview'&&!activeInvoices().some(i=>i.projectId===p.id)){document.querySelector('.modal .detail-lines')?.insertAdjacentHTML('beforebegin',`<div class="quote-edit-toolbar"><span>Edit components, quantities, and pricing</span><button class="button-secondary" data-action="edit-quote" data-id="${p.id}">Edit quotation</button></div>`);}});
document.addEventListener('click',e=>{const row=e.target.closest('.clickable-project-row');if(row&&!e.target.closest('button,a,input,select,[data-action]'))openProject(row.dataset.projectId);const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='edit-quote')editQuoteModal(b.dataset.id);if(b.dataset.action==='add-quote-line'){document.querySelector('.quote-edit-lines')?.insertAdjacentHTML('beforeend',quoteEditRow());updateQuoteEditor()}if(b.dataset.action==='remove-quote-line'){b.closest('.quote-edit-row')?.remove();updateQuoteEditor()}if(b.dataset.action==='add-quote-line'||b.dataset.action==='remove-quote-line')updateQuoteEditor()});

document.addEventListener('input',e=>{if(e.target.closest('#quote-edit-form'))updateQuoteEditor()});
document.addEventListener('submit',e=>{if(e.target.id==='quote-edit-form'){e.preventDefault();saveEditedQuote(e.target)}});
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('.clickable-project-row')){e.preventDefault();openProject(e.target.dataset.projectId)}});

document.addEventListener('change',e=>{if(e.target.name==='line-product')handleInvoiceProductChange(e.target)});
function budgetOfferManager(id){const p=findProject(id);if(!p)return;p.budgetOffers=p.budgetOffers||[];const offers=p.budgetOffers.map(o=>`<div class="budget-offer-row"><div><strong>${esc(o.title)}</strong><small>${money(o.amount)} · ${esc(o.description||'')}</small></div><button type="button" class="button-danger" data-action="remove-budget-offer" data-id="${esc(id)}" data-offer-id="${esc(o.id)}">Remove</button></div>`).join('')||'<p class="muted">No customer options yet. Add an option if you want customers to be able to select one.</p>';showModal('Customer budget options','Create the options customers may choose from. A customer can also submit a budget without selecting an option.',`<div class="budget-offers-list">${offers}</div><form id="budget-offer-form"><input type="hidden" name="projectId" value="${esc(id)}"><div class="form-grid"><div class="form-field"><label>Option name</label><input name="title" required placeholder="e.g. Essential backup package"></div><div class="form-field"><label>Indicative price (₦)</label><input name="amount" type="number" min="1" step="1" required></div><div class="form-field full"><label>What is included</label><textarea name="description" required placeholder="Describe the inventory item or service in this option"></textarea></div></div></form>`,`<button class="button-quiet" data-action="close-modal">Close</button><button class="button-primary" type="submit" form="budget-offer-form">Publish option</button>`)}
function saveBudgetOffer(form){const fd=new FormData(form),p=findProject(fd.get('projectId'));if(!p)return;const title=String(fd.get('title')||'').trim(),description=String(fd.get('description')||'').trim(),amount=Number(fd.get('amount'));if(!title||!description||!Number.isFinite(amount)||amount<=0){toast('Enter an option name, description, and valid price.',true);return}p.budgetOffers=p.budgetOffers||[];p.budgetOffers.push({id:`offer-${Date.now()}`,title,description,amount});saveState('Budget option published to the customer preview and portal.');budgetOfferManager(p.id)}
function removeBudgetOffer(id,offerId){const p=findProject(id);if(!p)return;p.budgetOffers=(p.budgetOffers||[]).filter(o=>o.id!==offerId);saveState();budgetOfferManager(id)}

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(!portalMode&&detailTab==='overview'&&!activeInvoices().some(i=>i.projectId===p.id)){document.querySelector('.quote-edit-toolbar')?.insertAdjacentHTML('beforeend',`<button class="button-quiet" data-action="manage-budget-offers" data-id="${esc(p.id)}">Budget options (${(p.budgetOffers||[]).length})</button>`)}if(!portalMode&&p.customerRequest?.status==='Pending review'){const card=document.querySelector('.request-card');if(card){const para=card.querySelector('p'),small=card.querySelector('small'),prepare=card.querySelector('[data-action="approve-change"]');if(para)para.textContent=p.customerRequest.message||'The customer shared a budget for the installer to review.';if(small)small.textContent=`Budget: ${p.customerRequest.budget?money(p.customerRequest.budget):'Not specified'}${p.customerRequest.selectedOfferTitle?` · Interested in: ${esc(p.customerRequest.selectedOfferTitle)} (${money(p.customerRequest.selectedOfferAmount)})`:''}`;if(prepare){prepare.dataset.action='prepare-budget-response';prepare.textContent='Prepare revised quotation'}}}if(!portalMode&&['Quote ready','Awaiting acceptance'].includes(p.status)){const open=activeInvoices().find(i=>i.projectId===p.id&&!i.closedAt&&i.status!=='Paid');if(open&&!document.querySelector('.modal [data-action="accept-quote"]'))document.querySelector('.modal-foot .inline-actions')?.insertAdjacentHTML('beforeend',`<button class="button-primary" data-action="accept-quote" data-id="${esc(p.id)}">Simulate customer acceptance →</button>`)}if(portalMode&&detailTab==='quote'){budgetOptions=(p.budgetOffers||[]).slice();const title=document.querySelector('.budget-tools>strong');if(title)title.textContent='Share your budget';const hint=document.querySelector('.budget-options');if(hint)hint.innerHTML=budgetOptions.length?budgetOptions.map((o,n)=>`<label class="budget-option"><input type="radio" name="budget-option" value="${n}"><span><strong>${esc(o.title)} · ${money(o.amount)}</strong><small>${esc(o.description)}</small></span><em>Installer-prepared option</em></label>`).join(''):'<div class="muted" style="font-size:10px;padding:8px 0">Enter your budget to let the installer know. If options are listed here, they were prepared by the installer.</div>';const find=document.querySelector('[data-action="explore-budget"]');if(find){find.dataset.action='submit-change';find.textContent='Send budget to installer'}document.querySelector('[data-action="submit-change"]:not(#customer-budget)')?.remove();const button=document.querySelector('.budget-entry [data-action="submit-change"]');if(button)button.textContent=budgetOptions.length?'Send request':'Send budget to installer'}});
const customerPreviewBeforePreparedOptions=customerPreview;
registerAppHandlerExtension("customerPreview", next => function(id){const p=findProject(id);if(!p)return;detailProjectId=id;detailTab='quote';portalMode=true;budgetOptions=(p.budgetOffers||[]).slice();renderProjectModal(p)});
registerAppHandlerExtension("submitCustomerChange", next => function(id){const p=findProject(id);if(!p)return;const selected=document.querySelector('input[name="budget-option"]:checked'),offer=selected?budgetOptions[Number(selected.value)]:null,budget=Number(document.querySelector('#customer-budget')?.value)||0,message=document.querySelector('#customer-request-message')?.value.trim()||'';if(!offer&&!budget&&!message){toast('Enter a budget, choose an installer option, or add a message.',true);return}p.customerRequest={budget,items:p.items.map(i=>({...i})),selectedOfferId:offer?.id||null,selectedOfferTitle:offer?.title||null,selectedOfferAmount:offer?.amount||null,message,status:'Pending review',submitted:new Date().toISOString()};p.status='Awaiting installer review';p.updated='Today';saveState('Budget request sent to the installer. Your quotation has not changed.');portalMode=false;detailTab='overview';renderProjectModal(p)});
document.addEventListener('submit',e=>{if(e.target.id==='budget-offer-form'){e.preventDefault();saveBudgetOffer(e.target)}});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='manage-budget-offers')budgetOfferManager(b.dataset.id);if(b.dataset.action==='remove-budget-offer')removeBudgetOffer(b.dataset.id,b.dataset.offerId);if(b.dataset.action==='prepare-budget-response')editQuoteModal(b.dataset.id)});

registerAppHandlerExtension("saveEditedQuote", next => function(form){const id=new FormData(form).get('projectId'),p=findProject(id),hasPending=p?.customerRequest?.status==='Pending review';next(form);if(hasPending&&p){p.customerRequest.status='Quotation prepared';saveState();renderProjectModal(p)}});

registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){next(data,error);if(error||!data)return;const form=document.querySelector('#customer-request-form');if(!form)return;const offers=data.project.budgetOffers||[];const options=offers.length?`<fieldset class="customer-budget-options"><legend>Optional installer-prepared options</legend>${offers.map(o=>`<label class="budget-option"><input type="radio" name="portal-offer" value="${esc(o.id)}"><span><strong>${esc(o.title)} · ${money(o.amount)}</strong><small>${esc(o.description||'')}</small></span></label>`).join('')}</fieldset>`:'<p class="muted customer-budget-hint">Your budget is shared with the installer. They will respond with suitable options.</p>';form.querySelector('h3')?.insertAdjacentHTML('afterend',options);const budgetLabel=form.querySelector('[name="budget"]')?.closest('.form-field')?.querySelector('span');if(budgetLabel)budgetLabel.textContent='Your maximum budget (optional)';const submit=form.querySelector('[type="submit"]');if(submit)submit.textContent=offers.length?'Send budget or selected option':'Send budget to installer'});
document.addEventListener('submit',e=>{const form=e.target;if(form.id!=='customer-request-form')return;e.preventDefault();e.stopImmediatePropagation();const fd=new FormData(form);customerPortalAction('requests',{budget:fd.get('budget'),message:fd.get('message'),offerId:fd.get('portal-offer')||undefined})},true);

registerAppHandlerExtension("acceptQuote", next => function(id){const p=findProject(id),open=activeInvoices().find(i=>i.projectId===id&&!i.sentAt&&!i.closedAt&&i.status!=='Paid');if(open&&p){p.status='In progress';p.updated='Today';saveState('Customer acceptance simulated. The existing open invoice was kept; no duplicate invoice was created.');portalMode=false;closeModal();render();return}return next(id)});

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(portalMode&&detailTab==='quote'){const entry=document.querySelector('.budget-entry');if(entry&&!entry.querySelector('[data-action="submit-change"]'))entry.insertAdjacentHTML('beforeend',`<button class="button-secondary" data-action="submit-change" data-id="${esc(p.id)}">${(p.budgetOffers||[]).length?'Send request':'Send budget to installer'}</button>`);document.querySelector('.budget-tools>button[data-action="submit-change"]')?.remove()}if(!portalMode&&['Quote ready','Awaiting acceptance'].includes(p.status)){const open=activeInvoices().find(i=>i.projectId===p.id&&!i.closedAt&&!i.sentAt&&i.status!=='Paid');if(open&&!document.querySelector('.modal [data-action="accept-quote"]'))document.querySelector('.modal-foot .inline-actions')?.insertAdjacentHTML('beforeend',`<button class="button-primary" data-action="accept-quote" data-id="${esc(p.id)}">Simulate customer acceptance →</button>`)}});

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(portalMode||!quoteCanBeAccepted(p)||!['Quote ready','Awaiting acceptance'].includes(p.status))return;const invoices=activeInvoices().filter(i=>i.projectId===p.id),closed=invoices.some(i=>i.sentAt||i.closedAt||i.status==='Paid');if(closed){document.querySelectorAll('.modal-foot [data-action="accept-quote"]').forEach(button=>button.remove());return}if(invoices.length&&!document.querySelector('.modal-foot [data-action="accept-quote"]'))document.querySelector('.modal-foot .inline-actions')?.insertAdjacentHTML('beforeend',`<button class="button-primary" data-action="accept-quote" data-id="${esc(p.id)}">Simulate customer acceptance →</button>`)});

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(!portalMode)document.querySelector('.modal-foot')?.insertAdjacentHTML('afterbegin',`<button class="button-danger" data-action="delete-project-request" data-id="${esc(p.id)}">Delete project</button>`)});
function requestProjectDeletion(id){const p=findProject(id);if(!p)return;const invoiceCount=db.invoices.filter(i=>i.projectId===id).length;const detail=`This permanently removes ${esc(p.name)}${invoiceCount?` and ${invoiceCount} linked invoice${invoiceCount===1?'':'s'} with their payment history`:''}. Any customer portal link for this project will stop working.`;showModal('Delete this project?',detail,'<div class="notice">This cannot be undone.</div>','<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-danger" data-action="confirm-project-delete" data-id="'+esc(id)+'">Delete project</button>')}
function deleteProject(id){const p=findProject(id);if(!p)return;db.projects=db.projects.filter(project=>project.id!==id);db.invoices=db.invoices.filter(invoice=>invoice.projectId!==id);if(pendingInvoiceRevision?.sourceId&&db.invoices.every(invoice=>invoice.id!==pendingInvoiceRevision.sourceId))pendingInvoiceRevision=null;if(currentShareProjectId===id){currentShareProjectId='';currentShareUrl=''}detailProjectId='';saveState('Project and linked invoices deleted.');closeModal();render()}
document.addEventListener('click',e=>{const button=e.target.closest('[data-action]');if(!button)return;if(button.dataset.action==='delete-project-request')requestProjectDeletion(button.dataset.id);if(button.dataset.action==='confirm-project-delete')deleteProject(button.dataset.id)});

registerAppHandlerExtension("showInvoiceRevisionPreview", next => function(old,draft){next(old,draft);if(!apiMode)return;const action=document.querySelector('[data-action="invoice-accept-change"]');if(action)action.textContent='Send revised invoice for customer review';document.querySelector('[data-action="invoice-request-change"]')?.remove();const note=document.querySelector('.customer-response-box small');if(note)note.textContent='The customer will receive this revision in their private project portal. The current invoice remains active until they accept.'});

registerAppHandlerExtension("commitInvoiceRevision", next => function(id){if(!apiMode)return next(id);const old=activeInvoices().find(i=>i.id===id),draft=pendingInvoiceRevision;if(!old||!draft||draft.sourceId!==id)return;old.pendingRevision={revision:(old.revision||1)+1,items:draft.items.map(i=>({...i})),amount:draft.amount,due:draft.due,stage:draft.stage,status:'Awaiting customer review',createdAt:new Date().toISOString()};old.customerRevisionRequest=null;pendingInvoiceRevision=null;saveState(`Revised invoice sent to ${old.customer} for review. The current invoice stays active until acceptance.`);closeModal();setView('billing')});

registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){next(data,error);if(error||!data)return;const conversation=document.querySelector('#customer-message-form')?.closest('.customer-card');if(!conversation)return;for(const invoice of data.invoices||[]){const draft=invoice.pendingRevision;if(!draft)continue;const rows=draft.items.map(customerDisplayItem).join('');const isPending=draft.status!=='Changes requested';const markup=`<section class="customer-card customer-proposed-invoice"><div class="customer-section-head"><div><div class="eyebrow">REVISION ${draft.revision} · ${esc(draft.status)}</div><h2>Proposed revised invoice</h2><p>${esc(draft.stage)} · Due ${esc(draft.due)} · Current invoice ${esc(invoice.id)} remains active until acceptance.</p></div><strong class="customer-total">${money(draft.amount)}</strong></div><div class="portal-lines">${rows}<div class="portal-line"><strong>Revised total</strong><strong>${money(draft.amount)}</strong></div><div class="portal-line"><span>Balance after confirmed payments</span><strong>${money(Math.max(0,draft.amount-invoice.paid))}</strong></div></div>${isPending?`<div class="print-payment-note"><strong>Bank transfer</strong>${invoiceBankMarkup(invoice.paymentDetails)}<p>${invoice.paymentDetails ? 'Use ' + esc(invoice.id) + ' as your transfer reference.' : 'Contact your installer for bank details.'}</p></div>${documentSunwiseFooter()}<div class="customer-actions"><a class="button-secondary customer-download-invoice" download href="${esc(customerPdfUrl(invoice.id) + '&revision=' + encodeURIComponent(draft.revision))}">Download revised invoice</a><button class="button-primary" data-customer-action="accept-invoice" data-invoice-id="${esc(invoice.id)}">Accept revised invoice</button></div><form class="customer-response-box customer-invoice-change-form" data-invoice-id="${esc(invoice.id)}"><div class="form-field"><span>Ask for another change</span><textarea name="message" required placeholder="Tell your installer what should be changed"></textarea></div><button class="button-secondary" type="submit">Request change</button></form>`:`<div class="notice">Your change request has been sent. The installer will update the revision and share it here.</div>`}</section>`;conversation.insertAdjacentHTML('beforebegin',markup)}});
document.addEventListener('click',e=>{const b=e.target.closest('[data-customer-action="accept-invoice"]');if(b)customerPortalAction('accept-invoice',{invoiceId:b.dataset.invoiceId})});
document.addEventListener('submit',e=>{const form=e.target.closest('.customer-invoice-change-form');if(!form)return;e.preventDefault();customerPortalAction('request-invoice-change',{invoiceId:form.dataset.invoiceId,message:new FormData(form).get('message')})});

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab!=='overview')return;const pending=db.invoices.find(i=>i.projectId===p.id&&!i.replacedBy&&i.pendingRevision);if(!pending)return;const status=pending.pendingRevision.status||'Awaiting customer review';const request=p.customerMessages?.filter(m=>m.invoiceId===pending.id&&m.from==='Customer').at(-1);document.querySelector('.modal-body')?.insertAdjacentHTML('beforeend',`<section class="installer-thread invoice-review-status"><div class="panel-head"><div><div class="panel-title">Revised invoice ${esc(status.toLowerCase())}</div><div class="panel-subtitle">${esc(pending.id)} · Proposed total ${money(pending.pendingRevision.amount)}</div></div><button class="button-secondary" data-action="revise-invoice" data-id="${esc(pending.id)}">Edit and resend</button></div>${request?`<div class="notice">${esc(request.message)}</div>`:''}</section>`)});
function acceptQuoteBase(id){const p=findProject(id);if(!p)return;if(activeInvoices().some(i=>i.projectId===id)){portalMode=false;detailTab='overview';renderProjectModal(p);toast('This project already has an invoice. Use Revise invoice to make changes.',true);return}p.status='In progress';p.updated='Today';saveState();closeModal();invoiceChoiceModal(p)}

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(activeInvoices().some(i=>i.projectId===p.id))document.querySelectorAll('.modal [data-action="accept-quote"]').forEach(button=>button.remove())});
function editQuoteModal(id, proposedItems=null, expectedRevision=null, agentDraftId=''){const p=findProject(id);if(!p)return;if(activeInvoices().some(i=>i.projectId===id)){toast('This project has an issued invoice. Revise that invoice to change components or prices.',true);return}const items=Array.isArray(proposedItems)?proposedItems:p.items,baseRevision=expectedRevision??(Number(p.quoteRevision)||1),prepared=Array.isArray(proposedItems);showModal('Edit quotation',prepared?'Review Sunwise’s prepared draft. Nothing is saved until you submit this form.':'Choose catalog components, adjust quantities and prices, and enter model-specific warranty terms.',`<form id="quote-edit-form">${quoteInventoryNotice()}<div class="quote-edit-lines">${items.map(quoteEditRow).join('')}</div><div class="quote-add-actions"><button type="button" class="add-appliance" data-action="add-quote-line">＋ Add component or cost line</button><button type="button" class="button-quiet" data-action="add-quote-logistics">＋ Add logistics</button><button type="button" class="button-quiet" data-action="add-quote-workmanship">＋ Add workmanship</button></div><div class="invoice-edit-total">Customer quotation total <strong id="quote-edit-total">${money(items.reduce((sum,item)=>sum+(Number(item.qty)||0)*(Number(item.price)||0),0))}</strong></div>${prepared?'<div class="notice">Prepared draft: verify item choice, quantity, selling price, cost, warranty and system sizing before saving. Saving updates the quote and retains its previous revision.</div>':''}<div class="notice">Enter warranty terms from the exact product documentation. Enter 0 if no warranty is offered. The customer invoice will show each component’s warranty and appliance backup schedule.</div><input type="hidden" name="projectId" value="${esc(p.id)}"><input type="hidden" name="expectedQuoteRevision" value="${baseRevision}">${agentDraftId?`<input type="hidden" name="agentDraftId" value="${esc(agentDraftId)}">`:''}</form>`,`<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="quote-edit-form">Save revised quotation</button>`,true);updateQuoteEditor()}
document.addEventListener("change", event => {
  const control = event.target;
  if (control.name === "quote-product") handleQuoteProductChange(control);
  if (control.name === "quote-filter") filterQuoteProducts(control);
});
function missingSystemWarranties(items){return snapshotComponentItems(items).filter(i=>['Inverter','Battery','Solar panel'].includes(i.category)&&(i.warrantyYears===null||i.warrantyYears===undefined||i.warrantyYears==='')).map(i=>i.label)}
function saveEditedQuoteBase(form){const fd=new FormData(form),p=findProject(fd.get('projectId'));if(!p)return;const expectedRevision=Number(fd.get('expectedQuoteRevision'));if(expectedRevision&&(Number(p.quoteRevision)||1)!==expectedRevision){toast('This quotation changed while you were reviewing it. Reopen the latest version before saving.',true);return}if(activeInvoices().some(i=>i.projectId===p.id)){toast('An invoice was issued while this quote was open. Revise the invoice instead.',true);return}const rows=[...document.querySelectorAll('.quote-edit-row')];if(!rows.length){toast('Add at least one quotation line.',true);return}const items=rows.map(row=>{const warranty=row.querySelector('[name=quote-warranty]').value;return{label:row.querySelector('[name=quote-label]').value.trim(),qty:+row.querySelector('[name=quote-qty]').value,price:+row.querySelector('[name=quote-price]').value,cost:+row.querySelector('[name=quote-cost]').value||0,warrantyYears:warranty===''?null:+warranty,catalogId:row.querySelector('[name=quote-product]').value||undefined,category:row.querySelector('[name=quote-category]').value}});if(items.some(x=>!x.label||!Number.isInteger(x.qty)||x.qty<1||x.price<0||x.cost<0)){toast('Check descriptions, quantities, and prices on every line.',true);return}const underSpec=items.filter(i=>{const e=db.catalog.find(x=>x.id===i.catalogId);return e&&((e.category==='Inverter'&&e.capacity<p.design.inverter)||(e.category==='Battery'&&e.capacity*i.qty<p.design.battery)||(e.category==='Solar panel'&&e.capacity*i.qty<p.design.pv*1000))});if(underSpec.length){toast('One or more selected components do not meet the current design size. Choose a larger model or update the survey first.',true);return}p.revisions=p.revisions||[];p.revisions.push({revision:p.quoteRevision||1,items:p.items.map(i=>{const line={...i};if(db.catalog.some(item=>item.id===line.catalogId&&item.supplierImportOnly===true))delete line.catalogId;return line}),total:projectTotal(p),savedAt:new Date().toISOString(),reason:'Installer edited quotation'});const wasAwaiting=p.status==='Awaiting acceptance'||p.customerRequest?.status==='Approved';p.items=items;p.quoteRevision=(p.quoteRevision||1)+1;p.status=wasAwaiting?'Awaiting acceptance':'Quote ready';p.updated='Today';if(p.customerRequest?.status==='Approved')p.customerRequest.status='Superseded by revised quotation';saveState('Quotation components, prices, and warranty terms updated. The previous revision is retained.');closeModal();detailTab='overview';renderProjectModal(p)}
function issueFullInvoiceBase(id) {
  const project = findProject(id);
  if (!project) return;
  if (activeInvoices().some(invoice => invoice.projectId === id)) {
    toast('An invoice already exists for this project.', true);
    return;
  }
  const items = snapshotComponentItems(project.items);
  if (missingSystemWarranties(items).length) {
    toast('Add warranty years to the core equipment in the quote before issuing an invoice.', true);
    return;
  }
  return saveNewInvoice(project, {
    id: newInvoiceId(), projectId: id, customer: project.customer, project: project.name,
    address: project.address, amount: projectTotal(project), items,
    appliances: (project.appliances || []).map(item => ({ ...item })), design: { ...project.design },
    due: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10), paid: 0,
    payments: [], status: 'Unpaid', updated: 'Today'
  });
}

const issuingInvoiceProjects = new Set();
async function saveNewInvoice(project, invoice) {
  if (issuingInvoiceProjects.has(project.id)) return;
  issuingInvoiceProjects.add(project.id);
  const modal = document.querySelector('#modal-root .modal');
  const button = modal?.querySelector('[data-action="issue-full-invoice"], button[form="staged-invoice-form"]');
  const owner = activeInstaller?.id;
  const finish = SunwiseFeedback.beginButton(button, 'Saving invoice…');
  if (button) button.disabled = true;
  try {
    await syncQueue;
    if (apiMode && (owner !== activeInstaller?.id || syncFailed)) {
      toast('Resolve the workspace sync error before saving an invoice.', true);
      return;
    }
    invoice.quotationTotal = projectTotal(project);
    if (project.surveyMode === 'aggregate') {
      invoice.surveyMode = 'aggregate';
      invoice.aggregateLoad = { ...project.aggregateLoad };
    }
    const priorStatus = project.status;
    project.status = 'In progress';
    db.invoices.unshift(invoice);
    const saved = await saveState('Invoice issued.');
    if (!saved) {
      db.invoices = db.invoices.filter(item => item.id !== invoice.id);
      if (findProject(project.id) === project) project.status = priorStatus;
      return;
    }
    if (modal?.isConnected) closeModal();
    setView('billing');
  } finally {
    issuingInvoiceProjects.delete(project.id);
    finish();
    if (button?.isConnected) button.disabled = false;
  }
}
function invoiceDocumentMarkup(i, p, contact) {
  const items = invoiceDisplayItems(i, p);
  const total = invoiceQuotationTotal(i, p);
  const stage = invoiceStageLabel(i, p);
  const balance = Math.max(Number(i.amount) - Number(i.paid || 0), 0);
  const location = [p?.city, p?.state].filter(Boolean).join(', ');
  const bank = invoiceBankMarkup(contact.paymentDetails);
  const lines = items.map(x => `<tr>
    <td>${esc(window.SunwiseEngineeringUtils.customerItemLabel(x.label))}</td>
    <td>${esc(x.qty)}</td><td>${money(x.price)}</td><td>${money(Number(x.price) * Number(x.qty))}</td>
  </tr>`).join('');
  return `
    <header class="quotation-heading">
      ${documentContactMarkup(contact)}
      <div class="quotation-brand">${sunwiseDocumentLogo()}<span>Sunwise</span></div>
    </header>
    <section class="quotation-summary">
      <div><h1>Invoice</h1><p>${esc(i.id)} · ${esc(i.status || 'Unpaid')}</p></div>
      <dl>
        <div><dt>Invoice to</dt><dd>${esc(i.customer || 'Customer')}</dd></div>
        <div><dt>Due date</dt><dd>${esc(i.due || 'Not specified')}</dd></div>
        ${location ? `<div><dt>Site</dt><dd>${esc(location)}</dd></div>` : ''}
      </dl>
      <p class="quotation-system">${stage ? 'Payment requested' + esc(stage) : 'Invoice payment'} · ${money(i.amount)}</p>
    </section>
    <h2 class="invoice-document-section-title">${stage ? 'Full quotation items' : 'Invoice items'}</h2>
    <table class="quotation-items">
      <thead><tr><th scope="col">Description</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Amount</th></tr></thead>
      <tbody>${lines || '<tr><td colspan="4">No item details available.</td></tr>'}</tbody>
    </table>
    <div class="quotation-closing">
      <dl class="invoice-payment-breakdown">
        ${total > 0 ? `<div><dt>Full quotation total</dt><dd>${money(total)}</dd></div>` : ''}
        <div><dt>Amount for this stage${esc(stage)}</dt><dd>${money(i.amount)}</dd></div>
        <div><dt>Payments confirmed</dt><dd>${money(i.paid || 0)}</dd></div>
      </dl>
      <div class="quotation-total"><span>Balance due on this invoice</span><strong>${money(balance)}</strong></div>
      ${bank ? `<section class="quotation-bank"><h2>Bank details</h2>${bank}<p>Transfer reference: ${esc(i.id)}</p></section>` : ''}
      ${documentSunwiseFooter()}
    </div>`;
}
function printInvoice(id) {
  const i = db.invoices.find(x => x.id === id);
  if (!i) return;
  const body = `<div class="invoice-document">${invoiceDocumentMarkup(i, findProject(i.projectId), installerDocumentContact())}</div>`;
  showModal('Invoice', `${i.id} · ${i.customer}`, body, '<button class="button-quiet" data-action="close-modal">Close</button><button class="button-primary" data-action="print-branded-invoice">Print / Save PDF</button>', true);
}
function printBrandedInvoice() {
  const preview = document.querySelector('.invoice-document');
  if (!preview) return;
  const root = document.createElement('main');
  root.className = 'print-document quote-print-document invoice-document';
  root.innerHTML = preview.innerHTML;
  document.body.append(root);
  document.body.classList.add('printing-quote');
  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    root.remove();
    document.body.classList.remove('printing-quote');
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
  setTimeout(cleanup, 30000);
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-action="print-branded-invoice"]')) printBrandedInvoice();
});

document.addEventListener('click',e=>{const b=e.target.closest('[data-action="edit-equipment"]');if(b)addEquipmentModal(b.dataset.id)});
let pendingInvoiceRevision=null;
function previewInvoiceRevision(form){const fd=new FormData(form),old=activeInvoices().find(i=>i.id===fd.get('id'));if(!old)return;const rows=[...document.querySelectorAll('.invoice-edit-line')];if(!rows.length){toast('An invoice needs at least one line.',true);return}const items=rows.map(row=>{const warranty=row.querySelector('[name=line-warranty]').value;return{label:row.querySelector('[name=line-label]').value.trim(),qty:+row.querySelector('[name=line-qty]').value,price:+row.querySelector('[name=line-price]').value,cost:+row.querySelector('[name=line-cost]').value||0,warrantyYears:warranty===''?null:+warranty,catalogId:row.querySelector('[name=line-product]').value||undefined,billingRatio:+row.querySelector('[name=line-ratio]').value||1}});if(items.some(x=>!x.label||!Number.isInteger(x.qty)||x.qty<1||x.price<0||x.cost<0)){toast('Check each invoice line before previewing.',true);return}const project=findProject(old.projectId);const snapshot=snapshotComponentItems(items);const unsuitable=snapshot.some(i=>{const e=db.catalog.find(x=>x.id===i.catalogId);return e&&project&&((e.category==='Inverter'&&e.capacity<project.design.inverter)||(e.category==='Battery'&&e.capacity*i.qty<project.design.battery)||(e.category==='Solar panel'&&e.capacity*i.qty<project.design.pv*1000))});if(unsuitable){toast('A selected component is below the project sizing recommendation. Review the design before previewing.',true);return}const missing=missingSystemWarranties(snapshot);if(missing.length){toast('Add warranty years for the inverter, battery, and solar panel. Enter 0 if no warranty is offered.',true);return}const amount=snapshot.reduce((s,i)=>s+i.qty*i.price,0);if(amount<=0){toast('Revised invoice total must be greater than zero.',true);return}if(amount<old.paid){toast(`The revised total cannot be below the ${money(old.paid)} already received.`,true);return}pendingInvoiceRevision={sourceId:old.id,items:snapshot,amount,due:fd.get('due'),stage:fd.get('stage').trim()};showInvoiceRevisionPreview(old,pendingInvoiceRevision)}
function showInvoiceRevisionPreviewBase(old,draft){const p=findProject(old.projectId),items=draft.items,amount=draft.amount,appliances=old.appliances||p?.appliances||[],design=old.design||p?.design;const warranties=['Inverter','Battery','Solar panel'].map(category=>{const rows=items.filter(x=>x.category===category);return `<tr><td>${category==='Solar panel'?'Solar panels':category}</td><td>${rows.length?rows.map(x=>`${esc(x.label)} — ${x.warrantyYears} years`).join('<br>'):'Not included'}</td></tr>`}).join('');const body=`<div class="portal-preview"><div class="portal-brand">☼ sunwise.</div><div class="portal-hero"><small>REVISED INVOICE PREVIEW FOR ${esc(old.customer).toUpperCase()}</small><h3>${esc(old.project)}</h3><p>${esc(draft.stage)} · Due ${esc(draft.due)}</p><div class="portal-price">${money(amount)}</div><p>Balance after confirmed payments: ${money(Math.max(0,amount-old.paid))}</p></div><div class="portal-lines">${items.map(x=>`<div class="portal-line"><span>${esc(x.label)} × ${x.qty}</span><strong>${money(x.price*x.qty)}</strong></div>`).join('')}<div class="portal-line"><strong>Invoice total</strong><strong>${money(amount)}</strong></div></div><section class="invoice-spec-section"><h3>Appliances and expected runtime</h3><table class="invoice-spec-table"><thead><tr><th>Appliance</th><th>Qty</th><th>Power</th><th>Daily use</th><th>Expected standby</th></tr></thead><tbody>${appliances.map(a=>`<tr><td>${esc(a.name)}</td><td>${a.qty}</td><td>${a.watts} W</td><td>${a.hours} h/day</td><td>${a.backupHours??'Not specified'}${a.backupHours===undefined?'':' h'}</td></tr>`).join('')||'<tr><td colspan="5">No appliance schedule recorded.</td></tr>'}</tbody></table>${design?`<div class="invoice-design-note">Estimated daily energy ${design.energy} kWh · Battery ${design.battery} kWh · Inverter ${design.inverter} kVA · Solar array ${design.pv} kW</div>`:''}</section><section class="invoice-spec-section"><h3>Component warranties</h3><p>Warranty terms follow the manufacturer or supplier conditions. Warranty period does not guarantee total system lifespan.</p><table class="invoice-spec-table"><tbody>${warranties}</tbody></table></section><div class="customer-response-box"><label class="form-field"><span>Message to installer (optional)</span><textarea id="invoice-customer-note" placeholder="Ask a question or request another adjustment"></textarea></label><small>This preview shows what the customer will see. In this local prototype, the response actions are simulated in the installer workspace.</small></div></div>`;showModal('Customer invoice preview','Review the proposed changes before issuing the revised invoice.',body,`<button class="button-quiet" data-action="invoice-preview-back" data-id="${old.id}">Back to edit</button><div class="inline-actions"><button class="button-secondary" data-action="invoice-request-change" data-id="${old.id}">Request another change</button><button class="button-primary" data-action="invoice-accept-change" data-id="${old.id}">Simulate customer acceptance</button></div>`,true)}
function commitInvoiceRevisionBase(id){const old=activeInvoices().find(i=>i.id===id),draft=pendingInvoiceRevision;if(!old||!draft||draft.sourceId!==id)return;const revision=(old.revision||1)+1,newId=`${old.id}-R${revision}`;old.replacedBy=newId;old.status='Revised';const next={...old,id:newId,revision,replaces:old.id,replacedBy:null,items:draft.items.map(i=>({...i})),amount:draft.amount,due:draft.due,stage:draft.stage,appliances:(old.appliances||findProject(old.projectId)?.appliances||[]).map(a=>({...a})),design:{...(old.design||findProject(old.projectId)?.design||{})},payments:(old.payments||[]).map(p=>({...p})),paid:old.paid,status:old.paid>=draft.amount?'Paid':old.paid?'Part paid':'Unpaid',updated:'Today',customerAcceptedAt:new Date().toISOString(),revisedAt:new Date().toISOString()};db.invoices.push(next);pendingInvoiceRevision=null;saveState(`Customer accepted and invoice ${newId} was issued. The old invoice remains in history.`);closeModal();setView('billing')}
function recordInvoiceChangeRequest(id){const old=activeInvoices().find(i=>i.id===id);if(!old)return;const message=document.querySelector('#invoice-customer-note')?.value.trim();if(!message){toast('Add a message describing the requested change.',true);return}old.customerRevisionRequest={message,createdAt:new Date().toISOString()};const p=findProject(old.projectId);if(p){p.customerMessages=p.customerMessages||[];p.customerMessages.push({message,from:'Customer',createdAt:new Date().toISOString(),invoiceId:id})}pendingInvoiceRevision=null;saveState('Customer change request sent to the installer.');closeModal();detailTab='overview';if(p)openProject(p.id)}
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;const id=b.dataset.id;if(b.dataset.action==='preview-invoice-revision'){const form=document.querySelector('#invoice-revision-form');if(form)previewInvoiceRevision(form)}if(b.dataset.action==='invoice-preview-back')reviseInvoiceModal(id);if(b.dataset.action==='invoice-accept-change')commitInvoiceRevision(id);if(b.dataset.action==='invoice-request-change')recordInvoiceChangeRequest(id)});

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab==='overview'){const invoice=activeInvoices().filter(i=>i.projectId===p.id).at(-1);if(invoice?.customerRevisionRequest?.message)document.querySelector('.modal-body')?.insertAdjacentHTML('beforeend',`<div class="customer-message-card"><strong>Customer request on ${esc(invoice.id)}</strong><p>${esc(invoice.customerRevisionRequest.message)}</p><small>${esc(invoice.customerRevisionRequest.createdAt||'')}</small><button class="button-secondary" data-action="revise-invoice" data-id="${invoice.id}">Prepare another revision</button></div>`)}});
function snapshotComponentItems(items){return items.map(item=>{const product=linkedCatalogItem(item);return{...item,catalogId:item.catalogId||product?.id,category:item.category||product?.category||'Custom',warrantyYears:product?.warrantyYears??item.warrantyYears??null}})}
function quoteEditRowBase(item={label:'',qty:1,price:0,cost:0}){const chosen=linkedCatalogItem(item);const warranty=chosen?.warrantyYears??item.warrantyYears??'';return `<div class="quote-edit-row">
    ${quotePicker(chosen)}
    <label><span>Description</span><input name="quote-label" required placeholder="Line item description" value="${esc(item.label)}"></label>
    <label><span>Quantity</span><input name="quote-qty" type="number" min="1" step="1" required value="${item.qty||1}" aria-label="Quantity"></label>
    <label><span>Selling price / unit (₦)</span><input name="quote-price" type="number" min="0" step="1" required value="${item.price||0}" aria-label="Selling price per unit"></label>
    <label><span>Private cost / unit (₦)</span><input name="quote-cost" type="number" min="0" step="1" required value="${item.cost||0}" aria-label="Private cost per unit"></label>
    <label><span>Warranty (years)</span><input name="quote-warranty" type="number" min="0" step="0.5" value="${warranty}" placeholder="Years" aria-label="Manufacturer warranty years" ${chosen?'readonly':''}></label>
    <input name="quote-category" type="hidden" value="${esc(chosen?.category||item.category||'Custom')}"><div class="quote-row-warning"></div><button type="button" class="delete-row" data-action="remove-quote-line" aria-label="Remove line">×</button></div>`}
const supplierEstimatePrefix = "supplier-estimate:";
function handleQuoteProductChange(select){
  if (select.value.startsWith(supplierEstimatePrefix)) {
    const item = db.catalog.find(entry => entry.supplierImportOnly === true &&
      entry.id === select.value.slice(supplierEstimatePrefix.length));
    const row = select.closest(".quote-edit-row");
    select.value = "";
    if (!row || !item) return;
    select.innerHTML = quoteOptions(row.querySelector("[name=quote-filter]").value, null, "Supplier estimate copied");
    row.querySelector("[name=quote-label]").value = [item.brand,item.name,item.dimension].filter(Boolean).join(" ") + " (confirm model and stock)";
    row.querySelector("[name=quote-price]").value = item.price;
    row.querySelector("[name=quote-cost]").value = item.cost || 0;
    const warranty = row.querySelector("[name=quote-warranty]");
    warranty.value = item.warrantyYears ?? "";
    warranty.readOnly = false;
    row.querySelector("[name=quote-category]").value = "Custom";
    updateQuoteEditor();
    return;
  }const row=select.closest('.quote-edit-row'),product=db.catalog.find(x=>x.id===select.value);if(!row)return;if(product){row.querySelector('[name=quote-label]').value=`${product.brand} ${product.name}${product.dimension?' · '+product.dimension:''}`;row.querySelector('[name=quote-price]').value=product.price;row.querySelector('[name=quote-cost]').value=product.cost;const warranty=row.querySelector('[name=quote-warranty]');warranty.value=product.warrantyYears??'';warranty.readOnly=true;row.querySelector('[name=quote-category]').value=product.category;const p=findProject(document.querySelector('[name=projectId]')?.value);if(p&&product.category==='Battery')row.querySelector('[name=quote-qty]').value=Math.max(1,Math.ceil(p.design.battery/product.capacity));else if(p&&product.category==='Solar panel')row.querySelector('[name=quote-qty]').value=Math.max(1,Math.ceil(p.design.pv*1000/product.capacity));else if(product.category==='Inverter')row.querySelector('[name=quote-qty]').value=1}else{row.querySelector('[name=quote-category]').value='Custom';row.querySelector('[name=quote-warranty]').readOnly=false}updateQuoteEditor()}
let currentShareUrl='',currentShareProjectId='',publicCustomerToken='';

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab==='overview'){const active=p.customerAccess&&!p.customerAccess.revokedAt&&p.customerAccess.expiresAt>Date.now();const linkMarkup=currentShareProjectId===p.id&&currentShareUrl?`<div class="share-link-output"><input id="customer-share-url" readonly value="${esc(currentShareUrl)}"><button class="small-action" data-action="copy-customer-link">Copy link</button></div>`:'';document.querySelector('.modal-body .detail-lines')?.insertAdjacentHTML('beforebegin',`<section class="customer-link-card"><div><strong>Share with customer</strong><small>${active?`Private link active until ${new Date(p.customerAccess.expiresAt).toLocaleDateString()}`:'Send one link to review the quote and follow invoices.'}</small></div><div class="inline-actions">${active?`<button class="button-quiet" data-action="revoke-customer-link" data-id="${p.id}">Revoke</button>`:''}<button class="button-secondary" data-action="create-customer-link" data-id="${p.id}">${active?'Generate new link':'Create customer link'}</button></div>${linkMarkup}</section>`);if(p.customerMessages?.length){document.querySelector('.modal-body')?.insertAdjacentHTML('beforeend',`<section class="installer-thread"><div class="panel-head"><div><div class="panel-title">Customer conversation</div><div class="panel-subtitle">Messages from the project portal</div></div></div><div class="thread-messages">${p.customerMessages.slice(-6).map(m=>`<div class="thread-message ${m.from==='Installer'?'installer':''}"><strong>${esc(m.from||'Customer')}</strong><p>${esc(m.message)}</p><small>${esc(m.createdAt||'')}</small></div>`).join('')}</div><div class="thread-reply"><textarea id="installer-response" placeholder="Reply to the customer"></textarea><button class="button-secondary" data-action="send-installer-message" data-id="${p.id}">Send reply</button></div></section>`);}}});
async function createCustomerLink(id){if(!apiMode){toast('Sign in to create a private customer link.',true);return}const finish=SunwiseFeedback.beginNotice("Creating the customer link…");try{await syncQueue;const response=await fetch(`/api/projects/${encodeURIComponent(id)}/customer-link`,{method:'POST',credentials:'same-origin'}),data=await response.json();if(!response.ok)throw new Error(data.error||'Could not create link.');const p=findProject(id);p.customerAccess=data.access;apiVersion=data.version;currentShareUrl=data.url;currentShareProjectId=id;renderProjectModal(p);toast('Private customer link created. Copy it and send it to your customer.')}catch(error){toast(error.message,true)}finally{finish()}}
async function revokeCustomerLink(id){if(!apiMode){toast('Sign in to manage customer links.',true);return}const finish=SunwiseFeedback.beginNotice("Revoking the customer link…");try{await syncQueue;const response=await fetch(`/api/projects/${encodeURIComponent(id)}/customer-link/revoke`,{method:'POST',credentials:'same-origin'}),data=await response.json();if(!response.ok)throw new Error(data.error||'Could not revoke link.');const p=findProject(id);p.customerAccess=data.access;apiVersion=data.version;currentShareUrl='';renderProjectModal(p);toast('Customer link revoked. The old URL no longer opens the project.')}catch(error){toast(error.message,true)}finally{finish()}}
function sendInstallerMessage(id){const p=findProject(id),input=document.querySelector('#installer-response'),message=input?.value.trim();if(!p||!message){toast('Write a reply before sending.',true);return}p.customerMessages=p.customerMessages||[];p.customerMessages.push({from:'Installer',message,createdAt:new Date().toISOString()});saveState('Reply added to the customer conversation.');renderProjectModal(p)}
function customerDisplayItem(item) {
  const label = window.SunwiseEngineeringUtils.customerItemLabel(item.label);
  return `<div class="portal-line customer-item"><div><span>${esc(label)}</span><small>${esc(item.qty)} × ${item.pricePending ? 'Pending' : money(item.price)}</small></div><strong>${item.pricePending ? 'Pending' : money(item.price * item.qty)}</strong></div>`;
}
function customerPdfUrl(invoiceId) {
  const path = invoiceId == null ? 'quote.pdf' : 'invoice.pdf?id=' + encodeURIComponent(invoiceId);
  return '/api/customer/' + encodeURIComponent(publicCustomerToken) + '/' + path;
}
function customerQuoteButton(provisional) {
  const link = document.createElement('a');
  link.className = 'button-secondary customer-download-quote';
  link.textContent = provisional ? 'Download estimate' : 'Download quote';
  link.href = customerPdfUrl();
  link.download = '';
  return link;
}
function renderCustomerPortalBase(data,error=''){document.body.classList.add('auth-pending');const root=document.querySelector('#auth-root');if(error){root.innerHTML=`<main class="customer-page" data-business-name="${esc(data?.businessName||'Installer')}"><section class="customer-card"><div class="portal-brand">☼ sunwise.</div><h1>Project link unavailable</h1><p>${esc(error)}</p></section></main>`;return}const p=data.project,contact=data.businessContact||{businessName:data.businessName||'Installer'},contactMarkup='<section class=\"quote-installer-contact\"><strong>'+esc(contact.businessName||'Installer')+'</strong>'+[contact.email,contact.phone,contact.address].filter(Boolean).map(value=>'<span>'+esc(value)+'</span>').join('')+(contact.verified?'<small class=\"verified-business\">Verified installer</small>':'')+'</section>';const invoices=data.invoices||[];const projectQuoteTotal=(p.items||[]).reduce((sum,item)=>sum+(Number(item.qty)||0)*(Number(item.price)||0),0);const projectPaidTotal=invoices.reduce((sum,invoice)=>sum+Math.min(Math.max(0,Number(invoice.paid)||0),Math.max(0,Number(invoice.amount)||0)),0);const projectBalanceDue=Math.max(0,projectQuoteTotal-projectPaidTotal);const invoicedBalance=invoices.reduce((sum,invoice)=>sum+Math.max(0,(Number(invoice.amount)||0)-(Number(invoice.paid)||0)),0);const unbilledProjectBalance=Math.max(0,projectBalanceDue-invoicedBalance);const provisional=p.status==='Estimate under review';const quoteOpen=!invoices.length&&(provisional||['Quote ready','Awaiting acceptance'].includes(p.status));const messages=(p.messages||[]).map(m=>`<div class="thread-message ${m.from==='Installer'?'installer':''}"><strong>${esc(m.from)}</strong><p>${esc(m.message)}</p><small>${esc(m.createdAt||'')}</small></div>`).join('');root.innerHTML=`<main class="customer-page" data-business-name="${esc(data?.businessName||'Installer')}"><header class="customer-top"><div class="portal-brand">☼ sunwise.</div><span>Private project portal</span></header><section class="customer-card customer-hero"><div class="eyebrow">YOUR SOLAR PROJECT</div><h1>${esc(p.name)}</h1><p>For ${esc(p.customer)} · ${esc(p.city)}, ${esc(p.state)}</p><span class="status-pill ${statusClass(p.status)}">${esc(p.status)}</span>${p.design?`<div class="customer-system">${p.design.inverter} kVA inverter · ${p.design.battery} kWh battery · ${p.design.pv} kW solar · ${p.design.energy} kWh/day estimated</div>`:''}</section>${invoices.length?`<section class="customer-card project-balance-card"><div class="customer-section-head"><div><h2>Project balance remaining</h2><p>Total quote ${money(projectQuoteTotal)} · Payments confirmed ${money(projectPaidTotal)}</p></div><strong class="customer-total">${money(projectBalanceDue)}</strong></div><p class="project-balance-note">${projectBalanceDue===0?'The project quote has been fully paid.':unbilledProjectBalance>0?`${money(unbilledProjectBalance)} is not invoiced yet. Your installer will send the remaining invoice when it is ready.`:'The remaining balance is shown on your issued invoice(s).'}</p></section>`:''}${quoteOpen?`<section class="customer-card customer-quotation"><div class="customer-section-head"><h2>${provisional ? 'Preliminary estimate' : 'Your quotation'}</h2></div>${provisional ? '<p>Your installer is reviewing equipment compatibility before this estimate can be accepted.</p>' : ''}${contactMarkup}<div class="portal-lines">${p.items.map(customerDisplayItem).join('')}<div class="portal-line"><strong>Total</strong><strong>${money(p.items.reduce((s,i)=>s+i.qty*i.price,0))}</strong></div></div><section class="invoice-spec-section"><h3>Appliances and expected standby</h3><table class="invoice-spec-table"><thead><tr><th>Appliance</th><th>Qty</th><th>Use/day</th><th>Standby</th></tr></thead><tbody>${p.appliances.map(a=>`<tr><td>${esc(a.name)} · ${a.watts} W</td><td>${a.qty}</td><td>${a.hours} h</td><td>${a.backupHours??'Not set'}${a.backupHours===undefined?'':' h'}</td></tr>`).join('')}</tbody></table></section><div class="quote-powered">Powered by Sunwise</div>${provisional ? '' : '<div class="customer-actions"><button class="button-primary" data-customer-action="accept-quote">Accept quotation</button></div>'}<form id="customer-request-form" class="customer-response-box"><h3>Request a change</h3><div class="form-field"><span>Budget (optional)</span><input name="budget" type="number" min="0" placeholder="Maximum budget in naira"></div><div class="form-field"><span>Message for your installer</span><textarea name="message" placeholder="Tell the installer what you would like to change"></textarea></div><button class="button-secondary" type="submit">Send request</button></form></section>`:p.status==='Awaiting installer review'?`<section class="customer-card"><h2>Request sent</h2><p>Your installer is reviewing your message and will respond here. You can also send a follow-up below.</p></section>`:p.status==='Customer accepted'?`<section class="customer-card"><h2>Quotation accepted</h2><p>Your installer has been notified and will prepare the invoice.</p></section>`:''}${invoices.map(i=>`<section class="customer-card"><div class="customer-section-head"><div><h2>${esc(i.stage)}</h2><p>${esc(i.id)} · Due ${esc(i.due)} · ${esc(i.status)}</p></div><div><small>Amount for this stage</small><strong class="customer-total">${money(i.amount)}</strong></div></div>${documentContactMarkup(contact,false)}<div class="portal-lines">${invoiceStageLabel(i,p)?'<div class="portal-line"><strong>Full quotation items and prices</strong></div>':''}${invoiceDisplayItems(i,p).map(customerDisplayItem).join('')}<div class="portal-line"><span>Full quotation total</span><strong>${Number(i.quotationTotal)>0?money(i.quotationTotal):projectQuoteTotal>0?money(projectQuoteTotal):'Not available'}</strong></div><div class="portal-line"><span>Amount for this stage${invoiceStageLabel(i,p)}</span><strong>${money(i.amount)}</strong></div><div class="portal-line"><strong>This invoice balance</strong><strong>${money(Math.max(i.amount-i.paid,0))}</strong></div></div><section class="invoice-spec-section"><h3>Appliances and expected standby</h3><table class="invoice-spec-table"><thead><tr><th>Appliance</th><th>Qty</th><th>Daily use</th><th>Expected standby</th></tr></thead><tbody>${i.appliances.map(a=>`<tr><td>${esc(a.name)} · ${a.watts} W</td><td>${a.qty}</td><td>${a.hours} h/day</td><td>${a.backupHours??'Not set'}${a.backupHours===undefined?'':' h'}</td></tr>`).join('')}</tbody></table></section><section class="invoice-spec-section"><div class="customer-actions"><a class="button-secondary customer-download-invoice" download href="${esc(customerPdfUrl(i.id))}">Download invoice</a></div></section>${i.amount>i.paid?`<form class="customer-response-box" data-invoice-id="${esc(i.id)}"><h3>Report a bank transfer</h3><p>After sending the transfer, enter the amount and your bank reference.</p><div class="form-grid"><div class="form-field"><span>Amount sent (₦)</span><input name="amount" type="number" min="1" max="${i.amount-i.paid}" required></div><div class="form-field"><span>Transfer reference</span><input name="reference" required></div></div><button class="button-secondary" type="submit">Submit transfer notice</button><small>Your notice does not confirm payment. The installer will verify the transfer.</small></form>`:''}</section>`).join('')}<section class="customer-card"><h2>Conversation with your installer</h2><div class="thread-messages">${messages||'<p class="muted">No messages yet.</p>'}</div><form id="customer-message-form" class="customer-response-box"><div class="form-field"><span>Send a message</span><textarea name="message" required placeholder="Ask a question or share an update"></textarea></div><button class="button-secondary" type="submit">Send message</button></form><button class="button-quiet" data-customer-action="refresh">Refresh updates</button></section><footer class="customer-footer">This private link gives access to this project only. Payments are recorded after installer confirmation.</footer></main>`;
  if (p.items?.length && (quoteOpen || invoices.length || p.status === 'Customer accepted')) {
    const target = root.querySelector(quoteOpen ? '.customer-quotation .customer-section-head' : '.customer-hero');
    target?.append(customerQuoteButton(provisional));
  }
}
async function refreshCustomerPortalBase(){try{const response=await fetch(`/api/customer/${encodeURIComponent(publicCustomerToken)}`,{cache:'no-store'}),data=await response.json();if(!response.ok)throw new Error(data.error||'Customer link unavailable.');renderCustomerPortal(data)}catch(error){renderCustomerPortal(null,error.message)}}
let customerResponsePending = false;
async function customerPortalAction(action, body = {}) {
  if (customerResponsePending) return;
  customerResponsePending = true;
  const finish = SunwiseFeedback.beginNotice('Sending your response…');
  const messages = {
    accept: 'Quotation accepted.',
    requests: 'Change request sent to your installer.',
    messages: 'Message sent.',
    'payment-notices': 'Payment notice sent for review.',
    'accept-invoice': 'Invoice accepted.',
    'request-invoice-change': 'Invoice change request sent.'
  };
  try {
    const response = await fetch(`/api/customer/${encodeURIComponent(publicCustomerToken)}/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not submit.');
    await refreshCustomerPortal();
    toast(messages[action] || 'Response sent.');
  } catch (error) {
    const status = document.querySelector('.customer-action-status');
    if (status) SunwiseFeedback.setStatus(status, error.message, 'failure');
    else toast(error.message, true);
  } finally {
    customerResponsePending = false;
    finish();
  }
}
async function bootCustomerPortalBase(token){publicCustomerToken=token;await refreshCustomerPortal();setInterval(()=>{if(!customerResponsePending&&!document.hidden&&!document.activeElement?.matches('input,textarea,select'))refreshCustomerPortal()},10000)}
async function bootAuthBase(){if(takePasswordRecoveryToken())return;const match=location.pathname.match(/^\/customer\/([A-Za-z0-9_-]{32,})\/?$/);if(match){await bootCustomerPortal(match[1]);return}try{const response=await fetch('/api/me',{credentials:'same-origin'});if(!response.ok){authView=new URLSearchParams(location.search).get('mode')==='register'?'register':'login';showAuth();return}await loadInstallerWorkspace(await response.json())}catch{authView=new URLSearchParams(location.search).get('mode')==='register'?'register':'login';showAuth('The workspace server is unavailable. Please try again in a moment.')}}
document.addEventListener('submit',e=>{const form=e.target;if(form.id==='customer-request-form'){e.preventDefault();const fd=new FormData(form);customerPortalAction('requests',{message:fd.get('message'),budget:fd.get('budget')});return}if(form.id==='customer-message-form'){e.preventDefault();customerPortalAction('messages',{message:new FormData(form).get('message')});return}if(form.matches('.customer-response-box[data-invoice-id]')){e.preventDefault();const fd=new FormData(form);customerPortalAction('payment-notices',{invoiceId:form.dataset.invoiceId,amount:fd.get('amount'),reference:fd.get('reference')})}});
document.addEventListener('click',e=>{const customerAction=e.target.closest('[data-customer-action]');if(customerAction){const action=customerAction.dataset.customerAction;if(action==='accept-quote')customerPortalAction('accept');if(action==='refresh')refreshCustomerPortal();if(action==='payment-notice'){const form=customerAction.closest('form');if(form){const fd=new FormData(form);customerPortalAction('payment-notices',{invoiceId:form.dataset.invoiceId,amount:fd.get('amount'),reference:fd.get('reference')})}}}});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='create-customer-link')createCustomerLink(b.dataset.id);if(b.dataset.action==='revoke-customer-link')revokeCustomerLink(b.dataset.id);if(b.dataset.action==='copy-customer-link'){navigator.clipboard?.writeText(currentShareUrl).then(()=>toast('Customer link copied.')).catch(()=>{const input=document.querySelector('#customer-share-url');input?.select();toast('Select and copy the customer link.')})}if(b.dataset.action==='send-installer-message')sendInstallerMessage(b.dataset.id)});
let deferredWorkspaceRefresh=null;
function canRefreshWorkspace(state){return!!state.apiMode&&!state.syncPending&&!state.syncFailed}
function canApplyWorkspaceRefresh(state){return canRefreshWorkspace(state)&&!state.modalOpen&&!state.editing}
function workspaceRefreshIsNewer(version){const next=Number(version),current=Number(apiVersion);return Number.isFinite(next)&&Number.isFinite(current)?next>current:version!==apiVersion}
function captureWorkspaceViewFields(){return{scrollY:window.scrollY,fields:[...document.querySelectorAll('#app-content input[id],#app-content textarea[id],#app-content select[id]')].map(field=>({id:field.id,value:field.value,checked:'checked'in field?field.checked:undefined}))}}
function restoreWorkspaceViewFields(snapshot){for(const saved of snapshot.fields){const field=document.getElementById(saved.id);if(!field||!field.matches('#app-content input,#app-content textarea,#app-content select'))continue;if(field.tagName!=='SELECT'||[...field.options].some(option=>option.value===saved.value))field.value=saved.value;if(saved.checked!==undefined)field.checked=saved.checked}window.scrollTo(0,snapshot.scrollY)}
function applyWorkspaceRefresh(remote){if(!remote||!workspaceRefreshIsNewer(remote.version))return false;const view=captureWorkspaceViewFields();db=normalizeWorkspaceState(remote.workspace);apiVersion=remote.version;clearServerWorkspaceCaches();render();restoreWorkspaceViewFields(view);deferredWorkspaceRefresh=null;return true}
function applyDeferredWorkspaceRefresh(){if(!deferredWorkspaceRefresh||!canApplyWorkspaceRefresh({apiMode,syncPending,syncFailed,modalOpen:!!document.querySelector('#modal-root .modal'),editing:!!document.activeElement?.matches('input,textarea,select')}))return false;return applyWorkspaceRefresh(deferredWorkspaceRefresh)}
async function refreshWorkspaceFromServer(){if(activeInstaller?.workspaceAccessRequired||!canRefreshWorkspace({apiMode,syncPending,syncFailed})||document.hidden)return;try{const response=await fetch('/api/workspace',{credentials:'same-origin',cache:'no-store'});if(await checkWorkspaceIdentityBlock(response,activeInstaller))return;if(!response.ok)return;const remote=await response.json();if(!workspaceRefreshIsNewer(remote.version))return;if(!canApplyWorkspaceRefresh({apiMode,syncPending,syncFailed,modalOpen:!!document.querySelector('#modal-root .modal'),editing:!!document.activeElement?.matches('input,textarea,select')})){deferredWorkspaceRefresh=remote;return}applyWorkspaceRefresh(remote)}catch{}}
const workspaceModalRefreshObserver=new MutationObserver(()=>{if(!document.querySelector('#modal-root .modal'))queueMicrotask(applyDeferredWorkspaceRefresh)});
workspaceModalRefreshObserver.observe(document.querySelector('#modal-root'),{childList:true,subtree:true});
document.addEventListener('focusout',()=>setTimeout(applyDeferredWorkspaceRefresh,0));
document.addEventListener('visibilitychange',()=>{if(!document.hidden){applyDeferredWorkspaceRefresh();refreshWorkspaceFromServer()}});
window.addEventListener('focus',()=>{applyDeferredWorkspaceRefresh();refreshWorkspaceFromServer()});
setInterval(refreshWorkspaceFromServer,10000);

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab!=='overview')return;const pending=db.invoices.filter(i=>i.projectId===p.id&&!i.replacedBy&&i.status!=='Revised').flatMap(i=>(i.paymentNotices||[]).filter(n=>n.status==='Needs installer verification').map(n=>({invoice:i,notice:n})));if(!pending.length)return;document.querySelector('.modal-body')?.insertAdjacentHTML('beforeend',`<section class="installer-thread payment-notice-list"><div class="panel-head"><div><div class="panel-title">Bank transfer notices</div><div class="panel-subtitle">Verify each transfer in your bank before recording payment.</div></div></div>${pending.map(({invoice,notice})=>`<div class="payment-notice-row"><div><strong>${money(notice.amount)} · ${esc(invoice.id)}</strong><small>Reference ${esc(notice.reference)} · ${esc(notice.createdAt||'')}</small></div><button class="button-secondary" data-action="review-payment-notice" data-id="${esc(invoice.id)}" data-amount="${notice.amount}" data-reference="${esc(notice.reference)}">Review transfer</button></div>`).join('')}</section>`)});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action="review-payment-notice"]');if(!b)return;paymentModal(b.dataset.id);const amount=document.querySelector('#payment-form [name="amount"]'),reference=document.querySelector('#payment-form [name="reference"]');if(amount)amount.value=b.dataset.amount;if(reference)reference.value=b.dataset.reference});

function allocateStageItems(project,amount,stage){const base=projectTotal(project);if(!base)return[{label:stage,qty:1,price:amount,cost:0}];const ratio=amount/base;let allocated=0;return project.items.map((item,index)=>{const lineTotal=item.qty*item.price;const share=index===project.items.length-1?amount-allocated:Math.round(amount*lineTotal/base);allocated+=share;return{label:`${item.label} · ${stage} share`,qty:item.qty,price:share/item.qty,cost:Math.round((item.cost||0)*item.qty*ratio)/item.qty,catalogId:item.catalogId||linkedCatalogItem(item)?.id,category:item.category||linkedCatalogItem(item)?.category,billingRatio:ratio,originalQty:item.qty}})}
function saveStagedInvoiceBase(form) {
  const fd = new FormData(form);
  const project = findProject(fd.get('projectId'));
  if (!project) return;
  const amount = Number(fd.get('amount'));
  const billed = activeInvoices().filter(invoice => invoice.projectId === project.id).reduce((sum, invoice) => sum + Number(invoice.amount), 0);
  const remaining = projectTotal(project) - billed;
  if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) {
    toast('Amount must be within the remaining billable ' + money(remaining) + '.', true);
    return;
  }
  const stage = String(fd.get('stage') || '').trim();
  return saveNewInvoice(project, {
    id: newInvoiceId(), projectId: project.id, customer: project.customer, project: project.name,
    address: project.address, stage, amount, items: allocateStageItems(project, amount, stage),
    appliances: (project.appliances || []).map(item => ({ ...item })), design: { ...project.design },
    paid: 0, due: fd.get('due'), status: 'Unpaid', updated: 'Today', payments: []
  });
}
function reviseInvoiceModal(id){const invoice=activeInvoices().find(i=>i.id===id);if(!invoice)return;const project=findProject(invoice.projectId);let items=invoice.items||[];if(project&&invoice.stage&&items.length===1&&!items[0].catalogId)items=allocateStageItems(project,invoice.amount,invoice.stage);showModal('Revise invoice',`${invoice.id} · Change components, line prices, or due date. The prior invoice stays in history.`,`<form id="invoice-revision-form"><input type="hidden" name="id" value="${esc(invoice.id)}"><div class="form-grid"><div class="form-field"><label>Due date</label><input name="due" type="date" value="${esc(invoice.due)}" required></div><div class="form-field"><label>Stage / description</label><input name="stage" value="${esc(invoice.stage||'Project invoice')}" required></div></div><div class="form-section-title">Invoice lines</div><div class="invoice-edit-labels"><span></span><span>Catalog component</span><span>Description</span><span>Qty</span><span>Selling/unit (₦)</span><span>Cost/unit (₦)</span></div><div class="invoice-edit-lines">${items.map(invoiceEditRow).join('')}</div><button type="button" class="add-appliance" data-action="add-invoice-line">＋ Add component or custom line</button><div class="invoice-edit-total">Revised total <strong id="invoice-revision-total">${money(invoice.amount)}</strong></div><div class="notice">${invoice.paid?`${money(invoice.paid)} has already been received. The revised total cannot be lower than payments already confirmed.`:'Issuing this revision preserves the previous invoice and its audit history.'}</div></form>`,`<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="invoice-revision-form">Issue revised invoice</button>`,true)}
function invoiceEditRow(item={label:'',qty:1,price:0,cost:0}){const chosen=linkedCatalogItem(item);return `<div class="invoice-edit-line"><button type="button" class="delete-row" data-action="remove-invoice-line" aria-label="Remove ${esc(item.label||'invoice line')}">×</button><select name="line-product" aria-label="Choose catalog component"><option value="">Custom line</option>${db.catalog.map(e=>`<option value="${e.id}" ${chosen?.id===e.id?'selected':''}>${esc(e.category)} · ${esc(e.brand)} ${esc(e.name)}</option>`).join('')}</select><input name="line-label" required value="${esc(item.label)}" placeholder="Line item description"><input name="line-qty" type="number" min="1" step="1" required value="${item.qty}" aria-label="Quantity"><input name="line-price" type="number" min="0" step="any" required value="${item.price}" aria-label="Selling price per unit"><input name="line-cost" type="number" min="0" step="any" required value="${item.cost||0}" aria-label="Private cost per unit"><input name="line-ratio" type="hidden" value="${item.billingRatio||1}"></div>`}


registerAppHandlerExtension("quoteEditRow", next => function(item={label:'',qty:1,price:0,cost:0}){
  if(['Logistics','Workmanship'].includes(item.category)&&!linkedCatalogItem(item)){
    const category=item.category,label=item.label||category,amount=Number(item.price)||0;
    return '<div class="quote-edit-row quote-service-cost-row"><strong class="quote-service-label">'+esc(label)+'</strong><label class="quote-service-amount"><span>Cost (₦)</span><input name="quote-price" type="number" min="0" step="1" required value="'+amount+'" aria-label="'+esc(category)+' cost in naira"></label><input type="hidden" name="quote-product" value=""><input type="hidden" name="quote-label" value="'+esc(label)+'"><input type="hidden" name="quote-qty" value="1"><input type="hidden" name="quote-cost" value="0"><input type="hidden" name="quote-warranty" value=""><input type="hidden" name="quote-category" value="'+esc(category)+'"><div class="quote-row-warning"></div><button type="button" class="delete-row" data-action="remove-quote-line" aria-label="Remove line">×</button></div>';
  }
  return next(item)
});


registerAppHandlerExtension("quoteItems", next => function(design){return next(design).filter(item=>item.label!=='Installation, cabling & protection')});


registerAppHandlerExtension("computeBudgetOptions", next => function(project,budget){return next(project,budget).map(option=>{const items=option.items.filter(item=>item.label!=='Installation, cabling & protection');return {...option,items,total:items.reduce((sum,item)=>sum+(Number(item.qty)||0)*(Number(item.price)||0),0)}}).filter(option=>option.total<=budget)});

function removePresetInstallationFromDraftQuotes(){if(!db||!Array.isArray(db.projects))return;let changed=false;for(const project of db.projects){if(!Array.isArray(project.items))continue;const items=project.items.filter(item=>!(item.label==='Installation, cabling & protection'&&Number(item.price)===285000&&Number(item.cost)===180000));if(items.length!==project.items.length){project.items=items;changed=true}}if(changed)saveState()}

registerAppHandlerExtension("render", next => function(...args){removePresetInstallationFromDraftQuotes();return next.apply(this,args)});

function editProjectSurveyModalBase(id){const p=findProject(id);if(!p)return;const stateOptions=['Abia','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno','Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','FCT','Gombe','Imo','Jigawa','Kaduna','Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun','Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara'];const body='<form id="edit-project-survey-form"><input type="hidden" name="projectId" value="'+esc(p.id)+'"><div class="form-grid"><div class="form-field"><label>Project type</label><select name="type"><option '+(p.type==='Residential'?'selected':'')+'>Residential</option><option '+(p.type==='Commercial'?'selected':'')+'>Commercial</option></select></div><div class="form-field"><label>Peak sun hours (estimate)</label><input name="psh" type="number" min="1" max="8" step="any" value="'+(p.psh||4.5)+'" required></div></div><div class="form-section-title">Appliance survey</div><div id="appliances-host">'+appliancesHtml(p.appliances||[])+'</div><div class="notice">Saving updates the project survey and system estimate. Existing quotation and invoice line items keep their saved values.</div></form>';showModal('Edit site survey','Update appliance quantities, usage, standby hours, and project assumptions.',body,'<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="edit-project-survey-form">Save survey</button>',true)}
function saveProjectSurveyBase(form){const fd=new FormData(form),p=findProject(fd.get('projectId')),apps=readAppliances(),psh=Number(fd.get('psh'));if(!p)return;if(!apps.length){toast('Add at least one appliance to the survey.',true);return}if(apps.some(a=>a.backupHours<0||a.backupHours>24)){toast('Standby hours must be between 0 and 24 for each appliance.',true);return}if(!Number.isFinite(psh)||psh<1||psh>8){toast('Enter peak sun hours between 1 and 8.',true);return}const params={...DEFAULT_SIZING_PARAMS,...(p.designParams||currentSizingDefaults())};p.type=String(fd.get('type')||p.type);p.psh=psh;p.appliances=apps;p.designParams=params;p.design=calculateDesignForCurrentForm(apps,psh,params);p.design.installation=installationInputsFromForm(form);p.updated='Today';saveState('Site survey and system estimate updated. Existing invoice values were preserved.');closeModal();detailTab='survey';renderProjectModal(p)}
document.addEventListener('click',e=>{const row=e.target.closest?.('.clickable-project-row');if(!row||e.target.closest('button,a,input,select,textarea'))return;const id=row.dataset.projectId||row.dataset.id;if(!id)return;e.preventDefault();e.stopPropagation();try{openProject(id)}catch(error){console.error('Project details could not be opened',error);toast('Could not open project details: '+(error?.message||'please try again'),true)}},true);
setTimeout(()=>{registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(portalMode||detailTab!=='survey'||!p)return;const table=document.querySelector('.modal .detail-lines');if(table&&!document.querySelector('.modal [data-action="edit-project-survey"]'))table.insertAdjacentHTML('beforebegin','<div class="survey-edit-toolbar"><button class="button-secondary" data-action="edit-project-survey" data-id="'+esc(p.id)+'">Edit site survey</button></div>')})},0);
document.addEventListener('click',e=>{const button=e.target.closest('[data-action="edit-project-survey"]');if(button)editProjectSurveyModal(button.dataset.id)});
document.addEventListener('submit',e=>{if(e.target?.id==='edit-project-survey-form'){e.preventDefault();saveProjectSurvey(e.target)}});
function handleInvoiceProductChange(select){const row=select.closest('.invoice-edit-line'),product=db.catalog.find(x=>x.id===select.value);if(!row)return;const ratio=+row.querySelector('[name=line-ratio]').value||1;if(product){row.querySelector('[name=line-label]').value=`${product.brand} ${product.name}${product.dimension?' · '+product.dimension:''}`;row.querySelector('[name=line-price]').value=product.price*ratio;row.querySelector('[name=line-cost]').value=product.cost*ratio;const project=findProject(activeInvoices().find(i=>i.id===document.querySelector('[name=id]')?.value)?.projectId);if(project&&product.category==='Battery')row.querySelector('[name=line-qty]').value=Math.max(1,Math.ceil(project.design.battery/product.capacity));else if(project&&product.category==='Solar panel')row.querySelector('[name=line-qty]').value=Math.max(1,Math.ceil(project.design.pv*1000/product.capacity));else if(product.category==='Inverter')row.querySelector('[name=line-qty]').value=1}else if(!select.value){row.querySelector('[name=line-cost]').value=0}updateInvoiceRevisionTotal()}
function saveInvoiceRevision(form){const fd=new FormData(form),old=activeInvoices().find(i=>i.id===fd.get('id'));if(!old)return;const rows=[...document.querySelectorAll('.invoice-edit-line')];if(!rows.length){toast('An invoice needs at least one line.',true);return}const items=rows.map(row=>({label:row.querySelector('[name=line-label]').value.trim(),qty:+row.querySelector('[name=line-qty]').value,price:+row.querySelector('[name=line-price]').value,cost:+row.querySelector('[name=line-cost]').value||0,catalogId:row.querySelector('[name=line-product]').value||undefined,billingRatio:+row.querySelector('[name=line-ratio]').value||1}));if(items.some(x=>!x.label||!Number.isInteger(x.qty)||x.qty<1||x.price<0||x.cost<0)){toast('Check each invoice line before saving.',true);return}const project=findProject(old.projectId);const unsuitable=items.some(i=>{const e=db.catalog.find(x=>x.id===i.catalogId);return e&&project&&((e.category==='Inverter'&&e.capacity<project.design.inverter)||(e.category==='Battery'&&e.capacity*i.qty<project.design.battery)||(e.category==='Solar panel'&&e.capacity*i.qty<project.design.pv*1000))});if(unsuitable){toast('A selected component is below the project sizing recommendation. Review the design before issuing this invoice.',true);return}const amount=items.reduce((s,i)=>s+i.qty*i.price,0);if(amount<=0){toast('Revised invoice total must be greater than zero.',true);return}if(amount<old.paid){toast(`The revised total cannot be below the ${money(old.paid)} already received.`,true);return}const revision=(old.revision||1)+1,id=`${old.id}-R${revision}`;old.replacedBy=id;old.status='Revised';const next={...old,id,revision,replaces:old.id,replacedBy:null,items,amount,due:fd.get('due'),stage:fd.get('stage').trim(),payments:(old.payments||[]).map(p=>({...p})),paid:old.paid,status:old.paid>=amount?'Paid':old.paid?'Part paid':'Unpaid',updated:'Today',revisedAt:new Date().toISOString()};db.invoices.push(next);saveState(`Revised invoice ${id} issued. Previous invoice preserved in history.`);closeModal();setView('billing')}
document.addEventListener('change',e=>{if(e.target.name==='line-product')handleInvoiceProductChange(e.target)});
registerAppHandlerExtension("refreshCustomerPortal", next => async function(){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);try{const response=await fetch(`/api/customer/${encodeURIComponent(publicCustomerToken)}`,{cache:'no-store',signal:controller.signal}),data=await response.json();if(!response.ok)throw new Error(data.error||'Customer link unavailable.');renderCustomerPortal(data)}catch(error){renderCustomerPortal(null,error.name==='AbortError'?'The project is taking too long to load. Refresh this page or ask the installer for a new link.':error.message||'The customer portal could not be loaded.')}finally{clearTimeout(timer)}});
registerAppHandlerExtension("bootCustomerPortal", next => async function(token){publicCustomerToken=token;document.body.classList.add('auth-pending');const root=document.querySelector('#auth-root');if(root)root.innerHTML='<main class="customer-page"><section class="customer-card"><div class="portal-brand">☼ sunwise.</div><p>Loading your solar project…</p></section></main>';await refreshCustomerPortal();setInterval(()=>{if(!document.hidden&&!document.activeElement?.matches('input,textarea,select'))refreshCustomerPortal()},10000)});
function displayInventoryStage(stage){return stage==='Preparing equipment'?'Preparing inventory':stage}
document.addEventListener('submit',async event=>{const form=event.target;if(form?.id!=='installation-progress-form')return;event.preventDefault();event.stopImmediatePropagation();const fd=new FormData(form),project=findProject(fd.get('projectId')),stages=['Quote accepted','Invoice issued','Payment confirmed','Preparing equipment','Installation scheduled','Installation in progress','Testing & handover','Completed'],stage=String(fd.get('stage')||''),scheduledDate=String(fd.get('scheduledDate')||''),note=String(fd.get('note')||'').trim().slice(0,500);if(!project||!stages.includes(stage)){toast('Choose a valid installation stage.',true);return}const prior=project.installationProgress?{...project.installationProgress}:null,priorStatus=project.status,priorUpdated=project.updated,messages=project.customerMessages||[],priorMessageCount=messages.length;if(prior?.stage===stage&&prior?.scheduledDate===scheduledDate&&prior?.note===note){toast('There are no progress changes to save.');return}const button=form.querySelector('[type="submit"]');if(button)button.disabled=true;project.installationProgress={stage,scheduledDate,note,updatedAt:new Date().toISOString()};project.status=stage==='Completed'?'Completed':'In progress';project.updated='Today';project.customerMessages=messages;project.customerMessages.push({from:'Installer',message:'Installation update: '+displayInventoryStage(stage)+(scheduledDate?' · Scheduled '+scheduledDate.split('-').reverse().join('/'):'')+(note?' · '+note:''),createdAt:project.installationProgress.updatedAt});const saved=await saveState();if(!saved){project.installationProgress=prior;project.status=priorStatus;project.updated=priorUpdated;project.customerMessages.length=priorMessageCount;renderProjectModal(project);toast('Progress could not be saved. Check the workspace sync status and try again.',true);return}renderProjectModal(project);toast('Progress saved and shared with the customer.')},true);

registerAppHandlerExtension("bootAuth", next => async function(){try{await next()}catch(error){renderCustomerPortal(null,'The customer portal could not be loaded. Refresh this page or ask the installer for a new link.')}});
setTimeout(()=>{registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){if(error||data?.project?.status!=='Awaiting installer review')return next(data,error);const actualStatus=data.project.status;data.project.status='Quote ready';next(data,error);data.project.status=actualStatus;const hero=document.querySelector('.customer-hero');const status=hero?.querySelector('.status-pill');if(status)status.textContent=actualStatus;document.querySelector('.customer-actions')?.remove();document.querySelector('#customer-request-form')?.remove();hero?.insertAdjacentHTML('afterend','<section class="customer-card"><h2>Request sent</h2><p>Your installer is reviewing your request. The quotation remains here for you to review. You can send a follow-up in the conversation below.</p></section>')})},0);
setTimeout(()=>{registerAppHandlerExtension("renderProjectModal", next => function(p){if(p){if(!Array.isArray(p.items))p.items=[];if(p.customerRequest&&!Array.isArray(p.customerRequest.items))p.customerRequest.items=p.items.map(item=>({...item}));if(!Array.isArray(p.appliances))p.appliances=[]}const result=next(p);if(p&&detailTab==='survey'&&p.appliances.length){const table=document.querySelector('.modal .detail-lines');if(table&&!document.querySelector('.modal .survey-totals')){const count=p.appliances.reduce((sum,a)=>sum+(Number(a.qty)||0),0),watts=p.appliances.reduce((sum,a)=>sum+(Number(a.qty)||0)*(Number(a.watts)||0),0),daily=p.appliances.reduce((sum,a)=>sum+(Number(a.qty)||0)*(Number(a.watts)||0)*(Number(a.hours)||0),0)/1000,backup=p.appliances.reduce((sum,a)=>sum+(Number(a.qty)||0)*(Number(a.watts)||0)*(Number(a.backupHours)||0),0)/1000,fmt=n=>new Intl.NumberFormat('en-NG',{maximumFractionDigits:0}).format(n),decimal=n=>Number(n.toFixed(2)).toString();table.insertAdjacentHTML('afterend','<div class="survey-totals"><div><small>Appliances</small><strong>'+fmt(count)+'</strong></div><div><small>Connected load</small><strong>'+fmt(watts)+' W</strong></div><div><small>Daily energy use</small><strong>'+decimal(daily)+' kWh/day</strong></div><div><small>Backup energy</small><strong>'+decimal(backup)+' kWh</strong></div></div>')}}return result})},0);
setTimeout(()=>{registerAppHandlerExtension("renderProjectModal", next => function(p){const result=next(p);if(!portalMode&&p&&detailTab==='overview'){const card=document.querySelector('.modal .detail-cards .detail-mini:last-child');if(card){const revenue=projectTotal(p),cost=(p.items||[]).reduce((sum,item)=>sum+(Number(item.qty)||0)*(Number(item.cost)||0),0),profit=revenue-cost,margin=revenue>0?profit/revenue*100:0,label=card.querySelector('small'),value=card.querySelector('strong');if(label)label.textContent='Estimated profit margin';if(value)value.textContent=margin.toFixed(1)+'%';let note=card.querySelector('.detail-mini-note');if(!note){note=document.createElement('small');note.className='detail-mini-note';card.appendChild(note)}note.textContent=money(profit)+' gross profit'}}return result})},0);
setTimeout(()=>{registerAppHandlerExtension("acceptQuote", next => function(id){const project=findProject(id);if(!project)return;if(!quoteCanBeAccepted(project)){toast('Add a priced component before accepting this quotation.',true);return}if (apiMode && !project.quoteReviewStamp && project.items?.some(item => /\b(?:inverter|battery|batteries|solar panel|breaker|spd|cable)\b/i.test([item.category, item.label].join(' ')))) {
  portalMode = false;
  detailTab = 'overview';
  renderProjectModal(project);
  toast('Confirm the installer review before accepting this quote.', true);
  return;
}if(activeInvoices().some(invoice=>invoice.projectId===id)){toast('This project already has an invoice. Manage it from Finance.',true);return}project.status='Customer accepted';project.customerAcceptedAt=new Date().toISOString();project.updated='Today';portalMode=false;detailTab='overview';saveState('Acceptance recorded. Create the invoice from Finance when you are ready.');renderProjectModal(project) })},0);
setTimeout(()=>{registerAppHandlerExtension("billingView", next => function(){const ready=db.projects.filter(project=>project.status==='Customer accepted'&&!activeInvoices().some(invoice=>invoice.projectId===project.id));let html=next();if(!ready.length)return html.replace('Invoices appear here after the installer issues one for an accepted quote.','No invoices yet. Accepted quotes ready to invoice will appear above.');const section='<section class="panel ready-invoice-panel"><div class="panel-head"><div><div class="panel-title">Accepted quotes ready to invoice</div><div class="panel-subtitle">Choose a full invoice or a deposit / staged invoice.</div></div></div><div class="ready-invoice-list">'+ready.map(project=>'<div class="ready-invoice-row"><div><strong>'+esc(project.name)+'</strong><small>'+esc(project.customer)+' · '+esc(project.city||'')+'</small></div><strong class="money-strong">'+money(projectTotal(project))+'</strong><button class="button-primary" data-action="create-invoice-from-accepted" data-id="'+esc(project.id)+'">Create invoice</button></div>').join('')+'</div></section>';return html.replace('<section class="panel table-panel">',section+'<section class="panel table-panel">')});registerAppHandlerExtension("stagedInvoiceModal", next => function(projectId='',invoiceRemaining=false){const changed=[];for(const project of db.projects)if(project.status==='Customer accepted'){project.status='In progress';changed.push(project)}try{return next(projectId,invoiceRemaining)}finally{for(const project of changed)project.status='Customer accepted'}});document.addEventListener('click',event=>{const button=event.target.closest('[data-action="create-invoice-from-accepted"]');if(!button)return;const project=findProject(button.dataset.id);if(project)invoiceChoiceModal(project)})},0);
setTimeout(()=>{const stages=['Awaiting payment','Payment confirmed','Preparing equipment','Installation scheduled','Installation in progress','Testing & handover','Completed'];registerAppHandlerExtension("renderProjectModal", next => function(project){const result=next(project);if(!portalMode&&project&&detailTab==='overview'&&activeInvoices().some(invoice=>invoice.projectId===project.id)){const root=document.querySelector('.modal-body');if(root&&!root.querySelector('.installation-progress-panel')){const invoicePaid=activeInvoices().filter(invoice=>invoice.projectId===project.id).some(invoice=>invoice.amount>0&&invoice.paid>=invoice.amount),progress=project.installationProgress||{stage:invoicePaid?'Payment confirmed':'Awaiting payment',scheduledDate:'',note:''},options=stages.map(stage=>'<option value="'+esc(stage)+'" '+(progress.stage===stage?'selected':'')+'>'+esc(displayInventoryStage(stage))+'</option>').join('');root.insertAdjacentHTML('beforeend','<section class="installation-progress-panel"><div class="panel-head"><div><div class="panel-title">Installation progress</div><div class="panel-subtitle">Share the latest project stage with your customer.</div></div></div><form id="installation-progress-form"><input type="hidden" name="projectId" value="'+esc(project.id)+'"><div class="installation-progress-fields"><label class="form-field"><span>Current stage</span><select name="stage">'+options+'</select></label><label class="form-field"><span>Installation date (optional)</span><input name="scheduledDate" type="date" value="'+esc(progress.scheduledDate||'')+'"></label></div><label class="form-field"><span>Update for customer (optional)</span><textarea name="note" maxlength="500" placeholder="Share a short update about the next step">'+esc(progress.note||'')+'</textarea></label><button class="button-secondary" type="submit">Save progress update</button></form></section>')}}return result});registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){const result=next(data,error),progress=data?.project?.installationProgress;if(!error&&progress){const hero=document.querySelector('.customer-hero'),stagesMarkup=stages.map(stage=>'<span class="installation-step '+(stages.indexOf(stage)<=stages.indexOf(progress.stage)?'done':'')+'">'+esc(displayInventoryStage(stage))+'</span>').join(''),date=progress.scheduledDate?progress.scheduledDate.split('-').reverse().join('/'):'';hero?.insertAdjacentHTML('afterend','<section class="customer-card customer-progress-card"><div class="customer-section-head"><div><h2>Installation progress</h2><p>Latest update from your installer</p></div></div><div class="installation-progress-steps">'+stagesMarkup+'</div><p class="customer-progress-current"><strong>'+esc(displayInventoryStage(progress.stage))+'</strong>'+(date?' · Scheduled '+esc(date):'')+'</p>'+(progress.note?'<p class="customer-progress-note">'+esc(progress.note)+'</p>':'')+'</section>')}return result});document.addEventListener('submit',event=>{const form=event.target;if(form?.id!=='installation-progress-form')return;event.preventDefault();const fd=new FormData(form),project=findProject(fd.get('projectId')),stage=String(fd.get('stage')||''),scheduledDate=String(fd.get('scheduledDate')||''),note=String(fd.get('note')||'').trim().slice(0,500);if(!project||!stages.includes(stage)){toast('Choose a valid installation stage.',true);return}const prior=project.installationProgress||{};if(prior.stage===stage&&prior.scheduledDate===scheduledDate&&prior.note===note){toast('There are no progress changes to save.');return}project.installationProgress={stage,scheduledDate,note,updatedAt:new Date().toISOString()};project.customerMessages=project.customerMessages||[];project.customerMessages.push({from:'Installer',message:'Installation update: '+displayInventoryStage(stage)+(scheduledDate?' · Scheduled '+scheduledDate.split('-').reverse().join('/'):'')+(note?' · '+note:''),createdAt:project.installationProgress.updatedAt});saveState('Installation progress shared with the customer.');renderProjectModal(project)})},0);
setTimeout(()=>{registerAppHandlerExtension("stagedInvoiceModal", next => function(projectId='',invoiceRemaining=false){const result=next(projectId,invoiceRemaining),form=document.querySelector('#staged-invoice-form');if(!form)return result;const stageInput=form.elements.stage,projectSelect=form.elements.projectId,amountInput=form.elements.amount,help=document.createElement('small');help.className='stage-amount-help';help.textContent='Add a percentage to the label (for example, Deposit — 60%) to calculate the amount from the remaining quote.';stageInput.closest('.form-field')?.appendChild(help);const syncAmount=()=>{const project=findProject(projectSelect.value);if(!project)return;const remaining=Math.max(0,projectTotal(project)-activeInvoices().filter(invoice=>invoice.projectId===project.id).reduce((sum,invoice)=>sum+Number(invoice.amount||0),0));amountInput.max=String(remaining);const match=stageInput.value.match(/(\d+(?:[.,]\d+)?)\s*%/),percent=match?Number(match[1].replace(',','.')):null;if(match&&(percent<1||percent>100)){stageInput.setCustomValidity('Use a percentage between 1% and 100%.');help.textContent='Percentage must be between 1% and 100%.';return}stageInput.setCustomValidity('');if(percent!==null){const amount=Math.round(remaining*percent/100);amountInput.value=String(amount);help.textContent=percent+'% of the remaining '+money(remaining)+' is '+money(amount)+'. You can still edit the amount manually.'}else{if(Number(amountInput.value)>remaining)amountInput.value=String(remaining);help.textContent='Add a percentage to the label (for example, Deposit — 60%) to calculate the amount from the remaining quote.'}};stageInput.addEventListener('input',syncAmount);projectSelect.addEventListener('change',syncAmount);syncAmount();return result});const customerStages=['Quote accepted','Invoice issued','Payment confirmed','Preparing equipment','Installation scheduled','Installation in progress','Testing & handover','Completed'];registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){const result=next(data,error);if(error||!data?.project)return result;const project=data.project,invoices=data.invoices||[];let stage=project.installationProgress?.stage||'';if(stage==='Awaiting payment')stage='Invoice issued';if(!stage&&invoices.length)stage=invoices.some(invoice=>Number(invoice.amount)>0&&Number(invoice.paid)>=Number(invoice.amount))?'Payment confirmed':'Invoice issued';if(!stage&&project.status==='Customer accepted')stage='Quote accepted';if(!stage)return result;document.querySelector('.customer-progress-card')?.remove();const stageIndex=customerStages.indexOf(stage),progress=Math.max(0,stageIndex),steps=customerStages.map((label,index)=>'<span class="installation-step '+(index<=progress?'done':'')+'">'+esc(displayInventoryStage(label))+'</span>').join(''),scheduled=project.installationProgress?.scheduledDate?project.installationProgress.scheduledDate.split('-').reverse().join('/'):'';const markup='<section class="customer-card customer-progress-card"><div class="customer-section-head"><div><h2>Project tracker</h2><p>Follow the work from acceptance to handover.</p></div></div><div class="installation-progress-steps">'+steps+'</div><p class="customer-progress-current"><strong>'+esc(displayInventoryStage(stage))+'</strong>'+(scheduled?' · Scheduled '+esc(scheduled):'')+'</p>'+(project.installationProgress?.note?'<p class="customer-progress-note">'+esc(project.installationProgress.note)+'</p>':'')+'</section>';document.querySelector('.customer-hero')?.insertAdjacentHTML('afterend',markup);return result})},0);
const DEFAULT_SIZING_PARAMS={...window.SunwiseSizing.DEFAULT_SIZING_PARAMS};
function currentSizingDefaults(){return window.SunwiseSizing.normalizeSizingDefaults(db.sizingParams,db.sizingParamsVersion)}
function sizingParamsFromForm(form){const defaults=currentSizingDefaults(),n=(name)=>{const value=Number(form.elements[name]?.value);return Number.isFinite(value)?value:defaults[name]};return{inverterPowerFactorPct:n('inverterPowerFactorPct'),inverterMarginPct:n('inverterMarginPct'),inverterEfficiencyPct:n('inverterEfficiencyPct'),batteryUsablePct:n('batteryUsablePct'),pvPerformancePct:n('pvPerformancePct'),minInverter:n('minInverter'),minBattery:n('minBattery'),minPv:n('minPv'),inverterStep:n('inverterStep'),batteryStep:n('batteryStep'),pvStep:n('pvStep')}}
function sizingParamsValid(params){return window.SunwiseSizing.isSizingParamsValid(params)}
function sizingControlsMarkupBase(p=currentSizingDefaults()){return `<details class="calculation-details"><summary>Show sizing formulas and adjust assumptions</summary><p class="calculation-intro">These adjustable assumptions shape the estimate. Peak load assumes all listed appliances can run at once; each appliance’s standby hours are calculated separately. Starting surge and phase imbalance are not included.</p><div class="calculation-params"><label class="form-field"><span>Inverter power factor (%)</span><input name="inverterPowerFactorPct" type="number" min="1" max="100" step="1" value="${p.inverterPowerFactorPct}"></label><label class="form-field"><span>Inverter headroom (%)</span><input name="inverterMarginPct" type="number" min="0" max="200" step="1" value="${p.inverterMarginPct}"></label><label class="form-field"><span>Usable battery capacity (%)</span><input name="batteryUsablePct" type="number" min="1" max="100" step="1" value="${p.batteryUsablePct}"></label><label class="form-field"><span>Solar performance ratio (%)</span><input name="pvPerformancePct" type="number" min="1" max="100" step="1" value="${p.pvPerformancePct}"></label><label class="form-field"><span>Minimum inverter (kVA)</span><input name="minInverter" type="number" min="0" step="0.1" value="${p.minInverter}"></label><label class="form-field"><span>Minimum battery (kWh)</span><input name="minBattery" type="number" min="0" step="0.1" value="${p.minBattery}"></label><label class="form-field"><span>Minimum solar array (kW)</span><input name="minPv" type="number" min="0" step="0.05" value="${p.minPv}"></label><label class="form-field"><span>Inverter rounding step (kVA)</span><input name="inverterStep" type="number" min="0.01" step="any" value="${p.inverterStep}"></label><label class="form-field"><span>Battery rounding step (kWh)</span><input name="batteryStep" type="number" min="0.01" step="any" value="${p.batteryStep}"></label><label class="form-field"><span>Solar rounding step (kW)</span><input name="pvStep" type="number" min="0.01" step="any" value="${p.pvStep}"></label></div><button type="button" class="button-quiet calculation-default-button" data-action="save-sizing-defaults">Save as my workspace defaults</button><div id="sizing-calculation-breakdown" class="calculation-breakdown"></div><small class="calculation-footnote">Planning estimate only. Verify surge current, voltage, wiring, site conditions, battery chemistry, and component specifications before final design.</small></details>`}
function sizingBreakdownMarkupBase(d,psh,p){const rows=[['Daily energy',`Σ (quantity × watts × daily-use hours) ÷ 1,000`,`${d.raw.energy.toFixed(0)} Wh ÷ 1,000 = ${d.energy} kWh/day`],['Peak load',`Σ (quantity × watts) ÷ 1,000`,`${d.raw.peak.toFixed(0)} W ÷ 1,000 = ${d.peak} kW`],['Standby energy',`Σ (quantity × watts × each appliance’s standby hours) ÷ 1,000`,`${d.raw.backupEnergy.toFixed(0)} Wh ÷ 1,000 = ${d.backupEnergy} kWh`],['Inverter estimate',`max(minimum, round up (peak load ÷ power factor) × (1 + headroom))`,`max(${p.minInverter} kVA, round up (${d.peak} ÷ ${p.inverterPowerFactorPct/100}) × ${1+p.inverterMarginPct/100} by ${p.inverterStep}) = ${d.inverter} kVA`],['Battery estimate',`max(minimum, round up standby energy ÷ usable capacity)`,`max(${p.minBattery} kWh, round up ${d.backupEnergy} ÷ ${p.batteryUsablePct/100} by ${p.batteryStep}) = ${d.battery} kWh`],['Solar panel array','Budget for typical energy use and recovering the earlier outage in one sunny day.',`${d.recovery?.ordinarySolarKwh ?? d.energy} kWh ordinary use + ${d.recovery?.rechargeSolarKwh ?? 0} kWh recharge → ${d.pv} kWp`]];return rows.map(([name,formula,substitution])=>`<div class="calculation-row"><strong>${name}</strong><code>${formula}</code><span>${substitution}</span></div>`).join('')}

registerAppHandlerExtension("newProjectModal", next => function(){next();const preview=document.querySelector('#sizing-preview');if(preview&&!document.querySelector('.calculation-details')){preview.insertAdjacentHTML('afterend',sizingControlsMarkup());updateSizing()}});
registerAppHandlerExtension("updateSizing", next => function(){const form=document.querySelector('#new-project-form');if(!form)return;const appliances=readAppliances(),psh=+form.elements.psh.value||4.5,params=sizingParamsFromForm(form);if(!sizingParamsValid(params)){const breakdown=document.querySelector('#sizing-calculation-breakdown');if(breakdown)breakdown.innerHTML='<div class="notice">Check each sizing assumption. Percentages must be above 0 where required, and rounding steps must be positive.</div>';return}const design=calculateDesignForCurrentForm(appliances,psh,params),warnings=equipmentWarnings(design),preview=document.querySelector('#sizing-preview');if(preview)preview.innerHTML=sizingMarkup(design)+(warnings.length?`<div class="notice">${warnings.map(esc).join('<br>')} Review the suggested inventory against the site design before issuing the quote.</div>`:'');const breakdown=document.querySelector('#sizing-calculation-breakdown');if(breakdown)breakdown.innerHTML=sizingBreakdownMarkup(design,psh,params)});
registerAppHandlerExtension("createProject", next => function(form){const fd=new FormData(form),apps=readAppliances(),params=sizingParamsFromForm(form),psh=+fd.get('psh')||4.5;if(!apps.length){toast('Add at least one appliance to size this system.',true);return}if(apps.some(a=>a.backupHours<0||a.backupHours>24)){toast('Standby hours must be between 0 and 24 for each appliance.',true);return}if(!sizingParamsValid(params)){toast('Check the sizing assumptions and rounding steps.',true);return}const d=calculateDesignForCurrentForm(apps,psh,params),items=quoteItems(d),p={id:'prj-'+Date.now(),customer:fd.get('customer').trim(),phone:fd.get('phone').trim(),email:'',name:fd.get('name').trim(),address:fd.get('address').trim(),city:fd.get('city').trim(),state:fd.get('state'),type:fd.get('type'),status:'Quote ready',updated:'Today',psh,designParams:params,validity:fd.get('validity'),appliances:apps,design:d,items,created:new Date().toISOString().slice(0,10)};db.projects.unshift(p);saveState('Project and quotation created with your selected sizing assumptions.');closeModal();setView('projects')});
registerAppHandlerExtension("sizingBreakdownMarkup", next => function(d,psh,p){const rows=[['Estimated daily use','For each appliance, multiply its quantity by its watts and daily-use hours. Add the results and divide by 1,000.',`${d.raw.energy.toFixed(0)} watt-hours per day ÷ 1,000 = ${d.energy} kWh/day`],['Possible peak load','Add the watts of appliances that may run at the same time, then convert to kilowatts.',`${d.raw.peak.toFixed(0)} watts ÷ 1,000 = ${d.peak} kW`],['Energy needed during backup','For each appliance, use its own standby hours. Add those energy amounts and divide by 1,000.',`${d.raw.backupEnergy.toFixed(0)} watt-hours ÷ 1,000 = ${d.backupEnergy} kWh`],['Inverter size','Convert peak load to kVA using power factor, add headroom, then round up to the selected size step.',`(${d.peak} kW ÷ ${p.inverterPowerFactorPct}%) × (1 + ${p.inverterMarginPct}%) → ${d.inverter} kVA`],['Battery size','Divide backup energy by the usable share of the battery, then round up.',`${d.backupEnergy} kWh ÷ ${p.batteryUsablePct}% usable → ${d.battery} kWh`],['Solar panel array','Budget for typical energy use and recovering the earlier outage in one sunny day.',`${d.recovery?.ordinarySolarKwh ?? d.energy} kWh ordinary use + ${d.recovery?.rechargeSolarKwh ?? 0} kWh recharge → ${d.pv} kWp`]];return rows.map(([title,plain,result])=>`<div class="calculation-row"><strong>${title}</strong><span class="calculation-explanation">${plain}</span><span class="calculation-result"><b>For this survey</b>${result}</span></div>`).join('')});
registerAppHandlerExtension("sizingControlsMarkup", next => function(p=currentSizingDefaults()){return `<section class="calculation-details"><button type="button" class="calculation-toggle" data-action="toggle-sizing-details" aria-expanded="false"><span>How we estimated this system</span><span class="calculation-toggle-mark" aria-hidden="true">+</span></button><div id="sizing-calculation-content" class="calculation-content" hidden><p class="calculation-intro">Open this section to see the steps and change assumptions. The estimate uses each appliance’s daily-use and backup hours. Peak load assumes the listed appliances may run at the same time; it does not include motor starting surges.</p><div class="calculation-params"><label class="form-field"><span>Inverter power factor (%)</span><input name="inverterPowerFactorPct" type="number" min="1" max="100" step="1" value="${p.inverterPowerFactorPct}"><small class="calculation-help">Converts appliance load from kW to inverter size in kVA.</small></label><label class="form-field"><span>Extra inverter headroom (%)</span><input name="inverterMarginPct" type="number" min="0" max="200" step="1" value="${p.inverterMarginPct}"><small class="calculation-help">Adds spare capacity above the estimated load.</small></label><label class="form-field"><span>Battery capacity you plan to use (%)</span><input name="batteryUsablePct" type="number" min="1" max="100" step="1" value="${p.batteryUsablePct}"><small class="calculation-help">Lower values recommend a larger battery.</small></label><label class="form-field"><span>Solar performance after losses (%)</span><input name="pvPerformancePct" type="number" min="1" max="100" step="1" value="${p.pvPerformancePct}"><small class="calculation-help">Allows for heat, dust, wiring, and conversion losses.</small></label><label class="form-field"><span>Minimum inverter size (kVA)</span><input name="minInverter" type="number" min="0" step="any" value="${p.minInverter}"><small class="calculation-help">Keeps the recommendation at least this large.</small></label><label class="form-field"><span>Minimum battery size (kWh)</span><input name="minBattery" type="number" min="0" step="any" value="${p.minBattery}"><small class="calculation-help">Sets a lower limit for the recommended battery.</small></label><label class="form-field"><span>Minimum solar array (kW)</span><input name="minPv" type="number" min="0" step="any" value="${p.minPv}"><small class="calculation-help">Sets a lower limit for the recommended panel array.</small></label><label class="form-field"><span>Round inverter up by (kVA)</span><input name="inverterStep" type="number" min="0.01" step="any" value="${p.inverterStep}"><small class="calculation-help">Rounds the inverter recommendation up by this increment. For example, 0.5 kVA means half-kVA steps.</small></label><label class="form-field"><span>Round battery up by (kWh)</span><input name="batteryStep" type="number" min="0.01" step="any" value="${p.batteryStep}"><small class="calculation-help">Rounds the battery recommendation up by this increment.</small></label><label class="form-field"><span>Round solar array up by (kW)</span><input name="pvStep" type="number" min="0.01" step="any" value="${p.pvStep}"><small class="calculation-help">Rounds the solar panel recommendation up by this increment.</small></label></div><button type="button" class="button-quiet calculation-default-button" data-action="save-sizing-defaults">Save as my workspace defaults</button><div id="sizing-calculation-breakdown" class="calculation-breakdown"></div><small class="calculation-footnote">This is a planning estimate. Check appliance surge current, wiring, site conditions, and component specifications before final design.</small></div></section>`});
// Present the same motor-surge and conversion-loss assumptions that the sizing engine uses.
registerAppHandlerExtension("sizingBreakdownMarkup", next => function(d,psh,p){const running=d.raw.runningW??d.raw.peak,surge=d.raw.surgeExtraW||0;const rows=[['Estimated daily use','For each appliance, multiply quantity by watts and daily-use hours.',`${d.raw.energy.toFixed(0)} Wh/day ÷ 1,000 = ${d.energy} kWh/day`],['Possible peak load','All listed running loads plus the largest single motor start while other loads continue.',`${running.toFixed(0)} W running + ${surge.toFixed(0)} W starting allowance = ${d.raw.peak.toFixed(0)} W ÷ 1,000 = ${d.peak} kW`],['Energy needed during backup','Use each appliance’s own standby hours and add those energy amounts.',`${d.raw.backupEnergy.toFixed(0)} Wh ÷ 1,000 = ${d.backupEnergy} kWh`],['Inverter size','Convert peak real power to kVA with power factor, add headroom, then round up.',`(${d.peak} kW ÷ ${p.inverterPowerFactorPct}%) × (1 + ${p.inverterMarginPct}%) → ${d.inverter} kVA`],['Battery size','Allow for inverter conversion loss and the usable share of battery capacity.',`${d.backupEnergy} kWh ÷ (${p.inverterEfficiencyPct}% efficiency × ${p.batteryUsablePct}% usable) → ${d.battery} kWh`],['Solar panel array','Budget for typical energy use and recovering the earlier outage in one sunny day.',`${d.recovery?.ordinarySolarKwh ?? d.energy} kWh ordinary use + ${d.recovery?.rechargeSolarKwh ?? 0} kWh recharge → ${d.pv} kWp`]];return rows.map(([title,plain,result])=>`<div class="calculation-row"><strong>${title}</strong><span class="calculation-explanation">${plain}</span><span class="calculation-result"><b>For this survey</b>${result}</span></div>`).join('')});
registerAppHandlerExtension("sizingControlsMarkup", next => function(p=currentSizingDefaults()){return `<section class="calculation-details"><button type="button" class="calculation-toggle" data-action="toggle-sizing-details" aria-expanded="false"><span>How we estimated this system</span><span class="calculation-toggle-mark" aria-hidden="true">+</span></button><div id="sizing-calculation-content" class="calculation-content" hidden><p class="calculation-intro">The estimate uses each appliance’s daily-use and backup hours. For listed motors, it models the largest single motor starting while other loads continue. Common motor types get a suggested starting multiplier; confirm it against the equipment nameplate. Enter assumptions from site and manufacturer data before relying on a design.</p><div class="calculation-params"><label class="form-field"><span>Inverter power factor (%)</span><input name="inverterPowerFactorPct" type="number" min="1" max="100" step="1" value="${p.inverterPowerFactorPct}"><small class="calculation-help">Converts peak real power to apparent power in kVA.</small></label><label class="form-field"><span>Extra inverter headroom (%)</span><input name="inverterMarginPct" type="number" min="0" max="200" step="1" value="${p.inverterMarginPct}"><small class="calculation-help">Adds reserve above estimated peak demand.</small></label><label class="form-field"><span>Inverter efficiency (%)</span><input name="inverterEfficiencyPct" type="number" min="50" max="100" step="1" value="${p.inverterEfficiencyPct}"><small class="calculation-help">Accounts for conversion loss in battery sizing.</small></label><label class="form-field"><span>Battery capacity you plan to use (%)</span><input name="batteryUsablePct" type="number" min="1" max="100" step="1" value="${p.batteryUsablePct}"><small class="calculation-help">Lower values recommend a larger battery.</small></label><label class="form-field"><span>Solar performance after losses (%)</span><input name="pvPerformancePct" type="number" min="1" max="100" step="1" value="${p.pvPerformancePct}"><small class="calculation-help">Allows for heat, dust, wiring, and conversion losses.</small></label><label class="form-field"><span>Minimum inverter size (kVA)</span><input name="minInverter" type="number" min="0" step="any" value="${p.minInverter}"><small class="calculation-help">Keeps the recommendation at least this large.</small></label><label class="form-field"><span>Minimum battery size (kWh)</span><input name="minBattery" type="number" min="0" step="any" value="${p.minBattery}"><small class="calculation-help">Sets a lower limit for the recommended battery.</small></label><label class="form-field"><span>Minimum solar array (kW)</span><input name="minPv" type="number" min="0" step="any" value="${p.minPv}"><small class="calculation-help">Sets a lower limit for the recommended panel array.</small></label><label class="form-field"><span>Round inverter up by (kVA)</span><input name="inverterStep" type="number" min="0.01" step="any" value="${p.inverterStep}"></label><label class="form-field"><span>Round battery up by (kWh)</span><input name="batteryStep" type="number" min="0.01" step="any" value="${p.batteryStep}"></label><label class="form-field"><span>Round solar array up by (kW)</span><input name="pvStep" type="number" min="0.01" step="any" value="${p.pvStep}"></label></div><button type="button" class="button-quiet calculation-default-button" data-action="save-sizing-defaults">Save as my workspace defaults</button><div id="sizing-calculation-breakdown" class="calculation-breakdown"></div><small class="calculation-footnote">Planning estimate only. Have a qualified solar engineer verify motor starting current, protection devices, cable sizing, voltage drop, solar strings, battery chemistry, and manufacturer limits before installation.</small></div></section>`});

registerAppHandlerExtension("renderProjectModal", next => function(p){next(p);if(detailTab!=='survey'||!p.appliances?.length)return;const params={...DEFAULT_SIZING_PARAMS,...(p.designParams||currentSizingDefaults())},design=calculateDesignForCurrentForm(p.appliances,p.psh||4.5,params),table=document.querySelector('.modal .detail-lines');if(table)table.insertAdjacentHTML('afterend',`<details class="calculation-details saved-calculation"><summary>View sizing formula and assumptions</summary>${p.designParams?'':`<p class="calculation-intro">This older project has no saved assumption snapshot. The displayed formula uses your current workspace defaults as a reference.</p>`}<div class="calculation-params-readonly"><span>Inverter headroom ${params.inverterMarginPct}%</span><span>Battery usable ${params.batteryUsablePct}%</span><span>Solar performance ${params.pvPerformancePct}%</span><span>Peak sun hours ${p.psh||4.5}</span></div><div class="calculation-breakdown">${sizingBreakdownMarkup(design,p.psh||4.5,params)}</div>${p.designParams?`<button type="button" class="button-quiet calculation-default-button" data-action="save-project-sizing-defaults" data-id="${esc(p.id)}">Use these as my workspace defaults</button>`:''}</details>`)});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='save-sizing-defaults'){const form=document.querySelector('#new-project-form');if(!form)return;const params=sizingParamsFromForm(form);if(!sizingParamsValid(params)){toast('Check the sizing assumptions and rounding steps.',true);return}db.sizingParams=params;db.sizingParamsVersion=window.SunwiseSizing.DESIGN_SIZING_VERSION;saveState('Sizing assumptions saved as your workspace defaults.');}if(b.dataset.action==='save-project-sizing-defaults'){const p=findProject(b.dataset.id);if(!p?.designParams)return;db.sizingParams={...p.designParams};db.sizingParamsVersion=window.SunwiseSizing.DESIGN_SIZING_VERSION;saveState('This project’s sizing assumptions are now your workspace defaults.');}});
let customerPortalRenderedOnce=!!document.querySelector('.customer-hero');if(customerPortalRenderedOnce)document.body.classList.add('customer-portal-seen');registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){const firstRender=!customerPortalRenderedOnce,result=next(data,error);customerPortalRenderedOnce=true;if(firstRender)setTimeout(()=>document.body.classList.add('customer-portal-seen'),900);return result});
bootAuth();



const quoteSections = {
  Accessories:['End clamp','Mid clamp','Screws and pegs','MC4','Trunking pipe'],
  Protection:['AC breaker','DC breaker','AC SPD','DC SPD','AVS','Protection box','Fuse breaker','Fuse']
};
const quoteCategories = ['Inverter','Battery','Solar panel','Accessories','Cable','Controller','Protection'];
const equipmentCategories=[...quoteCategories,'Other'];
function allEquipmentCategories(){return [...new Set([...equipmentCategories,...normalizeCustomCategories(db.customCategories)].filter(category=>inventoryGroup({category})===category))]}
const legacyEquipmentCategoryMap={'Balance of system (BoS)':'Balance of systems (BoS)','DC cabling & connectors':'Cable','AC cabling':'Cable','Earthing & termination':'Cable','Cable containment':'Trunking pipe','Protection & distribution':'Breaker'};
const equipmentNamePresets={...quoteSections,'Mounting hardware':['Aluminium rails','Mid clamps','MC4 connector','End clamps'],'Balance of systems (BoS)':['Screws','Pegs','Ferrules and cable lugs','Flexible hose'],'Cable':['AC cable','DC cable','Earth cable','Armored cable'],'Trunking pipe':['Trunking pipe'],'Breaker':['Fire breaker','AC breaker','DC breaker','Battery breaker','PV breaker','AVS']};
function equipmentDimensionOptionValues(category,itemName=''){
  if(category==='Accessories'&&itemName.toLowerCase()==='mc4')return ['1 to 1','2 to 1','3 to 1','4 to 1'];
  if(category==='Accessories'&&itemName.toLowerCase()==='trunking pipe')category='Trunking pipe';
  if(category==='Protection'&&itemName.toLowerCase()==='protection box')category='Protection box';
  if(category==='Protection'&&/^(ac|dc) breaker$/i.test(itemName))category='Breaker';
  const name=String(itemName||'').trim().toLowerCase();if(category==='Cable'){if(name==='ac cable')return ['2.5 mm²','4 mm²','6 mm²','8 mm²','10 mm²','16 mm²','25 mm²','35 mm²','50 mm²'];if(name==='dc cable')return ['4 mm²','6 mm²','8 mm²','10 mm²','16 mm²','25 mm²','35 mm²','50 mm²'];if(name==='earth cable')return ['2.5 mm²','4 mm²','6 mm²','8 mm²','10 mm²','16 mm²','25 mm²','35 mm²','50 mm²'];if(name==='armored cable')return ['2.5 mm²','4 mm²','6 mm²','8 mm²','10 mm²','16 mm²','25 mm²','35 mm²','50 mm²']}if(category==='Mounting hardware'&&name==='mc4 connector')return ['1 to 1','2 to 1','3 to 1','4 to 1'];if(category==='Balance of systems (BoS)'&&name==='flexible hose')return ['25 mm²','35 mm²','50 mm²'];if(category==='Trunking pipe')return ['35 × 35 mm','35 × 40 mm','50 × 50 mm'];if(category==='Protection box')return ['6 ways','9 ways','12 ways','16 ways'];if(category==='Breaker'&&/ac breaker|dc breaker/.test(name))return ['6 A','10 A','16 A','20 A','32 A','40 A','63 A'];return []}
function equipmentDimensionOptions(category,selected='',itemName=''){if(category==='Mounting hardware'&&String(itemName).toLowerCase()==='mc4 connector')selected=String(selected||'').replace(/\s+in\s+1$/i,' to 1');const choices=equipmentDimensionOptionValues(category,itemName),isChoice=choices.includes(selected);return '<option value="">Select size / type (optional)</option>'+choices.map(x=>'<option value="'+esc(x)+'" '+(selected===x?'selected':'')+'>'+esc(x)+'</option>').join('')+'<option value="Other" '+(selected&&!isChoice?'selected':'')+'>Other — enter your own</option>'}
function technicalItemCategory(form){
  const category=form.elements.category.value;
  if(category!=='Protection')return category;
  const name=currentEquipmentItemName(form);
  if(/^(AC|DC) SPD$/i.test(name))return 'SPD';
  if(/^(AC|DC) breaker$/i.test(name))return 'Breaker';
  return category;
}
document.addEventListener('change',event=>{
  if(event.target.id==='equipment-component-type'&&event.target.form.elements.category.value==='Protection'){
    const form=event.target.form;
    renderEquipmentTechnicalSpecs(form,technicalItemCategory(form));
    const circuit=form.querySelector('[data-technical-spec-field="circuit"]');
    if(circuit){
      const ac=currentEquipmentItemName(form).startsWith('AC');
      for(const option of circuit.options)if(option.value)option.disabled=(option.value==='1')!==ac;
      circuit.value=ac?'1':technicalItemCategory(form)==='SPD'?'3':'';
    }
  }
});
function currentEquipmentItemName(form){const category=form.elements.category.value,typed=equipmentNamePresets[category]||[],select=form.elements.componentType;if(typed.length)return select.value&&select.value!=='Other'?select.value:String(form.elements.name.value||'').trim();return String(form.elements.name.value||'').trim()}
function updateEquipmentDynamicFields(){const form=document.getElementById('equipment-form');if(!form)return;const category=form.elements.category.value,name=currentEquipmentItemName(form).toLowerCase(),core=['Inverter','Battery','Solar panel'].includes(category),dimensionField=form.querySelector('[data-dimension-field]'),specField=form.querySelector('[data-spec-field]'),brandField=form.querySelector('[data-brand-field]'),warrantyField=form.querySelector('[data-warranty-field]'),capacity=form.querySelector('[data-capacity-field]'),unit=form.querySelector('[data-unit-field]');let dimension=false,spec=core||category==='Other'||category==='SPD';if(['Protection','Accessories'].includes(category)){dimension=!!name;spec=true}else if(category==='Cable'){dimension=!!name;spec=name==='armored cable'}else if(category==='Mounting hardware'){dimension=name==='mc4 connector'}else if(category==='Balance of systems (BoS)'){dimension=name==='flexible hose'}else if(category==='Trunking pipe'){dimension=!!name}else if(category==='Protection box'){dimension=!!name}else if(category==='Breaker'){dimension=/ac breaker|dc breaker/.test(name);spec=true}const type=form.elements.componentType;if(type)type.required=!!(equipmentNamePresets[category]||[]).length;const customType=type&&type.value==='Other'&&(equipmentNamePresets[category]||[]).length>0;if(customType){dimension=true;spec=true}if(dimensionField)dimensionField.hidden=!dimension;if(specField)specField.hidden=!spec;if(capacity)capacity.hidden=!core;if(unit)unit.hidden=!core;if(brandField)brandField.hidden=!(core||['Other','SPD','Breaker','Accessories','Protection'].includes(category));if(warrantyField)warrantyField.hidden=!core;const capacityInput=form.elements.capacity,unitInput=form.elements.unit,warranty=form.elements.warrantyYears,brand=form.elements.brand,dimensionInput=form.elements.dimensionPreset;if(capacityInput)capacityInput.required=core;if(unitInput)unitInput.required=core;const customUnit=form.elements.unitCustom;if(customUnit){const show=core&&unitInput?.value==='Other';customUnit.hidden=!show;customUnit.required=show}if(warranty)warranty.required=core;if(brand)brand.required=core;if(dimensionInput)dimensionInput.required=category==='Cable'||category==='Trunking pipe'||category==='Protection box'||category==='Mounting hardware'&&name==='mc4 connector';const label=document.getElementById('equipment-dimension-label');if(label)label.textContent=category==='Cable'?'Cable cross-section':category==='Mounting hardware'&&name==='mc4 connector'?'MC4 type':category==='Trunking pipe'?'Trunking dimensions':category==='Protection box'?'Protection box size':category==='Breaker'&&dimension?'Breaker rating':'Size / rating'}
function updateEquipmentTypeSelection(){const form=document.getElementById('equipment-form');if(!form)return;const category=form.elements.category.value,name=currentEquipmentItemName(form),typed=equipmentNamePresets[category]||[],type=form.elements.componentType,nameField=form.querySelector('[data-custom-name-field]'),nameInput=form.elements.name,customName=typed.length>0&&type.value==='Other',autoNamed=category==='Protection box',dimension=form.elements.dimensionPreset,custom=form.elements.dimensionCustom;if(nameField)nameField.hidden=autoNamed||typed.length>0&&!customName;if(nameInput){if(autoNamed)nameInput.value='Protection box';nameInput.required=!autoNamed&&(!typed.length||customName)}if(dimension){const selected=dimension.value==='Other'?custom.value:dimension.value;dimension.innerHTML=equipmentDimensionOptions(category,selected,name);if(selected&&!Array.from(dimension.options).some(o=>o.value===selected))dimension.value='Other'}if(custom){const show=dimension.value==='Other'&&!dimension.closest('[data-dimension-field]').hidden;custom.hidden=!show;custom.required=show;if(!show)custom.value=''}updateEquipmentDynamicFields()}
function updateEquipmentCategoryFields(resetType=false){const form=document.getElementById('equipment-form');if(!form)return;const category=form.elements.category.value,typed=equipmentNamePresets[category]||[],typeField=form.querySelector('[data-item-type-field]'),type=form.elements.componentType,nameField=form.querySelector('[data-custom-name-field]'),nameInput=form.elements.name,oldType=type.value,typeOptions=typed.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('')+'<option value="Other">Other / custom item</option>';if(type)type.innerHTML='<option value="">Select item type</option>'+typeOptions;if(type){if(resetType)type.value='';else if(Array.from(type.options).some(o=>o.value===oldType))type.value=oldType}if(typeField)typeField.hidden=!typed.length;if(resetType&&!typed.length&&category==='Protection box'&&nameInput)nameInput.value='Protection box';const customName=typed.length>0&&type.value==='Other',autoNamed=category==='Protection box';if(nameField)nameField.hidden=autoNamed||typed.length>0&&!customName;if(nameInput){if(autoNamed)nameInput.value='Protection box';nameInput.required=!autoNamed&&(!typed.length||customName)}if(type)type.required=typed.length>0;updateEquipmentTypeSelection()}
function addEquipmentModalBase(id='',presetCategory=''){const item=db.catalog.find(e=>e.id===id)||null,rawCategory=item&&item.category||presetCategory||'Inverter',itemCategory=item&&item.category==='Protection & distribution'&&/protection box/i.test(item.name)?'Protection box':legacyEquipmentCategoryMap[rawCategory]||rawCategory,units=['kVA','kW','kWh','W','V','Ah','A','VA','HP'],customUnit=!!item&&!!item.unit&&!units.includes(item.unit),unitValue=customUnit?'Other':item&&item.unit||({'Inverter':'kVA','Battery':'kWh','Solar panel':'W'}[itemCategory]||'kVA'),categories=allEquipmentCategories();if(itemCategory&&!categories.includes(itemCategory))categories.push(itemCategory);const typed=equipmentNamePresets[itemCategory]||[],matched=typed.find(x=>x.toLowerCase()===String(item&&item.name||'').trim().toLowerCase()),typeValue=item?(matched||'Other'):'',nameValue=item&&typed.length?(matched?'':item.name):item&&item.name||(!item&&itemCategory==='Protection box'?'Protection box':''),categoryOptions=categories.map(c=>'<option '+(itemCategory===c?'selected':'')+'>'+esc(c)+'</option>').join(''),typeOptions='<option value="">Select item type</option>'+typed.map(x=>'<option value="'+esc(x)+'" '+(typeValue===x?'selected':'')+'>'+esc(x)+'</option>').join('')+'<option value="Other" '+(typeValue==='Other'?'selected':'')+'>Other / custom item</option>',unitOptions=units.map(u=>'<option value="'+u+'" '+(unitValue===u?'selected':'')+'>'+u+'</option>').join('')+'<option value="Other" '+(unitValue==='Other'?'selected':'')+'>Other — enter unit</option>',rawDimension=item&&item.dimension||'',dimensionName=matched||item&&item.name||'',currentDimension=itemCategory==='Mounting hardware'&&String(dimensionName).toLowerCase()==='mc4 connector'?rawDimension.replace(/\s+in\s+1$/i,' to 1'):rawDimension,dimOptions=equipmentDimensionOptions(itemCategory,currentDimension,dimensionName),isCustomDimension=currentDimension&&!equipmentDimensionOptionValues(itemCategory,dimensionName).includes(currentDimension);const importAction='<aside class="catalog-import-inline"><div><strong>Have supplier prices or datasheets?</strong><p>Select them together to prepare inventory updates for review. You can also continue entering this item manually.</p></div><button class="button-secondary" type="button" data-action="open-catalog-import">↑ Import files</button></aside>';const body=importAction+'<form id="equipment-form">'+(item?'<input type="hidden" name="equipmentId" value="'+esc(item.id)+'">':'')+'<div class="form-grid"><div class="form-field"><label>Category</label><select name="category" id="equipment-category">'+categoryOptions+'</select></div><div class="form-field" data-brand-field hidden><label>Brand / supplier</label><input name="brand" value="'+esc(item&&item.brand||'')+'" placeholder="Brand or supplier"></div><div class="form-field full" data-item-type-field hidden><label>Item type</label><select name="componentType" id="equipment-component-type">'+typeOptions+'</select></div><div class="form-field full" data-custom-name-field><label>Model / component name</label><input id="equipment-name" name="name" value="'+esc(nameValue)+'" placeholder="Enter component or model"></div><div class="form-field" data-dimension-field hidden><label id="equipment-dimension-label">Size / rating</label><select name="dimensionPreset" id="equipment-dimension">'+dimOptions+'</select><input name="dimensionCustom" id="equipment-dimension-custom" class="unit-custom" placeholder="Enter preferred size or specification" value="'+(isCustomDimension?esc(currentDimension):'')+'" '+(isCustomDimension?'':'hidden')+'></div><div class="form-field full" data-spec-field hidden><label>Other technical details</label><input name="spec" value="'+esc(item&&item.spec||'')+'" placeholder="Optional technical details"></div><div class="form-field" data-capacity-field hidden><label>Capacity</label><input name="capacity" type="number" step="0.01" min="0.01" value="'+(item&&item.capacity||'')+'" placeholder="5"></div><div class="form-field" data-unit-field hidden><label>Capacity unit</label><select name="unit" id="capacity-unit">'+unitOptions+'</select><input name="unitCustom" id="capacity-unit-custom" class="unit-custom" placeholder="Type a unit (e.g. modules)" value="'+(customUnit?esc(item.unit):'')+'" '+(customUnit?'':'hidden')+'></div><div class="form-field" data-warranty-field hidden><label>Manufacturer warranty (years)</label><input name="warrantyYears" type="number" min="0" step="0.5" value="'+(item&&item.warrantyYears!=null?item.warrantyYears:'')+'" placeholder="Enter from product documentation"></div><div class="form-field"><label>Purchase cost · private (₦)</label><input name="cost" type="number" min="0" value="'+(item&&item.cost!=null?item.cost:'')+'" required></div><div class="form-field"><label>Selling price (₦)</label><input name="price" type="number" min="0" value="'+(item&&item.price!=null?item.price:'')+'" required></div><div class="form-field"><label>Availability</label><select name="stock"><option '+(item&&item.stock==='In stock'||!item?'selected':'')+'>In stock</option><option '+(item&&item.stock==='Low stock'?'selected':'')+'>Low stock</option><option '+(item&&item.stock==='On order'?'selected':'')+'>On order</option></select></div></div><div class="notice">No project quantities or cable run lengths are stored in the catalog. Add logistics and workmanship as quotation lines.</div></form>';showModal(item?'Edit catalog product':'Add inventory item','Add products and installation components to your inventory.',body,'<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="equipment-form">'+(item?'Save product':'Save to inventory')+'</button>');updateEquipmentCategoryFields(false);if(isCustomDimension){const d=document.getElementById('equipment-dimension'),c=document.getElementById('equipment-dimension-custom');d.value='Other';c.hidden=false;c.required=true;c.value=currentDimension}}

async function saveEquipmentBase(form,technicalSpecs){const fd=new FormData(form),category=technicalItemCategory(form),typed=equipmentNamePresets[form.elements.category.value]||[],componentType=String(fd.get('componentType')||''),name=typed.length?(componentType==='Other'?String(fd.get('name')||'').trim():componentType):String(fd.get('name')||'').trim(),core=['Inverter','Battery','Solar panel'].includes(category),unit=fd.get('unit')==='Other'?String(fd.get('unitCustom')||'').trim():String(fd.get('unit')||''),warrantyText=String(fd.get('warrantyYears')??'').trim(),warrantyYears=warrantyText===''?null:Number(warrantyText),dimensionField=form.querySelector('[data-dimension-field]'),specField=form.querySelector('[data-spec-field]'),dimension=dimensionField.hidden?'':fd.get('dimensionPreset')==='Other'?String(fd.get('dimensionCustom')||'').trim():String(fd.get('dimensionPreset')||''),spec=specField.hidden?'':String(fd.get('spec')||'').trim();if(!name){toast(typed.length?'Choose an item type or enter a custom item name.':'Enter a product or component name.',true);return}if(core&&!unit){toast('Choose a capacity unit or enter a custom unit.',true);return}if(core&&!warrantyText){toast('Enter the manufacturer warranty for this inverter, battery, or solar panel.',true);return}if(!dimensionField.hidden&&form.elements.dimensionPreset.required&&!fd.get('dimensionPreset')){toast('Select a cable size, MC4 type, or trunking dimension.',true);return}if(!dimensionField.hidden&&fd.get('dimensionPreset')==='Other'&&!dimension){toast('Enter a size or choose a listed option.',true);return}if(warrantyText!==''&&(!Number.isFinite(warrantyYears)||warrantyYears<0)){toast('Enter a valid warranty in years.',true);return}const values={technicalSpecs,category,brand:String(fd.get('brand')||'').trim(),name,dimension,spec,capacity:core?(+fd.get('capacity')||0):0,unit:core?unit:category==='Cable'?'m':'',warrantyYears:core?warrantyYears:null,cost:+fd.get('cost')||0,price:+fd.get('price')||0,stock:fd.get('stock'),icon:category==='Battery'?'▰':category==='Inverter'?'⌁':category==='Mounting hardware'?'⌂':'▦'};const id=fd.get('equipmentId');let product;if(id){product=db.catalog.find(e=>e.id===id);if(!product){toast('Catalog product not found.',true);return}Object.assign(product,values)}else{product={id:'eq-'+Date.now(),...values};db.catalog.push(product)}const submitButton=document.querySelector('#modal-root button[form="equipment-form"]');if(submitButton)submitButton.disabled=true;try{const saved=await saveState(id?'Inventory item updated.':'Inventory item saved to your inventory.');if(!saved)return;closeModal();render()}finally{if(submitButton?.isConnected)submitButton.disabled=false}}

function equipmentCardBase(e){const category=inventoryGroup(e),core=['Inverter','Battery','Solar panel'].includes(category),details=[e.dimension,e.spec,e.capacity?e.capacity+' '+e.unit:'',core&&e.warrantyYears!=null?'Warranty '+e.warrantyYears+' years':''].filter(Boolean).join(' · '),title=[e.brand,e.name].filter(Boolean).join(' ');return '<article class="equipment-card" data-category="'+esc(category)+'" data-search="'+esc((title+' '+(e.dimension||'')).toLowerCase())+'"><div class="equipment-top"><div class="equipment-category">'+esc(category)+'</div><span class="equipment-mark">'+esc(e.icon||'▦')+'</span></div><h3>'+esc(title)+'</h3><div class="equipment-spec">'+esc(details)+'</div>'+(e.supplierImportOnly?'<p class="supplier-import-draft">Supplier price record · complete and verify its datasheet before adding it to available inventory.</p>':'')+'<div class="equipment-footer"><div class="equipment-price"><small>Selling price · internal cost '+money(e.cost)+'</small><strong>'+money(e.price)+'</strong></div><div class="equipment-card-actions"><span class="equipment-stock">'+esc(e.stock||'In stock')+'</span><button class="small-action" data-action="open-price-history" data-id="'+esc(e.id)+'">Price history</button><button class="small-action" data-action="edit-equipment" data-id="'+esc(e.id)+'">Edit</button><button class="small-action" data-action="delete-equipment" data-id="'+esc(e.id)+'">Delete</button></div></div></article>'}

document.addEventListener('input',e=>{if(e.target.id==='equipment-name')updateEquipmentTypeSelection()});document.addEventListener('change',e=>{if(e.target.id==='equipment-category')updateEquipmentCategoryFields(true);if(e.target.id==='equipment-component-type')updateEquipmentTypeSelection();if(e.target.id==='equipment-dimension'){const c=document.getElementById('equipment-dimension-custom');if(c){c.hidden=e.target.value!=='Other';c.required=e.target.value==='Other';if(e.target.value!=='Other')c.value=''}}if(e.target.id==='capacity-unit'){const c=document.getElementById('capacity-unit-custom');if(c){c.hidden=e.target.value!=='Other';c.required=e.target.value==='Other'}}});


function catalogViewBase(){const cats=[...new Set([...quoteCategories,...db.catalog.map(inventoryGroup).filter(Boolean),...normalizeCustomCategories(db.customCategories).filter(category=>inventoryGroup({category})===category)])];return pageHead('YOUR BUSINESS','Inventory','Manage products, installation materials, logistics, and workmanship in one catalog. Purchase costs stay visible only in this workspace.','<div class="inline-actions"><button class="button-primary" id="open-equipment-form">＋ Add inventory item</button></div>')+'<div class="section-toolbar"><label class="search-box">⌕ <input id="catalog-search" placeholder="Search brand or model"></label><select class="filter-select" id="catalog-filter"><option value="">All categories</option>'+cats.map(c=>'<option>'+esc(c)+'</option>').join('')+'</select><button class="button-quiet" data-action="add-catalog-category">＋ Add category</button><span class="spacer"></span><span id="catalog-count" aria-live="polite" class="muted" style="font-size:10px">'+db.catalog.length+' items</span></div><div class="catalog-grid" id="catalog-grid">'+(db.catalog.map(equipmentCard).join('')||'<div class="empty-state">Your catalog is empty. Add your first product or installation item.</div>')+'</div>'}
document.addEventListener('click',e=>{if(e.target.closest('[data-action="open-catalog-import"]'))document.dispatchEvent(new Event('sunwise:open-catalog-import'))});

function addCatalogCategoryModal(){showModal('Add category','Create a category name for this installer account. This adds a category only; it does not add inventory items or prices.','<form id="custom-category-form"><div class="form-field"><label for="custom-category-name">Category name</label><input id="custom-category-name" name="categoryName" maxlength="50" minlength="2" required placeholder="e.g. Monitoring"></div></form>','<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="custom-category-form">Save category</button>')}
document.addEventListener('click',e=>{if(!e.target.closest('[data-action="add-catalog-category"]'))return;e.preventDefault();addCatalogCategoryModal()});
document.addEventListener('submit',e=>{if(e.target.id!=='custom-category-form')return;e.preventDefault();const name=String(e.target.elements.categoryName.value||'').trim().replace(/\s+/g,' ');if(name.length<2||name.length>50||/[<>\u0000-\u001f]/.test(name)){toast('Use a category name between 2 and 50 characters.',true);return}if(allEquipmentCategories().some(category=>category.toLowerCase()===name.toLowerCase())){toast('That category already exists.',true);return}const existing=normalizeCustomCategories(db.customCategories);if(existing.length>=50){toast('You have reached the custom category limit.',true);return}db.customCategories=[...existing,name];saveState('Category added to your account. Add inventory item to it whenever you are ready.');closeModal();render()});
document.addEventListener("click",e=>{const button=e.target.closest("#open-equipment-form");if(!button)return;e.preventDefault();e.stopPropagation();try{addEquipmentModal()}catch(error){console.error("Equipment form failed to open",error);toast("Could not open inventory form: "+(error?.message||"please try again"),true)}},true);

if ('serviceWorker' in navigator) {
  let activeController = navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const replacingController = Boolean(activeController);
    activeController = navigator.serviceWorker.controller;
    if (replacingController && activeController && !publicCustomerToken) {
      toast('A Sunwise update is ready. Refresh after saving your work.', false, 'info');
    }
  });
}

document.addEventListener("click",e=>{const button=e.target.closest("[data-action=\"toggle-sizing-details\"]");if(!button)return;const content=document.getElementById("sizing-calculation-content");if(!content)return;const isOpen=content.hidden;content.hidden=!isOpen;button.setAttribute("aria-expanded",String(isOpen));const mark=button.querySelector(".calculation-toggle-mark");if(mark)mark.textContent=isOpen?"−":"+"});

document.addEventListener("click",e=>{const button=e.target.closest("[data-action=\"add-quote-logistics\"],[data-action=\"add-quote-workmanship\"]");if(!button)return;const lines=document.querySelector(".quote-edit-lines");if(!lines)return;const type=button.dataset.action==="add-quote-logistics"?"Logistics":"Workmanship";lines.insertAdjacentHTML("beforeend",quoteEditRow({label:type,qty:1,price:0,cost:0,category:type}));updateQuoteEditor()});

function deleteEquipmentModal(id){const item=db.catalog.find(e=>e.id===id);if(!item)return;const label=[item.brand,item.name].filter(Boolean).join(' ');showModal('Delete inventory item',label,'<p>Remove this item from the inventory? Existing quotations and invoices keep their saved line details.</p>','<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-danger" data-action="confirm-delete-equipment" data-id="'+esc(item.id)+'">Delete from inventory</button>')}
function deleteEquipment(id){const index=db.catalog.findIndex(e=>e.id===id);if(index<0){toast('Inventory item not found.',true);return}db.catalog.splice(index,1);saveState('Inventory item removed. Existing quotations and invoices are unchanged.');closeModal();render()}
document.addEventListener('click',e=>{const del=e.target.closest('[data-action="delete-equipment"]');if(del){deleteEquipmentModal(del.dataset.id);return}const confirm=e.target.closest('[data-action="confirm-delete-equipment"]');if(confirm)deleteEquipment(confirm.dataset.id)});
document.addEventListener('click',e=>{if(e.target.closest('[data-action="print-document"]'))window.print()});

setTimeout(()=>{const trackerStages=['Quote accepted','Invoice issued','Payment confirmed','Preparing equipment','Installation scheduled','Installation in progress','Testing & handover','Completed'];registerAppHandlerExtension("renderProjectModal", next => function(project){const result=next(project);if(portalMode||!project||detailTab!=='overview')return result;const invoices=activeInvoices().filter(invoice=>invoice.projectId===project.id),eligible=['Customer accepted','In progress','Completed'].includes(project.status)||invoices.length>0;if(!eligible)return result;const root=document.querySelector('.modal-body');if(!root)return result;const paid=invoices.some(invoice=>Number(invoice.amount)>0&&Number(invoice.paid)>=Number(invoice.amount)),defaultStage=paid?'Payment confirmed':invoices.length?'Invoice issued':'Quote accepted',progress=project.installationProgress||{stage:defaultStage,scheduledDate:'',note:''};let panel=root.querySelector('.installation-progress-panel');if(!panel){const options=trackerStages.map(stage=>'<option value="'+esc(stage)+'">'+esc(displayInventoryStage(stage))+'</option>').join('');root.insertAdjacentHTML('beforeend','<section class="installation-progress-panel"><div class="panel-head"><div><div class="panel-title">Installation progress</div><div class="panel-subtitle">Share the latest project stage with your customer.</div></div></div><form id="installation-progress-form"><input type="hidden" name="projectId" value="'+esc(project.id)+'"><div class="installation-progress-fields"><label class="form-field"><span>Current stage</span><select name="stage">'+options+'</select></label><label class="form-field"><span>Installation date (optional)</span><input name="scheduledDate" type="date" value="'+esc(progress.scheduledDate||'')+'"></label></div><label class="form-field"><span>Update for customer (optional)</span><textarea name="note" maxlength="500" placeholder="Share a short update about the next step">'+esc(progress.note||'')+'</textarea></label><button class="button-secondary" type="submit">Save progress update</button></form></section>');panel=root.querySelector('.installation-progress-panel')}const select=panel?.querySelector('select[name="stage"]');if(select){select.innerHTML=trackerStages.map(stage=>'<option value="'+esc(stage)+'">'+esc(displayInventoryStage(stage))+'</option>').join('');select.value=trackerStages.includes(progress.stage)?progress.stage:defaultStage}return result})},0);
registerAppHandlerExtension("showModal", next => function(...args){next(...args);const toggle=document.querySelector('#modal-root [data-action="toggle-sizing-details"]');if(toggle)toggle.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const content=document.getElementById('sizing-calculation-content');if(!content)return;const isOpen=content.hidden;content.hidden=!isOpen;toggle.setAttribute('aria-expanded',String(isOpen));const mark=toggle.querySelector('.calculation-toggle-mark');if(mark)mark.textContent=isOpen?'−':'+'});const create=document.querySelector('#modal-root button[form="new-project-form"]');if(create){create.type='button';create.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const form=document.getElementById('new-project-form');if(!form){toast('Project form not found. Please reopen the survey.',true);return}if(!form.reportValidity())return;try{createProject(form)}catch(error){console.error('Project quotation could not be created',error);toast('Could not create the project: '+(error&&error.message||'please review the survey'),true)}})}});
setTimeout(()=>{registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){const project=data?.project,originalStatus=project?.status,preparing=!error&&project&&['Quote ready','Awaiting acceptance'].includes(originalStatus)&&!quoteCanBeAccepted(project);if(preparing)project.status='Quotation being prepared';const result=next(data,error);if(preparing){project.status=originalStatus;document.querySelector('.customer-hero')?.insertAdjacentHTML('afterend','<section class="customer-card"><h2>Your installer is preparing the quotation</h2><p>They will add priced components before you can review and accept the quote.</p></section>')}return result})},0);
function setAccountMenuOpen(open,restoreFocus=false){const trigger=document.querySelector('[data-action="toggle-account-menu"]'),menu=document.querySelector('#account-menu');if(!trigger||!menu)return;menu.hidden=!open;trigger.setAttribute('aria-expanded',String(open));if(open)requestAnimationFrame(()=>menu.querySelector('button:not([hidden])')?.focus());else if(restoreFocus)trigger.focus()}
document.addEventListener('click',event=>{const trigger=event.target.closest('[data-action="toggle-account-menu"]'),menu=document.querySelector('#account-menu');if(trigger){setAccountMenuOpen(menu?.hidden);return}if(!menu||menu.hidden)return;if(!menu.contains(event.target)||event.target.closest('.account-menu-item'))setAccountMenuOpen(false)});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!document.querySelector('#account-menu')?.hidden){event.preventDefault();setAccountMenuOpen(false,true)}});

// The sizing disclosure is inserted after showModal returns, so its behavior
// must be delegated from the document rather than bound during modal creation.
document.addEventListener('click',event=>{const button=event.target.closest('[data-action="toggle-sizing-details"]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();const content=button.parentElement?.querySelector('.calculation-content')||document.getElementById('sizing-calculation-content');if(!content)return;content.hidden=!content.hidden;button.setAttribute('aria-expanded',String(!content.hidden));const mark=button.querySelector('.calculation-toggle-mark');if(mark)mark.textContent=content.hidden?'+':'−'},true);

function aggregateSurveyControls(load={}){const value=(key)=>{const number=Number(load[key]);return Number.isFinite(number)&&number>0?String(number):''};return `<fieldset class="survey-mode-switch"><legend>How did the customer describe their load?</legend><label><input type="radio" name="surveyMode" value="appliances" checked><span>List appliances</span></label><label><input type="radio" name="surveyMode" value="aggregate"><span>Enter total load</span></label></fieldset><section id="aggregate-load-panel" class="aggregate-load-panel" hidden><p>Use this when the customer gives you their total energy use and peak load instead of listing appliances.</p><div class="form-grid"><label class="form-field"><span>Daily energy use (kWh)</span><input name="aggregateDailyEnergy" data-aggregate-input type="number" min="0.1" step="0.1" value="${value('dailyEnergyKwh')}" placeholder="e.g. 4.2"><small>Total energy the customer expects to use each day.</small></label><label class="form-field"><span>Peak load at the same time (kW)</span><input name="aggregatePeakLoad" data-aggregate-input type="number" min="0.1" step="0.1" value="${value('peakLoadKw')}" placeholder="e.g. 1.5"><small>Largest amount of load that may run together.</small></label><label class="form-field"><span>Battery backup duration (hours)</span><input name="aggregateBackupHours" data-aggregate-input type="number" min="1" max="24" step="0.5" value="${value('backupHours')}" placeholder="e.g. 8"><small>How long the system should power the load during an outage.</small></label></div></section>`}
function aggregateLoadValuesBase(form){const dailyEnergyKwh=Number(form.elements.aggregateDailyEnergy?.value),peakLoadKw=Number(form.elements.aggregatePeakLoad?.value),backupHours=Number(form.elements.aggregateBackupHours?.value);if(!Number.isFinite(dailyEnergyKwh)||dailyEnergyKwh<=0)return{error:'Enter the customer’s total daily energy use in kWh.'};if(!Number.isFinite(peakLoadKw)||peakLoadKw<=0)return{error:'Enter the largest load expected to run at the same time, in kW.'};if(!Number.isFinite(backupHours)||backupHours<1||backupHours>24)return{error:'Enter a backup duration from 1 to 24 hours.'};if(dailyEnergyKwh>peakLoadKw*24)return{error:'Daily energy cannot exceed peak load × 24 hours. Check the units and values.'};return{value:{dailyEnergyKwh,peakLoadKw,backupHours}}}
function aggregateLoadBreakdownMarkupBase(design,psh,params,load){const rows=[['Daily energy use','Use the customer’s supplied daily energy total.',`${load.dailyEnergyKwh} kWh/day entered`],['Peak load','Use the customer’s stated peak. Without an appliance list, motor starts cannot be estimated.',`${load.peakLoadKw} kW entered`],['Battery energy for backup','Daily energy × backup hours ÷ 24. This assumes energy use is spread evenly through the day.',`${load.dailyEnergyKwh} × ${load.backupHours} ÷ 24 = ${design.backupEnergy} kWh`],['Inverter size','Convert stated peak load to kVA using power factor, add headroom, then round up.',`(${load.peakLoadKw} ÷ ${params.inverterPowerFactorPct}%) × (1 + ${params.inverterMarginPct}%) → ${design.inverter} kVA`],['Battery size','Allow for inverter conversion loss and the usable share of battery capacity.',`${design.backupEnergy} kWh ÷ (${params.inverterEfficiencyPct}% efficiency × ${params.batteryUsablePct}% usable) → ${design.battery} kWh`],['Solar panel array','Budget for typical energy use and recovering the earlier outage in one sunny day.',`${design.recovery?.ordinarySolarKwh ?? design.energy} kWh ordinary use + ${design.recovery?.rechargeSolarKwh ?? 0} kWh recharge → ${design.pv} kWp`]];return rows.map(([title,plain,result])=>`<div class="calculation-row"><strong>${title}</strong><span class="calculation-explanation">${plain}</span><span class="calculation-result"><b>For this survey</b>${result}</span></div>`).join('')}
function setSurveyInputMode(form,mode){const aggregate=mode==='aggregate',appliances=form.querySelector('#appliances-host'),panel=form.querySelector('#aggregate-load-panel');if(appliances)appliances.hidden=aggregate;if(panel)panel.hidden=!aggregate;for(const input of form.querySelectorAll('[data-aggregate-input]')){input.disabled=!aggregate;input.required=aggregate}for(const radio of form.querySelectorAll('[name="surveyMode"]'))radio.checked=radio.value===mode}
function aggregateSurveyModeSwitch(){return aggregateSurveyControls().split('<section id="aggregate-load-panel"')[0]}
function aggregateSurveyPanel(load={}){return aggregateSurveyControls(load).match(/<section id="aggregate-load-panel"[\s\S]*?<\/section>/)?.[0]||''}
function isAggregateSurvey(form){return form?.elements.surveyMode?.value==='aggregate'}
function updateAggregatePreviewBase(form){const params=sizingParamsFromForm(form),psh=Number(form.elements.psh?.value)||4.5,read=aggregateLoadValues(form),preview=form.querySelector('#sizing-preview'),breakdown=form.querySelector('#sizing-calculation-breakdown');if(!sizingParamsValid(params)){if(breakdown)breakdown.innerHTML='<div class="notice">Check each sizing assumption and use positive rounding steps.</div>';return}if(read.error){if(preview)preview.innerHTML=`<div class="notice">${esc(read.error)}</div>`;if(breakdown)breakdown.innerHTML='';return}const design=calculateAggregateDesignForCurrentForm(read.value,psh,params),warnings=equipmentWarnings(design);if(preview)preview.innerHTML=sizingMarkup(design)+(warnings.length?`<div class="notice">${warnings.map(esc).join('<br>')} Review the suggested inventory against the site design before issuing the quote.</div>`:'');if(breakdown)breakdown.innerHTML=aggregateLoadBreakdownMarkup(design,psh,params,read.value)}
registerAppHandlerExtension("updateSizing", next => function(){const form=document.querySelector('#new-project-form');if(isAggregateSurvey(form))return updateAggregatePreview(form);return next()});
registerAppHandlerExtension("newProjectModal", next => function(...args){next(...args);const form=document.querySelector('#new-project-form'),host=form?.querySelector('#appliances-host');if(!form||!host||form.querySelector('.survey-mode-switch'))return;host.insertAdjacentHTML('beforebegin',aggregateSurveyModeSwitch());host.insertAdjacentHTML('afterend',aggregateSurveyPanel());form.addEventListener('change',event=>{if(event.target.name==='surveyMode'){setSurveyInputMode(form,event.target.value);updateSizing()}});form.addEventListener('input',event=>{if(event.target.matches('[data-aggregate-input]'))updateSizing()});setSurveyInputMode(form,'appliances');updateSizing()});
registerAppHandlerExtension("updateSizing", next => function(){const form=document.querySelector('#new-project-form');if(isAggregateSurvey(form))return updateAggregatePreview(form);return next()});
registerAppHandlerExtension("createProject", next => function(form){if(!isAggregateSurvey(form))return next(form);const fd=new FormData(form),read=aggregateLoadValues(form),psh=Number(fd.get('psh')),params=sizingParamsFromForm(form);if(read.error){toast(read.error,true);return}if(!Number.isFinite(psh)||psh<1||psh>8){toast('Enter peak sun hours between 1 and 8.',true);return}if(!sizingParamsValid(params)){toast('Check the sizing assumptions and rounding steps.',true);return}const load=read.value,design=calculateAggregateDesignForCurrentForm(load,psh,params),items=quoteItems(design),project={id:'prj-'+Date.now(),customer:String(fd.get('customer')||'').trim(),phone:String(fd.get('phone')||'').trim(),email:'',name:String(fd.get('name')||'').trim(),address:String(fd.get('address')||'').trim(),city:String(fd.get('city')||'').trim(),state:fd.get('state'),type:fd.get('type'),status:'Quote ready',updated:'Today',backup:load.backupHours,psh,designParams:params,validity:fd.get('validity'),surveyMode:'aggregate',aggregateLoad:load,appliances:[],design,items,created:new Date().toISOString().slice(0,10)};db.projects.unshift(project);saveState('Project and quotation created from the customer’s total load estimate.');closeModal();setView('projects')});

registerAppHandlerExtension("editProjectSurveyModal", next => function(id){next(id);const project=findProject(id),form=document.querySelector('#edit-project-survey-form'),host=form?.querySelector('#appliances-host');if(!project||!form||!host)return;host.insertAdjacentHTML('beforebegin',aggregateSurveyModeSwitch());host.insertAdjacentHTML('afterend',aggregateSurveyPanel(project.aggregateLoad||{}));const mode=project.surveyMode==='aggregate'?'aggregate':'appliances';setSurveyInputMode(form,mode);form.addEventListener('change',event=>{if(event.target.name==='surveyMode')setSurveyInputMode(form,event.target.value)});});
registerAppHandlerExtension("saveProjectSurvey", next => function(form){if(form.elements.surveyMode?.value!=='aggregate')return next(form);const fd=new FormData(form),project=findProject(fd.get('projectId')),read=aggregateLoadValues(form),psh=Number(fd.get('psh'));if(!project)return;if(read.error){toast(read.error,true);return}if(!Number.isFinite(psh)||psh<1||psh>8){toast('Enter peak sun hours between 1 and 8.',true);return}const params={...DEFAULT_SIZING_PARAMS,...(project.designParams||currentSizingDefaults())},load=read.value;project.type=String(fd.get('type')||project.type);project.psh=psh;project.surveyMode='aggregate';project.aggregateLoad=load;project.appliances=[];project.designParams=params;project.design=calculateAggregateDesignForCurrentForm(load,psh,params);project.design.installation=installationInputsFromForm(form);project.updated='Today';saveState('Total-load survey and system estimate updated. Existing invoice values were preserved.');closeModal();detailTab='survey';renderProjectModal(project)});

registerAppHandlerExtension("renderProjectModal", next => function(project){const result=next(project);if(!project||project.surveyMode!=='aggregate'||detailTab!=='survey')return result;const table=document.querySelector('.modal .detail-lines');if(table)table.innerHTML=`<tr><td><strong>Customer-supplied total load</strong></td><td>Energy · peak load · backup</td></tr><tr><td>Daily energy use</td><td>${project.aggregateLoad.dailyEnergyKwh} kWh/day</td></tr><tr><td>Peak load running together</td><td>${project.aggregateLoad.peakLoadKw} kW</td></tr><tr><td>Requested battery backup</td><td>${project.aggregateLoad.backupHours} hours</td></tr>`;document.querySelector('.modal .survey-totals')?.remove();if(table&&!document.querySelector('.modal .saved-calculation')){const params={...DEFAULT_SIZING_PARAMS,...(project.designParams||currentSizingDefaults())},load=project.aggregateLoad,design=project.design;table.insertAdjacentHTML('afterend',`<details class="calculation-details saved-calculation"><summary>View sizing formula and assumptions</summary><div class="calculation-params-readonly"><span>Inverter headroom ${params.inverterMarginPct}%</span><span>Battery usable ${params.batteryUsablePct}%</span><span>Solar performance ${params.pvPerformancePct}%</span><span>Peak sun hours ${project.psh||4.5}</span></div><div class="calculation-breakdown">${aggregateLoadBreakdownMarkup(design,project.psh||4.5,params,load)}</div></details>`) }return result});

function replaceAggregateCustomerSummary(container,load,design){const section=container?.querySelector('.invoice-spec-section');if(!section)return;section.outerHTML=`<section class="invoice-spec-section"><h3>Customer-supplied load estimate</h3><p>This design uses a combined load estimate supplied by the customer. It does not list individual appliances.</p><table class="invoice-spec-table"><tbody><tr><td>Total daily energy</td><td>${esc(load.dailyEnergyKwh)} kWh/day</td></tr><tr><td>Peak load running together</td><td>${esc(load.peakLoadKw)} kW</td></tr><tr><td>Requested battery backup</td><td>${esc(load.backupHours)} hours</td></tr><tr><td>Estimated battery</td><td>${esc(design?.battery??'—')} kWh</td></tr><tr><td>Estimated solar array</td><td>${esc(design?.pv??'—')} kW</td></tr></tbody></table></section>`}
registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){const result=next(data,error);if(error)return result;const project=data?.project;if(project?.surveyMode==='aggregate'&&project.aggregateLoad){const quoteCard=[...document.querySelectorAll('.customer-card')].find(card=>card.querySelector('h2')?.textContent==='Your quotation');replaceAggregateCustomerSummary(quoteCard,project.aggregateLoad,project.design)}for(const invoice of data?.invoices||[]){if(invoice.surveyMode!=='aggregate'||!invoice.aggregateLoad)continue;const card=[...document.querySelectorAll('.customer-card')].find(node=>node.querySelector('.customer-section-head h2')?.textContent===invoice.stage);replaceAggregateCustomerSummary(card,invoice.aggregateLoad,invoice.design)}return result});


function quoteLineFromCatalog(item,qty){return{catalogId:item.id,label:[item.brand,item.name,item.dimension].filter(Boolean).join(' ').trim(),qty,price:Number(item.price)||0,cost:Number(item.cost)||0}}

function installationMarkup(){return `<details class="installation-inputs"><summary>Installation and protection (optional)</summary><label class="form-field"><span>Inverter output phase</span><select name="acPhaseCount"><option value="">Not known yet</option><option value="1">Single phase</option><option value="3">Three phase</option></select><small>Used for preliminary protection suggestions.</small></label><details><summary>Advanced site measurements</summary><p>Leave unknown values blank. Verify cable protection, fault levels and SPD coordination before installation.</p><div class="form-grid"><label class="form-field"><span>Battery to inverter cable route (metres)</span><input name="batteryCableRunM" type="number" min="0.1" max="500" step="any" placeholder="Measure on site"></label><label class="form-field"><span>Solar array to inverter cable route (metres)</span><input name="pvCableRunM" type="number" min="0.1" max="500" step="any" placeholder="Measure on site"></label><label class="form-field"><span>AC input to inverter (metres)</span><input name="acInputCableRunM" type="number" min="0.1" max="500" step="any"></label><label class="form-field"><span>AC input voltage (V, line to line for three phase)</span><input name="acInputVoltageV" type="number" min="50" max="1000"></label><label class="form-field"><span>AC input phases</span><select name="acInputPhaseCount"><option value="">Confirm supply</option><option value="1">Single phase</option><option value="3">Three phase</option></select></label><label class="form-field"><span>AC output to distribution board (metres)</span><input name="acCableRunM" type="number" min="0.1" max="500" step="any" placeholder="Measure on site"></label><label class="form-field"><span>AC output voltage (V, line to line for three phase)</span><input name="acOutputVoltageV" type="number" min="50" max="1000" step="1" placeholder="e.g. 230"></label></div><small>For cable sizing, Sunwise also needs complete cable cross-section and approved ampacity data in Inventory. Breakers and cable choices remain preliminary and need installer review.</small>${protectionQuestions()}</details></details>`}
registerAppHandlerExtension('editProjectSurveyModal',next=>function(id){
  const result=next(id), form=document.getElementById('edit-project-survey-form');
  if(!form || form.querySelector('.installation-inputs'))return result;
  form.insertAdjacentHTML('beforeend',installationMarkup());
  const site=findProject(id)?.design?.installation||{};
  for(const input of form.querySelectorAll('.installation-inputs [name]')){
    const [,role,key]=input.name.split('-');
    input.value=(role?site.protection?.[role]?.[key]:site[input.name])??'';
  }
  return result;
});
function protectionQuestions() {
  const fields = {
    maxLoad:'Maximum circuit current (A)',fault:'Prospective short-circuit current (kA)',
    limit:'Maximum breaker allowed by equipment and derated cable (A)',poles:'Required breaker poles',
    maxV:'Maximum battery voltage (V)',mode:'SPD type',points:'Identical SPD locations',
    uc:'Minimum continuous voltage Uc / Ucpv (V)',up:'Maximum protection level Up (kV)',
    discharge:'Minimum nominal discharge In (kA per mode)',impulse:'Type 1+2 only · minimum Iimp (kA per mode)',layout:'SPD connection'
  };
  return '<p>Use the site design and equipment limits. Leave unknowns blank for review. Each group covers one circuit.</p>'+
    Object.entries(window.SunwiseQuoteReview.protectionFields).map(([role,keys])=>
      '<details><summary>'+({input:'AC input including charging and bypass',ac:'AC output',battery:'Battery DC',pv:'Combined solar DC'})[role]+' protection</summary><div class="form-grid">'+
      keys.map(key=>{
        const name='protection-'+role+'-'+key;
        const options=window.SunwiseCatalogSpecs.protectionOptions[key];
        const control=options?'<select name="'+name+'"><option value="">Choose</option>'+Object.entries(options).filter(([id])=>key!=='layout'||(role==='pv')===(Number(id)>=5)).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select>':
          '<input type="number" name="'+name+'" min="0.000001" step="any" max="100000">';
        return '<label class="form-field"><span>'+fields[key]+'</span>'+control+'</label>';
      }).join('')+'</div></details>').join('');
}
function protectionAnswers(form) {
  const answers={};
  for(const [role,keys] of Object.entries(window.SunwiseQuoteReview.protectionFields)){
    answers[role]=Object.fromEntries(keys.map(key=>[key,form.elements['protection-'+role+'-'+key]?.value]));
  }
  return window.SunwiseQuoteReview.cleanProtection(answers);
}
function accessoryQuoteLine(entry){
  const line=quoteLineFromCatalog(entry.item,entry.quantity), spec=entry.item.technicalSpecs||{};
  if(entry.item.category==='Breaker') line.label+=' · '+spec.ratedA+' A / '+spec.ratedVoltageV+' V / '+spec.poles+'P';
  if(entry.item.category==='SPD') line.label+=' · Type '+(Number(spec.mode)===12?'1+2':'2')+' / '+spec.uc+' V';
  if(entry.provisional) {
    line.label=[entry.item.brand,entry.item.name,entry.item.dimension].filter(Boolean).join(' ')+' (protection to verify)';
  }
  return {...line,role:entry.role,sizingBasis:entry.sizingBasis,reviewRequired:true,automaticAccessory:true};
}
function installationInputsFromForm(form){
  const readNumber=name=>{const raw=String(form?.elements[name]?.value||'').trim();if(!raw)return null;const value=Number(raw);return Number.isFinite(value)&&value>0?value:null};
  const acCableRunM=readNumber('acCableRunM'),acOutputVoltageV=readNumber('acOutputVoltageV');
  return{protection:protectionAnswers(form),acInputCableRunM:readNumber('acInputCableRunM'),acInputVoltageV:readNumber('acInputVoltageV'),acInputPhaseCount:readNumber('acInputPhaseCount'),batteryCableRunM:readNumber('batteryCableRunM'),pvCableRunM:readNumber('pvCableRunM'),acCableRunM,acOutputVoltageV,acPhaseCount:Number(form?.elements.acPhaseCount?.value)||null};
}

registerAppHandlerExtension('newProjectModal',next=>function(...args){
  const result=next(...args),form=document.getElementById('new-project-form'),preview=form?.querySelector('#sizing-preview');
  if(!form||!preview||form.querySelector('.installation-inputs'))return result;
  const host = form.querySelector('[data-survey-installation]');
  if (host) host.insertAdjacentHTML('beforeend', installationMarkup());
  else preview.insertAdjacentHTML('beforebegin',installationMarkup());
  return result;
});

registerAppHandlerExtension("quoteItems", next => function (design) {
  const form = document.getElementById('new-project-form');
  if (form) design.installation = installationInputsFromForm(form);
  const items = next(design), coreCategories = ['Inverter', 'Battery', 'Solar panel'];
  const plan = window.SunwiseQuoteReview.planCatalogEquipment(design, db.catalog);
  const lineCategory = line => {
    const product = db.catalog.find(item => item.id === line.catalogId)
      || db.catalog.find(item => coreCategories.includes(item.category) && String(line.label || '').startsWith(`${item.brand || ''} ${item.name || ''}`.trim()));
    return product ? inventoryGroup(product) : undefined;
  };
  for (const category of coreCategories) {
    const selection = plan.selected[category] || plan.estimates?.[category];
    if (selection) {
      for (let index = items.length - 1; index >= 0; index--) if (lineCategory(items[index]) === category) items.splice(index, 1);
      const line = quoteLineFromCatalog(selection.item, selection.quantity);
      line.sizingBasis = selection.sizingBasis;
      line.reviewRequired = true;
      items.push(line);
      continue;
    }
    const existing = items.find(line => lineCategory(line) === category);
    if (existing) {
      existing.sizingBasis = 'Fallback inventory match only: complete, compatible datasheet specifications are required for automatic electrical matching.';
      existing.reviewRequired = true;
    }
  }
  lastQuoteSizingWarnings.push(...(plan.warnings || []));
  for (const entry of plan.accessories || []) {
    const line = accessoryQuoteLine(entry);
    items.push(line);
  }
  return items;
});
let lastQuoteSizingWarnings=[];

registerAppHandlerExtension("createProject", next => function(form){const existing=new Set(db.projects.map(project=>project.id));lastQuoteSizingWarnings=[];next(form);const project=db.projects.find(entry=>!existing.has(entry.id));if(project&&lastQuoteSizingWarnings.length){project.quoteSizingWarnings=[...lastQuoteSizingWarnings];saveState()}});

registerAppHandlerExtension("saveEditedQuote", next => function(form){const id=new FormData(form).get('projectId'),project=findProject(id),metadata=new Map([...(project?.items||[]),...(form._automaticLines||[])].filter(item=>item.reviewRequired&&item.catalogId).map(item=>[item.catalogId,{sizingBasis:item.sizingBasis,reviewRequired:true,automaticAccessory:item.automaticAccessory,role:item.role}]));next(form);if(!project||!metadata.size)return;for(const item of project.items){const saved=metadata.get(item.catalogId);if(saved)Object.assign(item,saved)}saveState();renderProjectModal(project)});

registerAppHandlerExtension("renderProjectModal", next => function(project){const result=next(project);if(!portalMode&&Array.isArray(project?.items)){const lines=project.items.filter(item=>item.reviewRequired&&item.sizingBasis),warnings=Array.isArray(project.quoteSizingWarnings)?project.quoteSizingWarnings:[],table=document.querySelector('.modal .detail-lines');if((lines.length||warnings.length)&&table)table.insertAdjacentHTML('afterend',`<div class="notice quote-sizing-review"><strong>Installer sizing review required</strong><br>${[...lines.map(item=>`${esc(item.label)}: ${esc(item.sizingBasis)}`),...warnings.map(esc)].join('<br>')}<br>These are preliminary selections. Confirm panel string design and all site conditions before issuing the final design. If an item has no compatible inventory match, update its ratings or add it manually.</div>`)}return result});

const onboardingSteps=[
  {selector:'#app-content .page-head',title:'Your workspace',text:'This dashboard gives you a quick view of projects, quotes, payments, and customers.'},
  {selector:'#app-content .quick-action [data-action="new-project"]',title:'Start with a survey',text:'Create a project, then enter either each appliance or the customer’s combined daily energy and peak load.'},
  {selector:'.nav-item[data-view="projects"]',title:'Keep projects organized',text:'Open a project to review its survey, adjust the quote, share the customer link, and track installation.'},
  {selector:'.nav-item[data-view="catalog"]',title:'Set up your inventory',text:'Add inverter, battery, panels, cables, and other inventory items with your selling prices and warranties.'},
  {selector:'.nav-item[data-view="billing"]',title:'Manage invoices',text:'Create full or staged invoices, record payments, and print customer copies.'},
  {selector:'#sidebar .help-card',title:'Share and follow up',text:'Send the project’s private customer link. Customers can review the quote, message you, and follow progress.'}
];
function startGuidedTour(kind='installer',stepIndex=0){const key=kind==='customer'?`sunwise:guide:customer:${location.pathname.split('/').pop()}`:`sunwise:guide:installer:${activeInstaller?.email||'workspace'}`;const steps=kind==='customer'?[
  {selector:'.customer-hero',title:'Your project at a glance',text:'Check the project status and the recommended system summary here.'},
  {selector:'.customer-card .invoice-spec-section',title:'Review the quote or invoice',text:'Look over the inventory items, system details, and component warranties before you respond.'},
  {selector:'#customer-message-form',title:'Stay in touch',text:'Message your installer here. Use the progress updates on this page to follow the work.'}
]:onboardingSteps;const available=steps.filter(step=>document.querySelector(step.selector));if(!available.length)return;let index=Math.min(stepIndex,available.length-1);document.querySelector('#sunwise-guide')?.remove();document.querySelector('.sunwise-guide-layer')?.remove();document.querySelector('.sunwise-tour-spotlight')?.classList.remove('sunwise-tour-spotlight');const overlay=document.createElement('div');overlay.id='sunwise-guide';overlay.className='sunwise-guide-backdrop';overlay.setAttribute('aria-hidden','true');const layer=document.createElement('div');layer.className='sunwise-guide-layer';layer.innerHTML='<section class="sunwise-guide-card" role="dialog" aria-modal="true" aria-live="polite"><div class="sunwise-guide-progress"></div><button type="button" class="sunwise-guide-close" aria-label="Close guide">×</button><p class="eyebrow">QUICK GUIDE</p><h2></h2><p class="sunwise-guide-copy"></p><div class="sunwise-guide-actions"><button type="button" class="button-quiet sunwise-guide-skip">Skip guide</button><div><button type="button" class="button-quiet sunwise-guide-back">Back</button><button type="button" class="button-primary sunwise-guide-next">Next</button></div></div></section>';document.body.append(overlay,layer);const card=layer.querySelector('.sunwise-guide-card'),title=card.querySelector('h2'),copy=card.querySelector('.sunwise-guide-copy'),progress=card.querySelector('.sunwise-guide-progress'),back=card.querySelector('.sunwise-guide-back'),next=card.querySelector('.sunwise-guide-next');const finish=()=>{localStorage.setItem(key,'done');overlay.remove();layer.remove();document.querySelector('.sunwise-tour-spotlight')?.classList.remove('sunwise-tour-spotlight')};const show=()=>{document.querySelector('.sunwise-tour-spotlight')?.classList.remove('sunwise-tour-spotlight');const step=available[index],target=document.querySelector(step.selector);if(target){target.scrollIntoView({block:'center',behavior:'smooth'});target.classList.add('sunwise-tour-spotlight')}progress.textContent=`Step ${index+1} of ${available.length}`;title.textContent=step.title;copy.textContent=step.text;back.disabled=index===0;next.textContent=index===available.length-1?'Done':'Next';next.focus()};back.addEventListener('click',()=>{if(index>0){index--;show()}});next.addEventListener('click',()=>{if(index<available.length-1){index++;show()}else finish()});card.querySelector('.sunwise-guide-skip').addEventListener('click',finish);card.querySelector('.sunwise-guide-close').addEventListener('click',finish);show()}
function maybeStartInstallerGuide(){if(portalMode||document.body.classList.contains('auth-pending')||!activeInstaller||currentView!=='home'||document.querySelector('#sunwise-guide, #modal-root .modal'))return;const key=`sunwise:guide:installer:${activeInstaller.email||'workspace'}`;if(localStorage.getItem(key))return;startGuidedTour('installer')}
function installGuideLaunchers(){const link=document.querySelector('#sidebar .help-card .text-button');if(link){link.textContent='Take the quick guide →';link.type='button';link.dataset.action='start-guide';if(link.dataset.guideBound!=='true'){link.dataset.guideBound='true';link.addEventListener('click',event=>{event.preventDefault();startGuidedTour('installer')})}}const top=document.querySelector('.customer-top');if(top&&!top.querySelector('.customer-tour-launch'))top.insertAdjacentHTML('beforeend','<button type="button" class="customer-tour-launch">Quick guide</button>')}
installGuideLaunchers();
document.addEventListener('click',event=>{if(event.target.closest('.customer-tour-launch'))startGuidedTour('customer')});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.querySelector('#sunwise-guide'))document.querySelector('.sunwise-guide-close')?.click()});
let guideCheckCount=0;const guideCheck=setInterval(()=>{installGuideLaunchers();maybeStartInstallerGuide();if(activeInstaller||portalMode||++guideCheckCount>30)clearInterval(guideCheck)},500);
registerAppHandlerExtension("renderCustomerPortal", next => function(data,error=''){const result=next(data,error);if(!error&&data?.project){installGuideLaunchers();const key=`sunwise:guide:customer:${location.pathname.split('/').pop()}`;if(!localStorage.getItem(key)&&!document.querySelector('#sunwise-guide'))setTimeout(()=>startGuidedTour('customer'),350)}return result});
document.addEventListener('change',event=>{const form=event.target.closest('#new-project-form,#edit-project-survey-form');if(!form||event.target.name!=='surveyMode')return;setSurveyInputMode(form,event.target.value);if(form.id==='new-project-form')updateSizing()});
document.addEventListener('input',event=>{if(event.target.matches('#new-project-form [data-aggregate-input]'))updateSizing()});


registerAppHandlerExtension("quoteItems", next => function (design) {
  const items = next(design), findItem = line => db.catalog.find(item => item.id === line.catalogId)
    || db.catalog.find(item => ['Inverter', 'Solar panel'].includes(item.category) && String(line.label || '').startsWith([item.brand, item.name].filter(Boolean).join(' ')));
  const inverterLine = items.find(line => findItem(line)?.category === 'Inverter'), panelLine = items.find(line => findItem(line)?.category === 'Solar panel');
  const inverter = inverterLine && findItem(inverterLine), panel = panelLine && findItem(panelLine);
  if (!inverter || !panel || !panelLine || panelLine.sizingBasis?.startsWith('Preliminary shared-engine layout:')) return items;
  const plan = window.SunwiseQuoteReview.recommendPanelQuantity(panel, inverter, design.pv), current = Math.max(1, Number(panelLine.qty) || 1);
  if (plan && plan.quantity > current) {
    panelLine.qty = plan.quantity;
    panelLine.sizingBasis = `Fallback panel quantity increased to ${plan.quantity} so the array can meet the estimated ${design.pv} kW and form ${plan.strings} string(s) of ${plan.modulesPerString} modules within the recorded STC MPPT window.`;
    panelLine.reviewRequired = true;
  }
  return items;
});


registerAppHandlerExtension("createProject", next => function(form){const before=new Set(db.projects.map(project=>project.id));next(form);const project=db.projects.find(entry=>!before.has(entry.id));if(project){project.electricalReview=window.SunwiseQuoteReview.reviewQuote(db.catalog,project.items,project.design);saveState()}});

registerAppHandlerExtension("saveEditedQuote", next => function(form){const id=new FormData(form).get('projectId'),project=findProject(id);next(form);if(project){delete project.quoteReviewStamp;project.electricalReview=window.SunwiseQuoteReview.reviewQuote(db.catalog,project.items,project.design);saveState();if(detailProjectId===project.id)renderProjectModal(project)}});

registerAppHandlerExtension("renderProjectModal", next => function (project) {
  const result = next(project);
  if (portalMode || detailTab !== 'overview' || !project || !Array.isArray(project.items)) return result;
  const review = window.SunwiseQuoteReview.reviewQuote(db.catalog, project.items, project.design);
  const warnings = [...review.warnings, ...(Array.isArray(project.catalogSizingPlan?.warnings) ? project.catalogSizingPlan.warnings : [])];
  for (const [category, expected] of Object.entries(project.catalogSizingPlan?.selected || {})) {
    const actual = project.items.find(line => db.catalog.find(item => item.id === line.catalogId)?.category === category);
    if (actual && actual.catalogId !== expected.catalogId) warnings.push(`The saved ${category.toLowerCase()} line differs from the server-recomputed catalog recommendation; review the substitution before issue.`);
    if (actual && Number(actual.qty) < Number(expected.quantity)) warnings.push(`The saved ${category.toLowerCase()} quantity is below the server-recomputed recommendation; confirm the revised design before issue.`);
  }
  for (const expected of project.catalogSizingPlan?.accessories || []) {
    const actual = project.items.find(line => line.catalogId === expected.catalogId);
    if (!actual) warnings.push(`The automatically selected ${db.catalog.find(item => item.id === expected.catalogId)?.name || 'accessory'} is missing from the saved quote.`);
    else if (Number(actual.qty) < Number(expected.quantity)) warnings.push(`The saved quantity for ${actual.label || 'an automatic accessory'} is below the recalculated cable or protection requirement.`);
  }
  const uniqueWarnings = [...new Set(warnings)];
  const canAcknowledge = apiMode && !review.hardStops.length
    && project.items.some(item => item.qty > 0 && item.price > 0)
    && !project.items.some(item => item.pricePending);
  const acknowledgement = canAcknowledge ? `<div class="quote-review-approval">
    <p>Confirm this revision after checking component compatibility, availability and protection. Edits may require a new review.</p>
    <button type="button" class="button-secondary" data-action="acknowledge-quote-review" data-id="${esc(project.id)}">Confirm installer review</button>
  </div>` : '';
  if (!uniqueWarnings.length) return result;

  const host = document.querySelector('.modal .detail-cards') || document.querySelector('.modal .portal-hero');
  if (!host) return result;
  const locked = activeInvoices().some(invoice => invoice.projectId === project.id);
  const notes = uniqueWarnings.map(warning => {
    const target = reviewDestination(warning, project, locked);
    return `<li>${esc(warning)}<button type="button" class="button-secondary" data-check-target="${target.kind}" data-check-id="${esc(target.id)}">${esc(target.label)} →</button></li>`;
  }).join('');
  host.insertAdjacentHTML('afterend', `<section class="notice quote-sizing-review" aria-label="Electrical design review">
    <strong>Electrical design review</strong>
    <details><summary>${uniqueWarnings.length} ${uniqueWarnings.length === 1 ? 'check needs' : 'checks need'} attention</summary>
    <ol>${notes}</ol><p>Verify the design against manufacturer ratings and site conditions before installation.</p></details>${acknowledgement}</section>`);
  return result;
});
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action="acknowledge-quote-review"]');
  if (!button || portalMode || !apiMode) return;
  button.disabled = true;
  try {
    if (await syncQueue === false || syncFailed) throw new Error('Save the current quote before confirming your review.');
    const response = await fetch('/api/projects/' + encodeURIComponent(button.dataset.id) + '/quote-review', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: apiVersion })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Sunwise could not confirm the review.');
    apiVersion = result.version;
    const project = findProject(button.dataset.id);
    if (project) project.quoteReviewStamp = result.quoteReviewStamp;
    toast('Installer review confirmed for this quote.');
  } catch (error) {
    if (button.isConnected) button.disabled = false;
    toast(error.message || 'Sunwise could not confirm the review.', true);
  }
});
function reviewDestination(warning, project, locked) {
  const linked = db.catalog.find(item => project.items.some(line => line.catalogId === item.id)
    && warning.startsWith(item.category + ' · ' + item.name + ':'));
  if (linked) return {kind:'specs', id:linked.id, label:'Edit ' + linked.category.toLowerCase() + ' details'};
  if (locked || /no (?:complete )?in-stock|no compatible|inventory lacks/i.test(warning))
    return {kind:'inventory', id:project.id, label:'Review inventory'};
  if (/cable run|route|site detail|site measurement|fault level|ac voltage|phase count|protection inputs/i.test(warning))
    return {kind:'site', id:project.id, label:'Edit installation details'};
  if (/protection|breaker|accessor|cable|surge protector/i.test(warning))
    return {kind:'parts', id:project.id, label:'Review accessories'};
  return {kind:'quote', id:project.id, label:'Edit quotation'};
}
document.addEventListener('click', event => {
  const button = event.target.closest('.quote-sizing-review [data-check-target]');
  if (!button || portalMode) return;
  const {checkTarget:kind, checkId:id} = button.dataset;
  if (kind === 'inventory') { closeModal(); setView('catalog'); return; }
  if (kind === 'specs') {
    if (!db.catalog.some(item => item.id === id)) return;
    addEquipmentModal(id);
  } else {
    const project = findProject(id);
    if (!project || activeInvoices().some(invoice=>invoice.projectId===id)) return;
    if (kind === 'parts') { document.querySelector('#modal-root .quote-edit-toolbar [data-accessories]')?.click(); return; }
    if (kind === 'quote') { editQuoteModal(id); return; }
    editProjectSurveyModal(id);
  }
  const detail = document.querySelector(kind === 'specs' ? '#equipment-form .equipment-technical-specs' : '#edit-project-survey-form .installation-inputs');
  if (detail) {
    detail.open = true;
    detail.querySelector('summary')?.focus();
    detail.scrollIntoView({block:'start'});
  }
});


function isActivePlanProject(project){const status=String(project?.status||'').trim().toLowerCase(),stage=String(project?.installationProgress?.stage||'').trim().toLowerCase();return !['commissioned','completed','closed','cancelled','canceled'].includes(status)&&stage!=='completed'}
function currentProjectQuota(){const plan=activeInstaller?.plan||'free',limit=activeInstaller?.projectQuota?.limit;return{plan,limit:Number.isFinite(limit)?limit:null,available:activeInstaller?.projectQuota?.available!==false,active:db.projects.filter(isActivePlanProject).length}}
registerAppHandlerExtension('createProject',next=>function(...args){if(apiMode){const quota=currentProjectQuota();if(!quota.available){toast('Your account plan could not be verified. Contact support before creating another project.',true);return false}if(quota.limit!==null&&quota.active>=quota.limit){toast(`Your ${quota.plan} plan allows up to ${quota.limit} active projects. Complete or close a project before creating another.`,true);return false}}return next(...args)});
registerAppHandlerExtension('newProjectModal',next=>function(...args){const result=next(...args);if(!apiMode)return result;const quota=currentProjectQuota(),form=document.getElementById('new-project-form'),button=document.querySelector('#modal-root button[form="new-project-form"]');if(!form)return result;const unavailable=!quota.available,atLimit=quota.limit!==null&&quota.active>=quota.limit,message=unavailable?'Your account plan could not be verified. Contact support before creating another project.':atLimit?`Your ${quota.plan} plan has reached its ${quota.limit}-project active limit. Complete or close a project to start another.`:quota.limit===null?`${quota.plan} plan · ${quota.active} active projects.`:`${quota.active} of ${quota.limit} active projects used on your ${quota.plan} plan.`;form.insertAdjacentHTML('afterbegin',`<p class="notice project-quota-notice" id="project-quota-notice">${esc(message)}</p>`);if(button){button.disabled=unavailable||atLimit;if(unavailable)button.title='The account plan must be verified before creating another project.';else if(atLimit)button.title='Complete or close an active project to create another.';if(button.disabled)button.setAttribute('aria-describedby','project-quota-notice')}return result});

function quoteKind(item) {
  if (!item) return '';
  const text = [item.name,item.category,item.dimension,item.spec].join(' ').toLowerCase().replace(/[-_]/g,' ');
  const circuit = Number(item.technicalSpecs?.circuit);
  if (/\bend\s*clamp/.test(text)) return 'End clamp';
  if (/\bmid(?:dle)?\s*clamp/.test(text)) return 'Mid clamp';
  if (/\b(screws?|pegs?)\b/.test(text)) return 'Screws and pegs';
  if (/\bmc\s*4\b/.test(text)) return 'MC4';
  if (/trunking/.test(text)) return 'Trunking pipe';
  if (/fuse[d ]*breaker/.test(String(item.name).toLowerCase()) || /^fuse breaker$/i.test(item.category)) return 'Fuse breaker';
  if (/\bfuses?\b/.test(text)) return 'Fuse';
  if (/\bavs\b|automatic voltage switch/.test(text)) return 'AVS';
  if (/protection box|enclosure|distribution box/.test(text)) return 'Protection box';
  const side = circuit===1?'AC':[2,3].includes(circuit)?'DC':/\bac\b/.test(text)?'AC':/\b(dc|pv|battery|solar)\b/.test(text)?'DC':'';
  if (side && /\bspd\b|surge protec/.test(text)) return side+' SPD';
  if (side && /breaker/.test(text)) return side+' breaker';
  return '';
}
function inventoryGroup(item) {
  const kind=quoteKind(item);
  if (kind) return quoteSections.Accessories.includes(kind)?'Accessories':'Protection';
  const category=legacyEquipmentCategoryMap[item.category]||item.category;
  if (/^(breaker|spd|protection|fuse)$/i.test(category)) return 'Protection';
  if (/^(connector|mounting hardware|balance of systems.*|accessories)$/i.test(category)) return 'Accessories';
  if (/^(battery charger|solar light|solar fan|solar pump)$/i.test(category)) return category;
  return equipmentTechnicalCategory(category);
}
function quoteInventoryNotice() {
  const hasDrafts = db.catalog.some(item => item.supplierImportOnly === true);
  const hasQuoteItems = db.catalog.some(item => item.supplierImportOnly !== true);
  if (!hasDrafts && hasQuoteItems) return "";
  if (!hasDrafts) return '<div class="notice">Your inventory has no components yet. Add one in My inventory or enter a custom line here.</div>';
  return '<div class="notice">Choose a category, then a component. Supplier estimates use your selling price. Confirm the model and stock before sharing.</div>';
}

function quoteGroup(item) {
  return inventoryGroup(item) || "Other";
}

function quoteCandidates() {
  return db.catalog.filter(item => item.supplierImportOnly !== true || Number(item.price) > 0);
}

function quotePicker(chosen) {
  const groups = new Map();
  for (const item of quoteCandidates()) {
    const group = quoteGroup(item);
    groups.set(group, (groups.get(group) || 0) + 1);
  }
  const current = chosen && quoteGroup(chosen);
  const category = groups.has(current) ? current : "";
  const options = [...groups.keys()].sort((a,b) => a.localeCompare(b)).map(group =>
    `<option value="${esc(group)}" ${group === category ? "selected" : ""}>${esc(group)} (${groups.get(group)})</option>`).join("");
  return `<label><span>Category</span><select name="quote-filter">
    <option value="">Choose category</option>${options}<option value="__custom">Custom line item</option>
    </select></label>
    <label><span>Component</span><select name="quote-product" ${category ? "" : "disabled"}>
      ${quoteOptions(category, chosen, chosen?.supplierImportOnly ? "Supplier estimate · confirm stock" : "Choose component")}
    </select></label>`;
}

function quoteOptions(group, chosen, prompt) {
  const items = quoteCandidates().filter(item => quoteGroup(item) === group)
    .sort((a,b) => variantLabel(a).localeCompare(variantLabel(b), "en", {numeric:true}));
  const selected = chosen && !chosen.supplierImportOnly ? chosen.id : "";
  const kept = selected && !items.some(item => item.id === selected);
  const options = [`<option value="${kept ? esc(selected) : ""}" disabled ${kept || !selected ? "selected" : ""}>${kept ? "Keep current component" : prompt}</option>`];
  for (const estimate of [false,true]) {
    const rows = items.filter(item => (item.supplierImportOnly === true) === estimate);
    if (!rows.length) continue;
    options.push(`<optgroup label="${estimate ? "Supplier estimates" : "Inventory"}">`);
    for (const item of rows) {
      const value = estimate ? supplierEstimatePrefix + item.id : item.id;
      options.push(`<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(variantLabel(item))}</option>`);
    }
    options.push("</optgroup>");
  }
  return options.join("");
}

function filterQuoteProducts(filter) {
  const select = filter.closest(".quote-edit-row").querySelector("[name=quote-product]");
  const custom = filter.value === "__custom";
  const current = custom ? null : db.catalog.find(item => item.id === select.value);
  select.innerHTML = quoteOptions(filter.value, current, custom ? "Custom line item" : "Choose component");
  select.disabled = !filter.value || custom;
  if (custom) handleQuoteProductChange(select);
}
function variantLabel(item){
  const s=item.technicalSpecs||{};
  return [item.brand,item.name,item.dimension,item.spec,s.ratedA && s.ratedA+' A',s.ratedVoltageV && s.ratedVoltageV+' V',s.poles && s.poles+'P',s.uc && s.uc+' V',s.mode && (Number(s.mode)===12?'Type 1+2':'Type 2'),[item.capacity,item.unit].filter(Boolean).join(' '),money(item.price),item.stock==='Low stock'?'Low stock':''].filter(Boolean).join(' · ');
}
function reviewQuoteParts(items, done, action, startAtSummary = false) {
  if(document.getElementById('quote-accessories'))return;
  const dialog=document.createElement('dialog');
  dialog.id='quote-accessories';
  dialog.setAttribute('aria-labelledby','accessory-heading');
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const families=Object.entries(quoteSections).flatMap(([section,names])=>names.map(name=>({section,name,variants:db.catalog.filter(item=>quoteKind(item)===name && ['In stock','Low stock'].includes(item.stock))})));
  const selected=items.map(line=>({...line}));
  const product=line=>db.catalog.find(item=>item.id===line.catalogId);
  const kind=line=>quoteKind(product(line));
  const missing=families.filter(group=>!group.variants.length&&!selected.some(line=>kind(line)===group.name));
  for(const group of missing)families.splice(families.indexOf(group),1);
  const total=()=>money(projectTotal({items:selected}));
  let step=startAtSummary ? families.length : 0;
  function show(){
    const current=families[step];
    const summary=selected.map(line=>'<p>'+esc(String(line.qty))+' × '+esc(line.label)+' · '+money(line.qty*line.price)+'</p>').join('');
    const heading=current?current.name:'Review quotation';
    dialog.innerHTML='<form><header><strong>'+ (current?current.section+' · '+(step+1)+' of '+families.length:'Quote draft')+'</strong><button type="button" id="sunwise-cancel" class="button-quiet" aria-label="Return without saving">×</button></header><progress max="'+(families.length+1)+'" value="'+(step+1)+'"></progress><h2 id="accessory-heading">'+heading+'</h2><details '+(!current?'open':'')+'><summary>Quotation · '+total()+'</summary>'+summary+'</details><section></section><footer><button id="sunwise-back" type="button" class="button-quiet" '+(!step?'disabled':'')+'>Back</button><button id="sunwise-skip" type="button" class="button-secondary">Skip</button><button type="submit" class="button-primary">'+(current?'Next':action)+'</button></footer></form>';
    const form=dialog.querySelector('form'), host=form.querySelector('section'), skip=form.querySelector('#sunwise-skip');
    form.querySelector('#sunwise-cancel').onclick=()=>dialog.close();
    form.querySelector('#sunwise-back').onclick=()=>{step--;show()};
    if(!current){
      skip.remove();
      if (startAtSummary) {
        const back = form.querySelector('#sunwise-back');
        back.hidden = true;
        if (families.length) {
          const review = document.createElement('button');
          review.type = 'button';
          review.className = 'button-secondary';
          review.textContent = 'Review accessories';
          review.onclick = () => { step = 0; show(); };
          back.after(review);
        }
        host.insertAdjacentHTML('beforeend', '<p>Check all required equipment, protection and prices before sharing this quote.</p>');
      }
      for(const section of Object.keys(quoteSections)){
        const absent=missing.filter(row=>row.section===section).map(row=>row.name);
        if(absent.length)host.innerHTML+='<p>'+section+' unavailable in stock · '+absent.join(', ')+'</p>';
      }
      const free=selected.filter(line=>!(Number(line.price)>0));
      if(free.length)host.innerHTML+='<p class="notice">No selling price for '+free.map(line=>esc(line.label)).join(', ')+'. These items add ₦0 to the total.</p>';
      const omitted=families.filter(group=>!selected.some(line=>kind(line)===group.name));
      if(omitted.length)host.innerHTML+='<p>Skipped · '+omitted.map(group=>group.name).join(', ')+'</p>';
      form.onsubmit=e=>{e.preventDefault();dialog.close();done(selected)};
    }else{
      const rows=selected.filter(line=>kind(line)===current.name);
      const available=current.variants.slice();
      for(const line of rows)if(!available.includes(product(line)))available.push(product(line));
      host.innerHTML='<p>Enter a quantity for each size or type you need. Leave the others blank.</p>';
      if(current.section==='Protection')host.innerHTML+='<p>Confirm circuit ratings and compatibility before using a manual selection.</p>';
      if(!available.length)host.innerHTML+='<p>No matching items in stock. This item will be skipped.</p>';
      for(const item of available){
        const existing=rows.filter(line=>line.catalogId===item.id);
        for(const line of existing.length?existing:[null]){
          const label=document.createElement('label');
          label.className='form-field';
          label.innerHTML='<span>'+esc(variantLabel(item))+(line?' · Already in quote':'')+'</span><input aria-label="'+esc(current.name)+' quantity" type="number" min="0" step="1" placeholder="Quantity · leave blank to skip">';
          const input=label.querySelector('input');
          input.value=line?.qty??'';
          input.oninput=()=>{
            if(!input.validity.valid)return;
            const qty=Number(input.value);
            let entry=input._entry;
            if(!qty && entry){selected.splice(selected.indexOf(entry),1);input._entry=null}
            if(qty && !entry){
              entry=line||{...quoteLineFromCatalog(item,qty),category:item.category,warrantyYears:item.warrantyYears,label:[item.brand,item.name,item.dimension,item.spec,item.technicalSpecs?.ratedA && item.technicalSpecs.ratedA+' A',item.technicalSpecs?.uc && item.technicalSpecs.uc+' V'].filter(Boolean).join(' ')};
              input._entry=entry;selected.push(entry);
            }
            if(qty)entry.qty=qty;
            form.querySelector('details').innerHTML='<summary>Quotation · '+total()+'</summary>'+selected.map(row=>'<p>'+esc(String(row.qty))+' × '+esc(row.label)+' · '+money(row.qty*row.price)+'</p>').join('');
          };
          input._entry=line;
          host.append(label);
        }
      }
      skip.textContent=rows.length?'Remove & skip':'Skip';
      skip.onclick=()=>{for(let i=selected.length-1;i>=0;i--)if(kind(selected[i])===current.name)selected.splice(i,1);step++;show()};
      form.onsubmit=e=>{e.preventDefault();step++;show()};
    }
    dialog.scrollTop=0;
    const title=dialog.querySelector('h2');title.tabIndex=-1;if(dialog.open)title.focus();
  }
  show();
  dialog.showModal();
}

const surveySteps = ['site', 'loads', 'review'];

function showSurveyStep(form, step, focus = true) {
  const index = surveySteps.indexOf(step);
  if (index < 0) return;
  form.dataset.surveyStep = step;
  for (const panel of form.querySelectorAll('[data-survey-panel]')) panel.hidden = panel.dataset.surveyPanel !== step;
  const modal = form.closest('.modal');
  if (!modal) return;
  for (const indicator of form.querySelectorAll('[data-survey-indicator]')) {
    if (indicator.dataset.surveyIndicator === step) indicator.setAttribute('aria-current', 'step');
    else indicator.removeAttribute('aria-current');
  }
  const next = modal.querySelector('[data-survey-next]');
  const previous = modal.querySelector('[data-survey-back]');
  const cancel = modal.querySelector('.modal-foot [data-action="close-modal"]');
  const submit = modal.querySelector('button[form="new-project-form"]');
  next.hidden = step === 'review';
  next.textContent = step === 'site' ? 'Continue to loads' : 'Review sizing';
  previous.hidden = step === 'site';
  cancel.hidden = step !== 'site';
  submit.hidden = step !== 'review';
  if (step === 'review') updateSizing();
  if (focus) {
    const heading = form.querySelector('[data-survey-panel="' + step + '"] h3');
    heading?.focus({ preventScroll: true });
    modal.querySelector('.modal-body').scrollTop = 0;
  }
}

function advanceSurvey(form) {
  const step = form.dataset.surveyStep;
  const panel = form.querySelector('[data-survey-panel="' + step + '"]');
  const invalid = [...(panel?.querySelectorAll('input, select, textarea') || [])].find(field => field.willValidate && !field.validity.valid);
  if (invalid) {
    const details = invalid.closest('details');
    if (details) details.open = true;
    return invalid.reportValidity();
  }
  if (step === 'loads') {
    const rows = form.querySelectorAll('.appliance-item');
    const incomplete = [...rows].some(row => {
      const field = name => row.querySelector('[name="appliance-' + name + '"]').value.trim();
      const name = field('name'), watts = field('watts'), hours = field('hours');
      return Boolean((name || watts || hours || Number(field('backup'))) && (!name || !watts || !hours));
    });
    const error = isAggregateSurvey(form) ? aggregateLoadValues(form).error
      : incomplete ? 'Enter a name, wattage and daily use for each appliance you started.'
        : !readAppliances().length && 'Add at least one appliance.';
    if (error) return toast(error, true);
  }
  showSurveyStep(form, surveySteps[surveySteps.indexOf(step) + 1]);
}

document.addEventListener('click', event => {
  const button = event.target.closest('#survey-next-step, #survey-back-step');
  if (!button) return;
  const form = button.closest('.modal')?.querySelector('#new-project-form');
  if (!form) return;
  if (button.hasAttribute('data-survey-next')) advanceSurvey(form);
  else showSurveyStep(form, surveySteps[surveySteps.indexOf(form.dataset.surveyStep) - 1]);
});

function prepareSurveyQuote(form, proceed){
  if (form.dataset.surveyStep && form.dataset.surveyStep !== 'review') return advanceSurvey(form);
  const invalid = [...form.elements].find(field => field.willValidate && !field.validity.valid);
  const panel = invalid?.closest('[data-survey-panel]');
  if (panel?.hidden) showSurveyStep(form, panel.dataset.surveyPanel);
  const details = invalid?.closest('details');
  if (details) details.open = true;
  if(!form.reportValidity())return;
  delete form._reviewedQuote;
  try{
    const params=sizingParamsFromForm(form), psh=Number(form.elements.psh.value)||4.5;
    const aggregate=isAggregateSurvey(form), load=aggregate?aggregateLoadValues(form):null;
    if(load?.error)return toast(load.error,true);
    const apps=aggregate?null:readAppliances();
    if(!aggregate&&!apps.length)return toast('Add at least one appliance.',true);
    const design=aggregate?calculateAggregateDesignForCurrentForm(load.value,psh,params):calculateDesignForCurrentForm(apps,psh,params);
    lastQuoteSizingWarnings=[];
    const items=quoteItems(design);
    reviewQuoteParts(items,lines=>{
      if(!form.isConnected)return;
      form._reviewedQuote=lines;
      proceed();
    },'Save project and quote', true);
  }catch(error){toast(window.SunwiseSurveyEngineering?.friendlySizingError?.(error,form)||error.message,true)}
}
registerAppHandlerExtension('quoteItems',next=>function(design){
  const items=next(design);
  return document.getElementById('new-project-form')?._reviewedQuote||items;
});
registerAppHandlerExtension('saveEditedQuote',next=>function(form){
  if(form._partsReviewed)return next(form);
  const lines=[...form.querySelectorAll('.quote-edit-row')].map(row=>{
    const value=key=>row.querySelector('[name="quote-'+key+'"]')?.value;
    return {label:value('label'),qty:Number(value('qty')),price:Number(value('price')),cost:Number(value('cost')),catalogId:value('product'),category:value('category'),warrantyYears:value('warranty')||null};
  });
  reviewQuoteParts(lines,items=>{
    if(!form.isConnected)return;
    form.querySelector('.quote-edit-lines').innerHTML=items.map(quoteEditRow).join('');
    updateQuoteEditor();
    if(form.reportValidity())next(form);
  },'Save revised quotation', true);
});
registerAppHandlerExtension('renderProjectModal', next => function(project) {
  const result = next(project);
  const edit = document.querySelector('#modal-root [data-action="edit-quote"]');
  if (edit && !portalMode && !activeInvoices().some(i=>i.projectId===project.id) && !edit.parentElement.querySelector('[data-accessories]')) {
    const button = document.createElement('button');
    button.type='button';
    button.className='button-secondary';
    button.dataset.accessories=project.id;
    button.textContent='Accessories & protection';
    edit.before(button);
    const recalc=document.createElement('button');
    recalc.type='button';
    recalc.className='button-secondary';
    recalc.textContent='Review protection';
    recalc.dataset.reviewProtection=project.id;
    edit.before(recalc);
  }
  return result;
});
function reviewProjectProtection(p) {
  const inverterLine = p.items.find(line => {
    const item = db.catalog.find(product => product.id === line.catalogId);
    return item?.category === 'Inverter' || /\binverter\b/i.test(line.label || '');
  });
  const inverter = inverterLine && (db.catalog.find(item => item.id === inverterLine.catalogId)
    || db.catalog.find(item => item.category === 'Inverter' &&
      String(inverterLine.label || '').startsWith([item.brand,item.name].filter(Boolean).join(' '))));
  const site = p.design.installation || {};
  if (![1,3].includes(Number(site.acPhaseCount))) {
    const name = String(inverter?.name || inverterLine?.label || '');
    const phase = /\b(?:three|3)[ -]?phase\b/i.test(name) ? 3 : /\b(?:single|one|1)[ -]?phase\b/i.test(name) ? 1 : '';
    showModal('Inverter phase', 'Choose the output phase for preliminary protection suggestions.',
      '<form id="protection-phase-form"><label class="form-field"><span>Inverter output</span><select name="phase" required><option value="">Choose phase</option><option value="1" '+(phase===1?'selected':'')+'>Single phase</option><option value="3" '+(phase===3?'selected':'')+'>Three phase</option></select></label><p>Detailed site measurements are optional for a draft. Verify protection ratings and coordination before installation.</p></form>',
      '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="protection-phase-form">Find suggestions</button>');
    const form = document.getElementById('protection-phase-form');
    form?.addEventListener('submit', async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      p.design.installation = { ...site, acPhaseCount: Number(form.elements.phase.value) };
      if (await saveState('Inverter phase saved.')) reviewProjectProtection(p);
    });
    return;
  }
  const plan = window.SunwiseQuoteReview.planCatalogEquipment(p.design, db.catalog,
    inverter ? { ProtectionInverter: inverter.id } : {});
  const candidates = plan.accessories || [];
  const kept = p.items.filter(line => !line.automaticAccessory || !candidates.some(row =>
    line.role && line.role === row.role && (line.category || db.catalog.find(item=>item.id===line.catalogId)?.category) === row.item.category));
  const added = candidates.filter(row => !kept.some(line =>
    line.catalogId === row.item.id && (!row.role || line.role === row.role || !line.role)));
  if (!added.length) {
    showModal('Protection suggestions', 'No additional inventory matches were found.',
      '<div class="notice">Sunwise needs a breaker or SPD in inventory with an identifiable circuit and rating. Solar breaker suggestions also need panel current and array layout. Existing quote items have been kept.</div><p>Advanced site details can be entered later to check fault ratings, cable protection and SPD coordination.</p>',
      '<button class="button-quiet" data-action="close-modal">Close</button><button type="button" class="button-primary" id="protection-open-inventory">Review inventory</button>');
    document.getElementById('protection-open-inventory')?.addEventListener('click',()=>{closeModal();setView('catalog')});
    return;
  }
  editQuoteModal(p.id, [...kept, ...added.map(accessoryQuoteLine)], Number(p.quoteRevision)||1);
  const editor = document.getElementById('quote-edit-form');
  if (editor) {
    editor._automaticLines = added.map(accessoryQuoteLine);
    editor.insertAdjacentHTML('afterbegin','<div class="notice">Preliminary protection suggestions. Confirm circuit, cable, earthing and fault ratings before installation.<br>'+added.map(row=>esc(row.sizingBasis)).join('<br>')+'</div>');
  }
}
document.addEventListener('click', event => {
  const target=event.target.closest('[data-review-protection]');
  if(target){
    const p=findProject(target.dataset.reviewProtection);
    if(!p || portalMode)return;
    reviewProjectProtection(p);
    return;
  }
  const button = event.target.closest('[data-accessories]');
  if (button) {const p=findProject(button.dataset.accessories);if(p)reviewQuoteParts(p.items,items=>{editQuoteModal(p.id,items);const form=document.getElementById('quote-edit-form');if(form)form._partsReviewed=true},'Review in editor')}
});

window.openWhatsAppInventoryProposal=function(item){if(!item||typeof item!=='object'||!['Inverter','Battery','Solar panel','Accessories','Cable','Controller','Protection','Other'].includes(item.category)||typeof item.name!=='string'){toast('This inventory draft is incomplete. Prepare it again from WhatsApp.',true);return}addEquipmentModal('',item.category);const form=document.getElementById('equipment-form');if(!form)return;const field=name=>form.elements.namedItem(name);const category=field('category');category.value=item.category;category.dispatchEvent(new Event('change',{bubbles:true}));const type=field('componentType');if(type){const match=[...type.options].find(option=>option.value===item.name);if(match)type.value=match.value;else{type.value='Other';updateEquipmentTypeSelection();const name=field('name');if(name)name.value=item.name}}else{const name=field('name');if(name)name.value=item.name}updateEquipmentTypeSelection();for(const [name,value] of [['brand',item.brand],['spec',item.spec],['capacity',item.capacity],['warrantyYears',item.warrantyYears],['price',item.price],['stock',item.stock||'On order']]){const input=field(name);if(input&&value!==null&&value!==undefined)input.value=String(value)}const unit=field('unit'),unitCustom=field('unitCustom');if(unit&&item.unit){if([...unit.options].some(option=>option.value===item.unit))unit.value=item.unit;else{unit.value='Other';if(unitCustom){unitCustom.hidden=false;unitCustom.required=true;unitCustom.value=item.unit}}}const dimension=field('dimensionPreset'),dimensionCustom=field('dimensionCustom');if(dimension&&item.dimension){if([...dimension.options].some(option=>option.value===item.dimension))dimension.value=item.dimension;else{dimension.value='Other';if(dimensionCustom){dimensionCustom.hidden=false;dimensionCustom.required=true;dimensionCustom.value=item.dimension}}}const cost=field('cost');if(cost)cost.value='';const notice=form.querySelector('.notice');if(notice){notice.classList.add('whatsapp-inventory-review-note');notice.textContent='Prepared from your WhatsApp message. Nothing is saved yet. Verify every value, enter private purchase cost and any missing datasheet details, then save this item yourself.'}form.querySelector('[data-technical-specs] details')?.setAttribute('open','');form.querySelector('[data-technical-specs]')?.scrollIntoView({block:'nearest'});form.querySelector('[data-technical-specs] [data-action="lookup-datasheet"]')?.focus({preventScroll:true});};
window.openWhatsAppInventoryChangeProposal=function(proposal){const allowed=['brand','name','spec','dimension','capacity','unit','warrantyYears','price','stock'];if(!proposal||proposal.kind!=='inventory_change'||typeof proposal.catalogId!=='string'||!proposal.changes||Object.keys(proposal.changes).some(key=>!allowed.includes(key))){toast('This inventory change is incomplete. Prepare it again from WhatsApp.',true);return}const item=db.catalog.find(entry=>entry.id===proposal.catalogId);if(!item||item.supplierImportOnly===true){toast('That inventory item is no longer available. Refresh Inventory and prepare the change again.',true);return}setView('catalog');addEquipmentModal(item.id);const form=document.getElementById('equipment-form');if(!form)return;const field=name=>form.elements.namedItem(name);const setValue=(name,value)=>{const input=field(name);if(input&&value!==null&&value!==undefined)input.value=String(value)};if(Object.hasOwn(proposal.changes,'name')){const type=field('componentType'),name=field('name'),value=proposal.changes.name;if(type){const match=[...type.options].find(option=>option.value===value);if(match){type.value=match.value;type.dispatchEvent(new Event('change',{bubbles:true}))}else{type.value='Other';type.dispatchEvent(new Event('change',{bubbles:true}));if(name)name.value=value}}else if(name)name.value=value;updateEquipmentTypeSelection()}for(const name of ['brand','spec','capacity','warrantyYears','price','stock'])if(Object.hasOwn(proposal.changes,name))setValue(name,proposal.changes[name]);if(Object.hasOwn(proposal.changes,'unit')){const unit=field('unit'),custom=field('unitCustom'),value=proposal.changes.unit;if(unit){if([...unit.options].some(option=>option.value===value))unit.value=value;else{unit.value='Other';if(custom){custom.hidden=false;custom.required=true;custom.value=value}}}}if(Object.hasOwn(proposal.changes,'dimension')){const dimension=field('dimensionPreset'),custom=field('dimensionCustom'),value=proposal.changes.dimension;if(dimension){dimension.value=[...dimension.options].some(option=>option.value===value)?value:'Other';dimension.dispatchEvent(new Event('change',{bubbles:true}));if(dimension.value==='Other'&&custom){custom.hidden=false;custom.required=true;custom.value=value}}}const notice=form.querySelector('.notice');if(notice){notice.classList.add('whatsapp-inventory-review-note');notice.textContent='Prepared from your WhatsApp request. Nothing is saved yet. Review the changed values and save this form yourself. Private purchase cost was not changed.'}form.scrollIntoView({block:'nearest'});form.querySelector('[name="name"]')?.focus({preventScroll:true});};

registerAppHandlerExtension('renderCustomerPortal', next => function(data, error = '') {
  const result = next(data, error);
  const project = data?.project;
  const complete = [project?.status, project?.installationProgress?.stage].some(value => ['completed', 'commissioned'].includes(String(value || '').trim().toLowerCase()));
  if (error || !project || !complete || project.ratingSubmitted || document.querySelector('#customer-rating-form')) return result;
  document.querySelector('.customer-footer')?.insertAdjacentHTML('beforebegin', '<section class="customer-card customer-rating-card"><h2>Rate your completed installation</h2><p>Your rating helps other customers assess the installer. If you agree, only an anonymous aggregate can appear on the installer’s public profile; your name and project details are not shown.</p><form id="customer-rating-form" class="customer-response-box"><label class="form-field"><span>Your rating</span><select name="stars" required><option value="">Choose a rating</option><option value="5">5 stars — Excellent</option><option value="4">4 stars — Good</option><option value="3">3 stars — Fair</option><option value="2">2 stars — Needs improvement</option><option value="1">1 star — Poor</option></select></label><label class="rating-consent"><input type="checkbox" name="consentToPublicSummary" required><span>I agree to include this rating in an anonymous public summary.</span></label><button class="button-secondary" type="submit">Submit rating</button></form></section>');
  return result;
});

document.addEventListener('submit', event => {
  const form = event.target;
  if (form?.id !== 'customer-rating-form') return;
  event.preventDefault();
  if (!form.reportValidity()) return;
  customerPortalAction('rating', { stars: Number(new FormData(form).get('stars')), consentToPublicSummary: true });
});

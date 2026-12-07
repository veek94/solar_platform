// Restore only catalog rows from a local workspace backup; preserve the live projects and invoices.
function normalizeCatalogRestoreItems(source) {
  if (!Array.isArray(source) || source.length === 0 || source.length > 500) throw new Error('The backup must contain between 1 and 500 catalog items.');
  const text = (value, field, max, required = false) => {
    if (value == null) value = '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Error(`A catalog item has an invalid ${field}.`);
    return value.trim();
  };
  const number = (value, field, fallback, max = 1_000_000_000_000) => {
    if (value == null || value === '') {
      if (fallback !== undefined) return fallback;
      throw new Error(`A catalog item is missing ${field}.`);
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) throw new Error(`A catalog item has an invalid ${field}.`);
    return parsed;
  };
  return source.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('The backup contains an invalid catalog item.');
    const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(item.id) ? item.id : crypto.randomUUID();
    const product = {
      id,
      category: text(item.category, 'category', 80, true),
      brand: text(item.brand, 'brand', 120),
      name: text(item.name, 'name', 180, true),
      spec: text(item.spec, 'technical details', 500),
      cost: number(item.cost, 'purchase cost'),
      price: number(item.price, 'selling price'),
      warrantyYears: number(item.warrantyYears, 'warranty', 0, 100),
      stock: ['In stock', 'Low stock', 'On order'].includes(item.stock) ? item.stock : 'In stock'
    };
    for (const field of ['capacity', 'dimension']) {
      if (item[field] != null && item[field] !== '') product[field] = field === 'capacity'
        ? number(item[field], 'capacity')
        : text(item[field], 'dimension', 120);
    }
    if (item.unit != null && item.unit !== '') product.unit = text(item.unit, 'capacity unit', 40);
    if (item.icon != null && item.icon !== '') product.icon = text(item.icon, 'icon', 16);
    return product;
  });
}

function sameCatalogRestoreItem(left, right) {
  return ['category', 'brand', 'name', 'spec', 'capacity', 'unit', 'dimension', 'cost', 'price', 'warrantyYears', 'stock'].every(key => (left[key] ?? '') === (right[key] ?? ''));
}

function mergeCatalogRestoreItems(current, incoming) {
  const catalog = Array.isArray(current) ? current.slice() : [];
  let imported = 0, skipped = 0;
  for (const source of incoming) {
    const collision = catalog.find(item => item.id === source.id);
    if (collision && sameCatalogRestoreItem(collision, source)) { skipped++; continue; }
    catalog.push(collision ? { ...source, id: crypto.randomUUID() } : source);
    imported++;
  }
  return { catalog, imported, skipped };
}

function openCatalogRestoreModal() {
  showModal('Restore catalog from backup', 'Select your local Sunwise store.json file. Only catalog items, including private costs and warranties, will be copied. Projects, invoices, and customer data are ignored.',
    '<form id="catalog-restore-form"><label class="form-field"><span>Local workspace backup (.json)</span><input name="backup" type="file" accept=".json,application/json" required></label><p class="muted" style="font-size:12px">The backup account email must match the signed-in installer. Existing catalog entries are preserved; matching item IDs are skipped.</p><p id="catalog-restore-status" role="status" aria-live="polite"></p></form>',
    '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="catalog-restore-form">Restore catalog</button>');
}

const renderBeforeCatalogRestore = render;
render = function(...args) {
  const result = renderBeforeCatalogRestore(...args);
  if (currentView === 'catalog') {
    const addButton = document.getElementById('open-equipment-form');
    if (addButton && !document.querySelector('[data-action="open-catalog-restore"]')) {
      const actions = document.createElement('div');
      actions.className = 'inline-actions';
      addButton.before(actions);
      actions.insertAdjacentHTML('afterbegin', '<button class="button-secondary" type="button" data-action="open-catalog-restore">Restore catalog</button>');
      actions.append(addButton);
    }
  }
  return result;
};

document.addEventListener('click', event => {
  if (!event.target.closest('[data-action="open-catalog-restore"]')) return;
  event.preventDefault();
  if (!apiMode || !activeInstaller?.email) { toast('Sign in to your installer workspace before restoring a catalog.', true); return; }
  if (syncPending || syncFailed) { toast('Wait for pending workspace changes to sync before importing a backup.', true); return; }
  openCatalogRestoreModal();
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form?.id !== 'catalog-restore-form') return;
  event.preventDefault();
  const file = new FormData(form).get('backup');
  const submit = document.querySelector('#modal-root button[form="catalog-restore-form"]');
  const status = document.getElementById('catalog-restore-status');
  if (!(file instanceof File) || !file.size || file.size > 2_000_000) {
    toast('Choose a JSON backup smaller than 2 MB.', true);
    return;
  }
  if (syncPending || syncFailed) { toast('Wait for pending workspace changes to sync before importing a backup.', true); return; }
  if (submit) submit.disabled = true;
  try {
    const backup = JSON.parse(await file.text());
    if (!Array.isArray(backup?.installers)) throw new Error('This file is not a Sunwise workspace backup.');
    const email = String(activeInstaller?.email || '').trim().toLowerCase();
    const matches = backup.installers.filter(installer => String(installer?.email || '').trim().toLowerCase() === email);
    if (matches.length !== 1) throw new Error('The backup must contain exactly one matching installer account.');
    const incoming = normalizeCatalogRestoreItems(matches[0]?.workspace?.catalog);
    const merged = mergeCatalogRestoreItems(db.catalog, incoming);
    if (!merged.imported) { toast(`Catalog already contains these ${merged.skipped} backup items.`); closeModal(); return; }
    const previousCatalog = db.catalog;
    db.catalog = merged.catalog;
    saveState();
    await syncQueue;
    if (syncFailed) {
      db.catalog = previousCatalog;
      render();
      throw new Error('The catalog was not restored because the server did not save the workspace. Retry when the sync status is healthy.');
    }
    closeModal();
    render();
    toast(`Restored ${merged.imported} catalog items; ${merged.skipped} matching items were already present.`);
  } catch (error) {
    if (status) status.textContent = error.message || 'The catalog backup could not be restored.';
    toast(error.message || 'The catalog backup could not be restored.', true);
  } finally {
    if (submit) submit.disabled = false;
  }
});

globalThis.SunwiseCatalogRestoreUtils = { normalizeCatalogRestoreItems, mergeCatalogRestoreItems };

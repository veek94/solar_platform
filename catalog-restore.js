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

globalThis.SunwiseCatalogRestoreUtils = { normalizeCatalogRestoreItems, mergeCatalogRestoreItems };

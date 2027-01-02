import {
  fetchInternalProductsMap,
  fetchInternalStoresMap,
  isSeparatedSoaDb,
} from '../v1/crossServiceLookup.mjs';

export const listExpiringImportLines = async (db, daysAhead) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB') || isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const [rawRows, productsMap, storesMap] = await Promise.all([
      db.all(
        `SELECT lot.id AS batch_line_id, lot.sku, lot.expiry_date,
           st.code AS receipt_code, lot.branch_id,
           DATEDIFF(day, CAST(DATEADD(HOUR, 7, SYSUTCDATETIME()) AS date), lot.expiry_date) AS days_remaining
         FROM inventory_lots lot
         LEFT JOIN stock_transfers st ON st.id = lot.source_transfer_id
         WHERE lot.expiry_date IS NOT NULL AND lot.remaining_quantity > 0
           AND lot.expiry_date >= CAST(DATEADD(HOUR, 7, SYSUTCDATETIME()) AS date)
           AND lot.expiry_date <= DATEADD(day, ?, CAST(DATEADD(HOUR, 7, SYSUTCDATETIME()) AS date))`,
        daysAhead
      ),
      fetchInternalProductsMap(),
      fetchInternalStoresMap(),
    ]);
    return rawRows
      .map((row) => ({
        batch_line_id: row.batch_line_id,
        item_name: productsMap.get(row.sku)?.name ?? row.sku,
        expiry_date: row.expiry_date,
        receipt_code: row.receipt_code,
        branch_id: row.branch_id,
        branch_name: storesMap.get(row.branch_id)?.name ?? row.branch_id,
        days_remaining: row.days_remaining,
      }))
      .sort(
        (a, b) =>
          String(a.expiry_date).localeCompare(String(b.expiry_date)) ||
          String(a.branch_name).localeCompare(String(b.branch_name)) ||
          String(a.item_name).localeCompare(String(b.item_name))
      );
  }
  return db.all(
    `SELECT lot.id AS batch_line_id, p.name AS item_name, lot.expiry_date,
       st.code AS receipt_code, lot.branch_id, b.name AS branch_name,
       DATEDIFF(day, CAST(DATEADD(HOUR, 7, SYSUTCDATETIME()) AS date), lot.expiry_date) AS days_remaining
     FROM inventory_lots lot
     JOIN products p ON p.sku = lot.sku
     JOIN branches b ON b.id = lot.branch_id
     LEFT JOIN stock_transfers st ON st.id = lot.source_transfer_id
     WHERE lot.expiry_date IS NOT NULL AND lot.remaining_quantity > 0
       AND lot.expiry_date >= CAST(DATEADD(HOUR, 7, SYSUTCDATETIME()) AS date)
       AND lot.expiry_date <= DATEADD(day, ?, CAST(DATEADD(HOUR, 7, SYSUTCDATETIME()) AS date))
     ORDER BY lot.expiry_date, b.name, p.name`,
    daysAhead
  );
};

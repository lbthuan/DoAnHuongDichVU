# Expired inventory lots and disposal API

## Lot tracking

`POST /api/v1/inventories/imports` adds one `inventory_lots` row for each received line. A lot stores its branch, SKU, source receipt, received and remaining quantity, and optional expiry date. Transfer receipt consumes source lots FEFO and preserves each source lot's expiry date at the receiving branch; any shortage quantity is consumed from the sender but is not added to the receiver.

Existing stock is migrated as a legacy lot with no expiry date. Historic stock cannot be allocated reliably to purchase batches because the database has no per-batch sale history. Newly entered receipt lots have full expiry tracking.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/inventories/expiry-lots?branchId=b1&sku=CF001&status=EXPIRED` | List lots with remaining quantity. `status` is `ALL`, `EXPIRED`, or `UPCOMING`. Non-admins are restricted to assigned branches. |
| POST | `/api/v1/inventories/expired-disposals` | Record expired stock disposal, decrement the selected lot and aggregate inventory in one transaction, save evidence, and notify branch staff/managers and system admins. |
| GET | `/api/v1/inventories/expired-disposals?branchId=b1&limit=50&offset=0` | Paginated disposal history. `limit` is 1–100. |
| GET | `/api/v1/inventories/expired-disposals/:id/evidence` | Return evidence metadata and Base64 images to an authorized branch member. |

### Create request

```json
{
  "branchId": "b1",
  "sku": "SP-001",
  "quantity": 2,
  "note": "Bao bì bị hở",
  "evidence": [
    {
      "fileName": "proof.jpg",
      "mimeType": "image/jpeg",
      "dataBase64": "/9j/4AAQ..."
    }
  ]
}
```

The client sends the branch and SKU plus the quantity to destroy; it does **not** have to pick a lot. The server rejects quantity above current stock, so stock never goes negative, then consumes lots (expired lots first, then the nearest expiry; legacy stock without a lot is allowed) to keep lot totals in line with stock. `lot_id` and `expiry_date` in the disposal record are `NULL` when no specific lot is used.

### Drafts

An unfinished disposal form can be saved as a draft. Drafts belong to the signed-in account, survive sign-out, and disappear only when the user deletes them or completes the disposal. Images are **not** stored in a draft; the user adds them again when they continue.

```json
{ "branchId": "b1", "sku": "SP-001", "quantity": 3, "note": "Để mai hủy" }
```

- `GET /api/v1/inventories/expired-disposal-drafts` — the caller's drafts, newest first, with product and branch names.
- `PUT /api/v1/inventories/expired-disposal-drafts/:id` — create or update one draft. The quantity must be a whole number above 0.
- `DELETE /api/v1/inventories/expired-disposal-drafts/:id` — delete one draft.

`lotId` is still accepted as an optional extra: when sent, the server requires that exact lot, with a known expiry date earlier than today, and enough remaining quantity. The operation is all-or-nothing, does not delete the product, and writes an idempotent notification fan-out to the existing notifications table.

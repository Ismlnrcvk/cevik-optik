const db = require("./db");

const SALES_CLOSED_ERROR = "Satışlar henüz açılmadı. Koleksiyonu inceleyebilir, mağazamızı ziyaret edebilirsiniz.";

function catalogOnly() {
  return process.env.CATALOG_ONLY === "true";
}

async function getSalesEnabled() {
  if (catalogOnly()) return false;
  const result = await db.query("SELECT value FROM site_settings WHERE key = 'sales_enabled'");
  return result.rows[0]?.value === true;
}

async function setSalesEnabled(enabled, actorUserId) {
  if (catalogOnly() && enabled) {
    throw Object.assign(new Error("Vitrin (CATALOG_ONLY) modunda satış açılamaz."), { status: 409 });
  }
  await db.query(
    `INSERT INTO site_settings (key, value, updated_by, updated_at)
     VALUES ('sales_enabled', $1::jsonb, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [JSON.stringify(Boolean(enabled)), actorUserId || null]
  );
  return Boolean(enabled);
}

async function assertCustomerSales(req, res) {
  if (await getSalesEnabled()) return true;
  if (req.user?.role === "admin") return true;
  res.status(403).json({ error: SALES_CLOSED_ERROR });
  return false;
}

module.exports = { getSalesEnabled, setSalesEnabled, assertCustomerSales, SALES_CLOSED_ERROR, catalogOnly };

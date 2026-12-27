const db = require("./db");
const shippingProvider = require("./services/shipping");

async function releaseExpiredReservations() {
  await db.query("CALL release_expired_reservations(INTERVAL '30 minutes', NULL)");
}

async function refreshSalesSummary() {
  await db.query("CALL refresh_sales_summary()");
}

async function refreshShipmentTracking() {
  const pollMinutes = Math.max(5, Number(process.env.SHIPPING_POLL_INTERVAL_MINUTES) || 30);
  const shipments = await db.query(
    `SELECT * FROM shipments
     WHERE status NOT IN ('delivered','returned','cancelled')
       AND (last_event_at IS NULL OR last_event_at < NOW() - ($1 * INTERVAL '1 minute'))
     ORDER BY COALESCE(last_event_at,created_at) ASC LIMIT 50`,
    [pollMinutes]
  );
  for (const shipment of shipments.rows) {
    try {
      const tracked = await shippingProvider.track(shipment.tracking_number);
      await db.transaction(async (client) => {
        await client.query(
          "UPDATE shipments SET status=$1,last_event_at=NOW(),provider_payload=$2 WHERE id=$3",
          [tracked.status, JSON.stringify(tracked.payload || {}), shipment.id]
        );
        for (const event of tracked.events) {
          await client.query(
            `INSERT INTO shipment_events
             (shipment_id,event_key,status,description,location,occurred_at,raw_payload)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (shipment_id,event_key) DO NOTHING`,
            [
              shipment.id, event.key, event.status, event.description,
              event.location, event.occurredAt, JSON.stringify(event.raw || {})
            ]
          );
        }
        if (tracked.status === "delivered") {
          await client.query("UPDATE orders SET status='teslim' WHERE id=$1 AND status<>'iptal'", [shipment.order_id]);
        }
        await client.query(
          `INSERT INTO audit_logs (action,entity_type,entity_id,after_data)
           VALUES ('shipment.auto_refresh','shipment',$1,$2)`,
          [shipment.id, JSON.stringify({ status: tracked.status, eventCount: tracked.events.length })]
        );
      });
    } catch (error) {
      console.error(`Kargo takip yenileme hatası (${shipment.id}):`, error.message);
    }
  }
}

function startJobs() {
  const reservationTimer = setInterval(() => {
    releaseExpiredReservations().catch((error) => console.error("Rezervasyon temizleme hatası:", error));
  }, 5 * 60 * 1000);
  const shippingTimer = setInterval(() => {
    refreshShipmentTracking().catch((error) => console.error("Kargo takip işi hatası:", error));
  }, 5 * 60 * 1000);
  const reportTimer = setInterval(() => {
    refreshSalesSummary().catch((error) => console.error("Satış özeti yenileme hatası:", error));
  }, 15 * 60 * 1000);
  const timers = [reservationTimer, shippingTimer, reportTimer];
  timers.forEach((timer) => timer.unref());
  return timers;
}

module.exports = { releaseExpiredReservations, refreshSalesSummary, refreshShipmentTracking, startJobs };

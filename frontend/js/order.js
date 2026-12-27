document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { money } = CevikUI;
  const id = new URLSearchParams(location.search).get("id");
  const order = CevikStore.orders().find((o) => o.id === id);
  const root = document.getElementById("order-root");
  const labels = { hazirlaniyor: "Hazırlanıyor", kargo: "Kargoda", teslim: "Teslim edildi", iptal: "İptal" };
  if (!order) {
    root.innerHTML = `<div class="empty card"><h2>Sipariş bulunamadı</h2><a class="btn btn-primary" href="profil.html">Profilime git</a></div>`;
    return;
  }
  root.innerHTML = `
    <div class="tiny">Sipariş alındı</div>
    <h1 style="font-size:clamp(2rem,4vw,3.2rem)">${order.id}</h1>
    <p class="muted">Teşekkürler. Optisyen ekibimiz çerçeveyi kontrol edip kargoya verecek.</p>
    <div class="grid-2" style="margin-top:24px">
      <div class="card" style="padding:20px">
        ${order.items.map((i) => `<div class="line" style="padding:8px 0">
          <img src="${i.image}" alt="" style="width:72px;height:72px">
          <div><b>${i.name}</b><div class="muted">${i.color} × ${i.qty}</div></div>
          <b>${money(i.price * i.qty)}</b>
        </div>`).join("")}
      </div>
      <div class="card summary">
        <p><span class="status ${order.status}">${labels[order.status]}</span></p>
        <div class="row"><span>Ödeme</span><span>${order.payment}</span></div>
        <div class="row"><span>Ödeme durumu</span><span>${order.paymentStatus === "paid" ? "Ödendi" : order.paymentStatus === "failed" ? "Başarısız" : "Bekliyor"}</span></div>
        <div class="row"><span>Adres</span><span style="text-align:right;max-width:240px">${order.address}</span></div>
        <div class="row total"><span>Toplam</span><span>${money(order.total)}</span></div>
        ${CevikStore.salesEnabled() && order.payment === "Kart ile öde" && order.paymentStatus !== "paid"
          ? `<button class="btn btn-primary" type="button" id="retry-payment">Ödemeyi tamamla</button>`
          : ""}
        ${order.status === "kargo" || order.trackingNumber
          ? `<button class="btn btn-ghost" type="button" id="load-shipment">Kargoyu takip et</button>
             <div id="shipment-result" class="muted" aria-live="polite"></div>`
          : ""}
        <a class="btn btn-primary" href="profil.html">Siparişlerime git</a>
      </div>
    </div>`;

  document.getElementById("retry-payment")?.addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    try {
      const identityNumber = prompt("Fatura T.C. Kimlik No (yalnızca İyzico'ya iletilir, kaydedilmez):", "");
      if (!identityNumber) {
        event.currentTarget.disabled = false;
        return;
      }
      const idempotencyKey = crypto.randomUUID();
      const result = await CevikApi.request("/payments/iyzico/initialize", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ orderId: order.id, idempotencyKey, identityNumber: identityNumber.trim() })
      });
      location.href = result.paymentPageUrl;
    } catch (error) {
      CevikUI.toast(error.message);
      event.currentTarget.disabled = false;
    }
  });

  document.getElementById("load-shipment")?.addEventListener("click", async () => {
    const target = document.getElementById("shipment-result");
    try {
      const result = await CevikApi.request(`/orders/${encodeURIComponent(order.id)}/shipment`);
      target.innerHTML = `
        <p><b>Takip no:</b> ${result.shipment.tracking_number || "Bekleniyor"}</p>
        ${result.shipment.tracking_url ? `<p><a href="${result.shipment.tracking_url}" target="_blank" rel="noopener">Yurtiçi Kargo'da aç</a></p>` : ""}
        ${(result.events || []).map((item) => `<p>${new Date(item.occurred_at).toLocaleString("tr-TR")} · ${item.description}</p>`).join("")}
      `;
    } catch (error) {
      target.textContent = error.message;
    }
  });
});

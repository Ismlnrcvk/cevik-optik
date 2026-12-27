document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const root = document.getElementById("payment-result");
  const params = new URLSearchParams(location.search);
  let orderId = params.get("orderId");
  let paid = params.get("paid") === "1";

  try {
    const paymentId = params.get("paymentId");
    if (params.get("mock") === "success" && paymentId) {
      const result = await CevikApi.request(`/payments/mock/${encodeURIComponent(paymentId)}/complete`, {
        method: "POST"
      });
      orderId = result.orderId;
      paid = result.paid;
      await CevikStore.hydrate();
    }
    root.innerHTML = paid ? `
      <div class="tiny">Ödeme başarılı</div>
      <h1>Teşekkür ederiz.</h1>
      <p><b>${orderId || ""}</b> numaralı siparişiniz hazırlanıyor.</p>
      <a class="btn btn-primary" href="siparis.html?id=${encodeURIComponent(orderId || "")}">Siparişi görüntüle</a>
    ` : `
      <div class="tiny">Ödeme tamamlanamadı</div>
      <h1>Kartınızdan çekim yapılmadı.</h1>
      <p class="muted">Tekrar deneyebilir veya farklı bir ödeme yöntemi seçebilirsiniz.</p>
      <a class="btn btn-primary" href="${orderId ? `siparis.html?id=${encodeURIComponent(orderId)}` : "profil.html"}">Siparişe dön</a>
    `;
  } catch (error) {
    root.innerHTML = `
      <div class="tiny">Kontrol gerekli</div>
      <h1>Ödeme durumu şu anda doğrulanamadı.</h1>
      <p class="muted">${error.message}</p>
      <a class="btn btn-primary" href="profil.html">Siparişlerime git</a>
    `;
  }
});

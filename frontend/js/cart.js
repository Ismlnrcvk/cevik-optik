document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { money, toast, refreshCount } = CevikUI;
  const root = document.getElementById("cart-root");
  let prescriptions = [];
  if (CevikStore.currentUser()) {
    try {
      prescriptions = (await CevikUploads.list()).filter((item) =>
        item.kind === "prescription" && item.status === "ready" && !item.order_id
      );
    } catch (error) {
      console.warn("Reçeteler yüklenemedi:", error.message);
    }
  }

  function render() {
    if (!CevikStore.salesEnabled()) {
      root.innerHTML = `<div class="empty card">
        <h2>Online satış yakında</h2>
        <p>Site şu an koleksiyon sunumu için açık. Sepet, ödeme ve kart işlemleri satış başladığında geri gelecek.</p>
        <a class="btn btn-primary" href="urunler.html">Koleksiyonu incele</a>
        <a class="btn btn-ghost" href="iletisim.html">Mağazayı ziyaret et</a>
      </div>`;
      return;
    }
    const items = CevikStore.cart();
    const t = CevikStore.cartTotals();
    if (!items.length) {
      root.innerHTML = `<div class="empty card"><h2>Sepetiniz boş</h2><p>Koleksiyondan bir çerçeve seçin.</p><a class="btn btn-primary" href="urunler.html">Alışverişe başla</a></div>`;
      return;
    }
    const user = CevikStore.currentUser();
    const addresses = user ? CevikStore.addresses(user.id) : [];
    const def = addresses.find((a) => a.isDefault) || addresses[0];
    root.innerHTML = `
      <div>
        ${items.map((i) => `
          <article class="card line">
            <img src="${i.image}" alt="${i.name}">
            <div>
              <b>${i.name}</b>
              <div class="muted">${i.brand} · ${i.color}</div>
              <div class="qty">
                <button type="button" data-qty="${i.id}" data-color="${i.color}" data-d="-1">−</button>
                <span>${i.qty}</span>
                <button type="button" data-qty="${i.id}" data-color="${i.color}" data-d="1">+</button>
              </div>
              <button class="btn btn-ghost btn-sm" data-del="${i.id}" data-color="${i.color}" type="button">Kaldır</button>
            </div>
            <div class="line-price"><b>${money(i.price * i.qty)}</b></div>
          </article>`).join("")}
      </div>
      <aside class="card summary">
        <h3>Sipariş özeti</h3>
        <div class="row"><span>Ara toplam</span><span>${money(t.subtotal)}</span></div>
        <div class="row"><span>Kargo</span><span>${t.shipping ? money(t.shipping) : "Ücretsiz"}</span></div>
        <div class="row total"><span>Toplam</span><span>${money(t.total)}</span></div>
        ${user ? `
          <div class="field"><label>Teslimat adresi</label>
            <select id="addr">${addresses.length ? addresses.map((a) => `<option value="${a.id}" ${def && def.id === a.id ? "selected" : ""}>${a.title} — ${a.line}</option>`).join("") : "<option>Adres yok — profilde ekleyin</option>"}</select>
          </div>
          <div class="field"><label>Ödeme</label>
            <select id="pay">
              <option>Kart ile öde</option>
              <option>Kapıda ödeme</option>
              <option>Havale / EFT</option>
            </select>
          </div>
          <div class="field" id="identity-field"><label>Fatura T.C. Kimlik No</label>
            <input id="identity-number" inputmode="numeric" pattern="[0-9]{11}" maxlength="11" autocomplete="off" placeholder="İyzico doğrulaması için" />
            <small class="muted">Yalnızca ödeme sırasında İyzico'ya iletilir; Çevik Optik tarafından kaydedilmez.</small>
          </div>
          <div class="field"><label>Reçete (isteğe bağlı)</label>
            <select id="prescription">
              <option value="">Bu siparişe reçete bağlama</option>
              ${prescriptions.map((item) => `<option value="${item.id}">${item.original_name}</option>`).join("")}
            </select>
            <small class="muted">${prescriptions.length
              ? "Seçilen reçete yalnızca yetkili operasyon ekibince süreli bağlantıyla açılabilir."
              : `Hazır reçeteniz yok. <a href="profil.html">Profilinizden güvenli yükleyebilirsiniz.</a>`}</small>
          </div>
          <label style="display:flex;gap:10px;align-items:flex-start;margin:16px 0;font-size:.88rem">
            <input id="distance-consent" type="checkbox" style="margin-top:3px" />
            <span><a href="yasal.html#on-bilgilendirme" target="_blank">Ön bilgilendirme formunu</a> ve
            <a href="yasal.html#mesafeli-satis" target="_blank">mesafeli satış sözleşmesini</a>
            okudum, onaylıyorum.</span>
          </label>
          <button class="btn btn-primary" style="width:100%" type="button" id="buy">Siparişi tamamla</button>
        ` : `<a class="btn btn-primary" style="width:100%" href="auth.html?next=sepet.html">Giriş yaparak devam et</a>`}
        <p class="muted" style="font-size:.85rem">Kart ödemesi güvenli İyzico ödeme sayfasında tamamlanır.</p>
      </aside>`;
  }

  root.addEventListener("click", async (e) => {
    const q = e.target.closest("[data-qty]");
    const del = e.target.closest("[data-del]");
    if (q) {
      const item = CevikStore.cart().find((i) => i.id === q.dataset.qty && i.color === q.dataset.color);
      CevikStore.setCartQty(q.dataset.qty, q.dataset.color, item.qty + Number(q.dataset.d));
      refreshCount();
      render();
    }
    if (del) {
      CevikStore.removeFromCart(del.dataset.del, del.dataset.color);
      refreshCount();
      render();
    }
    if (e.target.id === "buy") {
      const user = CevikStore.currentUser();
      const addresses = CevikStore.addresses(user.id);
      const sel = document.getElementById("addr")?.value;
      const addr = addresses.find((a) => a.id === sel);
      if (!addr) return toast("Profilinizden bir teslimat adresi ekleyin.");
      const distanceSalesAccepted = document.getElementById("distance-consent")?.checked === true;
      if (!distanceSalesAccepted) return toast("Satış sözleşmelerini onaylayın.");
      const payment = document.getElementById("pay").value;
      const identityNumber = document.getElementById("identity-number")?.value.trim();
      if (payment === "Kart ile öde" && !/^\d{11}$/.test(identityNumber)) {
        return toast("Kart ödemesi için 11 haneli fatura T.C. Kimlik No girin.");
      }
      e.target.disabled = true;
      const res = await CevikStore.placeOrder({
        payment,
        addressId: addr.id,
        distanceSalesAccepted,
        identityNumber,
        prescriptionUploadId: document.getElementById("prescription")?.value || null
      });
      e.target.disabled = false;
      if (!res.ok) return toast(res.error);
      if (res.payment?.paymentPageUrl) {
        location.href = res.payment.paymentPageUrl;
        return;
      }
      location.href = "siparis.html?id=" + res.order.id;
    }
  });

  render();
});

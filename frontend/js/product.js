document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { productCard, productPriceHTML, toast, refreshCount } = CevikUI;
  const id = new URLSearchParams(location.search).get("id");
  const p = CevikStore.product(id);
  const root = document.getElementById("pdp-root");
  if (!p) {
    root.innerHTML = `<div class="empty card"><h2>Ürün bulunamadı</h2><a class="btn btn-primary" href="urunler.html">Koleksiyona dön</a></div>`;
    return;
  }
  CevikStore.rememberView(p.id);
  document.title = p.name + " — Çevik Optik";
  let color = p.color;
  let photo = p.image;
  const gallery = p.gallery && p.gallery.length ? p.gallery : [p.image];

  function render() {
    const wish = CevikStore.inWishlist(p.id);
    root.innerHTML = `
      <div class="tiny"><a href="urunler.html">Ürünler</a> / ${CevikData.categories.find((c) => c.id === p.category)?.name || ""}</div>
      <div class="pdp">
        <div>
          <div class="gallery-main"><img id="main-photo" src="${photo}" alt="${p.name}"></div>
          <div class="thumbs">${gallery.map((g, i) => `<button type="button" class="${g === photo ? "on" : ""}" data-g="${g}"><img src="${g}" alt=""></button>`).join("")}</div>
        </div>
        <div>
          <div class="tiny">${p.brand} · SKU ${p.sku}</div>
          <h1 style="font-size:clamp(2rem,4vw,3.2rem)">${p.name}</h1>
          <p class="muted">${"★".repeat(Math.round(p.rating))} ${p.rating} · ${p.reviews} değerlendirme</p>
          ${productPriceHTML(p, "font-size:1.4rem;margin:12px 0")}
          <p>${p.description}</p>
          ${CevikStore.salesEnabled()
            ? `<p class="muted">${p.stock > 8 ? "Stokta" : p.stock > 0 ? "Son " + p.stock + " adet" : "Tükendi"}</p>`
            : ""}
          <div class="field"><label>Renk</label>
            <div class="swatches">${p.colors.map((c) => `<button type="button" class="swatch ${c === color ? "on" : ""}" data-color="${c}">${c}</button>`).join("")}</div>
          </div>
          <div class="specs">
            <div class="spec"><b>Malzeme</b><div class="muted">${p.material}</div></div>
            <div class="spec"><b>Ölçü</b><div class="muted">${p.size}</div></div>
            <div class="spec"><b>Form</b><div class="muted">${p.shape}</div></div>
            <div class="spec"><b>Cam</b><div class="muted">Reçete / UV seçenekli</div></div>
          </div>
          <ul class="highlights">${(p.highlights || []).map((h) => `<li>${h}</li>`).join("")}</ul>
          <div class="hero-actions">
            ${CevikStore.salesEnabled()
              ? `<button class="btn btn-primary" id="add" ${p.stock < 1 ? "disabled" : ""}>Sepete ekle</button>`
              : `<a class="btn btn-primary" href="iletisim.html">Mağazadan sorun</a>`}
            <button class="btn btn-ghost" id="wish">${wish ? "Favoride" : "Favorilere ekle"}</button>
          </div>
          <p class="muted" style="margin-top:16px">${CevikStore.salesEnabled()
            ? "Cam işlenecekse mağazada pupilla mesafesi alınır. Online siparişte çerçeve önce deneme için gelir, cam sonra işlenir."
            : "Online satış yakında açılacak. Çerçeveyi mağazada deneyebilir, ölçü ve cam için randevu alabilirsiniz."}</p>
        </div>
      </div>
      <section class="section">
        <div class="section-head"><h2>Benzer çerçeveler</h2></div>
        <div class="grid-4" id="similar"></div>
      </section>`;
    document.getElementById("similar").innerHTML = CevikStore.products()
      .filter((x) => x.id !== p.id && x.category === p.category)
      .slice(0, 4)
      .map(productCard)
      .join("");
  }

  render();
  root.addEventListener("click", (e) => {
    const g = e.target.closest("[data-g]");
    const c = e.target.closest("[data-color]");
    if (g) { photo = g.dataset.g; render(); }
    if (c) { color = c.dataset.color; render(); }
    if (e.target.id === "add") {
      if (!CevikStore.salesEnabled()) return toast("Satışlar yakında açılacak.");
      const res = CevikStore.addToCart({ id: p.id, qty: 1, color });
      if (!res.ok) return toast(res.error);
      toast("Sepete eklendi");
      refreshCount();
    }
    if (e.target.id === "wish") {
      const res = CevikStore.toggleWishlist(p.id);
      if (res.needAuth) return (location.href = "auth.html?next=" + encodeURIComponent(location.href));
      toast(res.on ? "Favorilere eklendi" : "Favorilerden çıkarıldı");
      render();
    }
  });
});

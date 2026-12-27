document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { money, toast, requireAuth } = CevikUI;
  const user = requireAuth("admin");
  if (!user) return;

  const titles = { dash: "Özet", reports: "Raporlar", products: "Ürünler", brands: "Markalar", orders: "Siparişler", users: "Kullanıcılar", campaigns: "Kampanyalar", sales: "Satış", phases: "Admin denetimi" };
  const labels = { hazirlaniyor: "Hazırlanıyor", kargo: "Kargoda", teslim: "Teslim edildi", iptal: "İptal" };

  function pane(name) {
    document.querySelectorAll(".admin-side button[data-admin]").forEach((b) => b.classList.toggle("on", b.dataset.admin === name));
    document.querySelectorAll(".admin-pane").forEach((p) => p.classList.toggle("on", p.id === "admin-" + name));
    document.getElementById("admin-title").textContent = titles[name];
  }

  function dash() {
    const s = CevikStore.stats();
    const low = CevikStore.products().filter((p) => p.stock <= 8);
    document.getElementById("admin-dash").innerHTML = `
      <div class="kpi">
        <div class="card"><div class="tiny">Ciro</div><b>${money(s.revenue)}</b></div>
        <div class="card"><div class="tiny">Sipariş</div><b>${s.orders}</b></div>
        <div class="card"><div class="tiny">Müşteri</div><b>${s.users}</b></div>
        <div class="card"><div class="tiny">Düşük stok</div><b>${s.lowStock}</b></div>
        <div class="card"><div class="tiny">Satış durumu</div><b>${CevikStore.salesEnabled() ? "Açık" : "Kapalı"}</b></div>
      </div>
      <p class="muted" style="margin-top:12px">${CevikStore.salesEnabled()
        ? "Müşteriler sepet, ödeme ve kart adımlarını görebilir."
        : "Sunum modu: müşteriler fiyat, stok, sepet, ödeme ve kart alanlarını görmez. Açmak için Satış sekmesini kullanın."}</p>
      ${CevikStore.products().some((p) => String(p.image || "").includes("unsplash.com"))
        ? `<p class="muted" style="margin-top:12px">Katalogda stok fotoğraf (Unsplash) var. Canlıya çıkmadan gerçek ürün görsellerini yükleyin.</p>`
        : ""}
      ${CevikStore.catalogOnly?.()
        ? `<p class="muted" style="margin-top:8px">Sunucu vitrin (CATALOG_ONLY) modunda; satış açılamaz.</p>`
        : ""}
      <div class="card" style="padding:16px;margin-top:16px">
        <h3>Stok uyarısı (≤ 8)</h3>
        ${low.length ? `<table class="table"><tr><th>Ürün</th><th>Stok</th></tr>${low.map((p) => `<tr><td>${p.name}</td><td>${p.stock}</td></tr>`).join("")}</table>` : "<p class='muted'>Kritik stok yok.</p>"}
      </div>`;
  }

  function products() {
    const list = CevikStore.products();
    document.getElementById("admin-products").innerHTML = `
      <div class="card" style="padding:16px;margin-bottom:14px">
        <h3>Yeni / düzenle</h3>
        <form id="prod-form" class="grid-2">
          <input type="hidden" name="pid">
          <div class="field"><label>Ad</label><input name="name" required></div>
          <div class="field"><label>Marka</label>
            <input name="brand" list="brand-list" required>
            <datalist id="brand-list">${CevikData.brands.map((b) => `<option value="${b}"></option>`).join("")}</datalist>
          </div>
          <div class="field"><label>Kategori</label><select name="category">${CevikData.categories.map((c) => `<option value="${c.id}">${c.name}</option>`).join("")}</select></div>
          <div class="field"><label>Fiyat ₺</label><input name="price" type="number" required></div>
          <div class="field"><label>Eski fiyat</label><input name="oldPrice" type="number"></div>
          <div class="field"><label>Stok</label><input name="stock" type="number" required value="10"></div>
          <div class="field"><label>Renk</label><input name="color" required placeholder="Siyah"></div>
          <div class="field"><label>Görsel URL</label><input name="image" placeholder="https://..."></div>
          <div class="field" style="grid-column:1/-1"><label>Açıklama</label><textarea name="description"></textarea></div>
          <div><button class="btn btn-primary" type="submit">Kaydet</button> <button class="btn btn-ghost" type="reset">Temizle</button></div>
        </form>
      </div>
      <div class="card" style="padding:16px;margin-bottom:14px">
        <h3>Güvenli ürün görseli yükle</h3>
        <form id="product-image-form" class="grid-2">
          <div class="field"><label>Ürün</label><select name="productId" required>
            ${list.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}
          </select></div>
          <div class="field"><label>Görsel (JPG, PNG, WebP)</label>
            <input type="file" name="image" accept="image/jpeg,image/png,image/webp" required>
          </div>
          <div><button class="btn btn-primary" type="submit">Görseli yükle</button></div>
        </form>
      </div>
      <div class="card" style="padding:16px;overflow:auto">
        <table class="table">
          <tr><th>Ürün</th><th>Kategori</th><th>Fiyat</th><th>Stok</th><th></th></tr>
          ${list.map((p) => `<tr>
            <td>${p.name}<div class="muted">${p.brand}</div></td>
            <td>${p.category}</td>
            <td>${money(p.price)}</td>
            <td>${p.stock}</td>
            <td>
              <button class="btn btn-ghost btn-sm" data-edit="${p.id}">Düzenle</button>
              <button class="btn btn-danger btn-sm" data-del="${p.id}">Sil</button>
            </td>
          </tr>`).join("")}
        </table>
      </div>`;
  }

  function orders() {
    const list = CevikStore.orders();
    document.getElementById("admin-orders").innerHTML = `
      <div class="card" style="padding:16px;overflow:auto">
        <table class="table">
          <tr><th>No</th><th>Tarih</th><th>Müşteri</th><th>Tutar</th><th>Durum</th><th>Ödeme/Kargo</th></tr>
          ${list.map((o) => {
            const u = CevikStore.users().find((x) => x.id === o.userId);
            return `<tr>
              <td>${o.id}<div class="muted">${o.items.map((i) => i.name).join(", ")}</div>
                ${o.prescriptionUploadId ? `<button type="button" class="btn btn-ghost btn-sm" data-order-prescription="${o.prescriptionUploadId}">Reçeteyi güvenli aç</button>` : ""}
              </td>
              <td>${new Date(o.createdAt).toLocaleString("tr-TR")}</td>
              <td>${u ? u.name : o.userId}</td>
              <td>${money(o.total)}</td>
              <td>
                <select data-status="${o.id}">
                  ${Object.keys(labels).map((k) => `<option value="${k}" ${o.status === k ? "selected" : ""}>${labels[k]}</option>`).join("")}
                </select>
              </td>
              <td>
                ${o.paymentStatus === "paid" && o.paymentId ? `<button type="button" class="btn btn-danger btn-sm" data-refund="${o.paymentId}">İade et</button>` : ""}
                ${o.paymentStatus === "pending" && o.paymentId ? `<button type="button" class="btn btn-ghost btn-sm" data-reconcile="${o.paymentId}">Ödemeyi uzlaştır</button>` : ""}
                <button type="button" class="btn btn-ghost btn-sm" data-create-shipment="${o.id}" ${o.status === "kargo" || o.trackingNumber ? "disabled" : ""}>${o.trackingNumber || "Gönderi oluştur"}</button>
              </td>
            </tr>`;
          }).join("")}
        </table>
      </div>`;
  }

  function users() {
    document.getElementById("admin-users").innerHTML = `
      <p class="muted">E-posta ve telefonlar maskelidir. “Bilgiyi göster” açık hali getirir ve denetim kaydına yazılır.</p>
      <div class="card" style="padding:16px;overflow:auto">
        <table class="table">
          <tr><th>Ad</th><th>E-posta</th><th>Telefon</th><th>Rol</th><th>Kayıt</th><th></th></tr>
          ${CevikStore.users().map((u) => `<tr>
            <td>${u.name}</td><td data-contact="email">${u.email}</td><td data-contact="phone">${u.phone || "—"}</td>
            <td>
              <select data-role="${u.id}">
                <option value="customer" ${u.role === "customer" ? "selected" : ""}>Müşteri</option>
                <option value="admin" ${u.role === "admin" ? "selected" : ""}>Yönetici</option>
              </select>
            </td>
            <td>${u.createdAt}</td>
            <td>${u.id === user.id ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-reveal="${u.id}">Bilgiyi göster</button>`}</td>
          </tr>`).join("")}
        </table>
      </div>`;
  }

  function campaigns() {
    const list = CevikStore.campaigns();
    document.getElementById("admin-campaigns").innerHTML = `
      <div class="card" style="padding:16px">
        ${list.map((c) => `
          <form class="camp-form" data-id="${c.id}" style="margin-bottom:18px;padding-bottom:18px;border-bottom:1px solid var(--line)">
            <div class="grid-2">
              <div class="field"><label>Başlık</label><input name="title" value="${c.title}"></div>
              <div class="field"><label>Rozet</label><input name="badge" value="${c.badge}"></div>
            </div>
            <div class="field"><label>Metin</label><textarea name="subtitle">${c.subtitle}</textarea></div>
            <div class="grid-2">
              <div class="field"><label>Buton</label><input name="cta" value="${c.cta}"></div>
              <div class="field"><label>Link</label><input name="href" value="${c.href}"></div>
            </div>
            <button class="btn btn-primary btn-sm" type="submit">Kampanyayı kaydet</button>
          </form>`).join("")}
      </div>`;
  }

  function sales() {
    const open = CevikStore.salesEnabled();
    document.getElementById("admin-sales").innerHTML = `
      <div class="card" style="padding:20px;max-width:640px">
        <h3>Sitede satış</h3>
        <p class="muted">Kapalıyken vitrin, ürünler, üyelik ve iletişim açık kalır. Müşteriler fiyat, stok, sepete ekleme, sepet, ödeme ve kart bilgisi alanlarını görmez. Satışı açtığınızda bu adımlar geri gelir.${CevikStore.catalogOnly?.() ? " CATALOG_ONLY açık; satış bu sunucuda açılamaz." : ""}</p>
        <p><span class="status ${open ? "teslim" : "iptal"}">${open ? "Satış açık" : "Satış kapalı — sunum modu"}</span></p>
        <form id="sales-form">
          <label class="sales-switch">
            <input type="checkbox" name="salesEnabled" ${open ? "checked" : ""}>
            <span>Sitede satışı aç (sepet, ödeme, kart)</span>
          </label>
          <div style="margin-top:16px">
            <button class="btn btn-primary" type="submit">Ayarları kaydet</button>
          </div>
        </form>
      </div>`;
  }

  const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const count = (value) => Number(value).toLocaleString("tr-TR");
  const monthName = (value, options) => new Date(`${value}-01T00:00:00`).toLocaleDateString("tr-TR", options);

  function reportTable(head, rows) {
    return rows.length
      ? `<div style="overflow:auto"><table class="table report-table"><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>${
        rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</table></div>`
      : `<p class="muted">Kayıt yok.</p>`;
  }

  function salesChart(monthly) {
    if (!monthly.length) return `<p class="muted">Henüz satış yok.</p>`;
    const max = Math.max(...monthly.map((m) => Number(m.revenue)));
    return `<div class="bar-chart" role="img" aria-label="Aylık ciro sütun grafiği; değerler aşağıdaki tabloda">
      ${monthly.map((m) => `
        <div class="bar-slot" tabindex="0">
          <div class="bar-tip"><b>${money(Number(m.revenue))}</b>${monthName(m.month, { month: "long", year: "numeric" })}<br>${count(m.orders)} sipariş · ${count(m.units)} ürün</div>
          <div class="bar-area"><div class="bar" style="height:${(100 * Number(m.revenue) / max).toFixed(1)}%"></div></div>
          <span>${monthName(m.month, { month: "short" })}</span>
        </div>`).join("")}
    </div>`;
  }

  async function reports() {
    const target = document.getElementById("admin-reports");
    target.innerHTML = `<div class="card" style="padding:16px"><p class="muted">Raporlar yükleniyor…</p></div>`;
    try {
      const r = await CevikApi.request("/admin/reports");
      const s = r.summary;
      const share = (row) => row.map((x) => [x.brand || x.category, count(x.orders), count(x.units), money(Number(x.revenue))]);
      target.innerHTML = `
        <div class="kpi">
          <div class="card"><div class="tiny">Net ciro</div><b>${money(Number(s.revenue))}</b></div>
          <div class="card"><div class="tiny">Satış</div><b>${count(s.orders)}</b></div>
          <div class="card"><div class="tiny">Satılan ürün</div><b>${count(s.units)}</b></div>
          <div class="card"><div class="tiny">Ortalama sepet</div><b>${money(Number(s.average_order))}</b></div>
        </div>
        <p class="muted">İptaller ve ödemesi gelmemiş kart/havale siparişleri dahil değildir. Ciro ve aylık satış 15 dakikada bir yenilenir.
          <button type="button" class="btn btn-ghost btn-sm" data-refresh-reports>Şimdi yenile</button></p>
        <div class="card report-card">
          <h3>Aylık ciro</h3>
          ${salesChart(r.monthly)}
          <details><summary>Tablo olarak göster</summary>
          ${reportTable(["Ay", "Sipariş", "Ürün", "Ciro", "Önceki aya göre"], r.monthly.map((m) => [
            monthName(m.month, { month: "long", year: "numeric" }), count(m.orders), count(m.units), money(Number(m.revenue)),
            m.change_percent == null ? "—" : `${Number(m.change_percent) > 0 ? "+" : ""}${Number(m.change_percent).toLocaleString("tr-TR")} %`
          ]))}</details>
        </div>
        <div class="grid-2">
          <div class="card report-card"><h3>Çok satanlar <small class="muted">son 1 yıl</small></h3>
            ${reportTable(["Ürün", "SKU", "Adet", "Ciro"], r.topProducts.map((p) => [p.product_name, p.sku, count(p.units), money(Number(p.revenue))]))}</div>
          <div class="card report-card"><h3>Kritik stok <small class="muted">5 ve altı</small></h3>
            ${reportTable(["Ürün", "Renk", "Stok", "Ayrılan", "Satılabilir"], r.lowStock.map((p) => [p.product_name, p.color, count(p.stock_quantity), count(p.reserved_quantity), count(p.available)]))}</div>
          <div class="card report-card"><h3>Markalar</h3>${reportTable(["Marka", "Sipariş", "Adet", "Ciro"], share(r.brands))}</div>
          <div class="card report-card"><h3>Kategoriler</h3>${reportTable(["Kategori", "Sipariş", "Adet", "Ciro"], share(r.categories))}</div>
        </div>
        <div class="card report-card">
          <h3>En çok alışveriş yapan müşteriler <small class="muted">maskeli</small></h3>
          ${reportTable(["Müşteri", "E-posta", "Telefon", "Sipariş", "Toplam"], r.customers.map((c) => [
            c.name_masked, c.email_masked, c.phone_masked || "—", count(c.order_count), money(Number(c.total_spent))]))}
        </div>`;
    } catch (error) {
      target.innerHTML = `<div class="card" style="padding:16px">${esc(error.message)}</div>`;
    }
  }

  async function brands() {
    const target = document.getElementById("admin-brands");
    target.innerHTML = `<div class="card" style="padding:16px"><p class="muted">Markalar yükleniyor…</p></div>`;
    try {
      const { brands: list } = await CevikApi.request("/admin/brands");
      target.innerHTML = `
        <div class="card" style="padding:16px;margin-bottom:14px">
          <h3>Yeni marka</h3>
          <p class="muted">Adı kaydedince vitrin filtresine düşer. Ürünlerdeki markayı değiştirmek için aşağıdaki satırı düzenleyin; bağlı ürünler otomatik güncellenir.</p>
          <form id="brand-new" class="grid-2">
            <div class="field"><label>Marka adı</label><input name="name" required placeholder="Örn. Ray-Ban"></div>
            <div style="align-self:end"><button class="btn btn-primary" type="submit">Ekle</button></div>
          </form>
        </div>
        <div class="card" style="padding:16px;overflow:auto">
          <table class="table">
            <tr><th>Marka</th><th>Ürün</th><th></th></tr>
            ${list.map((brand) => `<tr>
              <td>
                <form class="brand-rename" data-id="${brand.id}" style="display:flex;gap:8px;align-items:center">
                  <input name="name" value="${brand.name}" required style="min-width:180px">
                  <button class="btn btn-ghost btn-sm" type="submit">Kaydet</button>
                </form>
              </td>
              <td>${brand.product_count}</td>
              <td class="muted">${brand.slug}</td>
            </tr>`).join("")}
          </table>
        </div>`;
    } catch (error) {
      target.innerHTML = `<div class="card" style="padding:16px">${error.message}</div>`;
    }
  }

  async function phases() {
    const target = document.getElementById("admin-phases");
    target.innerHTML = `<div class="card" style="padding:16px"><p class="muted">Faz raporu yükleniyor…</p></div>`;
    try {
      const { phases: list } = await CevikApi.request("/admin/phases");
      target.innerHTML = `
        <div class="card" style="padding:16px">
          <p class="muted">Admin her fazı kabul kriterleri tamamlandıktan sonra doğrular. “Doğrulandı” canlı sağlayıcı anahtarları ve gerçek kabul testi olmadan seçilmemelidir.</p>
          ${list.map((phase) => `
            <form class="phase-form" data-id="${phase.id}" style="padding:14px 0;border-bottom:1px solid var(--line)">
              <h3>${phase.title}</h3>
              <ul>${(phase.acceptance || []).map((item) => `<li>${item}</li>`).join("")}</ul>
              <div class="grid-2">
                <div class="field"><label>Durum</label><select name="status">
                  ${[
                    ["planned", "Planlandı"], ["in_progress", "Devam ediyor"],
                    ["blocked", "Bloke"], ["ready", "Hazır"], ["verified", "Doğrulandı"]
                  ].map(([value, label]) => `<option value="${value}" ${phase.status === value ? "selected" : ""}>${label}</option>`).join("")}
                </select></div>
                <div class="field"><label>Admin notu</label><input name="note" value="${phase.last_report?.note || ""}"></div>
              </div>
              <button class="btn btn-primary btn-sm" type="submit">Faz raporunu kaydet</button>
            </form>`).join("")}
        </div>`;
    } catch (error) {
      target.innerHTML = `<div class="card" style="padding:16px">${error.message}</div>`;
    }
  }

  function refresh() {
    dash(); products(); orders(); users(); campaigns(); sales();
  }

  document.querySelector(".admin-side").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-admin]");
    if (btn) {
      pane(btn.dataset.admin);
      if (btn.dataset.admin === "phases") phases();
      if (btn.dataset.admin === "brands") brands();
      if (btn.dataset.admin === "reports") reports();
    }
  });
  document.getElementById("admin-out").addEventListener("click", () => {
    CevikStore.logout();
    location.href = "auth.html";
  });

  document.querySelector(".admin-main").addEventListener("submit", async (e) => {
    if (e.target.id === "brand-new" || e.target.classList.contains("brand-rename")) {
      e.preventDefault();
      const name = new FormData(e.target).get("name");
      const renameId = e.target.dataset.id;
      try {
        if (renameId) {
          await CevikApi.request(`/admin/brands/${encodeURIComponent(renameId)}`, {
            method: "PATCH",
            body: JSON.stringify({ name })
          });
          toast("Marka güncellendi");
        } else {
          await CevikApi.request("/admin/brands", {
            method: "POST",
            body: JSON.stringify({ name })
          });
          toast("Marka eklendi");
        }
        await CevikStore.hydrate();
        brands();
        products();
      } catch (error) {
        toast(error.message);
      }
      return;
    }
    if (e.target.id === "prod-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const id = fd.get("pid") || ("p-" + Date.now().toString(36));
      const existing = CevikStore.product(id) || {};
      CevikStore.upsertProduct({
        ...existing,
        id,
        sku: existing.sku || id.toUpperCase(),
        name: fd.get("name"),
        brand: fd.get("brand"),
        category: fd.get("category"),
        gender: existing.gender || "unisex",
        shape: existing.shape || "kare",
        color: fd.get("color"),
        colors: existing.colors || [fd.get("color")],
        price: Number(fd.get("price")),
        oldPrice: fd.get("oldPrice") ? Number(fd.get("oldPrice")) : null,
        stock: Number(fd.get("stock")),
        featured: existing.featured || false,
        campaign: existing.campaign || null,
        rating: existing.rating || 5,
        reviews: existing.reviews || 0,
        material: existing.material || "Asetat",
        size: existing.size || "52-18-145",
        tags: existing.tags || ["yeni"],
        image: fd.get("image") || existing.image || "https://images.unsplash.com/photo-1574258495973-f010dfbb5371?auto=format&fit=crop&w=900&q=80",
        gallery: existing.gallery || [],
        description: fd.get("description") || "",
        highlights: existing.highlights || ["Admin ile eklendi"]
      });
      toast("Ürün kaydedildi");
      e.target.reset();
      products();
    }
    if (e.target.classList.contains("camp-form")) {
      e.preventDefault();
      const fd = new FormData(e.target);
      const list = CevikStore.campaigns();
      const c = list.find((x) => x.id === e.target.dataset.id);
      Object.assign(c, { title: fd.get("title"), badge: fd.get("badge"), subtitle: fd.get("subtitle"), cta: fd.get("cta"), href: fd.get("href") });
      CevikStore.saveCampaigns(list);
      CevikApi.request(`/admin/campaigns/${encodeURIComponent(c.id)}`, {
        method: "PUT",
        body: JSON.stringify(c)
      }).catch((error) => toast(`Eşitleme başarısız: ${error.message}`));
      toast("Kampanya güncellendi");
    }
    if (e.target.id === "product-image-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const button = e.target.querySelector("button");
      button.disabled = true;
      try {
        await CevikUploads.productImage(fd.get("image"), fd.get("productId"));
        await CevikStore.hydrate();
        toast("Ürün görseli yüklendi.");
        products();
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    }
    if (e.target.id === "sales-form") {
      e.preventDefault();
      const enabled = e.target.salesEnabled.checked === true;
      try {
        const result = await CevikApi.request("/admin/settings", {
          method: "PATCH",
          body: JSON.stringify({ salesEnabled: enabled })
        });
        CevikStore.setSalesEnabled(result.salesEnabled);
        toast(result.salesEnabled ? "Sitede satış açıldı." : "Satış kapatıldı; site sunum modunda.");
        dash();
        sales();
      } catch (error) {
        toast(error.message);
      }
    }
    if (e.target.classList.contains("phase-form")) {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await CevikApi.request(`/admin/phases/${encodeURIComponent(e.target.dataset.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: fd.get("status"), report: { note: fd.get("note"), reviewedAt: new Date().toISOString() } })
        });
        toast("Faz raporu kaydedildi.");
        await phases();
      } catch (error) {
        toast(error.message);
      }
    }
  });

  document.querySelector(".admin-main").addEventListener("click", (e) => {
    const edit = e.target.closest("[data-edit]");
    const del = e.target.closest("[data-del]");
    const shipment = e.target.closest("[data-create-shipment]");
    const refund = e.target.closest("[data-refund]");
    const reconcile = e.target.closest("[data-reconcile]");
    const prescription = e.target.closest("[data-order-prescription]");
    const reveal = e.target.closest("[data-reveal]");
    const refreshReports = e.target.closest("[data-refresh-reports]");
    if (reveal) {
      reveal.disabled = true;
      CevikApi.request(`/admin/users/${encodeURIComponent(reveal.dataset.reveal)}/contact`, { method: "POST" })
        .then((contact) => {
          const row = reveal.closest("tr");
          row.querySelector('[data-contact="email"]').textContent = contact.email;
          row.querySelector('[data-contact="phone"]').textContent = contact.phone || "—";
          reveal.remove();
        })
        .catch((error) => {
          reveal.disabled = false;
          toast(error.message);
        });
    }
    if (refreshReports) {
      refreshReports.disabled = true;
      CevikApi.request("/admin/reports/refresh", { method: "POST" })
        .then(reports)
        .then(() => toast("Raporlar yenilendi."))
        .catch((error) => {
          refreshReports.disabled = false;
          toast(error.message);
        });
    }
    if (edit) {
      const p = CevikStore.product(edit.dataset.edit);
      const f = document.getElementById("prod-form");
      f.pid.value = p.id;
      f.name.value = p.name;
      f.brand.value = p.brand;
      f.category.value = p.category;
      f.price.value = p.price;
      f.oldPrice.value = p.oldPrice || "";
      f.stock.value = p.stock;
      f.color.value = p.color;
      f.image.value = p.image;
      f.description.value = p.description;
      pane("products");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (del) {
      if (confirm("Ürün silinsin mi?")) {
        CevikStore.deleteProduct(del.dataset.del);
        toast("Ürün silindi");
        products();
      }
    }
    if (shipment) {
      shipment.disabled = true;
      CevikApi.request(`/admin/orders/${encodeURIComponent(shipment.dataset.createShipment)}/shipment`, { method: "POST" })
        .then(async () => {
          await CevikStore.hydrate();
          toast("Yurtiçi Kargo gönderisi oluşturuldu.");
          orders();
        })
        .catch((error) => {
          shipment.disabled = false;
          toast(error.message);
        });
    }
    if (refund && confirm("Ödeme İyzico üzerinden iade edilip sipariş iptal edilsin mi?")) {
      refund.disabled = true;
      CevikApi.request(`/admin/payments/${encodeURIComponent(refund.dataset.refund)}/refund`, { method: "POST" })
        .then(async () => {
          await CevikStore.hydrate();
          toast("Ödeme iade edildi.");
          orders();
        })
        .catch((error) => {
          refund.disabled = false;
          toast(error.message);
        });
    }
    if (reconcile) {
      reconcile.disabled = true;
      CevikApi.request(`/admin/payments/${encodeURIComponent(reconcile.dataset.reconcile)}/reconcile`, { method: "POST" })
        .then(async () => {
          await CevikStore.hydrate();
          toast("Ödeme durumu İyzico ile uzlaştırıldı.");
          orders();
        })
        .catch((error) => {
          reconcile.disabled = false;
          toast(error.message);
        });
    }
    if (prescription) {
      CevikUploads.access(prescription.dataset.orderPrescription)
        .then(({ url }) => window.open(url, "_blank", "noopener"))
        .catch((error) => toast(error.message));
    }
  });

  document.querySelector(".admin-main").addEventListener("change", (e) => {
    if (e.target.dataset.status) {
      CevikStore.setOrderStatus(e.target.dataset.status, e.target.value);
      toast("Sipariş durumu güncellendi");
    }
    if (e.target.dataset.role) {
      CevikStore.updateUser(e.target.dataset.role, { role: e.target.value });
      toast("Rol güncellendi");
    }
  });

  refresh();
});

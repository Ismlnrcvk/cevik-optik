document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { money, productCard, toast, requireAuth } = CevikUI;
  const user = requireAuth();
  if (!user) return;

  const labels = { hazirlaniyor: "Hazırlanıyor", kargo: "Kargoda", teslim: "Teslim edildi", iptal: "İptal" };

  function paint() {
    const me = CevikStore.currentUser();
    document.getElementById("hi").textContent = me.name.split(" ")[0];
    document.getElementById("pane-info").innerHTML = `
      <h3>Kişisel bilgiler</h3>
      <form id="info-form">
        <div class="field"><label>Ad soyad</label><input name="name" value="${me.name}" required></div>
        <div class="field"><label>E-posta</label><input name="email" type="email" value="${me.email}" required></div>
        <div class="field"><label>Telefon</label><input name="phone" value="${me.phone || ""}"></div>
        <div class="field"><label>Yeni şifre (opsiyonel)</label><input name="password" type="password" minlength="6" placeholder="Değiştirmek için yazın"></div>
        <button class="btn btn-primary" type="submit">Kaydet</button>
      </form>
      <p class="muted">Üyelik: ${me.createdAt} · Rol: ${me.role === "admin" ? "Yönetici" : "Müşteri"}
        ${me.role === "admin" ? ` · <a href="admin.html">Yönetim paneline git</a>` : ""}</p>`;

    const orders = CevikStore.userOrders(me.id);
    document.getElementById("pane-orders").innerHTML = orders.length ? `
      <h3>Siparişler</h3>
      <table class="table">
        <tr><th>No</th><th>Tarih</th><th>Durum</th><th>Tutar</th></tr>
        ${orders.map((o) => `<tr>
          <td><a href="siparis.html?id=${o.id}">${o.id}</a></td>
          <td>${new Date(o.createdAt).toLocaleDateString("tr-TR")}</td>
          <td><span class="status ${o.status}">${labels[o.status] || o.status}</span></td>
          <td>${money(o.total)}</td>
        </tr>`).join("")}
      </table>` : `<div class="empty">Henüz siparişiniz yok.</div>`;

    document.getElementById("pane-prescriptions").innerHTML = `
      <h3>Reçetelerim</h3>
      <p class="muted">Reçeteler özel sağlık verisidir. Dosyanız özel depolama alanında tutulur ve yalnızca süreli bağlantıyla açılır.</p>
      <form id="prescription-form">
        <div class="field"><label>Reçete (PDF, JPG veya PNG · en fazla 10 MB)</label>
          <input type="file" name="prescription" accept=".pdf,image/jpeg,image/png" required>
        </div>
        <label style="display:flex;gap:9px;align-items:flex-start;margin:12px 0">
          <input type="checkbox" name="healthConsent" required style="margin-top:3px">
          <span><a href="yasal.html#acik-riza" target="_blank">Reçete verisinin işlenmesine ilişkin açık rıza metnini</a> okudum ve onaylıyorum.</span>
        </label>
        <button class="btn btn-primary" type="submit">Reçeteyi güvenli yükle</button>
      </form>
      <div id="prescription-list" style="margin-top:18px"><p class="muted">Dosyalar yükleniyor…</p></div>`;

    const addrs = CevikStore.addresses(me.id);
    document.getElementById("pane-addr").innerHTML = `
      <h3>Adresler</h3>
      ${addrs.map((a) => `<article class="card" style="padding:12px;margin-bottom:10px">
        <b>${a.title}</b> ${a.isDefault ? '<span class="chip">Varsayılan</span>' : ""}
        <p class="muted">${a.fullName} · ${a.phone}<br>${a.line}<br>${a.district} / ${a.city}</p>
        <button class="btn btn-ghost btn-sm" data-del-addr="${a.id}" type="button">Sil</button>
      </article>`).join("") || `<p class="muted">Kayıtlı adres yok.</p>`}
      <form id="addr-form">
        <h4>Yeni adres</h4>
        <div class="grid-2">
          <div class="field"><label>Başlık</label><input name="title" required placeholder="Ev / İş"></div>
          <div class="field"><label>Ad soyad</label><input name="fullName" required value="${me.name}"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>Telefon</label><input name="phone" required></div>
          <div class="field"><label>İl</label><input name="city" required placeholder="Bursa"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>İlçe</label><input name="district" required></div>
          <div class="field"><label>Adres</label><input name="line" required></div>
        </div>
        <label class="muted"><input type="checkbox" name="isDefault" checked> Varsayılan teslimat</label>
        <div style="margin-top:10px"><button class="btn btn-primary" type="submit">Adresi kaydet</button></div>
      </form>`;

    const favs = CevikStore.wishlist().map((id) => CevikStore.product(id)).filter(Boolean);
    document.getElementById("pane-fav").innerHTML = favs.length
      ? `<h3>Favoriler</h3><div class="grid-3">${favs.map(productCard).join("")}</div>`
      : `<div class="empty">Favori ürün yok. Kalp ikonuna basarak ekleyin.</div>`;
  }

  document.querySelector(".side-nav").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pane]");
    if (!btn) return;
    document.querySelectorAll(".side-nav button").forEach((b) => b.classList.toggle("on", b === btn));
    document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.id === "pane-" + btn.dataset.pane));
    if (btn.dataset.pane === "prescriptions") loadPrescriptions();
  });

  document.getElementById("logout").addEventListener("click", () => {
    CevikStore.logout();
    location.href = "index.html";
  });

  document.querySelector(".profile").addEventListener("submit", async (e) => {
    if (e.target.id === "info-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const patch = { name: fd.get("name"), email: fd.get("email"), phone: fd.get("phone") };
      if (fd.get("password")) patch.password = fd.get("password");
      CevikStore.updateUser(user.id, patch);
      toast("Bilgiler kaydedildi");
      paint();
    }
    if (e.target.id === "addr-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      CevikStore.saveAddress(user.id, {
        title: fd.get("title"),
        fullName: fd.get("fullName"),
        phone: fd.get("phone"),
        city: fd.get("city"),
        district: fd.get("district"),
        line: fd.get("line"),
        isDefault: fd.get("isDefault") === "on"
      });
      toast("Adres kaydedildi");
      paint();
    }
    if (e.target.id === "prescription-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const button = e.target.querySelector("button");
      button.disabled = true;
      try {
        await CevikUploads.prescription(
          fd.get("prescription"),
          fd.get("healthConsent") === "on"
        );
        toast("Reçete güvenli biçimde yüklendi.");
        e.target.reset();
        await loadPrescriptions();
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    }
  });

  document.querySelector(".profile").addEventListener("click", (e) => {
    const del = e.target.closest("[data-del-addr]");
    if (del) {
      CevikStore.deleteAddress(user.id, del.dataset.delAddr);
      toast("Adres silindi");
      paint();
    }
    const file = e.target.closest("[data-open-upload]");
    if (file) {
      CevikUploads.access(file.dataset.openUpload)
        .then(({ url }) => window.open(url, "_blank", "noopener"))
        .catch((error) => toast(error.message));
    }
    const removeUpload = e.target.closest("[data-delete-upload]");
    if (removeUpload && confirm("Reçete kalıcı olarak silinsin mi?")) {
      CevikUploads.remove(removeUpload.dataset.deleteUpload)
        .then(() => {
          toast("Reçete silindi.");
          loadPrescriptions();
        })
        .catch((error) => toast(error.message));
    }
  });

  async function loadPrescriptions() {
    const target = document.getElementById("prescription-list");
    if (!target) return;
    try {
      const uploads = (await CevikUploads.list()).filter((item) => item.kind === "prescription" && item.status !== "deleted");
      target.innerHTML = uploads.length ? uploads.map((item) => `
        <article class="card" style="padding:12px;margin-top:8px">
          <b>${item.original_name}</b>
          <div class="muted">${new Date(item.created_at).toLocaleString("tr-TR")} · ${item.status}</div>
          ${item.status === "ready" ? `<button type="button" class="btn btn-ghost btn-sm" data-open-upload="${item.id}">60 saniyelik bağlantıyla aç</button>` : ""}
          <button type="button" class="btn btn-danger btn-sm" data-delete-upload="${item.id}">Sil</button>
        </article>`).join("") : `<p class="muted">Yüklenmiş reçete yok.</p>`;
    } catch (error) {
      target.textContent = error.message;
    }
  }

  paint();
});

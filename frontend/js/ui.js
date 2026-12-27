/* Çevik Optik — ortak başlık, arama, sepet sayacı, toast */

(function () {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function money(n) {
    return new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 0 }).format(n);
  }

  function salesOpen() {
    return CevikStore.salesEnabled();
  }

  function productPriceHTML(p, style) {
    if (!salesOpen()) return "";
    const extra = style ? ` style="${style}"` : "";
    return `<div class="price"${extra}>${money(p.price)}${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ""}</div>`;
  }

  function toast(msg) {
    let el = $(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function svg(name) {
    const icons = {
      search: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="8" cy="8" r="6"/><path d="M13 13l4 4"/></svg>',
      user: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="6" r="3"/><path d="M3 16c1.2-3 3.2-4.5 6-4.5S13.8 13 15 16"/></svg>',
      bag: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h10l-1 10H5L4 6z"/><path d="M7 6V5a2 2 0 0 1 4 0v1"/></svg>',
      heart: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 15s-6-3.8-6-7.2A3.3 3.3 0 0 1 9 5.2a3.3 3.3 0 0 1 6 2.6C15 11.2 9 15 9 15z"/></svg>',
      menu: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 5h12M3 9h12M3 13h12"/></svg>',
      logo: '<svg width="22" height="14" viewBox="0 0 22 14" fill="none"><circle cx="7" cy="7" r="5.2" stroke="#fff" stroke-width="1.7"/><circle cx="15" cy="7" r="5.2" stroke="#fff" stroke-width="1.7"/><path d="M7 7h8" stroke="#fff" stroke-width="1.2"/></svg>'
    };
    return icons[name] || "";
  }

  function headerHTML() {
    const user = CevikStore.currentUser();
    const count = CevikStore.cartCount();
    const page = (location.pathname.split("/").pop() || "index.html").toLowerCase();
    const currentHref = page + location.search;
    const nav = [
      ["index.html", "Ana sayfa"],
      ["urunler.html?cinsiyet=kadin", "Kadın"],
      ["urunler.html?cinsiyet=erkek", "Erkek"],
      ["urunler.html?cinsiyet=unisex", "Unisex"],
      ["urunler.html?kategori=gunes", "Güneş"],
      ["urunler.html?kategori=optik", "Optik"],
      ["urunler.html?kategori=cocuk", "Çocuk"],
      ["yuz-analizi.html", "Yüzüne göre seç"],
      ["iletisim.html", "Mağaza"]
    ];
    return `
      <div class="announce">${CevikStore.salesEnabled()
        ? "2500 ₺ üzeri kargo bedava · Online siparişlerde 14 gün cayma hakkı"
        : "Koleksiyonu keşfedin · Online satış yakında · Mağazamız Kestel / Bursa’da sizi bekliyor"}</div>
      <header class="header">
        <div class="header-inner">
          <a class="logo" href="index.html">
            <span class="logo-mark">${svg("logo")}</span>
            <div>Çevik Optik<span>Kestel / Bursa</span></div>
          </a>
          <form class="search" id="header-search" autocomplete="off">
            <input name="q" placeholder="Çerçeve, marka veya kategori ara…" aria-label="Ara" />
            <span class="search-ico">${svg("search")}</span>
            <div class="search-drop" id="search-drop"></div>
          </form>
          <div class="header-actions">
            <button class="icon-btn menu-toggle" type="button" data-menu aria-label="Menü">${svg("menu")}</button>
            <a class="icon-btn" href="${user ? "profil.html" : "auth.html"}" aria-label="Hesap" title="${user ? user.name : "Giriş"}">${svg("user")}</a>
            ${CevikStore.salesEnabled() ? `<a class="icon-btn" href="sepet.html" aria-label="Sepet">${svg("bag")}${count ? `<span class="badge-count">${count}</span>` : ""}</a>` : ""}
          </div>
        </div>
        <nav class="nav">
          ${nav.map(([href, label]) => `<a class="${currentHref === href || (href === "index.html" && page === "index.html") ? "active" : ""}" href="${href}">${label}</a>`).join("")}
          ${user?.role === "admin" ? `<a href="admin.html">Admin</a>` : ""}
        </nav>
        <nav class="mobile-nav" id="mobile-nav">
          ${nav.map(([href, label]) => `<a href="${href}">${label}</a>`).join("")}
          ${user?.role === "admin" ? `<a href="admin.html">Yönetim paneli</a>` : ""}
        </nav>
        <form class="search mobile" id="header-search-m" autocomplete="off">
          <input name="q" placeholder="Ara…" aria-label="Ara" />
          <span class="search-ico">${svg("search")}</span>
        </form>
      </header>`;
  }

  function footerHTML() {
    const b = CevikData.brand;
    const user = CevikStore.currentUser();
    return `
      <footer class="footer">
        <div class="wrap footer-grid">
          <div>
            <div class="tiny">Çevik Optik</div>
            <h3>Görmek, hissetmektir.</h3>
            <p class="muted" style="color:#b7b2a8">Kestel’de çerçeve, cam ve güneş. Optisyen danışmanlığı, yerinde deneme ve vida-ped bakımı.</p>
          </div>
          <div>
            <h3>Keşfet</h3>
            <p><a href="urunler.html?kategori=optik">Optik çerçeve</a><br>
            <a href="urunler.html?kategori=gunes">Güneş gözlüğü</a><br>
            <a href="urunler.html?kategori=mavi-isik">Mavi ışık</a><br>
            <a href="urunler.html?kategori=cocuk">Çocuk</a></p>
          </div>
          <div>
            <h3>Hesap</h3>
            <p><a href="auth.html">Giriş / Kayıt</a><br>
            <a href="profil.html">Profilim</a>${CevikStore.salesEnabled() ? `<br>
            <a href="sepet.html">Sepet</a>` : ""}${user?.role === "admin" ? `<br>
            <a href="admin.html">Yönetici</a>` : ""}</p>
          </div>
          <div>
            <h3>Mağaza</h3>
            <p>${b.address}<br>${b.hours}<br>${b.phone}<br>${b.email}</p>
          </div>
        </div>
        <div class="wrap foot-bottom">
          <span>© ${new Date().getFullYear()} Çevik Optik · Tüm hakları saklıdır</span>
          <span><a href="yasal.html#kvkk">KVKK</a> · <a href="yasal.html#gizlilik">Gizlilik</a> ·
          <a href="yasal.html#cerez">Çerezler</a> ·
          <a href="yasal.html#mesafeli-satis">Mesafeli satış</a> · <a href="yasal.html#cayma-iade">İade</a> ·
          <button type="button" class="linkish" data-cookie-prefs>Çerez tercihleri</button></span>
        </div>
      </footer>`;
  }

  function bindSearch(form) {
    if (!form) return;
    const input = form.querySelector("input");
    const drop = form.querySelector(".search-drop") || $("#search-drop");
    let timer;
    const render = () => {
      if (!drop) return;
      const q = input.value.trim().toLowerCase();
      clearTimeout(timer);
      if (q.length < 2) { drop.classList.remove("open"); drop.innerHTML = ""; return; }
      const hits = CevikStore.products().filter((p) =>
        [p.name, p.brand, p.category, p.color, ...(p.tags || [])].join(" ").toLowerCase().includes(q)
      ).slice(0, 6);
      show(hits);
      // Yazma durunca veritabanındaki arama (yazım hatasına dayanıklı) sonucu tamamlar.
      if (location.protocol !== "file:") {
        timer = setTimeout(async () => {
          try {
            const { productIds } = await CevikApi.request(`/products/search?q=${encodeURIComponent(q)}`);
            if (input.value.trim().toLowerCase() !== q) return;
            const found = productIds.map((id) => CevikStore.product(id)).filter(Boolean);
            show([...new Map([...found, ...hits].map((p) => [p.id, p])).values()].slice(0, 6));
          } catch { /* yerel sonuçlar zaten gösteriliyor */ }
        }, 250);
      }
    };
    const show = (hits) => {
      drop.innerHTML = hits.length
        ? hits.map((p) => {
            const meta = salesOpen()
              ? `${p.brand} · ${money(p.price)}`
              : `${p.brand}${p.color ? " · " + p.color : ""}`;
            return `<a href="urun.html?id=${p.id}"><img src="${p.image}" alt=""><div><b>${p.name}</b><div class="muted">${meta}</div></div></a>`;
          }).join("")
        : `<div class="empty">“${input.value}” için sonuç yok</div>`;
      drop.classList.add("open");
    };
    input.addEventListener("input", render);
    input.addEventListener("focus", render);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = input.value.trim();
      location.href = "urunler.html?q=" + encodeURIComponent(q);
    });
    document.addEventListener("click", (e) => {
      if (drop && !form.contains(e.target)) drop.classList.remove("open");
    });
  }

  function ensureHead() {
    if (!document.querySelector('link[rel="icon"]')) {
      const icon = document.createElement("link");
      icon.rel = "icon";
      icon.type = "image/svg+xml";
      icon.href = "favicon.svg";
      document.head.appendChild(icon);
    }
  }

  function mountChrome() {
    ensureHead();
    document.body.classList.toggle("catalog-mode", !salesOpen());
    if (document.body.dataset.chrome === "none") return;
    document.body.insertAdjacentHTML("afterbegin", headerHTML());
    if (!document.body.dataset.noFooter) document.body.insertAdjacentHTML("beforeend", footerHTML());
    bindSearch($("#header-search"));
    bindSearch($("#header-search-m"));
    $("[data-menu]")?.addEventListener("click", () => $("#mobile-nav")?.classList.toggle("open"));
    const q = new URLSearchParams(location.search).get("q");
    if (q && $("#header-search input")) $("#header-search input").value = q;
    document.body.addEventListener("click", (event) => {
      if (!event.target.closest("[data-cookie-prefs]")) return;
      localStorage.removeItem("cevik_cookie_preferences");
      document.querySelector('[aria-label="Çerez tercihleri"]')?.remove();
      mountCookieBanner(true);
    });
    mountCookieBanner();
  }

  function mountCookieBanner(force) {
    if (!force && localStorage.getItem("cevik_cookie_preferences")) return;
    const banner = document.createElement("section");
    banner.className = "card";
    banner.setAttribute("aria-label", "Çerez tercihleri");
    banner.style.cssText = "position:fixed;z-index:1000;left:16px;right:16px;bottom:16px;max-width:720px;margin:auto;padding:18px;box-shadow:0 18px 60px #0003";
    banner.innerHTML = `
      <b>Çerez ve gizlilik tercihleriniz</b>
      <p class="muted">Siteyi çalıştırmak için zorunlu depolama kullanılır. Analitik tercih isteğe bağlıdır.
      <a href="yasal.html#cerez">Politikayı okuyun</a>.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary btn-sm" type="button" data-cookie="all">Tümüne izin ver</button>
        <button class="btn btn-ghost btn-sm" type="button" data-cookie="necessary">Yalnızca zorunlu</button>
      </div>`;
    banner.addEventListener("click", async (event) => {
      const choice = event.target.closest("[data-cookie]")?.dataset.cookie;
      if (!choice) return;
      const preferences = { necessary: true, analytics: choice === "all", at: new Date().toISOString() };
      localStorage.setItem("cevik_cookie_preferences", JSON.stringify(preferences));
      banner.remove();
      if (CevikStore.currentUser()) {
        CevikApi.request("/consents", {
          method: "POST",
          body: JSON.stringify({
            type: "cookies_analytics",
            version: "2026-11",
            granted: preferences.analytics,
            source: "cookie_banner"
          })
        }).catch(console.warn);
      }
    });
    document.body.appendChild(banner);
  }

  function productCard(p) {
    const wish = CevikStore.inWishlist(p.id);
    const tag = salesOpen() && p.oldPrice
      ? `<span class="chip tag">-%${Math.round((1 - p.price / p.oldPrice) * 100)}</span>`
      : (p.tags || []).includes("yeni") ? `<span class="chip chip-gold tag">Yeni</span>` : "";
    return `
      <article class="product">
        <a class="product-media" href="urun.html?id=${p.id}">
          ${tag}
          <img src="${p.image}" alt="${p.name}">
        </a>
        <button class="wish ${wish ? "on" : ""}" type="button" data-wish="${p.id}" aria-label="Favori">${svg("heart")}</button>
        <div class="product-body">
          <div class="brand">${p.brand}</div>
          <a href="urun.html?id=${p.id}"><h3>${p.name}</h3></a>
          <div class="muted" style="font-size:.85rem">${p.color} · ${p.shape}</div>
          ${productPriceHTML(p)}
          ${salesOpen()
            ? `<button class="btn btn-ghost btn-sm" data-add="${p.id}">Sepete ekle</button>`
            : `<a class="btn btn-ghost btn-sm" href="urun.html?id=${p.id}">İncele</a>`}
        </div>
      </article>`;
  }

  function bindShop(root = document) {
    root.addEventListener("click", (e) => {
      const add = e.target.closest("[data-add]");
      const wish = e.target.closest("[data-wish]");
      if (add) {
        if (!CevikStore.salesEnabled()) return toast("Satışlar yakında açılacak.");
        const res = CevikStore.addToCart({ id: add.dataset.add, qty: 1 });
        if (!res.ok) return toast(res.error);
        toast("Sepete eklendi");
        refreshCount();
      }
      if (wish) {
        const res = CevikStore.toggleWishlist(wish.dataset.wish);
        if (res.needAuth) return (location.href = "auth.html?next=" + encodeURIComponent(location.href));
        wish.classList.toggle("on", res.on);
        toast(res.on ? "Favorilere eklendi" : "Favorilerden çıkarıldı");
      }
    });
  }

  function refreshCount() {
    const n = CevikStore.cartCount();
    const bag = document.querySelector('a.icon-btn[href="sepet.html"]');
    if (!bag) return;
    let b = bag.querySelector(".badge-count");
    if (n && !b) {
      b = document.createElement("span");
      b.className = "badge-count";
      bag.appendChild(b);
    }
    if (b) {
      if (!n) b.remove();
      else b.textContent = n;
    }
  }

  function requireAuth(role) {
    const user = CevikStore.currentUser();
    if (!user) {
      location.href = "auth.html?next=" + encodeURIComponent(location.pathname.split("/").pop() + location.search);
      return null;
    }
    if (role && user.role !== role) {
      location.href = "index.html";
      return null;
    }
    return user;
  }

  window.CevikUI = { $, $$, money, toast, mountChrome, productCard, productPriceHTML, bindShop, refreshCount, requireAuth, svg };
  document.addEventListener("DOMContentLoaded", async () => {
    await CevikStore.ready;
    mountChrome();
    bindShop();
  });
})();

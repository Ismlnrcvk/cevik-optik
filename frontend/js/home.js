document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { money, productCard } = CevikUI;
  const campaigns = CevikStore.campaigns();
  const products = CevikStore.products();
  const heroImgs = [
    "https://images.unsplash.com/photo-1577803645773-f96470509666?auto=format&fit=crop&w=1400&q=80",
    "https://images.unsplash.com/photo-1473496169904-658ba7c44d8a?auto=format&fit=crop&w=1400&q=80",
    "https://images.unsplash.com/photo-1574258495973-f010dfbb5371?auto=format&fit=crop&w=1400&q=80"
  ];
  const featuredIds = ["ko-08", "so-21", "no-05", "lu-30"];

  let i = 0;
  function paintHero() {
    const c = campaigns[i % campaigns.length];
    document.getElementById("hero-badge").textContent = c.badge + " · kampanya";
    document.getElementById("hero-title").innerHTML = c.title.replace(" ", "<br>");
    document.getElementById("hero-sub").textContent = c.subtitle;
    const cta = document.getElementById("hero-cta");
    cta.textContent = c.cta;
    cta.href = c.href;
    document.getElementById("hero-img").src = heroImgs[i % heroImgs.length];
    document.querySelectorAll("#hero-dots .dot").forEach((d, idx) => d.classList.toggle("on", idx === i));
    i = (i + 1) % campaigns.length;
  }
  document.getElementById("hero-dots").innerHTML = campaigns.map((_, idx) => `<button class="dot ${idx === 0 ? "on" : ""}" type="button" data-i="${idx}"></button>`).join("");
  document.getElementById("hero-dots").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-i]");
    if (!btn) return;
    i = Number(btn.dataset.i);
    paintHero();
  });
  paintHero();
  setInterval(paintHero, 5600);

  const feat = products.find((p) => p.id === "ko-08") || products[0];
  document.getElementById("hero-feat").textContent = feat.name + " · " + feat.color;
  const featPrice = document.getElementById("hero-feat-price");
  if (CevikStore.salesEnabled()) {
    featPrice.hidden = false;
    featPrice.textContent = money(feat.price);
  } else {
    featPrice.hidden = true;
    featPrice.textContent = "";
  }
  document.getElementById("hero-feat-link").href = "urun.html?id=" + feat.id;

  const icons = {
    frame: "▣", sun: "☀", screen: "◈", kid: "☺", sport: "▹", case: "▢"
  };
  document.getElementById("cats").innerHTML = CevikData.categories.map((c) => `
    <a class="cat" href="urunler.html?kategori=${c.id}">
      <div class="ico">${icons[c.icon] || "○"}</div>
      <strong>${c.name}</strong>
      <small>${c.blurb}</small>
    </a>`).join("");

  document.getElementById("campaigns").innerHTML = campaigns.map((c) => `
    <a class="campaign ${c.tone}" href="${c.href}">
      <div>
        <div class="tiny">${c.badge}</div>
        <h2>${c.title}</h2>
        <p>${c.subtitle}</p>
      </div>
      <span class="btn ${c.tone === "gold" ? "btn-ghost" : "btn-gold"} btn-sm">${c.cta}</span>
    </a>`).join("");

  document.getElementById("featured").innerHTML = featuredIds
    .map((id) => products.find((p) => p.id === id))
    .filter(Boolean)
    .map(productCard)
    .join("");

  document.getElementById("sun").innerHTML = products
    .filter((p) => p.category === "gunes")
    .slice(0, 4)
    .map(productCard)
    .join("");

  document.getElementById("reviews").innerHTML = CevikData.reviews.map((r) => `
    <article class="card quote">
      <div class="stars">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</div>
      <p>${r.text}</p>
      <strong>${r.name}</strong> <span class="muted">· ${r.city}</span>
    </article>`).join("");
});

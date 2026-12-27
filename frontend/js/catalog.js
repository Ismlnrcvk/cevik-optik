document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  const { productCard, $ } = CevikUI;
  const params = new URLSearchParams(location.search);

  document.getElementById("f-cat").innerHTML = "<h4>Kategori</h4>" + CevikData.categories.map((c) =>
    `<label><input type="checkbox" name="cat" value="${c.id}" ${params.get("kategori") === c.id ? "checked" : ""}/> ${c.name}</label>`
  ).join("");

  document.getElementById("f-brand").innerHTML = "<h4>Marka</h4>" + CevikData.brands.map((b) =>
    `<label><input type="checkbox" name="brand" value="${b}" ${params.get("marka") === b ? "checked" : ""}/> ${b}</label>`
  ).join("");

  const selectedGender = params.get("cinsiyet");
  if (selectedGender) {
    const genderInput = document.querySelector(`input[name="gender"][value="${selectedGender}"]`);
    if (genderInput) genderInput.checked = true;
    const genderLabels = { kadin: "Kadın", erkek: "Erkek", unisex: "Unisex", cocuk: "Çocuk" };
    document.getElementById("cat-lead").textContent = `${genderLabels[selectedGender] || selectedGender} koleksiyonu`;
  }
  const SHAPE_LABELS = {
    kare: "Kare",
    yuvarlak: "Yuvarlak",
    dikdortgen: "Dikdörtgen",
    kedi: "Kedi göz",
    aviator: "Aviator",
    oval: "Oval",
    wrap: "Spor"
  };
  const selectedShapes = (params.get("sekil") || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  selectedShapes.forEach((selectedShape) => {
    const shapeInput = document.querySelector(`input[name="shape"][value="${CSS.escape(selectedShape)}"]`);
    if (shapeInput) shapeInput.checked = true;
  });
  if (selectedShapes.length) {
    document.getElementById("cat-lead").textContent =
      `${selectedShapes.map((shape) => SHAPE_LABELS[shape] || shape).join(", ")} çerçeve önerileri`;
  }

  const qInput = params.get("q") || "";
  if (qInput) document.getElementById("cat-lead").textContent = `“${qInput}” araması`;
  else if (!selectedGender && !selectedShapes.length && CevikStore.salesEnabled()) {
    document.getElementById("cat-lead").textContent = "Filtreleyin, karşılaştırın, sepete alın. Stoklar günceldir.";
  } else if (!selectedGender && !selectedShapes.length) {
    document.getElementById("cat-lead").textContent = "Filtreleyin, karşılaştırın. Fiyat ve stok için Kestel mağazamızı ziyaret edin.";
  }

  if (!CevikStore.salesEnabled()) {
    document.getElementById("f-price")?.remove();
    document.querySelectorAll("#sort option[value^='price']").forEach((option) => option.remove());
  }

  function checked(name) {
    return [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);
  }

  function genderMatches(product, genders) {
    if (!genders.length) return true;
    const child = product.gender === "cocuk" || product.category === "cocuk";
    if (genders.length === 1) {
      const gender = genders[0];
      if (gender === "cocuk") return child;
      if (gender === "kadin") return !child && (product.gender === "kadin" || product.gender === "unisex");
      if (gender === "erkek") return !child && (product.gender === "erkek" || product.gender === "unisex");
      if (gender === "unisex") return !child && product.gender === "unisex";
    }
    return genders.includes(product.gender);
  }

  function apply() {
    const cats = checked("cat");
    const brands = checked("brand");
    const genders = checked("gender");
    const shapes = checked("shape");
    const minp = CevikStore.salesEnabled() ? (Number(document.getElementById("minp")?.value) || 0) : 0;
    const maxp = CevikStore.salesEnabled() ? (Number(document.getElementById("maxp")?.value) || Infinity) : Infinity;
    const sort = document.getElementById("sort").value;
    const q = (params.get("q") || "").toLowerCase();
    const kampanya = params.get("kampanya");

    let list = CevikStore.products().filter((p) => {
      if (q && ![p.name, p.brand, p.color, p.category, ...(p.tags || [])].join(" ").toLowerCase().includes(q)) return false;
      if (cats.length && !cats.includes(p.category)) return false;
      if (brands.length && !brands.includes(p.brand)) return false;
      if (genders.length && !genderMatches(p, genders)) return false;
      if (shapes.length && !shapes.includes(p.shape)) return false;
      if (CevikStore.salesEnabled() && (p.price < minp || p.price > maxp)) return false;
      if (kampanya && p.campaign !== kampanya) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sort === "price-asc") return a.price - b.price;
      if (sort === "price-desc") return b.price - a.price;
      if (sort === "rating") return b.rating - a.rating;
      if (sort === "new") return (b.tags || []).includes("yeni") - (a.tags || []).includes("yeni");
      return (b.featured ? 1 : 0) - (a.featured ? 1 : 0);
    });

    document.getElementById("count").textContent = list.length + " ürün";
    document.getElementById("grid").innerHTML = list.length
      ? list.map(productCard).join("")
      : `<div class="empty card">Bu filtrelere uygun ürün yok. Filtreleri gevşetin veya <a href="urunler.html">tüm koleksiyona</a> dönün.</div>`;
  }

  document.querySelector(".filters").addEventListener("change", apply);
  document.getElementById("sort").addEventListener("change", apply);
  document.getElementById("minp")?.addEventListener("input", apply);
  document.getElementById("maxp")?.addEventListener("input", apply);
  document.getElementById("reset").addEventListener("click", () => {
    location.href = "urunler.html";
  });
  apply();
});

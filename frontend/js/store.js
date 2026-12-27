/* Çevik Optik — localStorage veri katmanı */

(function () {
  const KEYS = {
    products: "cevik_products",
    users: "cevik_users",
    session: "cevik_session",
    cart: "cevik_cart",
    orders: "cevik_orders",
    wishlist: "cevik_wishlist",
    campaigns: "cevik_campaigns_v2",
    addresses: "cevik_addresses",
    views: "cevik_views",
    settings: "cevik_settings"
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function uid(prefix) {
    return prefix + "-" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }

  function sync(promise) {
    if (!promise || typeof promise.catch !== "function") return;
    promise.catch((error) => {
      console.error("PostgreSQL eşitleme hatası:", error);
      window.CevikUI?.toast?.(`Eşitleme başarısız: ${error.message}`);
    });
  }

  function seed() {
    if (!read(KEYS.products)) write(KEYS.products, CevikData.products);
    write(KEYS.campaigns, CevikData.campaigns);
    if (!read(KEYS.cart)) write(KEYS.cart, []);
    if (!read(KEYS.orders)) write(KEYS.orders, sampleOrders());
    if (!read(KEYS.wishlist)) write(KEYS.wishlist, []);
    if (!read(KEYS.addresses)) write(KEYS.addresses, {});
    if (!read(KEYS.views)) write(KEYS.views, []);

    const users = read(KEYS.users, []);
    if (!users.length) {
      write(KEYS.users, [
        {
          id: "u-admin",
          name: "Çevik Yönetici",
          email: "admin@cevikoptik.com",
          phone: "0532 000 00 01",
          role: "admin",
          createdAt: "2025-11-02"
        },
        {
          id: "u-demo",
          name: "Ayşe Demir",
          email: "demo@cevikoptik.com",
          phone: "0533 111 22 33",
          role: "customer",
          createdAt: "2026-03-14"
        }
      ]);
    }
    if (!read(KEYS.addresses)["u-demo"]) {
      const addr = read(KEYS.addresses, {});
      addr["u-demo"] = [
        {
          id: "a-1",
          title: "Ev",
          fullName: "Ayşe Demir",
          phone: "0533 111 22 33",
          city: "İstanbul",
          district: "Şişli",
          line: "Teşvikiye Mah. Palmiye Sok. No:8 D:4",
          isDefault: true
        }
      ];
      write(KEYS.addresses, addr);
    }
  }

  function sampleOrders() {
    return [
      {
        id: "CVK-24081",
        userId: "u-demo",
        items: [
          { id: "lu-30", name: "Byte Clear", qty: 1, price: 1890, color: "Şeffaf", image: CevikData.products.find((p) => p.id === "lu-30").image }
        ],
        subtotal: 1890,
        shipping: 0,
        total: 1890,
        status: "teslim",
        payment: "Kart",
        address: "Teşvikiye Mah. Palmiye Sok. No:8 D:4, Şişli / İstanbul",
        createdAt: "2026-07-12T14:20:00"
      },
      {
        id: "CVK-25190",
        userId: "u-demo",
        items: [
          { id: "so-21", name: "Solara Dune", qty: 1, price: 3590, color: "Altın", image: CevikData.products.find((p) => p.id === "so-21").image }
        ],
        subtotal: 3590,
        shipping: 0,
        total: 3590,
        status: "kargo",
        payment: "Kapıda ödeme",
        address: "Teşvikiye Mah. Palmiye Sok. No:8 D:4, Şişli / İstanbul",
        createdAt: "2026-08-28T11:05:00"
      }
    ];
  }

  const Store = {
    seed,

    async hydrate() {
      if (location.protocol === "file:") return false;
      const data = await CevikApi.bootstrap();
      if (!data) return false;
      write(KEYS.users, this.users().map(({ password: _password, ...user }) => user));
      if (Array.isArray(data.products)) write(KEYS.products, data.products);
      if (Array.isArray(data.campaigns)) {
        write(KEYS.campaigns, data.campaigns);
        CevikData.campaigns = data.campaigns;
      }
      if (Array.isArray(data.categories)) CevikData.categories = data.categories;
      if (Array.isArray(data.brands)) CevikData.brands = data.brands;
      if (data.settings) {
        write(KEYS.settings, {
          salesEnabled: data.settings.salesEnabled === true,
          catalogOnly: data.settings.catalogOnly === true
        });
      }
      if (data.user) {
        const users = this.users()
          .filter((user) => user.id !== data.user.id)
          .map(({ password: _password, ...user }) => user);
        users.push(...(data.users || []).filter((user) => user.id !== data.user.id), data.user);
        write(KEYS.users, [...new Map(users.map((user) => [user.id, user])).values()]);
        write(KEYS.session, { userId: data.user.id, at: Date.now() });
        write(KEYS.cart, data.cart || []);
        write(KEYS.wishlist, data.wishlist || []);
        write(KEYS.orders, data.orders || []);
        const addresses = read(KEYS.addresses, {});
        addresses[data.user.id] = data.addresses || [];
        write(KEYS.addresses, addresses);
      } else {
        localStorage.removeItem(KEYS.session);
      }
      return true;
    },

    products() {
      return read(KEYS.products, CevikData.products);
    },
    product(id) {
      return this.products().find((p) => p.id === id);
    },
    saveProducts(list) {
      write(KEYS.products, list);
    },
    upsertProduct(product) {
      const list = this.products();
      const i = list.findIndex((p) => p.id === product.id);
      if (i >= 0) list[i] = product;
      else list.unshift(product);
      write(KEYS.products, list);
      sync(window.CevikApi?.request(`/admin/products/${encodeURIComponent(product.id)}`, {
        method: "PUT",
        body: JSON.stringify(product)
      }));
    },
    deleteProduct(id) {
      write(KEYS.products, this.products().filter((p) => p.id !== id));
      sync(window.CevikApi?.request(`/admin/products/${encodeURIComponent(id)}`, { method: "DELETE" }));
    },

    campaigns() {
      const list = (CevikData.campaigns && CevikData.campaigns.length)
        ? CevikData.campaigns
        : read(KEYS.campaigns, []);
      return list.filter((c) => c.id !== "nisantasi" && !/nişantaş/i.test(String(c.title || "")));
    },
    saveCampaigns(list) {
      write(KEYS.campaigns, list);
    },

    users() {
      return read(KEYS.users, []);
    },
    saveUsers(list) {
      write(KEYS.users, list);
    },
    session() {
      return read(KEYS.session, null);
    },
    currentUser() {
      const s = this.session();
      if (!s) return null;
      return this.users().find((u) => u.id === s.userId) || null;
    },
    async login(email, password) {
      try {
        const guestCart = this.cart();
        const data = await CevikApi.login(email, password);
        const users = this.users().filter((u) => u.id !== data.user.id);
        users.push(data.user);
        write(KEYS.users, users);
        write(KEYS.session, { userId: data.user.id, at: Date.now() });
        if (guestCart.length) await CevikApi.syncCart(guestCart);
        await this.hydrate();
        return { ok: true, user: data.user };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    },
    async register({ name, email, password, phone, termsAccepted, privacyAccepted }) {
      try {
        const guestCart = this.cart();
        const data = await CevikApi.register({
          name, email, password, phone, termsAccepted, privacyAccepted
        });
        const users = this.users().filter((u) => u.id !== data.user.id);
        users.push(data.user);
        write(KEYS.users, users);
        write(KEYS.session, { userId: data.user.id, at: Date.now() });
        if (guestCart.length) await CevikApi.syncCart(guestCart);
        await this.hydrate();
        return { ok: true, user: data.user };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    },
    logout() {
      localStorage.removeItem(KEYS.session);
      CevikApi.logout().catch(console.error);
    },
    updateUser(id, patch) {
      const users = this.users();
      const i = users.findIndex((u) => u.id === id);
      if (i < 0) return;
      const { password: _password, ...publicPatch } = patch;
      users[i] = { ...users[i], ...publicPatch };
      write(KEYS.users, users);
      const current = this.currentUser();
      if (patch.role) {
        sync(CevikApi.request(`/admin/users/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ role: patch.role })
        }));
      } else if (current?.id === id) {
        sync(CevikApi.request("/me", { method: "PATCH", body: JSON.stringify(patch) }));
      }
    },

    cart() {
      return read(KEYS.cart, []);
    },
    cartCount() {
      return this.cart().reduce((n, i) => n + i.qty, 0);
    },
    salesEnabled() {
      const settings = read(KEYS.settings, { salesEnabled: false, catalogOnly: false });
      if (settings.catalogOnly) return false;
      return settings.salesEnabled === true;
    },
    catalogOnly() {
      return read(KEYS.settings, { catalogOnly: false }).catalogOnly === true;
    },
    setSalesEnabled(enabled) {
      const settings = read(KEYS.settings, { salesEnabled: false, catalogOnly: false });
      settings.salesEnabled = enabled === true && !settings.catalogOnly;
      write(KEYS.settings, settings);
    },

    addToCart({ id, qty, color }) {
      if (!this.salesEnabled()) return { ok: false, error: "Satışlar yakında açılacak." };
      const product = this.product(id);
      if (!product) return { ok: false, error: "Ürün bulunamadı." };
      if (product.stock < 1) return { ok: false, error: "Stokta yok." };
      const cart = this.cart();
      const keyColor = color || product.color;
      const existing = cart.find((i) => i.id === id && i.color === keyColor);
      const nextQty = (existing ? existing.qty : 0) + (qty || 1);
      if (nextQty > product.stock) return { ok: false, error: "Yeterli stok yok." };
      if (existing) existing.qty = nextQty;
      else
        cart.push({
          id,
          name: product.name,
          brand: product.brand,
          price: product.price,
          image: product.image,
          color: keyColor,
          qty: qty || 1
        });
      write(KEYS.cart, cart);
      if (this.currentUser()) sync(CevikApi.syncCart(cart));
      return { ok: true, cart };
    },
    setCartQty(id, color, qty) {
      if (!this.salesEnabled()) return;
      const cart = this.cart();
      const item = cart.find((i) => i.id === id && i.color === color);
      if (!item) return;
      const product = this.product(id);
      item.qty = Math.max(1, Math.min(qty, product ? product.stock : qty));
      write(KEYS.cart, cart);
      if (this.currentUser()) sync(CevikApi.syncCart(cart));
    },
    removeFromCart(id, color) {
      if (!this.salesEnabled()) return;
      const cart = this.cart().filter((i) => !(i.id === id && i.color === color));
      write(KEYS.cart, cart);
      if (this.currentUser()) sync(CevikApi.syncCart(cart));
    },
    clearCart() {
      write(KEYS.cart, []);
      if (this.currentUser()) sync(CevikApi.syncCart([]));
    },
    cartTotals() {
      const items = this.cart();
      const subtotal = items.reduce((n, i) => n + i.price * i.qty, 0);
      const shipping = subtotal >= 2500 ? 0 : items.length ? 89 : 0;
      return { subtotal, shipping, total: subtotal + shipping };
    },

    wishlist() {
      return read(KEYS.wishlist, []);
    },
    toggleWishlist(id) {
      const user = this.currentUser();
      if (!user) return { ok: false, needAuth: true };
      let list = this.wishlist();
      if (list.includes(id)) list = list.filter((x) => x !== id);
      else list.push(id);
      write(KEYS.wishlist, list);
      sync(CevikApi.syncWishlist(list));
      return { ok: true, list, on: list.includes(id) };
    },
    inWishlist(id) {
      return this.wishlist().includes(id);
    },

    addresses(userId) {
      const all = read(KEYS.addresses, {});
      return all[userId] || [];
    },
    saveAddress(userId, address) {
      const all = read(KEYS.addresses, {});
      const list = all[userId] || [];
      if (!address.id) address.id = uid("a");
      const i = list.findIndex((a) => a.id === address.id);
      if (address.isDefault) list.forEach((a) => (a.isDefault = false));
      if (i >= 0) list[i] = address;
      else list.push(address);
      all[userId] = list;
      write(KEYS.addresses, all);
      if (this.currentUser()?.id === userId) sync(CevikApi.syncAddresses(list));
    },
    deleteAddress(userId, id) {
      const all = read(KEYS.addresses, {});
      all[userId] = (all[userId] || []).filter((a) => a.id !== id);
      write(KEYS.addresses, all);
      if (this.currentUser()?.id === userId) sync(CevikApi.syncAddresses(all[userId]));
    },

    orders() {
      return read(KEYS.orders, []);
    },
    userOrders(userId) {
      return this.orders()
        .filter((o) => o.userId === userId)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    },
    saveOrders(list) {
      write(KEYS.orders, list);
    },
    async placeOrder({ payment, addressId, distanceSalesAccepted, identityNumber, prescriptionUploadId }) {
      if (!this.salesEnabled()) return { ok: false, error: "Satışlar yakında açılacak." };
      const user = this.currentUser();
      if (!user) return { ok: false, error: "Sipariş için giriş yapın." };
      const items = this.cart();
      if (!items.length) return { ok: false, error: "Sepetiniz boş." };
      try {
        const data = await CevikApi.request("/orders", {
          method: "POST",
          body: JSON.stringify({
            payment, addressId, distanceSalesAccepted, prescriptionUploadId
          })
        });
        write(KEYS.cart, []);
        const orders = this.orders().filter((order) => order.id !== data.order.id);
        orders.unshift(data.order);
        write(KEYS.orders, orders);
        await this.hydrate();
        if (payment === "Kart ile öde") {
          const idempotencyKey = crypto.randomUUID();
          const paymentData = await CevikApi.request("/payments/iyzico/initialize", {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey },
            body: JSON.stringify({ orderId: data.order.id, idempotencyKey, identityNumber })
          });
          return { ok: true, order: data.order, payment: paymentData };
        }
        return { ok: true, order: data.order };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    },
    setOrderStatus(id, status) {
      const orders = this.orders();
      const o = orders.find((x) => x.id === id);
      if (o) o.status = status;
      write(KEYS.orders, orders);
      sync(CevikApi.request(`/admin/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status })
      }));
    },

    rememberView(id) {
      let views = read(KEYS.views, []).filter((x) => x !== id);
      views.unshift(id);
      write(KEYS.views, views.slice(0, 8));
    },
    recentViews() {
      return read(KEYS.views, [])
        .map((id) => this.product(id))
        .filter(Boolean);
    },

    stats() {
      const orders = this.orders();
      const paid = orders.filter((o) => o.status !== "iptal");
      const revenue = paid.reduce((n, o) => n + o.total, 0);
      return {
        products: this.products().length,
        users: this.users().filter((u) => u.role !== "admin").length,
        orders: orders.length,
        revenue,
        lowStock: this.products().filter((p) => p.stock <= 8).length
      };
    }
  };

  window.CevikStore = Store;
  Store.seed();
  Store.ready = Store.hydrate();
})();

/* Çevik Optik — PostgreSQL REST API istemcisi */

(function () {
  const TOKEN_KEY = "cevik_api_token";

  function token() {
    return localStorage.getItem(TOKEN_KEY);
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (token()) headers.Authorization = `Bearer ${token()}`;
    const response = await fetch(`/api${path}`, { ...options, headers });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `API hatası (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function bootstrap() {
    if (location.protocol === "file:") return null;
    try {
      return await request("/bootstrap");
    } catch (error) {
      if (error.status === 401) localStorage.removeItem(TOKEN_KEY);
      console.warn("API bağlantısı kurulamadı; yerel önbellek kullanılıyor.", error.message);
      return null;
    }
  }

  window.CevikApi = {
    token,
    bootstrap,
    request,
    setToken(value) {
      if (value) localStorage.setItem(TOKEN_KEY, value);
      else localStorage.removeItem(TOKEN_KEY);
    },
    async login(email, password) {
      const data = await request("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password })
      });
      this.setToken(data.token);
      return data;
    },
    async register(payload) {
      const data = await request("/auth/register", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      this.setToken(data.token);
      return data;
    },
    async logout() {
      const currentToken = token();
      this.setToken(null);
      try {
        await fetch("/api/auth/logout", {
          method: "POST",
          headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : {},
          keepalive: true
        });
      } catch (error) {
        console.warn("Sunucu oturumu kapatılamadı:", error.message);
      }
    },
    syncCart(items) {
      return request("/cart", { method: "PUT", body: JSON.stringify({ items }) });
    },
    syncWishlist(productIds) {
      return request("/wishlist", { method: "PUT", body: JSON.stringify({ productIds }) });
    },
    syncAddresses(addresses) {
      return request("/addresses", { method: "PUT", body: JSON.stringify({ addresses }) });
    }
  };
})();

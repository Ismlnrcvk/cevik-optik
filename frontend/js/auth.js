document.addEventListener("DOMContentLoaded", async () => {
  await CevikStore.ready;
  if (location.protocol === "file:") {
    const err = document.getElementById("login-err");
    if (err) {
      err.textContent = "Giriş için siteyi http://127.0.0.1:5500/auth.html adresinden açın. HTML dosyasını klasörden açmak hesabı bağlamaz.";
    }
  }
  const user = CevikStore.currentUser();
  const next = new URLSearchParams(location.search).get("next") || (user?.role === "admin" ? "admin.html" : "profil.html");
  if (user && !new URLSearchParams(location.search).get("stay")) {
    location.replace(user.role === "admin" ? "admin.html" : next);
    return;
  }

  const tabs = document.querySelectorAll("[data-tab]");
  const login = document.getElementById("login-form");
  const register = document.getElementById("register-form");
  tabs.forEach((t) => t.addEventListener("click", () => {
    tabs.forEach((x) => x.classList.toggle("on", x === t));
    login.hidden = t.dataset.tab !== "login";
    register.hidden = t.dataset.tab !== "register";
  }));

  login.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(login);
    const res = await CevikStore.login(fd.get("email"), fd.get("password"));
    const err = document.getElementById("login-err");
    if (!res.ok) { err.textContent = res.error; return; }
    location.href = res.user.role === "admin" ? "admin.html" : next;
  });

  register.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(register);
    const res = await CevikStore.register({
      name: fd.get("name"),
      email: fd.get("email"),
      password: fd.get("password"),
      phone: fd.get("phone"),
      privacyAccepted: fd.get("privacyAccepted") === "on",
      termsAccepted: fd.get("termsAccepted") === "on"
    });
    const err = document.getElementById("reg-err");
    if (!res.ok) { err.textContent = res.error; return; }
    location.href = next === "admin.html" ? "profil.html" : next;
  });
});

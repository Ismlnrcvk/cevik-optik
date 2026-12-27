(function () {
  async function upload(file, options) {
    if (!file) throw new Error("Dosya seçin.");
    const prepared = await CevikApi.request("/uploads/presign", {
      method: "POST",
      body: JSON.stringify({
        kind: options.kind,
        productId: options.productId,
        healthDataConsent: options.healthDataConsent === true,
        fileName: file.name,
        contentType: file.type,
        byteSize: file.size
      })
    });
    const put = await fetch(prepared.uploadUrl, {
      method: "PUT",
      headers: prepared.requiredHeaders,
      body: file
    });
    if (!put.ok) throw new Error("Dosya depolama alanına yüklenemedi.");
    return CevikApi.request(`/uploads/${encodeURIComponent(prepared.uploadId)}/complete`, {
      method: "POST"
    });
  }

  window.CevikUploads = {
    productImage(file, productId) {
      return upload(file, { kind: "product_image", productId });
    },
    prescription(file, healthDataConsent) {
      return upload(file, { kind: "prescription", healthDataConsent });
    },
    async list() {
      return (await CevikApi.request("/uploads")).uploads;
    },
    async access(uploadId) {
      return CevikApi.request(`/uploads/${encodeURIComponent(uploadId)}/access`);
    },
    async remove(uploadId) {
      return CevikApi.request(`/uploads/${encodeURIComponent(uploadId)}`, { method: "DELETE" });
    }
  };
})();

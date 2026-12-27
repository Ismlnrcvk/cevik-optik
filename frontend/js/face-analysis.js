const MEDIAPIPE_MODULE =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/+esm";
const MEDIAPIPE_WASM =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const SHAPES = {
  oval: {
    name: "Oval",
    label: "Yüz şekliniz oval",
    copy: "Dengeli oranlar birçok formu taşır. Yüzün doğal dengesini koruyan, genişliği yüzünüzle uyumlu modeller iyi bir başlangıç olabilir.",
    frames: ["Kare", "Dikdörtgen", "Kedi göz"]
  },
  yuvarlak: {
    name: "Yuvarlak",
    label: "Yüz şekliniz yuvarlak",
    copy: "Yumuşak hatlara kontrast ekleyen köşeli ve yatay formlar yüzü daha uzun ve dengeli gösterebilir.",
    frames: ["Kare", "Dikdörtgen", "Kedi göz"]
  },
  kare: {
    name: "Kare",
    label: "Yüz şekliniz kare",
    copy: "Belirgin çene hattını dengeleyen kıvrımlı ve ince çerçeveler hatlara daha yumuşak bir geçiş katabilir.",
    frames: ["Yuvarlak", "Oval", "Aviator"]
  },
  kalp: {
    name: "Kalp",
    label: "Yüz şekliniz kalp",
    copy: "Üst ve alt yüz genişliği arasındaki dengeyi destekleyen, alt kısmı hafif veya kıvrımlı modeller uyum sağlayabilir.",
    frames: ["Aviator", "Oval", "Kedi göz"]
  },
  uzun: {
    name: "Uzun",
    label: "Yüz şekliniz uzun",
    copy: "Dikey oranı dengelemek için cam yüksekliği belirgin, biraz daha derin ve güçlü üst çizgili modelleri deneyebilirsiniz.",
    frames: ["Kare", "Kedi göz", "Oval"]
  }
};

const FRAME_SLUGS = {
  Kare: "kare",
  Dikdörtgen: "dikdortgen",
  "Kedi göz": "kedi",
  Yuvarlak: "yuvarlak",
  Oval: "oval",
  Aviator: "aviator"
};

const AUDIENCES = {
  kadin: "Kadın",
  erkek: "Erkek",
  cocuk: "Çocuk"
};

const ALLOWED_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

const video = document.querySelector("#camera");
const canvas = document.querySelector("#guide");
const stage = document.querySelector("#camera-stage");
const photoPreview = document.querySelector("#photo-preview");
const startButton = document.querySelector("#start-camera");
const uploadButton = document.querySelector("#upload-photo");
const photoInput = document.querySelector("#photo-input");
const stopButton = document.querySelector("#stop-camera");
const status = document.querySelector("#analysis-status");
const result = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const resultCopy = document.querySelector("#result-copy");
const recommendations = document.querySelector("#recommendations");
const productsLink = document.querySelector("#products-link");
const suggestedSection = document.querySelector("#suggested-models");
const suggestedGrid = document.querySelector("#suggested-grid");
const suggestedCopy = document.querySelector("#suggested-copy");
const shapeAnnounce = document.querySelector("#shape-announce");
const shapeAnnounceName = document.querySelector("#shape-announce-name");
const stageTitle = document.querySelector("#stage-title");
const stageCopy = document.querySelector("#stage-copy");
const analysisLayout = document.querySelector("#analysis-layout");
const cameraCard = document.querySelector("#camera-card");
const manualCard = document.querySelector("#manual-card");

let stream = null;
let faceLandmarker = null;
let animationFrame = 0;
let lastDetectionAt = 0;
let samples = [];
let sessionId = 0;
let photoUrl = "";
let photoActive = false;
let selectedAudience = "";
let currentShape = "";
let activeMode = "";

function setStatus(message, tone = "neutral") {
  status.textContent = message;
  status.dataset.tone = tone;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function measureFace(landmarks) {
  const faceWidth = distance(landmarks[234], landmarks[454]);
  const faceLength = distance(landmarks[10], landmarks[152]);
  const foreheadWidth = distance(landmarks[54], landmarks[284]);
  const jawWidth = distance(landmarks[172], landmarks[397]);

  if (!faceWidth || !faceLength || !foreheadWidth || !jawWidth) return null;

  return {
    lengthToWidth: faceLength / faceWidth,
    foreheadToJaw: foreheadWidth / jawWidth,
    jawToCheek: jawWidth / faceWidth
  };
}

function classifyFace(allSamples) {
  const ratios = {
    lengthToWidth: median(allSamples.map((sample) => sample.lengthToWidth)),
    foreheadToJaw: median(allSamples.map((sample) => sample.foreheadToJaw)),
    jawToCheek: median(allSamples.map((sample) => sample.jawToCheek))
  };

  // These deliberately broad thresholds are a style heuristic, not a diagnosis.
  if (ratios.foreheadToJaw > 1.13) return "kalp";
  if (ratios.lengthToWidth > 1.43) return "uzun";
  if (ratios.lengthToWidth < 1.33 && ratios.jawToCheek > 0.78) return "kare";
  if (ratios.lengthToWidth < 1.32) return "yuvarlak";
  return "oval";
}

function frameSlug(frame) {
  return FRAME_SLUGS[frame] || "";
}

function isChildProduct(product) {
  return product.gender === "cocuk" || product.category === "cocuk";
}

function productFitsAudience(product, audience) {
  if (!audience || product.category === "aksesuar") return false;
  if (audience === "cocuk") return isChildProduct(product);
  if (isChildProduct(product)) return false;
  if (audience === "kadin") return product.gender === "kadin" || product.gender === "unisex";
  if (audience === "erkek") return product.gender === "erkek" || product.gender === "unisex";
  return false;
}

function catalogHref(slugs) {
  const params = new URLSearchParams();
  if (slugs.length) params.set("sekil", slugs.join(","));
  if (selectedAudience === "cocuk") {
    params.set("kategori", "cocuk");
    params.set("cinsiyet", "cocuk");
  } else if (selectedAudience) {
    params.set("cinsiyet", selectedAudience);
  }
  return `urunler.html?${params.toString()}`;
}

function pickSuggestedProducts(frames, audience) {
  const slugs = frames.map(frameSlug).filter(Boolean);
  const catalog = (window.CevikStore?.products?.() || []).filter((product) =>
    productFitsAudience(product, audience)
  );
  const buckets = new Map(slugs.map((slug) => [slug, []]));
  const leftover = [];
  for (const product of catalog) {
    if (buckets.has(product.shape)) buckets.get(product.shape).push(product);
    else leftover.push(product);
  }

  const picked = [];
  let added = true;
  while (picked.length < 6 && added) {
    added = false;
    for (const slug of slugs) {
      const next = buckets.get(slug)?.shift();
      if (!next) continue;
      picked.push(next);
      added = true;
      if (picked.length >= 6) break;
    }
  }
  for (const product of leftover) {
    if (picked.length >= 6) break;
    picked.push(product);
  }
  return picked;
}

function renderSuggestedProducts(suggestion) {
  if (!suggestedSection || !suggestedGrid) return;
  if (!selectedAudience) {
    suggestedGrid.replaceChildren();
    if (suggestedCopy) {
      suggestedCopy.textContent = "Modelleri görmek için yukarıdan kadın, erkek veya çocuk seçin. Karışık öneri yapılmaz.";
    }
    suggestedSection.hidden = false;
    return;
  }

  const products = pickSuggestedProducts(suggestion.frames, selectedAudience);
  const audienceLabel = AUDIENCES[selectedAudience];
  if (!products.length || !window.CevikUI?.productCard) {
    suggestedGrid.replaceChildren();
    if (suggestedCopy) {
      suggestedCopy.textContent = selectedAudience === "cocuk"
        ? "Bu yüz formunda çocuk koleksiyonunda henüz eşleşen model yok. Aşağıdaki bağlantıdan çocuk çerçevelerine bakabilirsiniz."
        : `${audienceLabel} koleksiyonunda bu yüz formuna uygun model bulunamadı.`;
    }
    suggestedSection.hidden = false;
    return;
  }

  suggestedGrid.innerHTML = products.map(window.CevikUI.productCard).join("");
  if (suggestedCopy) {
    suggestedCopy.textContent = `${audienceLabel} için ${suggestion.frames.join(", ")} formlarıyla eşleşen modeller. Karşı grup ve ${selectedAudience === "cocuk" ? "yetişkin" : "çocuk"} çerçeveleri hariç.`;
  }
  suggestedSection.hidden = false;
}

function clearAnalysisQuery() {
  if (!location.search) return;
  history.replaceState(null, "", location.pathname);
}

function clearResultPreview() {
  currentShape = "";
  if (result) result.hidden = true;
  if (suggestedSection) suggestedSection.hidden = true;
  if (suggestedGrid) suggestedGrid.replaceChildren();
  document.querySelectorAll("#manual-options [data-shape]").forEach((button) => {
    button.classList.remove("on");
    button.setAttribute("aria-pressed", "false");
  });
  analysisLayout?.classList.remove("has-result");
}

function resetAnalysis() {
  clearResultPreview();
  clearPhoto();
  resetStageCopy();
}

function setMode(mode) {
  if (mode !== "camera" && mode !== "manual") return;
  if (activeMode === mode) return;

  if (stream) releaseCamera({ keepStatus: true });
  resetAnalysis();

  activeMode = mode;
  if (analysisLayout) {
    analysisLayout.hidden = false;
    analysisLayout.classList.toggle("mode-camera", mode === "camera");
    analysisLayout.classList.toggle("mode-manual", mode === "manual");
  }
  if (cameraCard) cameraCard.hidden = mode !== "camera";
  if (manualCard) manualCard.hidden = mode !== "manual";

  document.querySelectorAll("#mode-options [data-mode]").forEach((button) => {
    const on = button.dataset.mode === mode;
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });

  if (mode === "camera") {
    setStatus("Kamera kapalı. Kamerayı başlatın veya fotoğraf yükleyin.");
  }
}

function setAudience(audience) {
  if (!AUDIENCES[audience]) return;
  selectedAudience = audience;
  document.querySelectorAll("#audience-options [data-audience]").forEach((button) => {
    const on = button.dataset.audience === audience;
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  if (currentShape && SHAPES[currentShape]) {
    const suggestion = SHAPES[currentShape];
    const slugs = suggestion.frames.map(frameSlug).filter(Boolean);
    productsLink.href = catalogHref(slugs);
    productsLink.textContent = `${AUDIENCES[audience]} önerilerine bak`;
    recommendations.querySelectorAll("a").forEach((link) => {
      const slug = new URL(link.href, location.href).searchParams.get("sekil");
      if (slug) link.href = catalogHref([slug]);
    });
    renderSuggestedProducts(suggestion);
  }
}

async function showResult(shape, source) {
  const suggestion = SHAPES[shape];
  if (!suggestion) return;

  const analyzed = source === "camera" || source === "photo";
  currentShape = shape;
  document.querySelectorAll("#manual-options [data-shape]").forEach((button) => {
    const on = !analyzed && button.dataset.shape === shape;
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  resultCopy.textContent = suggestion.copy;
  if (analyzed) {
    resultTitle.textContent = suggestion.label;
    if (shapeAnnounce && shapeAnnounceName) {
      shapeAnnounce.hidden = !photoActive;
      shapeAnnounceName.textContent = suggestion.name;
    }
    if (stageTitle) stageTitle.textContent = suggestion.label;
    if (stageCopy) {
      stageCopy.textContent = "Ölçüm bitti. Öneriler sağda; yeniden denemek için kamerayı açın veya fotoğraf yükleyin.";
    }
  } else {
    resultTitle.textContent = `${suggestion.name} yüz için öneriler`;
    if (shapeAnnounce) shapeAnnounce.hidden = true;
  }
  const slugs = suggestion.frames.map(frameSlug).filter(Boolean);
  recommendations.replaceChildren(
    ...suggestion.frames.map((frame) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const slug = frameSlug(frame);
      link.href = catalogHref([slug]);
      link.textContent = frame;
      item.append(link);
      return item;
    })
  );
  productsLink.href = catalogHref(slugs);
  productsLink.textContent = selectedAudience
    ? `${AUDIENCES[selectedAudience]} önerilerine bak`
    : "Önerilen modellere bak";
  result.hidden = false;
  analysisLayout?.classList.add("has-result");
  const name = suggestion.name.toLowerCase();
  let message = analyzed
    ? source === "photo"
      ? `Yüz şekliniz ${name}. Fotoğraf sunucuya gönderilmedi ve kaydedilmedi.`
      : `Yüz şekliniz ${name}. Kamera durduruldu, görüntü kaydedilmedi.`
    : `${suggestion.name} seçildi. Çerçeve önerileri hazırlandı.`;
  if (!selectedAudience) {
    message += " Önerilen modeller için kadın, erkek veya çocuk seçin.";
  }
  setStatus(message, "success");
  if (window.CevikStore?.ready) await window.CevikStore.ready;
  renderSuggestedProducts(suggestion);
  result.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function drawGuide() {
  const bounds = stage.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(bounds.width * scale));
  canvas.height = Math.max(1, Math.round(bounds.height * scale));

  const context = canvas.getContext("2d");
  context.scale(scale, scale);
  context.clearRect(0, 0, bounds.width, bounds.height);
  context.strokeStyle = "rgba(255, 255, 255, .82)";
  context.lineWidth = 2;
  context.setLineDash([9, 8]);
  context.beginPath();
  context.ellipse(
    bounds.width / 2,
    bounds.height / 2,
    Math.min(bounds.width * 0.3, 170),
    Math.min(bounds.height * 0.39, 225),
    0,
    0,
    Math.PI * 2
  );
  context.stroke();
}

function resetStageCopy() {
  if (shapeAnnounce) shapeAnnounce.hidden = true;
  if (shapeAnnounceName) shapeAnnounceName.textContent = "";
  if (stageTitle) stageTitle.textContent = "Kamera kapalı";
  if (stageCopy) {
    stageCopy.textContent = "Kamerayı başlatın veya bir fotoğraf yükleyin. Analiz cihazınızda kalır.";
  }
}

function clearPhoto() {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = "";
  photoActive = false;
  if (photoPreview) photoPreview.removeAttribute("src");
  stage.classList.remove("photo");
  if (photoInput) photoInput.value = "";
  if (shapeAnnounce) shapeAnnounce.hidden = true;
  if (!currentShape) resetStageCopy();
}

function resetIdleControls() {
  startButton.disabled = false;
  if (uploadButton) uploadButton.disabled = false;
  stopButton.disabled = !photoActive && !stream;
  stopButton.textContent = photoActive ? "Fotoğrafı kaldır" : "Kamerayı durdur";
}

function releaseCamera({ keepStatus = false } = {}) {
  sessionId += 1;
  cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  faceLandmarker?.close();
  faceLandmarker = null;
  samples = [];
  stage.classList.remove("streaming");
  canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  resetIdleControls();
  if (!keepStatus) {
    setStatus(
      photoActive
        ? "Fotoğraf duruyor. Yeni bir fotoğraf yükleyebilir veya kamerayı açabilirsiniz."
        : "Kamera durduruldu. Geçici ölçümler silindi."
    );
  }
}

function cameraErrorMessage(error) {
  if (!window.isSecureContext) {
    return "Kamera erişimi için bu sayfayı HTTPS veya localhost üzerinden açın. Manuel seçim kullanılabilir.";
  }
  if (error?.name === "NotAllowedError") {
    return "Kamera izni verilmedi. Tarayıcı ayarlarından izin verebilir veya manuel seçimle devam edebilirsiniz.";
  }
  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
    return "Bu cihazda kullanılabilir kamera bulunamadı. Fotoğraf yükleyebilir veya manuel seçim yapabilirsiniz.";
  }
  if (error?.name === "NotReadableError") {
    return "Kamera başka bir uygulama tarafından kullanılıyor olabilir. Uygulamayı kapatıp yeniden deneyin veya manuel seçim yapın.";
  }
  return "Kamera analizi başlatılamadı. Bağlantınızı kontrol edip yeniden deneyin veya manuel seçim yapın.";
}

async function createLandmarker(runningMode = "VIDEO") {
  const { FaceLandmarker, FilesetResolver } = await import(MEDIAPIPE_MODULE);
  const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: FACE_MODEL, delegate },
    runningMode,
    numFaces: 1,
    minFaceDetectionConfidence: 0.6,
    minFacePresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false
  });

  try {
    return await FaceLandmarker.createFromOptions(vision, options("GPU"));
  } catch {
    return FaceLandmarker.createFromOptions(vision, options("CPU"));
  }
}

function analyzeFrame(activeSession, now) {
  if (activeSession !== sessionId || !stream || !faceLandmarker) return;
  animationFrame = requestAnimationFrame((time) => analyzeFrame(activeSession, time));

  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || now - lastDetectionAt < 120) return;
  lastDetectionAt = now;

  try {
    const detection = faceLandmarker.detectForVideo(video, now);
    const landmarks = detection.faceLandmarks?.[0];
    if (!landmarks) {
      setStatus("Yüz bulunamadı. Yüzünüzü oval kılavuzun içine, kameraya karşıdan yerleştirin.");
      return;
    }

    const measurement = measureFace(landmarks);
    if (!measurement) return;
    samples.push(measurement);
    setStatus(`Ölçüm yapılıyor… ${Math.min(samples.length, 18)}/18`);

    if (samples.length >= 18) {
      const shape = classifyFace(samples);
      releaseCamera({ keepStatus: true });
      showResult(shape, "camera");
    }
  } catch {
    releaseCamera({ keepStatus: true });
    setStatus("Görüntü işlenirken bir hata oluştu. Yeniden deneyebilir veya manuel seçim yapabilirsiniz.", "error");
  }
}

function downscaleBitmap(bitmap) {
  const maxEdge = 1280;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const work = document.createElement("canvas");
  work.width = width;
  work.height = height;
  work.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  return work;
}

function photoErrorMessage(error) {
  if (error?.name === "NotReadableError") {
    return "Fotoğraf okunamadı. Başka bir JPEG, PNG veya WebP dosyası deneyin.";
  }
  return "Fotoğraf işlenemedi. Karşıdan çekilmiş, iyi ışıklı bir portre yükleyin veya manuel seçim yapın.";
}

async function analyzePhotoFile(file) {
  if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
    setStatus("JPEG, PNG veya WebP fotoğraf yükleyin.", "error");
    return;
  }
  if (file.size > MAX_PHOTO_BYTES) {
    setStatus("Fotoğraf 8 MB’dan küçük olmalıdır.", "error");
    return;
  }

  if (stream) releaseCamera({ keepStatus: true });
  clearPhoto();
  clearResultPreview();
  startButton.disabled = true;
  if (uploadButton) uploadButton.disabled = true;
  setStatus("Fotoğraf cihazınızda işleniyor… Sunucuya gönderilmez.");

  const activeSession = ++sessionId;
  photoUrl = URL.createObjectURL(file);
  photoPreview.src = photoUrl;
  photoActive = true;
  stage.classList.add("photo");
  stopButton.disabled = false;
  stopButton.textContent = "Fotoğrafı kaldır";

  try {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    const frame = downscaleBitmap(bitmap);
    bitmap.close?.();
    if (activeSession !== sessionId) return;

    const landmarker = await createLandmarker("IMAGE");
    if (activeSession !== sessionId) {
      landmarker.close();
      return;
    }

    const detection = landmarker.detect(frame);
    landmarker.close();
    const landmarks = detection.faceLandmarks?.[0];
    if (!landmarks) {
      resetIdleControls();
      setStatus("Fotoğrafta yüz bulunamadı. Karşıdan, iyi ışıklı bir portre deneyin.", "error");
      return;
    }

    const measurement = measureFace(landmarks);
    if (!measurement) {
      resetIdleControls();
      setStatus("Yüz oranları okunamadı. Daha net, karşıdan bir fotoğraf yükleyin.", "error");
      return;
    }

    resetIdleControls();
    showResult(classifyFace([measurement]), "photo");
  } catch (error) {
    if (activeSession !== sessionId) return;
    resetIdleControls();
    setStatus(photoErrorMessage(error), "error");
  }
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("Bu tarayıcı kamera erişimini desteklemiyor. Fotoğraf yükleyebilir veya manuel seçim yapabilirsiniz.", "error");
    return;
  }

  clearPhoto();
  clearResultPreview();
  resetStageCopy();
  startButton.disabled = true;
  if (uploadButton) uploadButton.disabled = true;
  setStatus("Kamera izni bekleniyor…");
  const activeSession = ++sessionId;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 960 },
        height: { ideal: 720 }
      },
      audio: false
    });

    if (activeSession !== sessionId) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    video.srcObject = stream;
    await video.play();
    stage.classList.add("streaming");
    stopButton.disabled = false;
    stopButton.textContent = "Kamerayı durdur";
    if (uploadButton) uploadButton.disabled = false;
    drawGuide();
    setStatus("Analiz modeli yükleniyor… Görüntünüz cihazınızdan ayrılmaz.");

    faceLandmarker = await createLandmarker();
    if (activeSession !== sessionId) {
      faceLandmarker.close();
      faceLandmarker = null;
      return;
    }

    samples = [];
    lastDetectionAt = 0;
    setStatus("Yüzünüzü kılavuzun içine yerleştirin ve kameraya karşıdan bakın.");
    animationFrame = requestAnimationFrame((time) => analyzeFrame(activeSession, time));
  } catch (error) {
    releaseCamera({ keepStatus: true });
    setStatus(cameraErrorMessage(error), "error");
  }
}

function applyManualShape(shape) {
  if (!SHAPES[shape]) return;
  showResult(shape, "manual");
}

startButton.addEventListener("click", startCamera);
uploadButton?.addEventListener("click", () => photoInput?.click());
photoInput?.addEventListener("change", () => {
  const file = photoInput.files?.[0];
  if (file) analyzePhotoFile(file);
});
stopButton.addEventListener("click", () => {
  if (stream) releaseCamera();
  if (photoActive) {
    clearPhoto();
    resetIdleControls();
    setStatus("Fotoğraf kaldırıldı. Geçici ölçümler silindi.");
  }
});
document.querySelector("#audience-options")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-audience]");
  if (!button) return;
  setAudience(button.dataset.audience);
});
document.querySelector("#mode-options")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-mode]");
  if (!button) return;
  setMode(button.dataset.mode);
});
document.querySelector("#manual-options").addEventListener("click", (event) => {
  const button = event.target.closest("[data-shape]");
  if (!button) return;
  applyManualShape(button.dataset.shape);
});

function resetPageState() {
  selectedAudience = "";
  activeMode = "";
  document.querySelectorAll("#audience-options [data-audience], #mode-options [data-mode]").forEach((button) => {
    button.classList.remove("on");
    button.setAttribute("aria-pressed", "false");
  });
  if (stream) releaseCamera({ keepStatus: true });
  resetAnalysis();
  if (analysisLayout) {
    analysisLayout.hidden = true;
    analysisLayout.classList.remove("mode-camera", "mode-manual", "has-result");
  }
  if (cameraCard) cameraCard.hidden = true;
  if (manualCard) manualCard.hidden = true;
  clearAnalysisQuery();
}

clearAnalysisQuery();

window.addEventListener("pageshow", (event) => {
  if (event.persisted) resetPageState();
});
window.addEventListener("resize", () => {
  if (stream) drawGuide();
});
window.addEventListener("pagehide", () => {
  releaseCamera({ keepStatus: true });
  clearPhoto();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && stream) {
    releaseCamera({ keepStatus: true });
    setStatus("Sekme arka plana geçtiği için kamera güvenli şekilde durduruldu.");
  }
});

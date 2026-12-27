const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const maxBytes = () => Math.max(1, Number(process.env.UPLOAD_MAX_BYTES) || 10 * 1024 * 1024);
const allowed = {
  product_image: new Set(["image/jpeg", "image/png", "image/webp"]),
  prescription: new Set(["image/jpeg", "image/png", "application/pdf"])
};

function client() {
  const config = {
    region: process.env.S3_REGION || "eu-central-1",
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true"
  };
  if (process.env.S3_ENDPOINT) config.endpoint = process.env.S3_ENDPOINT;
  if (process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY) {
    config.credentials = {
      accessKeyId: process.env.S3_ACCESS_KEY,
      secretAccessKey: process.env.S3_SECRET_KEY
    };
  }
  return new S3Client(config);
}

function validate(kind, contentType, byteSize) {
  if (!allowed[kind]?.has(contentType)) {
    throw Object.assign(new Error("Bu dosya türüne izin verilmiyor."), { status: 415 });
  }
  if (!Number.isInteger(byteSize) || byteSize < 1 || byteSize > maxBytes()) {
    throw Object.assign(new Error(`Dosya en fazla ${Math.round(maxBytes() / 1024 / 1024)} MB olabilir.`), { status: 413 });
  }
}

async function presignPut({ key, contentType }) {
  const encryption = process.env.S3_SERVER_SIDE_ENCRYPTION;
  return getSignedUrl(client(), new PutObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
    ContentType: contentType,
    ...(encryption ? { ServerSideEncryption: encryption } : {}),
    ...(encryption === "aws:kms" && process.env.S3_KMS_KEY_ID
      ? { SSEKMSKeyId: process.env.S3_KMS_KEY_ID }
      : {})
  }), { expiresIn: 300 });
}

async function presignGet(key, seconds = 60, downloadName) {
  return getSignedUrl(client(), new GetObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
    ...(downloadName ? {
      ResponseContentDisposition: `attachment; filename="${String(downloadName).replace(/["\r\n]/g, "_")}"`
    } : {})
  }), { expiresIn: seconds });
}

async function head(key) {
  return client().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
}

async function hasValidSignature(key, contentType) {
  const response = await client().send(new GetObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
    Range: "bytes=0-15"
  }));
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  if (contentType === "image/jpeg") return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (contentType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === "image/webp") {
    return bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP";
  }
  if (contentType === "application/pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  return false;
}

async function remove(key) {
  return client().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
}

module.exports = { validate, presignPut, presignGet, head, hasValidSignature, remove, maxBytes };

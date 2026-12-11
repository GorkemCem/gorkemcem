import {
  decodeProtectedHeader,
  importPKCS8,
  importX509,
  jwtVerify,
  SignJWT,
} from "npm:jose@5.9.6";

const PROJECT_ID = Deno.env.get("FIREBASE_PROJECT_ID") || "vyra-740b8";
const SERVICE_ACCOUNT_SECRET = "FIREBASE_SERVICE_ACCOUNT_JSON";
const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";
const FIRESTORE_BASE =
  `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const ALLOWED_ORIGINS = new Set([
  "https://www.gorkemcem.com",
  "https://gorkemcem.com",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);

const PLAN_DAYS = {
  daily: 1,
  monthly: 30,
  yearly: 365,
};

let certCache = null;
let certCacheAt = 0;
let accessTokenCache = null;
let accessTokenExpiry = 0;

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function getFirebaseCertificates(forceRefresh = false) {
  const fresh = certCache && Date.now() - certCacheAt < 45 * 60 * 1000;
  if (fresh && !forceRefresh) return certCache;

  const response = await fetch(FIREBASE_CERTS_URL);
  if (!response.ok) {
    throw new Error("Firebase imza sertifikaları alınamadı.");
  }
  certCache = await response.json();
  certCacheAt = Date.now();
  return certCache;
}

async function verifyAdminToken(idToken) {
  const header = decodeProtectedHeader(idToken);
  if (!header.kid || header.alg !== "RS256") {
    throw new Error("Geçersiz Firebase oturum anahtarı.");
  }

  let certificates = await getFirebaseCertificates();
  let certificate = certificates[header.kid];
  if (!certificate) {
    certificates = await getFirebaseCertificates(true);
    certificate = certificates[header.kid];
  }
  if (!certificate) {
    throw new Error("Firebase imza anahtarı bulunamadı.");
  }

  const publicKey = await importX509(certificate, "RS256");
  const verified = await jwtVerify(idToken, publicKey, {
    algorithms: ["RS256"],
    issuer: `https://securetoken.google.com/${PROJECT_ID}`,
    audience: PROJECT_ID,
  });

  if (verified.payload.admin !== true) {
    const error = new Error("Bu işlem için Firebase admin yetkisi gerekiyor.");
    error.status = 403;
    throw error;
  }
  if (
    typeof verified.payload.sub !== "string" ||
    verified.payload.sub.length < 1
  ) {
    throw new Error("Firebase kullanıcı kimliği eksik.");
  }

  return {
    uid: verified.payload.sub,
    email: typeof verified.payload.email === "string"
      ? verified.payload.email
      : "",
  };
}

function loadServiceAccount() {
  const raw = Deno.env.get(SERVICE_ACCOUNT_SECRET);
  if (!raw) {
    throw new Error(
      "Firebase servis hesabı secret ayarlanmamış: " +
      SERVICE_ACCOUNT_SECRET,
    );
  }
  const account = JSON.parse(raw);
  if (
    !account.client_email ||
    !account.private_key ||
    account.project_id !== PROJECT_ID
  ) {
    throw new Error("Firebase servis hesabı bilgileri geçersiz.");
  }
  return account;
}

async function getGoogleAccessToken() {
  if (accessTokenCache && Date.now() < accessTokenExpiry - 60_000) {
    return accessTokenCache;
  }

  const account = loadServiceAccount();
  const privateKey = await importPKCS8(
    account.private_key.replace(/\\n/g, "\n"),
    "RS256",
  );
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({scope: FIRESTORE_SCOPE})
    .setProtectedHeader({alg: "RS256", typ: "JWT"})
    .setIssuer(account.client_email)
    .setAudience(GOOGLE_TOKEN_URL)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(privateKey);

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    console.error("Google OAuth token error:", result);
    throw new Error("Firestore erişim anahtarı alınamadı.");
  }

  accessTokenCache = result.access_token;
  accessTokenExpiry = Date.now() + Number(result.expires_in || 3600) * 1000;
  return accessTokenCache;
}

async function getUserDocument(accessToken, uid) {
  const response = await fetch(
    `${FIRESTORE_BASE}/users/${encodeURIComponent(uid)}`,
    {headers: {Authorization: `Bearer ${accessToken}`}},
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    const details = await response.text();
    console.error("Firestore read error:", details);
    throw new Error("Kullanıcı profili Firestore üzerinden okunamadı.");
  }
  return response.json();
}

async function patchUserDocument(accessToken, uid, fields, maskFields) {
  const url = new URL(
    `${FIRESTORE_BASE}/users/${encodeURIComponent(uid)}`,
  );
  for (const field of maskFields) {
    url.searchParams.append("updateMask.fieldPaths", field);
  }
  url.searchParams.set("currentDocument.exists", "true");

  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({fields}),
  });
  if (!response.ok) {
    const details = await response.text();
    console.error("Firestore update error:", details);
    throw new Error("Kullanıcının VIP bilgisi Firestore'a yazılamadı.");
  }
  return response.json();
}


async function setBlockDocument(accessToken, blockerUid, blockedUid) {
  const blockId = blockerUid + "_" + blockedUid;
  const url = new URL(FIRESTORE_BASE + "/blocks/" + encodeURIComponent(blockId));
  for (const field of ["blockerId", "blockedId", "createdAt", "source"]) {
    url.searchParams.append("updateMask.fieldPaths", field);
  }
  const fields = {
    blockerId: {stringValue: blockerUid},
    blockedId: {stringValue: blockedUid},
    createdAt: {timestampValue: new Date().toISOString()},
    source: {stringValue: "admin"},
  };
  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({fields}),
  });
  if (!response.ok) {
    console.error("Block write error:", await response.text());
    throw new Error("Kullanıcı engeli kaydedilemedi.");
  }
}

async function deleteBlockDocument(accessToken, blockerUid, blockedUid) {
  const blockId = blockerUid + "_" + blockedUid;
  const response = await fetch(
    FIRESTORE_BASE + "/blocks/" + encodeURIComponent(blockId),
    {
      method: "DELETE",
      headers: {Authorization: "Bearer " + accessToken},
    },
  );
  if (!response.ok && response.status !== 404) {
    console.error("Block delete error:", await response.text());
    throw new Error("Kullanıcı engeli kaldırılamadı.");
  }
}


async function writeAudit(accessToken, admin, action, details) {
  const fields = {
    adminUid: {stringValue: admin.uid},
    adminEmail: {stringValue: admin.email},
    action: {stringValue: action},
    details: {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(details).map(([key, value]) => [
            key,
            typeof value === "number"
              ? {integerValue: String(value)}
              : {stringValue: String(value ?? "")},
          ]),
        ),
      },
    },
    createdAt: {timestampValue: new Date().toISOString()},
  };

  const response = await fetch(`${FIRESTORE_BASE}/adminAuditLogs`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({fields}),
  });
  if (!response.ok) {
    console.error("Admin audit write failed:", await response.text());
    return false;
  }
  return true;
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";
  if (!ALLOWED_ORIGINS.has(origin)) {
    return new Response("Origin not allowed", {status: 403});
  }

  if (request.method === "OPTIONS") {
    return new Response("ok", {headers: corsHeaders(origin)});
  }
  if (request.method !== "POST") {
    return jsonResponse({error: "Method not allowed."}, 405, origin);
  }

  try {
    const authorization = request.headers.get("authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return jsonResponse({error: "Firebase oturumu gerekli."}, 401, origin);
    }

    const admin = await verifyAdminToken(match[1]);
    const body = await request.json();
    const action = body?.action;
    const uid = typeof body?.uid === "string" ? body.uid.trim() : "";

    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) {
      return jsonResponse({error: "Geçerli kullanıcı UID gerekli."}, 400, origin);
    }
    if (!["grantVip", "revokeVip", "blockUser", "unblockUser"].includes(action)) {
      return jsonResponse({error: "Geçersiz VIP işlemi."}, 400, origin);
    }

    const accessToken = await getGoogleAccessToken();
    const user = await getUserDocument(accessToken, uid);
    if (!user) {
      return jsonResponse({error: "Bu UID ile kullanıcı bulunamadı."}, 404, origin);
    }

    const now = new Date();
    let result;
    if (action === "blockUser" || action === "unblockUser") {
      if (admin.uid === uid) {
        return jsonResponse({
          error: "Yönetici hesabı kendi hesabını engelleyemez."
        }, 400, origin);
      }

      if (action === "blockUser") {
        await setBlockDocument(accessToken, admin.uid, uid);
        result = {ok: true, uid, blocked: true};
        await writeAudit(accessToken, admin, "user_blocked", {uid});
      } else {
        await deleteBlockDocument(accessToken, admin.uid, uid);
        result = {ok: true, uid, blocked: false};
        await writeAudit(accessToken, admin, "user_unblocked", {uid});
      }
    } else if (action === "grantVip") {
      const plan = body?.plan;
      const durationDays = PLAN_DAYS[plan];
      if (!durationDays) {
        return jsonResponse({error: "VIP süresi seçimi geçersiz."}, 400, origin);
      }

      const fields = user.fields || {};
      const currentVip = fields.isVip?.booleanValue === true;
      const currentExpiryRaw = fields.vipUntil?.timestampValue;
      if (currentVip && !currentExpiryRaw) {
        return jsonResponse({
          error: "Bu kullanıcının VIP üyeliği süresiz. Önce mevcut VIP'yi kaldır."
        }, 409, origin);
      }
      const currentExpiry = currentExpiryRaw
        ? new Date(currentExpiryRaw).getTime()
        : 0;
      const startFrom = currentVip && currentExpiry > now.getTime()
        ? currentExpiry
        : now.getTime();
      const vipUntil = new Date(startFrom + durationDays * 86400000);

      await patchUserDocument(
        accessToken,
        uid,
        {
          isVip: {booleanValue: true},
          vipPlan: {stringValue: plan},
          vipUntil: {timestampValue: vipUntil.toISOString()},
          vipDurationDays: {integerValue: String(durationDays)},
          vipGrantedAt: {timestampValue: now.toISOString()},
          vipGrantedBy: {stringValue: admin.uid},
          vipRevokedAt: {nullValue: null},
          vipRevokedBy: {nullValue: null},
        },
        [
          "isVip",
          "vipPlan",
          "vipUntil",
          "vipDurationDays",
          "vipGrantedAt",
          "vipGrantedBy",
          "vipRevokedAt",
          "vipRevokedBy",
        ],
      );

      result = {
        ok: true,
        uid,
        plan,
        durationDays,
        vipUntil: vipUntil.toISOString(),
        extendedExistingVip: currentVip && currentExpiry > now.getTime(),
      };
      await writeAudit(accessToken, admin, "vip_granted", {
        uid,
        plan,
        durationDays,
        vipUntil: vipUntil.toISOString(),
      });
    } else {
      await patchUserDocument(
        accessToken,
        uid,
        {
          isVip: {booleanValue: false},
          vipPlan: {stringValue: "none"},
          vipUntil: {nullValue: null},
          vipRevokedAt: {timestampValue: now.toISOString()},
          vipRevokedBy: {stringValue: admin.uid},
        },
        ["isVip", "vipPlan", "vipUntil", "vipRevokedAt", "vipRevokedBy"],
      );

      result = {ok: true, uid, revoked: true};
      await writeAudit(accessToken, admin, "vip_revoked", {uid});
    }

    return jsonResponse(result, 200, origin);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("vyra-admin-users error:", error);
    return jsonResponse(
      {error: status === 500
        ? "VIP işlemi tamamlanamadı. Sunucu ayarlarını kontrol et."
        : error.message},
      status,
      origin,
    );
  }
});

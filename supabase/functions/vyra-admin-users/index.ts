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


async function createUserNotification(accessToken, uid, title, body) {
  const response = await fetch(
    `${FIRESTORE_BASE}/users/${encodeURIComponent(uid)}/notifications`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          type: {stringValue: "admin_warning"},
          title: {stringValue: title},
          body: {stringValue: body},
          read: {booleanValue: false},
          source: {stringValue: "admin"},
          createdAt: {timestampValue: new Date().toISOString()},
        },
      }),
    },
  );
  if (!response.ok) {
    const details = await response.text();
    console.error("Admin warning notification failed:", details);
    throw new Error("Yönetici uyarısı kullanıcı bildirimlerine yazılamadı.");
  }
  return response.json();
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
    if (!["grantVip", "revokeVip", "blockUser", "unblockUser", "warnUser", "suspendUser"].includes(action)) {
      return jsonResponse({error: "Geçersiz VIP işlemi."}, 400, origin);
    }

    const accessToken = await getGoogleAccessToken();
    const user = await getUserDocument(accessToken, uid);
    if (!user) {
      return jsonResponse({error: "Bu UID ile kullanıcı bulunamadı."}, 404, origin);
    }

    const now = new Date();
    let result;
    if (action === "warnUser") {
      const message = typeof body?.message === "string" ? body.message.trim() : "";
      if (message.length < 5 || message.length > 1000) {
        return jsonResponse({
          error: "Uyarı mesajı 5 ile 1000 karakter arasında olmalı."
        }, 400, origin);
      }

      const notification = await createUserNotification(
        accessToken,
        uid,
        "VYRA yönetici uyarısı",
        message,
      );
      result = {ok: true, uid, warningSent: true, notificationId: notification.name};
      await writeAudit(accessToken, admin, "user_warned", {uid, message});
    } else if (
      action === "blockUser" ||
      action === "suspendUser" ||
      action === "unblockUser"
    ) {
      if (admin.uid === uid) {
        return jsonResponse({
          error: "Yönetici kendi hesabının uygulama erişimini değiştiremez."
        }, 400, origin);
      }

      if (action === "unblockUser") {
        await patchUserDocument(
          accessToken,
          uid,
          {
            adminBlocked: {booleanValue: false},
            adminBlockedAt: {nullValue: null},
            adminBlockedBy: {nullValue: null},
            adminBlockedUntil: {nullValue: null},
            adminBlockReason: {nullValue: null},
            adminBlockType: {nullValue: null},
          },
          [
            "adminBlocked",
            "adminBlockedAt",
            "adminBlockedBy",
            "adminBlockedUntil",
            "adminBlockReason",
            "adminBlockType",
          ],
        );
        result = {ok: true, uid, blocked: false};
        await writeAudit(accessToken, admin, "user_unblocked", {uid});
      } else {
        const durationHours = action === "blockUser"
          ? 0
          : Number(body?.durationHours);
        const allowedHours = [0, 24, 168, 720];
        if (!allowedHours.includes(durationHours)) {
          return jsonResponse({
            error: "Kısıtlama süresi 24 saat, 7 gün, 30 gün veya kalıcı olmalı."
          }, 400, origin);
        }
        const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
        if (reason.length < 3 || reason.length > 500) {
          return jsonResponse({
            error: "Kısıtlama nedeni 3 ile 500 karakter arasında olmalı."
          }, 400, origin);
        }
        const expiresAt = durationHours > 0
          ? new Date(now.getTime() + durationHours * 60 * 60 * 1000)
          : null;
        const restrictionType = durationHours > 0 ? "temporary" : "permanent";

        await patchUserDocument(
          accessToken,
          uid,
          {
            adminBlocked: {booleanValue: true},
            adminBlockedAt: {timestampValue: now.toISOString()},
            adminBlockedBy: {stringValue: admin.uid},
            adminBlockedUntil: expiresAt
              ? {timestampValue: expiresAt.toISOString()}
              : {nullValue: null},
            adminBlockReason: {stringValue: reason},
            adminBlockType: {stringValue: restrictionType},
          },
          [
            "adminBlocked",
            "adminBlockedAt",
            "adminBlockedBy",
            "adminBlockedUntil",
            "adminBlockReason",
            "adminBlockType",
          ],
        );
        result = {
          ok: true,
          uid,
          blocked: true,
          restrictionType,
          durationHours,
          expiresAt: expiresAt ? expiresAt.toISOString() : null,
        };
        await writeAudit(
          accessToken,
          admin,
          durationHours > 0 ? "user_suspended" : "user_blocked",
          {uid, durationHours, reason, expiresAt: expiresAt?.toISOString() || "permanent"},
        );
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

import { eq } from "drizzle-orm";
import { resolvePrincipal, requirePermission } from "../../src/server/auth/authorization.js";
import { createDb } from "../../src/server/db/client.js";
import { trainerProfiles, users, auditEvents } from "../../src/server/db/schema.js";
import { createProfilePhotoUrl, getProfileMediaConfig, readProfilePhoto, removeProfilePhoto, saveProfilePhoto } from "../../src/server/domain/profile-media.js";
import { effectiveTrainerQualificationPredicate, projectTrainerQualificationBadges, TRAINER_BASE_QUALIFICATION_CODES } from "../../src/server/domain/trainer-expertise.js";
import { resolveTurkeyLocation } from "../../src/data/turkeyLocations.js";

const editable = [
  "firstName",
  "lastName",
  "phone",
  "city",
  "district",
  "profession",
  "institution",
  "educationBackground",
  "experience",
  "specialties",
  "bio",
];

const json = (response, status, body) => {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(body));
};

const view = (row, user) => {
  const parts = String(user.displayName || "").trim().split(/\s+/u);
  return {
    firstName: row?.firstName ?? parts[0] ?? "",
    lastName: row?.lastName ?? parts.slice(1).join(" "),
    phone: row?.phone ?? "",
    city: row?.city ?? "",
    district: row?.district ?? "",
    profession: row?.profession ?? "",
    institution: row?.institution ?? "",
    educationBackground: row?.educationBackground ?? "",
    experience: row?.experience ?? "",
    specialties: row?.specialties ?? "",
    bio: row?.bio ?? "",
    photoStorageKey: row?.photoStorageKey ?? null,
    photoUrl: row?.photoStorageKey ? "/api/trainer/profile/photo" : null,
    email: user.email,
  };
};

function normalizeTrMobile(value) {
  let digits = String(value || "").replace(/\D/gu, "");
  if (digits.length === 12 && digits.startsWith("90")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (!/^5\d{9}$/u.test(digits)) {
    throw Object.assign(new Error("PHONE_INVALID"), {
      code: "PHONE_INVALID",
      status: 400,
    });
  }
  return `+90${digits}`;
}

const validate = (body) => {
  const errors = {};

  for (const key of Object.keys(body)) {
    if (!editable.includes(key) && !["photoDataUrl", "removePhoto"].includes(key)) {
      errors[key] = "Bu alan güncellenemez.";
    }
  }

  for (const key of editable) {
    if (body[key] !== undefined && typeof body[key] !== "string") {
      errors[key] = "Metin değeri bekleniyor.";
    }
  }

  if (
    body.firstName !== undefined &&
    (!body.firstName.trim() || body.firstName.length > 80)
  ) {
    errors.firstName = "Ad alanı geçersiz.";
  }

  if (
    body.lastName !== undefined &&
    (!body.lastName.trim() || body.lastName.length > 80)
  ) {
    errors.lastName = "Soyad alanı geçersiz.";
  }

  if (body.phone !== undefined) {
    try {
      normalizeTrMobile(body.phone);
    } catch {
      errors.phone = "5 ile başlayan 10 haneli Türkiye cep telefonu girin.";
    }
  }

  // A PATCH may update either location field independently. The handler
  // validates the merged value against the persisted profile below.
  if (body.city !== undefined && typeof body.city !== "string") {
    errors.city = "İl değeri geçersiz.";
  }
  if (body.district !== undefined && typeof body.district !== "string") {
    errors.district = "İlçe değeri geçersiz.";
  }

  if (body.bio !== undefined && body.bio.length > 500) {
    errors.bio = "Kısa özgeçmiş 500 karakteri geçemez.";
  }

  if (body.photoDataUrl !== undefined && typeof body.photoDataUrl !== "string") {
    errors.photoDataUrl = "Fotoğraf verisi geçersiz.";
  }

  if (body.removePhoto !== undefined && typeof body.removePhoto !== "boolean") {
    errors.removePhoto = "Fotoğraf silme değeri geçersiz.";
  }

  if (body.removePhoto === true && typeof body.photoDataUrl === "string" && body.photoDataUrl) {
    errors.photoDataUrl = "Fotoğraf yükleme ve silme aynı istekte kullanılamaz.";
  }

  return errors;
};

async function readBody(request) {
  if (request.body && typeof request.body === "object") return request.body;
  if (typeof request.body === "string") return JSON.parse(request.body);

  let raw = "";
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(request, response) {
  const isPhoto = new URL(request.url || "", "http://local").pathname.endsWith("/photo");

  if (isPhoto && request.method !== "GET") {
    return json(response, 405, { error: "METHOD_NOT_ALLOWED" });
  }

  if (!isPhoto && !["GET", "PATCH"].includes(request.method)) {
    return json(response, 405, { error: "METHOD_NOT_ALLOWED" });
  }

  try {
    const principal = await resolvePrincipal(request.headers);
    if (!principal) return json(response, 401, { error: "UNAUTHENTICATED" });

    const denied = requirePermission(
      principal,
      request.method === "GET" ? "trainer.profile.read" : "trainer.profile.update",
      { role: "TRAINER" },
    );

    if (denied) return json(response, denied.status, denied.body);

    const { db, pool } = createDb();

    try {
      const user = principal.user;
      const existing = await db
        .select()
        .from(trainerProfiles)
        .where(eq(trainerProfiles.userId, user.id))
        .limit(1);

      if (isPhoto) {
        const mediaConfig = getProfileMediaConfig();
        if (existing[0]?.photoStorageKey && (mediaConfig.provider === "S3" || mediaConfig.provider === "R2")) {
          const signedUrl = createProfilePhotoUrl(mediaConfig, existing[0].photoStorageKey);
          if (!signedUrl) return json(response, 404, { error: "PHOTO_NOT_FOUND" });
          response.statusCode = 302;
          response.setHeader("Location", signedUrl);
          response.setHeader("Cache-Control", "private, no-store");
          response.setHeader("Referrer-Policy", "no-referrer");
          response.end();
          return;
        }
        const media = await readProfilePhoto(
          mediaConfig,
          existing[0]?.photoStorageKey,
        );

        if (!media) return json(response, 404, { error: "PHOTO_NOT_FOUND" });

        response.statusCode = 200;
        response.setHeader("Content-Type", media.mime);
        response.setHeader("Cache-Control", "private, no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.end(media.buffer);
        return;
      }

      if (request.method === "GET") {
        const profile = view(existing[0], user);
        const photoAvailable = profile.photoStorageKey
          ? Boolean(
              await readProfilePhoto(
                getProfileMediaConfig(),
                profile.photoStorageKey,
              ),
            )
          : false;

        // Badges are a projection of effective qualification grants. This keeps
        // revoked, expired and unpaid purchase evidence out of the profile and
        // lets Owner manual grants participate through the same domain rule.
        const qualificationRows = (await pool.query(
          `select distinct qd.code as id, qd.title as label
           from r6_trainer_qualification_grants g
           join r6_qualification_definitions qd on qd.id=g.qualification_id
           where g.trainer_user_id=$1
             and qd.code = any($2::text[])
             and ${effectiveTrainerQualificationPredicate("g")}
           order by qd.title`,
          [user.id, TRAINER_BASE_QUALIFICATION_CODES],
        )).rows;
        const badges = projectTrainerQualificationBadges(qualificationRows);

        return json(response, 200, {
          profile: {
            ...profile,
            photoUrl: photoAvailable ? profile.photoUrl : null,
          },
          badges,
        });
      }

      const body = await readBody(request);
      const errors = validate(body);

      if (Object.keys(errors).length) {
        return json(response, 400, {
          error: "VALIDATION_ERROR",
          errors,
        });
      }

      const current = existing[0];
      const mediaConfig = getProfileMediaConfig();
      let newPhotoStorageKey = null;
      let photoStorageKey = current?.photoStorageKey ?? null;

      if (body.photoDataUrl) {
        newPhotoStorageKey = (
          await saveProfilePhoto(mediaConfig, user.id, body.photoDataUrl)
        ).key;
        photoStorageKey = newPhotoStorageKey;
      }

      if (body.removePhoto) photoStorageKey = null;

      const hasLocationPatch = body.city !== undefined || body.district !== undefined;
      const location = hasLocationPatch
        ? resolveTurkeyLocation(body.city ?? current?.city ?? "", body.district ?? current?.district ?? "")
        : {
            city: current?.city ?? null,
            district: current?.district ?? null,
          };

      if (hasLocationPatch && !location) {
        return json(response, 400, {
          error: "VALIDATION_ERROR",
          errors: { city: "İl ve ilçe eşleşmesi geçersiz." },
        });
      }

      const values = {
        firstName: body.firstName ?? current?.firstName ?? null,
        lastName: body.lastName ?? current?.lastName ?? null,
        phone:
          body.phone !== undefined
            ? normalizeTrMobile(body.phone)
            : current?.phone ?? null,
        city: location?.city ?? null,
        district: location?.district ?? null,
        profession: body.profession ?? current?.profession ?? null,
        institution: body.institution ?? current?.institution ?? null,
        educationBackground:
          body.educationBackground ?? current?.educationBackground ?? null,
        experience: body.experience ?? current?.experience ?? null,
        specialties: body.specialties ?? current?.specialties ?? null,
        photoStorageKey,
        bio: body.bio ?? current?.bio ?? null,
        updatedAt: new Date(),
      };

      const firstName =
        body.firstName ??
        current?.firstName ??
        String(user.displayName).split(/\s+/u)[0] ??
        "";

      const lastName =
        body.lastName ??
        current?.lastName ??
        String(user.displayName).split(/\s+/u).slice(1).join(" ");

      const displayName = `${firstName.trim()} ${lastName.trim()}`.trim();

      const saved = current
        ? (
            await db
              .update(trainerProfiles)
              .set(values)
              .where(eq(trainerProfiles.userId, user.id))
              .returning()
          )[0]
        : (
            await db
              .insert(trainerProfiles)
              .values({ userId: user.id, ...values })
              .returning()
          )[0];

      if (!saved) {
        if (newPhotoStorageKey) await removeProfilePhoto(mediaConfig, newPhotoStorageKey);
        return json(response, 403, { error: "FORBIDDEN" });
      }

      await db
        .update(users)
        .set({
          displayName,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      await pool.query(
        'update "user" set name=$1, updated_at=now() where id=$2',
        [displayName, user.authUserId],
      );

      if (body.removePhoto && current?.photoStorageKey) {
        await removeProfilePhoto(
          mediaConfig,
          current.photoStorageKey,
        );
      }

      await db.insert(auditEvents).values({
        actorUserId: user.id,
        action: "trainer.profile.update",
        subjectType: "TrainerProfile",
        subjectId: saved.id,
        result: "SUCCESS",
        correlationId: crypto.randomUUID(),
        metadataJson: JSON.stringify({
          fields: Object.keys(body).filter(
            (field) =>
              editable.includes(field) ||
              ["photoDataUrl", "removePhoto"].includes(field),
          ),
        }),
      });

      return json(response, 200, {
        profile: view(
          { ...saved, firstName, lastName },
          { ...user, displayName },
        ),
      });
    } finally {
      await pool.end();
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return json(response, 400, { error: "INVALID_JSON" });
    }

    return json(response, 500, { error: "PROFILE_UNAVAILABLE" });
  }
}

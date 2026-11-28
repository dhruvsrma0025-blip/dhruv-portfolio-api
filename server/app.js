import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import {
  ALLOWED_THEMES,
  CLIENT_ORIGINS,
  MAX_UPLOAD_BYTES,
  ROOT,
  SESSION_COOKIE,
  UPLOADS_DIR,
} from "./config.js";
import {
  createSession,
  clearSessionCookie,
  contactLimit,
  getSessionFromRequest,
  loginLimit,
  parseCookies,
  requireAuth,
  revokeAllSessions,
  revokeSessionByToken,
  setSessionCookie,
} from "./auth.js";
import {
  db,
  getAdmin,
  getAdminByEmail,
  getAdminWithHash,
  getEducation,
  getEducationItem,
  getMessage,
  getMessages,
  getPortfolio,
  getProfile,
  getProject,
  getProjects,
  getSettings,
  getSkill,
  getSkills,
  getSocialLinks,
  getStats,
  getUnreadMessageCount,
  mapAdmin,
  mapEducation,
  mapMessage,
  mapProject,
  mapSkill,
  mapSocialLink,
} from "./db.js";
import {
  boolean,
  email,
  fail,
  HttpError,
  imagePath,
  integer,
  oneOf,
  parseId,
  stringArray,
  text,
  url,
  year,
} from "./validation.js";
import { hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { isEmailConfigured, sendContactEmail } from "./brevo.js";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

const route = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

const nowIso = () => new Date().toISOString();
const allowedOrigins = new Set(CLIENT_ORIGINS);

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  next();
});

// Cross-origin requests from the deployed Vercel frontend. The browser sends
// credentials (the session cookie), so the exact origin must be echoed back.
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === "string") {
    const host = req.get("host");
    const sameOrigin =
      origin === `http://${host}` || origin === `https://${host}`;
    if (allowedOrigins.has(origin) || sameOrigin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
      res.setHeader(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      );
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      if (req.method === "OPTIONS") return res.status(204).end();
    }
  }
  next();
});

// Same-origin / allow-listed origin check for state-changing requests. This
// complements the session cookie (SameSite=None + Secure in production).
app.use("/api", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  if (origin === "null") {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  const host = req.get("host");
  const sameOrigin =
    origin === `http://${host}` || origin === `https://${host}`;
  if (allowedOrigins.has(origin) || sameOrigin) return next();
  return res.status(403).json({ error: "Request origin is not allowed." });
});

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------

const imageExtensions = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, UPLOADS_DIR),
  filename: (_req, file, callback) => {
    const extension =
      imageExtensions[file.mimetype] ||
      path.extname(file.originalname).toLowerCase();
    callback(
      null,
      `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`,
    );
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!imageExtensions[file.mimetype]) {
      const error = new HttpError(
        400,
        "Please upload a JPG, PNG, WebP, GIF or AVIF image.",
      );
      return callback(error);
    }
    callback(null, true);
  },
});

function deleteUploadedFile(fileUrl) {
  if (typeof fileUrl !== "string" || !fileUrl.startsWith("/uploads/")) return;
  const filename = path.basename(fileUrl);
  if (!filename || filename === "." || filename === "..") return;
  fs.promises.unlink(path.join(UPLOADS_DIR, filename)).catch(() => {});
}

function nextSortOrder(table) {
  const row = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) AS value FROM ${table}`)
    .get();
  return Number(row.value) + 1;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "portfolio-api", time: nowIso() });
});

app.get(
  "/api/portfolio",
  route((_req, res) => {
    res.json(getPortfolio());
  }),
);

app.post(
  "/api/messages",
  route(async (req, res) => {
    const key = req.ip || "unknown";
    const limit = contactLimit.status(key);
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfter));
      return res.status(429).json({
        error: "Too many messages sent. Please try again later.",
      });
    }
    contactLimit.hit(key);

    const body = req.body || {};

    // Honeypot: bots fill hidden fields. Pretend everything is fine.
    if (text(body.website, "Website", { max: 200 })) {
      return res.status(201).json({ ok: true });
    }

    const name = text(body.name, "Name", { required: true, min: 2, max: 100 });
    const senderEmail = email(body.email, "Email");
    const subject =
      text(body.subject, "Subject", { max: 150 }) || "Portfolio enquiry";
    const message = text(body.message, "Message", {
      required: true,
      min: 5,
      max: 5000,
    });

    db.prepare(
      `INSERT INTO messages (name, email, subject, message, is_read, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`,
    ).run(name, senderEmail, subject, message, nowIso());

    // Save to the admin inbox first, then deliver a notification by email.
    // A Brevo failure never loses the message; it is reported to the caller
    // and logged so it can be fixed without another form submission.
    let delivered = false;
    let warning = "";
    if (isEmailConfigured()) {
      try {
        await sendContactEmail({
          name,
          email: senderEmail,
          subject,
          message,
        });
        delivered = true;
      } catch (emailError) {
        warning = emailError.message;
        console.error("[contact] Email delivery failed:", warning);
      }
    } else {
      warning = "BREVO_API_KEY is not configured; saved to inbox only.";
      console.warn(`[contact] ${warning}`);
    }

    res.status(201).json({
      ok: true,
      delivered,
      ...(warning ? { warning } : {}),
      message: "Thanks — your message has been sent.",
    });
  }),
);

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

app.post(
  "/api/auth/login",
  route((req, res) => {
    const body = req.body || {};
    const emailAddress = email(body.email, "Email");
    const password =
      typeof body.password === "string" ? body.password : "";

    if (!password) fail(400, "Password is required.");

    const limitKey = `${req.ip || "unknown"}:${emailAddress}`;
    const limit = loginLimit.status(limitKey);
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfter));
      return res.status(429).json({
        error: "Too many sign-in attempts. Please wait a few minutes and try again.",
      });
    }

    const adminRow = getAdminByEmail(emailAddress);
    if (!adminRow || !verifyPassword(password, adminRow.password_hash)) {
      loginLimit.recordFailure(limitKey);
      return res.status(401).json({ error: "Invalid email or password." });
    }

    loginLimit.reset(limitKey);

    const oldToken = parseCookies(req)[SESSION_COOKIE];
    revokeSessionByToken(oldToken);

    const { token } = createSession(adminRow.id, req);
    setSessionCookie(req, res, token);

    res.json({ user: mapAdmin(adminRow) });
  }),
);

app.get(
  "/api/auth/me",
  route((req, res) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({
        error: "Not signed in.",
        code: "UNAUTHORIZED",
      });
    }
    res.json({ user: session.admin });
  }),
);

app.post(
  "/api/auth/logout",
  route((req, res) => {
    const token = parseCookies(req)[SESSION_COOKIE];
    revokeSessionByToken(token);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------------------
// Admin API
// ---------------------------------------------------------------------------

app.use("/api/admin", requireAuth);

app.get(
  "/api/admin/bootstrap",
  route((_req, res) => {
    const portfolio = getPortfolio();
    res.json({
      user: getAdmin(),
      profile: portfolio.profile,
      socialLinks: portfolio.socialLinks,
      settings: portfolio.settings,
    });
  }),
);

app.get(
  "/api/admin/stats",
  route((_req, res) => {
    res.json(getStats());
  }),
);

// --- Profile / about -------------------------------------------------------

function buildProfile(input, existing) {
  const source = input && typeof input === "object" ? input : {};
  const name =
    source.name !== undefined
      ? text(source.name, "Name", { required: true, max: 120 })
      : existing.name;
  const role =
    source.role !== undefined
      ? text(source.role, "Professional title", { required: true, max: 160 })
      : existing.role;
  const contactEmail =
    source.email !== undefined
      ? email(source.email, "Contact email")
      : existing.email;
  const phone =
    source.phone !== undefined
      ? text(source.phone, "Phone", { max: 40 })
      : existing.phone;
  const siteUrl =
    source.siteUrl !== undefined
      ? url(source.siteUrl, "Website URL")
      : existing.siteUrl;
  const intro =
    source.intro !== undefined
      ? text(source.intro, "Personal introduction", { max: 700 })
      : existing.intro;
  const aboutHeading =
    source.aboutHeading !== undefined
      ? text(source.aboutHeading, "About heading", { max: 80 })
      : existing.aboutHeading;
  const aboutText =
    source.aboutText !== undefined
      ? text(source.aboutText, "About text", { max: 4000 })
      : existing.aboutText;
  const aboutTags =
    source.aboutTags !== undefined
      ? stringArray(source.aboutTags, "About tags", {
          maxItems: 12,
          maxLength: 40,
        })
      : existing.aboutTags;
  const heroImage =
    source.heroImage !== undefined
      ? imagePath(source.heroImage, "Hero image")
      : existing.heroImage;
  const aboutImage =
    source.aboutImage !== undefined
      ? imagePath(source.aboutImage, "About image")
      : existing.aboutImage;

  return {
    name,
    role,
    email: contactEmail,
    phone,
    siteUrl,
    intro,
    aboutHeading,
    aboutText,
    aboutTags,
    heroImage,
    aboutImage,
  };
}

function buildSocialLinks(input) {
  if (!Array.isArray(input)) {
    fail(400, "Social links must be a list.");
  }
  if (input.length > 12) {
    fail(400, "You can add at most 12 social links.");
  }

  return input
    .filter(
      (item) =>
        item &&
        (String(item.platform || "").trim() ||
          String(item.label || "").trim() ||
          String(item.url || "").trim()),
    )
    .map((item, index) => {
      const platform = text(item.platform, `Social platform ${index + 1}`, {
        required: true,
        max: 40,
      });
      const label = text(item.label, `Social label ${index + 1}`, {
        required: true,
        max: 60,
      });
      const linkUrl = url(item.url, `Social URL ${index + 1}`, {
        required: true,
        allowMailto: true,
      });
      return { platform, label, url: linkUrl, sortOrder: index };
    });
}

function saveProfile(profile, socialLinks) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `UPDATE profile SET
        name = ?, role = ?, email = ?, phone = ?, site_url = ?, intro = ?,
        about_heading = ?, about_text = ?, about_tags = ?, hero_image = ?,
        about_image = ?, updated_at = ?
       WHERE id = 1`,
    ).run(
      profile.name,
      profile.role,
      profile.email,
      profile.phone,
      profile.siteUrl,
      profile.intro,
      profile.aboutHeading,
      profile.aboutText,
      JSON.stringify(profile.aboutTags),
      profile.heroImage,
      profile.aboutImage,
      nowIso(),
    );

    if (socialLinks) {
      db.prepare("DELETE FROM social_links").run();
      const insert = db.prepare(
        `INSERT INTO social_links (platform, label, url, sort_order)
         VALUES (?, ?, ?, ?)`,
      );
      socialLinks.forEach((link, index) => {
        insert.run(link.platform, link.label, link.url, index);
      });
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function saveSettings(settings) {
  const statement = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [key, value] of Object.entries(settings)) {
      statement.run(
        key,
        Array.isArray(value) ? JSON.stringify(value) : String(value),
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

app.put(
  "/api/admin/profile",
  route((req, res) => {
    const existing = getProfile();
    const body = req.body || {};
    const profile = buildProfile(body.profile ?? body, existing);
    const socialLinks = Array.isArray(body.socialLinks)
      ? buildSocialLinks(body.socialLinks)
      : null;

    saveProfile(profile, socialLinks);

    if (existing.aboutImage !== profile.aboutImage) {
      deleteUploadedFile(existing.aboutImage);
    }
    if (existing.heroImage !== profile.heroImage) {
      deleteUploadedFile(existing.heroImage);
    }

    res.json({ profile: getProfile(), socialLinks: getSocialLinks() });
  }),
);

// --- Website settings ------------------------------------------------------

function buildSettings(input, existing) {
  const source = input && typeof input === "object" ? input : {};
  return {
    seoTitle:
      source.seoTitle !== undefined
        ? text(source.seoTitle, "SEO title", { required: true, max: 120 })
        : existing.seoTitle,
    seoDescription:
      source.seoDescription !== undefined
        ? text(source.seoDescription, "SEO description", { max: 320 })
        : existing.seoDescription,
    theme:
      source.theme !== undefined
        ? oneOf(source.theme, ALLOWED_THEMES, "Theme")
        : existing.theme,
    contactKicker:
      source.contactKicker !== undefined
        ? text(source.contactKicker, "Contact kicker", { max: 60 })
        : existing.contactKicker,
    contactHeading:
      source.contactHeading !== undefined
        ? text(source.contactHeading, "Contact heading", { max: 120 })
        : existing.contactHeading,
    contactText:
      source.contactText !== undefined
        ? text(source.contactText, "Contact text", { max: 1200 })
        : existing.contactText,
    footerText:
      source.footerText !== undefined
        ? text(source.footerText, "Footer text", { max: 200 })
        : existing.footerText,
    marqueeItems:
      source.marqueeItems !== undefined
        ? stringArray(source.marqueeItems, "Marquee items", {
            maxItems: 20,
            maxLength: 40,
          })
        : existing.marqueeItems,
    projectQuoteText:
      source.projectQuoteText !== undefined
        ? text(source.projectQuoteText, "Project quote", { max: 1200 })
        : existing.projectQuoteText,
    projectQuoteAuthor:
      source.projectQuoteAuthor !== undefined
        ? text(source.projectQuoteAuthor, "Project quote author", {
            max: 160,
          })
        : existing.projectQuoteAuthor,
  };
}

app.put(
  "/api/admin/settings",
  route((req, res) => {
    const body = req.body || {};
    const existingProfile = getProfile();
    const nextSettings = buildSettings(body.settings ?? body, getSettings());
    const nextProfile =
      body.profile && typeof body.profile === "object"
        ? buildProfile(body.profile, existingProfile)
        : null;
    const nextSocials = Array.isArray(body.socialLinks)
      ? buildSocialLinks(body.socialLinks)
      : null;

    if (nextProfile) {
      saveProfile(nextProfile, nextSocials);
      if (existingProfile.aboutImage !== nextProfile.aboutImage) {
        deleteUploadedFile(existingProfile.aboutImage);
      }
      if (existingProfile.heroImage !== nextProfile.heroImage) {
        deleteUploadedFile(existingProfile.heroImage);
      }
    } else if (nextSocials) {
      saveProfile(existingProfile, nextSocials);
    }

    saveSettings(nextSettings);

    res.json({
      profile: getProfile(),
      socialLinks: getSocialLinks(),
      settings: getSettings(),
    });
  }),
);

// --- Admin account ---------------------------------------------------------

app.put(
  "/api/admin/account",
  route((req, res) => {
    const body = req.body || {};
    const existing = getAdmin();
    const name =
      body.name !== undefined
        ? text(body.name, "Name", { required: true, max: 120 })
        : existing.name;
    const emailAddress =
      body.email !== undefined ? email(body.email, "Email") : existing.email;
    const avatarUrl =
      body.avatarUrl !== undefined
        ? imagePath(body.avatarUrl, "Profile picture")
        : existing.avatarUrl;

    db.prepare(
      `UPDATE admin_users SET name = ?, email = ?, avatar_url = ?, updated_at = ?
       WHERE id = 1`,
    ).run(name, emailAddress, avatarUrl, nowIso());

    if (existing.avatarUrl !== avatarUrl) {
      deleteUploadedFile(existing.avatarUrl);
    }

    res.json({ user: getAdmin() });
  }),
);

app.put(
  "/api/admin/password",
  route((req, res) => {
    const body = req.body || {};
    const currentPassword =
      typeof body.currentPassword === "string" ? body.currentPassword : "";
    const newPassword =
      typeof body.newPassword === "string" ? body.newPassword : "";

    if (!currentPassword) fail(400, "Current password is required.");
    const problem = passwordProblem(newPassword);
    if (problem) fail(400, problem);

    const adminRow = getAdminWithHash();
    if (!adminRow || !verifyPassword(currentPassword, adminRow.password_hash)) {
      fail(400, "Current password is incorrect.");
    }

    db.prepare(
      `UPDATE admin_users
       SET password_hash = ?, password_changed_at = ?, updated_at = ?
       WHERE id = 1`,
    ).run(hashPassword(newPassword), nowIso(), nowIso());

    revokeAllSessions(adminRow.id);
    const { token } = createSession(adminRow.id, req);
    setSessionCookie(req, res, token);

    res.json({
      user: getAdmin(),
      message: "Password updated. Other sessions have been signed out.",
    });
  }),
);

// --- Skills ----------------------------------------------------------------

app.get(
  "/api/admin/skills",
  route((_req, res) => {
    res.json({ skills: getSkills() });
  }),
);

app.post(
  "/api/admin/skills",
  route((req, res) => {
    const body = req.body || {};
    const name = text(body.name, "Skill name", { required: true, max: 100 });
    const category = text(body.category, "Category", {
      required: true,
      max: 60,
    });
    const level = integer(body.level, "Proficiency", { min: 0, max: 100 });
    const sortOrder =
      body.sortOrder !== undefined && body.sortOrder !== ""
        ? integer(body.sortOrder, "Sort order", { min: 0, max: 9999 })
        : nextSortOrder("skills");

    const result = db
      .prepare(
        `INSERT INTO skills (name, category, level, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(name, category, level, sortOrder, nowIso());

    res.status(201).json({
      skill: getSkill(Number(result.lastInsertRowid)),
    });
  }),
);

app.put(
  "/api/admin/skills/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Skill");
    const existing = getSkill(id);
    if (!existing) fail(404, "Skill not found.");

    const body = req.body || {};
    const name =
      body.name !== undefined
        ? text(body.name, "Skill name", { required: true, max: 100 })
        : existing.name;
    const category =
      body.category !== undefined
        ? text(body.category, "Category", { required: true, max: 60 })
        : existing.category;
    const level =
      body.level !== undefined
        ? integer(body.level, "Proficiency", { min: 0, max: 100 })
        : existing.level;
    const sortOrder =
      body.sortOrder !== undefined && body.sortOrder !== ""
        ? integer(body.sortOrder, "Sort order", { min: 0, max: 9999 })
        : existing.sortOrder;

    db.prepare(
      `UPDATE skills SET name = ?, category = ?, level = ?, sort_order = ?
       WHERE id = ?`,
    ).run(name, category, level, sortOrder, id);

    res.json({ skill: getSkill(id) });
  }),
);

app.delete(
  "/api/admin/skills/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Skill");
    const existing = getSkill(id);
    if (!existing) fail(404, "Skill not found.");
    db.prepare("DELETE FROM skills WHERE id = ?").run(id);
    res.json({ ok: true });
  }),
);

// --- Education -------------------------------------------------------------

function educationPayload(body, existing = {}) {
  const institution =
    body.institution !== undefined
      ? text(body.institution, "Institution", { required: true, max: 160 })
      : existing.institution;
  const degree =
    body.degree !== undefined
      ? text(body.degree, "Degree or course", { required: true, max: 160 })
      : existing.degree;
  const startYear =
    body.startYear !== undefined
      ? year(body.startYear, "Start year")
      : existing.startYear || "";
  const endYear =
    body.endYear !== undefined
      ? year(body.endYear, "End year")
      : existing.endYear || "";
  const status =
    body.status !== undefined
      ? text(body.status, "Status", { required: true, max: 40 })
      : existing.status || "Completed";
  const description =
    body.description !== undefined
      ? text(body.description, "Description", { max: 3000 })
      : existing.description || "";
  const sortOrder =
    body.sortOrder !== undefined && body.sortOrder !== ""
      ? integer(body.sortOrder, "Sort order", { min: 0, max: 9999 })
      : existing.sortOrder ?? nextSortOrder("education");

  if (startYear && endYear && Number(endYear) < Number(startYear)) {
    fail(400, "End year cannot be before the start year.");
  }

  return {
    institution,
    degree,
    startYear,
    endYear,
    status,
    description,
    sortOrder,
  };
}

app.get(
  "/api/admin/education",
  route((_req, res) => {
    res.json({ education: getEducation() });
  }),
);

app.post(
  "/api/admin/education",
  route((req, res) => {
    const item = educationPayload(req.body || {});
    const result = db
      .prepare(
        `INSERT INTO education
          (institution, degree, start_year, end_year, status, description, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.institution,
        item.degree,
        item.startYear,
        item.endYear,
        item.status,
        item.description,
        item.sortOrder,
        nowIso(),
      );

    res.status(201).json({
      education: getEducationItem(Number(result.lastInsertRowid)),
    });
  }),
);

app.put(
  "/api/admin/education/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Education record");
    const existing = getEducationItem(id);
    if (!existing) fail(404, "Education record not found.");

    const item = educationPayload(req.body || {}, existing);
    db.prepare(
      `UPDATE education SET
        institution = ?, degree = ?, start_year = ?, end_year = ?, status = ?,
        description = ?, sort_order = ?
       WHERE id = ?`,
    ).run(
      item.institution,
      item.degree,
      item.startYear,
      item.endYear,
      item.status,
      item.description,
      item.sortOrder,
      id,
    );

    res.json({ education: getEducationItem(id) });
  }),
);

app.delete(
  "/api/admin/education/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Education record");
    if (!getEducationItem(id)) fail(404, "Education record not found.");
    db.prepare("DELETE FROM education WHERE id = ?").run(id);
    res.json({ ok: true });
  }),
);

// --- Projects --------------------------------------------------------------

function projectPayload(body, existing = {}) {
  const title =
    body.title !== undefined
      ? text(body.title, "Project title", { required: true, max: 160 })
      : existing.title;
  const description =
    body.description !== undefined
      ? text(body.description, "Description", { max: 4000 })
      : existing.description || "";
  const image =
    body.image !== undefined
      ? imagePath(body.image, "Thumbnail image")
      : existing.image || "";
  const tag =
    body.tag !== undefined
      ? text(body.tag, "Tag", { max: 40 })
      : existing.tag || "";
  const technologies =
    body.technologies !== undefined
      ? stringArray(body.technologies, "Technologies", {
          maxItems: 20,
          maxLength: 40,
        })
      : existing.technologies || [];
  const githubUrl =
    body.githubUrl !== undefined
      ? url(body.githubUrl, "GitHub URL")
      : existing.githubUrl || "";
  const liveUrl =
    body.liveUrl !== undefined
      ? url(body.liveUrl, "Live demo URL")
      : existing.liveUrl || "";
  const featured =
    body.featured !== undefined
      ? boolean(body.featured)
      : Boolean(existing.featured);
  const sortOrder =
    body.sortOrder !== undefined && body.sortOrder !== ""
      ? integer(body.sortOrder, "Sort order", { min: 0, max: 9999 })
      : existing.sortOrder ?? nextSortOrder("projects");

  return {
    title,
    description,
    image,
    tag,
    technologies,
    githubUrl,
    liveUrl,
    featured,
    sortOrder,
  };
}

app.get(
  "/api/admin/projects",
  route((_req, res) => {
    res.json({ projects: getProjects() });
  }),
);

app.post(
  "/api/admin/projects",
  route((req, res) => {
    const project = projectPayload(req.body || {});
    const result = db
      .prepare(
        `INSERT INTO projects
          (title, description, image, tag, technologies, github_url, live_url, featured, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        project.title,
        project.description,
        project.image,
        project.tag,
        JSON.stringify(project.technologies),
        project.githubUrl,
        project.liveUrl,
        project.featured ? 1 : 0,
        project.sortOrder,
        nowIso(),
      );

    res.status(201).json({
      project: getProject(Number(result.lastInsertRowid)),
    });
  }),
);

app.put(
  "/api/admin/projects/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Project");
    const existing = getProject(id);
    if (!existing) fail(404, "Project not found.");

    const project = projectPayload(req.body || {}, existing);
    db.prepare(
      `UPDATE projects SET
        title = ?, description = ?, image = ?, tag = ?, technologies = ?,
        github_url = ?, live_url = ?, featured = ?, sort_order = ?
       WHERE id = ?`,
    ).run(
      project.title,
      project.description,
      project.image,
      project.tag,
      JSON.stringify(project.technologies),
      project.githubUrl,
      project.liveUrl,
      project.featured ? 1 : 0,
      project.sortOrder,
      id,
    );

    if (existing.image !== project.image) {
      deleteUploadedFile(existing.image);
    }

    res.json({ project: getProject(id) });
  }),
);

app.delete(
  "/api/admin/projects/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Project");
    const existing = getProject(id);
    if (!existing) fail(404, "Project not found.");
    db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    deleteUploadedFile(existing.image);
    res.json({ ok: true });
  }),
);

// --- Messages --------------------------------------------------------------

app.get(
  "/api/admin/messages",
  route((req, res) => {
    const filter = ["all", "unread", "read"].includes(req.query.filter)
      ? req.query.filter
      : "all";
    const search =
      typeof req.query.search === "string" ? req.query.search.slice(0, 120) : "";
    res.json(getMessages({ filter, search }));
  }),
);

app.patch(
  "/api/admin/messages/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Message");
    if (!getMessage(id)) fail(404, "Message not found.");
    if (req.body?.isRead === undefined) {
      fail(400, "isRead is required.");
    }
    db.prepare("UPDATE messages SET is_read = ? WHERE id = ?").run(
      boolean(req.body.isRead) ? 1 : 0,
      id,
    );
    res.json({ message: getMessage(id), unread: getUnreadMessageCount() });
  }),
);

app.delete(
  "/api/admin/messages/:id",
  route((req, res) => {
    const id = parseId(req.params.id, "Message");
    if (!getMessage(id)) fail(404, "Message not found.");
    db.prepare("DELETE FROM messages WHERE id = ?").run(id);
    res.json({ ok: true, unread: getUnreadMessageCount() });
  }),
);

app.post(
  "/api/admin/messages/read-all",
  route((_req, res) => {
    const result = db.prepare("UPDATE messages SET is_read = 1").run();
    res.json({
      ok: true,
      updated: Number(result.changes),
      unread: getUnreadMessageCount(),
    });
  }),
);

// --- Uploads ---------------------------------------------------------------

app.post(
  "/api/admin/upload",
  (req, res, next) => {
    upload.single("image")(req, res, (error) => {
      if (error) return next(error);
      if (!req.file) {
        return res.status(400).json({ error: "Choose an image to upload." });
      }
      res.status(201).json({
        url: `/uploads/${req.file.filename}`,
        filename: req.file.filename,
        size: req.file.size,
      });
    });
  },
);

// ---------------------------------------------------------------------------
// API 404
// ---------------------------------------------------------------------------

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});

// ---------------------------------------------------------------------------
// Static frontend (production build or local WASM preview)
// ---------------------------------------------------------------------------

const requestedPreview = process.argv.includes("--preview");
let staticDir = null;
if (process.env.STATIC_DIR) {
  staticDir = path.resolve(ROOT, process.env.STATIC_DIR);
} else if (requestedPreview) {
  staticDir = path.join(ROOT, "preview");
} else if (fs.existsSync(path.join(ROOT, "dist"))) {
  staticDir = path.join(ROOT, "dist");
} else if (fs.existsSync(path.join(ROOT, "preview"))) {
  staticDir = path.join(ROOT, "preview");
}

app.use(
  "/uploads",
  express.static(UPLOADS_DIR, {
    maxAge: "7d",
    immutable: true,
    fallthrough: true,
  }),
);

if (staticDir && fs.existsSync(staticDir)) {
  app.use(
    express.static(staticDir, {
      index: false,
      maxAge: "1h",
    }),
  );

  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (req.path.startsWith("/api/") || req.path.startsWith("/uploads/")) {
      return next();
    }
    if (!req.accepts("html")) return next();
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(path.join(staticDir, "index.html"));
  });
} else {
  app.get("/", (_req, res) => {
    res.json({
      ok: true,
      message:
        "Portfolio API is running. Run `npm run build` (or `npm run preview:local`) to serve the frontend.",
    });
  });
}

app.use((_req, res) => {
  res.status(404).type("text").send("Not found");
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

app.use((error, _req, res, _next) => {
  if (res.headersSent) return;

  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: error.message });
  }

  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return res
        .status(400)
        .json({ error: "Image is too large. The maximum size is 5 MB." });
    }
    return res.status(400).json({ error: error.message });
  }

  console.error("[server] Unhandled error:", error);
  res.status(500).json({
    error: "Something went wrong on the server. Please try again.",
  });
});

export { app, staticDir };

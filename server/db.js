import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { seedPortfolio } from "../src/data/seed.js";
import {
  ADMIN_EMAIL,
  ADMIN_NAME,
  ADMIN_PASSWORD,
  ALLOWED_THEMES,
  DB_PATH,
  ensureRuntimeDirs,
} from "./config.js";
import { hashPassword } from "./password.js";

ensureRuntimeDirs();

const isNewDatabase = !fs.existsSync(DB_PATH);
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    avatar_url TEXT,
    password_changed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    site_url TEXT NOT NULL DEFAULT '',
    intro TEXT NOT NULL DEFAULT '',
    about_heading TEXT NOT NULL DEFAULT 'about me',
    about_text TEXT NOT NULL DEFAULT '',
    about_tags TEXT NOT NULL DEFAULT '[]',
    hero_image TEXT NOT NULL DEFAULT '',
    about_image TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS social_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    label TEXT NOT NULL,
    url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS skills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 50 CHECK (level BETWEEN 0 AND 100),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS education (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    institution TEXT NOT NULL,
    degree TEXT NOT NULL,
    start_year TEXT NOT NULL DEFAULT '',
    end_year TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Completed',
    description TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    tag TEXT NOT NULL DEFAULT '',
    technologies TEXT NOT NULL DEFAULT '[]',
    github_url TEXT NOT NULL DEFAULT '',
    live_url TEXT NOT NULL DEFAULT '',
    featured INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_read ON messages(is_read);
  CREATE INDEX IF NOT EXISTS idx_skills_order ON skills(sort_order);
  CREATE INDEX IF NOT EXISTS idx_projects_order ON projects(sort_order);
`);

const nowIso = () => new Date().toISOString();
const parseJson = (value, fallback = []) => {
  try {
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

function seedAdmin() {
  const existing = db
    .prepare("SELECT id FROM admin_users WHERE id = 1")
    .get();
  if (existing) return;

  const now = nowIso();
  db.prepare(
    `INSERT INTO admin_users
      (id, name, email, password_hash, avatar_url, password_changed_at, created_at, updated_at)
     VALUES (1, ?, ?, ?, '', NULL, ?, ?)`,
  ).run(
    ADMIN_NAME,
    ADMIN_EMAIL,
    hashPassword(ADMIN_PASSWORD),
    now,
    now,
  );
}

function seedContent() {
  const seeded = db
    .prepare("SELECT value FROM meta WHERE key = 'seeded'")
    .get();
  if (seeded) return;

  const contactEmail =
    process.env.VITE_CONTACT_EMAIL || seedPortfolio.profile.email;
  const contactPhone =
    process.env.VITE_CONTACT_PHONE || seedPortfolio.profile.phone;
  const siteUrl = process.env.VITE_SITE_URL || seedPortfolio.profile.siteUrl;

  const profile = {
    ...seedPortfolio.profile,
    email: contactEmail,
    phone: contactPhone,
    siteUrl,
  };

  const socialLinks = seedPortfolio.socialLinks.map((link) =>
    link.platform === "Email" ? { ...link, url: `mailto:${contactEmail}` } : link,
  );

  const projects = seedPortfolio.projects.map((project) => {
    if (project.title === "Vishwas Sanitary Website" && process.env.VITE_PROJECT_URL) {
      return { ...project, liveUrl: process.env.VITE_PROJECT_URL };
    }
    if (project.title === "Snake Game" && process.env.VITE_GAME_URL) {
      return { ...project, liveUrl: process.env.VITE_GAME_URL };
    }
    return project;
  });

  const settings = {
    ...seedPortfolio.settings,
    contactText: seedPortfolio.settings.contactText.replace(
      seedPortfolio.profile.phone,
      contactPhone,
    ),
  };

  const now = nowIso();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO profile
        (id, name, role, email, phone, site_url, intro, about_heading, about_text,
         about_tags, hero_image, about_image, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      now,
    );

    const insertSocial = db.prepare(
      `INSERT INTO social_links (platform, label, url, sort_order)
       VALUES (?, ?, ?, ?)`,
    );
    socialLinks.forEach((link, index) => {
      insertSocial.run(link.platform, link.label, link.url, index);
    });

    const insertSkill = db.prepare(
      `INSERT INTO skills (name, category, level, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    seedPortfolio.skills.forEach((skill) => {
      insertSkill.run(
        skill.name,
        skill.category,
        skill.level,
        skill.sortOrder,
        now,
      );
    });

    const insertEducation = db.prepare(
      `INSERT INTO education
        (institution, degree, start_year, end_year, status, description, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    seedPortfolio.education.forEach((item) => {
      insertEducation.run(
        item.institution,
        item.degree,
        item.startYear || "",
        item.endYear || "",
        item.status,
        item.description,
        item.sortOrder,
        now,
      );
    });

    const insertProject = db.prepare(
      `INSERT INTO projects
        (title, description, image, tag, technologies, github_url, live_url, featured, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    projects.forEach((project) => {
      insertProject.run(
        project.title,
        project.description,
        project.image,
        project.tag,
        JSON.stringify(project.technologies || []),
        project.githubUrl || "",
        project.liveUrl || "",
        project.featured ? 1 : 0,
        project.sortOrder,
        now,
      );
    });

    const insertSetting = db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)`,
    );
    Object.entries(settings).forEach(([key, value]) => {
      insertSetting.run(
        key,
        Array.isArray(value) ? JSON.stringify(value) : String(value),
      );
    });

    db.prepare(
      `INSERT INTO meta (key, value) VALUES ('seeded', ?)`,
    ).run(now);

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

seedAdmin();
seedContent();

export function getAdminByEmail(emailAddress) {
  return db
    .prepare("SELECT * FROM admin_users WHERE lower(email) = lower(?)")
    .get(String(emailAddress).trim());
}

export function getAdminWithHash() {
  return db.prepare("SELECT * FROM admin_users WHERE id = 1").get();
}

export function mapAdmin(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatar_url || "",
    passwordChangedAt: row.password_changed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getAdmin() {
  return mapAdmin(getAdminWithHash());
}

export function mapProfile(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    email: row.email,
    phone: row.phone,
    siteUrl: row.site_url,
    intro: row.intro,
    aboutHeading: row.about_heading,
    aboutText: row.about_text,
    aboutTags: parseJson(row.about_tags, []),
    heroImage: row.hero_image,
    aboutImage: row.about_image,
    updatedAt: row.updated_at,
  };
}

export function getProfile() {
  return mapProfile(db.prepare("SELECT * FROM profile WHERE id = 1").get());
}

export function mapSocialLink(row) {
  return {
    id: row.id,
    platform: row.platform,
    label: row.label,
    url: row.url,
    sortOrder: row.sort_order,
  };
}

export function getSocialLinks() {
  return db
    .prepare("SELECT * FROM social_links ORDER BY sort_order ASC, id ASC")
    .all()
    .map(mapSocialLink);
}

export function mapSkill(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    level: row.level,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function getSkills() {
  return db
    .prepare("SELECT * FROM skills ORDER BY sort_order ASC, id ASC")
    .all()
    .map(mapSkill);
}

export function getSkill(id) {
  const row = db.prepare("SELECT * FROM skills WHERE id = ?").get(id);
  return row ? mapSkill(row) : null;
}

export function mapEducation(row) {
  return {
    id: row.id,
    institution: row.institution,
    degree: row.degree,
    startYear: row.start_year,
    endYear: row.end_year,
    status: row.status,
    description: row.description,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function getEducation() {
  return db
    .prepare("SELECT * FROM education ORDER BY sort_order ASC, id ASC")
    .all()
    .map(mapEducation);
}

export function getEducationItem(id) {
  const row = db.prepare("SELECT * FROM education WHERE id = ?").get(id);
  return row ? mapEducation(row) : null;
}

export function mapProject(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    image: row.image,
    tag: row.tag,
    technologies: parseJson(row.technologies, []),
    githubUrl: row.github_url,
    liveUrl: row.live_url,
    featured: Boolean(row.featured),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function getProjects() {
  return db
    .prepare("SELECT * FROM projects ORDER BY sort_order ASC, id ASC")
    .all()
    .map(mapProject);
}

export function getProject(id) {
  const row = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
  return row ? mapProject(row) : null;
}

export function mapMessage(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    subject: row.subject,
    message: row.message,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  };
}

export function getMessage(id) {
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(id);
  return row ? mapMessage(row) : null;
}

export function getUnreadMessageCount() {
  return Number(
    db.prepare("SELECT COUNT(*) AS count FROM messages WHERE is_read = 0").get()
      .count,
  );
}

export function getMessages({ filter = "all", search = "" } = {}) {
  const clauses = [];
  const params = [];

  if (filter === "unread") {
    clauses.push("is_read = 0");
  } else if (filter === "read") {
    clauses.push("is_read = 1");
  }

  const query = String(search || "").trim();
  if (query) {
    const like = `%${query}%`;
    clauses.push(
      "(name LIKE ? OR email LIKE ? OR subject LIKE ? OR message LIKE ?)",
    );
    params.push(like, like, like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT * FROM messages ${where}
       ORDER BY is_read ASC, created_at DESC
       LIMIT 500`,
    )
    .all(...params);

  return {
    messages: rows.map(mapMessage),
    unread: getUnreadMessageCount(),
    total: Number(db.prepare("SELECT COUNT(*) AS count FROM messages").get().count),
  };
}

export function getSettings() {
  const defaults = { ...seedPortfolio.settings };
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const result = { ...defaults };

  for (const row of rows) {
    if (row.key === "marqueeItems") {
      result[row.key] = parseJson(row.value, defaults.marqueeItems);
    } else if (row.key === "theme") {
      result[row.key] = ALLOWED_THEMES.includes(row.value)
        ? row.value
        : defaults.theme;
    } else {
      result[row.key] = row.value;
    }
  }

  return result;
}

export function getPortfolio() {
  return {
    profile: getProfile(),
    socialLinks: getSocialLinks(),
    skills: getSkills(),
    education: getEducation(),
    projects: getProjects(),
    settings: getSettings(),
  };
}

function profileCompletion(profile, socialLinks, settings) {
  const checks = [
    profile?.name,
    profile?.role,
    profile?.email,
    profile?.phone,
    profile?.intro,
    profile?.aboutText,
    profile?.aboutTags?.length,
    profile?.heroImage,
    profile?.aboutImage,
    socialLinks.length,
    settings.seoTitle,
    settings.seoDescription,
  ];
  const filled = checks.filter(Boolean).length;
  return Math.round((filled / checks.length) * 100);
}

function messagesByDay() {
  const today = new Date();
  const start = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  start.setUTCDate(start.getUTCDate() - 6);

  const rows = db
    .prepare("SELECT created_at FROM messages WHERE created_at >= ?")
    .all(start.toISOString());
  const counts = new Map();
  for (const row of rows) {
    const key = String(row.created_at).slice(0, 10);
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + index);
    const date = day.toISOString().slice(0, 10);
    return { date, count: counts.get(date) || 0 };
  });
}

export function getStats() {
  const count = (table) =>
    Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count);

  const profile = getProfile();
  const socialLinks = getSocialLinks();
  const settings = getSettings();

  const recentMessages = db
    .prepare("SELECT * FROM messages ORDER BY created_at DESC LIMIT 5")
    .all()
    .map(mapMessage);

  const recentProjects = db
    .prepare("SELECT * FROM projects ORDER BY sort_order ASC, id DESC LIMIT 4")
    .all()
    .map(mapProject);

  const skillsByCategory = db
    .prepare(
      `SELECT category, COUNT(*) AS count,
              CAST(ROUND(AVG(level)) AS INTEGER) AS avg_level
       FROM skills
       GROUP BY category
       ORDER BY MIN(sort_order) ASC, category ASC`,
    )
    .all()
    .map((row) => ({
      category: row.category,
      count: Number(row.count),
      avgLevel: Number(row.avg_level),
    }));

  return {
    counts: {
      projects: count("projects"),
      skills: count("skills"),
      education: count("education"),
      messages: count("messages"),
      unreadMessages: getUnreadMessageCount(),
    },
    recentMessages,
    recentProjects,
    messagesByDay: messagesByDay(),
    skillsByCategory,
    profileCompletion: profileCompletion(profile, socialLinks, settings),
  };
}

export function setSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, String(value));
}

export function getMessagesForExport() {
  return db
    .prepare("SELECT * FROM messages ORDER BY created_at DESC")
    .all()
    .map(mapMessage);
}

export function closeDatabase() {
  try {
    db.close();
  } catch {
    // Already closed.
  }
}

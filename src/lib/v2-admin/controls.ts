import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { dataRoot } from "../v2/store";

function identifier(value: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new Error("Invalid account identifier.");
  return value;
}
function file() { return path.join(dataRoot(), "admin-controls.sqlite"); }

export function isAccountPaused(userId: string): boolean {
  identifier(userId);
  if (!existsSync(file())) return false;
  const db = new Database(file(), { readonly: true });
  try {
    return (db.prepare("SELECT paused FROM account_controls WHERE user_id = ?").get(userId) as { paused: number } | undefined)?.paused === 1;
  } finally { db.close(); }
}

export function setAccountPaused(userId: string, paused: boolean, actorId: string) {
  identifier(userId); identifier(actorId);
  mkdirSync(dataRoot(), { recursive: true, mode: 0o700 });
  const db = new Database(file());
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("busy_timeout = 5000");
    db.exec(`CREATE TABLE IF NOT EXISTS account_controls (
      user_id TEXT PRIMARY KEY, paused INTEGER NOT NULL, updated_at INTEGER NOT NULL, actor_id TEXT NOT NULL
    ); CREATE TABLE IF NOT EXISTS control_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, paused INTEGER NOT NULL, actor_id TEXT NOT NULL, created_at INTEGER NOT NULL
    );`);
    db.transaction(() => {
      const now = Date.now();
      db.prepare("INSERT INTO account_controls VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET paused=excluded.paused, updated_at=excluded.updated_at, actor_id=excluded.actor_id")
        .run(userId, Number(paused), now, actorId);
      db.prepare("INSERT INTO control_events(user_id,paused,actor_id,created_at) VALUES (?, ?, ?, ?)").run(userId, Number(paused), actorId, now);
      db.prepare("DELETE FROM control_events WHERE id NOT IN (SELECT id FROM control_events ORDER BY id DESC LIMIT 1000)").run();
    }).immediate();
  } finally { db.close(); }
}

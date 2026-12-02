import bcrypt from "bcryptjs";
import pool from "./postgresql.js";
import { migrate } from "./migrate.js";
try {
  const {
    BOOTSTRAP_ADMIN_EMAIL: email,
    BOOTSTRAP_ADMIN_PASSWORD: password,
    BOOTSTRAP_ADMIN_NAME: name = "FlowClaim Administrator"
  } = process.env;
  if (!email || !password || password.length < 12 || Buffer.byteLength(password, "utf8") > 72) throw new Error("Set BOOTSTRAP_ADMIN_EMAIL and a 12–72 byte BOOTSTRAP_ADMIN_PASSWORD");
  await migrate();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE users IN EXCLUSIVE MODE");
    const existing = await client.query("SELECT 1 FROM users WHERE role='admin' AND is_active=true");
    if (existing.rowCount) throw new Error("Active administrator already exists; use admin UI");
    await client.query("INSERT INTO users(full_name,email,password_hash,employee_id,department,role,is_active) VALUES($1,$2,$3,$4,'Administration','admin',true)", [name, email.trim().toLowerCase(), await bcrypt.hash(password, 12), "ADMIN-001"]);
    await client.query("COMMIT");
    console.log("Administrator created. Remove BOOTSTRAP_ADMIN_PASSWORD from your environment.");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

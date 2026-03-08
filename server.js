require("dotenv").config();

const path = require("path");
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");

const app = express();
const PORT = Number(process.env.PORT || 3001);
const JWT_SECRET = process.env.JWT_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;

if (!JWT_SECRET || !DATABASE_URL) {
  console.error("Missing DATABASE_URL or JWT_SECRET in .env");
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const mailEnabled = Boolean(
  process.env.SMTP_HOST &&
    process.env.SMTP_PORT &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASS &&
    process.env.FROM_EMAIL
);

const transporter = mailEnabled
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    })
  : null;

app.use(express.json());
app.use(express.static(path.join(__dirname)));

const statusList = [
  "waiting_price",
  "waiting_customer_approval",
  "customer_approved",
  "customer_rejected",
  "assigned",
  "picked",
  "onway",
  "delivered",
  "cancelled"
];

function createToken(user) {
  return jwt.sign({ uid: user.id, role: user.role }, JWT_SECRET, { expiresIn: "7d" });
}

function auth(requiredRoles) {
  return (req, res, next) => {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ message: "Unauthorized" });

    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (requiredRoles && !requiredRoles.includes(payload.role)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      req.user = payload;
      return next();
    } catch {
      return res.status(401).json({ message: "Invalid token" });
    }
  };
}

function toClientOrder(row) {
  return {
    id: row.id,
    orderCode: row.order_code,
    customerName: row.customer_name,
    phone: row.phone,
    pickup: row.pickup,
    dropoff: row.dropoff,
    items: row.items,
    notes: row.notes,
    paymentMethod: row.payment_method,
    price: row.price === null ? null : Number(row.price),
    customerDecision: row.customer_decision,
    status: row.status,
    driverId: row.driver_id,
    driverName: row.driver_name || null,
    createdAt: row.created_at
  };
}

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function sendOtpEmail(email, otp) {
  if (!mailEnabled || !transporter) {
    console.log(`[DEV OTP] ${email} => ${otp}`);
    return;
  }

  await transporter.sendMail({
    from: process.env.FROM_EMAIL,
    to: email,
    subject: "MG Delivery - رمز التحقق",
    html: `
      <div style="font-family:Arial,sans-serif;direction:rtl;text-align:right">
        <h2>MG Delivery</h2>
        <p>رمز التحقق الخاص بك هو:</p>
        <p style="font-size:28px;font-weight:bold;letter-spacing:3px">${otp}</p>
        <p>الكود صالح لمدة 10 دقائق.</p>
      </div>
    `
  });
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('admin','driver','customer')),
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      phone TEXT UNIQUE,
      username TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS email TEXT,
      ADD COLUMN IF NOT EXISTS phone TEXT,
      ADD COLUMN IF NOT EXISTS username TEXT,
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id BIGSERIAL PRIMARY KEY,
      order_code TEXT NOT NULL UNIQUE,
      customer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pickup TEXT NOT NULL,
      dropoff TEXT NOT NULL,
      items TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '-',
      payment_method TEXT NOT NULL DEFAULT 'cash',
      price NUMERIC(12,2),
      customer_decision TEXT NOT NULL DEFAULT 'pending' CHECK (customer_decision IN ('pending','accepted','rejected')),
      status TEXT NOT NULL DEFAULT 'waiting_price',
      driver_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS customer_otps (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      payload JSONB NOT NULL,
      attempts INT NOT NULL DEFAULT 0,
      max_attempts INT NOT NULL DEFAULT 5,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_driver_id ON orders(driver_id);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_customer_otps_email ON customer_otps(email);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_not_null ON users(email) WHERE email IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone_not_null ON users(phone) WHERE phone IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_not_null ON users(username) WHERE username IS NOT NULL;
  `);

  const adminUsername = process.env.ADMIN_USERNAME;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminUsername && adminPassword) {
    const existing = await pool.query("SELECT id FROM users WHERE role='admin' LIMIT 1");
    if (!existing.rowCount) {
      const hash = await bcrypt.hash(adminPassword, 10);
      await pool.query(
        "INSERT INTO users (role,name,username,password_hash,is_active) VALUES ('admin',$1,$1,$2,TRUE)",
        [adminUsername, hash]
      );
      console.log("Seeded initial admin user.");
    }
  }
}

app.post("/api/auth/customer/request-otp", async (req, res) => {
  const { name, email, phone, password } = req.body || {};
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanPhone = String(phone || "").trim();

  if (!name || !cleanEmail || !cleanPhone || !password) {
    return res.status(400).json({ message: "Missing fields" });
  }

  const recent = await pool.query(
    `SELECT id,created_at FROM customer_otps WHERE email=$1 ORDER BY created_at DESC LIMIT 1`,
    [cleanEmail]
  );
  if (recent.rowCount) {
    const createdAt = new Date(recent.rows[0].created_at).getTime();
    if (Date.now() - createdAt < 60 * 1000) {
      return res.status(429).json({ message: "انتظر 60 ثانية قبل طلب كود جديد" });
    }
  }

  const phoneTaken = await pool.query(
    "SELECT id FROM users WHERE phone=$1 AND role='customer' AND email IS DISTINCT FROM $2 LIMIT 1",
    [cleanPhone, cleanEmail]
  );
  if (phoneTaken.rowCount) {
    return res.status(409).json({ message: "رقم الموبايل مستخدم بحساب آخر" });
  }

  const otp = generateOtp();
  const codeHash = await bcrypt.hash(otp, 10);
  const passwordHash = await bcrypt.hash(password, 10);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await pool.query(
    `
    INSERT INTO customer_otps (email, code_hash, payload, expires_at)
    VALUES ($1,$2,$3,$4)
    `,
    [
      cleanEmail,
      codeHash,
      JSON.stringify({ name: String(name).trim(), email: cleanEmail, phone: cleanPhone, passwordHash }),
      expiresAt
    ]
  );

  await sendOtpEmail(cleanEmail, otp);

  const response = { ok: true, message: "تم إرسال كود التحقق على الإيميل" };
  if (!mailEnabled) response.devOtp = otp;
  return res.json(response);
});

app.post("/api/auth/customer/verify-otp", async (req, res) => {
  const { email, code } = req.body || {};
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanCode = String(code || "").trim();

  if (!cleanEmail || !cleanCode) {
    return res.status(400).json({ message: "Missing fields" });
  }

  const found = await pool.query(
    `
    SELECT * FROM customer_otps
    WHERE email=$1 AND consumed=FALSE
    ORDER BY created_at DESC
    LIMIT 1
    `,
    [cleanEmail]
  );

  if (!found.rowCount) {
    return res.status(400).json({ message: "لا يوجد كود فعال لهذا الإيميل" });
  }

  const otpRow = found.rows[0];
  if (new Date(otpRow.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ message: "انتهت صلاحية الكود" });
  }

  if (otpRow.attempts >= otpRow.max_attempts) {
    return res.status(429).json({ message: "تجاوزت عدد المحاولات المسموح" });
  }

  const matches = await bcrypt.compare(cleanCode, otpRow.code_hash);
  if (!matches) {
    await pool.query("UPDATE customer_otps SET attempts = attempts + 1 WHERE id=$1", [otpRow.id]);
    return res.status(400).json({ message: "الكود غير صحيح" });
  }

  await pool.query("UPDATE customer_otps SET consumed=TRUE WHERE id=$1", [otpRow.id]);

  const payload = otpRow.payload || {};
  const name = String(payload.name || "").trim();
  const phone = String(payload.phone || "").trim();
  const passwordHash = String(payload.passwordHash || "");

  if (!name || !phone || !passwordHash) {
    return res.status(500).json({ message: "Invalid OTP payload" });
  }

  const conflictPhone = await pool.query(
    "SELECT id FROM users WHERE role='customer' AND phone=$1 AND email IS DISTINCT FROM $2 LIMIT 1",
    [phone, cleanEmail]
  );
  if (conflictPhone.rowCount) {
    return res.status(409).json({ message: "رقم الموبايل مربوط بحساب آخر" });
  }

  const existing = await pool.query(
    "SELECT * FROM users WHERE role='customer' AND email=$1 LIMIT 1",
    [cleanEmail]
  );

  let user;
  if (existing.rowCount) {
    const updated = await pool.query(
      "UPDATE users SET name=$1, phone=$2, password_hash=$3, is_active=TRUE WHERE id=$4 RETURNING *",
      [name, phone, passwordHash, existing.rows[0].id]
    );
    user = updated.rows[0];
  } else {
    const created = await pool.query(
      "INSERT INTO users (role,name,email,phone,password_hash,is_active) VALUES ('customer',$1,$2,$3,$4,TRUE) RETURNING *",
      [name, cleanEmail, phone, passwordHash]
    );
    user = created.rows[0];
  }

  const token = createToken(user);
  return res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      name: user.name,
      email: user.email,
      phone: user.phone
    }
  });
});

app.post("/api/auth/customer/login", async (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = String(email || "").trim().toLowerCase();

  if (!cleanEmail || !password) {
    return res.status(400).json({ message: "Missing credentials" });
  }

  const found = await pool.query(
    "SELECT * FROM users WHERE role='customer' AND email=$1 AND is_active=TRUE LIMIT 1",
    [cleanEmail]
  );

  if (!found.rowCount) {
    return res.status(401).json({ message: "Invalid credentials" });
  }

  const user = found.rows[0];
  const ok = await bcrypt.compare(String(password), user.password_hash);
  if (!ok) {
    return res.status(401).json({ message: "Invalid credentials" });
  }

  const token = createToken(user);
  return res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      name: user.name,
      email: user.email,
      phone: user.phone
    }
  });
});
app.post("/api/auth/admin/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ message: "Missing credentials" });

  const found = await pool.query(
    "SELECT * FROM users WHERE role='admin' AND username=$1 AND is_active=TRUE LIMIT 1",
    [username]
  );
  if (!found.rowCount) return res.status(401).json({ message: "Invalid credentials" });

  const user = found.rows[0];
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  const token = createToken(user);
  return res.json({ token, user: { id: user.id, role: user.role, name: user.name, username: user.username } });
});

app.post("/api/auth/driver/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ message: "Missing credentials" });

  const found = await pool.query(
    "SELECT * FROM users WHERE role='driver' AND username=$1 AND is_active=TRUE LIMIT 1",
    [username]
  );
  if (!found.rowCount) return res.status(401).json({ message: "Invalid credentials" });

  const user = found.rows[0];
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  const token = createToken(user);
  return res.json({ token, user: { id: user.id, role: user.role, name: user.name, username: user.username } });
});

app.post("/api/orders", auth(["customer"]), async (req, res) => {
  const { pickup, dropoff, items, notes } = req.body || {};
  if (!pickup || !dropoff || !items) return res.status(400).json({ message: "Missing order fields" });

  const customer = await pool.query("SELECT id,name,phone FROM users WHERE id=$1 AND role='customer' LIMIT 1", [req.user.uid]);
  if (!customer.rowCount) return res.status(404).json({ message: "Customer not found" });

  const orderCode = `MG-${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 10)}`;
  const inserted = await pool.query(
    `
    INSERT INTO orders (order_code, customer_id, pickup, dropoff, items, notes, payment_method, status, customer_decision)
    VALUES ($1,$2,$3,$4,$5,$6,'cash','waiting_price','pending')
    RETURNING *
    `,
    [orderCode, req.user.uid, pickup, dropoff, items, notes || "-"]
  );

  const order = inserted.rows[0];
  return res.status(201).json({
    order: {
      id: order.id,
      orderCode: order.order_code,
      customerName: customer.rows[0].name,
      phone: customer.rows[0].phone,
      pickup: order.pickup,
      dropoff: order.dropoff,
      items: order.items,
      notes: order.notes,
      paymentMethod: "كاش عند الاستلام",
      price: null,
      customerDecision: order.customer_decision,
      status: order.status,
      driverId: null,
      createdAt: order.created_at
    }
  });
});

app.get("/api/orders/customer", auth(["customer"]), async (req, res) => {
  const rows = await pool.query(
    `
    SELECT
      o.id,
      o.order_code,
      u.name AS customer_name,
      u.phone,
      o.pickup,
      o.dropoff,
      o.items,
      o.notes,
      o.payment_method,
      o.price,
      o.customer_decision,
      o.status,
      o.driver_id,
      d.name AS driver_name,
      o.created_at
    FROM orders o
    JOIN users u ON u.id = o.customer_id
    LEFT JOIN users d ON d.id = o.driver_id
    WHERE o.customer_id = $1
    ORDER BY o.created_at DESC
    `,
    [req.user.uid]
  );

  return res.json({ orders: rows.rows.map(toClientOrder) });
});

app.post("/api/orders/:orderId/decision", auth(["customer"]), async (req, res) => {
  const orderId = Number(req.params.orderId);
  const { decision } = req.body || {};

  if (!orderId || !["accept", "reject"].includes(decision)) {
    return res.status(400).json({ message: "Invalid input" });
  }

  const found = await pool.query("SELECT * FROM orders WHERE id=$1 AND customer_id=$2 LIMIT 1", [orderId, req.user.uid]);
  if (!found.rowCount) return res.status(404).json({ message: "Order not found" });

  const order = found.rows[0];
  if (order.status !== "waiting_customer_approval") {
    return res.status(400).json({ message: "Order is not waiting for customer approval" });
  }

  if (decision === "accept") {
    await pool.query(
      "UPDATE orders SET customer_decision='accepted', status='customer_approved', updated_at=NOW() WHERE id=$1",
      [orderId]
    );
  } else {
    await pool.query(
      "UPDATE orders SET customer_decision='rejected', status='customer_rejected', driver_id=NULL, updated_at=NOW() WHERE id=$1",
      [orderId]
    );
  }

  return res.json({ ok: true });
});

app.get("/api/admin/orders", auth(["admin"]), async (req, res) => {
  const rows = await pool.query(`
    SELECT
      o.id,
      o.order_code,
      u.name AS customer_name,
      u.phone,
      o.pickup,
      o.dropoff,
      o.items,
      o.notes,
      o.payment_method,
      o.price,
      o.customer_decision,
      o.status,
      o.driver_id,
      d.name AS driver_name,
      o.created_at
    FROM orders o
    JOIN users u ON u.id = o.customer_id
    LEFT JOIN users d ON d.id = o.driver_id
    ORDER BY o.created_at DESC
  `);

  return res.json({ orders: rows.rows.map(toClientOrder) });
});

app.patch("/api/admin/orders/:orderId", auth(["admin"]), async (req, res) => {
  const orderId = Number(req.params.orderId);
  const { price, status, driverId } = req.body || {};

  if (!orderId) return res.status(400).json({ message: "Invalid order id" });
  if (status && !statusList.includes(status)) return res.status(400).json({ message: "Invalid status" });

  const current = await pool.query("SELECT * FROM orders WHERE id=$1 LIMIT 1", [orderId]);
  if (!current.rowCount) return res.status(404).json({ message: "Order not found" });

  const row = current.rows[0];
  const priceNumber = price === null || price === "" || Number(price) <= 0 ? null : Number(price);
  let nextStatus = status || row.status;
  let nextDecision = row.customer_decision;
  let nextDriverId = driverId ? Number(driverId) : null;

  if (!priceNumber) {
    nextStatus = "waiting_price";
    nextDecision = "pending";
    nextDriverId = null;
  } else if (Number(row.price || 0) !== priceNumber) {
    nextStatus = "waiting_customer_approval";
    nextDecision = "pending";
    nextDriverId = null;
  } else if (nextDecision !== "accepted" && nextStatus !== "cancelled") {
    nextStatus = "waiting_customer_approval";
    nextDriverId = null;
  }

  if (nextDecision === "accepted" && nextDriverId && nextStatus === "customer_approved") {
    nextStatus = "assigned";
  }

  if (nextDriverId) {
    const checkDriver = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND role='driver' AND is_active=TRUE LIMIT 1",
      [nextDriverId]
    );
    if (!checkDriver.rowCount) return res.status(400).json({ message: "Driver is invalid or inactive" });
  }

  await pool.query(
    "UPDATE orders SET price=$1,status=$2,customer_decision=$3,driver_id=$4,updated_at=NOW() WHERE id=$5",
    [priceNumber, nextStatus, nextDecision, nextDriverId, orderId]
  );

  return res.json({ ok: true });
});

app.delete("/api/admin/orders", auth(["admin"]), async (req, res) => {
  await pool.query("DELETE FROM orders");
  return res.json({ ok: true });
});

app.get("/api/admin/drivers", auth(["admin"]), async (req, res) => {
  const rows = await pool.query(
    "SELECT id,name,username,is_active FROM users WHERE role='driver' ORDER BY created_at DESC"
  );

  return res.json({ drivers: rows.rows.map((r) => ({ id: r.id, name: r.name, username: r.username, active: r.is_active })) });
});

app.post("/api/admin/drivers", auth(["admin"]), async (req, res) => {
  const { name, username, password } = req.body || {};
  if (!name || !username || !password) return res.status(400).json({ message: "Missing fields" });

  const exists = await pool.query("SELECT id FROM users WHERE username=$1 LIMIT 1", [username]);
  if (exists.rowCount) return res.status(409).json({ message: "Username already exists" });

  const hash = await bcrypt.hash(password, 10);
  const created = await pool.query(
    "INSERT INTO users (role,name,username,password_hash,is_active) VALUES ('driver',$1,$2,$3,TRUE) RETURNING id,name,username,is_active",
    [name, username, hash]
  );

  const d = created.rows[0];
  return res.status(201).json({ driver: { id: d.id, name: d.name, username: d.username, active: d.is_active } });
});

app.patch("/api/admin/drivers/:driverId/toggle", auth(["admin"]), async (req, res) => {
  const driverId = Number(req.params.driverId);
  if (!driverId) return res.status(400).json({ message: "Invalid driver id" });

  const updated = await pool.query(
    "UPDATE users SET is_active=NOT is_active WHERE id=$1 AND role='driver' RETURNING id,is_active",
    [driverId]
  );
  if (!updated.rowCount) return res.status(404).json({ message: "Driver not found" });

  if (!updated.rows[0].is_active) {
    await pool.query(
      "UPDATE orders SET driver_id=NULL,status='customer_approved',updated_at=NOW() WHERE driver_id=$1 AND status IN ('assigned','picked','onway')",
      [driverId]
    );
  }

  return res.json({ ok: true, active: updated.rows[0].is_active });
});

app.delete("/api/admin/drivers/:driverId", auth(["admin"]), async (req, res) => {
  const driverId = Number(req.params.driverId);
  if (!driverId) return res.status(400).json({ message: "Invalid driver id" });

  const deleted = await pool.query("DELETE FROM users WHERE id=$1 AND role='driver' RETURNING id", [driverId]);
  if (!deleted.rowCount) return res.status(404).json({ message: "Driver not found" });

  await pool.query("UPDATE orders SET driver_id=NULL,status='customer_approved',updated_at=NOW() WHERE driver_id=$1", [driverId]);
  return res.json({ ok: true });
});

app.get("/api/driver/orders", auth(["driver"]), async (req, res) => {
  const rows = await pool.query(
    `
    SELECT
      o.id,
      o.order_code,
      u.name AS customer_name,
      u.phone,
      o.pickup,
      o.dropoff,
      o.items,
      o.notes,
      o.payment_method,
      o.price,
      o.customer_decision,
      o.status,
      o.driver_id,
      o.created_at
    FROM orders o
    JOIN users u ON u.id = o.customer_id
    WHERE o.driver_id=$1 AND o.status IN ('assigned','picked','onway')
    ORDER BY o.created_at DESC
    `,
    [req.user.uid]
  );

  return res.json({ orders: rows.rows.map(toClientOrder) });
});

app.patch("/api/driver/orders/:orderId/status", auth(["driver"]), async (req, res) => {
  const orderId = Number(req.params.orderId);
  const { status } = req.body || {};
  const allowed = ["picked", "onway", "delivered"];

  if (!orderId || !allowed.includes(status)) return res.status(400).json({ message: "Invalid input" });

  const updated = await pool.query(
    "UPDATE orders SET status=$1,updated_at=NOW() WHERE id=$2 AND driver_id=$3 RETURNING id",
    [status, orderId, req.user.uid]
  );

  if (!updated.rowCount) return res.status(404).json({ message: "Order not found" });
  return res.json({ ok: true });
});

app.use((err, req, res, next) => {
  console.error(err);
  return res.status(500).json({ message: "Server error" });
});

(async () => {
  try {
    await initDb();
    console.log(mailEnabled ? "Email OTP enabled via SMTP" : "SMTP not configured: OTP printed in server logs only.");
    app.listen(PORT, () => {
      console.log(`MG Delivery server running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
})();






